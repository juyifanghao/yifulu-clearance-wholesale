import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const React = admin("react");
const { renderToStaticMarkup } = admin("react-dom/server");

const srcRoot = fileURLToPath(
  new URL("../../clients/admin-web/src/", import.meta.url),
).replaceAll("\\", "/");

async function loadOrderDrawer(liveMode = false) {
  const entry = `virtual:order-drawer-test-${liveMode ? "live" : "mock"}`;
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const prevLive = process.env.VITE_LIVE_MODE;
  process.env.VITE_LIVE_MODE = liveMode ? "true" : "false";
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key) => (liveMode && key === "yifulu_api_mode" ? "live" : null),
    },
  });
  try {
    return (
      await runnerImport(entry, {
        configFile: false,
        plugins: [
          {
            name: `order-drawer-test-entry-${liveMode ? "live" : "mock"}`,
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { OrderDrawer } from "/@fs/${srcRoot}pages/merchant/shipping/OrderDrawer.tsx";`,
                  `export * as orderDrawerModel from "/@fs/${srcRoot}pages/merchant/shipping/orderDrawerModel.ts";`,
                  `export { api } from "/@fs/${srcRoot}services/api.ts";`,
                ].join("\n");
              }
            },
          },
        ],
      })
    ).module;
  } finally {
    if (prevStorage) Object.defineProperty(globalThis, "sessionStorage", prevStorage);
    else delete globalThis.sessionStorage;
    if (prevLive === undefined) delete process.env.VITE_LIVE_MODE;
    else process.env.VITE_LIVE_MODE = prevLive;
  }
}

const { OrderDrawer, orderDrawerModel, api } = await loadOrderDrawer(false);

const BASE_PRODUCT = {
  id: "prod_1",
  title: "304不锈钢保温桶",
  mode: "wholesale",
  status: "PUBLISHED",
  merchantId: "m_ship_1",
  merchantName: "杭城直营仓",
  category: "HARDWARE",
  price: 120,
  stock: 50,
  sold: 10,
  updatedAt: "2026-12-01 10:00",
  cover: "桶",
  accent: "steel",
};

function makeExpressOrder(overrides = {}) {
  return {
    id: "ord_ship_1001",
    buyer: "周采购",
    merchant: "杭城直营仓",
    merchantId: "m_ship_1",
    item: "304不锈钢保温桶",
    mode: "wholesale",
    amount: 1200,
    delivery: "物流",
    warehouse: "萧山一号仓",
    state: "ACTIVE",
    statusCode: "PARTIALLY_SHIPPED",
    status: "部分发货",
    createdAt: "2026-12-01 09:00",
    deliveryInfo: {
      receiver: "李仓管",
      phone: "13800138000",
      address: "浙江省杭州市滨江区江南大道88号",
    },
    lines: [
      {
        id: "ln_wh_1",
        title: "304不锈钢保温桶 · 20L",
        fulfillmentMode: "COMPANY_WAREHOUSE",
        quantity: 10,
        shipped: 4,
        received: 2,
        frozenUnshippedQty: 1,
        amount: 800,
      },
      {
        id: "ln_drop_1",
        title: "供应商直发盖子（不应出现在自营发货抽屉）",
        fulfillmentMode: "SUPPLIER_DROPSHIP",
        quantity: 6,
        shipped: 0,
        received: 0,
        amount: 400,
      },
    ],
    ...overrides,
  };
}

function makePickupOrder(overrides = {}) {
  return {
    id: "ord_pk_2002",
    buyer: "钱掌柜",
    merchant: "杭城直营仓",
    merchantId: "m_ship_1",
    item: "商用展示冷柜",
    mode: "clearance",
    amount: 3600,
    delivery: "自提",
    warehouse: "二号直营店",
    state: "ACTIVE",
    statusCode: "TO_SHIP",
    status: "待发货",
    createdAt: "2026-12-02 14:30",
    deliveryInfo: {
      receiver: "钱掌柜",
      phone: "13900139000",
      pickupPointName: "城北自提仓",
      address: "杭州市拱墅区仓储路18号",
    },
    lines: [
      {
        id: "ln_pk_1",
        title: "商用展示冷柜 · 500L",
        fulfillmentMode: "COMPANY_WAREHOUSE",
        quantity: 2,
        shipped: 0,
        received: 0,
        amount: 3600,
      },
    ],
    ...overrides,
  };
}

function makeProps(overrides = {}) {
  return {
    order: makeExpressOrder(),
    product: BASE_PRODUCT,
    orderShipments: [],
    mode: "detail",
    canShip: true,
    canVerifyPickup: true,
    health: null,
    onModeChange: () => {},
    onShipmentCreated: () => {},
    onShipmentUpdated: () => {},
    onPickupLookup: async () => {},
    onNotify: () => {},
    onClose: () => {},
    ...overrides,
  };
}

test("OrderDrawer detail mode: renders warehouse-only lines, frozen/received counts, shipment cards and tracking correction gates", () => {
  const shipments = [
    {
      id: "ship_exp_1",
      version: 1,
      ownerId: "u_buyer",
      merchantId: "m_ship_1",
      orderId: "ord_ship_1001",
      method: "SHIP",
      quantities: { ln_wh_1: 2 },
      received: {},
      carrier: "顺丰速运",
      carrierCode: "SF",
      trackingNo: "SF100001",
      trackingCorrectionCount: 0,
      previousCarrier: "",
      previousTrackingNo: "",
      fulfillmentMode: "COMPANY_WAREHOUSE",
      supplierId: "",
      pickupLocation: "",
      pickupExpiresAt: "",
      state: "SHIPPED",
    },
    {
      id: "ship_exp_2",
      version: 2,
      ownerId: "u_buyer",
      merchantId: "m_ship_1",
      orderId: "ord_ship_1001",
      method: "SHIP",
      quantities: { ln_wh_1: 2 },
      received: { ln_wh_1: 2 },
      carrier: "德邦快递",
      carrierCode: "DBL",
      trackingNo: "DBL90002",
      trackingCorrectionCount: 1,
      previousCarrier: "圆通速递",
      previousTrackingNo: "YT8888",
      fulfillmentMode: "COMPANY_WAREHOUSE",
      supplierId: "",
      pickupLocation: "",
      pickupExpiresAt: "",
      state: "RECEIVED",
    },
  ];

  const html = renderToStaticMarkup(
    React.createElement(OrderDrawer, makeProps({ orderShipments: shipments })),
  );

  assert.ok(html.includes("订单详情"));
  assert.ok(html.includes("复制收件信息"));
  assert.ok(html.includes("李仓管 · 13800138000"));
  assert.ok(html.includes("快递发货"));
  assert.ok(html.includes("应发 10 · 已发 4"));
  assert.ok(html.includes("304不锈钢保温桶 · 20L"));
  assert.ok(!html.includes("供应商直发盖子"), "SUPPLIER_DROPSHIP lines must be excluded from warehouse drawer");
  assert.ok(html.includes("待核实暂缓发货 1 件"));
  assert.ok(html.includes("已签收 2"));
  assert.ok(html.includes("包裹与自提记录"));
  assert.ok(html.includes("顺丰速运 · SF100001"));
  assert.ok(html.includes("更正单号"));
  assert.ok(html.includes("运输中"));
  assert.ok(html.includes("德邦快递 · DBL90002"));
  assert.ok(html.includes("更正前原单号：圆通速递 YT8888"));
  assert.ok(html.includes("已交接"));
  assert.ok(html.includes("继续发货"));

  const deniedHtml = renderToStaticMarkup(
    React.createElement(
      OrderDrawer,
      makeProps({ orderShipments: shipments, canShip: false }),
    ),
  );
  assert.ok(!deniedHtml.includes("更正单号"), "canShip=false must hide tracking correction action");
  assert.ok(deniedHtml.includes("无发货权限"));
});

test("OrderDrawer detail mode: renders pickup ready verification box, permission disable and pickup notify CTA", () => {
  const readyPickup = {
    id: "ship_pk_1",
    version: 1,
    ownerId: "u_buyer",
    merchantId: "m_ship_1",
    orderId: "ord_pk_2002",
    method: "PICKUP",
    quantities: { ln_pk_1: 2 },
    received: {},
    carrier: "",
    carrierCode: "",
    trackingNo: "",
    trackingCorrectionCount: 0,
    previousCarrier: "",
    previousTrackingNo: "",
    fulfillmentMode: "COMPANY_WAREHOUSE",
    supplierId: "",
    pickupLocation: "城北自提仓 · 杭州市拱墅区仓储路18号",
    pickupExpiresAt: "2026-12-10T10:00:00Z",
    state: "READY",
  };

  const html = renderToStaticMarkup(
    React.createElement(
      OrderDrawer,
      makeProps({
        order: makePickupOrder(),
        orderShipments: [readyPickup],
        canShip: true,
        canVerifyPickup: true,
      }),
    ),
  );

  assert.ok(html.includes("到店自提"));
  assert.ok(html.includes("城北自提仓 · 杭州市拱墅区仓储路18号"));
  assert.ok(html.includes("门店自提单 #"));
  assert.ok(html.includes("待自提"));
  assert.ok(html.includes("8位提货码核销"));
  assert.ok(html.includes('aria-label="核销提货码输入框"'));
  assert.ok(html.includes("核对交付数量"));
  assert.ok(html.includes("备妥通知自提"));

  const deniedHtml = renderToStaticMarkup(
    React.createElement(
      OrderDrawer,
      makeProps({
        order: makePickupOrder(),
        orderShipments: [readyPickup],
        canShip: false,
        canVerifyPickup: false,
      }),
    ),
  );
  assert.ok(deniedHtml.includes('title="当前岗位无自提核销权限"'));
  assert.match(deniedHtml, /<button[^>]*disabled=""[^>]*>核对交付数量<\/button>/);
  assert.match(deniedHtml, /<button[^>]*disabled=""[^>]*>无发货权限<\/button>/);
});

test("OrderDrawer ship mode: renders logistics carrier pills, pickup defaults, split-ship summary and live waybill/tracking controls", (t) => {
  const shipExpressHtml = renderToStaticMarkup(
    React.createElement(
      OrderDrawer,
      makeProps({
        order: makeExpressOrder(),
        mode: "ship",
      }),
    ),
  );
  assert.ok(shipExpressHtml.includes("录单发货"));
  assert.ok(shipExpressHtml.includes("快递物流公司"));
  assert.ok(shipExpressHtml.includes("顺丰速运"));
  assert.ok(shipExpressHtml.includes("物流运单号"));
  assert.ok(shipExpressHtml.includes("本次可发：共 <b>5</b> 件"));
  assert.ok(shipExpressHtml.includes("拆单分批发货"));
  assert.ok(shipExpressHtml.includes("返回详情"));
  assert.ok(shipExpressHtml.includes("确认发货"));

  const shipPickupHtml = renderToStaticMarkup(
    React.createElement(
      OrderDrawer,
      makeProps({
        order: makePickupOrder(),
        mode: "ship",
      }),
    ),
  );
  assert.ok(shipPickupHtml.includes("自提门店地点"));
  assert.ok(shipPickupHtml.includes('value="城北自提仓 · 杭州市拱墅区仓储路18号"'));
  assert.ok(shipPickupHtml.includes("自提有效期（默认7天）"));
  assert.ok(shipPickupHtml.includes("本次可发：共 <b>2</b> 件"));

  const fallbackPickupHtml = renderToStaticMarkup(
    React.createElement(
      OrderDrawer,
      makeProps({
        order: makePickupOrder({
          deliveryInfo: { receiver: "钱掌柜", phone: "—", address: "—" },
        }),
        mode: "ship",
      }),
    ),
  );
  assert.ok(fallbackPickupHtml.includes('value="二号直营店 · 自提处"'));

  // Live mode renders simulator waybill issuance & inline tracking/extend pickup buttons
  const liveMock = t.mock.method(api, "isLive", () => true);
  try {
    const liveShipHtml = renderToStaticMarkup(
      React.createElement(
        OrderDrawer,
        makeProps({
          order: makeExpressOrder(),
          mode: "ship",
          health: { waybillConfigured: true, waybillProvider: "SIMULATOR" },
        }),
      ),
    );
    assert.ok(liveShipHtml.includes("模拟电子面单沙箱"));
    assert.ok(liveShipHtml.includes("一键获取模拟电子面单"));

    const liveDetailHtml = renderToStaticMarkup(
      React.createElement(
        OrderDrawer,
        makeProps({
          order: makePickupOrder(),
          mode: "detail",
          orderShipments: [
            {
              id: "ship_live_exp",
              version: 1,
              ownerId: "u_b",
              merchantId: "m_ship_1",
              orderId: "ord_pk_2002",
              method: "SHIP",
              quantities: { ln_pk_1: 1 },
              received: {},
              carrier: "顺丰速运",
              carrierCode: "SF",
              trackingNo: "SF777",
              trackingCorrectionCount: 0,
              previousCarrier: "",
              previousTrackingNo: "",
              fulfillmentMode: "COMPANY_WAREHOUSE",
              supplierId: "",
              pickupLocation: "",
              pickupExpiresAt: "",
              state: "SHIPPED",
            },
            {
              id: "ship_live_pk",
              version: 1,
              ownerId: "u_b",
              merchantId: "m_ship_1",
              orderId: "ord_pk_2002",
              method: "PICKUP",
              quantities: { ln_pk_1: 1 },
              received: {},
              carrier: "",
              carrierCode: "",
              trackingNo: "",
              trackingCorrectionCount: 0,
              previousCarrier: "",
              previousTrackingNo: "",
              fulfillmentMode: "COMPANY_WAREHOUSE",
              supplierId: "",
              pickupLocation: "城北自提仓",
              pickupExpiresAt: "2026-12-10T10:00:00Z",
              state: "READY",
            },
          ],
        }),
      ),
    );
    assert.ok(liveDetailHtml.includes("查看物流轨迹"));
    assert.ok(liveDetailHtml.includes("延长自提期限"));
  } finally {
    liveMock.mock.restore();
  }
});

test("orderDrawerModel: resolves pickup location fallback and validates quantities", () => {
  assert.equal(
    orderDrawerModel.resolveInitialPickupLocation(makePickupOrder()),
    "城北自提仓 · 杭州市拱墅区仓储路18号",
  );
  assert.equal(
    orderDrawerModel.resolveInitialPickupLocation(
      makePickupOrder({ deliveryInfo: { receiver: "钱掌柜", phone: "", address: "杭州市西湖区1号" } }),
    ),
    "杭州市西湖区1号",
  );
  assert.equal(
    orderDrawerModel.resolveInitialPickupLocation(
      makePickupOrder({ deliveryInfo: { receiver: "钱掌柜", phone: "—", address: "—" } }),
    ),
    "二号直营店 · 自提处",
  );

  const whLines = [
    { id: "ln_1", title: "保温桶", quantity: 10, shipped: 4, received: 0, frozenUnshippedQty: 1, amount: 800 },
  ];
  assert.equal(orderDrawerModel.validateShipQuantities(whLines, { ln_1: 0 }).error, "请至少填写一个商品本次发货数量");
  assert.equal(orderDrawerModel.validateShipQuantities(whLines, { ln_1: 6 }).error, "“保温桶”本次发货数量超出可发范围");
  assert.equal(orderDrawerModel.validateShipQuantities(whLines, { ln_1: 1.5 }).error, "“保温桶”本次发货数量超出可发范围");
  assert.deepEqual(orderDrawerModel.validateShipQuantities(whLines, { ln_1: 5 }), {
    active: { ln_1: 5 },
    error: "",
  });
});

function createMinimalReactDom(t) {
  const { act } = admin("react");
  const { createRoot } = admin("react-dom/client");
  const saved = ["window", "document", "navigator", "HTMLElement", "Node", "IS_REACT_ACT_ENVIRONMENT"].map((k) => [
    k,
    Object.getOwnPropertyDescriptor(globalThis, k),
  ]);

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
    querySelectorAll(tag) {
      const want = tag.toUpperCase();
      const out = [];
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 1 && c.tagName === want) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
  }

  const host = new EventTarget();
  host.HTMLIFrameElement = class {};
  host.setTimeout = setTimeout;
  host.clearTimeout = clearTimeout;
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

test("OrderDrawer reentry & lifecycle: blocks same-frame double ship submit, guards post-unmount notify, and rejects invalid/past pickup extension without RangeError", async (t) => {
  const { act, root, container, reactPropsOf, findButton } = createMinimalReactDom(t);
  let resolveCreated;
  let createdCalls = 0;
  let shipCmdCalls = 0;
  const notices = [];
  const orderFetchMock = t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).includes("/api/resources/orders/ord_pk_2002")) {
      return Response.json({
        id: "ord_pk_2002",
        merchantId: "m_ship_1",
        state: "SHIPPED",
        paymentState: "PAID",
        totalCents: 80000,
        delivery: { method: "PICKUP", receiver: "钱掌柜", phone: "13900002222", address: "城北自提仓" },
        lines: [{ lineId: "ln_pk_1", title: "商用保温桶", quantity: 4, shippedQty: 4, receivedQty: 0, goodsCents: 80000, fulfillmentMode: "COMPANY_WAREHOUSE" }],
      });
    }
    return Response.json({ items: [], nextCursor: null });
  });
  const shipCmdMock = t.mock.method(api, "runCommand", async (name) => {
    if (name === "shipment.create") {
      shipCmdCalls += 1;
      return {
        id: "ship_pk_live_1",
        version: 1,
        ownerId: "u_b",
        merchantId: "m_ship_1",
        orderId: "ord_pk_2002",
        method: "PICKUP",
        quantities: { ln_pk_1: 4 },
        received: {},
        state: "READY",
        pickupLocation: "城北自提仓",
      };
    }
    return {};
  });

  await act(async () => {
    root.render(
      React.createElement(
        OrderDrawer,
        makeProps({
          order: makePickupOrder(),
          mode: "detail",
          onShipmentCreated: () => {
            createdCalls += 1;
            return new Promise((r) => {
              resolveCreated = r;
            });
          },
          onNotify: (msg, tone) => notices.push({ msg, tone }),
        }),
      ),
    );
  });

  // 1. Same-frame double click on "备妥通知自提" must NOT fire duplicate ship commands
  const notifyBtn = findButton("备妥通知自提");
  assert.ok(notifyBtn, "pickup notify button must exist");
  const onClick = reactPropsOf(notifyBtn).onClick;
  let p1;
  let p2;
  await act(async () => {
    p1 = onClick();
    p2 = onClick();
    await new Promise((r) => setTimeout(r, 10));
  });
  assert.equal(shipCmdCalls, 1, "same-frame double-click must send strictly 1 shipment.create command");
  assert.equal(createdCalls, 1, "same-frame double-click must be blocked by synchronous ref mutex");

  // 2. Unmounting while in-flight must NOT fire stale onNotify after resolve
  act(() => root.unmount());
  await act(async () => {
    resolveCreated();
    await Promise.all([p1, p2]);
  });
  assert.equal(notices.length, 0, "unmounted drawer must not fire stale onNotify after async resolve");
  shipCmdMock.mock.restore();
  orderFetchMock.mock.restore();

  // 3. Invalid or past pickup extension date must be rejected cleanly without RangeError or API call
  const liveMock = t.mock.method(api, "isLive", () => true);
  let runCommandCalls = 0;
  const cmdMock = t.mock.method(api, "runCommand", async () => {
    runCommandCalls += 1;
    return {};
  });
  const extNotices = [];
  const container2 = globalThis.document.createElement("div");
  globalThis.document.body.appendChild(container2);
  const { createRoot } = admin("react-dom/client");
  const root2 = createRoot(container2);

  try {
    await act(async () => {
      root2.render(
        React.createElement(
          OrderDrawer,
          makeProps({
            order: makePickupOrder(),
            mode: "detail",
            orderShipments: [
              {
                id: "ship_ext_1",
                version: 1,
                ownerId: "u_b",
                merchantId: "m_ship_1",
                orderId: "ord_pk_2002",
                method: "PICKUP",
                quantities: { ln_pk_1: 2 },
                received: {},
                carrier: "",
                carrierCode: "",
                trackingNo: "",
                trackingCorrectionCount: 0,
                previousCarrier: "",
                previousTrackingNo: "",
                fulfillmentMode: "COMPANY_WAREHOUSE",
                supplierId: "",
                pickupLocation: "城北自提仓",
                pickupExpiresAt: "2026-12-10T10:00:00Z",
                state: "READY",
              },
            ],
            onNotify: (msg, tone) => extNotices.push({ msg, tone }),
          }),
        ),
      );
    });

    const openExtBtn = container2.querySelectorAll("button").find((b) => b.textContent.trim() === "延长自提期限");
    assert.ok(openExtBtn);
    await act(async () => {
      reactPropsOf(openExtBtn).onClick();
    });
    const inputs = container2.querySelectorAll("input");
    const dtInput = inputs.find((i) => reactPropsOf(i)?.type === "datetime-local" || i.type === "datetime-local");
    const reasonInput = inputs.find((i) => i !== dtInput && reactPropsOf(i)?.["aria-label"] !== "核销提货码输入框");
    assert.ok(dtInput && reasonInput);

    // Past deadline must NOT call api.runCommand("shipment.extendPickup")
    await act(async () => {
      reactPropsOf(dtInput).onChange({ target: { value: "2020-01-01T10:00" } });
    });
    await act(async () => {
      reactPropsOf(reasonInput).onChange({ target: { value: "客户临时出差" } });
    });
    const confirmExtBtn = container2.querySelectorAll("button").find((b) => b.textContent.trim() === "确认延期");
    assert.ok(confirmExtBtn);
    await act(async () => {
      await reactPropsOf(confirmExtBtn).onClick();
    });
    assert.equal(runCommandCalls, 0, "past pickup extension deadline must be rejected before API call");
    assert.ok(
      extNotices.some((n) => n.msg.includes("晚于当前时间")),
      `expected future-time warning, got: ${JSON.stringify(extNotices)}`,
    );

    // Invalid date string must NOT throw RangeError
    await act(async () => {
      reactPropsOf(dtInput).onChange({ target: { value: "not-a-valid-date" } });
    });
    await act(async () => {
      await reactPropsOf(confirmExtBtn).onClick();
    });
    assert.equal(runCommandCalls, 0, "invalid pickup extension date must not call API");

    // 4. Unmounting while shipment.extendPickup is in-flight must NOT call onShipmentUpdated or onNotify
    cmdMock.mock.restore();
    let resolveExtCmd;
    let updatedCallsAfterUnmount = 0;
    const extUnmountNotices = [];
    const extCmdMock = t.mock.method(api, "runCommand", () => new Promise((r) => { resolveExtCmd = r; }));
    const container3 = globalThis.document.createElement("div");
    globalThis.document.body.appendChild(container3);
    const root3 = createRoot(container3);
    try {
      await act(async () => {
        root3.render(
          React.createElement(
            OrderDrawer,
            makeProps({
              order: makePickupOrder(),
              mode: "detail",
              orderShipments: [
                {
                  id: "ship_ext_unmount",
                  version: 1,
                  ownerId: "u_b",
                  merchantId: "m_ship_1",
                  orderId: "ord_pk_2002",
                  method: "PICKUP",
                  quantities: { ln_pk_1: 2 },
                  received: {},
                  carrier: "",
                  carrierCode: "",
                  trackingNo: "",
                  trackingCorrectionCount: 0,
                  previousCarrier: "",
                  previousTrackingNo: "",
                  fulfillmentMode: "COMPANY_WAREHOUSE",
                  supplierId: "",
                  pickupLocation: "城北自提仓",
                  pickupExpiresAt: "2026-12-10T10:00:00Z",
                  state: "READY",
                },
              ],
              onShipmentUpdated: () => { updatedCallsAfterUnmount += 1; },
              onNotify: (msg, tone) => extUnmountNotices.push({ msg, tone }),
            }),
          ),
        );
      });
      await act(async () => {
        reactPropsOf(container3.querySelectorAll("button").find((b) => b.textContent.trim() === "延长自提期限")).onClick();
      });
      const extInputs = container3.querySelectorAll("input");
      const extDt = extInputs.find((i) => reactPropsOf(i)?.type === "datetime-local" || i.type === "datetime-local");
      const extReason = extInputs.find((i) => i !== extDt && reactPropsOf(i)?.["aria-label"] !== "核销提货码输入框");
      await act(async () => {
        reactPropsOf(extDt).onChange({ target: { value: "2035-06-01T10:00" } });
      });
      await act(async () => {
        reactPropsOf(extReason).onChange({ target: { value: "协商延期" } });
      });
      const extConfirm = container3.querySelectorAll("button").find((b) => b.textContent.trim() === "确认延期");
      let extPromise;
      await act(async () => {
        extPromise = reactPropsOf(extConfirm).onClick();
        await Promise.resolve();
      });
      act(() => root3.unmount());
      await act(async () => {
        resolveExtCmd({});
        await extPromise;
      });
      assert.equal(updatedCallsAfterUnmount, 0, "unmounted drawer must not invoke onShipmentUpdated");
      assert.equal(extUnmountNotices.length, 0, "unmounted drawer must not invoke onNotify after extension");
    } finally {
      extCmdMock.mock.restore();
    }

    // 5. Cross-op mutex: while issueWaybill is in-flight, confirmShipment must be blocked
    let resolveWaybill;
    let shipCmdCalls = 0;
    const waybillMock = t.mock.method(api, "issueWaybill", () => new Promise((r) => { resolveWaybill = r; }));
    const shipCmdMock = t.mock.method(api, "runCommand", async () => { shipCmdCalls += 1; return {}; });
    const container4 = globalThis.document.createElement("div");
    globalThis.document.body.appendChild(container4);
    const root4 = createRoot(container4);
    try {
      await act(async () => {
        root4.render(
          React.createElement(
            OrderDrawer,
            makeProps({
              order: makeExpressOrder(),
              mode: "ship",
              health: { waybillConfigured: true, waybillProvider: "SIMULATOR" },
            }),
          ),
        );
      });
      const trackingInput = container4.querySelectorAll("input").find(
        (i) => (reactPropsOf(i)?.placeholder ?? "").includes("物流单号"),
      );
      assert.ok(trackingInput, "tracking input must exist in ship mode");
      await act(async () => {
        reactPropsOf(trackingInput).onChange({ target: { value: "SF-STALE-123" } });
      });
      const wbBtn = container4.querySelectorAll("button").find((b) => b.textContent.includes("电子面单"));
      const shipBtn = container4.querySelectorAll("button").find((b) => b.textContent.trim() === "确认发货");
      assert.ok(wbBtn && shipBtn, "waybill and ship buttons must exist");
      let wbPromise;
      await act(async () => {
        wbPromise = reactPropsOf(wbBtn).onClick();
        await reactPropsOf(shipBtn).onClick();
      });
      assert.equal(shipCmdCalls, 0, "confirmShipment must be blocked while issueWaybill is in-flight");
      act(() => root4.unmount());
      await act(async () => {
        resolveWaybill({ trackingNo: "SF-NEW-999", provider: "SIMULATOR" });
        await wbPromise;
      });
    } finally {
      waybillMock.mock.restore();
      shipCmdMock.mock.restore();
    }
  } finally {
    act(() => root2.unmount());
    liveMock.mock.restore();
    cmdMock.mock.restore();
  }
});
