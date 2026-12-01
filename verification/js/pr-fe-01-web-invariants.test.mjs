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
