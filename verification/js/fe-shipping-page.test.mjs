import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const React = admin("react");
const { createServer, createServerModuleRunner } = await import(
  pathToFileURL(admin.resolve("vite"))
);

const srcRoot = new URL("../../clients/admin-web/src/", import.meta.url);
const srcPath = (rel) => fileURLToPath(new URL(rel, srcRoot));

async function loadShippingPageModules() {
  const server = await createServer({
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, ws: false },
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
  });
  const runner = createServerModuleRunner(server.environments.ssr);
  try {
    const { api } = await runner.import(srcPath("services/api.ts"));
    const { ShippingPage } = await runner.import(srcPath("pages/merchant/ShippingPage.tsx"));
    return { ShippingPage, api, server, runner };
  } catch (err) {
    await runner.close();
    await server.close();
    throw err;
  }
}

const loaded = await loadShippingPageModules();
const { ShippingPage, api } = loaded;

test.after(async () => {
  await loaded.runner.close();
  await loaded.server.close();
});

function createMinimalReactDom(t) {
  const { act } = admin("react");
  const { createRoot } = admin("react-dom/client");
  const saved = [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Node",
    "sessionStorage",
    "IS_REACT_ACT_ENVIRONMENT",
  ].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);

  class FakeNode extends EventTarget {
    constructor(nodeType, tagName = "") {
      super();
      this.nodeType = nodeType;
      this.tagName = tagName.toUpperCase();
      this.nodeName = this.tagName;
      this.childNodes = [];
      this.parentNode = null;
      this.ownerDocument = null;
      this.attributes = new Map();
      this.style = {};
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.className = "";
    }
    get firstChild() { return this.childNodes[0] ?? null; }
    get lastChild() { return this.childNodes.at(-1) ?? null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
    }
    get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
    get options() { return this.querySelectorAll("option"); }
    get textContent() {
      if (this.nodeType === 3) return this.nodeValue ?? "";
      return this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this.childNodes = [];
      if (v !== "" && v !== null && v !== undefined) {
        this.appendChild(this.ownerDocument.createTextNode(String(v)));
      }
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(ref);
      child.parentNode = this;
      if (idx < 0) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    removeAttribute(k) { this.attributes.delete(k); }
    contains(other) {
      let cur = other;
      while (cur) { if (cur === this) return true; cur = cur.parentNode; }
      return false;
    }
    focus() {}
    scrollIntoView() {}
    querySelectorAll(tag) {
      const want = tag.toUpperCase();
      const out = [];
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 1) {
            if (c.tagName === want) out.push(c);
            walk(c);
          }
        }
      };
      walk(this);
      return out;
    }
  }

  const storage = new Map([["yifulu.market.console.token", "tok_merchant_ship"]]);
  const sessionStorageMock = {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
  };

  const host = new EventTarget();
  host.HTMLIFrameElement = class {};
  host.setTimeout = setTimeout;
  host.clearTimeout = clearTimeout;
  host.sessionStorage = sessionStorageMock;
  const doc = new FakeNode(9, "#document");
  doc.defaultView = host;
  doc.body = new FakeNode(1, "body");
  doc.body.ownerDocument = doc;
  doc.documentElement = new FakeNode(1, "html");
  doc.documentElement.ownerDocument = doc;
  doc.createElement = (tag) => { const el = new FakeNode(1, tag); el.ownerDocument = doc; return el; };
  doc.createElementNS = (_ns, tag) => { const el = new FakeNode(1, tag); el.ownerDocument = doc; return el; };
  doc.createTextNode = (text) => { const el = new FakeNode(3, "#text"); el.nodeValue = String(text); el.ownerDocument = doc; return el; };
  doc.createComment = (text) => { const el = new FakeNode(8, "#comment"); el.nodeValue = String(text); el.ownerDocument = doc; return el; };
  doc.activeElement = doc.body;
  host.document = doc;

  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FakeNode });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: FakeNode });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: sessionStorageMock });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container);

  t.after(() => {
    act(() => root.unmount());
    for (const [k, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  const reactPropsOf = (el) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    return key ? el[key] : null;
  };
  const findButton = (label) =>
    container.querySelectorAll("button").find((b) => b.textContent.trim() === label);

  return { act, root, container, reactPropsOf, findButton };
}

const fullAccess = {
  kind: "authenticated",
  scope: "merchant",
  userId: "u_m1",
  merchantId: "mer_1",
  merchantState: "APPROVED",
  isMerchantOwner: true,
  merchantRoles: ["OWNER"],
  permissions: ["merchant.order.read", "merchant.order.ship", "merchant.pickup.verify"],
};

function makeExpressOrder(overrides = {}) {
  return {
    id: "ord_ship_101",
    merchantId: "mer_1",
    merchant: "义乌直营总仓",
    buyerId: "u_b1",
    buyer: "张老板",
    item: "加厚不锈钢汤锅",
    amount: 1200,
    status: "待发货",
    state: "PAID",
    paid: true,
    delivery: "物流",
    warehouse: "义乌一号仓",
    createdAt: "2026-12-01 10:00",
    deliveryInfo: { receiver: "张老板", phone: "13800001111", address: "上海市浦东新区1号" },
    lines: [
      {
        id: "ln_e1",
        title: "加厚不锈钢汤锅",
        quantity: 10,
        shipped: 0,
        received: 0,
        amount: 1200,
        fulfillmentMode: "COMPANY_WAREHOUSE",
      },
    ],
    ...overrides,
  };
}

function makePickupOrder(overrides = {}) {
  return {
    id: "ord_pk_202",
    merchantId: "mer_1",
    merchant: "义乌直营总仓",
    buyerId: "u_b2",
    buyer: "钱掌柜",
    item: "商用保温桶",
    amount: 800,
    status: "待发货",
    state: "PAID",
    paid: true,
    delivery: "自提",
    warehouse: "城北自提仓",
    createdAt: "2026-12-01 11:00",
    deliveryInfo: {
      receiver: "钱掌柜",
      phone: "13900002222",
      address: "杭州市城北自提处",
      pickupPointName: "城北自提点",
    },
    lines: [
      {
        id: "ln_p1",
        title: "商用保温桶",
        quantity: 4,
        shipped: 0,
        received: 0,
        amount: 800,
        fulfillmentMode: "COMPANY_WAREHOUSE",
      },
    ],
    ...overrides,
  };
}

const sampleProducts = [
  { id: "p_1", merchantId: "mer_1", title: "加厚不锈钢汤锅", sku: "SKU-1", price: 120, stock: 50, images: [] },
];

test("ShippingPage characterization: filters, quick ready pickup, 2-step pickup station handover, drawer opening & merchant-switch reset", async (t) => {
  const { act, root, container, reactPropsOf, findButton } = createMinimalReactDom(t);
  const healthMock = t.mock.method(api, "health", async () => ({ waybillConfigured: false }));
  const updatedOrders = [];
  const notices = [];

  let readyShipment = null;
  let orderCompleted = false;
  const fetchMock = t.mock.method(globalThis, "fetch", (url) => {
    const u = String(url);
    if (u.includes("/api/resources/orders/ord_pk_202")) {
      return Promise.resolve(
        jsonResponse({
          id: "ord_pk_202",
          merchantId: "mer_1",
          state: orderCompleted ? "COMPLETED" : "SHIPPED",
          paymentState: "PAID",
          totalCents: 80000,
          delivery: { method: "PICKUP", receiver: "钱掌柜", phone: "13900002222", address: "城北自提处" },
          lines: [
            {
              lineId: "ln_p1",
              title: "商用保温桶",
              quantity: 4,
              shippedQty: 4,
              receivedQty: orderCompleted ? 4 : 0,
              goodsCents: 80000,
              fulfillmentMode: "COMPANY_WAREHOUSE",
            },
          ],
        }),
      );
    }
    if (u.includes("/api/pickup-code/lookup")) {
      return Promise.resolve(
        jsonResponse({
          shipmentId: readyShipment?.id ?? "ship_pk_live_202",
          orderId: "ord_pk_202",
          merchantId: "mer_1",
          receiver: "钱掌柜",
          phone: "13900002222",
          pickupLocation: "城北自提处",
          pickupExpiresAt: "2026-12-20T10:00:00Z",
          lines: [{ lineId: "ln_p1", title: "商用保温桶", shipmentQty: 4, orderedQty: 4, receivedQty: 0 }],
          willCompleteOrder: true,
        }),
      );
    }
    if (u.includes("view=shipments") && u.includes("merchantId=mer_1")) {
      return Promise.resolve(jsonResponse({ items: readyShipment ? [readyShipment] : [], nextCursor: null }));
    }
    return Promise.resolve(jsonResponse({ items: [], nextCursor: null }));
  });
  const cmdMock = t.mock.method(api, "runCommand", async (name) => {
    if (name === "shipment.create") {
      readyShipment = {
        id: "ship_pk_live_202",
        version: 1,
        ownerId: "u_b",
        merchantId: "mer_1",
        orderId: "ord_pk_202",
        method: "PICKUP",
        quantities: { ln_p1: 4 },
        received: {},
        state: "READY",
        pickupLocation: "城北自提处",
      };
      return readyShipment;
    }
    if (name === "shipment.pickup") {
      orderCompleted = true;
      readyShipment = { ...readyShipment, version: 2, state: "PICKED_UP", received: { ln_p1: 4 } };
      return readyShipment;
    }
    return {};
  });

  t.after(() => {
    healthMock.mock.restore();
    fetchMock.mock.restore();
    cmdMock.mock.restore();
  });

  const orders = [makeExpressOrder(), makePickupOrder()];

  await act(async () => {
    root.render(
      React.createElement(ShippingPage, {
        orders,
        products: sampleProducts,
        merchantId: "mer_1",
        access: fullAccess,
        onOrderChange: (o) => updatedOrders.push(o),
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );
    await new Promise((r) => setTimeout(r, 20));
  });

  // 1. Both PAID orders render in WAIT tab; filter by delivery narrows to 自提 only
  assert.ok(container.textContent.includes("张老板"));
  assert.ok(container.textContent.includes("钱掌柜"));
  assert.ok(container.textContent.includes("去发货"));
  assert.ok(container.textContent.includes("备妥通知自提"));

  const deliverySelect = container
    .querySelectorAll("select")
    .find((s) => reactPropsOf(s)?.["aria-label"] === "发货方式");
  assert.ok(deliverySelect);
  await act(async () => {
    reactPropsOf(deliverySelect).onChange({ target: { value: "自提" } });
  });
  assert.equal(container.textContent.includes("张老板"), false);
  assert.ok(container.textContent.includes("钱掌柜"));

  await act(async () => {
    reactPropsOf(deliverySelect).onChange({ target: { value: "全部方式" } });
  });
  assert.ok(container.textContent.includes("张老板"));

  // 2. Quick ready pickup transitions to PICKUP_WAIT with inline pickup verify input
  await act(async () => {
    reactPropsOf(findButton("备妥通知自提")).onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(updatedOrders.length, 1);
  assert.equal(updatedOrders[0].id, "ord_pk_202");
  assert.ok(
    notices.some((n) => n.text.includes("已备妥并通知买家到店自提")),
    `expected ready pickup notice, got: ${JSON.stringify(notices)}`,
  );
  const inlineCodeInput = container
    .querySelectorAll("input")
    .find((i) => reactPropsOf(i)?.["aria-label"] === "列表快捷提货码输入");
  assert.ok(inlineCodeInput, "ready pickup row must expose inline pickup code input");
  assert.ok(findButton("核对交付数量"), "ready pickup row must expose verify qty button");

  // 3. Pickup verification station 2-step lookup + confirm handover completes order -> DONE tab
  const stationInput = container
    .querySelectorAll("input")
    .find((i) => reactPropsOf(i)?.["aria-label"] === "自提核销台提货码");
  assert.ok(stationInput);
  await act(async () => {
    reactPropsOf(stationInput).onChange({ target: { value: "12345678" } });
  });
  await act(async () => {
    reactPropsOf(findButton("核查提货单")).onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.ok(container.textContent.includes("提货人：钱掌柜"), "lookup preview must show receiver");
  assert.ok(container.textContent.includes("核销后整单完结"));

  await act(async () => {
    reactPropsOf(findButton("确认当面交付并核销")).onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(updatedOrders.length, 2);
  assert.equal(updatedOrders[1].state, "COMPLETED");
  assert.ok(notices.some((n) => n.text.includes("核销成功 · 整单已完成")));

  // 4. Open OrderDrawer in ship mode, then switch merchantId -> drawer and station reset
  const waitTabBtn = container.querySelectorAll("button").find((b) => b.textContent.includes("待发货订单"));
  await act(async () => {
    reactPropsOf(waitTabBtn).onClick();
  });
  await act(async () => {
    reactPropsOf(findButton("去发货")).onClick();
  });
  assert.ok(container.textContent.includes("录单发货"), "clicking 去发货 must open OrderDrawer in ship mode");

  await act(async () => {
    root.render(
      React.createElement(ShippingPage, {
        orders: [],
        products: [],
        merchantId: "mer_2",
        access: fullAccess,
        onOrderChange: (o) => updatedOrders.push(o),
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );
  });
  assert.equal(container.textContent.includes("录单发货"), false, "merchant switch must close open OrderDrawer");
  assert.equal(container.textContent.includes("张老板"), false, "merchant switch must clear previous merchant orders");
});

function jsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => "application/json" },
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  };
}

function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("ShippingPage P0 cross-merchant write & station guards: blocks quickReadyPickup double-submit, cross-merchant contamination, and stale pickup station lookup/handover", async (t) => {
  const { act, root, container, reactPropsOf, findButton } = createMinimalReactDom(t);
  const liveMock = t.mock.method(api, "isLive", () => true);
  const healthMock = t.mock.method(api, "health", async () => ({ waybillConfigured: false }));

  const mer1Order = makePickupOrder({ id: "ord_m1_pk", merchantId: "mer_1", buyer: "一号店客户甲" });
  const mer1SiblingOrder = makePickupOrder({ id: "ord_m1_pk_b", merchantId: "mer_1", buyer: "一号店客户丙" });
  const mer2Order = makePickupOrder({ id: "ord_m2_pk", merchantId: "mer_2", buyer: "二号店客户乙" });
  const mer1RawOrder = {
    id: "ord_m1_pk",
    merchantId: "mer_1",
    state: "SHIPPED",
    paymentState: "PAID",
    totalCents: 80000,
    delivery: { method: "PICKUP", receiver: "一号店客户甲", phone: "13900002222", address: "城北自提处" },
    lines: [{ lineId: "ln_p1", title: "商用保温桶", quantity: 4, shippedQty: 4, receivedQty: 0, goodsCents: 80000, fulfillmentMode: "COMPANY_WAREHOUSE" }],
  };

  let switchedToMer2 = false;
  let mer1ReloadsAfterSwitch = 0;
  let pendingLookupDeferred = null;
  const fetchMock = t.mock.method(globalThis, "fetch", (url) => {
    const u = String(url);
    if (u.includes("/api/resources/orders/ord_m1_pk")) {
      return Promise.resolve(jsonResponse(mer1RawOrder));
    }
    if (u.includes("/api/pickup-code/lookup")) {
      pendingLookupDeferred = makeDeferred();
      return pendingLookupDeferred.promise;
    }
    if (u.includes("merchantId=mer_1")) {
      if (switchedToMer2) mer1ReloadsAfterSwitch += 1;
      return Promise.resolve(jsonResponse({ items: [], nextCursor: null }));
    }
    if (u.includes("merchantId=mer_2")) {
      return Promise.resolve(jsonResponse({ items: [], nextCursor: null }));
    }
    return Promise.resolve(jsonResponse({ items: [], nextCursor: null }));
  });

  const cmdCalls = [];
  let pendingShipDeferred = null;
  let pendingVerifyDeferred = null;
  const cmdMock = t.mock.method(api, "runCommand", (name, payload) => {
    cmdCalls.push({ name, payload });
    if (name === "shipment.create") {
      pendingShipDeferred = makeDeferred();
      return pendingShipDeferred.promise;
    }
    if (name === "shipment.pickup") {
      pendingVerifyDeferred = makeDeferred();
      return pendingVerifyDeferred.promise;
    }
    return Promise.resolve({});
  });

  const updatedOrders = [];
  const notices = [];
  t.after(() => {
    liveMock.mock.restore();
    healthMock.mock.restore();
    fetchMock.mock.restore();
    cmdMock.mock.restore();
  });

  await act(async () => {
    root.render(
      React.createElement(ShippingPage, {
        orders: [mer1Order, mer1SiblingOrder],
        products: sampleProducts,
        merchantId: "mer_1",
        access: fullAccess,
        onOrderChange: (o) => updatedOrders.push(o),
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
  });

  // 1. Same-frame double click on "备妥通知自提" must fire ONLY 1 shipment.create
  const readyBtn = findButton("备妥通知自提");
  assert.ok(readyBtn);
  const onReadyClick = reactPropsOf(readyBtn).onClick;
  await act(async () => {
    onReadyClick();
    onReadyClick();
    await Promise.resolve();
  });
  assert.equal(
    cmdCalls.filter((c) => c.name === "shipment.create").length,
    1,
    "same-frame double click on 备妥通知自提 must be blocked by synchronous ref mutex",
  );
  // While mer1Order's quickReadyPickup is in-flight, BOTH its own button ("通知中…") AND sibling order B's
  // "备妥通知自提" button must be visibly disabled so clicks on B are never silently dropped by the page-wide lock.
  const inFlightBtn = findButton("通知中…");
  const siblingReadyBtn = findButton("备妥通知自提");
  assert.ok(inFlightBtn && reactPropsOf(inFlightBtn)?.disabled === true, "active row button must be disabled while in-flight");
  assert.ok(
    siblingReadyBtn && reactPropsOf(siblingReadyBtn)?.disabled === true,
    "sibling row 备妥通知自提 button must also be visibly disabled while page-wide quick lock is held",
  );

  // 2. Also start a pickup station lookup on mer_1, then switch merchantId mer_1 -> mer_2 BEFORE either settles
  const stationInput = container
    .querySelectorAll("input")
    .find((i) => reactPropsOf(i)?.["aria-label"] === "自提核销台提货码");
  await act(async () => {
    reactPropsOf(stationInput).onChange({ target: { value: "88881234" } });
  });
  await act(async () => {
    reactPropsOf(findButton("核查提货单")).onClick();
    await Promise.resolve();
  });
  assert.ok(pendingLookupDeferred, "mer_1 pickup lookup must be in-flight");

  switchedToMer2 = true;
  await act(async () => {
    root.render(
      React.createElement(ShippingPage, {
        orders: [mer2Order],
        products: sampleProducts,
        merchantId: "mer_2",
        access: { ...fullAccess, merchantId: "mer_2" },
        onOrderChange: (o) => updatedOrders.push(o),
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.ok(container.textContent.includes("二号店客户乙"), "mer_2 order must render after switch");

  // Resolve mer_1's in-flight shipment.create AND mer_1's pickup lookup AFTER switching to mer_2
  await act(async () => {
    pendingShipDeferred.resolve({ id: "sh_m1_1", state: "READY" });
    pendingLookupDeferred.resolve(
      jsonResponse({
        shipmentId: "sh_m1_1",
        orderId: "ord_m1_pk",
        merchantId: "mer_1",
        receiver: "一号店客户甲",
        phone: "13900002222",
        pickupLocation: "城北自提处",
        pickupExpiresAt: "2030-01-01T00:00:00Z",
        lines: [{ lineId: "ln_p1", title: "商用保温桶", shipmentQty: 4, orderedQty: 4, receivedQty: 0 }],
        willCompleteOrder: true,
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

  assert.equal(
    mer1ReloadsAfterSwitch,
    0,
    "stale mer_1 quickReadyPickup must NOT call stale reloadFulfillment for mer_1 after switch",
  );
  assert.equal(
    updatedOrders.filter((o) => o.id === "ord_m1_pk").length,
    0,
    "stale mer_1 quickReadyPickup must NOT call onOrderChange for mer_1 after switch",
  );
  assert.equal(
    container.textContent.includes("提货人：一号店客户甲"),
    false,
    "stale mer_1 pickup lookup settling after switch must NOT paint mer_1 preview on mer_2 station",
  );

  // 3. Same-frame double click on "确认当面交付并核销" must fire ONLY 1 shipment.verifyPickup
  const stationInput2 = container
    .querySelectorAll("input")
    .find((i) => reactPropsOf(i)?.["aria-label"] === "自提核销台提货码");
  await act(async () => {
    reactPropsOf(stationInput2).onChange({ target: { value: "66669999" } });
  });
  await act(async () => {
    reactPropsOf(findButton("核查提货单")).onClick();
    await Promise.resolve();
  });
  await act(async () => {
    pendingLookupDeferred.resolve(
      jsonResponse({
        shipmentId: "sh_m2_1",
        orderId: "ord_m2_pk",
        merchantId: "mer_2",
        receiver: "二号店客户乙",
        phone: "13900003333",
        pickupLocation: "二号门店",
        pickupExpiresAt: "2030-01-01T00:00:00Z",
        lines: [{ lineId: "ln_p1", title: "商用保温桶", shipmentQty: 4, orderedQty: 4, receivedQty: 0 }],
        willCompleteOrder: true,
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
  });
  const confirmBtn = findButton("确认当面交付并核销");
  assert.ok(confirmBtn, "mer_2 confirm handover button must render");
  const onConfirm = reactPropsOf(confirmBtn).onClick;
  await act(async () => {
    onConfirm();
    onConfirm();
    await Promise.resolve();
  });
  assert.equal(
    cmdCalls.filter((c) => c.name === "shipment.pickup").length,
    1,
    "same-frame double click on 确认当面交付并核销 must fire ONLY 1 shipment.pickup command",
  );
  act(() => root.unmount());
  await act(async () => {
    pendingVerifyDeferred.resolve({ id: "sh_m2_1", state: "RECEIVED" });
    await Promise.resolve();
    await Promise.resolve();
  });
});
