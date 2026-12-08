import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const React = admin("react");
const { renderToStaticMarkup } = admin("react-dom/server");

const REPO_ROOT = path.resolve(
  fileURLToPath(new URL("../..", import.meta.url)),
);
const WEB_SRC = path.join(REPO_ROOT, "clients/admin-web/src");

async function loadDashboardModules() {
  const src = WEB_SRC.replaceAll("\\", "/") + "/";
  const entry = "virtual:fe-dashboards-page-test";
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  try {
    return (
      await runnerImport(entry, {
        configFile: false,
        plugins: [
          {
            name: "fe-dashboards-page-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { api } from "/@fs/${src}services/api.ts";`,
                  `export * as merchantModel from "/@fs/${src}pages/merchant/dashboard/merchantDashboardModel.ts";`,
                  `export { MerchantDashboardPage } from "/@fs/${src}pages/merchant/MerchantDashboardPage.tsx";`,
                  `export { PlatformDashboard, OrderMiniTable } from "/@fs/${src}pages/Dashboards.tsx";`,
                  `export { resolveOrderThumbProduct } from "/@fs/${src}pages/dashboards/OrderMiniTable.tsx";`,
                  `export { PlatformComboChart } from "/@fs/${src}pages/dashboards/PlatformComboChart.tsx";`,
                ].join("\n");
              }
            },
          },
        ],
      })
    ).module;
  } finally {
    if (storage) Object.defineProperty(globalThis, "sessionStorage", storage);
    else delete globalThis.sessionStorage;
  }
}

const {
  api,
  merchantModel,
  MerchantDashboardPage,
  PlatformDashboard,
  OrderMiniTable,
  resolveOrderThumbProduct,
  PlatformComboChart,
} = await loadDashboardModules();

function merchantAccess(permissions) {
  return {
    kind: "authenticated",
    scope: "merchant",
    userId: "u_merchant",
    platformRoles: [],
    permissions,
    memberMerchantIds: ["m_001"],
  };
}

function platformAccess(permissions) {
  return {
    kind: "authenticated",
    scope: "platform",
    userId: "u_platform",
    platformRoles: ["ADMIN"],
    permissions,
    memberMerchantIds: [],
  };
}

function makeOrder(overrides) {
  return {
    id: "ord_1001",
    mode: "wholesale",
    item: "商用不锈钢货架",
    buyer: "华东连锁超市",
    merchant: "义乌源头厂",
    merchantId: "m_001",
    amount: 1200,
    status: "待发货",
    rawStatus: "TO_SHIP",
    paymentState: "PAID",
    fulfillmentState: "AWAITING_SHIPMENT",
    createdAt: "2026-12-05 10:00",
    ...overrides,
  };
}

function makeProduct(overrides) {
  return {
    id: "prd_1",
    listingId: "lst_1",
    title: "商用不锈钢货架",
    mode: "wholesale",
    status: "PUBLISHED",
    merchantId: "m_001",
    merchantName: "义乌源头厂",
    category: "EQUIPMENT",
    price: 1200,
    stock: 3,
    sold: 10,
    updatedAt: "2026-12-05 10:00",
    cover: "商",
    accent: "blue",
    ...overrides,
  };
}

test("merchantDashboardModel.chartPath 精确计算折线、面积闭合路径与边界输入", () => {
  assert.deepEqual(merchantModel.chartPath([]), {
    line: "",
    area: "",
    coordinates: [],
  });

  const single = merchantModel.chartPath([{ value: 500 }], 620, 190);
  assert.equal(single.coordinates.length, 1);
  assert.deepEqual(single.coordinates[0], { x: 0, y: 20 });
  assert.equal(single.line, "M0 20");
  assert.equal(single.area, "M0 20 L620 172 L0 172 Z");

  const multi = merchantModel.chartPath(
    [{ value: 0 }, { value: 50 }, { value: 100 }],
    620,
    190,
  );
  assert.deepEqual(multi.coordinates, [
    { x: 0, y: 168 },
    { x: 310, y: 94 },
    { x: 620, y: 20 },
  ]);
  assert.equal(multi.line, "M0 168 L310 94 L620 20");
  assert.equal(multi.area, "M0 168 L310 94 L620 20 L620 172 L0 172 Z");

  const zeros = merchantModel.chartPath([{ value: 0 }, { value: 0 }], 620, 190);
  assert.deepEqual(zeros.coordinates, [
    { x: 0, y: 168 },
    { x: 620, y: 168 },
  ]);
});

test("merchantDashboardModel.selectTrendXAxisLabels 与 buildOrderDistribution 计算准确", () => {
  const points30 = Array.from({ length: 30 }, (_, i) => ({
    label: `11/${String(i + 1).padStart(2, "0")}`,
    value: i * 10,
  }));
  assert.equal(merchantModel.selectTrendXAxisLabels(points30.slice(0, 7), 7).length, 7);
  assert.deepEqual(merchantModel.selectTrendXAxisLabels(points30, 30), [
    "11/01",
    "11/06",
    "11/11",
    "11/16",
    "11/21",
    "11/26",
    "11/30",
  ]);

  const liveDist = merchantModel.buildOrderDistribution(
    [],
    {
      scope: "merchant",
      merchantId: "m_001",
      window: "7d",
      generatedAt: "2026-12-05T02:00:00Z",
      ordersByState: {
        COMPLETED: 4,
        ACTIVE: 3,
        PENDING_PAYMENT: 2,
        CANCELLED: 1,
        DISPUTED: 2,
      },
    },
    true,
  );
  assert.equal(liveDist.visible, true);
  assert.equal(liveDist.total, 12);
  assert.equal(liveDist.segments.find((s) => s.label === "其他状态")?.count, 2);
  assert.equal(liveDist.donutArcs.length, 5);
  assert.equal(liveDist.donutArcs[0].dashOffset, 0);
  assert.ok(liveDist.donutArcs[1].dashOffset < 0);

  const liveMissingDist = merchantModel.buildOrderDistribution([], null, true);
  assert.equal(liveMissingDist.visible, false);
  assert.equal(liveMissingDist.total, 0);
});

test("merchantDashboardModel.buildMerchantDashboardViewModel 严格遵守权限显隐与金额窗口一致性", () => {
  const fullAccess = merchantAccess([
    "merchant.order.read",
    "merchant.inquiry.read",
    "merchant.aftersales.read",
    "merchant.inventory.read",
  ]);
  const summary = {
    scope: "merchant",
    merchantId: "m_001",
    window: "7d",
    windowStart: "2026-11-29T02:00:00Z",
    generatedAt: "2026-12-05T02:00:00Z",
    paidGmvCents: 258000,
    pendingQuotes: 4,
    pendingShipments: 3,
    pendingAfterSales: 2,
    lowStockItems: 1,
    paidByDay: {
      "2026-12-05": { paidOrders: 2, paidGmvCents: 88000 },
    },
    ordersByState: { COMPLETED: 5, ACTIVE: 3 },
  };

  const vmMatched = merchantModel.buildMerchantDashboardViewModel({
    products: [makeProduct({ stock: 2 })],
    orders: [makeOrder({})],
    quotes: [{ id: "q_1", product: "货架", buyer: "买方", expires: "12-10", status: "待回复" }],
    afterSales: [],
    summary,
    access: fullAccess,
    live: true,
    range: 7,
    windowValue: "7d",
    hasMoreProducts: false,
    canLoadMoreProducts: false,
  });
  assert.equal(vmMatched.showMoney, true);
  assert.equal(vmMatched.windowSales, 2580);
  assert.equal(vmMatched.todaySales, 880);
  assert.equal(vmMatched.pendingQuoteCount, 4);
  assert.equal(vmMatched.pendingShipmentCount, 3);
  assert.equal(vmMatched.pendingAfterSalesCount, 2);

  // 窗口不一致时不得展示过时窗口金额
  const vmMismatch = merchantModel.buildMerchantDashboardViewModel({
    products: [],
    orders: [],
    quotes: [],
    afterSales: [],
    summary,
    access: fullAccess,
    live: true,
    range: 30,
    windowValue: "30d",
    hasMoreProducts: false,
    canLoadMoreProducts: false,
  });
  assert.equal(vmMismatch.showMoney, false);

  // 无订单读取权限时必须隐藏金额与趋势面板
  const vmNoOrderPerm = merchantModel.buildMerchantDashboardViewModel({
    products: [],
    orders: [],
    quotes: [],
    afterSales: [],
    summary,
    access: merchantAccess(["merchant.inventory.read"]),
    live: true,
    range: 7,
    windowValue: "7d",
    hasMoreProducts: false,
    canLoadMoreProducts: false,
  });
  assert.equal(vmNoOrderPerm.showMoney, false);
  assert.equal(vmNoOrderPerm.canOrders, false);
  assert.equal(vmNoOrderPerm.canInventory, true);
});

test("resolveOrderThumbProduct 优先按 listingId / stockId / title 匹配商品并保留订单图片回退", () => {
  const products = [
    makeProduct({ id: "stk_9", listingId: "lst_9", title: "重型层板架", imageUrl: undefined }),
  ];
  const matchedWithOrderImg = resolveOrderThumbProduct(
    makeOrder({
      imageUrl: "/api/order-media/ord_1/ev_1",
      lines: [{ listingId: "lst_9", title: "重型层板架" }],
    }),
    products,
  );
  assert.equal(matchedWithOrderImg.id, "stk_9");
  assert.equal(matchedWithOrderImg.imageUrl, "/api/order-media/ord_1/ev_1");

  const fallback = resolveOrderThumbProduct(
    makeOrder({
      id: "ord_fallback",
      mode: "clearance",
      item: "清仓冷柜",
      lines: [],
    }),
    products,
  );
  assert.equal(fallback.id, "ord_fallback");
  assert.equal(fallback.cover, "清");
  assert.equal(fallback.accent, "orange");
});

test("MerchantDashboardPage 与 PlatformDashboard / OrderMiniTable SSR 关键渲染与权限裁剪回归", (t) => {
  t.mock.method(api, "isLive", () => true);

  // 1. 商家看板加载态骨架屏
  const skeletonHtml = renderToStaticMarkup(
    React.createElement(MerchantDashboardPage, {
      products: [],
      orders: [],
      quotes: [],
      afterSales: [],
      loading: true,
      onNavigate: () => {},
    }),
  );
  assert.ok(skeletonHtml.includes('aria-label="工作台数据加载中"'));
  assert.ok(skeletonHtml.includes("dashboard-skeleton"));

  // 2. 商家看板有权限数据态与 SVG 图表渲染
  const merchantHtml = renderToStaticMarkup(
    React.createElement(MerchantDashboardPage, {
      products: [makeProduct({ stock: 2 })],
      orders: [makeOrder({})],
      quotes: [{ id: "q_1", product: "货架", buyer: "买方A", expires: "12-10", status: "待回复" }],
      afterSales: [],
      merchantName: "华南优选仓",
      windowValue: "7d",
      access: merchantAccess([
        "merchant.order.read",
        "merchant.inquiry.read",
        "merchant.aftersales.read",
        "merchant.inventory.read",
      ]),
      summary: {
        scope: "merchant",
        merchantId: "m_001",
        window: "7d",
        windowStart: "2026-11-29T02:00:00Z",
        generatedAt: "2026-12-05T02:00:00Z",
        paidGmvCents: 180000,
        pendingQuotes: 1,
        pendingShipments: 1,
        pendingAfterSales: 0,
        lowStockItems: 1,
        paidByDay: { "2026-12-05": { paidOrders: 1, paidGmvCents: 120000 } },
        ordersByState: { COMPLETED: 2, ACTIVE: 1 },
      },
      onNavigate: () => {},
    }),
  );
  assert.ok(merchantHtml.includes("工作台总览"));
  assert.ok(merchantHtml.includes("华南优选仓"));
  assert.ok(merchantHtml.includes("成交额趋势"));
  assert.ok(merchantHtml.includes("订单状态分布"));
  assert.ok(merchantHtml.includes("supplierRevenueFill"));
  assert.ok(merchantHtml.includes("order-donut-svg"));
  assert.ok(merchantHtml.includes("库存预警 (1)"));

  // 3. 平台看板导出完整性 + SVG 使用设计变量 + OrderMiniTable 渲染
  assert.equal(typeof PlatformDashboard, "function");
  assert.equal(typeof OrderMiniTable, "function");
  const comboHtml = renderToStaticMarkup(
    React.createElement(PlatformComboChart, {
      windowValue: "7d",
      series: [
        { label: "12/04", gmv: 1200, count: 1 },
        { label: "12/05", gmv: 3400, count: 2 },
      ],
    }),
  );
  assert.ok(comboHtml.includes("platform-combo-chart"));
  assert.ok(comboHtml.includes("var(--palette-blue-500)"));
  assert.ok(comboHtml.includes("var(--palette-blue-700)"));

  const miniTableEmptyHtml = renderToStaticMarkup(
    React.createElement(OrderMiniTable, { orders: [], products: [] }),
  );
  assert.ok(miniTableEmptyHtml.includes("暂无成交订单记录"));

  const platformHtml = renderToStaticMarkup(
    React.createElement(PlatformDashboard, {
      products: [makeProduct({})],
      orders: [makeOrder({})],
      merchants: [],
      afterSales: [],
      windowValue: "7d",
      access: platformAccess([
        "platform.merchant.review",
        "platform.order.read",
        "platform.reconciliation.read",
        "platform.catalog.manage",
      ]),
      summary: {
        scope: "platform",
        merchantId: "",
        window: "7d",
        windowStart: "2026-11-29T02:00:00Z",
        generatedAt: "2026-12-05T02:00:00Z",
        paidOrders: 2,
        paidGmvCents: 240000,
        refundedCents: 0,
        pendingMerchantReviews: 0,
        activeMerchants: 3,
        paidByDay: { "2026-12-05": { paidOrders: 2, paidGmvCents: 240000 } },
      },
      onNavigate: () => {},
    }),
  );
  assert.ok(platformHtml.includes("经营概览"));
  assert.ok(platformHtml.includes("platform-combo-chart"));
  assert.ok(platformHtml.includes("最新订单"));
  assert.ok(platformHtml.includes("商用不锈钢货架"));
});

test("静态卫生门禁：双看板拆解文件行数达标、0 内联样式且平台看板 0 硬编码色值", () => {
  const collectFiles = (relDir) =>
    fs
      .readdirSync(path.join(WEB_SRC, relDir), { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name))
      .map((entry) => `${relDir}/${entry.name}`);

  const merchantFiles = [
    "pages/merchant/MerchantDashboardPage.tsx",
    ...collectFiles("pages/merchant/dashboard"),
  ];
  const platformFiles = [
    "pages/Dashboards.tsx",
    ...collectFiles("pages/dashboards"),
  ];

  const countLines = (relPath) =>
    fs.readFileSync(path.join(WEB_SRC, relPath), "utf8").trimEnd().split(/\r?\n/).length;

  assert.ok(
    countLines("pages/merchant/MerchantDashboardPage.tsx") <= 280,
    "MerchantDashboardPage.tsx 必须 <= 280 行",
  );
  assert.ok(
    countLines("pages/Dashboards.tsx") <= 260,
    "Dashboards.tsx 必须 <= 260 行",
  );

  for (const relPath of [...merchantFiles, ...platformFiles]) {
    const text = fs.readFileSync(path.join(WEB_SRC, relPath), "utf8");
    const lines = countLines(relPath);
    assert.ok(lines <= 350, `${relPath} 必须 <= 350 行，实际 ${lines} 行`);
    assert.ok(!text.includes("style={{"), `${relPath} 严禁使用内联 style={{}}`);
  }

  for (const relPath of platformFiles) {
    const text = fs.readFileSync(path.join(WEB_SRC, relPath), "utf8");
    assert.equal(
      /#[0-9a-fA-F]{3,8}\b/.test(text),
      false,
      `${relPath} 不得包含硬编码十六进制色值`,
    );
  }
});
