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

const { RequestEpochController, classifyQueryError } = await import(
  "../../clients/admin-web/src/utils/useRequestEpoch.ts"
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

test("P1-08: App.tsx /api/me bootstrap must NOT clear session on 5xx/network errors", () => {
  const appSrc = fs.readFileSync(
    path.join(repoRoot, "clients/admin-web/src/App.tsx"),
    "utf8",
  );
  // Extract the initial api.me() bootstrap effect
  const meIdx = appSrc.indexOf(".me()\n");
  assert.ok(meIdx > 0, "Expected api.me() bootstrap in App.tsx");
  const slice = appSrc.slice(meIdx, meIdx + 600);
  assert.equal(
    /\.catch\(\(\)\s*=>\s*\{\s*if\s*\(!cancelled\)\s*\{\s*api\.clearSession\(\);/.test(
      slice,
    ),
    false,
    "App.tsx /api/me .catch() unconditionally clears session even on network/5xx errors!",
  );
});

test("P1-08: StorefrontApp.tsx buyerStats must represent failed queries as null (unavailable), not 0", () => {
  const sfSrc = fs.readFileSync(
    path.join(
      repoRoot,
      "clients/admin-web/src/pages/storefront/StorefrontApp.tsx",
    ),
    "utf8",
  );
  assert.equal(
    sfSrc.includes('const ords = ordRes.status === "fulfilled" ? ordRes.value : [];'),
    false,
    "StorefrontApp.tsx still turns rejected buyer orders query into [] (false 0 badge)!",
  );
  assert.equal(
    sfSrc.includes('const quos = quoRes.status === "fulfilled" ? quoRes.value : [];'),
    false,
    "StorefrontApp.tsx still turns rejected buyer quotes query into [] (false 0 badge)!",
  );
});
