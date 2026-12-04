import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));

const { act, createElement } = admin("react");
const { createRoot } = admin("react-dom/client");
const {
  api, useConsoleSession, useConsoleSessionExpiry, useConsoleToasts, useWorkspaceDatasets,
  formatPlatformRole, formatMerchantRole, computePlatformPendingCounts, replaceById,
} = await testImports();

async function testImports() {
  // Import the same API singleton as the hooks so tests can control just the I/O.
  const src = fileURLToPath(new URL("../../clients/admin-web/src/", import.meta.url)).replaceAll("\\", "/");
  const entry = "virtual:console-hooks-test";
  const modules = ["services/api", "hooks/useConsoleSession", "hooks/useConsoleToasts", "hooks/useWorkspaceDatasets"];
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: () => null } });
  try {
    return (await runnerImport(entry, { plugins: [{
      name: "console-hooks-test-entry",
      resolveId(id) { if (id === entry) return "\0" + entry; },
      load(id) {
        if (id === "\0" + entry) return modules.map(name => `export * from "/@fs/${src}${name}.ts";`).join("\n");
      },
    }] })).module;
  } finally {
    if (storage) Object.defineProperty(globalThis, "sessionStorage", storage);
    else delete globalThis.sessionStorage;
  }
}

// The probe renders null. React only needs an event target to mount its root.
function mountHook(t, hook, initialProps) {
  const host = new EventTarget();
  host.HTMLIFrameElement = class {};
  const document = Object.assign(new EventTarget(), { nodeType: 9, defaultView: host });
  const container = Object.assign(new EventTarget(), { nodeType: 1, tagName: "DIV", ownerDocument: document });
  globalThis.window = host;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(container);
  let value;
  let mounted = true;
  function Probe({ input }) {
    value = hook(input);
    return null;
  }
  function render(input) {
    act(() => root.render(createElement(Probe, { input })));
  }
  function unmount() {
    if (mounted) act(() => root.unmount());
    mounted = false;
  }
  t.after(() => {
    unmount();
    delete globalThis.window;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  render(initialProps);
  return { get value() { return value; }, render, unmount, host };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("platform roles retain labels, unknown codes and supplied order", () => {
  assert.equal(formatPlatformRole(null), "平台岗位");
  assert.equal(formatPlatformRole({ platformRoles: [] }), "平台自定义角色");
  assert.equal(formatPlatformRole({ platformRoles: ["SUPPORT", "ADMIN", "CUSTOM", "REVIEWER", "FINANCE"] }),
    "售后与客服专员 / 平台管理员 / CUSTOM / 准入与商品审核员 / 财务核验员");
});

test("merchant owners take precedence over staff roles", () => {
  assert.equal(formatMerchantRole(undefined), "商家成员");
  assert.equal(formatMerchantRole({ roles: [] }), "商家成员");
  assert.equal(formatMerchantRole({ owner: true, roles: ["CATALOG"] }), "企业主账号");
  assert.equal(formatMerchantRole({ roles: ["FULFILLMENT", "CUSTOM", "AFTERSALES", "CATALOG"] }),
    "仓储履约专员 / CUSTOM / 售后服务专员 / 商品与报价专员");
});

const datasets = {
  enrichedMerchants: [{ status: "PENDING" }, { status: "ACTIVE" }],
  products: [
    { mode: "clearance", status: "PENDING_REVIEW" }, { mode: "clearance", status: "PUBLISHED" },
    { mode: "wholesale", status: "PENDING_REVIEW" },
  ],
  afterSalesList: [{ status: "平台介入" }, { rawState: "DISPUTED" }, { rawState: "CLOSED" }],
  pendingOrderCount: 3,
};

test("missing summary falls back to loaded records with mode-specific finance counts", () => {
  for (const isLive of [true, false]) {
    assert.deepEqual(computePlatformPendingCounts({ ...datasets, dashboardSummary: null, isLive }),
      { merchants: 1, clearance: 1, wholesale: 1, orders: 3, aftersales: 2, finance: isLive ? 0 : 2 });
  }
});

test("summary counts win per field, including zero, and live finance sums all three queues", () => {
  const dashboardSummary = {
    pendingMerchantReviews: 0, pendingClearanceReviews: 8, disputedAfterSales: 0,
    pendingShipments: 99, pendingPayments: 1, pendingRefunds: 3, pendingInvoices: 5,
  };
  for (const isLive of [true, false]) {
    assert.deepEqual(computePlatformPendingCounts({ ...datasets, dashboardSummary, isLive }),
      { merchants: 0, clearance: 8, wholesale: 1, orders: 3, aftersales: 0, finance: isLive ? 9 : 2 });
  }
});

test("record replacement preserves order, unrelated records and the original list", () => {
  const first = { id: "1" };
  const original = { id: "2", name: "before" };
  const updated = { id: "2", name: "after" };
  const items = Object.freeze([first, original]);
  const result = replaceById(items, updated);
  assert.deepEqual(result, [first, updated]);
  assert.equal(result[0], first);
  assert.equal(items[1], original);
  assert.deepEqual(replaceById(items, { id: "3" }), items);
});

test("toast replacement, eviction, dismissal and unmount release the corresponding timers", t => {
  const probe = mountHook(t, useConsoleToasts);
  const timers = new Map();
  let handle = 0;
  t.mock.method(Date, "now", () => 1700000000000);
  t.mock.method(Math, "random", () => 0.5);
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    timers.set(++handle, { callback, delay });
    return handle;
  });
  t.mock.method(globalThis, "clearTimeout", id => timers.delete(id));

  const send = (text, tone) => act(() => probe.value.notify(text, tone));
  send("same", "info");
  send("same", "warning");
  assert.deepEqual(probe.value.toastMessages.map(m => m.tone), ["info", "warning"]);
  const [first, second] = probe.value.toastMessages;
  assert.ok(second.id > first.id);
  send("same", "info");
  assert.deepEqual([...timers.keys()], [2, 3]);
  const replacement = probe.value.toastMessages[1];
  assert.equal(probe.value.toastMessages[0], second);
  assert.ok(replacement.id > second.id);
  send("other", "success");
  assert.deepEqual([...timers.keys()], [3, 4]);
  assert.deepEqual(probe.value.toastMessages.map(m => m.text), ["same", "other"]);
  assert.ok(probe.value.toastMessages[1].id > replacement.id);
  const timer = timers.get(3);
  assert.equal(timer.delay, 2600);
  timers.delete(3);
  act(timer.callback);
  assert.deepEqual(probe.value.toastMessages.map(m => m.text), ["other"]);
  send("last", "info");
  assert.equal(timers.size, 2);
  probe.unmount();
  probe.value.notify("late completion");
  assert.equal(timers.size, 0);
});

const user = { id: "u", platformRoles: ["ADMIN"], merchants: [{ id: "a" }, { id: "b" }] };

function mountSession(t) {
  const restore = deferred();
  const logout = deferred();
  t.mock.method(api, "isLive", () => true);
  t.mock.method(api, "hasSession", () => true);
  const me = t.mock.method(api, "me", () => restore.promise);
  const clear = t.mock.method(api, "clearSession", () => {});
  t.mock.method(api, "logout", () => logout.promise);
  const expired = t.mock.fn();
  const probe = mountHook(t, () => {
    const session = useConsoleSession(true);
    useConsoleSessionExpiry(session.resetSession, expired);
    return session;
  });
  assert.equal(me.mock.callCount(), 1);
  assert.equal(probe.value.sessionChecking, true);
  return { probe, restore, logout, clear, expired };
}

test("session restore and membership changes reconcile the selected merchant", async t => {
  const { probe, restore, clear } = mountSession(t);
  await act(async () => restore.resolve(user));
  assert.equal(probe.value.liveUser, user);
  assert.equal(probe.value.sessionChecking, false);
  assert.equal(probe.value.selectedMerchantId, "a");
  act(() => probe.value.setSelectedMerchantId("b"));
  assert.equal(probe.value.currentMerchant.id, "b");
  act(() => probe.value.setLiveUser({ ...user, merchants: [user.merchants[0]] }));
  assert.equal(probe.value.selectedMerchantId, "a");
  act(() => probe.value.setLiveUser({ ...user, merchants: [] }));
  assert.equal(probe.value.selectedMerchantId, "");
  assert.equal(probe.value.currentMerchant, undefined);
  assert.equal(clear.mock.callCount(), 0);
});

test("failed session restore clears credentials and finishes checking", async t => {
  const { probe, restore, clear } = mountSession(t);
  await act(async () => restore.reject(new Error("restore failed")));
  assert.equal(clear.mock.callCount(), 1);
  assert.equal(probe.value.liveUser, null);
  assert.equal(probe.value.sessionChecking, false);
});

for (const outcome of ["resolve", "reject"]) {
  test(`unmount cancels session restore before ${outcome}`, async t => {
    const { probe, restore, clear, expired } = mountSession(t);
    probe.unmount();
    await act(async () => restore[outcome](user));
    assert.equal(clear.mock.callCount(), 0);
    assert.equal(probe.value.liveUser, null);
    probe.host.dispatchEvent(new Event("market-auth-expired"));
    assert.equal(expired.mock.callCount(), 0);
  });
}

test("expiry resets the active session and invokes cleanup during dispatch", async t => {
  const { probe, restore, expired } = mountSession(t);
  await act(async () => restore.resolve(user));
  act(() => {
    probe.host.dispatchEvent(new Event("market-auth-expired"));
    assert.equal(expired.mock.callCount(), 1);
  });
  assert.equal(probe.value.liveUser, null);
  assert.equal(probe.value.selectedMerchantId, "");
});

test("logout resets immediately, returns the channel promise and invalidates an older restore", async t => {
  const { probe, logout, restore } = mountSession(t);
  act(() => probe.value.setLiveUser(user));
  assert.equal(probe.value.selectedMerchantId, "a");
  const cleanup = t.mock.fn();
  act(() => {
    assert.equal(probe.value.logout(cleanup), logout.promise);
    assert.equal(cleanup.mock.callCount(), 1);
  });
  assert.equal(probe.value.liveUser, null);
  assert.equal(probe.value.selectedMerchantId, "");
  await act(async () => restore.resolve(user));
  assert.equal(probe.value.liveUser, null);
  logout.resolve();
});

const permissions = ["platform.merchant.review", "platform.catalog.manage", "platform.order.read", "platform.aftersales.decide"];
function workspaceFixture(t, overrides = {}) {
  const page = { items: [{ id: "loaded" }], nextCursor: "next" };
  const methods = ["loadMerchantsPage", "loadProductsPage", "loadOrdersPage", "loadQuotesPage",
    "loadAfterSalesPage", "loadDashboard", "loadShop"];
  t.mock.method(api, "isLive", () => true);
  const calls = Object.fromEntries(methods.map(method => [method, t.mock.method(api, method,
    overrides[method] ?? (async () => method === "loadDashboard" ? { scope: "platform" } : page))]));
  const props = {
    workspace: "platform", liveUser: user, sessionChecking: false, dashboardWindow: "7d",
    access: { kind: "authenticated", scope: "platform", userId: user.id, platformRoles: ["ADMIN"], permissions },
    notify: t.mock.fn(), onRedirect: t.mock.fn(),
  };
  const probe = mountHook(t, useWorkspaceDatasets, props);
  return { probe, props, calls, page, callCounts: () => methods.map(m => calls[m].mock.callCount()) };
}

for (const [name, change] of [
  ["checking session", { sessionChecking: true }], ["missing user", { liveUser: null }],
  ["anonymous access", { access: { kind: "anonymous" } }], ["disallowed workspace", { workspace: "supplier" }],
]) {
  test(`loader clears populated datasets and makes zero new requests for ${name}`, async t => {
    const { probe, props, page, callCounts } = workspaceFixture(t);
    await act(async () => {});
    assert.equal(probe.value.products, page.items);
    assert.equal(probe.value.dashboardSummary.scope, "platform");
    const before = callCounts();
    probe.render({ ...props, ...change });
    await act(async () => {});
    assert.deepEqual(callCounts(), before);
    for (const key of ["merchantList", "products", "orderList", "quoteList", "afterSalesList"]) {
      assert.deepEqual(probe.value[key], []);
    }
    assert.equal(probe.value.dashboardSummary, null);
    assert.deepEqual(probe.value.nextCursors, {});
    assert.equal(probe.value.liveLoading, false);
    assert.deepEqual(props.onRedirect.mock.calls.map(c => c.arguments),
      name === "disallowed workspace" ? [["platform"]] : []);
  });
}

for (const stage of ["loadMerchantsPage", "loadProductsPage"]) {
  test(`epoch change discards a late ${stage} response`, async t => {
    const request = deferred();
    const { probe, calls, page } = workspaceFixture(t, { [stage]: () => request.promise });
    await act(async () => {});
    assert.equal(calls[stage].mock.callCount(), 1);
    const fresh = [{ id: "new-workspace" }];
    act(() => {
      probe.value.bumpWorkspaceEpoch();
      probe.value.setProducts(fresh);
    });
    await act(async () => request.resolve(page));
    assert.equal(probe.value.products, fresh);
    assert.deepEqual(probe.value.merchantList, []);
    assert.deepEqual(probe.value.nextCursors, {});
    if (stage === "loadMerchantsPage") assert.equal(calls.loadProductsPage.mock.callCount(), 0);
  });
}

for (const error of [{ status: 403 }, { code: "FORBIDDEN" }, new Error("offline")]) {
  test(`partial failure: ${error.status ?? error.code ?? error.message}`, async t => {
    const request = deferred();
    const { probe, props, page, callCounts } = workspaceFixture(t, { loadOrdersPage: () => request.promise });
    await act(async () => {});
    const before = callCounts();
    const notify = t.mock.fn();
    probe.render({ ...props, notify, onRedirect: t.mock.fn() });
    await act(async () => request.reject(error));
    assert.deepEqual(callCounts(), before);
    assert.equal(probe.value.products, page.items);
    assert.deepEqual(probe.value.orderList, []);
    assert.equal(probe.value.liveLoading, false);
    assert.equal(props.notify.mock.callCount(), 0);
    if (error instanceof Error) {
      assert.deepEqual(probe.value.workspaceLoadError, { kind: "network", message: "offline" });
      assert.deepEqual(notify.mock.calls.map(c => c.arguments), [["offline", "warning"]]);
    } else {
      assert.equal(probe.value.workspaceLoadError, null);
      assert.equal(notify.mock.callCount(), 0);
    }
  });
}

import "./fe-loadmore-epoch-invariants.test.mjs";

