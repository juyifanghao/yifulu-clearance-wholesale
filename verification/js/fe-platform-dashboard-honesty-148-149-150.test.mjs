import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const React = admin("react");
const { renderToStaticMarkup } = admin("react-dom/server");

async function loadDashboardModule() {
  const src = fileURLToPath(
    new URL("../../clients/admin-web/src/", import.meta.url),
  ).replaceAll("\\", "/");
  const entry = "virtual:platform-dashboard-honesty-test";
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
            name: "platform-dashboard-honesty-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export * from "/@fs/${src}domain/platformDashboardModel.ts";`,
                  `export { PlatformDashboard } from "/@fs/${src}pages/Dashboards.tsx";`,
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
  PlatformDashboard,
  buildPlatformChartLayout,
  buildPlatformDashboardViewModel,
  isProductOnSale,
} = await loadDashboardModule();

const ALL_PLATFORM_PERMISSIONS = [
  "platform.merchant.review",
  "platform.clearance.review",
  "platform.wholesale.review",
  "platform.catalog.manage",
  "platform.order.read",
  "platform.aftersales.decide",
  "platform.payment.verify",
  "platform.reconciliation.read",
  "platform.role.manage",
  "platform.audit.read",
];

function platformAccess(permissions, platformRoles = ["CUSTOM"], userId = "u_staff") {
  return {
    kind: "authenticated",
    scope: "platform",
    userId,
    platformRoles,
    permissions,
    memberMerchantIds: [],
  };
}

const ADMIN_ACCESS = platformAccess(ALL_PLATFORM_PERMISSIONS, ["ADMIN"], "u_admin");
const DEMO_FINANCE_ACCESS = platformAccess(
  ["platform.payment.verify", "platform.reconciliation.read"],
  ["FINANCE"],
  "u_demo_finance",
);
const CLEARANCE_ONLY_ACCESS = platformAccess(
  ["platform.clearance.review"],
  ["REVIEWER"],
  "u_clearance_reviewer",
);
const WHOLESALE_ONLY_ACCESS = platformAccess(
  ["platform.wholesale.review"],
  ["REVIEWER"],
  "u_wholesale_reviewer",
);
const AFTERSALES_ONLY_ACCESS = platformAccess(
  ["platform.aftersales.decide"],
  ["SUPPORT"],
  "u_support",
);
const ROLE_ONLY_ACCESS = platformAccess(
  ["platform.role.manage"],
  ["IAM"],
  "u_iam",
);

const DEMO_FINANCE_SUMMARY = {
  scope: "platform",
  merchantId: "",
  window: "7d",
  windowStart: "2026-11-23T16:05:00Z",
  generatedAt: "2026-11-30T16:05:00Z",
  ordersCreated: 6,
  pendingPaymentOrders: 1,
  paidOrders: 3,
  paidGmvCents: 30000,
  refundedCents: 5000,
  pendingBankVouchers: 2,
  pendingPayments: 3,
  pendingRefunds: 1,
  pendingInvoices: 0,
  paidByDay: {
    "2026-11-24": { paidOrders: 1, paidGmvCents: 9900 },
    "2026-12-01": { paidOrders: 2, paidGmvCents: 20100 },
  },
};

const ADMIN_SUMMARY_149_150 = {
  ...DEMO_FINANCE_SUMMARY,
  pendingMerchantReviews: 1,
  activeMerchants: 6,
  suspendedMerchants: 0,
  pendingListingReviews: 1,
  pendingClearanceReviews: 1,
  publishedClearanceListings: 4,
  pendingWholesaleReviews: 0,
  publishedWholesaleListings: 11,
  suspendedListings: 0,
  disputedAfterSales: 0,
};

function makeProduct(overrides) {
  return {
    id: overrides.id,
    title: overrides.title ?? "测试商品",
    mode: overrides.mode ?? "wholesale",
    status: overrides.status ?? "PUBLISHED",
    merchantId: "m_1",
    merchantName: "自营供应链",
    category: overrides.category ?? "HARDWARE",
    price: 100,
    stock: 10,
    sold: 0,
    updatedAt: "2026-11-30 10:00",
    cover: "测",
    accent: "blue",
    ...overrides,
  };
}

const noop = () => {};

function renderDashboard(props) {
  return renderToStaticMarkup(
    React.createElement(PlatformDashboard, {
      products: [],
      orders: [],
      merchants: [],
      afterSales: [],
      windowValue: "7d",
      onNavigate: noop,
      ...props,
    }),
  );
}

test("Issue #148: pure finance role (demo_finance) hides unauthorized cards/todos and never fabricates zero or all-handled copy", () => {
  const html = renderDashboard({
    access: DEMO_FINANCE_ACCESS,
    summary: DEMO_FINANCE_SUMMARY,
  });

  // Authorized finance metrics & chart remain visible
  assert.ok(html.includes("近 7 天成交额"), "finance should see GMV card");
  assert.ok(html.includes("已支付订单"), "finance should see paid orders card");
  assert.ok(html.includes("交易额与订单趋势"), "finance should see trend panel");
  assert.ok(html.includes("收款与退款处理"), "finance should see finance todo item");
  assert.ok(html.includes("进入财务工作台"), "todo panel header should link to finance workbench");
  assert.ok(html.includes("当前岗位暂无订单明细查看权限"), "orders panel should show unauthorized placeholder");
  assert.ok(html.includes("当前岗位暂无商品与类目查看权限"), "catalog panel should show unauthorized placeholder");

  // Unauthorized merchant/product/aftersales fake zeros & misleading copy MUST NOT appear
  for (const forbidden of [
    "在售商品",
    "待审核商家",
    "营业中商家",
    "待审核商品",
    "商家入驻审核",
    "商品上架审核",
    "争议售后裁决",
    "全部入驻申请已处理",
    "全部提审商品已审核",
    "当前无争议纠纷案件",
    "商品上架后将自动统计类目分布",
    "企业清仓",
    "批发市场",
    "进入审核台",
  ]) {
    assert.ok(!html.includes(forbidden), `demo_finance must not render "${forbidden}"`);
  }
});

test("Issue #148: defense-in-depth hides cards/todos if backend summary strips fields even when client permissions are stale", () => {
  const html = renderDashboard({
    access: ADMIN_ACCESS,
    summary: DEMO_FINANCE_SUMMARY, // missing merchant/listing/aftersales fields
  });

  for (const forbidden of [
    "在售商品 0 款",
    "待审核商家",
    "待审核商品",
    "全部入驻申请已处理",
    "全部提审商品已审核",
    "当前无争议纠纷案件",
    "商品上架后将自动统计类目分布",
  ]) {
    assert.ok(!html.includes(forbidden), `stripped summary must not fabricate "${forbidden}"`);
  }
});

test("Issue #148: partial-permission roles (clearance-only, wholesale-only, aftersales-only, role-only) stay honest and never show unauthorized 0s", () => {
  const clearanceHtml = renderDashboard({
    access: CLEARANCE_ONLY_ACCESS,
    summary: {
      scope: "platform",
      merchantId: "",
      window: "7d",
      windowStart: "2026-11-23T16:05:00Z",
      generatedAt: "2026-11-30T16:05:00Z",
      pendingListingReviews: 2,
      pendingClearanceReviews: 2,
      publishedClearanceListings: 4,
    },
  });
  assert.ok(clearanceHtml.includes("待审核商品"));
  assert.ok(clearanceHtml.includes("清仓待审 2 款"));
  assert.ok(clearanceHtml.includes("企业清仓在售"));
  assert.ok(clearanceHtml.includes("4 款"));
  assert.ok(!clearanceHtml.includes("批发市场"), "clearance-only must not render wholesale board pill as 0");
  assert.ok(!clearanceHtml.includes("批发待审"), "clearance-only must not render wholesale pending count");
  assert.ok(!clearanceHtml.includes("待审核商家"));
  assert.ok(!clearanceHtml.includes("近 7 天成交额"));

  const wholesaleHtml = renderDashboard({
    access: WHOLESALE_ONLY_ACCESS,
    summary: {
      scope: "platform",
      merchantId: "",
      window: "7d",
      windowStart: "2026-11-23T16:05:00Z",
      generatedAt: "2026-11-30T16:05:00Z",
      pendingListingReviews: 1,
      pendingWholesaleReviews: 1,
      publishedWholesaleListings: 11,
    },
  });
  assert.ok(wholesaleHtml.includes("待审核商品"));
  assert.ok(wholesaleHtml.includes("批发待审 1 款"));
  assert.ok(wholesaleHtml.includes("批发市场在售"));
  assert.ok(wholesaleHtml.includes("11 款"));
  assert.ok(!wholesaleHtml.includes("企业清仓"), "wholesale-only must not render clearance board pill as 0");
  assert.ok(!wholesaleHtml.includes("清仓待审"), "wholesale-only must not render clearance pending count");
  assert.ok(!wholesaleHtml.includes("当前角色无商品审核权限"), "wholesale-only review card must be clickable");

  const afterSalesHtml = renderDashboard({
    access: AFTERSALES_ONLY_ACCESS,
    summary: {
      scope: "platform",
      merchantId: "",
      window: "7d",
      windowStart: "2026-11-23T16:05:00Z",
      generatedAt: "2026-11-30T16:05:00Z",
      disputedAfterSales: 3,
    },
  });
  assert.ok(!afterSalesHtml.includes("stat-grid"), "aftersales-only has no KPI cards so stat-grid should not render empty");
  assert.ok(afterSalesHtml.includes("争议售后裁决"));
  assert.ok(afterSalesHtml.includes("3 笔纠纷申请平台介入"));
  assert.ok(afterSalesHtml.includes("进入售后裁决"));
  assert.ok(!afterSalesHtml.includes("待付款订单跟进"));
  assert.ok(!afterSalesHtml.includes("全部入驻申请已处理"));
  assert.ok(afterSalesHtml.includes("当前岗位暂无商品与类目查看权限"));

  const roleOnlyHtml = renderDashboard({
    access: ROLE_ONLY_ACCESS,
    summary: {
      scope: "platform",
      merchantId: "",
      window: "7d",
      windowStart: "2026-11-23T16:05:00Z",
      generatedAt: "2026-11-30T16:05:00Z",
    },
  });
  assert.ok(!roleOnlyHtml.includes("stat-grid"));
  assert.ok(roleOnlyHtml.includes("当前岗位暂无待办审核事项"));
  assert.ok(roleOnlyHtml.includes("当前岗位暂无订单明细查看权限"));
  assert.ok(roleOnlyHtml.includes("当前岗位暂无商品与类目查看权限"));
});

test("Issue #148: authorized admin with genuine zeros still renders zero counts and all-handled copy", () => {
  const html = renderDashboard({
    access: ADMIN_ACCESS,
    summary: {
      scope: "platform",
      merchantId: "",
      window: "7d",
      windowStart: "2026-11-23T16:05:00Z",
      generatedAt: "2026-11-30T16:05:00Z",
      ordersCreated: 0,
      pendingPaymentOrders: 0,
      paidOrders: 0,
      paidGmvCents: 0,
      refundedCents: 0,
      pendingBankVouchers: 0,
      pendingMerchantReviews: 0,
      activeMerchants: 6,
      pendingListingReviews: 0,
      pendingClearanceReviews: 0,
      publishedClearanceListings: 0,
      pendingWholesaleReviews: 0,
      publishedWholesaleListings: 0,
      disputedAfterSales: 0,
      paidByDay: {},
    },
  });
  assert.ok(html.includes("在售商品 0 款"));
  assert.ok(html.includes("营业中商家 6 家"));
  assert.ok(html.includes("清仓待审 0 · 批发待审 0"));
  assert.ok(html.includes("全部入驻申请已处理"));
  assert.ok(html.includes("全部提审商品已审核"));
  assert.ok(html.includes("当前无争议纠纷案件"));
  assert.ok(html.includes("商品上架后将自动统计类目分布"));
});

test("Issue #149: on-sale product count strictly excludes PENDING_REVIEW and expired clearance lots, and pending/board breakdowns stay unambiguous", () => {
  const products = [
    makeProduct({ id: "c1", mode: "clearance", status: "PUBLISHED", category: "EQUIPMENT", expiresAtIso: "2026-12-30T00:00:00Z" }),
    makeProduct({ id: "c2", mode: "clearance", status: "PENDING_REVIEW", category: "FURNITURE" }),
    makeProduct({ id: "c3", mode: "clearance", status: "PUBLISHED", category: "DISPLAY", expiresAtIso: "2026-11-01T00:00:00Z", expired: true, effectiveState: "EXPIRED" }),
    makeProduct({ id: "w1", mode: "wholesale", status: "PUBLISHED", category: "HARDWARE" }),
    makeProduct({ id: "w2", mode: "wholesale", status: "SUSPENDED", category: "OFFICE" }),
  ];

  const html = renderDashboard({
    access: ADMIN_ACCESS,
    summary: ADMIN_SUMMARY_149_150,
    products,
  });

  // 4 published clearance + 11 published wholesale = 15 (NOT 16!)
  assert.ok(html.includes("在售商品 15 款"), "on-sale total must be 15, excluding PENDING_REVIEW");
  assert.ok(!html.includes("在售商品 16 款"), "on-sale total must not include PENDING_REVIEW");

  // Pending products card clearly distinguishes pending breakdown from on-sale counts
  assert.ok(html.includes("清仓待审 1 · 批发待审 0"), "pending product card delta must show pending split");
  assert.ok(!html.includes("清仓 5 · 批发 11"), "must not mix published + pending into pending card delta");

  // Dual-board pills strictly separate on-sale vs pending
  assert.ok(html.includes("企业清仓在售</span><b>4 款</b>"), "clearance pill must show 4 published, not 5");
  assert.ok(html.includes("批发市场在售</span><b>11 款</b>"), "wholesale pill must show 11 published");
  assert.ok(html.includes("待审商品</span><b>1 款</b>"), "pending pill must show 1 pending");

  // Category breakdown only includes active on-sale items (EQUIPMENT, HARDWARE), excluding PENDING_REVIEW/EXPIRED/SUSPENDED
  assert.ok(html.includes("商用设备"));
  assert.ok(html.includes("五金工具"));
  assert.ok(!html.includes("商用家具"), "PENDING_REVIEW product must not appear in on-sale category breakdown");
  assert.ok(!html.includes("展示陈列"), "expired clearance lot must not appear in on-sale category breakdown");
  assert.ok(!html.includes("办公文具"), "SUSPENDED product must not appear in on-sale category breakdown");
});

test("Issue #150: 7d rolling window spanning 8 Shanghai days renders all 8 axis dates, order counts, and bar-top GMV labels; 30d stays sparse", () => {
  const html7d = renderDashboard({
    access: ADMIN_ACCESS,
    summary: ADMIN_SUMMARY_149_150,
    windowValue: "7d",
  });

  const labelsMatch7d = html7d.match(/<div class="chart-labels[^"]*">([\s\S]*?)<\/div>/);
  assert.ok(labelsMatch7d, "7d chart should render chart-labels");
  const labelsHtml7d = labelsMatch7d[1];
  for (const day of ["11/24", "11/25", "11/26", "11/27", "11/28", "11/29", "11/30", "12/01"]) {
    assert.ok(labelsHtml7d.includes(day), `7d rolling chart must render axis date ${day}`);
  }
  assert.ok(labelsHtml7d.includes("(1单)"), "7d rolling chart must render (1单) on axis");
  assert.ok(labelsHtml7d.includes("(2单)"), "7d rolling chart must render (2单) on axis");

  const chartMatch7d = html7d.match(
    /<div class="platform-combo-chart">([\s\S]*?)<div class="chart-labels/,
  );
  assert.ok(chartMatch7d, "7d chart should render platform-combo-chart SVG");
  assert.ok(chartMatch7d[1].includes("¥99"), "7d rolling chart must render bar-top GMV ¥99");
  assert.ok(chartMatch7d[1].includes("¥201"), "7d rolling chart must render bar-top GMV ¥201");

  const html30d = renderDashboard({
    access: ADMIN_ACCESS,
    summary: {
      ...ADMIN_SUMMARY_149_150,
      window: "30d",
      windowStart: "2026-10-31T16:05:00Z",
      generatedAt: "2026-11-30T16:05:00Z",
    },
    windowValue: "30d",
  });

  const labelsMatch30d = html30d.match(/<div class="chart-labels[^"]*">([\s\S]*?)<\/div>/);
  assert.ok(labelsMatch30d, "30d chart should render chart-labels");
  const labelsHtml30d = labelsMatch30d[1];
  assert.ok(!labelsHtml30d.includes("单)"), "30d chart should keep axis sparse without per-day order count clutter");
  assert.ok(labelsHtml30d.includes("11/01") && labelsHtml30d.includes("12/01"), "30d chart should include endpoints");
  assert.ok(!labelsHtml30d.includes("11/02"), "30d chart should decimate intermediate days");

  const chartMatch30d = html30d.match(
    /<div class="platform-combo-chart">([\s\S]*?)<div class="chart-labels/,
  );
  assert.ok(chartMatch30d, "30d chart should render platform-combo-chart SVG");
  assert.ok(!chartMatch30d[1].includes("<text"), "30d chart should omit dense bar-top text labels");
});

test("domain model unit checks: chart layout geometry for 7/8/30/31 days, navigation targets, and demo mode on-sale filtering", () => {
  const series8 = Array.from({ length: 8 }, (_, idx) => ({
    label: `11/${String(24 + idx).padStart(2, "0")}`,
    gmv: idx === 0 ? 99 : idx === 7 ? 201 : 0,
    count: idx === 0 ? 1 : idx === 7 ? 2 : 0,
  }));
  const layout7d8 = buildPlatformChartLayout(series8, "7d");
  assert.equal(layout7d8.isDetailedDaily, true);
  assert.equal(layout7d8.showBarValueLabels, true);
  assert.equal(layout7d8.showOrderCountInAxis, true);
  assert.deepEqual(layout7d8.labelIndices, [0, 1, 2, 3, 4, 5, 6, 7]);
  // Every bar & bar-top label stays well inside [0, 660] with clean horizontal spacing
  for (const pt of layout7d8.coords) {
    assert.ok(pt.cx - layout7d8.barWidth / 2 > 0);
    assert.ok(pt.cx + layout7d8.barWidth / 2 < layout7d8.width);
  }
  assert.ok(layout7d8.coords[1].cx - layout7d8.coords[0].cx > 80);

  const series7 = series8.slice(0, 7);
  const layout7d7 = buildPlatformChartLayout(series7, "7d");
  assert.equal(layout7d7.isDetailedDaily, true);
  assert.deepEqual(layout7d7.labelIndices, [0, 1, 2, 3, 4, 5, 6]);

  const series31 = Array.from({ length: 31 }, (_, idx) => ({
    label: `11/${String(idx + 1).padStart(2, "0")}`,
    gmv: idx === 0 ? 500 : 0,
    count: idx === 0 ? 1 : 0,
  }));
  const layout30d31 = buildPlatformChartLayout(series31, "30d");
  assert.equal(layout30d31.isDetailedDaily, false);
  assert.equal(layout30d31.showBarValueLabels, false);
  assert.equal(layout30d31.showOrderCountInAxis, false);
  assert.deepEqual(layout30d31.labelIndices, [0, 5, 10, 15, 20, 25, 30]);

  // Wholesale-only reviewer navigates to "wholesale" for both stat card and todo
  const wholesaleVm = buildPlatformDashboardViewModel({
    products: [],
    orders: [],
    merchants: [],
    afterSales: [],
    summary: {
      scope: "platform",
      merchantId: "",
      window: "7d",
      windowStart: "2026-11-23T16:05:00Z",
      generatedAt: "2026-11-30T16:05:00Z",
      pendingListingReviews: 2,
      pendingWholesaleReviews: 2,
      publishedWholesaleListings: 9,
    },
    access: WHOLESALE_ONLY_ACCESS,
    windowValue: "7d",
    isLive: true,
  });
  assert.equal(wholesaleVm.statCards.length, 1);
  assert.equal(wholesaleVm.statCards[0].targetSection, "wholesale");
  assert.equal(wholesaleVm.statCards[0].disabled, false);
  assert.equal(wholesaleVm.todoHeaderAction?.section, "wholesale");
  assert.equal(wholesaleVm.todoItems.length, 1);
  assert.equal(wholesaleVm.todoItems[0].targetSection, "wholesale");

  // Order-read-only staff sees pending payment todo backed by platform.order.read
  const orderOnlyVm = buildPlatformDashboardViewModel({
    products: [],
    orders: [],
    merchants: [],
    afterSales: [],
    summary: {
      scope: "platform",
      merchantId: "",
      window: "7d",
      windowStart: "2026-11-23T16:05:00Z",
      generatedAt: "2026-11-30T16:05:00Z",
      ordersCreated: 4,
      pendingPaymentOrders: 2,
    },
    access: platformAccess(["platform.order.read"], ["OPS"], "u_ops"),
    windowValue: "7d",
    isLive: true,
  });
  assert.equal(orderOnlyVm.statCards.length, 0);
  assert.equal(orderOnlyVm.todoItems.length, 1);
  assert.equal(orderOnlyVm.todoItems[0].key, "orders");
  assert.equal(orderOnlyVm.todoItems[0].countLabel, "2");
  assert.equal(orderOnlyVm.todoHeaderAction?.section, "orders");

  // Demo mode strictly excludes PENDING_REVIEW & expired clearance from on-sale counts
  const nowMs = Date.parse("2026-11-30T16:05:00Z");
  const demoProducts = [
    makeProduct({ id: "dc1", mode: "clearance", status: "PUBLISHED", expiresAtIso: "2026-12-20T00:00:00Z" }),
    makeProduct({ id: "dc2", mode: "clearance", status: "PENDING_REVIEW" }),
    makeProduct({ id: "dc3", mode: "clearance", status: "PUBLISHED", expiresAtIso: "2026-11-01T00:00:00Z" }),
    makeProduct({ id: "dw1", mode: "wholesale", status: "PUBLISHED" }),
  ];
  assert.equal(isProductOnSale(demoProducts[0], nowMs), true);
  assert.equal(isProductOnSale(demoProducts[1], nowMs), false);
  assert.equal(isProductOnSale(demoProducts[2], nowMs), false);
  assert.equal(isProductOnSale(demoProducts[3], nowMs), true);

  const demoVm = buildPlatformDashboardViewModel({
    products: demoProducts,
    orders: [],
    merchants: [],
    afterSales: [],
    summary: null,
    access: { kind: "demo", scope: "platform" },
    windowValue: "7d",
    isLive: false,
    nowMs,
  });
  const paidCard = demoVm.statCards.find((c) => c.key === "paidOrders");
  const reviewCard = demoVm.statCards.find((c) => c.key === "pendingProducts");
  assert.equal(paidCard?.delta, "在售商品 2 款");
  assert.equal(reviewCard?.value, "1");
  assert.equal(reviewCard?.delta, "清仓待审 1 · 批发待审 0");
  assert.deepEqual(
    demoVm.catalogPanel.pills.map((p) => [p.label, p.count]),
    [
      ["企业清仓在售", 1],
      ["批发市场在售", 1],
      ["待审商品", 1],
    ],
  );

  // Payment-verify-only (no reconciliation.read): no GMV/chart, clean finance todo
  const verifyOnlyVm = buildPlatformDashboardViewModel({
    products: [],
    orders: [],
    merchants: [],
    afterSales: [],
    summary: {
      scope: "platform",
      merchantId: "",
      window: "7d",
      windowStart: "2026-11-23T16:05:00Z",
      generatedAt: "2026-11-30T16:05:00Z",
      pendingBankVouchers: 3,
      pendingPayments: 4,
      pendingRefunds: 1,
      pendingInvoices: 2,
    },
    access: platformAccess(["platform.payment.verify"], ["FINANCE_VERIFY"], "u_verify"),
    windowValue: "7d",
    isLive: true,
  });
  assert.equal(verifyOnlyVm.showMoney, false);
  assert.equal(verifyOnlyVm.statCards.length, 0);
  assert.equal(verifyOnlyVm.todoItems.length, 1);
  assert.equal(verifyOnlyVm.todoItems[0].key, "finance");
  // Issue #337: overview finance todo count aligns with sidebar finance queue
  // (`pendingPayments + pendingRefunds + pendingInvoices = 4 + 1 + 2 = 7`)
  assert.equal(verifyOnlyVm.todoItems[0].countLabel, "7");
  assert.equal(verifyOnlyVm.todoItems[0].subtitle, "水单 3 · 退款 1 · 开票 2");
  assert.equal(verifyOnlyVm.todoHeaderAction?.section, "finance");
});

test("static regression guard: Dashboards.tsx avoids series.length <= 7 heuristic, inline styles, and ?? 0 fallback on server counts", () => {
  const dashSrc = fs.readFileSync(
    new URL("../../clients/admin-web/src/pages/Dashboards.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(!dashSrc.includes("series.length <= 7"), "Dashboards.tsx must use semantic windowValue, not series.length <= 7");
  assert.ok(!dashSrc.includes("style={{"), "Dashboards.tsx must not use inline style={{}} under strict CSP");
  assert.ok(!dashSrc.includes("pendingMerchantReviews ?? 0"), "Dashboards.tsx must not coerce missing merchant reviews to 0");
  assert.ok(!dashSrc.includes("pendingListingReviews ?? 0"), "Dashboards.tsx must not coerce missing listing reviews to 0");
  assert.ok(!dashSrc.includes("disputedAfterSales ?? 0"), "Dashboards.tsx must not coerce missing aftersales to 0");
});
