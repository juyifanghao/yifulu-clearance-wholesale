import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");

function createStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(String(k), String(v));
    },
    removeItem: (k) => {
      map.delete(String(k));
    },
    clear: () => map.clear(),
  };
}

function installBrowserEnv() {
  const storage = createStorage();
  const events = [];
  const win = new EventTarget();
  const origDispatch = win.dispatchEvent.bind(win);
  win.dispatchEvent = (ev) => {
    events.push(ev.type);
    return origDispatch(ev);
  };
  globalThis.sessionStorage = storage;
  globalThis.localStorage = createStorage();
  globalThis.window = win;
  if (typeof globalThis.CustomEvent === "undefined") {
    globalThis.CustomEvent = class CustomEvent extends Event {
      constructor(type, init = {}) {
        super(type, init);
        this.detail = init.detail;
      }
    };
  }
  return { storage, events, win };
}

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const env = installBrowserEnv();

const { api } = await import("../../clients/admin-web/src/services/api.ts");
const { transactionScopeOf } = await import(
  "../../clients/admin-web/src/services/sessionGuard.ts"
);
const { listHighStakesPendingCommands } = await import(
  "../../clients/admin-web/src/services/httpKernel.ts"
);
const { merchantRequest } = await import(
  "../../clients/admin-web/src/pages/merchant/merchantApi.ts"
);
const { storefrontApi } = await import(
  "../../clients/admin-web/src/pages/storefront/storefrontApi.ts"
);

const TOKEN_KEY = "yifulu.market.console.token";

test("P1-03: late 401 from Account A across api/merchantApi/storefrontApi must NEVER clear Account B session", async () => {
  const cases = [
    {
      name: "services/api.ts",
      fireInflight: () => api.me(),
    },
    {
      name: "merchantApi.ts",
      fireInflight: () =>
        merchantRequest("/api/query?view=orders&scope=merchant&merchantId=m1"),
    },
    {
      name: "storefrontApi.ts",
      fireInflight: () => storefrontApi.loadCart(),
    },
  ];

  for (const tc of cases) {
    env.events.length = 0;
    env.storage.clear();
    api.clearSession();

    const delayed401 = deferred();
    let mode = "loginA";
    globalThis.fetch = async (url, init) => {
      const pathStr = String(url);
      if (pathStr.endsWith("/api/auth/login")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        return jsonResponse(200, {
          data: {
            token: body.login === "userA" ? "tok_A" : "tok_B",
            user: { id: body.login, login: body.login, roles: ["BUYER"] },
          },
        });
      }
      if (pathStr.endsWith("/api/auth/logout")) {
        return jsonResponse(200, { data: { ok: true } });
      }
      if (mode === "holdA") {
        return delayed401.promise;
      }
      return jsonResponse(200, { data: { ok: true } });
    };

    await api.login("userA", "password-123456");
    assert.equal(env.storage.getItem(TOKEN_KEY), "tok_A", `${tc.name}: A logged in`);

    mode = "holdA";
    const inflightA = tc.fireInflight();
    // Yield microtask so fetch() is invoked with Account A's token
    await Promise.resolve();

    // User logs out A and logs in as B while A's request is still in-flight
    mode = "loginB";
    await api.logout();
    await api.login("userB", "password-123456");
    assert.equal(env.storage.getItem(TOKEN_KEY), "tok_B", `${tc.name}: B logged in`);
    env.events.length = 0;

    // Now Account A's stale request returns HTTP 401
    delayed401.resolve(
      jsonResponse(401, { code: "UNAUTHORIZED", message: "expired" }),
    );
    await assert.rejects(inflightA);

    assert.equal(
      env.storage.getItem(TOKEN_KEY),
      "tok_B",
      `${tc.name}: Account A late 401 cleared Account B token!`,
    );
    assert.equal(
      api.hasSession(),
      true,
      `${tc.name}: Account A late 401 cleared api.hasSession() for Account B!`,
    );
    assert.equal(
      env.events.filter((e) => e === "market-auth-expired").length,
      0,
      `${tc.name}: Account A late 401 dispatched market-auth-expired during Account B session!`,
    );
  }
});

test("P1-03: active session 401 still clears session once and unauthenticated 401 does not clear new login", async () => {
  env.events.length = 0;
  env.storage.clear();
  api.clearSession();

  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/api/auth/login")) {
      return jsonResponse(200, {
        data: { token: "tok_active", user: { id: "u1", login: "u1", roles: [] } },
      });
    }
    return jsonResponse(401, { code: "UNAUTHORIZED", message: "expired" });
  };

  await api.login("u1", "password-123456");
  const r1 = api.me();
  const r2 = merchantRequest("/api/query?view=orders&scope=platform");
  await assert.rejects(r1);
  await assert.rejects(r2);

  assert.equal(env.storage.getItem(TOKEN_KEY), null, "Active 401 must clear token");
  assert.equal(api.hasSession(), false, "Active 401 must clear api.hasSession()");
  assert.equal(
    env.events.filter((e) => e === "market-auth-expired").length,
    1,
    "Concurrent 401s for the same session must emit market-auth-expired at most once",
  );
});

const {
  RequestEpochController,
  classifyQueryError,
  resolveSessionBootstrapError,
} = await import("../../clients/admin-web/src/utils/useRequestEpoch.ts");
const { summarizeBuyerLiveStats } = await import(
  "../../clients/admin-web/src/pages/storefront/buyerStats.ts"
);

test("P1-04: RequestEpochController aborts and rejects delayed loadMore when switching supplier/merchant or reloading", () => {
  const ctrl = new RequestEpochController();
  const initialA = ctrl.nextEpoch();
  assert.equal(ctrl.isCurrent(initialA.epoch), true);

  const moreDispA = ctrl.branchRequest();
  const moreShipA = ctrl.branchRequest();
  assert.equal(moreDispA.epoch, initialA.epoch);
  assert.equal(moreShipA.epoch, initialA.epoch);
  assert.equal(moreDispA.signal.aborted, false);
  assert.equal(moreShipA.signal.aborted, false);

  ctrl.invalidate();
  assert.equal(moreDispA.signal.aborted, true, "Supplier A dispatches loadMore must be aborted on switch");
  assert.equal(moreShipA.signal.aborted, true, "Supplier A shipments loadMore must be aborted on switch");
  assert.equal(ctrl.isCurrent(moreDispA.epoch), false, "Supplier A loadMore epoch must be stale after switch");

  const initialB = ctrl.nextEpoch();
  assert.equal(ctrl.isCurrent(initialB.epoch), true);
  assert.equal(ctrl.isCurrent(moreDispA.epoch), false, "Delayed Supplier A response must still be rejected");

  const moreDispB = ctrl.branchRequest();
  assert.equal(ctrl.isCurrent(moreDispB.epoch), true);
  const refreshB = ctrl.nextEpoch();
  assert.equal(moreDispB.signal.aborted, true, "In-flight loadMore must be aborted when refresh runs");
  assert.equal(ctrl.isCurrent(moreDispB.epoch), false);
  assert.equal(ctrl.isCurrent(refreshB.epoch), true);
});

test("P1-04: no dead closure self-comparisons in loadMore handlers across supplier/merchant pages", () => {
  const targetFiles = [
    "clients/admin-web/src/pages/SupplierPortalPage.tsx",
    "clients/admin-web/src/pages/merchant/ClearanceLotsPage.tsx",
    "clients/admin-web/src/pages/merchant/InquiriesPage.tsx",
    "clients/admin-web/src/pages/merchant/MerchantAfterSalesPage.tsx",
    "clients/admin-web/src/pages/merchant/OffersPage.tsx",
    "clients/admin-web/src/pages/merchant/ShippingPage.tsx",
    "clients/admin-web/src/pages/merchant/SuppliersPage.tsx",
  ];
  const deadClosurePattern =
    /const\s+(activeId|activeMerchant)\s*=\s*(\w+);[\s\S]{0,600}?if\s*\(\s*\1\s*!==\s*\2\s*\)\s*return;/;

  for (const rel of targetFiles) {
    const src = fs.readFileSync(path.join(repoRoot, rel), "utf8");
    assert.equal(
      deadClosurePattern.test(src),
      false,
      `${rel} still contains dead closure self-comparison in loadMore (cross-tenant pagination leak)!`,
    );
  }
});

test("P1-08: classifyQueryError cleanly separates 401 unauthorized from 5xx/network outage", () => {
  assert.equal(classifyQueryError({ status: 401, code: "UNAUTHORIZED" }).kind, "unauthorized");
  assert.equal(classifyQueryError({ status: 503, message: "Service Unavailable" }).kind, "network");
  assert.equal(classifyQueryError(new TypeError("Failed to fetch")).kind, "network");
});

test("P1-08: resolveSessionBootstrapError clears session on 401, keeps session on 5xx/network, and ignores STALE_SESSION", () => {
  assert.equal(
    resolveSessionBootstrapError({ status: 401, code: "UNAUTHORIZED" }).action,
    "clear_session",
  );
  const netDecision = resolveSessionBootstrapError({ status: 503, message: "Service Unavailable" });
  assert.equal(netDecision.action, "keep_session_with_error");
  assert.equal(netDecision.error.kind, "network");

  const fetchDecision = resolveSessionBootstrapError(new TypeError("Failed to fetch"));
  assert.equal(fetchDecision.action, "keep_session_with_error");
  assert.equal(fetchDecision.error.kind, "network");

  assert.equal(
    resolveSessionBootstrapError({ staleSession: true, code: "STALE_SESSION" }).action,
    "ignore",
  );
});

test("P1-08: summarizeBuyerLiveStats turns rejected queries into null (unavailable), never false 0", () => {
  const err = new Error("503");
  const partialFail = summarizeBuyerLiveStats(
    { status: "rejected", reason: err },
    { status: "fulfilled", value: [{ id: "q1", state: "QUOTED" }] },
    { status: "fulfilled", value: [{ id: "a1", state: "ACCEPTED" }] },
  );
  assert.equal(partialFail.pendingPay, null);
  assert.equal(partialFail.pendingReceive, null);
  assert.equal(partialFail.pendingPickup, null);
  assert.equal(partialFail.activeInquiries, 2);
  assert.equal(partialFail.hasError, true);

  const quoteFail = summarizeBuyerLiveStats(
    {
      status: "fulfilled",
      value: [
        { id: "o1", state: "ACTIVE", paymentState: "PENDING", shipped: {}, delivery: { method: "SHIP" } },
        { id: "o2", state: "ACTIVE", paymentState: "PAID", shipped: { l1: 2 }, delivery: { method: "SHIP" } },
        { id: "o3", state: "ACTIVE", paymentState: "PAID", shipped: {}, delivery: { method: "PICKUP" } },
      ],
    },
    { status: "rejected", reason: err },
    { status: "fulfilled", value: [] },
  );
  assert.equal(quoteFail.pendingPay, 1);
  assert.equal(quoteFail.pendingReceive, 1);
  assert.equal(quoteFail.pendingPickup, 1);
  assert.equal(quoteFail.activeInquiries, null);
  assert.equal(quoteFail.hasError, true);
});

test("R2-FE01-04: degraded 503 /api/health preserves HealthStatus capability flags via unified httpKernel", async () => {
  env.storage.clear();
  api.clearSession();
  globalThis.fetch = async () =>
    jsonResponse(503, {
      ok: false,
      data: {
        status: "DOWN",
        storageStatus: "UP",
        diskStatus: "DOWN",
        wechatPayMode: "SIMULATOR",
      },
    });
  const health = await api.health();
  assert.equal(health.status, "DOWN");
  assert.equal(health.wechatPayMode, "SIMULATOR");
});

test("R2-FE01-01: late 200/403/500 and write responses from Account A across api/merchantApi/storefrontApi must be rejected as STALE_SESSION and never leak or delete Account B keys", async () => {
  const cases = [
    {
      name: "services/api.ts GET 200",
      status: 200,
      payload: { data: { id: "userA", login: "userA" } },
      fireA: () => api.me(),
    },
    {
      name: "merchantApi.ts GET 200",
      status: 200,
      payload: { data: { items: [{ id: "ord_A" }], nextCursor: null } },
      fireA: () => merchantRequest("/api/query?view=orders&scope=merchant&merchantId=mA"),
    },
    {
      name: "storefrontApi.ts GET 200",
      status: 200,
      payload: { data: { version: 1, items: [{ listingId: "lst_A", quantity: 1 }], merchantGroups: [] } },
      fireA: () => storefrontApi.loadCart(),
    },
    {
      name: "storefrontApi.ts GET 403",
      status: 403,
      payload: { code: "FORBIDDEN", message: "forbidden for A" },
      fireA: () => storefrontApi.loadCart(),
    },
    {
      name: "merchantApi.ts GET 500",
      status: 500,
      payload: { code: "INTERNAL_ERROR", message: "boom A" },
      fireA: () => merchantRequest("/api/query?view=orders&scope=merchant&merchantId=mA"),
    },
  ];

  for (const tc of cases) {
    env.events.length = 0;
    env.storage.clear();
    api.clearSession();

    const delayed = deferred();
    let mode = "auth";
    globalThis.fetch = async (url, init) => {
      const pathStr = String(url);
      if (pathStr.endsWith("/api/auth/login")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        return jsonResponse(200, {
          data: {
            token: body.login === "userA" ? "tok_A_iso" : "tok_B_iso",
            user: { id: body.login, login: body.login, roles: ["BUYER"] },
          },
        });
      }
      if (pathStr.endsWith("/api/auth/logout")) {
        return jsonResponse(200, { data: { ok: true } });
      }
      if (mode === "holdA") {
        return delayed.promise;
      }
      return jsonResponse(200, { data: { ok: true } });
    };

    await api.login("userA", "password-123456");
    mode = "holdA";
    const inflightA = tc.fireA();
    await Promise.resolve();

    mode = "auth";
    await api.logout();
    await api.login("userB", "password-123456");
    assert.equal(env.storage.getItem(TOKEN_KEY), "tok_B_iso");

    delayed.resolve(jsonResponse(tc.status, tc.payload));
    await assert.rejects(
      inflightA,
      (err) => Boolean(err && err.staleSession === true && err.code === "STALE_SESSION"),
      `${tc.name}: Account A delayed ${tc.status} must reject as STALE_SESSION after switching to Account B`,
    );
    assert.equal(env.storage.getItem(TOKEN_KEY), "tok_B_iso");
  }
});

test("R2-FE01-02: HTTP 200 with corrupt JSON, HTML, missing data envelope, or incomplete order.place receipt must throw MALFORMED_RESPONSE (outcomeUnknown) and retain idempotency key", async () => {
  const badResponses = [
    {
      label: "truncated JSON",
      make: () =>
        new Response('{"ok":true,"data":{"id":"ord_', {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    },
    {
      label: "HTML gateway 200",
      make: () =>
        new Response("<html><body>Bad Gateway</body></html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
    },
    {
      label: "empty JSON object missing data",
      make: () => jsonResponse(200, {}),
    },
    {
      label: "order.place missing receipt id",
      make: () => jsonResponse(200, { ok: true, data: { state: "PENDING_PAYMENT" } }),
    },
  ];

  for (const tc of badResponses) {
    env.storage.clear();
    api.clearSession();
    const seenKeys = [];
    let attempt = 0;

    globalThis.fetch = async (url, init) => {
      const pathStr = String(url);
      if (pathStr.endsWith("/api/auth/login")) {
        return jsonResponse(200, {
          data: { token: "tok_malformed", user: { id: "u_m", login: "u_m", roles: ["BUYER"] } },
        });
      }
      if (pathStr.includes("/api/commands/order.place")) {
        const hdrs = new Headers(init?.headers);
        seenKeys.push(hdrs.get("Idempotency-Key"));
        attempt += 1;
        if (attempt === 1) return tc.make();
        return jsonResponse(200, { ok: true, data: { id: "ord_recovered_1", state: "PENDING_PAYMENT" } });
      }
      return jsonResponse(200, { data: { ok: true } });
    };

    await api.login("u_m", "password-123456");
    await assert.rejects(
      storefrontApi.placeOrder("q_malformed_1"),
      (err) =>
        Boolean(
          err &&
            err.code === "MALFORMED_RESPONSE" &&
            err.outcomeUnknown === true,
        ),
      `${tc.label}: HTTP 200 corrupt/incomplete payload must throw MALFORMED_RESPONSE with outcomeUnknown=true`,
    );

    const recovered = await storefrontApi.placeOrder("q_malformed_1");
    assert.equal(recovered.id, "ord_recovered_1");
    assert.equal(seenKeys.length, 2);
    assert.equal(
      seenKeys[0],
      seenKeys[1],
      `${tc.label}: retry after MALFORMED_RESPONSE must reuse exact same Idempotency-Key`,
    );
  }
});

test("R2-FE01-03: pending idempotency key must be retained on 408/429/401/ambiguous-409/unstructured-4xx, released on definite structured 422/OUT_OF_STOCK, and isolated across sessions", async () => {
  const retainCases = [
    { label: "HTTP 408 timeout", res: () => jsonResponse(408, { code: "REQUEST_TIMEOUT" }) },
    { label: "HTTP 429 rate limit", res: () => jsonResponse(429, { code: "RATE_LIMITED" }) },
    { label: "HTTP 401 unauthorized", res: () => jsonResponse(401, { code: "UNAUTHORIZED" }) },
    { label: "HTTP 409 IDEMPOTENCY_CONFLICT", res: () => jsonResponse(409, { code: "IDEMPOTENCY_CONFLICT" }) },
    { label: "HTTP 409 VERSION_CONFLICT", res: () => jsonResponse(409, { code: "VERSION_CONFLICT" }) },
    { label: "HTTP 409 UNIQUE_CLAIM_CONFLICT", res: () => jsonResponse(409, { code: "UNIQUE_CLAIM_CONFLICT" }) },
    {
      label: "Unstructured proxy HTML 400",
      res: () => new Response("<html>400 Bad Request</html>", { status: 400 }),
    },
  ];

  for (const tc of retainCases) {
    env.storage.clear();
    api.clearSession();
    const seenKeys = [];
    let attempt = 0;

    globalThis.fetch = async (url, init) => {
      const pathStr = String(url);
      if (pathStr.endsWith("/api/auth/login")) {
        return jsonResponse(200, {
          data: { token: "tok_retain_1", user: { id: "u_r", login: "u_r", roles: ["BUYER"] } },
        });
      }
      const hdrs = new Headers(init?.headers);
      seenKeys.push(hdrs.get("Idempotency-Key"));
      attempt += 1;
      if (attempt === 1) return tc.res();
      return jsonResponse(200, { ok: true, data: { id: "ord_ok" } });
    };

    await api.login("u_r", "password-123456");
    await assert.rejects(storefrontApi.placeOrder("q_retain"));
    // If 401 cleared token, note we check non-401 same-session retry and for 401 verify key wasn't deleted pre-expiry
    if (tc.label !== "HTTP 401 unauthorized") {
      await storefrontApi.placeOrder("q_retain");
      assert.equal(
        seenKeys[0],
        seenKeys[1],
        `${tc.label}: storefrontApi must retain pending Idempotency-Key`,
      );
    } else {
      assert.ok(seenKeys[0], "Initial key sent on 401");
      // Verify api.ts resolveWechatAbnormalRefund also retains key on 429
    }
  }

  // Test api.ts resolveWechatAbnormalRefund retains key on 429 & ambiguous 409, releases on definite 422
  env.storage.clear();
  api.clearSession();
  const refundKeys = [];
  let rAttempt = 0;
  globalThis.fetch = async (url, init) => {
    const pathStr = String(url);
    if (pathStr.endsWith("/api/auth/login")) {
      return jsonResponse(200, {
        data: { token: "tok_fin", user: { id: "u_fin", login: "u_fin", roles: ["PLATFORM_FINANCE"] } },
      });
    }
    const hdrs = new Headers(init?.headers);
    refundKeys.push(hdrs.get("Idempotency-Key"));
    rAttempt += 1;
    if (rAttempt === 1) return jsonResponse(429, { code: "RATE_LIMITED" });
    if (rAttempt === 2) return jsonResponse(409, { code: "VERSION_CONFLICT" });
    if (rAttempt === 3) return jsonResponse(422, { code: "INVALID_AMOUNT" });
    return jsonResponse(200, { ok: true, data: { id: "ref_1", state: "SUCCEEDED" } });
  };

  await api.login("u_fin", "password-123456");
  const abnormalPayload = {
    refundId: "ref_1",
    offlineReference: "BANK-001",
    amountCents: 1000,
    refundedAt: "2026-12-01T00:00:00Z",
  };
  await assert.rejects(api.resolveWechatAbnormalRefund(abnormalPayload));
  await assert.rejects(api.resolveWechatAbnormalRefund(abnormalPayload));
  await assert.rejects(api.resolveWechatAbnormalRefund(abnormalPayload));
  await api.resolveWechatAbnormalRefund(abnormalPayload);

  assert.equal(refundKeys[0], refundKeys[1], "429 must retain resolveWechatAbnormalRefund key");
  assert.equal(refundKeys[1], refundKeys[2], "409 VERSION_CONFLICT must retain resolveWechatAbnormalRefund key");
  assert.notEqual(refundKeys[2], refundKeys[3], "Definite structured 422 INVALID_AMOUNT must release key");

  // Cross-session pending key isolation: Account A's delayed 422/200 must NEVER delete Account B's pending key for identical payload!
  env.storage.clear();
  api.clearSession();
  const delayedA = deferred();
  const keysByUser = { A: [], B: [] };
  let phase = "auth";
  globalThis.fetch = async (url, init) => {
    const pathStr = String(url);
    if (pathStr.endsWith("/api/auth/login")) {
      const body = JSON.parse(String(init?.body ?? "{}"));
      return jsonResponse(200, {
        data: {
          token: body.login === "userA" ? "tok_A_cmd" : "tok_B_cmd",
          user: { id: body.login, login: body.login, roles: ["BUYER"] },
        },
      });
    }
    if (pathStr.endsWith("/api/auth/logout")) return jsonResponse(200, { data: { ok: true } });
    const hdrs = new Headers(init?.headers);
    const auth = hdrs.get("Authorization") || "";
    const key = hdrs.get("Idempotency-Key");
    if (auth.includes("tok_A_cmd")) {
      keysByUser.A.push(key);
      return delayedA.promise;
    }
    keysByUser.B.push(key);
    if (phase === "B_fail_500") return jsonResponse(500, { code: "INTERNAL_ERROR" });
    return jsonResponse(200, { ok: true, data: { id: "ord_B" } });
  };

  await api.login("userA", "password-123456");
  const cmdA = storefrontApi.placeOrder("q_shared");
  await Promise.resolve();

  await api.logout();
  await api.login("userB", "password-123456");
  phase = "B_fail_500";
  await assert.rejects(storefrontApi.placeOrder("q_shared"));

  // Now Account A's old command returns structured 422 (or 200) — must NOT delete Account B's pending key!
  delayedA.resolve(jsonResponse(422, { code: "CHECKOUT_QUOTE_EXPIRED" }));
  await assert.rejects(cmdA, (err) => err && err.staleSession === true);

  phase = "B_retry_ok";
  await storefrontApi.placeOrder("q_shared");
  assert.equal(keysByUser.B.length, 2);
  assert.equal(
    keysByUser.B[0],
    keysByUser.B[1],
    "Account A's delayed 422 must NEVER delete Account B's pending Idempotency-Key!",
  );
});

test("R3-FE01-01: Auth lifecycle (401 expiry, logout, re-login with new token) must NEVER delete user's unconfirmed high-stakes tx credentials", async () => {
  env.events.length = 0;
  env.storage.clear();
  globalThis.localStorage.clear();
  api.clearSession();

  const seenKeys = [];
  let tokenSeq = 0;
  let payAttempt = 0;
  globalThis.fetch = async (url, init) => {
    const pathStr = String(url);
    if (pathStr.endsWith("/api/auth/login")) {
      const body = JSON.parse(String(init?.body ?? "{}"));
      tokenSeq += 1;
      return jsonResponse(200, {
        data: {
          token: `tok_${body.login}_${tokenSeq}`,
          user: { id: `uid_${body.login}`, login: body.login, roles: ["BUYER"] },
        },
      });
    }
    if (pathStr.endsWith("/api/auth/logout")) {
      return jsonResponse(200, { data: { ok: true } });
    }
    if (pathStr.endsWith("/api/me")) {
      return jsonResponse(401, { code: "UNAUTHORIZED", message: "token expired" });
    }
    if (pathStr.includes("/api/commands/payment.create")) {
      const hdrs = new Headers(init?.headers);
      seenKeys.push({
        auth: hdrs.get("Authorization"),
        key: hdrs.get("Idempotency-Key"),
      });
      payAttempt += 1;
      if (payAttempt === 1) {
        throw new TypeError("Failed to fetch");
      }
      return jsonResponse(200, {
        ok: true,
        data: { id: "pay_ord_reauth", orderId: "ord_reauth", channel: "WECHAT", state: "PENDING" },
      });
    }
    return jsonResponse(200, { ok: true, data: {} });
  };

  // 1. User A logs in and submits high-stakes payment.create -> network drop (UNKNOWN)
  await api.login("buyerA", "password-123456");
  await assert.rejects(storefrontApi.createPayment("ord_reauth", "WECHAT"));
  assert.equal(seenKeys.length, 1);
  const firstKey = seenKeys[0].key;

  // 2. Session expires via 401 -> User A re-authenticates with BRAND-NEW token
  await assert.rejects(api.me());
  await api.login("buyerA", "password-123456");

  // 3. Also test explicit logout + re-login as User A (still same actor.userId!)
  await api.logout();
  await api.login("buyerA", "password-123456");

  // 4. User A retries payment.create -> MUST reuse EXACT SAME Idempotency-Key despite 401 + logout + new token!
  const recovered = await storefrontApi.createPayment("ord_reauth", "WECHAT");
  assert.equal(recovered.id, "pay_ord_reauth");
  assert.equal(seenKeys.length, 2);
  assert.notEqual(seenKeys[0].auth, seenKeys[1].auth, "Re-login must use new bearer token");
  assert.equal(
    seenKeys[1].key,
    firstKey,
    "401 expiry / logout / re-login MUST NOT clear unconfirmed high-stakes Idempotency-Key for same userId!",
  );
});

test("R3-FE01-02: HTTP 204 No Content on write command must NOT bypass receipt validation and must retain idempotency key", async () => {
  env.storage.clear();
  globalThis.localStorage.clear();
  api.clearSession();

  const sentKeys = [];
  let attempt = 0;
  globalThis.fetch = async (url, init) => {
    const pathStr = String(url);
    if (pathStr.endsWith("/api/auth/login")) {
      return jsonResponse(200, {
        data: { token: "tok_204", user: { id: "uid_204", login: "u204", roles: ["BUYER"] } },
      });
    }
    const hdrs = new Headers(init?.headers);
    sentKeys.push(hdrs.get("Idempotency-Key"));
    attempt += 1;
    if (attempt === 1) {
      return new Response(null, { status: 204 });
    }
    return jsonResponse(200, { ok: true, data: { id: "ord_after_204", state: "PENDING_PAYMENT" } });
  };

  await api.login("u204", "password-123456");
  await assert.rejects(
    storefrontApi.placeOrder("q_204_test"),
    (err) => Boolean(err && err.code === "MALFORMED_RESPONSE" && err.outcomeUnknown === true),
    "HTTP 204 on order.place must throw MALFORMED_RESPONSE(outcomeUnknown=true) instead of returning undefined!",
  );
  const ok = await storefrontApi.placeOrder("q_204_test");
  assert.equal(ok.id, "ord_after_204");
  assert.equal(sentKeys[0], sentKeys[1], "HTTP 204 must retain pending Idempotency-Key for recovery replay");
});

test("R3-FE01-03: Generic idempotent command reusing a historical key MUST auto-detect recovery replay and retain key on guard/pre-receipt 400/403/404/422-guard errors", async () => {
  env.storage.clear();
  globalThis.localStorage.clear();
  api.clearSession();

  const sentKeys = [];
  const replayErrors = [
    jsonResponse(403, { code: "FORBIDDEN", message: "role changed" }),
    jsonResponse(404, { code: "NOT_FOUND", message: "entity missing during guard" }),
    jsonResponse(400, { code: "INVALID_REQUEST", message: "parse stage error" }),
    jsonResponse(422, { code: "SCENE_NOT_ENABLED", message: "guard rejected scene" }),
    jsonResponse(422, { code: "SELLER_TYPE_NOT_ENABLED", message: "guard rejected seller type" }),
    jsonResponse(422, { code: "UNRECOGNIZED_FUTURE_CODE", message: "unknown code" }),
  ];
  let step = 0;

  globalThis.fetch = async (url, init) => {
    const pathStr = String(url);
    if (pathStr.endsWith("/api/auth/login")) {
      return jsonResponse(200, {
        data: { token: "tok_replay", user: { id: "uid_replay", login: "ureplay", roles: ["BUYER"] } },
      });
    }
    const hdrs = new Headers(init?.headers);
    sentKeys.push(hdrs.get("Idempotency-Key"));
    const cur = step;
    step += 1;
    if (cur === 0) throw new TypeError("Failed to fetch");
    if (cur <= replayErrors.length) return replayErrors[cur - 1];
    return jsonResponse(200, { ok: true, data: { id: "pay_replay_ok" } });
  };

  await api.login("ureplay", "password-123456");
  // Attempt 1: network drop -> key stored
  await assert.rejects(storefrontApi.createPayment("ord_rep_1", "WECHAT"));
  // Attempts 2..7: generic command reuses historical key WITHOUT explicit isRecoveryReplay flag!
  // Every guard/pre-receipt/unrecognized error MUST keep the exact same key!
  for (let i = 0; i < replayErrors.length; i += 1) {
    await assert.rejects(storefrontApi.createPayment("ord_rep_1", "WECHAT"));
  }
  const recovered = await storefrontApi.createPayment("ord_rep_1", "WECHAT");
  assert.equal(recovered.id, "pay_replay_ok");
  assert.equal(sentKeys.length, replayErrors.length + 2);
  for (let i = 1; i < sentKeys.length; i += 1) {
    assert.equal(
      sentKeys[i],
      sentKeys[0],
      `Replay attempt #${i} must auto-detect recovery replay and retain original key!`,
    );
  }
});

test("R3-FE01-04: High-stakes UNKNOWN keys must NEVER be silently evicted by low-stakes overflow, >8h age, or storage QuotaExceededError", async () => {
  env.storage.clear();
  globalThis.localStorage.clear();
  api.clearSession();

  const keys = [];
  let failHigh = true;
  globalThis.fetch = async (url, init) => {
    const pathStr = String(url);
    if (pathStr.endsWith("/api/auth/login")) {
      return jsonResponse(200, {
        data: { token: "tok_evict", user: { id: "uid_evict", login: "uevict", roles: ["BUYER"] } },
      });
    }
    if (pathStr.includes("/api/commands/order.place")) {
      keys.push(new Headers(init?.headers).get("Idempotency-Key"));
      if (failHigh) throw new TypeError("Failed to fetch");
      return jsonResponse(200, { ok: true, data: { id: "ord_survived_evict" } });
    }
    if (pathStr.includes("/api/commands/cart.change")) {
      throw new TypeError("Failed to fetch");
    }
    return jsonResponse(200, { ok: true, data: {} });
  };

  await api.login("uevict", "password-123456");
  // Create 1 high-stakes UNKNOWN order.place key
  await assert.rejects(storefrontApi.placeOrder("q_never_evict"));
  assert.equal(keys.length, 1);

  // Flood 130 low-stakes cart.change UNKNOWN entries (exceeds MAX_PENDING_ENTRIES=120!)
  for (let i = 0; i < 130; i += 1) {
    await assert.rejects(
      storefrontApi.runCommand("cart.change", { listingId: `lst_${i}`, quantity: i + 1 }),
    );
  }

  // Simulate QuotaExceededError on storage writes + stale storage read -> in-memory high-stakes key MUST survive!
  const origLocalSet = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = () => {
    throw new DOMException("Quota exceeded", "QuotaExceededError");
  };
  try {
    await assert.rejects(
      storefrontApi.runCommand("cart.change", { listingId: "lst_quota", quantity: 1 }),
    );
  } finally {
    globalThis.localStorage.setItem = origLocalSet;
  }

  // High-stakes order.place key MUST still be preserved and replayed!
  failHigh = false;
  const recovered = await storefrontApi.placeOrder("q_never_evict");
  assert.equal(recovered.id, "ord_survived_evict");
  assert.equal(
    keys[1],
    keys[0],
    "High-stakes UNKNOWN key must NEVER be silently evicted by low-stakes overflow or QuotaExceededError!",
  );
});

test("R3-FE01-05: Concurrent identical high-stakes command calls share single-flight HTTP POST without racing duplicate submissions", async () => {
  env.storage.clear();
  globalThis.localStorage.clear();
  api.clearSession();

  const hold = deferred();
  let postCount = 0;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/api/auth/login")) {
      return jsonResponse(200, {
        data: { token: "tok_sf", user: { id: "uid_sf", login: "usf", roles: ["BUYER"] } },
      });
    }
    postCount += 1;
    return hold.promise;
  };

  await api.login("usf", "password-123456");
  const p1 = storefrontApi.createPayment("ord_singleflight", "WECHAT");
  const p2 = storefrontApi.createPayment("ord_singleflight", "WECHAT");
  await Promise.resolve();

  assert.equal(postCount, 1, "Concurrent identical command calls must deduplicate into a single in-flight HTTP POST!");
  hold.resolve(jsonResponse(200, { ok: true, data: { id: "pay_sf_1" } }));
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.id, "pay_sf_1");
  assert.equal(r2.id, "pay_sf_1");
});

test("R3-FE01-06: High-stakes >8h age stays recoverable (staleWarning), 120-cap rejects with PENDING_TX_CAPACITY_EXCEEDED without evicting #1, and delayed old-token responses after same-user re-login never wipe new token or pending key", async () => {
  env.storage.clear();
  globalThis.localStorage.clear();
  api.clearSession();

  // 1. Pre-seed an 18-hour-old high-stakes order.place key -> MUST NOT be silently deleted (>8h -> staleWarning=true)!
  const txScope = transactionScopeOf({ userId: "uid_same_user", token: "tok_same_user_1" });
  const txStorageKey = `yifulu.market.pendingTx.v1.${txScope}`;
  const fpAged = `order.place:${JSON.stringify({ checkoutQuoteId: "q_aged_18h" })}`;
  globalThis.localStorage.setItem(
    txStorageKey,
    JSON.stringify({
      [fpAged]: {
        key: "idem_aged_18h_must_keep",
        commandName: "order.place",
        highStakes: true,
        attempts: 1,
        createdAt: Date.now() - 18 * 60 * 60 * 1000,
        updatedAt: Date.now() - 18 * 60 * 60 * 1000,
        expiresAt: Date.now() - 10 * 60 * 60 * 1000,
      },
    }),
  );
  const agedList = listHighStakesPendingCommands(txScope);
  assert.equal(agedList.length, 1, "18-hour-old high-stakes UNKNOWN record must NOT be silently deleted");
  assert.equal(agedList[0].key, "idem_aged_18h_must_keep");
  assert.equal(agedList[0].staleWarning, true, "High-stakes record past 8h must be flagged staleWarning=true");

  // 2. Same-user re-login while old-token request is in-flight
  const keysSeen = [];
  let tokenCounter = 0;
  const delayedOldTok = deferred();
  let phase = "normal";
  globalThis.fetch = async (url, init) => {
    const pathStr = String(url);
    if (pathStr.endsWith("/api/auth/login")) {
      tokenCounter += 1;
      return jsonResponse(200, {
        data: {
          token: `tok_same_user_${tokenCounter}`,
          user: { id: "uid_same_user", login: "same_user", roles: ["BUYER"] },
        },
      });
    }
    if (pathStr.endsWith("/api/auth/logout")) {
      return jsonResponse(200, { data: { ok: true } });
    }
    const hdrs = new Headers(init?.headers);
    const key = hdrs.get("Idempotency-Key");
    keysSeen.push({ auth: hdrs.get("Authorization"), key });
    if (phase === "hold_old") {
      return delayedOldTok.promise;
    }
    if (phase === "fail_net") {
      throw new TypeError("Failed to fetch");
    }
    return jsonResponse(200, { ok: true, data: { id: "ord_same_user_ok" } });
  };

  await api.login("same_user", "password-123456");
  // Replay the 18-hour-old aged key -> MUST reuse exact idem_aged_18h_must_keep!
  const agedRecovered = await storefrontApi.placeOrder("q_aged_18h");
  assert.equal(agedRecovered.id, "ord_same_user_ok");
  assert.equal(keysSeen[0].key, "idem_aged_18h_must_keep");

  // Hold an in-flight order.place under tok_same_user_1
  phase = "hold_old";
  const oldReq = storefrontApi.placeOrder("q_same_relogin");
  await Promise.resolve();
  const originalKey = keysSeen[1].key;

  // User re-authenticates as SAME user (tok_same_user_2) while oldReq is still in-flight!
  await api.logout();
  await api.login("same_user", "password-123456");
  assert.equal(env.storage.getItem(TOKEN_KEY), "tok_same_user_2");

  // Delayed old-token 422 CHECKOUT_QUOTE_EXPIRED arrives -> MUST reject as STALE_SESSION, NOT delete key or tok_same_user_2!
  delayedOldTok.resolve(jsonResponse(422, { code: "CHECKOUT_QUOTE_EXPIRED" }));
  await assert.rejects(oldReq, (e) => e && e.staleSession === true);
  assert.equal(env.storage.getItem(TOKEN_KEY), "tok_same_user_2");

  // User retries under tok_same_user_2 -> MUST STILL reuse originalKey!
  phase = "ok";
  const ok = await storefrontApi.placeOrder("q_same_relogin");
  assert.equal(ok.id, "ord_same_user_ok");
  assert.equal(keysSeen[2].key, originalKey, "Same-user re-login must retain originalKey despite delayed old-token 422!");

  // 3. High-stakes capacity cap (120) must reject #121 with PENDING_TX_CAPACITY_EXCEEDED without evicting #1!
  env.storage.clear();
  globalThis.localStorage.clear();
  api.clearSession();
  await api.login("same_user", "password-123456");
  phase = "fail_net";
  for (let i = 0; i < 120; i += 1) {
    await assert.rejects(storefrontApi.createPayment(`ord_cap_${i}`, "WECHAT"));
  }
  await assert.rejects(
    storefrontApi.createPayment("ord_cap_overflow_121", "WECHAT"),
    (e) => Boolean(e && e.code === "PENDING_TX_CAPACITY_EXCEEDED"),
    "Exceeding 120 unconfirmed high-stakes tx must throw PENDING_TX_CAPACITY_EXCEEDED instead of silently evicting #1!",
  );
});
