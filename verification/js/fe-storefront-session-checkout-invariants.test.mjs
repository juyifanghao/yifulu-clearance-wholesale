import assert from "node:assert/strict";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, describe, test } from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { createServer, createServerModuleRunner } = await import(
  pathToFileURL(admin.resolve("vite"))
);
const reactPlugin = (await import(pathToFileURL(admin.resolve("@vitejs/plugin-react")))).default;
const { act, createElement } = admin("react");
const { createRoot } = admin("react-dom/client");

const adminWebRoot = fileURLToPath(
  new URL("../../clients/admin-web", import.meta.url),
);

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

async function waitForCondition(predicate, maxMs = 4000) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
      await flushMicrotasks(6);
    });
  }
}

class FakeNode extends EventTarget {
  constructor(nodeType, ownerDocument) {
    super();
    this.nodeType = nodeType;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this._nodeValue = "";
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? this.parentNode.childNodes[idx - 1] : null;
  }
  get nodeValue() {
    return this._nodeValue;
  }
  set nodeValue(val) {
    this._nodeValue = val == null ? "" : String(val);
  }
  get textContent() {
    if (this.nodeType === 3 || this.nodeType === 8) return this._nodeValue;
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(val) {
    if (this.nodeType === 3 || this.nodeType === 8) {
      this._nodeValue = val == null ? "" : String(val);
      return;
    }
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    if (val != null && String(val) !== "") {
      this.appendChild(this.ownerDocument.createTextNode(String(val)));
    }
  }
  appendChild(child) {
    if (child.nodeType === 11) {
      for (const item of [...child.childNodes]) this.appendChild(item);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  insertBefore(child, before) {
    if (!before) return this.appendChild(child);
    if (child.nodeType === 11) {
      for (const item of [...child.childNodes]) this.insertBefore(item, before);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(before);
    child.parentNode = this;
    if (idx < 0) this.childNodes.push(child);
    else this.childNodes.splice(idx, 0, child);
    return child;
  }
  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
}

class FakeElement extends FakeNode {
  constructor(tagName, ownerDocument, namespaceURI = "http://www.w3.org/1999/xhtml") {
    super(1, ownerDocument);
    this.tagName = namespaceURI === "http://www.w3.org/1999/xhtml" ? tagName.toUpperCase() : tagName;
    this.nodeName = this.tagName;
    this.namespaceURI = namespaceURI;
    this._attrs = new Map();
    this.style = {};
    this.value = "";
    this.checked = false;
    this.disabled = false;
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  get className() {
    return this._attrs.get("class") ?? "";
  }
  set className(val) {
    this._attrs.set("class", val == null ? "" : String(val));
  }
  get id() {
    return this._attrs.get("id") ?? "";
  }
  set id(val) {
    this._attrs.set("id", String(val));
  }
  setAttribute(name, value) {
    const key = String(name).toLowerCase();
    const str = String(value);
    this._attrs.set(key, str);
    if (key === "disabled") this.disabled = true;
    if (key === "value") this.value = str;
  }
  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this._attrs.delete(key);
    if (key === "disabled") this.disabled = false;
  }
  hasAttribute(name) {
    return this._attrs.has(String(name).toLowerCase());
  }
  focus() {}
  blur() {}
  get innerHTML() {
    return this.textContent;
  }
  set innerHTML(val) {
    this.textContent = val;
  }
}

function installFakeDom(t) {
  const storageMap = new Map();
  const localMap = new Map();
  const doc = new FakeNode(9, null);
  doc.ownerDocument = doc;
  const host = new EventTarget();
  host.document = doc;
  host.location = { hash: "#market", href: "http://localhost/#market", pathname: "/", search: "" };
  host.history = {
    pushState: (_state, _title, url) => {
      host.location.hash = String(url);
    },
    replaceState: (_state, _title, url) => {
      host.location.hash = String(url);
    },
  };
  host.scrollY = 0;
  host.scrollTo = () => {};
  host.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  host.cancelAnimationFrame = (id) => clearTimeout(id);
  host.setTimeout = setTimeout;
  host.clearTimeout = clearTimeout;
  host.setInterval = setInterval;
  host.clearInterval = clearInterval;
  host.HTMLIFrameElement = class {};
  host.Node = FakeNode;
  host.Element = FakeElement;
  host.HTMLElement = FakeElement;
  host.SVGElement = FakeElement;
  host.Event = Event;
  host.CustomEvent = CustomEvent;
  host.localStorage = {
    get length() {
      return localMap.size;
    },
    key: (i) => Array.from(localMap.keys())[i] ?? null,
    getItem: (k) => localMap.get(k) ?? null,
    setItem: (k, v) => localMap.set(k, String(v)),
    removeItem: (k) => localMap.delete(k),
    clear: () => localMap.clear(),
  };
  host.sessionStorage = {
    getItem: (k) => storageMap.get(k) ?? null,
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
    clear: () => storageMap.clear(),
  };

  doc.defaultView = host;
  doc.activeElement = null;
  doc.createElement = (tag) => new FakeElement(tag, doc);
  doc.createElementNS = (ns, tag) => new FakeElement(tag, doc, ns);
  doc.createTextNode = (text) => {
    const node = new FakeNode(3, doc);
    node.nodeValue = text;
    return node;
  };
  doc.createComment = (text) => {
    const node = new FakeNode(8, doc);
    node.nodeValue = text;
    return node;
  };
  doc.createDocumentFragment = () => new FakeNode(11, doc);
  doc.documentElement = doc.createElement("html");
  doc.head = doc.createElement("head");
  doc.body = doc.createElement("body");
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  const container = doc.createElement("div");
  doc.body.appendChild(container);

  const keys = [
    "window",
    "document",
    "sessionStorage",
    "localStorage",
    "Node",
    "Element",
    "HTMLElement",
    "SVGElement",
    "IS_REACT_ACT_ENVIRONMENT",
  ];
  const saved = keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: host.sessionStorage });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: host.localStorage });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: FakeNode });
  Object.defineProperty(globalThis, "Element", { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, "SVGElement", { configurable: true, value: FakeElement });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const roots = [];
  function createTrackedRoot() {
    const r = createRoot(container);
    roots.push(r);
    return r;
  }

  t.after(() => {
    for (const r of roots) {
      act(() => r.unmount());
    }
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  });

  return { host, doc, container, storageMap, localMap, createTrackedRoot };
}

function findAll(root, predicate, out = []) {
  if (root.nodeType === 1 && predicate(root)) out.push(root);
  for (const child of root.childNodes) findAll(child, predicate, out);
  return out;
}

function getReactProps(el) {
  const propKey = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return propKey ? el[propKey] : {};
}

async function createSharedStorefrontRunner() {
  const server = await createServer({
    root: adminWebRoot,
    configFile: false,
    cacheDir: path.join(os.tmpdir(), "vite-storefront-invariants-test"),
    logLevel: "silent",
    plugins: [reactPlugin()],
    server: { middlewareMode: true, ws: false },
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
  });
  const runner = createServerModuleRunner(server.environments.ssr);
  try {
    const apiMod = await runner.import("/src/services/api.ts");
    const sessionGuardMod = await runner.import("/src/services/sessionGuard.ts");
    const txStoreMod = await runner.import("/src/services/txRecoveryStore.ts");
    const storefrontApiMod = await runner.import("/src/pages/storefront/storefrontApi.ts");
    const checkoutMod = await runner.import("/src/pages/storefront/CheckoutModal.tsx");
    const storefrontAppMod = await runner.import("/src/pages/storefront/StorefrontApp.tsx");
    return {
      CheckoutModal: checkoutMod.CheckoutModal,
      StorefrontApp: storefrontAppMod.StorefrontApp,
      storefrontApi: storefrontApiMod.storefrontApi,
      api: apiMod.api,
      SESSION_EXPIRED_EVENT: sessionGuardMod.SESSION_EXPIRED_EVENT,
      SESSION_CLEARED_EVENT: sessionGuardMod.SESSION_CLEARED_EVENT,
      saveTxHandle: txStoreMod.saveTxHandle,
      removeTxHandle: txStoreMod.removeTxHandle,
      close: async () => {
        await runner.close();
        await server.close();
      },
    };
  } catch (err) {
    await runner.close();
    await server.close();
    throw err;
  }
}

function patchObject(t, target, overrides) {
  const originals = Object.entries(overrides).map(([k]) => [k, target[k]]);
  Object.assign(target, overrides);
  t.after(() => {
    for (const [k, v] of originals) target[k] = v;
  });
}

function makeOrder(overrides = {}) {
  return {
    id: "ORD-SYNC-0001",
    merchantId: "M-SELF",
    sellerType: "SELF_OPERATED",
    paymentState: "UNPAID",
    fulfillmentState: "PENDING",
    state: "PENDING_PAYMENT",
    totalCents: 12000,
    goodsCents: 12000,
    freightCents: 0,
    createdAt: "2026-12-04T02:00:00Z",
    lines: [
      {
        lineId: "L-1",
        listingId: "ITEM-1",
        title: "测试商品",
        quantity: 10,
        unitPriceCents: 1200,
        goodsCents: 12000,
      },
    ],
    delivery: { method: "SHIP", receiver: "张三", phone: "13800000000", address: "杭州市" },
    ...overrides,
  };
}

function makeUser(id, login) {
  return {
    id,
    login,
    displayName: login,
    roles: ["BUYER"],
    merchants: [],
  };
}

let sharedRunner;

describe("W2C-10a storefront checkout mutex & session race invariants", () => {
  before(async () => {
    sharedRunner = await createSharedStorefrontRunner();
  });
  after(async () => {
    if (sharedRunner) await sharedRunner.close();
  });

test("W2C-10a invariant 1: CheckoutModal handleSyncLivePayment enforces synchronous mutex against double-click and concurrent bank submit", async (t) => {
  const { container, createTrackedRoot } = installFakeDom(t);
  const { CheckoutModal, storefrontApi } = sharedRunner;

  // Part A: WECHAT-locked SELF_OPERATED order — double-click mutex on queryWechatPayment + bank form hidden by channel lock
  const queryDeferred = createDeferred();
  let queryWechatCalls = 0;
  let lockedLoadOrderCalls = 0;
  let lockedOrderPaidCalls = 0;

  const lockedOrder = makeOrder({ id: "ORD-LIVE-SYNC-1", merchantId: "M-SELF", sellerType: "SELF_OPERATED" });

  // Part B: Unlocked SELF_OPERATED order (no existing payment yet) — cross-channel submittingRef mutex between live WeChat sync and bank voucher submit
  const unlockedOrderDeferred = createDeferred();
  let unlockedLoadOrderCalls = 0;
  let submitBankCalls = 0;
  let unlockedOrderPaidCalls = 0;

  const unlockedOrder = makeOrder({ id: "ORD-LIVE-SYNC-UNLOCKED", merchantId: "M-SELF", sellerType: "SELF_OPERATED" });

  patchObject(t, storefrontApi, {
    health: async () => ({
      liveMode: true,
      wechatPayments: true,
      wechatPaySimulator: false,
      wechatPayMode: "LIVE",
      bankTransfer: true,
    }),
    loadBuyerPayments: async () => [
      { id: "PAY-WECHAT-1", orderId: lockedOrder.id, channel: "WECHAT", status: "PENDING" },
    ],
    loadShop: async () => ({
      id: "M-SELF",
      sellerType: "SELF_OPERATED",
      shopName: "易富路自营店",
      legalName: "浙江易富路供应链有限公司",
      pickupPoints: [],
    }),
    queryWechatPayment: async () => {
      queryWechatCalls += 1;
      return queryDeferred.promise;
    },
    loadOrderDetail: async (orderId) => {
      if (orderId === lockedOrder.id) {
        lockedLoadOrderCalls += 1;
        return { ...lockedOrder, paymentState: "PAID" };
      }
      unlockedLoadOrderCalls += 1;
      return unlockedOrderDeferred.promise;
    },
    submitBankVoucher: async () => {
      submitBankCalls += 1;
      return { id: "PAY-BANK-1" };
    },
  });

  const lockedRoot = createTrackedRoot();

  await act(async () => {
    lockedRoot.render(
      createElement(CheckoutModal, {
        user: makeUser("U-1", "buyer1"),
        initialOrder: lockedOrder,
        onClose: () => {},
        onOrderPaid: () => {
          lockedOrderPaidCalls += 1;
        },
        onViewOrderInCenter: () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks();
  });

  const lockedSyncBtn = findAll(
    container,
    (el) => el.tagName === "BUTTON" && el.textContent.includes("我已完成微信支付 · 同步状态"),
  )[0];
  assert.ok(lockedSyncBtn, "live WeChat sync button should render on WECHAT-locked order");
  assert.equal(
    findAll(container, (el) => el.className.includes("sf-voucher-form")).length,
    0,
    "bank voucher form must NOT render when existingPayment.channel === WECHAT",
  );

  // Two synchronous invocations before React re-renders disabled={true}
  const lockedOnClick = getReactProps(lockedSyncBtn).onClick;
  assert.equal(typeof lockedOnClick, "function");

  await act(async () => {
    lockedOnClick();
    lockedOnClick();
    await flushMicrotasks();
  });

  assert.equal(
    queryWechatCalls,
    1,
    "synchronous double-click on live payment sync must only issue 1 queryWechatPayment request",
  );

  await act(async () => {
    queryDeferred.resolve({ status: "PAID" });
    await flushMicrotasks();
  });

  assert.equal(lockedLoadOrderCalls, 1, "loadOrderDetail should be called exactly once for WECHAT-locked order");
  assert.equal(lockedOrderPaidCalls, 1, "onOrderPaid should fire exactly once for WECHAT-locked order");

  await act(async () => {
    lockedRoot.unmount();
  });

  // Part B: Unlocked SELF_OPERATED order where live WeChat sync and bank voucher form legitimately coexist
  const unlockedRoot = createTrackedRoot();
  await act(async () => {
    unlockedRoot.render(
      createElement(CheckoutModal, {
        user: makeUser("U-1", "buyer1"),
        initialOrder: unlockedOrder,
        onClose: () => {},
        onOrderPaid: () => {
          unlockedOrderPaidCalls += 1;
        },
        onViewOrderInCenter: () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks();
  });

  const unlockedSyncBtn = findAll(
    container,
    (el) => el.tagName === "BUTTON" && el.textContent.includes("我已完成微信支付 · 同步状态"),
  )[0];
  assert.ok(unlockedSyncBtn, "live WeChat sync button should render on unlocked SELF_OPERATED order");
  const voucherForm = findAll(container, (el) => el.className.includes("sf-voucher-form"))[0];
  assert.ok(voucherForm, "precondition: bank voucher form should be open in live self-operated mode when channel is unlocked");

  const unlockedOnClick = getReactProps(unlockedSyncBtn).onClick;
  await act(async () => {
    unlockedOnClick();
    unlockedOnClick();
    await flushMicrotasks();
  });

  assert.equal(
    unlockedLoadOrderCalls,
    1,
    "synchronous double-click on unlocked live payment sync must only issue 1 loadOrderDetail request",
  );

  // While live WeChat sync is still pending, concurrent bank voucher form submit must also be blocked by submittingRef
  await act(async () => {
    getReactProps(voucherForm).onSubmit({ preventDefault() {} });
    await flushMicrotasks();
  });
  assert.equal(
    submitBankCalls,
    0,
    "concurrent bank voucher submission must be blocked while live payment sync holds submittingRef",
  );
  const inlineAlerts = findAll(container, (el) => el.className.includes("sf-inline-alert"));
  assert.equal(
    inlineAlerts.length,
    0,
    "blocked voucher submit must return immediately via mutex before running validation",
  );

  // Resolve the single in-flight sync and verify exactly 1 order load + 1 onOrderPaid
  await act(async () => {
    unlockedOrderDeferred.resolve({ ...unlockedOrder, paymentState: "PAID" });
    await flushMicrotasks();
  });

  assert.equal(unlockedLoadOrderCalls, 1, "loadOrderDetail should be called exactly once");
  assert.equal(unlockedOrderPaidCalls, 1, "onOrderPaid should fire exactly once");
  assert.equal(submitBankCalls, 0);
});

test("W2C-10a invariant 2: CheckoutModal ignores stale loadBuyerPayments/loadShop responses after initialOrder switch", async (t) => {
  const { container, createTrackedRoot } = installFakeDom(t);
  const { CheckoutModal, storefrontApi } = sharedRunner;

  const paymentsDeferredA = createDeferred();
  const shopDeferredA = createDeferred();
  let paymentLoadCount = 0;

  const orderA = makeOrder({
    id: "ORD-SELF-AAAAA1",
    merchantId: "M-SELF",
    sellerType: "SELF_OPERATED",
  });
  const orderB = makeOrder({
    id: "ORD-THIRD-BBBB2",
    merchantId: "M-THIRD",
    sellerType: "MERCHANT",
  });

  patchObject(t, storefrontApi, {
    health: async () => ({
      liveMode: true,
      wechatPayments: true,
      wechatPaySimulator: false,
      wechatPayMode: "LIVE",
      bankTransfer: true,
    }),
    loadBuyerPayments: async () => {
      paymentLoadCount += 1;
      if (paymentLoadCount === 1) return paymentsDeferredA.promise;
      return [{ id: "PAY-B", orderId: orderB.id, channel: "WECHAT", status: "PENDING" }];
    },
    loadShop: async (merchantId) => {
      if (merchantId === "M-SELF") return shopDeferredA.promise;
      return {
        id: "M-THIRD",
        sellerType: "MERCHANT",
        shopName: "第三方入驻商家",
        legalName: "第三方商贸有限公司",
        pickupPoints: [],
      };
    },
  });

  const root = createTrackedRoot();

  // Mount with self-operated orderA (slow payments/shop)
  await act(async () => {
    root.render(
      createElement(CheckoutModal, {
        user: makeUser("U-1", "buyer1"),
        initialOrder: orderA,
        onClose: () => {},
        onViewOrderInCenter: () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks();
  });

  // Switch initialOrder to third-party orderB before orderA's requests finish
  await act(async () => {
    root.render(
      createElement(CheckoutModal, {
        user: makeUser("U-1", "buyer1"),
        initialOrder: orderB,
        onClose: () => {},
        onViewOrderInCenter: () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks();
  });

  // Resolve orderA's stale BANK payment & SELF_OPERATED shop AFTER orderB already loaded
  await act(async () => {
    paymentsDeferredA.resolve([
      { id: "PAY-A", orderId: orderA.id, channel: "BANK", status: "PENDING" },
    ]);
    shopDeferredA.resolve({
      id: "M-SELF",
      sellerType: "SELF_OPERATED",
      shopName: "自营总店",
      legalName: "自营公司",
      pickupPoints: [],
    });
    await flushMicrotasks();
  });

  const bankCards = findAll(
    container,
    (el) => el.className.includes("sf-bank-voucher-card"),
  );
  assert.equal(
    bankCards.length,
    0,
    "stale SELF_OPERATED/BANK responses from orderA must NEVER leak bank transfer onto third-party orderB",
  );
  assert.ok(
    container.textContent.includes("THIRDBBB"),
    "active cashier order display must reflect switched initialOrder B (shortDocNo)",
  );
});

test("W2C-10a invariant 3: StorefrontApp onSessionEnded closes cart drawer, clears cart/buyerStats and discards stale pendingAfterLogin", async (t) => {
  const { host, container, createTrackedRoot } = installFakeDom(t);
  const {
    StorefrontApp,
    storefrontApi,
    SESSION_EXPIRED_EVENT,
    SESSION_CLEARED_EVENT,
  } = sharedRunner;

  patchObject(t, storefrontApi, {
    hasSessionToken: () => false,
    loadCategories: async () => [],
    loadCatalog: async () => [],
    loadCart: async () => ({
      items: [
        { listingId: "ITEM-1", quantity: 5, merchantId: "M-1", unitPriceCents: 1000, title: "A" },
        { listingId: "ITEM-2", quantity: 3, merchantId: "M-1", unitPriceCents: 2000, title: "B" },
      ],
      merchantGroups: [],
      totalQuantity: 8,
      version: 1,
    }),
    loadBuyerOrders: async () => [
      makeOrder({ id: "ORD-P1", paymentState: "UNPAID", state: "PENDING_PAYMENT" }),
      makeOrder({ id: "ORD-P2", paymentState: "UNPAID", state: "PENDING_PAYMENT" }),
    ],
    loadBuyerQuotes: async () => [],
    loadBuyerAppointments: async () => [],
  });

  const root = createTrackedRoot();

  await act(async () => {
    root.render(
      createElement(StorefrontApp, {
        user: makeUser("U-A", "buyerA"),
        onUserChange: () => {},
        onSwitchWorkspace: () => {},
        onLogout: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(12);
  });

  // Verify User A's cart badge (2) and pendingPay (2) are visible before session ends
  const badgesBefore = findAll(container, (el) => el.className.includes("sf-float-badge"));
  assert.equal(badgesBefore[0]?.textContent, "2", "precondition: user A cart badge should show 2");

  const pendingPayBtnBefore = findAll(
    container,
    (el) => el.tagName === "BUTTON" && el.textContent.includes("待付款"),
  )[0];
  assert.equal(
    pendingPayBtnBefore?.textContent,
    "2待付款",
    "precondition: user A pendingPay should show 2",
  );

  // Open cart drawer via floating rail button
  const cartRailBtn = findAll(
    container,
    (el) => el.className.includes("sf-float-rail-btn") && el.textContent.includes("进货单"),
  )[0];
  await act(async () => {
    getReactProps(cartRailBtn).onClick();
    await flushMicrotasks(12);
  });
  await waitForCondition(
    () => findAll(container, (el) => el.className.includes("sf-cart-drawer")).length > 0,
  );

  const drawersOpenBefore = findAll(container, (el) => el.className.includes("sf-cart-drawer"));
  assert.ok(drawersOpenBefore.length > 0, "precondition: CartDrawer should be open");

  // Dispatch SESSION_EXPIRED_EVENT (even before parent updates user prop to null)
  await act(async () => {
    host.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    await flushMicrotasks(12);
  });

  const drawersAfter = findAll(container, (el) => el.className.includes("sf-cart-drawer"));
  assert.equal(drawersAfter.length, 0, "onSessionEnded must close CartDrawer immediately");

  const badgesAfter = findAll(container, (el) => el.className.includes("sf-float-badge"));
  assert.equal(badgesAfter.length, 0, "onSessionEnded must clear cart state (cart badge must disappear)");

  const pendingPayBtnAfter = findAll(
    container,
    (el) => el.tagName === "BUTTON" && el.textContent.includes("待付款"),
  )[0];
  assert.equal(
    pendingPayBtnAfter?.textContent,
    "0待付款",
    "onSessionEnded must reset buyerStats to EMPTY_STATS",
  );

  // Also verify SESSION_CLEARED_EVENT clears pendingAfterLoginRef so a different user logging in later
  // does NOT execute the stale queued action.
  await act(async () => {
    root.render(
      createElement(StorefrontApp, {
        user: null,
        onUserChange: () => {},
        onSwitchWorkspace: () => {},
        onLogout: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(8);
  });
  const myOrdersRailBtn = findAll(
    container,
    (el) => el.className.includes("sf-float-rail-btn") && el.textContent.includes("我的订单"),
  )[0];
  await act(async () => {
    getReactProps(myOrdersRailBtn).onClick();
    await flushMicrotasks(8);
  });
  await waitForCondition(
    () => findAll(container, (el) => el.className.includes("sf-auth-modal")).length > 0,
  );
  // Session cleared must cancel pendingAfterLoginRef AND close auth modal
  await act(async () => {
    host.dispatchEvent(new Event(SESSION_CLEARED_EVENT));
    await flushMicrotasks(8);
  });
  const authModalsAfterClear = findAll(container, (el) => el.className.includes("sf-auth-modal"));
  assert.equal(
    authModalsAfterClear.length,
    0,
    "SESSION_CLEARED_EVENT must close open authModal",
  );

  // Re-open auth modal via CartDrawer (which opens authModal WITHOUT clearing pendingAfterLoginRef)
  // and complete real login as User B; if pendingAfterLoginRef was not cleared by SESSION_CLEARED_EVENT,
  // User B would be hijacked into #market/buyer/orders!
  patchObject(t, sharedRunner.api, {
    login: async () => ({ token: "tok-b" }),
    me: async () => makeUser("U-B", "buyerB"),
  });
  await act(async () => {
    getReactProps(cartRailBtn).onClick();
    await flushMicrotasks(12);
  });
  await waitForCondition(
    () => findAll(container, (el) => el.tagName === "BUTTON" && el.textContent.includes("立即登录 / 注册")).length > 0,
  );
  const cartAuthBtn = findAll(
    container,
    (el) => el.tagName === "BUTTON" && el.textContent.includes("立即登录 / 注册"),
  )[0];
  await act(async () => {
    getReactProps(cartAuthBtn).onClick();
    await flushMicrotasks(12);
  });
  await waitForCondition(
    () => findAll(container, (el) => el.className.includes("sf-auth-modal")).length > 0,
  );
  const authInputs = findAll(
    findAll(container, (el) => el.className.includes("sf-auth-modal"))[0],
    (el) => el.tagName === "INPUT",
  );
  const authForm = findAll(
    findAll(container, (el) => el.className.includes("sf-auth-modal"))[0],
    (el) => el.tagName === "FORM",
  )[0];
  await act(async () => {
    getReactProps(authInputs[0]).onChange({ target: { value: "buyerB" } });
    getReactProps(authInputs[1]).onChange({ target: { value: "Pass1234!" } });
    await flushMicrotasks(4);
  });
  await act(async () => {
    await getReactProps(authForm).onSubmit({ preventDefault() {} });
    await flushMicrotasks(12);
  });
  assert.equal(
    host.location.hash,
    "#market",
    "subsequent login after SESSION_CLEARED_EVENT must NOT execute cleared pendingAfterLoginRef callback",
  );
});

test("W2C-10a invariant 4: StorefrontApp discards slow user A cart & buyerStats responses after logout or switch to user B", async (t) => {
  const { container, createTrackedRoot } = installFakeDom(t);
  const { StorefrontApp, storefrontApi } = sharedRunner;

  const userACartDeferred = createDeferred();
  const userAOrdersDeferred = createDeferred();
  let cartCallIdx = 0;
  let ordersCallIdx = 0;

  patchObject(t, storefrontApi, {
    hasSessionToken: () => false,
    loadCategories: async () => [],
    loadCatalog: async () => [],
    loadCart: async () => {
      cartCallIdx += 1;
      if (cartCallIdx === 1) return userACartDeferred.promise;
      return { items: [], totalQuantity: 0, version: 1 };
    },
    loadBuyerOrders: async () => {
      ordersCallIdx += 1;
      if (ordersCallIdx === 1) return userAOrdersDeferred.promise;
      return [];
    },
    loadBuyerQuotes: async () => [],
    loadBuyerAppointments: async () => [],
  });

  const root = createTrackedRoot();

  // Mount as User A (slow cart + slow orders)
  await act(async () => {
    root.render(
      createElement(StorefrontApp, {
        user: makeUser("U-A", "buyerA"),
        onUserChange: () => {},
        onSwitchWorkspace: () => {},
        onLogout: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(8);
  });

  // Switch to User B (fast empty cart + fast empty orders) BEFORE User A's promises resolve
  await act(async () => {
    root.render(
      createElement(StorefrontApp, {
        user: makeUser("U-B", "buyerB"),
        onUserChange: () => {},
        onSwitchWorkspace: () => {},
        onLogout: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(8);
  });

  // Now resolve User A's slow responses containing private cart (3 items) & 3 pending-pay orders
  await act(async () => {
    userACartDeferred.resolve({
      items: [
        { listingId: "A-1", quantity: 1, merchantId: "M-1", unitPriceCents: 100, title: "A1" },
        { listingId: "A-2", quantity: 1, merchantId: "M-1", unitPriceCents: 100, title: "A2" },
        { listingId: "A-3", quantity: 1, merchantId: "M-1", unitPriceCents: 100, title: "A3" },
      ],
      totalQuantity: 3,
      version: 9,
    });
    userAOrdersDeferred.resolve([
      makeOrder({ id: "A-ORD-1", paymentState: "UNPAID", state: "PENDING_PAYMENT" }),
      makeOrder({ id: "A-ORD-2", paymentState: "UNPAID", state: "PENDING_PAYMENT" }),
      makeOrder({ id: "A-ORD-3", paymentState: "UNPAID", state: "PENDING_PAYMENT" }),
    ]);
    await flushMicrotasks(12);
  });

  const badges = findAll(container, (el) => el.className.includes("sf-float-badge"));
  assert.equal(
    badges.length,
    0,
    "User A's stale loadCart response MUST NEVER overwrite User B's empty cart",
  );

  const pendingPayBtn = findAll(
    container,
    (el) => el.tagName === "BUTTON" && el.textContent.includes("待付款"),
  )[0];
  assert.equal(
    pendingPayBtn?.textContent,
    "0待付款",
    "User A's stale loadBuyerOrders response MUST NEVER overwrite User B's buyerStats",
  );
});

test("W2C-10a invariant 5: StorefrontApp discards slow user A responses after logout (user -> null)", async (t) => {
  const { container, createTrackedRoot } = installFakeDom(t);
  const { StorefrontApp, storefrontApi } = sharedRunner;

  const userACartDeferred = createDeferred();
  const userAOrdersDeferred = createDeferred();

  patchObject(t, storefrontApi, {
    hasSessionToken: () => false,
    loadCategories: async () => [],
    loadCatalog: async () => [],
    loadCart: async () => userACartDeferred.promise,
    loadBuyerOrders: async () => userAOrdersDeferred.promise,
    loadBuyerQuotes: async () => [],
    loadBuyerAppointments: async () => [],
  });

  const root = createTrackedRoot();

  await act(async () => {
    root.render(
      createElement(StorefrontApp, {
        user: makeUser("U-A", "buyerA"),
        onUserChange: () => {},
        onSwitchWorkspace: () => {},
        onLogout: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(8);
  });

  // Logout to guest (user = null) BEFORE User A's in-flight requests settle
  await act(async () => {
    root.render(
      createElement(StorefrontApp, {
        user: null,
        onUserChange: () => {},
        onSwitchWorkspace: () => {},
        onLogout: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(8);
  });

  // Resolve User A's slow responses AFTER logout
  await act(async () => {
    userACartDeferred.resolve({
      items: [
        { listingId: "A-1", quantity: 2, merchantId: "M-1", unitPriceCents: 100, title: "A1" },
      ],
      totalQuantity: 2,
      version: 3,
    });
    userAOrdersDeferred.resolve([
      makeOrder({ id: "A-ORD-9", paymentState: "UNPAID", state: "PENDING_PAYMENT" }),
    ]);
    await flushMicrotasks(12);
  });

  const badges = findAll(container, (el) => el.className.includes("sf-float-badge"));
  assert.equal(
    badges.length,
    0,
    "User A's stale loadCart response MUST NEVER leak into logged-out guest view",
  );
});

test("W2C-10a invariant 6: StorefrontApp recovery banner enforces synchronous mutex against double-click verify/replay", async (t) => {
  const { container, createTrackedRoot } = installFakeDom(t);
  const {
    StorefrontApp,
    storefrontApi,
    saveTxHandle,
    removeTxHandle,
  } = sharedRunner;

  const userA = makeUser("U-TX-1", "buyerTx");
  saveTxHandle({
    userId: userA.id,
    command: "order.place",
    key: "k-replay-mutex-1",
    quoteId: "Q-MUTEX-1",
    quoteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    fromCart: true,
    summary: "1 款商品",
  });
  t.after(() => removeTxHandle(userA.id, "k-replay-mutex-1"));

  const receiptDeferred = createDeferred();
  const placeOrderDeferred = createDeferred();
  let queryReceiptCalls = 0;
  let placeOrderCalls = 0;

  patchObject(t, storefrontApi, {
    hasSessionToken: () => false,
    loadCategories: async () => [],
    loadCatalog: async () => [],
    loadCart: async () => ({ items: [], merchantGroups: [], totalQuantity: 0, version: 1 }),
    loadBuyerOrders: async () => [],
    loadBuyerQuotes: async () => [],
    loadBuyerAppointments: async () => [],
    queryCommandReceipt: async () => {
      queryReceiptCalls += 1;
      return receiptDeferred.promise;
    },
    placeOrder: async () => {
      placeOrderCalls += 1;
      return placeOrderDeferred.promise;
    },
  });

  const root = createTrackedRoot();

  await act(async () => {
    root.render(
      createElement(StorefrontApp, {
        user: userA,
        onUserChange: () => {},
        onSwitchWorkspace: () => {},
        onLogout: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(8);
  });

  const verifyBtn = findAll(
    container,
    (el) => el.getAttribute("data-testid") === "storefront-tx-verify-btn",
  )[0];
  assert.ok(verifyBtn, "precondition: recovery banner verify button must render");

  // Synchronous double-click on verify button must issue only 1 receipt query
  const verifyClick = getReactProps(verifyBtn).onClick;
  await act(async () => {
    verifyClick();
    verifyClick();
    await flushMicrotasks(8);
  });
  assert.equal(
    queryReceiptCalls,
    1,
    "synchronous double-click on recovery banner verify must emit only 1 queryCommandReceipt",
  );

  // Resolve as ACTIVE_UNCOMMITTED (NOT_FOUND + quoteStatus ACTIVE) so replay button unlocks
  await act(async () => {
    receiptDeferred.resolve({
      status: "NOT_FOUND",
      command: "order.place",
      idempotencyKey: "k-replay-mutex-1",
      resultId: null,
      resultType: null,
      resultState: null,
      committedAt: null,
      serverNow: new Date().toISOString(),
      quoteStatus: "ACTIVE",
    });
    await flushMicrotasks(12);
  });

  const replayBtn = findAll(
    container,
    (el) => el.getAttribute("data-testid") === "storefront-tx-replay-btn",
  )[0];
  assert.ok(replayBtn, "precondition: recovery banner replay button must render");

  const replayClick = getReactProps(replayBtn).onClick;
  await act(async () => {
    replayClick();
    replayClick();
    await flushMicrotasks(8);
  });
  assert.equal(
    placeOrderCalls,
    1,
    "synchronous double-click on recovery banner replay must emit only 1 placeOrder",
  );

  await act(async () => {
    placeOrderDeferred.resolve(makeOrder({ id: "ORD-REPLAY-1" }));
    await flushMicrotasks(8);
  });
});

test("W2C-10a invariant 7: StorefrontApp direct account switch clears user A cart/stats immediately even if user B loadCart fails, and normal logout closes overlays", async (t) => {
  const { container, createTrackedRoot } = installFakeDom(t);
  const { StorefrontApp, storefrontApi } = sharedRunner;

  const userBCartDeferred = createDeferred();
  let cartCalls = 0;
  let orderCalls = 0;

  patchObject(t, storefrontApi, {
    hasSessionToken: () => false,
    loadCategories: async () => [],
    loadCatalog: async () => [],
    loadCart: async () => {
      cartCalls += 1;
      if (cartCalls === 1) {
        return {
          items: [
            { listingId: "A-1", quantity: 2, merchantId: "M-1", unitPriceCents: 100, title: "A1" },
            { listingId: "A-2", quantity: 1, merchantId: "M-1", unitPriceCents: 100, title: "A2" },
          ],
          merchantGroups: [],
          totalQuantity: 3,
          version: 1,
        };
      }
      return userBCartDeferred.promise;
    },
    loadBuyerOrders: async () => {
      orderCalls += 1;
      if (orderCalls === 1) {
        return [
          makeOrder({ id: "A-O1", paymentState: "UNPAID", state: "PENDING_PAYMENT" }),
          makeOrder({ id: "A-O2", paymentState: "UNPAID", state: "PENDING_PAYMENT" }),
        ];
      }
      return [];
    },
    loadBuyerQuotes: async () => [],
    loadBuyerAppointments: async () => [],
  });

  const root = createTrackedRoot();
  await act(async () => {
    root.render(
      createElement(StorefrontApp, {
        user: makeUser("U-A", "buyerA"),
        onUserChange: () => {},
        onSwitchWorkspace: () => {},
        onLogout: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(12);
  });

  assert.equal(findAll(container, (el) => el.className.includes("sf-float-badge"))[0]?.textContent, "2");
  assert.equal(
    findAll(container, (el) => el.tagName === "BUTTON" && el.textContent.includes("待付款"))[0]?.textContent,
    "2待付款",
  );

  // Switch directly from userA -> userB while userB loadCart is still pending
  await act(async () => {
    root.render(
      createElement(StorefrontApp, {
        user: makeUser("U-B", "buyerB"),
        onUserChange: () => {},
        onSwitchWorkspace: () => {},
        onLogout: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(8);
  });

  assert.equal(
    findAll(container, (el) => el.className.includes("sf-float-badge")).length,
    0,
    "switching userA -> userB must immediately clear userA cart badge while userB loads",
  );
  assert.equal(
    findAll(container, (el) => el.tagName === "BUTTON" && el.textContent.includes("待付款"))[0]?.textContent,
    "0待付款",
    "switching userA -> userB must immediately reset userA buyerStats",
  );

  // Even when userB loadCart rejects transiently, userA's cart must NEVER remain
  await act(async () => {
    userBCartDeferred.reject(new Error("transient network failure"));
    await flushMicrotasks(12);
  });
  assert.equal(
    findAll(container, (el) => el.className.includes("sf-float-badge")).length,
    0,
    "failed userB loadCart must never leave userA cart badge visible",
  );

  // Open CartDrawer as userB, then perform normal logout (user -> null WITHOUT SESSION_EXPIRED_EVENT)
  const cartRailBtn = findAll(
    container,
    (el) => el.className.includes("sf-float-rail-btn") && el.textContent.includes("进货单"),
  )[0];
  await act(async () => {
    getReactProps(cartRailBtn).onClick();
    await flushMicrotasks(12);
  });
  await waitForCondition(
    () => findAll(container, (el) => el.className.includes("sf-cart-drawer")).length > 0,
  );
  assert.equal(findAll(container, (el) => el.className.includes("sf-cart-drawer")).length, 1);

  await act(async () => {
    root.render(
      createElement(StorefrontApp, {
        user: null,
        onUserChange: () => {},
        onSwitchWorkspace: () => {},
        onLogout: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(12);
  });
  assert.equal(
    findAll(container, (el) => el.className.includes("sf-cart-drawer")).length,
    0,
    "normal logout (user -> null) must close CartDrawer immediately",
  );
});

test("W2C-10a invariant 8: CartDrawer in-flight onCartUpdated resolving after SESSION_EXPIRED_EVENT must NOT write stale userA cart", async (t) => {
  const { host, container, createTrackedRoot } = installFakeDom(t);
  const { StorefrontApp, storefrontApi, SESSION_EXPIRED_EVENT } = sharedRunner;

  const batchChangeDeferred = createDeferred();
  const sampleLine = {
    listingId: "ITEM-1",
    title: "测试货架",
    quantity: 2,
    unit: "件",
    unitPriceCents: 1000,
    goodsCents: 2000,
    minOrderQty: 1,
    purchaseStep: 1,
    available: 50,
    selected: true,
    purchasable: true,
    statusCode: "OK",
    merchantId: "M-1",
  };
  const initialCart = {
    items: [sampleLine],
    merchantGroups: [
      {
        merchantId: "M-1",
        merchantName: "源头厂",
        sellerType: "SELF_OPERATED",
        canCheckout: true,
        selectedGoodsCents: 2000,
        selectedQuantity: 2,
        lines: [sampleLine],
        mixedProgress: [],
      },
    ],
    totalQuantity: 2,
    version: 1,
  };

  let changeCalls = 0;
  patchObject(t, storefrontApi, {
    hasSessionToken: () => false,
    loadCategories: async () => [],
    loadCatalog: async () => [],
    loadCart: async () => initialCart,
    changeCart: async () => {
      changeCalls += 1;
      return batchChangeDeferred.promise;
    },
    changeCartBatch: async () => {
      changeCalls += 1;
      return batchChangeDeferred.promise;
    },
    loadBuyerOrders: async () => [],
    loadBuyerQuotes: async () => [],
    loadBuyerAppointments: async () => [],
  });

  const root = createTrackedRoot();
  await act(async () => {
    root.render(
      createElement(StorefrontApp, {
        user: makeUser("U-A", "buyerA"),
        onUserChange: () => {},
        onSwitchWorkspace: () => {},
        onLogout: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(12);
  });

  // Open CartDrawer and toggle line checkbox to start an immediate in-flight changeCart/changeCartBatch
  const cartRailBtn = findAll(
    container,
    (el) => el.className.includes("sf-float-rail-btn") && el.textContent.includes("进货单"),
  )[0];
  await act(async () => {
    getReactProps(cartRailBtn).onClick();
    await flushMicrotasks(12);
  });
  await waitForCondition(
    () => findAll(container, (el) => el.className.includes("sf-cart-drawer")).length > 0,
  );
  const checkbox = findAll(
    container,
    (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "勾选 测试货架",
  )[0];
  assert.ok(checkbox, "precondition: CartDrawer selection checkbox must render");

  await act(async () => {
    getReactProps(checkbox).onChange({ target: { checked: false } });
    await flushMicrotasks(4);
  });
  assert.equal(changeCalls, 1, "precondition: toggling checkbox must launch in-flight cart update");

  // Session expires while changeCartBatch is still in flight
  await act(async () => {
    host.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    await flushMicrotasks(8);
  });
  assert.equal(findAll(container, (el) => el.className.includes("sf-float-badge")).length, 0);

  // Late resolve of userA changeCartBatch must NOT poison guest / next session cart
  await act(async () => {
    batchChangeDeferred.resolve({
      ...initialCart,
      items: [{ ...sampleLine, quantity: 3 }],
      version: 2,
    });
    await flushMicrotasks(12);
  });
  assert.equal(
    findAll(container, (el) => el.className.includes("sf-float-badge")).length,
    0,
    "late CartDrawer onCartUpdated after SESSION_EXPIRED_EVENT must NEVER write stale cart",
  );
});

test("W2C-10a invariant 9: CheckoutModal cross-mutexes pending verify/replay and ignores post-unmount navigation", async (t) => {
  const { container, createTrackedRoot } = installFakeDom(t);
  const { CheckoutModal, storefrontApi, saveTxHandle, removeTxHandle } = sharedRunner;

  const userA = makeUser("U-CM-1", "buyerCm");
  saveTxHandle({
    userId: userA.id,
    command: "order.place",
    key: "k-cm-mutex-1",
    quoteId: "Q-CM-1",
    quoteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    fromCart: false,
    summary: "1 款商品",
  });
  t.after(() => removeTxHandle(userA.id, "k-cm-mutex-1"));

  let receiptCalls = 0;
  let placeOrderCalls = 0;
  let navigatedAfterUnmount = 0;
  const secondReceiptDeferred = createDeferred();
  const replayDeferred = createDeferred();

  patchObject(t, storefrontApi, {
    health: async () => ({ liveMode: false, wechatPaySimulator: true, bankTransfer: true }),
    loadCatalogDetail: async () => ({
      id: "ITEM-1",
      merchantId: "M-1",
      merchantName: "源头店",
      sellerType: "SELF_OPERATED",
      scene: "WHOLESALE",
      title: "测试商品",
      priceCents: 1000,
      unit: "件",
      minOrderQty: 1,
      purchaseStep: 1,
      available: 100,
      deliveryMethods: ["SHIP"],
      fulfillmentMode: "WAREHOUSE",
      tiers: [],
    }),
    loadBuyerOrders: async () => [],
    loadShop: async () => ({
      id: "M-1",
      sellerType: "SELF_OPERATED",
      shopName: "源头店",
      legalName: "源头公司",
      pickupPoints: [],
    }),
    queryCommandReceipt: async () => {
      receiptCalls += 1;
      if (receiptCalls === 1) {
        return {
          status: "NOT_FOUND",
          command: "order.place",
          idempotencyKey: "k-cm-mutex-1",
          resultId: null,
          resultType: null,
          resultState: null,
          committedAt: null,
          serverNow: new Date().toISOString(),
          quoteStatus: "ACTIVE",
        };
      }
      return secondReceiptDeferred.promise;
    },
    placeOrder: async () => {
      placeOrderCalls += 1;
      return replayDeferred.promise;
    },
  });

  const root = createTrackedRoot();
  await act(async () => {
    root.render(
      createElement(CheckoutModal, {
        user: userA,
        selections: [{ listingId: "ITEM-1", quantity: 1, quotationId: "" }],
        onClose: () => {},
        onViewOrderInCenter: () => {
          navigatedAfterUnmount += 1;
        },
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(12);
  });

  // First click unlocks replay button (ACTIVE_UNCOMMITTED)
  const verifyBtn1 = findAll(container, (el) => el.getAttribute("data-testid") === "checkout-verify-btn")[0];
  assert.ok(verifyBtn1, "precondition: checkout-verify-btn must render");
  await act(async () => {
    getReactProps(verifyBtn1).onClick();
    await flushMicrotasks(12);
  });

  const verifyBtn2 = findAll(container, (el) => el.getAttribute("data-testid") === "checkout-verify-btn")[0];
  const replayBtn = findAll(container, (el) => el.getAttribute("data-testid") === "checkout-replay-btn")[0];
  assert.ok(replayBtn, "precondition: checkout-replay-btn must render after ACTIVE_UNCOMMITTED");

  // Same-frame click on BOTH verify and replay must execute only 1 action (cross-mutex)
  await act(async () => {
    getReactProps(verifyBtn2).onClick();
    getReactProps(replayBtn).onClick();
    await flushMicrotasks(8);
  });
  assert.equal(
    placeOrderCalls,
    0,
    "concurrent replay click while verify is in flight must be blocked by cross-mutex",
  );
  assert.equal(receiptCalls, 2);

  // Unmount CheckoutModal BEFORE secondReceiptDeferred resolves as CLAIMED_OTHER
  act(() => root.unmount());
  await act(async () => {
    secondReceiptDeferred.resolve({
      status: "NOT_FOUND",
      command: "order.place",
      idempotencyKey: "k-cm-mutex-1",
      resultId: null,
      resultType: null,
      resultState: null,
      committedAt: null,
      serverNow: new Date().toISOString(),
      quoteStatus: "CLAIMED",
    });
    await flushMicrotasks(12);
  });
  assert.equal(
    navigatedAfterUnmount,
    0,
    "CheckoutModal verify resolving CLAIMED_OTHER after unmount must NOT call onViewOrderInCenter",
  );
});

test("W2C-10a invariant 10: CheckoutModal resets bank voucher note & file when switching initialOrder", async (t) => {
  const { container, createTrackedRoot } = installFakeDom(t);
  const { CheckoutModal, storefrontApi } = sharedRunner;

  const orderA = makeOrder({ id: "ORD-SELF-A1", merchantId: "M-SELF", sellerType: "SELF_OPERATED" });
  const orderB = makeOrder({ id: "ORD-SELF-B2", merchantId: "M-SELF", sellerType: "SELF_OPERATED" });

  patchObject(t, storefrontApi, {
    health: async () => ({
      liveMode: true,
      wechatPayments: true,
      wechatPaySimulator: false,
      wechatPayMode: "LIVE",
      bankTransfer: true,
    }),
    loadBuyerPayments: async () => [
      { id: "PAY-A", orderId: orderA.id, channel: "BANK", status: "PENDING" },
      { id: "PAY-B", orderId: orderB.id, channel: "BANK", status: "PENDING" },
    ],
    loadShop: async () => ({
      id: "M-SELF",
      sellerType: "SELF_OPERATED",
      shopName: "自营总店",
      legalName: "自营公司",
      pickupPoints: [],
    }),
  });

  const root = createTrackedRoot();
  await act(async () => {
    root.render(
      createElement(CheckoutModal, {
        user: makeUser("U-1", "buyer1"),
        initialOrder: orderA,
        onClose: () => {},
        onViewOrderInCenter: () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(12);
  });

  const noteInputA = findAll(
    container,
    (el) => el.tagName === "INPUT" && (el.getAttribute("placeholder") || "").includes("对公汇款"),
  )[0];
  assert.ok(noteInputA, "precondition: bank voucher note input must render for orderA");
  await act(async () => {
    getReactProps(noteInputA).onChange({ target: { value: "ORDER_A_RECEIPT_NOTE" } });
    await flushMicrotasks(4);
  });
  assert.equal(noteInputA.value, "ORDER_A_RECEIPT_NOTE");

  // Switch initialOrder to orderB
  await act(async () => {
    root.render(
      createElement(CheckoutModal, {
        user: makeUser("U-1", "buyer1"),
        initialOrder: orderB,
        onClose: () => {},
        onViewOrderInCenter: () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(12);
  });

  const noteInputB = findAll(
    container,
    (el) => el.tagName === "INPUT" && (el.getAttribute("placeholder") || "").includes("对公汇款"),
  )[0];
  assert.ok(noteInputB, "precondition: bank voucher note input must render for orderB");
  assert.equal(
    noteInputB.value,
    "",
    "switching initialOrder from orderA to orderB must reset voucherNote so orderA receipt note never leaks onto orderB",
  );
});

test("W2C-10a invariant 11: StorefrontApp recovery banner hanging verify for userA does NOT deadlock userB after account switch", async (t) => {
  const { container, createTrackedRoot } = installFakeDom(t);
  const { StorefrontApp, storefrontApi, saveTxHandle, removeTxHandle } = sharedRunner;

  const userA = makeUser("U-REC-A", "buyerRecA");
  const userB = makeUser("U-REC-B", "buyerRecB");
  saveTxHandle({
    userId: userA.id,
    command: "order.place",
    key: "k-rec-a",
    quoteId: "Q-REC-A",
    quoteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    fromCart: true,
    summary: "A 商品",
  });
  saveTxHandle({
    userId: userB.id,
    command: "order.place",
    key: "k-rec-b",
    quoteId: "Q-REC-B",
    quoteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    fromCart: true,
    summary: "B 商品",
  });
  t.after(() => {
    removeTxHandle(userA.id, "k-rec-a");
    removeTxHandle(userB.id, "k-rec-b");
  });

  const receiptADeferred = createDeferred();
  const receiptBDeferred = createDeferred();
  let receiptCalls = 0;

  patchObject(t, storefrontApi, {
    hasSessionToken: () => false,
    loadCategories: async () => [],
    loadCatalog: async () => [],
    loadCart: async () => ({ items: [], merchantGroups: [], totalQuantity: 0, version: 1 }),
    loadBuyerOrders: async () => [],
    loadBuyerQuotes: async () => [],
    loadBuyerAppointments: async () => [],
    queryCommandReceipt: async (_cmd, key) => {
      receiptCalls += 1;
      return key === "k-rec-a" ? receiptADeferred.promise : receiptBDeferred.promise;
    },
  });

  const root = createTrackedRoot();
  await act(async () => {
    root.render(
      createElement(StorefrontApp, {
        user: userA,
        onUserChange: () => {},
        onSwitchWorkspace: () => {},
        onLogout: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(8);
  });

  // Start hanging verify for userA
  const verifyBtnA = findAll(container, (el) => el.getAttribute("data-testid") === "storefront-tx-verify-btn")[0];
  await act(async () => {
    getReactProps(verifyBtnA).onClick();
    await flushMicrotasks(4);
  });
  assert.equal(receiptCalls, 1);

  // Switch to userB while userA's verify is still hanging
  await act(async () => {
    root.render(
      createElement(StorefrontApp, {
        user: userB,
        onUserChange: () => {},
        onSwitchWorkspace: () => {},
        onLogout: async () => {},
        onNotify: () => {},
      }),
    );
    await flushMicrotasks(8);
  });

  const verifyBtnB = findAll(container, (el) => el.getAttribute("data-testid") === "storefront-tx-verify-btn")[0];
  assert.ok(verifyBtnB, "precondition: userB recovery banner verify button must render");
  assert.equal(verifyBtnB.disabled, false, "userB recovery verify button must NOT stay disabled from userA's hanging request");

  await act(async () => {
    getReactProps(verifyBtnB).onClick();
    await flushMicrotasks(8);
  });
  assert.equal(
    receiptCalls,
    2,
    "userB clicking recovery verify must not be blocked by userA's hanging recoveryBusyRef",
  );

  // Late settlement of userA must not clear userB's active busy lock
  await act(async () => {
    receiptADeferred.resolve({
      status: "NOT_FOUND",
      command: "order.place",
      idempotencyKey: "k-rec-a",
      resultId: null,
      resultType: null,
      resultState: null,
      committedAt: null,
      serverNow: new Date().toISOString(),
      quoteStatus: "ACTIVE",
    });
    await flushMicrotasks(8);
  });
  const verifyBtnBAfterASettles = findAll(
    container,
    (el) => el.getAttribute("data-testid") === "storefront-tx-verify-btn",
  )[0];
  assert.equal(
    verifyBtnBAfterASettles.disabled,
    true,
    "userA's late finally must NOT unlock userB's active verify lock",
  );

  await act(async () => {
    receiptBDeferred.resolve({
      status: "NOT_FOUND",
      command: "order.place",
      idempotencyKey: "k-rec-b",
      resultId: null,
      resultType: null,
      resultState: null,
      committedAt: null,
      serverNow: new Date().toISOString(),
      quoteStatus: "ACTIVE",
    });
    await flushMicrotasks(8);
  });
});
});
