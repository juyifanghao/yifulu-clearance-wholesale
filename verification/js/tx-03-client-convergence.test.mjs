import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const admin = createRequire(path.join(root, "clients/admin-web/package.json"));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const webSrc = path.join(root, "clients/admin-web/src");
const miniRoot = path.join(root, "clients/mini-program");

function createMemoryStorage() {
  const map = new Map();
  return {
    map,
    get length() {
      return map.size;
    },
    key(i) {
      return Array.from(map.keys())[i] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    clear() {
      map.clear();
    },
  };
}

function installBrowserEnv(t, overrides = {}) {
  const localStorage = overrides.localStorage ?? createMemoryStorage();
  const sessionStorage = overrides.sessionStorage ?? createMemoryStorage();
  const listeners = new Map();
  const dispatched = [];
  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      dispatched.push(event);
      for (const fn of listeners.get(event.type) ?? []) {
        fn(event);
      }
      return true;
    },
  };
  const originals = ["localStorage", "sessionStorage", "window"].map((k) => [
    k,
    Object.getOwnPropertyDescriptor(globalThis, k),
  ]);
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: localStorage });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: sessionStorage });
  Object.defineProperty(globalThis, "window", { configurable: true, value: win });
  t.after(() => {
    for (const [k, desc] of originals) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });
  return { localStorage, sessionStorage, win, dispatched };
}

async function importWeb(relPath) {
  const full = path.join(webSrc, relPath);
  const { module } = await runnerImport(full, { configFile: false });
  return module;
}

function loadMiniApi(wxOverrides = {}) {
  const storage = new Map();
  const calls = [];
  const responses = [];
  const wx = Object.assign(
    {
      getStorageSync: (k) => (storage.has(k) ? storage.get(k) : ""),
      setStorageSync: (k, v) => storage.set(k, v),
      removeStorageSync: (k) => storage.delete(k),
      getStorageInfoSync: () => ({ keys: Array.from(storage.keys()) }),
      request: (r) => {
        calls.push(r);
        const handler = responses.shift();
        if (!handler) throw new Error("Missing mock response for " + r.url);
        handler(r);
      },
      navigateTo() {},
      redirectTo() {},
      switchTab() {},
    },
    wxOverrides,
  );
  function loadMod(rel, reqFn) {
    const mod = { exports: {} };
    vm.runInNewContext(
      fs.readFileSync(path.join(miniRoot, rel), "utf8"),
      {
        module: mod,
        exports: mod.exports,
        require: reqFn,
        wx,
        console,
        Promise,
        Date,
        Math,
        Number,
        String,
        Boolean,
        Object,
        Array,
        Set,
        Map,
        Error,
        JSON,
        encodeURIComponent,
      },
    );
    return mod.exports;
  }
  const localRequire = createRequire(import.meta.url);
  const errorsMod = loadMod("utils/errors.js", () => ({}));
  const txHandleStoreMod = loadMod("utils/txHandleStore.js", () => ({}));
  const api = loadMod("utils/api.js", (p) => {
    if (p.includes("generated/commands")) {
      return localRequire(path.join(miniRoot, "generated/commands.js"));
    }
    if (p.includes("errors")) return errorsMod;
    if (p.includes("txHandleStore")) return txHandleStoreMod;
    return { apiBase: "https://test.invalid/" };
  });
  return { api, errors: errorsMod, wx, storage, calls, responses };
}

test("TX03-01 (R3-CF-04): classifyCommandOutcome trusts server txOutcome only; strict command envelope rejects 204 and malformed 2xx", async () => {
  const boundary = await importWeb("services/apiBoundary.ts");
  assert.equal(typeof boundary.classifyCommandOutcome, "function");

  // Server-authoritative REJECTED unlocks
  assert.equal(
    boundary.classifyCommandOutcome({ code: "CHECKOUT_QUOTE_EXPIRED", status: 422, txOutcome: "REJECTED" }),
    "REJECTED",
  );
  // INVALID_* / MISSING_* prefix WITHOUT server txOutcome=REJECTED MUST stay UNKNOWN (no client guessing!)
  assert.equal(
    boundary.classifyCommandOutcome({ code: "INVALID_RECORD_DISCLOSURE", status: 422, txOutcome: "UNKNOWN" }),
    "UNKNOWN",
  );
  assert.equal(
    boundary.classifyCommandOutcome({ code: "MISSING_DELIVERY", status: 422 }),
    "UNKNOWN",
  );
  assert.equal(
    boundary.classifyCommandOutcome({ code: "DATABASE_RETRYABLE_CONFLICT", status: 409, txOutcome: "UNKNOWN" }),
    "UNKNOWN",
  );
  assert.equal(
    boundary.classifyCommandOutcome({ code: "FORBIDDEN", status: 403, txOutcome: "UNKNOWN" }),
    "UNKNOWN",
  );

  // Strict command envelope rejects HTTP 204 & 200 missing data as INVALID_RESPONSE + txOutcome=UNKNOWN
  await assert.rejects(
    boundary.unwrapJsonResponse(new Response(null, { status: 204 }), {
      surface: "buyer",
      strictCommandEnvelope: true,
    }),
    (err) => err.code === "INVALID_RESPONSE" && err.txOutcome === "UNKNOWN",
  );
  await assert.rejects(
    boundary.unwrapJsonResponse(Response.json({ requestId: "r1" }), {
      surface: "buyer",
      strictCommandEnvelope: true,
    }),
    (err) => err.code === "INVALID_RESPONSE" && err.txOutcome === "UNKNOWN",
  );
  await assert.rejects(
    boundary.unwrapJsonResponse(
      Response.json({ code: "CHECKOUT_QUOTE_EXPIRED", txOutcome: "REJECTED" }, { status: 422 }),
      { surface: "buyer", strictCommandEnvelope: true },
    ),
    (err) => err.code === "CHECKOUT_QUOTE_EXPIRED" && err.txOutcome === "REJECTED",
  );
});

test("TX03-02 (R3-CF-05): txRecoveryStore stores tiny per-key handles with ZERO PII or serializedBody", async (t) => {
  const { localStorage } = installBrowserEnv(t);
  const store = await importWeb("services/txRecoveryStore.ts");

  store.saveTxHandle({
    userId: "user-pii-1",
    command: "order.place",
    key: "k-pii-01",
    quoteId: "quote-01",
    quoteExpiresAt: "2026-12-01T10:00:00Z",
    fromCart: true,
    summary: "1 款商品",
    // Even if extra sensitive fields are smuggled, they MUST be stripped
    phone: "13800138000",
    receiver: "张三机密",
    address: "杭州市滨江区秘密街道999号",
    serializedBody: '{"phone":"13800138000","taxId":"91330100SECRET"}',
  });

  const keys = Array.from(localStorage.map.keys());
  assert.equal(keys.length, 1);
  assert.match(keys[0], /^yifulu\.market\.txHandle\.v2\./);
  const raw = localStorage.getItem(keys[0]);
  assert.ok(raw.length < 280, `Expected compact handle < 280 bytes, got ${raw.length}`);
  for (const forbidden of ["13800138000", "张三机密", "秘密街道", "91330100SECRET", "serializedBody"]) {
    assert.equal(raw.includes(forbidden), false, `PII leaked into localStorage: ${forbidden}`);
  }
  const read = store.readPendingCheckoutHandle("user-pii-1");
  assert.equal(read?.key, "k-pii-01");
  assert.equal(read?.quoteId, "quote-01");
});

test("TX03-03 (R3-CF-02 & R3-CF-07): per-key CAS removal prevents zombie resurrection and cross-tab clobber", async (t) => {
  installBrowserEnv(t);
  const store = await importWeb("services/txRecoveryStore.ts");

  store.saveTxHandle({ userId: "u-tab", command: "order.place", key: "k-tab-1", quoteId: "q-1" });
  store.saveTxHandle({ userId: "u-tab", command: "order.place", key: "k-tab-2", quoteId: "q-2" });

  // Tab 2 resolves and CAS-removes k-tab-2 -> k-tab-1 MUST stay untouched
  store.removeTxHandle("u-tab", "k-tab-2");
  assert.deepEqual(
    store.listTxHandles("u-tab").map((h) => h.key),
    ["k-tab-1"],
  );

  // Tab 1 writes k-tab-3 afterward -> deleted k-tab-2 MUST NEVER resurrect!
  store.saveTxHandle({ userId: "u-tab", command: "order.place", key: "k-tab-3", quoteId: "q-3" });
  const afterKeys = store.listTxHandles("u-tab").map((h) => h.key).sort();
  assert.deepEqual(afterKeys, ["k-tab-1", "k-tab-3"]);

  // Delayed response for k-tab-1 removes ONLY k-tab-1, never k-tab-3
  store.removeTxHandle("u-tab", "k-tab-1");
  assert.deepEqual(
    store.listTxHandles("u-tab").map((h) => h.key),
    ["k-tab-3"],
  );
});

test("TX03-04 (R3-CF-06): legacy Round-2 sessionStorage pendingCheckout.v1 transparently migrates and strips PII", async (t) => {
  const { localStorage, sessionStorage } = installBrowserEnv(t);
  sessionStorage.setItem(
    "yifulu.market.pendingCheckout.v1.u-legacy",
    JSON.stringify({
      quoteId: "q-legacy-9",
      idempotencyKey: "k-legacy-9",
      quoteExpiresAt: "2026-12-01T12:00:00Z",
      fromCart: true,
      receiver: "老版本敏感姓名",
      phone: "13911112222",
      address: "老版本地址",
    }),
  );

  const store = await importWeb("services/txRecoveryStore.ts");
  const migrated = store.readPendingCheckoutHandle("u-legacy");
  assert.equal(migrated?.key, "k-legacy-9");
  assert.equal(migrated?.quoteId, "q-legacy-9");
  assert.equal(migrated?.fromCart, true);
  assert.equal(sessionStorage.getItem("yifulu.market.pendingCheckout.v1.u-legacy"), null);
  const allLocal = Array.from(localStorage.map.values()).join("\n");
  assert.equal(allLocal.includes("老版本敏感姓名"), false);
  assert.equal(allLocal.includes("13911112222"), false);
});

test("TX03-05: memoryFallback activates ONLY when localStorage throws SecurityError/QuotaExceededError", async (t) => {
  const brokenStorage = {
    length: 0,
    key: () => null,
    getItem() {
      throw new Error("SecurityError");
    },
    setItem() {
      throw new Error("QuotaExceededError");
    },
    removeItem() {
      throw new Error("SecurityError");
    },
  };
  installBrowserEnv(t, { localStorage: brokenStorage });
  const store = await importWeb("services/txRecoveryStore.ts");

  store.saveTxHandle({ userId: "u-mem", command: "order.place", key: "k-mem-1", quoteId: "q-mem-1" });
  assert.equal(store.readPendingCheckoutHandle("u-mem")?.key, "k-mem-1");
  store.removeTxHandle("u-mem", "k-mem-1");
  assert.equal(store.readPendingCheckoutHandle("u-mem"), null);
});

test("TX03-06: sessionGuard isolates cross-account delayed 401 and NEVER clears persisted tx handles on logout", async (t) => {
  const { sessionStorage, dispatched } = installBrowserEnv(t);
  const sessionGuard = await importWeb("services/sessionGuard.ts");
  const store = await importWeb("services/txRecoveryStore.ts");

  sessionStorage.setItem("yifulu.market.console.token", "token-A");
  const snapA = sessionGuard.captureSessionSnapshot();
  store.saveTxHandle({ userId: "user-A", command: "order.place", key: "k-A", quoteId: "q-A" });

  // Logout / switch to Account B
  sessionGuard.resetSession("token-A");
  sessionStorage.setItem("yifulu.market.console.token", "token-B");
  sessionGuard.notifySessionChanged();

  // Persisted handle for User A MUST survive logout/401, and User B MUST NOT see it
  assert.equal(store.readPendingCheckoutHandle("user-B"), null);
  assert.equal(store.readPendingCheckoutHandle("user-A")?.key, "k-A");

  // Stale delayed 401 from Account A MUST NOT wipe Account B's token!
  const beforeDispatched = dispatched.length;
  const expiredB = sessionGuard.handleUnauthorizedForSnapshot(snapA);
  assert.equal(expiredB, false);
  assert.equal(sessionStorage.getItem("yifulu.market.console.token"), "token-B");
  assert.equal(dispatched.length, beforeDispatched);
});

test("TX03-07: reconcilePendingCheckoutHandle uses read-only GET /api/command-receipts first and checkoutTxController enforces UNKNOWN mutex", async (t) => {
  installBrowserEnv(t);
  const store = await importWeb("services/txRecoveryStore.ts");
  const controller = await importWeb("pages/storefront/checkoutTxController.ts");

  // 1. COMMITTED -> fetches order read-only, CAS-deletes handle, zero order.place calls
  store.saveTxHandle({ userId: "u-rec", command: "order.place", key: "k-rec-1", quoteId: "q-rec-1" });
  let placeCalls = 0;
  const committed = await store.reconcilePendingCheckoutHandle(
    "u-rec",
    store.readPendingCheckoutHandle("u-rec"),
    {
      queryCommandReceipt: async () => ({
        status: "COMMITTED",
        command: "order.place",
        idempotencyKey: "k-rec-1",
        resultId: "ord-rec-1",
        resultType: "TradeOrder",
        resultState: "PENDING_PAYMENT",
        committedAt: "2026-12-01T08:00:00Z",
        serverNow: "2026-12-01T08:01:00Z",
        quoteStatus: null,
      }),
      loadOrderDetail: async (id) => ({ id, state: "PENDING_PAYMENT" }),
    },
  );
  assert.equal(committed.outcome, "COMMITTED");
  assert.equal(committed.order.id, "ord-rec-1");
  assert.equal(store.readPendingCheckoutHandle("u-rec"), null);
  assert.equal(placeCalls, 0);

  // 2. EXPIRED_UNCLAIMED -> server proved never committed -> CAS-deletes handle & unlocks
  store.saveTxHandle({ userId: "u-rec", command: "order.place", key: "k-rec-2", quoteId: "q-rec-2" });
  const expired = await store.reconcilePendingCheckoutHandle(
    "u-rec",
    store.readPendingCheckoutHandle("u-rec"),
    {
      queryCommandReceipt: async () => ({
        status: "NOT_FOUND",
        command: "order.place",
        idempotencyKey: "k-rec-2",
        resultId: null,
        resultType: null,
        resultState: null,
        committedAt: null,
        serverNow: "2026-12-01T09:00:00Z",
        quoteStatus: "EXPIRED_UNCLAIMED",
      }),
      loadOrderDetail: async () => {
        throw new Error("should not fetch order");
      },
    },
  );
  assert.equal(expired.outcome, "EXPIRED_UNCLAIMED");
  assert.equal(store.readPendingCheckoutHandle("u-rec"), null);

  // 3. ACTIVE_UNCOMMITTED -> keeps handle intact & blocks new unrelated checkout via UNKNOWN mutex!
  store.saveTxHandle({ userId: "u-rec", command: "order.place", key: "k-rec-3", quoteId: "q-rec-3" });
  const active = await store.reconcilePendingCheckoutHandle(
    "u-rec",
    store.readPendingCheckoutHandle("u-rec"),
    {
      queryCommandReceipt: async () => ({
        status: "NOT_FOUND",
        command: "order.place",
        idempotencyKey: "k-rec-3",
        resultId: null,
        resultType: null,
        resultState: null,
        committedAt: null,
        serverNow: "2026-12-01T08:05:00Z",
        quoteStatus: "ACTIVE",
      }),
      loadOrderDetail: async () => null,
    },
  );
  assert.equal(active.outcome, "ACTIVE_UNCOMMITTED");
  assert.equal(store.readPendingCheckoutHandle("u-rec")?.key, "k-rec-3");

  // Mutex blocks creating a second transaction while k-rec-3 is unresolved!
  const blocked = await controller.executeCheckoutSubmit({
    userId: "u-rec",
    quoteId: "q-new-999",
    fromCart: true,
    placeOrder: async () => {
      placeCalls++;
      return { id: "ord-dup" };
    },
  });
  assert.equal(blocked.outcome, "BLOCKED_BY_PENDING");
  assert.equal(blocked.pendingHandle.key, "k-rec-3");
  assert.equal(placeCalls, 0);
});

test("TX03-08 (R3-CF-03 & R3-CF-08): Mini-program api.js converges to server txOutcome, zero PII, read-only receipt query, and decoupled session clear", async () => {
  const m = loadMiniApi();
  assert.equal(typeof m.api.classifyCommandOutcome, "function");
  assert.equal(typeof m.api.queryCommandReceipt, "function");
  assert.equal(typeof m.api.listTxHandles, "function");
  assert.equal(typeof m.api.saveTxHandle, "function");
  assert.equal(typeof m.api.removeTxHandle, "function");

  m.api.setSession({ token: "tok-1", userId: "mini-u1" });
  m.api.saveTxHandle({
    userId: "mini-u1",
    command: "order.place",
    key: "mini-k1",
    quoteId: "mini-q1",
    phone: "13900009999",
    address: "秘密地址",
  });

  // Zero PII in wx storage
  const rawStored = JSON.stringify(Array.from(m.storage.entries()));
  assert.equal(rawStored.includes("13900009999"), false);
  assert.equal(rawStored.includes("秘密地址"), false);

  // clearSession() MUST NOT delete persisted tx handles!
  m.api.clearSession();
  assert.equal(m.api.session(), null);
  assert.equal(m.api.listTxHandles("mini-u1").length, 1);
  assert.equal(m.api.listTxHandles("mini-u1")[0].key, "mini-k1");

  // Server txOutcome=UNKNOWN on 422 INVALID_* preserves pending key; txOutcome=REJECTED clears it!
  m.api.setSession({ token: "tok-2", userId: "mini-u2" });
  m.responses.push((r) =>
    r.success({
      statusCode: 422,
      data: { code: "INVALID_RECORD_DISCLOSURE", txOutcome: "UNKNOWN", requestId: "r-unk" },
    }),
  );
  await assert.rejects(
    () => m.api.command("order.place", { checkoutQuoteId: "q-unk" }),
    (err) => err.txOutcome === "UNKNOWN",
  );
  // Retrying same payload reuses exact same key because txOutcome was UNKNOWN!
  m.responses.push((r) =>
    r.success({
      statusCode: 422,
      data: { code: "CHECKOUT_QUOTE_EXPIRED", txOutcome: "REJECTED", requestId: "r-rej" },
    }),
  );
  await assert.rejects(
    () => m.api.command("order.place", { checkoutQuoteId: "q-unk" }),
    (err) => err.txOutcome === "REJECTED",
  );
  assert.equal(m.calls[0].header["Idempotency-Key"], m.calls[1].header["Idempotency-Key"]);

  // After server REJECTED, a new call generates a fresh key!
  m.responses.push((r) =>
    r.success({ statusCode: 200, data: { txOutcome: "COMMITTED", replayed: false, data: { id: "ord-ok" } } }),
  );
  const ok = await m.api.command("order.place", { checkoutQuoteId: "q-unk" });
  assert.equal(ok.id, "ord-ok");
  assert.notEqual(m.calls[1].header["Idempotency-Key"], m.calls[2].header["Idempotency-Key"]);

  // HTTP 204 on command fails closed as INVALID_RESPONSE + txOutcome=UNKNOWN
  m.responses.push((r) => r.success({ statusCode: 204, data: "" }));
  await assert.rejects(
    () => m.api.command("order.place", { checkoutQuoteId: "q-204" }),
    (err) => err.code === "INVALID_RESPONSE" && err.txOutcome === "UNKNOWN",
  );

  // Read-only receipt query calls GET /api/command-receipts
  m.responses.push((r) =>
    r.success({
      statusCode: 200,
      data: {
        data: {
          status: "COMMITTED",
          command: "order.place",
          idempotencyKey: "mini-k1",
          resultId: "ord-99",
          resultType: "TradeOrder",
          resultState: "PENDING_PAYMENT",
          committedAt: "2026-12-01T08:00:00Z",
          serverNow: "2026-12-01T08:01:00Z",
          quoteStatus: null,
        },
      },
    }),
  );
  const receipt = await m.api.queryCommandReceipt("order.place", "mini-k1", "mini-q1");
  assert.equal(receipt.status, "COMMITTED");
  assert.equal(receipt.resultId, "ord-99");
  assert.match(m.calls.at(-1).url, /\/api\/command-receipts\?command=order\.place&key=mini-k1&quoteId=mini-q1$/);

  // Verify NO phantom HIGH_STAKES_COMMANDS or migratePendingTxScope in codebase
  const miniApiSource = fs.readFileSync(path.join(miniRoot, "utils/api.js"), "utf8");
  assert.equal(miniApiSource.includes("HIGH_STAKES_COMMANDS"), false);
  assert.equal(miniApiSource.includes("migratePendingTxScope"), false);
});

test("TX03-09: Mini-program txHandleStore isolates users, filters commands, and falls back to memory when wx storage throws", () => {
  const m = loadMiniApi({
    setStorageSync() {
      throw new Error("QuotaExceededError");
    },
    getStorageInfoSync() {
      throw new Error("StorageUnavailable");
    },
  });
  m.api.saveTxHandle({
    userId: "u_mem_a",
    command: "order.place",
    key: "k_a_1",
    quoteId: "q_a_1",
    createdAt: 100,
    phone: "13800001111",
  });
  m.api.saveTxHandle({
    userId: "u_mem_a",
    command: "payment.create",
    key: "k_a_2",
    createdAt: 200,
  });
  m.api.saveTxHandle({
    userId: "u_mem_b",
    command: "order.place",
    key: "k_b_1",
    createdAt: 300,
  });

  const aAll = m.api.listTxHandles("u_mem_a");
  assert.deepEqual(
    aAll.map((h) => h.key),
    ["k_a_2", "k_a_1"],
  );
  assert.equal(Object.prototype.hasOwnProperty.call(aAll[1], "phone"), false);
  assert.deepEqual(
    m.api.listTxHandles("u_mem_a", "order.place").map((h) => h.key),
    ["k_a_1"],
  );
  assert.deepEqual(
    m.api.listTxHandles("u_mem_b", "order.place").map((h) => h.key),
    ["k_b_1"],
  );
  m.api.removeTxHandle("u_mem_a", "k_a_1");
  assert.deepEqual(m.api.listTxHandles("u_mem_a", "order.place"), []);
  assert.deepEqual(
    m.api.listTxHandles("u_mem_b", "order.place").map((h) => h.key),
    ["k_b_1"],
  );
});
