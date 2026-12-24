const api = require("./api");
const routes = require("./routes");
const format = require("./format");
const catalog = require("./catalog");
const cartBadge = require("./cartBadge");
const storage = require("./storage");

function form(e) {
  return { [e.currentTarget.dataset.field]: e.detail.value };
}
/* 统一处理忙碌态与错误态。主文案为可读中文，errorRef 保留在数据态供自动化契约断言。 */
async function run(page, work) {
  if (page.data.busy) return;
  page.setData({ busy: true, error: "", errorRef: "", authState: "" });
  try {
    return await work();
  } catch (e) {
    page.setData({
      error: e.message || e.errMsg || "操作失败",
      errorRef: e.ref || "",
      authState: e.loginRequired
        ? "LOGIN_REQUIRED"
        : e.forbidden
          ? "FORBIDDEN"
          : "",
    });
  } finally {
    page.setData({ busy: false });
  }
}

function go(targetUrl, options) {
  if (api && typeof api.go === "function") {
    return api.go(targetUrl, options);
  }
  const normalized = routes.normalizeRoute(targetUrl);
  const clean = normalized.split("?")[0];
  const tabs = (api && api.TAB_PAGES) || routes.TAB_PAGES;
  if (tabs.includes(clean) && typeof wx.switchTab === "function") {
    return wx.switchTab({ url: clean });
  }
  if (options && options.redirect && typeof wx.redirectTo === "function") {
    return wx.redirectTo({ url: normalized });
  }
  return wx.navigateTo({ url: normalized });
}

function quickAddToCart(page, e) {
  return cartBadge.quickAddToCart(page, e, run, go);
}

module.exports = {
  money: format.money,
  priceParts: format.priceParts,
  shortId: format.shortId,
  accountLabel: format.accountLabel,
  humanizeExplain: format.humanizeExplain,
  form,
  run,
  state: format.state,
  orderStateText: format.orderStateText,
  api,
  routes,
  normalizeRoute: routes.normalizeRoute,
  setTabIntent: routes.setTabIntent,
  consumeTabIntent: routes.consumeTabIntent,
  resolveFallbackProductImage: routes.resolveFallbackProductImage,
  go,
  label: format.label,
  mediaUrl: format.mediaUrl,
  images: format.images,
  snapshotImageId: format.snapshotImageId,
  snapshotThumb: format.snapshotThumb,
  prefetchOrderMedia: format.prefetchOrderMedia,
  fallbackOrderThumb: format.fallbackOrderThumb,
  sortPickupPoints: format.sortPickupPoints,
  specText: catalog.specText,
  matchedTier: catalog.matchedTier,
  decorateListing: catalog.decorateListing,
  filterAndSortListings: catalog.filterAndSortListings,
  isTechnicalCategoryCode: catalog.isTechnicalCategoryCode,
  resolveCategoryText: catalog.resolveCategoryText,
  resolveShopCategories: catalog.resolveShopCategories,
  categoryNames: catalog.categoryNames,
  query: format.query,
  specModel: catalog.specModel,
  stepQuantity: catalog.stepQuantity,
  quantityHint: catalog.quantityHint,
  timeText: format.timeText,
  getCartBadgeCount: cartBadge.getCartBadgeCount,
  syncCartBadge: cartBadge.syncCartBadge,
  refreshCartBadge: cartBadge.refreshCartBadge,
  quickAddToCart,
  getSearchHistory: storage.getSearchHistory,
  saveSearchHistory: storage.saveSearchHistory,
  clearSearchHistory: storage.clearSearchHistory,
  copyText: storage.copyText,
};
