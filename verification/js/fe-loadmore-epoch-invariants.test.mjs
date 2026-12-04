import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test, { after, before, describe } from "node:test";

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

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

class FakeNode extends EventTarget {
  constructor(nodeType, ownerDocument) {
    super();
    this.nodeType = nodeType;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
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
  appendChild(child) {
    return this.insertBefore(child, null);
  }
  insertBefore(child, refNode) {
    if (child.nodeType === 11) {
      const kids = [...child.childNodes];
      for (const k of kids) this.insertBefore(k, refNode);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const idx = refNode ? this.childNodes.indexOf(refNode) : -1;
    if (idx >= 0) this.childNodes.splice(idx, 0, child);
    else this.childNodes.push(child);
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
  contains(target) {
    let cur = target;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
}

class FakeText extends FakeNode {
  constructor(text, ownerDocument) {
    super(3, ownerDocument);
    this._data = String(text ?? "");
  }
  get nodeValue() {
    return this._data;
  }
  set nodeValue(v) {
    this._data = String(v ?? "");
  }
  get data() {
    return this._data;
  }
  set data(v) {
    this._data = String(v ?? "");
  }
  get textContent() {
    return this._data;
  }
  set textContent(v) {
    this._data = String(v ?? "");
  }
}

class FakeComment extends FakeNode {
  constructor(text, ownerDocument) {
    super(8, ownerDocument);
    this.nodeValue = String(text ?? "");
    this.data = this.nodeValue;
  }
  get textContent() {
    return "";
  }
}

class FakeFragment extends FakeNode {
  constructor(ownerDocument) {
    super(11, ownerDocument);
  }
}

class FakeElement extends FakeNode {
  constructor(tagName, ownerDocument, namespaceURI = "http://www.w3.org/1999/xhtml") {
    super(1, ownerDocument);
    this.tagName = String(tagName).toUpperCase();
    this.nodeName = this.tagName;
    this.namespaceURI = namespaceURI;
    this.attributes = new Map();
    this.style = {};
    this.dataset = {};
    this.disabled = false;
    this.checked = false;
    this.value = "";
    this.selected = false;
    this.defaultSelected = false;
    this.multiple = false;
    this.tabIndex = 0;
  }
  get options() {
    return this.querySelectorAll("option");
  }
  get className() {
    return this.attributes.get("class") ?? "";
  }
  set className(v) {
    this.attributes.set("class", String(v ?? ""));
  }
  get textContent() {
    return this.childNodes.map((n) => n.textContent ?? "").join("");
  }
  set textContent(v) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (v !== null && v !== undefined && String(v) !== "") {
      this.appendChild(new FakeText(String(v), this.ownerDocument));
    }
  }
  get innerHTML() {
    return this.textContent;
  }
  set innerHTML(v) {
    this.textContent = v;
  }
  setAttribute(name, value) {
    const k = String(name).toLowerCase();
    const s = String(value ?? "");
    this.attributes.set(k, s);
    if (k === "disabled") this.disabled = true;
    if (k === "value") this.value = s;
  }
  removeAttribute(name) {
    const k = String(name).toLowerCase();
    this.attributes.delete(k);
    if (k === "disabled") this.disabled = false;
  }
  getAttribute(name) {
    const k = String(name).toLowerCase();
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  hasAttribute(name) {
    return this.attributes.has(String(name).toLowerCase());
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  blur() {
    if (this.ownerDocument && this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
  }
  getBoundingClientRect() {
    return { top: 0, left: 0, right: 100, bottom: 30, width: 100, height: 30 };
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  querySelectorAll(selector) {
    const wanted = selector.trim().toUpperCase();
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) {
          if (wanted === "*" || child.tagName === wanted) out.push(child);
          walk(child);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function getReactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : null;
}

function findButtons(container, textSubstr) {
  return container
    .querySelectorAll("button")
    .filter((btn) => btn.textContent.includes(textSubstr));
}

function clickReactButton(el) {
  const props = getReactProps(el);
  assert.ok(props?.onClick, `button missing React onClick: ${el.textContent}`);
  assert.equal(
    Boolean(el.disabled || props.disabled),
    false,
    `button is disabled: ${el.textContent}`,
  );
  props.onClick({
    preventDefault() {},
    stopPropagation() {},
    currentTarget: el,
    target: el,
  });
}

function clickReactButtonRaw(el) {
  const props = getReactProps(el);
  assert.ok(props?.onClick, `button missing React onClick: ${el.textContent}`);
  props.onClick({
    preventDefault() {},
    stopPropagation() {},
    currentTarget: el,
    target: el,
  });
}

function changeReactSelect(el, nextValue) {
  const props = getReactProps(el);
  assert.ok(props?.onChange, "select missing React onChange");
  el.value = nextValue;
  props.onChange({
    target: { value: nextValue },
    currentTarget: { value: nextValue },
    preventDefault() {},
    stopPropagation() {},
  });
}

async function flushUi(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const globalKeys = [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "Node",
  "Element",
  "sessionStorage",
  "localStorage",
  "IS_REACT_ACT_ENVIRONMENT",
];

let sharedServer;
let sharedRunner;
let sharedDoc;
let sharedStorage;
let savedGlobals;
let originalEnvLive;
let mods;

describe("FT-00 loadMore epoch and sync mutex invariants", () => {
  before(async () => {
  originalEnvLive = process.env.VITE_LIVE_MODE;
  process.env.VITE_LIVE_MODE = "true";
  savedGlobals = globalKeys.map((k) => [
    k,
    Object.getOwnPropertyDescriptor(globalThis, k),
  ]);
  sharedStorage = new Map();

  const doc = Object.assign(new FakeNode(9, null), {
    defaultView: null,
    activeElement: null,
    createElement(tag) {
      return new FakeElement(tag, doc);
    },
    createElementNS(ns, tag) {
      return new FakeElement(tag, doc, ns);
    },
    createTextNode(text) {
      return new FakeText(text, doc);
    },
    createComment(text) {
      return new FakeComment(text, doc);
    },
    createDocumentFragment() {
      return new FakeFragment(doc);
    },
    querySelectorAll(selector) {
      return doc.body.querySelectorAll(selector);
    },
    querySelector(selector) {
      return doc.body.querySelector(selector);
    },
  });
  doc.ownerDocument = doc;
  doc.documentElement = new FakeElement("html", doc);
  doc.body = new FakeElement("body", doc);
  doc.documentElement.appendChild(doc.body);
  doc.activeElement = doc.body;
  sharedDoc = doc;

  const win = Object.assign(new EventTarget(), {
    document: doc,
    location: { hash: "", pathname: "/", search: "", href: "http://localhost/" },
    history: {
      pushState() {},
      replaceState() {},
    },
    navigator: { userAgent: "node-test", clipboard: { writeText: async () => {} } },
    HTMLIFrameElement: class {},
    HTMLElement: FakeElement,
    Node: FakeNode,
    Element: FakeElement,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    requestAnimationFrame: (cb) => globalThis.setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id) => globalThis.clearTimeout(id),
    matchMedia: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }),
  });
  doc.defaultView = win;

  const storageImpl = {
    getItem: (k) => sharedStorage.get(k) ?? null,
    setItem: (k, v) => sharedStorage.set(k, String(v)),
    removeItem: (k) => sharedStorage.delete(k),
    clear: () => sharedStorage.clear(),
  };

  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: win });
  Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: doc });
  Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true, value: win.navigator });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, writable: true, value: FakeElement });
  Object.defineProperty(globalThis, "Node", { configurable: true, writable: true, value: FakeNode });
  Object.defineProperty(globalThis, "Element", { configurable: true, writable: true, value: FakeElement });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, writable: true, value: storageImpl });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: storageImpl });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  sharedServer = await createServer({
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, ws: false },
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
  });
  sharedRunner = createServerModuleRunner(sharedServer.environments.ssr);

  const [
    { SupplierPortalPage },
    { ShippingPage },
    { MerchantAfterSalesPage },
    { OffersPage },
    { ClearanceLotsPage },
    { PlatformFinancePage },
    { SettingsPage },
    { useRequestEpoch },
  ] = await Promise.all([
    sharedRunner.import(srcPath("pages/SupplierPortalPage.tsx")),
    sharedRunner.import(srcPath("pages/merchant/ShippingPage.tsx")),
    sharedRunner.import(srcPath("pages/merchant/MerchantAfterSalesPage.tsx")),
    sharedRunner.import(srcPath("pages/merchant/OffersPage.tsx")),
    sharedRunner.import(srcPath("pages/merchant/ClearanceLotsPage.tsx")),
    sharedRunner.import(srcPath("pages/PlatformFinancePage.tsx")),
    sharedRunner.import(srcPath("pages/management/SettingsPage.tsx")),
    sharedRunner.import(srcPath("utils/useRequestEpoch.ts")),
  ]);

  mods = {
    SupplierPortalPage,
    ShippingPage,
    MerchantAfterSalesPage,
    OffersPage,
    ClearanceLotsPage,
    PlatformFinancePage,
    SettingsPage,
    useRequestEpoch,
  };
});

after(async () => {
  if (sharedRunner) await sharedRunner.close();
  if (sharedServer) await sharedServer.close();
  if (originalEnvLive === undefined) delete process.env.VITE_LIVE_MODE;
  else process.env.VITE_LIVE_MODE = originalEnvLive;
  for (const [k, desc] of savedGlobals ?? []) {
    if (desc) Object.defineProperty(globalThis, k, desc);
    else delete globalThis[k];
  }
});

function mountView(t, element) {
  sharedStorage.clear();
  const container = sharedDoc.createElement("div");
  sharedDoc.body.appendChild(container);
  const root = createRoot(container);
  let mounted = true;
  const unmount = () => {
    if (!mounted) return;
    mounted = false;
    act(() => root.unmount());
    if (container.parentNode) container.parentNode.removeChild(container);
  };
  t.after(unmount);
  act(() => root.render(element));
  return {
    container,
    rerender(nextEl) {
      act(() => root.render(nextEl));
    },
    unmount,
  };
}

const MERCHANT_ACCESS = {
  kind: "authenticated",
  scope: "merchant",
  userId: "usr_merchant_1",
  merchantId: "mer_A",
  isMerchantOwner: true,
  merchantRoles: ["OWNER"],
  permissions: [
    "merchant.order.read",
    "merchant.order.ship",
    "merchant.pickup.verify",
    "merchant.aftersales.read",
    "merchant.aftersales.review",
    "merchant.refund.request",
    "merchant.wholesale.create",
    "merchant.wholesale.edit",
    "merchant.clearance.create",
    "merchant.clearance.edit",
    "merchant.inventory.read",
    "merchant.inventory.adjust",
    "merchant.quote.read",
    "merchant.quote.reply",
    "merchant.staff.manage",
    "merchant.shop.edit",
  ],
};

const PLATFORM_FINANCE_ACCESS = {
  kind: "authenticated",
  scope: "platform",
  userId: "usr_platform_fin_1",
  platformRoles: ["FINANCE", "ADMIN"],
  permissions: [
    "platform.payment.verify",
    "platform.reconciliation.read",
    "platform.order.read",
    "platform.aftersales.decide",
    "platform.audit.read",
    "platform.system.jobs",
  ],
  memberMerchantIds: [],
};

test("SupplierPortalPage: switching supplier during in-flight loadMoreDispatches & loadMoreShipments blocks cross-tenant bleed, aborts stale signal, enforces sync double-click mutex, and suppresses stale errors", async (t) => {
  const dispPage2A = createDeferred();
  const shipPage2A = createDeferred();
  let dispPage2Calls = 0;
  let dispPage2Signal = null;
  let shipPage2Signal = null;

  t.mock.method(globalThis, "fetch", async (url, init) => {
    const parsed = new URL(String(url), "http://localhost");
    const view = parsed.searchParams.get("view");
    const supplierId = parsed.searchParams.get("supplierId");
    const cursor = parsed.searchParams.get("cursor");

    if (parsed.pathname === "/api/health") {
      return jsonResponse({ data: { status: "UP", liveMode: true } });
    }
    if (view === "dispatches" && supplierId === "sup_A" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "disp_A1",
              orderId: "ord_A1",
              merchantId: "mer_1",
              supplierId: "sup_A",
              state: "DISPATCHED",
              receiverName: "收件人A1",
              receiverPhone: "13800000001",
              receiverAddress: "上海A1",
              lines: [{ skuId: "sku_A1", title: "A1派单商品", quantity: 2, shippedQuantity: 0, unitPriceCents: 1000 }],
              createdAt: "2026-12-01T00:00:00Z",
            },
          ],
          nextCursor: "cur_disp_A2",
        },
      });
    }
    if (view === "dispatches" && supplierId === "sup_A" && cursor === "cur_disp_A2") {
      dispPage2Calls += 1;
      dispPage2Signal = init?.signal ?? null;
      return dispPage2A.promise;
    }
    if (view === "dispatches" && supplierId === "sup_B" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "disp_B1",
              orderId: "ord_B1",
              merchantId: "mer_2",
              supplierId: "sup_B",
              state: "DISPATCHED",
              receiverName: "收件人B1",
              receiverPhone: "13800000002",
              receiverAddress: "北京B1",
              lines: [{ skuId: "sku_B1", title: "B1派单商品", quantity: 1, shippedQuantity: 0, unitPriceCents: 2000 }],
              createdAt: "2026-12-02T00:00:00Z",
            },
          ],
          nextCursor: null,
        },
      });
    }
    if (view === "shipments" && supplierId === "sup_A" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "shp_A1",
              orderId: "ord_A1",
              supplierId: "sup_A",
              carrier: "顺丰速运",
              trackingNo: "SF_A1_INIT",
              state: "SHIPPED",
              createdAt: "2026-12-01T01:00:00Z",
            },
          ],
          nextCursor: "cur_ship_A2",
        },
      });
    }
    if (view === "shipments" && supplierId === "sup_A" && cursor === "cur_ship_A2") {
      shipPage2Signal = init?.signal ?? null;
      return shipPage2A.promise;
    }
    if (view === "shipments" && supplierId === "sup_B" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "shp_B1",
              orderId: "ord_B1",
              supplierId: "sup_B",
              carrier: "中通快递",
              trackingNo: "ZT_B1_INIT",
              state: "SHIPPED",
              createdAt: "2026-12-02T01:00:00Z",
            },
          ],
          nextCursor: null,
        },
      });
    }
    return jsonResponse({ data: { items: [], nextCursor: null } });
  });

  const notifications = [];
  const liveUser = {
    id: "usr_sup_1",
    login: "sup1",
    platformRoles: [],
    merchants: [],
    suppliers: [
      { id: "sup_A", merchantId: "mer_1", name: "华东代发厂A", state: "ACTIVE" },
      { id: "sup_B", merchantId: "mer_2", name: "华南代发厂B", state: "ACTIVE" },
    ],
  };

  const view = mountView(
    t,
    createElement(mods.SupplierPortalPage, {
      liveUser,
      availableWorkspaces: ["supplier"],
      onWorkspaceChange: () => {},
      onNotify: (msg, tone) => notifications.push({ msg, tone }),
    }),
  );
  await flushUi();

  assert.ok(view.container.textContent.includes("A1派单商品"));
  const loadMoreBtns = findButtons(view.container, "加载更多");
  assert.equal(loadMoreBtns.length, 1);

  // Sync double-click before React re-renders must only trigger 1 fetch
  act(() => {
    clickReactButtonRaw(loadMoreBtns[0]);
    clickReactButtonRaw(loadMoreBtns[0]);
  });
  await flushUi(2);
  assert.equal(dispPage2Calls, 1, "same-frame double-click must fire only 1 loadMoreDispatches request");

  // Switch supplier A -> B while sup_A page 2 is still in-flight
  const supplierSelect = view.container.querySelectorAll("select")[0];
  assert.ok(supplierSelect, "supplier switcher <select> must exist");
  act(() => changeReactSelect(supplierSelect, "sup_B"));
  await flushUi();

  assert.ok(view.container.textContent.includes("B1派单商品"));
  assert.equal(dispPage2Signal?.aborted, true, "sup_A loadMoreDispatches signal must be aborted on supplier switch");

  // Late response from sup_A resolves ignoring abort -> MUST NOT pollute sup_B or resurrect cursor
  dispPage2A.resolve(
    jsonResponse({
      data: {
        items: [
          {
            id: "disp_A2_LEAK",
            orderId: "ord_A2_LEAK",
            merchantId: "mer_1",
            supplierId: "sup_A",
            state: "DISPATCHED",
            receiverName: "泄露收件人A2",
            receiverPhone: "13899999999",
            receiverAddress: "上海泄露A2",
            lines: [{ skuId: "sku_A2", title: "跨供应商泄露派单A2", quantity: 9, shippedQuantity: 0, unitPriceCents: 9900 }],
            createdAt: "2026-12-01T02:00:00Z",
          },
        ],
        nextCursor: "cur_disp_A3_LEAK",
      },
    }),
  );
  await flushUi();

  assert.ok(
    !view.container.textContent.includes("跨供应商泄露派单A2"),
    "stale sup_A dispatches page 2 must NEVER bleed into sup_B",
  );
  assert.equal(
    findButtons(view.container, "加载更多").length,
    0,
    "stale sup_A nextCursor must NEVER overwrite sup_B null cursor",
  );

  // Now switch back to sup_A, open shipments tab, trigger loadMoreShipments, then switch to sup_B
  act(() => changeReactSelect(view.container.querySelectorAll("select")[0], "sup_A"));
  await flushUi();
  const shipTabBtn = findButtons(view.container, "已发包裹")[0];
  assert.ok(shipTabBtn, "shipments tab button must exist");
  act(() => clickReactButton(shipTabBtn));
  await flushUi();
  assert.ok(view.container.textContent.includes("SF_A1_INIT"));

  const shipLoadMoreBtn = findButtons(view.container, "加载更多")[0];
  assert.ok(shipLoadMoreBtn, "shipments loadMore button must exist");
  act(() => clickReactButton(shipLoadMoreBtn));
  await flushUi(2);

  act(() => changeReactSelect(view.container.querySelectorAll("select")[0], "sup_B"));
  await flushUi();
  assert.equal(shipPage2Signal?.aborted, true, "sup_A loadMoreShipments signal must be aborted on supplier switch");

  // Reject stale sup_A shipment loadMore with network error -> MUST NOT leak warning toast into sup_B
  shipPage2A.reject(new Error("sup_A_stale_network_error"));
  await flushUi();
  assert.equal(
    notifications.filter((n) => n.msg.includes("sup_A_stale_network_error")).length,
    0,
    "stale sup_A loadMoreShipments error must NEVER toast into sup_B",
  );
});

test("ShippingPage: switching merchant during in-flight handleLoadMore blocks cross-merchant order/shipment bleed and aborts stale signal", async (t) => {
  const page2OrdersA = createDeferred();
  const page2ShipsA = createDeferred();
  let page2OrderSignal = null;
  let page2ShipSignal = null;

  t.mock.method(globalThis, "fetch", async (url, init) => {
    const parsed = new URL(String(url), "http://localhost");
    const view = parsed.searchParams.get("view");
    const merchantId = parsed.searchParams.get("merchantId");
    const cursor = parsed.searchParams.get("cursor");

    if (parsed.pathname === "/api/health") {
      return jsonResponse({ data: { status: "UP", liveMode: true } });
    }
    if (view === "orders" && merchantId === "mer_A" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "ord_merA_1",
              merchantId: "mer_A",
              state: "PAID",
              paymentState: "PAID",
              delivery: { method: "SHIP", receiver: "商户A买家1", phone: "13800001111" },
              totalCents: 12000,
              createdAt: "2026-12-01T00:00:00Z",
              lines: [{ lineId: "l1", title: "商户A初始订单商品", quantity: 1, goodsCents: 12000, fulfillmentMode: "COMPANY_WAREHOUSE" }],
            },
          ],
          nextCursor: "cur_ord_A2",
        },
      });
    }
    if (view === "orders" && merchantId === "mer_A" && cursor === "cur_ord_A2") {
      page2OrderSignal = init?.signal ?? null;
      return page2OrdersA.promise;
    }
    if (view === "shipments" && merchantId === "mer_A" && !cursor) {
      return jsonResponse({ data: { items: [], nextCursor: "cur_shp_A2" } });
    }
    if (view === "shipments" && merchantId === "mer_A" && cursor === "cur_shp_A2") {
      page2ShipSignal = init?.signal ?? null;
      return page2ShipsA.promise;
    }
    if (view === "orders" && merchantId === "mer_B" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "ord_merB_1",
              merchantId: "mer_B",
              state: "PAID",
              paymentState: "PAID",
              delivery: { method: "SHIP", receiver: "商户B买家1", phone: "13800002222" },
              totalCents: 25000,
              createdAt: "2026-12-02T00:00:00Z",
              lines: [{ lineId: "l2", title: "商户B初始订单商品", quantity: 1, goodsCents: 25000, fulfillmentMode: "COMPANY_WAREHOUSE" }],
            },
          ],
          nextCursor: null,
        },
      });
    }
    return jsonResponse({ data: { items: [], nextCursor: null } });
  });

  const notify = t.mock.fn();
  const baseProps = {
    orders: [],
    products: [],
    access: MERCHANT_ACCESS,
    onRefreshOrders: async () => {},
    onNotify: notify,
  };
  const view = mountView(
    t,
    createElement(mods.ShippingPage, { ...baseProps, merchantId: "mer_A" }),
  );
  await flushUi();

  assert.ok(view.container.textContent.includes("商户A初始订单商品"));
  const loadMoreBtn = findButtons(view.container, "加载更多")[0];
  assert.ok(loadMoreBtn, "ShippingPage loadMore button must render");
  act(() => clickReactButton(loadMoreBtn));
  await flushUi(2);

  view.rerender(
    createElement(mods.ShippingPage, { ...baseProps, merchantId: "mer_B" }),
  );
  await flushUi();

  assert.ok(view.container.textContent.includes("商户B初始订单商品"));

  page2OrdersA.resolve(
    jsonResponse({
      data: {
        items: [
          {
            id: "ord_merA_2_LEAK",
            merchantId: "mer_A",
            state: "PAID",
            paymentState: "PAID",
            delivery: { method: "SHIP", receiver: "跨商家泄露订单A2", phone: "13899999999" },
            totalCents: 99900,
            createdAt: "2026-12-01T05:00:00Z",
            lines: [{ lineId: "l9", title: "跨商家泄露商品A2", quantity: 5, goodsCents: 99900, fulfillmentMode: "COMPANY_WAREHOUSE" }],
          },
        ],
        nextCursor: "cur_ord_A3_LEAK",
      },
    }),
  );
  page2ShipsA.resolve(jsonResponse({ data: { items: [], nextCursor: "cur_shp_A3_LEAK" } }));
  await flushUi();

  assert.ok(
    !view.container.textContent.includes("跨商家泄露商品A2"),
    "stale mer_A page-2 order must NEVER bleed into mer_B ShippingPage",
  );
  assert.equal(
    findButtons(view.container, "加载更多").length,
    0,
    "stale mer_A cursor must NEVER resurrect loadMore in mer_B ShippingPage",
  );
  assert.equal(page2OrderSignal?.aborted, true, "mer_A orders loadMore signal must abort on merchant switch");
  assert.equal(page2ShipSignal?.aborted, true, "mer_A shipments loadMore signal must abort on merchant switch");
});

test("MerchantAfterSalesPage: switching merchant during in-flight handleLoadMore blocks cross-merchant bleed", async (t) => {
  const page2A = createDeferred();
  let page2Signal = null;

  t.mock.method(globalThis, "fetch", async (url, init) => {
    const parsed = new URL(String(url), "http://localhost");
    const view = parsed.searchParams.get("view");
    const merchantId = parsed.searchParams.get("merchantId");
    const cursor = parsed.searchParams.get("cursor");

    if (view === "aftersales" && merchantId === "mer_A" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "as_merA_1",
              orderId: "ord_A1",
              merchantId: "mer_A",
              type: "REFUND_ONLY",
              reason: "商户A初始售后原因",
              state: "APPLIED",
              requestedAmountCents: 5000,
              createdAt: "2026-12-01T00:00:00Z",
            },
          ],
          nextCursor: "cur_as_A2",
        },
      });
    }
    if (view === "aftersales" && merchantId === "mer_A" && cursor === "cur_as_A2") {
      page2Signal = init?.signal ?? null;
      return page2A.promise;
    }
    if (view === "aftersales" && merchantId === "mer_B" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "as_merB_1",
              orderId: "ord_B1",
              merchantId: "mer_B",
              type: "REFUND_ONLY",
              reason: "商户B初始售后原因",
              state: "APPLIED",
              requestedAmountCents: 8000,
              createdAt: "2026-12-02T00:00:00Z",
            },
          ],
          nextCursor: null,
        },
      });
    }
    return jsonResponse({ data: { items: [], nextCursor: null } });
  });

  const baseProps = {
    fallbackItems: [],
    access: MERCHANT_ACCESS,
    onNotify: () => {},
  };
  const view = mountView(
    t,
    createElement(mods.MerchantAfterSalesPage, { ...baseProps, merchantId: "mer_A" }),
  );
  await flushUi();

  assert.ok(view.container.textContent.includes("商户A初始售后原因"));
  const btn = findButtons(view.container, "加载更多")[0];
  assert.ok(btn, "MerchantAfterSalesPage loadMore button must render");
  act(() => clickReactButton(btn));
  await flushUi(2);

  view.rerender(
    createElement(mods.MerchantAfterSalesPage, { ...baseProps, merchantId: "mer_B" }),
  );
  await flushUi();
  assert.ok(view.container.textContent.includes("商户B初始售后原因"));

  page2A.resolve(
    jsonResponse({
      data: {
        items: [
          {
            id: "as_merA_2_LEAK",
            orderId: "ord_A2_LEAK",
            merchantId: "mer_A",
            type: "REFUND_ONLY",
            reason: "跨商家泄露售后A2",
            state: "APPLIED",
            requestedAmountCents: 9900,
            createdAt: "2026-12-01T06:00:00Z",
          },
        ],
        nextCursor: "cur_as_A3_LEAK",
      },
    }),
  );
  await flushUi();

  assert.ok(
    !view.container.textContent.includes("跨商家泄露售后A2"),
    "stale mer_A page-2 aftersales must NEVER bleed into mer_B MerchantAfterSalesPage",
  );
  assert.equal(findButtons(view.container, "加载更多").length, 0);
  assert.equal(page2Signal?.aborted, true, "mer_A aftersales loadMore signal must abort");
});

test("OffersPage: switching merchant during in-flight handleLoadMore blocks cross-merchant wholesale catalog bleed", async (t) => {
  const page2A = createDeferred();
  let page2Signal = null;

  t.mock.method(globalThis, "fetch", async (url, init) => {
    const parsed = new URL(String(url), "http://localhost");
    const view = parsed.searchParams.get("view");
    const merchantId = parsed.searchParams.get("merchantId");
    const cursor = parsed.searchParams.get("cursor");

    if (view === "listings" && merchantId === "mer_A" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "lst_off_A1",
              merchantId: "mer_A",
              scene: "WHOLESALE",
              targetId: "off_A1",
              title: "商户A批发首款",
              category: "PACKAGING",
              state: "PUBLISHED",
              _detail: {
                id: "off_A1",
                merchantId: "mer_A",
                title: "商户A批发首款",
                category: "PACKAGING",
                unit: "箱",
                fulfillmentMode: "COMPANY_WAREHOUSE",
                tiers: [{ threshold: 1, unitPriceCents: 1000 }],
                specs: { 规格: "标准" },
                images: [],
              },
              _inventory: { onHand: 50, reserved: 0, sold: 0 },
            },
          ],
          nextCursor: "cur_off_A2",
        },
      });
    }
    if (view === "listings" && merchantId === "mer_A" && cursor === "cur_off_A2") {
      page2Signal = init?.signal ?? null;
      return page2A.promise;
    }
    if (view === "listings" && merchantId === "mer_B" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "lst_off_B1",
              merchantId: "mer_B",
              scene: "WHOLESALE",
              targetId: "off_B1",
              title: "商户B批发首款",
              category: "PACKAGING",
              state: "PUBLISHED",
              _detail: {
                id: "off_B1",
                merchantId: "mer_B",
                title: "商户B批发首款",
                category: "PACKAGING",
                unit: "箱",
                fulfillmentMode: "COMPANY_WAREHOUSE",
                tiers: [{ threshold: 1, unitPriceCents: 2000 }],
                specs: { 规格: "标准" },
                images: [],
              },
              _inventory: { onHand: 30, reserved: 0, sold: 0 },
            },
          ],
          nextCursor: null,
        },
      });
    }
    return jsonResponse({ data: { items: [], nextCursor: null } });
  });

  const baseProps = {
    products: [],
    access: MERCHANT_ACCESS,
    onRefreshCatalog: async () => {},
    onNotify: () => {},
  };
  const view = mountView(
    t,
    createElement(mods.OffersPage, { ...baseProps, merchantId: "mer_A", merchantName: "商家A" }),
  );
  await flushUi();

  assert.ok(view.container.textContent.includes("商户A批发首款"));
  const btn = findButtons(view.container, "加载更多")[0];
  assert.ok(btn, "OffersPage loadMore button must render");
  act(() => clickReactButton(btn));
  await flushUi(2);

  view.rerender(
    createElement(mods.OffersPage, { ...baseProps, merchantId: "mer_B", merchantName: "商家B" }),
  );
  await flushUi();
  assert.ok(view.container.textContent.includes("商户B批发首款"));

  page2A.resolve(
    jsonResponse({
      data: {
        items: [
          {
            id: "lst_off_A2_LEAK",
            merchantId: "mer_A",
            scene: "WHOLESALE",
            targetId: "off_A2_LEAK",
            title: "跨商家泄露批发款A2",
            category: "PACKAGING",
            state: "PUBLISHED",
            _detail: {
              id: "off_A2_LEAK",
              merchantId: "mer_A",
              title: "跨商家泄露批发款A2",
              category: "PACKAGING",
              unit: "箱",
              fulfillmentMode: "COMPANY_WAREHOUSE",
              tiers: [{ threshold: 1, unitPriceCents: 3000 }],
              specs: { 规格: "标准" },
              images: [],
            },
            _inventory: { onHand: 10, reserved: 0, sold: 0 },
          },
        ],
        nextCursor: "cur_off_A3_LEAK",
      },
    }),
  );
  await flushUi();

  assert.ok(
    !view.container.textContent.includes("跨商家泄露批发款A2"),
    "stale mer_A page-2 offer must NEVER bleed into mer_B OffersPage",
  );
  assert.equal(findButtons(view.container, "加载更多").length, 0);
  assert.equal(page2Signal?.aborted, true, "mer_A OffersPage loadMore signal must abort");
});

test("ClearanceLotsPage: switching merchant during in-flight handleLoadMore blocks cross-merchant clearance lot bleed", async (t) => {
  const page2A = createDeferred();
  let page2Signal = null;

  t.mock.method(globalThis, "fetch", async (url, init) => {
    const parsed = new URL(String(url), "http://localhost");
    const view = parsed.searchParams.get("view");
    const merchantId = parsed.searchParams.get("merchantId");
    const cursor = parsed.searchParams.get("cursor");

    if (view === "listings" && merchantId === "mer_A" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "lst_clr_A1",
              merchantId: "mer_A",
              scene: "CLEARANCE",
              targetId: "lot_A1",
              title: "商户A清仓首批",
              category: "EQUIPMENT",
              state: "PUBLISHED",
              _detail: {
                id: "lot_A1",
                merchantId: "mer_A",
                title: "商户A清仓首批",
                category: "EQUIPMENT",
                saleMode: "PIECE",
                unitOrLotPriceCents: 15000,
                disclosure: { condition: "NEW_OVERSTOCK", defects: "", images: [] },
              },
              _inventory: { onHand: 10, reserved: 0, sold: 0 },
            },
          ],
          nextCursor: "cur_lot_A2",
        },
      });
    }
    if (view === "listings" && merchantId === "mer_A" && cursor === "cur_lot_A2") {
      page2Signal = init?.signal ?? null;
      return page2A.promise;
    }
    if (view === "listings" && merchantId === "mer_B" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "lst_clr_B1",
              merchantId: "mer_B",
              scene: "CLEARANCE",
              targetId: "lot_B1",
              title: "商户B清仓首批",
              category: "EQUIPMENT",
              state: "PUBLISHED",
              _detail: {
                id: "lot_B1",
                merchantId: "mer_B",
                title: "商户B清仓首批",
                category: "EQUIPMENT",
                saleMode: "PIECE",
                unitOrLotPriceCents: 18000,
                disclosure: { condition: "NEW_OVERSTOCK", defects: "", images: [] },
              },
              _inventory: { onHand: 5, reserved: 0, sold: 0 },
            },
          ],
          nextCursor: null,
        },
      });
    }
    return jsonResponse({ data: { items: [], nextCursor: null } });
  });

  const baseProps = {
    products: [],
    access: MERCHANT_ACCESS,
    onRefreshCatalog: async () => {},
    onNotify: () => {},
  };
  const view = mountView(
    t,
    createElement(mods.ClearanceLotsPage, { ...baseProps, merchantId: "mer_A" }),
  );
  await flushUi();

  assert.ok(view.container.textContent.includes("商户A清仓首批"));
  const btn = findButtons(view.container, "加载更多")[0];
  assert.ok(btn, "ClearanceLotsPage loadMore button must render");
  act(() => clickReactButton(btn));
  await flushUi(2);

  view.rerender(
    createElement(mods.ClearanceLotsPage, { ...baseProps, merchantId: "mer_B" }),
  );
  await flushUi();
  assert.ok(view.container.textContent.includes("商户B清仓首批"));

  page2A.resolve(
    jsonResponse({
      data: {
        items: [
          {
            id: "lst_clr_A2_LEAK",
            merchantId: "mer_A",
            scene: "CLEARANCE",
            targetId: "lot_A2_LEAK",
            title: "跨商家泄露清仓批次A2",
            category: "EQUIPMENT",
            state: "PUBLISHED",
            _detail: {
              id: "lot_A2_LEAK",
              merchantId: "mer_A",
              title: "跨商家泄露清仓批次A2",
              category: "EQUIPMENT",
              saleMode: "PIECE",
              unitOrLotPriceCents: 9900,
              disclosure: { condition: "NEW_OVERSTOCK", defects: "", images: [] },
            },
            _inventory: { onHand: 2, reserved: 0, sold: 0 },
          },
        ],
        nextCursor: "cur_lot_A3_LEAK",
      },
    }),
  );
  await flushUi();

  assert.ok(
    !view.container.textContent.includes("跨商家泄露清仓批次A2"),
    "stale mer_A page-2 clearance lot must NEVER bleed into mer_B ClearanceLotsPage",
  );
  assert.equal(findButtons(view.container, "加载更多").length, 0);
  assert.equal(page2Signal?.aborted, true, "mer_A ClearanceLotsPage loadMore signal must abort");
});

test("PlatformFinancePage: switching tab or refreshing during in-flight handleLoadMore (including 2nd await loadMissingRefundPayments) unlocks loadingMore and discards stale rows/cursors", async (t) => {
  const payPage2 = createDeferred();
  const missingPaymentFetch = createDeferred();
  let refundReloadCount = 0;

  t.mock.method(globalThis, "fetch", async (url) => {
    const parsed = new URL(String(url), "http://localhost");
    const view = parsed.searchParams.get("view");
    const cursor = parsed.searchParams.get("cursor");

    if (parsed.pathname === "/api/health") {
      return jsonResponse({ data: { status: "UP", liveMode: true } });
    }
    if (parsed.pathname.includes("/api/dashboard")) {
      return jsonResponse({ data: { totalOrders: 1, pendingPayments: 1, pendingRefunds: 1, pendingInvoices: 0 } });
    }
    if (parsed.pathname === "/api/resources/payments/pay_missing_ref2") {
      return missingPaymentFetch.promise;
    }
    if (view === "payments" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "pay_init_1",
              version: 0,
              ownerId: "u_b1",
              merchantId: "m_1",
              _merchantName: "首单商户",
              orderId: "ord_pay_1",
              channel: "BANK",
              payeeRef: "p1",
              amountCents: 10000,
              state: "PENDING",
              refundedCents: 0,
            },
          ],
          nextCursor: "cur_pay_2",
        },
      });
    }
    if (view === "payments" && cursor === "cur_pay_2") {
      return payPage2.promise;
    }
    if (view === "refunds" && !cursor) {
      refundReloadCount += 1;
      const suffix = refundReloadCount === 1 ? "INIT" : "REFRESHED";
      return jsonResponse({
        data: {
          items: [
            {
              id: `ref_${suffix}_1`,
              version: 0,
              ownerId: "u_b1",
              merchantId: "m_1",
              _merchantName: refundReloadCount === 1 ? "初始退款商户" : "刷新后退款商户",
              orderId: `ord_ref_${suffix}_1`,
              paymentId: "pay_init_1",
              amountCents: 5000,
              state: "REQUESTED",
            },
          ],
          nextCursor: refundReloadCount === 1 ? "cur_ref_2" : null,
        },
      });
    }
    if (view === "refunds" && cursor === "cur_ref_2") {
      return jsonResponse({
        data: {
          items: [
            {
              id: "ref_STALE_2ND_AWAIT",
              version: 0,
              ownerId: "u_b2",
              merchantId: "m_2",
              _merchantName: "过期二次Await商户",
              orderId: "ord_ref_STALE_2ND_AWAIT",
              paymentId: "pay_missing_ref2",
              amountCents: 7700,
              state: "REQUESTED",
            },
          ],
          nextCursor: "cur_ref_3_STALE",
        },
      });
    }
    return jsonResponse({ data: { items: [], nextCursor: null } });
  });

  const view = mountView(
    t,
    createElement(mods.PlatformFinancePage, {
      merchants: [],
      access: PLATFORM_FINANCE_ACCESS,
      onNotify: () => {},
    }),
  );
  await flushUi();

  assert.ok(view.container.textContent.includes("首单商户"));
  const payMoreBtn = findButtons(view.container, "加载更多记录")[0];
  assert.ok(payMoreBtn);
  act(() => clickReactButton(payMoreBtn));
  await flushUi(2);

  // Switch to refunds tab while payments loadMore is still in-flight
  const refundsTabBtn = findButtons(view.container, "退款执行")[0];
  assert.ok(refundsTabBtn);
  act(() => clickReactButton(refundsTabBtn));
  await flushUi();

  // Refunds tab loadMore button MUST be enabled immediately (not locked by stale payments loadMore)
  const refMoreBtn = findButtons(view.container, "加载更多记录")[0];
  assert.ok(refMoreBtn, "refunds tab loadMore button must exist");
  assert.equal(
    Boolean(refMoreBtn.disabled || getReactProps(refMoreBtn)?.disabled),
    false,
    "switching finance tab must immediately unlock loadingMore",
  );

  // Resolve stale payments page 2 late -> must NOT append into payments list
  payPage2.resolve(
    jsonResponse({
      data: {
        items: [
          {
            id: "pay_STALE_TAB_LEAK",
            version: 0,
            ownerId: "u_b9",
            merchantId: "m_9",
            _merchantName: "跨Tab过期付款单",
            orderId: "ord_pay_STALE_TAB_LEAK",
            channel: "BANK",
            payeeRef: "p9",
            amountCents: 88800,
            state: "PENDING",
            refundedCents: 0,
          },
        ],
        nextCursor: "cur_pay_3_STALE",
      },
    }),
  );
  await flushUi();

  // Trigger refunds loadMore (1st await resolves immediately, 2nd await /api/resources/payments/pay_missing_ref2 stays pending)
  act(() => clickReactButton(findButtons(view.container, "加载更多记录")[0]));
  await flushUi(4);

  // While 2nd await is still pending, user clicks "刷新账单" (full loadFinanceData reload)
  const refreshBtn = findButtons(view.container, "刷新账单")[0];
  assert.ok(refreshBtn);
  act(() => clickReactButton(refreshBtn));
  await flushUi();
  assert.ok(view.container.textContent.includes("刷新后退款商户"));

  // Now resolve the stale 2nd await -> MUST NOT append ref_STALE_2ND_AWAIT or resurrect refunds cursor!
  missingPaymentFetch.resolve(
    jsonResponse({
      data: {
        id: "pay_missing_ref2",
        version: 0,
        ownerId: "u_b2",
        merchantId: "m_2",
        orderId: "ord_ref_STALE_2ND_AWAIT",
        channel: "BANK",
        payeeRef: "p2",
        amountCents: 7700,
        state: "SUCCEEDED",
        refundedCents: 0,
      },
    }),
  );
  await flushUi();

  assert.ok(
    !view.container.textContent.includes("过期二次Await商户"),
    "stale refunds loadMore completing after 2nd await must NEVER append into refreshed finance list",
  );
  assert.equal(findButtons(view.container, "加载更多记录").length, 0);

  // Switch back to payments tab and confirm pay_STALE_TAB_LEAK was also rejected
  const payTabBtn = findButtons(view.container, "收款核验")[0];
  assert.ok(payTabBtn);
  act(() => clickReactButton(payTabBtn));
  await flushUi();
  assert.ok(!view.container.textContent.includes("跨Tab过期付款单"));
});

test("SettingsPage: refreshing audit logs during in-flight loadMoreAudit discards stale audit page/cursor and suppresses stale error toast", async (t) => {
  const auditPage2 = createDeferred();
  let page1Calls = 0;

  t.mock.method(globalThis, "fetch", async (url) => {
    const parsed = new URL(String(url), "http://localhost");
    const view = parsed.searchParams.get("view");
    const cursor = parsed.searchParams.get("cursor");

    if (parsed.pathname === "/api/health") {
      return jsonResponse({ data: { status: "UP", liveMode: true } });
    }
    if (parsed.pathname === "/api/admin/pii-encryption-status") {
      return jsonResponse({
        data: {
          sensitiveTypeCount: 10,
          unencryptedCount: 0,
          staleKeyCount: 0,
          activeKeyId: "k1",
          allowPlaintextRead: false,
          fullyEncrypted: true,
        },
      });
    }
    if (view === "audit" && !cursor) {
      page1Calls += 1;
      return jsonResponse({
        data: {
          items: [
            {
              id: page1Calls === 1 ? "aud_init_1" : "aud_refreshed_1",
              version: 0,
              ownerId: "usr_admin",
              merchantId: "mer_1",
              command: page1Calls === 1 ? "CMD_AUDIT_INIT_1" : "CMD_AUDIT_REFRESHED_1",
              targetType: "Merchant",
              targetId: page1Calls === 1 ? "tgt_init_1" : "tgt_refreshed_1",
              requestKey: page1Calls === 1 ? "req_init_1" : "req_refreshed_1",
              occurredAt: "2026-12-01T10:00:00Z",
            },
          ],
          nextCursor: page1Calls === 1 ? "cur_aud_2" : null,
        },
      });
    }
    if (view === "audit" && cursor === "cur_aud_2") {
      return auditPage2.promise;
    }
    return jsonResponse({ data: { items: [], nextCursor: null } });
  });

  const notifications = [];
  const view = mountView(
    t,
    createElement(mods.SettingsPage, {
      isPlatform: true,
      access: PLATFORM_FINANCE_ACCESS,
      onNotify: (msg, tone) => notifications.push({ msg, tone }),
    }),
  );
  await flushUi();

  assert.ok(view.container.textContent.includes("CMD_AUDIT_INIT_1"));
  const moreBtn = findButtons(view.container, "加载更多")[0];
  assert.ok(moreBtn, "SettingsPage loadMoreAudit button must render");
  act(() => clickReactButton(moreBtn));
  await flushUi(2);

  // Click refresh while loadMoreAudit is still pending
  const refreshBtn = findButtons(view.container, "刷新运行状态")[0];
  assert.ok(refreshBtn);
  act(() => clickReactButton(refreshBtn));
  await flushUi();
  assert.ok(view.container.textContent.includes("CMD_AUDIT_REFRESHED_1"));

  // Resolve stale loadMoreAudit late -> MUST NOT append CMD_AUDIT_STALE_2 or resurrect cursor
  auditPage2.resolve(
    jsonResponse({
      data: {
        items: [
          {
            id: "aud_STALE_2",
            version: 0,
            ownerId: "usr_old",
            merchantId: "mer_old",
            command: "CMD_AUDIT_STALE_2",
            targetType: "Merchant",
            targetId: "tgt_STALE_2",
            requestKey: "req_STALE_2",
            occurredAt: "2026-12-01T09:00:00Z",
          },
        ],
        nextCursor: "cur_aud_3_STALE",
      },
    }),
  );
  await flushUi();

  assert.ok(
    !view.container.textContent.includes("CMD_AUDIT_STALE_2"),
    "stale loadMoreAudit response must NEVER append into refreshed SettingsPage audit log",
  );
  assert.equal(findButtons(view.container, "加载更多").length, 0);
  assert.equal(notifications.length, 0);
});

test("SettingsPage: revoking audit permission or unmounting during in-flight loadMoreAudit clears stale logs and suppresses error toast", async (t) => {
  const auditPage2 = createDeferred();

  t.mock.method(globalThis, "fetch", async (url) => {
    const parsed = new URL(String(url), "http://localhost");
    const view = parsed.searchParams.get("view");
    const cursor = parsed.searchParams.get("cursor");

    if (parsed.pathname === "/api/health") {
      return jsonResponse({ data: { status: "UP", liveMode: true } });
    }
    if (parsed.pathname === "/api/admin/pii-encryption-status") {
      return jsonResponse({
        data: {
          sensitiveTypeCount: 10,
          unencryptedCount: 0,
          staleKeyCount: 0,
          activeKeyId: "k1",
          allowPlaintextRead: false,
          fullyEncrypted: true,
        },
      });
    }
    if (view === "audit" && !cursor) {
      return jsonResponse({
        data: {
          items: [
            {
              id: "aud_perm_1",
              version: 0,
              ownerId: "usr_admin",
              merchantId: "mer_1",
              command: "CMD_AUDIT_SENSITIVE_1",
              targetType: "Merchant",
              targetId: "tgt_perm_1",
              requestKey: "req_perm_1",
              occurredAt: "2026-12-01T10:00:00Z",
            },
          ],
          nextCursor: "cur_perm_2",
        },
      });
    }
    if (view === "audit" && cursor === "cur_perm_2") {
      return auditPage2.promise;
    }
    return jsonResponse({ data: { items: [], nextCursor: null } });
  });

  const notifications = [];
  const view = mountView(
    t,
    createElement(mods.SettingsPage, {
      isPlatform: true,
      access: PLATFORM_FINANCE_ACCESS,
      onNotify: (msg, tone) => notifications.push({ msg, tone }),
    }),
  );
  await flushUi();
  assert.ok(view.container.textContent.includes("CMD_AUDIT_SENSITIVE_1"));

  act(() => clickReactButton(findButtons(view.container, "加载更多")[0]));
  await flushUi(2);

  // Switch to an operator without platform.audit.read while loadMoreAudit is in-flight
  const limitedAccess = {
    ...PLATFORM_FINANCE_ACCESS,
    userId: "usr_platform_limited",
    permissions: ["platform.order.read"],
  };
  view.rerender(
    createElement(mods.SettingsPage, {
      isPlatform: true,
      access: limitedAccess,
      onNotify: (msg, tone) => notifications.push({ msg, tone }),
    }),
  );
  await flushUi();

  assert.ok(
    !view.container.textContent.includes("CMD_AUDIT_SENSITIVE_1"),
    "switching access scope must immediately clear previous operator audit rows",
  );

  // Reject stale loadMoreAudit -> must NOT notify or crash
  auditPage2.reject(new Error("stale_audit_network_error"));
  await flushUi();
  assert.equal(notifications.length, 0);
});

test("useRequestEpoch: runLoadMore enforces sync mutex, preserves newer scope loadingMore when stale task settles, cancels on nextEpoch/resetLoadMore, and avoids setState on unmount", async (t) => {
  let apiHandle;
  function Probe({ scopeKey }) {
    apiHandle = mods.useRequestEpoch(scopeKey);
    return null;
  }

  const loadingStates = [];
  const errors = [];
  const setLoadingMore = (v) => loadingStates.push(v);

  const view = mountView(t, createElement(Probe, { scopeKey: "scope_A" }));

  // 1. Same-frame double invocation runs only once
  const reqA = createDeferred();
  let callsA = 0;
  let guardA = null;
  const pA1 = apiHandle.runLoadMore(
    setLoadingMore,
    async (g) => {
      callsA += 1;
      guardA = g;
      await reqA.promise;
    },
    (e) => errors.push(e),
  );
  const pA2 = apiHandle.runLoadMore(
    setLoadingMore,
    async () => {
      callsA += 1;
    },
    (e) => errors.push(e),
  );
  await pA2;
  assert.equal(callsA, 1, "sync mutex must block same-frame duplicate runLoadMore");
  assert.deepEqual(loadingStates, [true]);

  // 2. Scope switch A -> B immediately aborts A, resets loadingMore to false, and unlocks B
  view.rerender(createElement(Probe, { scopeKey: "scope_B" }));
  assert.equal(guardA.signal.aborted, true);
  assert.equal(guardA.isCurrent(), false);
  assert.deepEqual(loadingStates, [true, false]);

  // 3. Scope B immediately starts its own loadMore while stale A is still unresolved
  const reqB = createDeferred();
  let guardB = null;
  const pB = apiHandle.runLoadMore(
    setLoadingMore,
    async (g) => {
      guardB = g;
      await reqB.promise;
    },
    (e) => errors.push(e),
  );
  assert.deepEqual(loadingStates, [true, false, true]);

  // 4. Stale A rejects with non-abort error -> MUST NOT call onError and MUST NOT clear B's loadingMore
  reqA.reject(new Error("stale_A_boom"));
  await pA1;
  assert.equal(errors.length, 0, "stale scope error must be suppressed");
  assert.deepEqual(loadingStates, [true, false, true], "stale A finally must NOT clear B's active loadingMore");
  assert.equal(guardB.isCurrent(), true);

  // 5. Completing B cleanly clears loadingMore
  reqB.resolve();
  await pB;
  assert.deepEqual(loadingStates, [true, false, true, false]);

  // 6. Calling resetLoadMore (e.g. reload commit) invalidates a loadMore started while reload was in-flight
  apiHandle.nextEpoch();
  const reqC = createDeferred();
  let guardC = null;
  const pC = apiHandle.runLoadMore(setLoadingMore, async (g) => {
    guardC = g;
    await reqC.promise;
  });
  apiHandle.resetLoadMore();
  assert.equal(guardC.signal.aborted, true);
  assert.equal(guardC.isCurrent(), false);
  reqC.resolve();
  await pC;

  // 7. Unmount during in-flight runLoadMore triggers ZERO setLoadingMore calls and suppresses errors
  const reqD = createDeferred();
  const statesBeforeUnmount = loadingStates.length;
  const pD = apiHandle.runLoadMore(
    setLoadingMore,
    async () => {
      await reqD.promise;
    },
    (e) => errors.push(e),
  );
  assert.equal(loadingStates.length, statesBeforeUnmount + 1); // [true]
  const countAtUnmount = loadingStates.length;
  view.unmount();
  assert.equal(loadingStates.length, countAtUnmount, "unmount must NOT invoke setLoadingMore");
  reqD.reject(new Error("post_unmount_boom"));
  await pD;
  assert.equal(loadingStates.length, countAtUnmount, "post-unmount finally must NOT invoke setLoadingMore");
  assert.equal(errors.length, 0, "post-unmount error must be suppressed");
});
});
