import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const React = admin("react");
const { renderToStaticMarkup } = admin("react-dom/server");
const harness = createRequire(import.meta.url)("./client-checks/harness.cjs");

async function loadWebModule(relPath) {
  const source = new URL(
    `../../clients/admin-web/src/${relPath}`,
    import.meta.url,
  );
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  if (!storage) {
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: { getItem: () => null },
    });
  }
  try {
    const { module } = await runnerImport(fileURLToPath(source), {
      configFile: false,
    });
    return module;
  } finally {
    if (!storage) delete globalThis.sessionStorage;
  }
}

const buyerCenterModels = await loadWebModule(
  "pages/storefront/buyer-center/buyerCenterModels.ts",
);
const { CatalogHeroSection } = await loadWebModule(
  "pages/storefront/catalog/CatalogHeroSection.tsx",
);
const orderModel = await loadWebModule("domain/orderModel.ts");
const ordersPageModel = await loadWebModule(
  "pages/management/orders/ordersPageModel.ts",
);
const platformFinanceTodo = await loadWebModule(
  "domain/platformFinanceTodo.ts",
);
const workspaceDatasetsModel = await loadWebModule(
  "hooks/workspace/workspaceDatasetsModel.ts",
);
const platformDashboardModel = await loadWebModule(
  "domain/platformDashboardModel.ts",
);
const unitDictionary = await loadWebModule("domain/unitDictionary.ts");
const { ClearanceReviseSummarySection } = await loadWebModule(
  "pages/merchant/clearance/ClearanceReviseSections.tsx",
);
const { QuoteEditor } = await loadWebModule(
  "pages/merchant/offers/QuoteEditor.tsx",
);

const miniValidity = admin("../mini-program/utils/clearanceValidity.js");

test("Issue #336: summarizeBuyerInquiryStats & CatalogHeroSection reconcile REQUESTED/ISSUED/ACCEPTED quotes and REQUESTED/ACCEPTED appointments", () => {
  const futureIso = "2099-01-01T00:00:00.000Z";
  const pastIso = "2020-01-01T00:00:00.000Z";
  const nowMs = Date.parse("2026-12-08T00:00:00.000Z");

  const stats = buyerCenterModels.summarizeBuyerInquiryStats(
    [
      { id: "q1", state: "REQUESTED" },
      { id: "q2", state: "ISSUED", expiresAt: futureIso, lotVersion: 1, _lot: { version: 1, expiresAt: futureIso } },
      { id: "q3", state: "ACCEPTED", expiresAt: futureIso, lotVersion: 1, _lot: { version: 1, expiresAt: futureIso } },
      { id: "q4", state: "ISSUED", expiresAt: pastIso },
      { id: "q5", state: "CONSUMED" },
    ],
    [
      { id: "a1", state: "REQUESTED" },
      { id: "a2", state: "ACCEPTED" },
      { id: "a3", state: "CANCELLED" },
    ],
    nowMs,
  );
  assert.equal(stats.pendingQuoteCount, 3);
  assert.equal(stats.pendingAppointmentCount, 2);
  assert.equal(stats.activeInquiries, 5);

  const clicks = [];
  const heroHtmlOnlyAppointments = renderToStaticMarkup(
    React.createElement(CatalogHeroSection, {
      user: { id: "u1", login: "buyer01", role: "BUYER", scopes: ["BUYER"], verified: true },
      buyerStats: {
        pendingPay: 0,
        pendingReceive: 0,
        pendingPickup: 0,
        activeInquiries: 2,
        pendingQuoteCount: 0,
        pendingAppointmentCount: 2,
      },
      enabledCategories: [],
      countByCategory: new Map(),
      totalItemCount: 0,
      selectedCategory: "ALL",
      pickupOnly: false,
      wholesaleCount: 0,
      clearanceCount: 0,
      wholesaleHighlights: [],
      clearanceHighlights: [],
      onSceneChange: () => {},
      onCategoryChange: () => {},
      onPickupOnlyChange: () => {},
      onSelectProduct: () => {},
      onOpenAuth: () => {},
      onOpenShopApply: () => {},
      onOpenBuyerCenter: (...args) => clicks.push(args),
    }),
  );
  assert.ok(heroHtmlOnlyAppointments.includes("<b>2</b><span>议价看货</span>"));

  const heroSrc = fs.readFileSync(
    new URL(
      "../../clients/admin-web/src/pages/storefront/catalog/CatalogHeroSection.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(heroSrc, /\(buyerStats\.pendingQuoteCount\s*\?\?\s*0\)\s*===\s*0[\s\S]*"appointments"\s*:\s*"quotes"/);

  const buyerCenterSrc = fs.readFileSync(
    new URL(
      "../../clients/admin-web/src/pages/storefront/BuyerCenterView.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(buyerCenterSrc, /summarizeBuyerInquiryStats\(/);
  assert.match(buyerCenterSrc, /bucketCounts\.EXCEPTION/);
});

test("Issue #336: Mini-Program counts REQUESTED quotes & appointments, excludes REJECTED aftersales, and tallies multi-page tabCounts", async () => {
  const futureIso = "2099-01-01T00:00:00.000Z";
  assert.equal(miniValidity.resolveQuoteValidity({ state: "REQUESTED" }).countsAsPendingInquiry, true);
  assert.equal(miniValidity.resolveQuoteValidity({ state: "EXPIRED" }).countsAsPendingInquiry, false);

  const ordersPage = harness.mockPage("orders", {
    all: async (view) => {
      if (view === "quotes") {
        return [{ id: "q_req", state: "REQUESTED", expiresAt: futureIso }];
      }
      if (view === "appointments") {
        return [
          { id: "apt_1", state: "REQUESTED" },
          { id: "apt_2", state: "ACCEPTED" },
          { id: "apt_done", state: "CANCELLED" },
        ];
      }
      if (view === "aftersales") {
        return [
          { id: "as_open", state: "APPLIED" },
          { id: "as_rej", state: "REJECTED" },
          { id: "as_ref", state: "REFUNDED" },
        ];
      }
      return [];
    },
    request: async (url) => {
      if (url.includes("cursor=page2")) {
        return {
          items: [
            { id: "o3", state: "PENDING_PAYMENT", lines: [], totalCents: 100 },
            { id: "o4", state: "ACTIVE", lines: [], totalCents: 200 },
          ],
          nextCursor: "",
        };
      }
      return {
        items: [
          { id: "o1", state: "PENDING_PAYMENT", lines: [], totalCents: 100 },
          { id: "o2", state: "ACTIVE", lines: [], totalCents: 200 },
        ],
        nextCursor: "page2",
      };
    },
  });

  await ordersPage.loadHubBadges();
  assert.equal(ordersPage.data.quoteBadge, 3);
  assert.equal(ordersPage.data.quoteTargetUrl, "/pages/quotes/index");
  assert.equal(ordersPage.data.aftersalesBadge, 1);

  await ordersPage.load(false);
  assert.equal(ordersPage.data.tabCounts.PENDING_PAYMENT, 2);
  assert.equal(ordersPage.data.tabCounts.ACTIVE, 2);
  assert.equal(
    ordersPage.data.tabs.find((t) => t.code === "ACTIVE")?.name,
    "进行中",
  );

  // Only appointments -> quoteTargetUrl routes directly to ?tab=appointments
  const aptOnlyPage = harness.mockPage("orders", {
    all: async (view) =>
      view === "appointments" ? [{ id: "apt_1", state: "ACCEPTED" }] : [],
  });
  await aptOnlyPage.loadHubBadges();
  assert.equal(aptOnlyPage.data.quoteBadge, 1);
  assert.equal(aptOnlyPage.data.quoteTargetUrl, "/pages/quotes/index?tab=appointments");
});

test("Issue #337: Platform orders TO_SHIP tab, finance queue badge & overview todo reconcile without drift", () => {
  assert.equal(orderModel.ORDER_STATUS_TO_PLATFORM_TAB.PARTIALLY_SHIPPED, "TO_SHIP");
  const orders = [
    { id: "o1", statusCode: "TO_SHIP", status: "待发货", paymentState: "PAID", amount: 100, mode: "wholesale" },
    { id: "o2", statusCode: "PARTIALLY_SHIPPED", status: "部分发货", paymentState: "PAID", amount: 200, mode: "wholesale" },
    { id: "o3", statusCode: "SHIPPED", status: "已发货", paymentState: "PAID", amount: 300, mode: "wholesale" },
  ];
  const summary = ordersPageModel.buildOrdersSummary(orders);
  assert.equal(summary.tabCounts.TO_SHIP, summary.pendingShipments);
  assert.equal(summary.pendingShipments, 2);

  const dashSummary = {
    scope: "platform",
    merchantId: "",
    window: "7d",
    generatedAt: "2026-12-08T00:00:00Z",
    pendingBankVouchers: 0,
    pendingPayments: 2,
    pendingRefunds: 3,
    pendingInvoices: 1,
  };
  const pendingCounts = workspaceDatasetsModel.computePlatformPendingCounts({
    dashboardSummary: dashSummary,
    enrichedMerchants: [],
    products: [],
    pendingOrderCount: 2,
    afterSalesList: [],
    isLive: true,
  });
  const dashVm = platformDashboardModel.buildPlatformDashboardViewModel({
    products: [],
    orders: [],
    merchants: [],
    afterSales: [],
    summary: dashSummary,
    access: {
      kind: "authenticated",
      scope: "platform",
      userId: "u_fin",
      platformRoles: ["FINANCE"],
      permissions: ["platform.payment.verify", "platform.reconciliation.read"],
      memberMerchantIds: [],
    },
    windowValue: "7d",
    isLive: true,
  });
  const financeTodo = dashVm.todoItems.find((item) => item.key === "finance");
  assert.equal(pendingCounts.finance, 6);
  assert.equal(financeTodo?.countLabel, "6");
  assert.equal(financeTodo?.subtitle, "水单 0 · 退款 3 · 开票 1");
  assert.equal(platformFinanceTodo.resolvePlatformFinanceQueueCount({ pendingBankVouchers: 4 }), 4);

  const pagedSrc = fs.readFileSync(
    new URL(
      "../../clients/admin-web/src/hooks/workspace/useWorkspacePagedResources.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(pagedSrc, /loadOrdersForWorkspace/);
});

test("Issue #334, #325, #331: Sticky nav tokens, custom unit dictionary persistence, and non-error approval reason styling", () => {
  const detailCss = fs.readFileSync(
    new URL(
      "../../clients/admin-web/src/styles/storefront/03-detail-and-shop.css",
      import.meta.url,
    ),
    "utf8",
  );
  const u1Css = fs.readFileSync(
    new URL(
      "../../clients/admin-web/src/styles/storefront/06-u1-matrix-and-toolbar.css",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(detailCss, /\.sf-subpage-nav\s*\{[\s\S]*position:\s*sticky;[\s\S]*--sf-header-height/);
  assert.match(u1Css, /\.sf-detail-page-nav\s*\{[\s\S]*position:\s*sticky;[\s\S]*--sf-header-height/);

  const prevStorage = globalThis.localStorage;
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  try {
    assert.ok(unitDictionary.EXTENDED_INDUSTRY_UNITS.includes("公斤"));
    assert.deepEqual(
      unitDictionary.saveRecentCustomUnit("箱", "wholesale", ["箱", "件"]),
      [],
      "built-in units should not duplicate into recent custom units",
    );
    const saved = unitDictionary.saveRecentCustomUnit("  平方米  ", "wholesale", ["箱", "件"]);
    assert.deepEqual(saved, ["平方米"]);
    assert.deepEqual(unitDictionary.readRecentCustomUnits("wholesale", ["箱", "件"]), ["平方米"]);
  } finally {
    globalThis.localStorage = prevStorage;
  }

  const baseLot = {
    lotId: "lot_1",
    listingId: "lst_1",
    stockId: "stk_1",
    merchantId: "m1",
    title: "实拍展示柜",
    category: "EQUIPMENT",
    saleMode: "PIECE",
    unitOrLotPriceCents: 10000,
    expiresAt: "2099-01-01T00:00:00Z",
    listingState: "PUBLISHED",
    reviewReason: "人工复核通过",
    version: 1,
    hasInventory: true,
    onHand: 5,
    reserved: 0,
    sold: 0,
    pieceUnit: "台",
    disclosure: { condition: "DISPLAY_SAMPLE", defects: "", images: [], handoverTerms: "", afterSalesTerms: "" },
    deliveryModes: ["SHIP"],
    mixedAssets: [],
    fulfillmentMode: "COMPANY_WAREHOUSE",
  };
  const publishedLotHtml = renderToStaticMarkup(
    React.createElement(ClearanceReviseSummarySection, {
      lot: baseLot,
      showStock: true,
      canReadInventory: true,
      isPublished: true,
      canEditFields: true,
      hasReserved: false,
      isSoldTakeAll: false,
      busy: false,
    }),
  );
  assert.ok(publishedLotHtml.includes("supplier-readonly-note"));
  assert.ok(publishedLotHtml.includes("审核说明：人工复核通过"));
  assert.ok(!publishedLotHtml.includes("supplier-inline-error"));

  const rejectedLotHtml = renderToStaticMarkup(
    React.createElement(ClearanceReviseSummarySection, {
      lot: { ...baseLot, listingState: "REJECTED", reviewReason: "请补拍铭牌" },
      showStock: true,
      canReadInventory: true,
      isPublished: false,
      canEditFields: true,
      hasReserved: false,
      isSoldTakeAll: false,
      busy: false,
    }),
  );
  assert.ok(rejectedLotHtml.includes("supplier-inline-error"));
  assert.ok(rejectedLotHtml.includes("审核说明：请补拍铭牌"));

  const baseOfferProduct = {
    id: "off_1",
    title: "不锈钢货架",
    mode: "wholesale",
    status: "PUBLISHED",
    merchantId: "m1",
    merchantName: "自营店",
    category: "HARDWARE",
    price: 100,
    stock: 20,
    sold: 0,
    updatedAt: "2026-12-08",
    cover: "架",
    accent: "blue",
    unit: "件",
    reason: "符合上架标准",
  };
  const sharedQuoteProps = {
    hasStockAccess: true,
    canReadInventory: true,
    suppliers: [],
    categoryLabel: "五金工程",
    canEdit: true,
    canClone: false,
    onCloneVariant: () => {},
    onClose: () => {},
    onSaved: () => {},
    onNotify: () => {},
  };
  const publishedOfferHtml = renderToStaticMarkup(
    React.createElement(QuoteEditor, {
      ...sharedQuoteProps,
      product: baseOfferProduct,
    }),
  );
  assert.ok(publishedOfferHtml.includes("supplier-readonly-note"));
  assert.ok(publishedOfferHtml.includes("审核说明：符合上架标准"));
  assert.ok(!publishedOfferHtml.includes("supplier-inline-error"));

  const rejectedOfferHtml = renderToStaticMarkup(
    React.createElement(QuoteEditor, {
      ...sharedQuoteProps,
      product: { ...baseOfferProduct, status: "REJECTED", reason: "补充质检照片" },
    }),
  );
  assert.ok(rejectedOfferHtml.includes("supplier-inline-error"));
  assert.ok(rejectedOfferHtml.includes("审核说明：补充质检照片"));
});
