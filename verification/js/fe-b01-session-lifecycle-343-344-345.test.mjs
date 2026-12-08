import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { createServer, createServerModuleRunner } = await import(
  pathToFileURL(admin.resolve("vite"))
);
const { act, createElement } = admin("react");
const { createRoot } = admin("react-dom/client");

const srcRoot = new URL("../../clients/admin-web/src/", import.meta.url);
const srcPath = (rel) => fileURLToPath(new URL(rel, srcRoot));

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function createSessionHarness(t) {
  const storage = new Map();
  const dispatched = [];
  const originalEnvLive = process.env.VITE_LIVE_MODE;
  process.env.VITE_LIVE_MODE = "true";

  const originalDescriptors = [
    "sessionStorage",
    "window",
    "IS_REACT_ACT_ENVIRONMENT",
  ].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);

  const host = new EventTarget();
  host.HTMLIFrameElement = class {};
  const origDispatch = host.dispatchEvent.bind(host);
  host.dispatchEvent = (event) => {
    dispatched.push({
      type: event.type,
      detail: "detail" in event ? event.detail : undefined,
    });
    return origDispatch(event);
  };
  const doc = Object.assign(new EventTarget(), {
    nodeType: 9,
    defaultView: host,
  });
  const container = Object.assign(new EventTarget(), {
    nodeType: 1,
    tagName: "DIV",
    ownerDocument: doc,
  });

  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
      clear: () => storage.clear(),
    },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: host,
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const server = await createServer({
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, ws: false },
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
  });
  const runner = createServerModuleRunner(server.environments.ssr);
  const root = createRoot(container);

  t.after(async () => {
    act(() => root.unmount());
    await runner.close();
    await server.close();
    if (originalEnvLive === undefined) delete process.env.VITE_LIVE_MODE;
    else process.env.VITE_LIVE_MODE = originalEnvLive;
    for (const [key, desc] of originalDescriptors) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  });

  const apiMod = await runner.import(srcPath("services/api.ts"));
  const guardMod = await runner.import(srcPath("services/sessionGuard.ts"));
  const hookMod = await runner.import(srcPath("hooks/useConsoleSession.ts"));
  const merchantMod = await runner.import(
    srcPath("pages/merchant/merchantApi.ts"),
  );
  const storefrontMod = await runner.import(
    srcPath("pages/storefront/storefrontApi.ts"),
  );

  return {
    storage,
    dispatched,
    root,
    apiMod,
    guardMod,
    hookMod,
    merchantMod,
    storefrontMod,
  };
}

test("Issue #343: api.logout() clears token/storage/epoch synchronously before /api/auth/logout settles and prevents zombie me() re-login", async (t) => {
  const { storage, dispatched, apiMod, guardMod, storefrontMod } =
    await createSessionHarness(t);
  const { api, getSessionEpoch } = apiMod;
  const { storefrontApi } = storefrontMod;

  const fetchMock = t.mock.method(globalThis, "fetch");
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({
      data: { token: "tok_logout_343", user: { id: "u_343", login: "buyer343" } },
    }),
  );
  await api.login("buyer343", "pw");
  assert.equal(api.hasSession(), true);
  assert.equal(storefrontApi.hasSessionToken(), true);
  assert.equal(storage.get("yifulu.market.console.token"), "tok_logout_343");

  const epochBeforeLogout = getSessionEpoch();
  const guardEpochBeforeLogout = guardMod.getSessionEpoch();
  const logoutDeferred = createDeferred();
  let capturedAuthHeader = null;
  let capturedUrl = null;

  fetchMock.mock.mockImplementationOnce(async (url, init) => {
    capturedUrl = String(url);
    capturedAuthHeader = new Headers(init?.headers).get("Authorization");
    return logoutDeferred.promise;
  });

  // Trigger logout WITHOUT awaiting yet: local session MUST already be cleared synchronously!
  const logoutPromise = api.logout();
  assert.equal(
    api.hasSession(),
    false,
    "memory token must clear synchronously before /api/auth/logout completes",
  );
  assert.equal(
    storefrontApi.hasSessionToken(),
    false,
    "storefrontApi.hasSessionToken() must be false immediately to prevent cold-load /api/me zombie probe",
  );
  assert.equal(storage.has("yifulu.market.console.token"), false);
  assert.equal(storage.has("market.console.token"), false);
  assert.equal(getSessionEpoch(), epochBeforeLogout + 1);
  assert.equal(guardMod.getSessionEpoch(), guardEpochBeforeLogout + 1);
  assert.equal(capturedUrl, "/api/auth/logout");
  assert.equal(capturedAuthHeader, "Bearer tok_logout_343");

  // Even if /api/auth/logout returns 401 (already revoked/expired), no fake expiry event may fire
  logoutDeferred.resolve(
    Response.json({ code: "UNAUTHORIZED", message: "revoked" }, { status: 401 }),
  );
  await logoutPromise;
  assert.deepEqual(dispatched, []);

  // Also verify cold-load logout works when token exists only in sessionStorage (memory token empty)
  storage.set("yifulu.market.console.token", "tok_storage_only_343");
  let storageLogoutAuth = null;
  fetchMock.mock.mockImplementationOnce(async (_url, init) => {
    storageLogoutAuth = new Headers(init?.headers).get("Authorization");
    return Response.json({ ok: true });
  });
  const storageLogoutPromise = api.logout();
  assert.equal(storage.has("yifulu.market.console.token"), false);
  assert.equal(storefrontApi.hasSessionToken(), false);
  await storageLogoutPromise;
  assert.equal(storageLogoutAuth, "Bearer tok_storage_only_343");
  assert.deepEqual(dispatched, []);
});

test("Issue #344: login/register 401 and unauthenticated 401 NEVER dispatch market-auth-expired or clear session", async (t) => {
  const { storage, dispatched, apiMod, guardMod, merchantMod } =
    await createSessionHarness(t);
  const { api } = apiMod;
  const { merchantRequest } = merchantMod;

  // Verify public auth path classifier including query strings and trailing slashes
  assert.equal(guardMod.isPublicAuthPath("/api/auth/login"), true);
  assert.equal(guardMod.isPublicAuthPath("/api/auth/login?next=%2Fmarket"), true);
  assert.equal(guardMod.isPublicAuthPath("/api/auth/register/"), true);
  assert.equal(guardMod.isPublicAuthPath("/api/auth/wechat?code=abc"), true);
  assert.equal(guardMod.isPublicAuthPath("/api/auth/logout"), true);
  assert.equal(guardMod.isPublicAuthPath("https://example.com/api/auth/login?a=1"), true);
  assert.equal(guardMod.isPublicAuthPath("/api/me"), false);
  assert.equal(guardMod.isPublicAuthPath("/api/auth/login/extra"), false);

  const fetchMock = t.mock.method(globalThis, "fetch");

  // 1. Logged-out wrong password / disabled account login 401 must throw ApiClientError without dispatching event
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json(
      { code: "INVALID_CREDENTIALS", message: "账号或密码错误" },
      { status: 401 },
    ),
  );
  await assert.rejects(api.login("buyer_344", "wrong-pass"), {
    status: 401,
    code: "INVALID_CREDENTIALS",
  });
  assert.deepEqual(dispatched, []);

  // 2. Unauthenticated merchantRequest 401 must NOT dispatch market-auth-expired
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ code: "UNAUTHORIZED" }, { status: 401 }),
  );
  await assert.rejects(merchantRequest("/api/me"), { status: 401 });
  assert.deepEqual(dispatched, []);

  // 3. Even while another session is active, a failed /api/auth/login 401 must NOT wipe active session or emit event
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({
      data: { token: "tok_active_344", user: { id: "u_active_344" } },
    }),
  );
  await api.login("active_user", "right-pass");
  assert.equal(api.hasSession(), true);

  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json(
      { code: "INVALID_CREDENTIALS", message: "账号或密码错误" },
      { status: 401 },
    ),
  );
  await assert.rejects(api.login("other_user", "wrong-pass"), {
    status: 401,
    code: "INVALID_CREDENTIALS",
  });
  assert.equal(api.hasSession(), true);
  assert.equal(storage.get("yifulu.market.console.token"), "tok_active_344");
  assert.deepEqual(dispatched, []);
});

test("Issue #345: 403 ACCOUNT_DISABLED clears session, emits market-auth-cleared(account_disabled), resets console hook, and suppresses stale 403", async (t) => {
  const { storage, dispatched, root, apiMod, guardMod, hookMod, merchantMod, storefrontMod } =
    await createSessionHarness(t);
  const { api, getSessionEpoch } = apiMod;
  const { merchantRequest } = merchantMod;
  const { storefrontApi } = storefrontMod;

  const fetchMock = t.mock.method(globalThis, "fetch");

  const activeUser = {
    id: "u_disabled_345",
    login: "buyer345",
    platformRoles: [],
    merchants: [{ id: "m_345" }],
  };
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_345_1", user: activeUser } }),
  );
  await api.login("buyer345", "pw");

  const reasons = [];
  const toasts = [];
  let sessionState;
  t.mock.method(api, "me", async () => activeUser);

  function Harness() {
    const session = hookMod.useConsoleSession(true);
    hookMod.useConsoleSessionExpiry(session.resetSession, (reason) => {
      reasons.push(reason);
      if (reason === "account_disabled") {
        toasts.push("当前账号已被停用，请联系平台管理员");
      } else if (guardMod.shouldNotifySessionExpired(reason)) {
        toasts.push("登录会话已过期，请重新登录");
      }
    });
    sessionState = session;
    return null;
  }

  await act(async () => {
    root.render(createElement(Harness));
  });
  assert.equal(sessionState.liveUser?.id, "u_disabled_345");

  // 1. Platform/apiCore request returning 403 ACCOUNT_DISABLED kicks user out with reason="account_disabled"
  const epochBefore = getSessionEpoch();
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json(
      { code: "ACCOUNT_DISABLED", message: "账号已停用" },
      { status: 403 },
    ),
  );
  await act(async () => {
    await assert.rejects(api.resource("orders", "ord_1"), {
      status: 403,
      code: "ACCOUNT_DISABLED",
    });
  });

  assert.equal(api.hasSession(), false);
  assert.equal(storage.has("yifulu.market.console.token"), false);
  assert.equal(getSessionEpoch(), epochBefore + 1);
  assert.equal(sessionState.liveUser, null);
  assert.equal(sessionState.selectedMerchantId, "");
  assert.deepEqual(dispatched, [
    { type: guardMod.SESSION_CLEARED_EVENT, detail: { reason: "account_disabled" } },
  ]);
  assert.deepEqual(reasons, ["account_disabled"]);
  assert.deepEqual(toasts, ["当前账号已被停用，请联系平台管理员"]);

  // 2. Merchant and Storefront clients also handle 403 ACCOUNT_DISABLED identically, while plain 403 FORBIDDEN does NOT log out
  for (const [label, call] of [
    ["merchant", () => merchantRequest("/api/query?view=orders&scope=merchant")],
    ["storefront", () => storefrontApi.loadCart()],
  ]) {
    dispatched.length = 0;
    fetchMock.mock.mockImplementationOnce(async () =>
      Response.json({ data: { token: `tok_${label}_345`, user: activeUser } }),
    );
    await api.login(`user_${label}`, "pw");

    // Plain 403 FORBIDDEN must preserve session
    fetchMock.mock.mockImplementationOnce(async () =>
      Response.json({ code: "FORBIDDEN", message: "无权限" }, { status: 403 }),
    );
    await assert.rejects(call(), { status: 403, code: "FORBIDDEN" });
    assert.equal(api.hasSession(), true);
    assert.deepEqual(dispatched, []);

    // 403 ACCOUNT_DISABLED must clear session & emit account_disabled
    fetchMock.mock.mockImplementationOnce(async () =>
      Response.json({ code: "ACCOUNT_DISABLED", message: "已停用" }, { status: 403 }),
    );
    await act(async () => {
      await assert.rejects(call(), { status: 403, code: "ACCOUNT_DISABLED" });
    });
    assert.equal(api.hasSession(), false);
    assert.equal(storage.has("yifulu.market.console.token"), false);
    assert.deepEqual(dispatched, [
      { type: guardMod.SESSION_CLEARED_EVENT, detail: { reason: "account_disabled" } },
    ]);
  }

  // 3. Stale 403 ACCOUNT_DISABLED from superseded session A must NOT clear newly logged-in session B
  dispatched.length = 0;
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_stale_A", user: { id: "u_A" } } }),
  );
  await api.login("userA", "pw");
  const stale403 = createDeferred();
  fetchMock.mock.mockImplementation(async (url) => {
    if (String(url).includes("/api/auth/login")) {
      return Response.json({
        data: { token: "tok_fresh_B", user: { id: "u_B" } },
      });
    }
    return stale403.promise;
  });
  const pendingA = storefrontApi.loadCart();
  await api.login("userB", "pw");
  const epochB = getSessionEpoch();
  await act(async () => {
    stale403.resolve(
      Response.json({ code: "ACCOUNT_DISABLED" }, { status: 403 }),
    );
    await assert.rejects(pendingA, { status: 403, code: "ACCOUNT_DISABLED" });
  });
  assert.equal(api.hasSession(), true);
  assert.equal(storage.get("yifulu.market.console.token"), "tok_fresh_B");
  assert.equal(getSessionEpoch(), epochB);
  assert.deepEqual(dispatched, []);
});
