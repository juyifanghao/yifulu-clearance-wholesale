"use strict";
/**
 * 视觉基线场景清单（覆盖 PC 商城、商家工作台、代发供应商门户、平台后台）。
 *
 * 覆盖维度：
 * - PC 商城（/console/）：1440×900、1280×800、390×844（免登录首页、批发/清仓商品列表、空/加载/出错态、商品详情、店铺页、进货车有数据/空态、结算弹窗、买家中心有数据/未登录态）
 * - 商家工作台（#merchant）：1440×900、1280×800（看板、商品报价、清仓批次、询价、发货、售后、库存、供应商、权限、店铺设置 + 空/加载/出错/无权限态）
 * - 代发供应商门户（#supplier）：1440×900、1280×800（有数据、空数据、加载中、出错态）
 * - 平台后台（#platform）：1440×900、1280×800（看板、商家、类目与商品、清仓审核、批发审核、订单、售后、权限、财务、设置 + 库存/财务无权限态、空/加载/出错/未登录态）
 */

const { normalizeApiResponseJson } = require("./server-harness.cjs");

const DESKTOP_VIEWPORTS = [
  { name: "1440x900", width: 1440, height: 900 },
  { name: "1280x800", width: 1280, height: 800 },
];

const STOREFRONT_VIEWPORTS = [
  ...DESKTOP_VIEWPORTS,
  { name: "390x844", width: 390, height: 844 },
];

const JSON_EMPTY_PAGE = JSON.stringify({
  data: { items: [], nextCursor: null },
});

const JSON_EMPTY_CART = JSON.stringify({
  data: {
    id: "cart_visual_empty",
    version: 1,
    ownerId: "usr_visual_buyer",
    items: [],
    merchantGroups: [],
  },
});

const JSON_SERVER_ERROR = JSON.stringify({
  code: "INTERNAL_ERROR",
  message: "视觉基线模拟服务异常（500）",
});

function routeEmptyCart(page) {
  return page.route("**/api/cart*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON_EMPTY_CART,
    }),
  );
}

/**
 * 限制平台系统设置页审计日志仅展示前 maxItems 条，保留“加载更多”按钮与真实布局，
 * 避免整页 100 条日志拉长至 8000px 稀释比例门禁与虚增截图体积。
 */
function routeLimitAuditLogs(page, maxItems = 10, fixture = null) {
  return page.route(/\/api\/query\b/, async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.searchParams.get("view") !== "audit") {
      await route.fallback();
      return;
    }
    const response = await route.fetch();
    let json = await response.json().catch(() => null);
    if (json && typeof json === "object" && fixture) {
      json = normalizeApiResponseJson(json, {
        apiReverseShiftMs: Number(fixture.apiReverseShiftMs || 0),
        paidByDayShiftDays: Number(fixture.paidByDayShiftDays || 0),
      });
    }
    if (json && json.data && Array.isArray(json.data.items) && json.data.items.length > maxItems) {
      json.data.items = json.data.items.slice(0, maxItems);
      if (!json.data.nextCursor) {
        json.data.nextCursor = "visual-baseline-truncated";
      }
      await route.fulfill({
        status: response.status(),
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(json),
      });
      return;
    }
    if (json && typeof json === "object") {
      await route.fulfill({
        status: response.status(),
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(json),
      });
      return;
    }
    await route.fulfill({ response });
  });
}

function routeEmptyQuery(page) {
  return page.route("**/api/query*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON_EMPTY_PAGE,
    }),
  );
}

function routeEmptyCatalog(page) {
  return page.route("**/api/catalog*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON_EMPTY_PAGE,
    }),
  );
}

function routeErrorCatalog(page) {
  return page.route("**/api/catalog*", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json; charset=utf-8",
      body: JSON_SERVER_ERROR,
    }),
  );
}

function routeHangCatalog(page) {
  return page.route("**/api/catalog*", () => {
    // 故意不 fulfill，保持加载中状态以便稳定截屏
  });
}

function routeErrorBackoffice(page) {
  return page.route(/\/api\/(?:query|dashboard)(?:\?|$)/, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json; charset=utf-8",
      body: JSON_SERVER_ERROR,
    }),
  );
}

function routeHangBackoffice(page) {
  return page.route(/\/api\/(?:query|dashboard)(?:\?|$)/, () => {
    // 故意挂起请求以固定渲染加载态
  });
}

function buildScenarios(fixture) {
  const { productListingId, selfMerchantId } = fixture.ids;

  return [
    // ==================== 一、PC 买家商城 (/console/) ====================
    {
      id: "sf-home-data",
      workspace: "storefront",
      page: "home",
      state: "data",
      description: "PC 商城免登录首页（全部货源）",
      role: null,
      hash: "#market",
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".sf-product-card",
    },
    {
      id: "sf-catalog-wholesale",
      workspace: "storefront",
      page: "catalog-wholesale",
      state: "data",
      description: "PC 商城商品列表（源头批发）",
      role: null,
      hash: "#market",
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".sf-product-card",
      async interact(page) {
        await page
          .locator('.sf-search-tabs button[role="tab"]', { hasText: "源头批发" })
          .click();
        await page.locator(".sf-product-card").first().waitFor({ state: "visible" });
      },
    },
    {
      id: "sf-catalog-clearance",
      workspace: "storefront",
      page: "catalog-clearance",
      state: "data",
      description: "PC 商城商品列表（清仓捡漏）",
      role: null,
      hash: "#market",
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".sf-product-card",
      async interact(page) {
        await page
          .locator('.sf-search-tabs button[role="tab"]', { hasText: "清仓捡漏" })
          .click();
        await page.locator(".sf-product-card").first().waitFor({ state: "visible" });
      },
    },
    {
      id: "sf-catalog-empty",
      workspace: "storefront",
      page: "catalog",
      state: "empty",
      description: "PC 商城商品列表（空数据态）",
      role: null,
      hash: "#market",
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: true,
      setupRoutes: routeEmptyCatalog,
      waitForSelector: ".sf-state-box",
    },
    {
      id: "sf-catalog-loading",
      workspace: "storefront",
      page: "catalog",
      state: "loading",
      description: "PC 商城商品列表（加载中态）",
      role: null,
      hash: "#market",
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: false,
      isLoadingState: true,
      setupRoutes: routeHangCatalog,
      waitForSelector: ".sf-skeleton-card, .sf-spinner",
    },
    {
      id: "sf-catalog-error",
      workspace: "storefront",
      page: "catalog",
      state: "error",
      description: "PC 商城商品列表（出错态）",
      role: null,
      hash: "#market",
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: true,
      setupRoutes: routeErrorCatalog,
      waitForSelector: ".sf-state-error",
    },
    {
      id: "sf-product-detail",
      workspace: "storefront",
      page: "product-detail",
      state: "data",
      description: "PC 商城商品详情页（多规格批发商品）",
      role: null,
      hash: `#market/product/${encodeURIComponent(productListingId)}`,
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".sf-detail-card",
    },
    {
      id: "sf-shop",
      workspace: "storefront",
      page: "shop",
      state: "data",
      description: "PC 商城店铺主页（自营店含直营自提门店）",
      role: null,
      hash: `#market/shop/${encodeURIComponent(selfMerchantId)}`,
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".sf-product-card",
    },
    {
      id: "sf-cart-data",
      workspace: "storefront",
      page: "cart",
      state: "data",
      description: "PC 商城进货车抽屉（有数据态）",
      role: "buyerPersonal",
      hash: "#market",
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: false,
      waitForSelector: ".sf-cart-trigger",
      async interact(page) {
        await page.locator(".sf-cart-trigger").click();
        await page.locator(".sf-cart-group-card").first().waitFor({ state: "visible" });
      },
    },
    {
      id: "sf-cart-empty",
      workspace: "storefront",
      page: "cart",
      state: "empty",
      description: "PC 商城进货车抽屉（已登录空进货单态）",
      role: "buyerPersonal",
      hash: "#market",
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: false,
      setupRoutes: routeEmptyCart,
      waitForSelector: ".sf-cart-trigger",
      async interact(page) {
        await page.locator(".sf-cart-trigger").click();
        await page
          .locator(".sf-cart-drawer h3", { hasText: "进货单还是空的" })
          .waitFor({ state: "visible" });
      },
    },
    {
      id: "sf-cart-unauth",
      workspace: "storefront",
      page: "cart",
      state: "unauthenticated",
      description: "PC 商城进货车抽屉（未登录引导态）",
      role: null,
      hash: "#market",
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: false,
      waitForSelector: ".sf-cart-trigger",
      async interact(page) {
        await page.locator(".sf-cart-trigger").click();
        await page
          .locator(".sf-cart-drawer h3", { hasText: "登录后同步您的专属进货单" })
          .waitFor({ state: "visible" });
      },
    },
    {
      id: "sf-buyer-center-data",
      workspace: "storefront",
      page: "buyer-center",
      state: "data",
      description: "PC 商城买家采购中心（订单有数据态）",
      role: "buyerShop",
      hash: "#market/buyer/orders",
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".sf-order-card",
    },
    {
      id: "sf-buyer-center-unauth",
      workspace: "storefront",
      page: "buyer-center",
      state: "forbidden",
      description: "PC 商城买家采购中心（未登录无权限占位态）",
      role: null,
      hash: "#market/buyer/orders",
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: false,
      waitForSelector: ".sf-state-box",
    },

    // ==================== 二、商家工作台 (#merchant) ====================
    {
      id: "merchant-dashboard-data",
      workspace: "merchant",
      page: "dashboard",
      state: "data",
      description: "商家工作台 - 经营看板",
      role: "sellerSelf",
      hash: "#merchant/dashboard",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".supplier-dashboard-page .dashboard-action-stats",
    },
    {
      id: "merchant-products-data",
      workspace: "merchant",
      page: "products",
      state: "data",
      description: "商家工作台 - 商品与报价",
      role: "sellerSelf",
      hash: "#merchant/products",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".offers-page .supplier-table-row",
    },
    {
      id: "merchant-clearance-data",
      workspace: "merchant",
      page: "clearance",
      state: "data",
      description: "商家工作台 - 清仓批次",
      role: "sellerSelf",
      hash: "#merchant/clearance",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".clearance-lots-page .supplier-table-row",
    },
    {
      id: "merchant-quotes-data",
      workspace: "merchant",
      page: "quotes",
      state: "data",
      description: "商家工作台 - 客户询盘",
      role: "sellerSelf",
      hash: "#merchant/quotes",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".inquiries-page .inquiry-workspace",
    },
    {
      id: "merchant-orders-data",
      workspace: "merchant",
      page: "orders",
      state: "data",
      description: "商家工作台 - 订单发货",
      role: "sellerSelf",
      hash: "#merchant/orders",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".shipping-page .supplier-table-row",
    },
    {
      id: "merchant-aftersales-data",
      workspace: "merchant",
      page: "aftersales",
      state: "data",
      description: "商家工作台 - 售后服务（工厂商家实有售后工单）",
      role: "sellerFactory",
      hash: "#merchant/aftersales",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".merchant-aftersales-page .supplier-table-row",
    },
    {
      id: "merchant-inventory-data",
      workspace: "merchant",
      page: "inventory",
      state: "data",
      description: "商家工作台 - 库存与预警",
      role: "sellerSelf",
      hash: "#merchant/inventory",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".inventory-table .data-tr",
    },
    {
      id: "merchant-suppliers-data",
      workspace: "merchant",
      page: "suppliers",
      state: "data",
      description: "商家工作台 - 代发与对账（供应商）",
      role: "sellerSelf",
      hash: "#merchant/suppliers",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".suppliers-manage-page .supplier-table-row",
    },
    {
      id: "merchant-permissions-data",
      workspace: "merchant",
      page: "permissions",
      state: "data",
      description: "商家工作台 - 成员与权限（含已授权员工绑定）",
      role: "sellerSelf",
      hash: "#merchant/permissions",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".role-bindings-table .data-tr",
    },
    {
      id: "merchant-settings-data",
      workspace: "merchant",
      page: "settings",
      state: "data",
      description: "商家工作台 - 店铺与门店设置",
      role: "sellerSelf",
      hash: "#merchant/settings",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".store-settings-page",
    },
    {
      id: "merchant-products-empty",
      workspace: "merchant",
      page: "products",
      state: "empty",
      description: "商家工作台 - 商品与报价（空数据态）",
      role: "sellerSelf",
      hash: "#merchant/products",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      setupRoutes: routeEmptyQuery,
      waitForSelector: ".offers-page .empty-state",
    },
    {
      id: "merchant-products-loading",
      workspace: "merchant",
      page: "products",
      state: "loading",
      description: "商家工作台 - 商品与报价骨架屏加载态",
      role: "sellerSelf",
      hash: "#merchant/dashboard",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: false,
      isLoadingAfterInteract: true,
      waitForSelector: ".supplier-dashboard-page .dashboard-action-stats",
      async interact(page) {
        await page.route(/\/api\/query\b/, async (route) => {
          const reqUrl = new URL(route.request().url());
          if (reqUrl.searchParams.get("view") === "listings") {
            return;
          }
          await route.fallback();
        });
        await page.evaluate(() => {
          window.location.hash = "#merchant/products";
        });
        await page
          .locator(".offers-page .supplier-table-skeleton")
          .first()
          .waitFor({ state: "visible", timeout: 15000 });
      },
    },
    {
      id: "merchant-dashboard-error",
      workspace: "merchant",
      page: "dashboard",
      state: "error",
      description: "商家工作台 - 数据加载异常出错态",
      role: "sellerSelf",
      hash: "#merchant/dashboard",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      setupRoutes: routeErrorBackoffice,
      waitForSelector: ".query-error-banner",
    },
    {
      id: "merchant-onboarding-guard",
      workspace: "merchant",
      page: "onboarding-guard",
      state: "forbidden",
      description: "商家工作台 - 无商家权限买家访问入驻引导态",
      role: "buyerPersonal",
      hash: "#merchant",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".sf-standalone-onboarding",
    },

    // ==================== 三、代发供应商门户 (#supplier) ====================
    {
      id: "supplier-portal-data",
      workspace: "supplier",
      page: "portal",
      state: "data",
      description: "代发供应商门户 - 待处理派单（有数据态）",
      role: "supplier",
      hash: "#supplier",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".supplier-table-card .supplier-table-row",
    },
    {
      id: "supplier-portal-empty",
      workspace: "supplier",
      page: "portal",
      state: "empty",
      description: "代发供应商门户 - 空数据态",
      role: "supplier",
      hash: "#supplier",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      setupRoutes: routeEmptyQuery,
      waitForSelector: ".supplier-table-card .empty-state",
    },
    {
      id: "supplier-portal-loading",
      workspace: "supplier",
      page: "portal",
      state: "loading",
      description: "代发供应商门户 - 表格骨架屏加载态",
      role: "supplier",
      hash: "#supplier",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: false,
      isLoadingState: true,
      setupRoutes: routeHangBackoffice,
      waitForSelector: ".supplier-table-skeleton",
    },
    {
      id: "supplier-portal-error",
      workspace: "supplier",
      page: "portal",
      state: "error",
      description: "代发供应商门户 - 数据加载出错态",
      role: "supplier",
      hash: "#supplier",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      setupRoutes: routeErrorBackoffice,
      waitForSelector: ".query-error-banner",
    },

    // ==================== 四、平台运营后台 (#platform) ====================
    {
      id: "platform-dashboard-data",
      workspace: "platform",
      page: "dashboard",
      state: "data",
      description: "平台后台 - 经营概览看板",
      role: "admin",
      hash: "#platform/dashboard",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".mini-order-table .table-row",
    },
    {
      id: "platform-merchants-data",
      workspace: "platform",
      page: "merchants",
      state: "data",
      description: "平台后台 - 商家管理",
      role: "admin",
      hash: "#platform/merchants",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".merchants-table .data-tr",
    },
    {
      id: "platform-products-data",
      workspace: "platform",
      page: "products",
      state: "data",
      description: "平台后台 - 类目与商品",
      role: "admin",
      hash: "#platform/products",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".product-table .data-tr",
    },
    {
      id: "platform-clearance-data",
      workspace: "platform",
      page: "clearance",
      state: "data",
      description: "平台后台 - 企业清仓审核",
      role: "admin",
      hash: "#platform/clearance",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".product-table .data-tr",
    },
    {
      id: "platform-wholesale-data",
      workspace: "platform",
      page: "wholesale",
      state: "data",
      description: "平台后台 - 批发商品审核",
      role: "admin",
      hash: "#platform/wholesale",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".product-table .data-tr",
    },
    {
      id: "platform-orders-data",
      workspace: "platform",
      page: "orders",
      state: "data",
      description: "平台后台 - 订单监管",
      role: "admin",
      hash: "#platform/orders",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".orders-table .data-tr",
    },
    {
      id: "platform-aftersales-data",
      workspace: "platform",
      page: "aftersales",
      state: "data",
      description: "平台后台 - 售后与纠纷",
      role: "admin",
      hash: "#platform/aftersales",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".aftersales-table .data-tr",
    },
    {
      id: "platform-inventory-forbidden",
      workspace: "platform",
      page: "inventory",
      state: "forbidden",
      description: "平台后台 - 库存模块（未授予平台侧访问权限的占位态）",
      role: "admin",
      hash: "#platform/inventory",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".empty-state",
    },
    {
      id: "platform-permissions-data",
      workspace: "platform",
      page: "permissions",
      state: "data",
      description: "平台后台 - 角色与权限",
      role: "admin",
      hash: "#platform/permissions",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".role-bindings-table .data-tr",
    },
    {
      id: "platform-finance-data",
      workspace: "platform",
      page: "finance",
      state: "data",
      description: "平台后台 - 财务与对账",
      role: "admin",
      hash: "#platform/finance",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".finance-payments-table .data-tr, .table-card .data-table .data-tr",
    },
    {
      id: "platform-settings-data",
      workspace: "platform",
      page: "settings",
      state: "data",
      description: "平台后台 - 系统设置（前 10 条审计日志定长视口）",
      role: "admin",
      hash: "#platform/settings",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      setupRoutes: (page, fx) => routeLimitAuditLogs(page, 10, fx),
      waitForSelector: ".audit-log-table .data-tr",
    },
    {
      id: "platform-finance-forbidden",
      workspace: "platform",
      page: "finance",
      state: "forbidden",
      description: "平台后台 - 财务模块（客服角色无权限态）",
      role: "support",
      hash: "#platform/finance",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".empty-state",
    },
    {
      id: "platform-orders-empty",
      workspace: "platform",
      page: "orders",
      state: "empty",
      description: "平台后台 - 订单监管（空数据态）",
      role: "admin",
      hash: "#platform/orders",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      setupRoutes: routeEmptyQuery,
      waitForSelector: ".empty-state",
    },
    {
      id: "platform-settings-loading",
      workspace: "platform",
      page: "settings",
      state: "loading",
      description: "平台后台 - 系统设置页内加载中态",
      role: "admin",
      hash: "#platform/dashboard",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: false,
      isLoadingAfterInteract: true,
      waitForSelector: ".mini-order-table .table-row",
      async interact(page) {
        await page.route("**/api/health*", () => {});
        await page.route("**/api/admin/pii-encryption-status*", () => {});
        await page.route(/\/api\/query\b/, async (route) => {
          const reqUrl = new URL(route.request().url());
          if (reqUrl.searchParams.get("view") === "audit") {
            return;
          }
          await route.fallback();
        });
        await page.evaluate(() => {
          window.location.hash = "#platform/settings";
        });
        await page
          .locator(".list-page .empty-state", { hasText: "正在读取操作日志" })
          .waitFor({ state: "visible", timeout: 15000 });
      },
    },
    {
      id: "platform-workspace-loading",
      workspace: "platform",
      page: "workspace",
      state: "loading",
      description: "平台后台 - 工作台全局初始化加载态（WorkspaceLoadingFallback）",
      role: "admin",
      hash: "#platform/dashboard",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: false,
      isLoadingState: true,
      setupRoutes: routeHangBackoffice,
      waitForSelector: ".live-loading",
    },
    {
      id: "platform-dashboard-error",
      workspace: "platform",
      page: "dashboard",
      state: "error",
      description: "平台后台 - 数据加载异常出错态",
      role: "admin",
      hash: "#platform/dashboard",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      setupRoutes: routeErrorBackoffice,
      waitForSelector: ".query-error-banner",
    },
    {
      id: "platform-login",
      workspace: "platform",
      page: "login",
      state: "unauthenticated",
      description: "平台后台 - 未登录门禁页",
      role: null,
      hash: "#platform",
      viewports: DESKTOP_VIEWPORTS,
      fullPage: true,
      waitForSelector: ".sf-standalone-auth",
    },

    // ==================== 五、含服务端写预览的场景（置于末尾，避免影响前序审计日志列表） ====================
    {
      id: "sf-checkout",
      workspace: "storefront",
      page: "checkout",
      state: "data",
      description: "PC 商城结算弹窗（从进货车发起预览结算）",
      role: "buyerPersonal",
      hash: "#market",
      viewports: STOREFRONT_VIEWPORTS,
      fullPage: false,
      waitForSelector: ".sf-cart-trigger",
      async interact(page) {
        await page.locator(".sf-cart-trigger").click();
        await page.locator(".sf-cart-group-card").first().waitFor({ state: "visible" });
        const checkoutBtn = page
          .locator(".sf-cart-group-foot .sf-btn-primary:not([disabled])")
          .first();
        await checkoutBtn.waitFor({ state: "visible" });
        await checkoutBtn.click();
        await page.locator(".sf-checkout-modal").waitFor({ state: "visible" });
      },
    },
  ];
}

module.exports = {
  DESKTOP_VIEWPORTS,
  STOREFRONT_VIEWPORTS,
  buildScenarios,
};
