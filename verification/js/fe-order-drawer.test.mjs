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

test("orderDrawerModel: resolves pickup location fallback, validates quantities and builds mock shipments", () => {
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

  const mockPickup = orderDrawerModel.buildMockPickupShipment(
    makePickupOrder(),
    { ln_pk_1: 2 },
    "  城北自提仓  ",
    "2026-12-10T10:00:00.000Z",
    1700000000000,
  );
  assert.equal(mockPickup.id, "ship_pk_1700000000000");
  assert.equal(mockPickup.method, "PICKUP");
  assert.equal(mockPickup.state, "READY");
  assert.equal(mockPickup.pickupLocation, "城北自提仓");

  const corrected = orderDrawerModel.buildMockCorrectedShipment(
    {
      ...mockPickup,
      id: "ship_exp_9",
      version: 2,
      method: "SHIP",
      carrier: "圆通速递",
      carrierCode: "YTO",
      trackingNo: "YT111",
      trackingCorrectionCount: 0,
      state: "SHIPPED",
    },
    "顺丰速运",
    "SF",
    "SF999",
  );
  assert.equal(corrected.version, 3);
  assert.equal(corrected.previousCarrier, "圆通速递");
  assert.equal(corrected.previousTrackingNo, "YT111");
  assert.equal(corrected.carrier, "顺丰速运");
  assert.equal(corrected.trackingNo, "SF999");
  assert.equal(corrected.trackingCorrectionCount, 1);
});
