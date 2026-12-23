const ui = require("../../utils/ui");
const brand = require("../../generated/brand");
const {
  createCatalogListHandlers,
  searchHandlers,
  loadCatalogPage,
} = require("../../utils/catalogPager");
const { api, run } = ui;
const SCENE = "CLEARANCE";

Page({
  ...createCatalogListHandlers(),
  ...searchHandlers,
  data: {
    scene: SCENE,
    rawItems: [],
    items: [],
    categories: [],
    names: {},
    category: "",
    saleMode: "",
    q: "",
    sortBy: "DEFAULT",
    onlyInStock: false,
    singleUnitOnly: false,
    inspectionOnly: false,
    searchFocused: false,
    searchHistory: [],
    cursor: "",
    loaded: false,
    sceneDisabled: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onLoad(o) {
    const init = { searchHistory: ui.getSearchHistory() };
    if (o && o.q) init.q = o.q;
    this.setData(init);
    this.search();
  },
  onShow() {
    this.setData({ searchHistory: ui.getSearchHistory() });
    ui.refreshCartBadge();
    const pending = wx.getStorageSync("market.pending.search");
    if (pending && pending.scene === SCENE) {
      wx.removeStorageSync("market.pending.search");
      this.setData({ q: pending.q || "" });
      this.search();
    }
  },
  pickSaleMode(e) {
    this.setData({ saleMode: e.currentTarget.dataset.mode || "" });
    return this.search();
  },
  load(cursor, opts) {
    const forceRefresh = Boolean(opts && opts.forceRefresh === true);
    return run(this, async () => {
      try {
        let activeCategory = this.data.category;
        if (!this.data.categories.length || (!cursor && forceRefresh)) {
          const categories = await api.request("/api/categories?scene=" + SCENE);
          const names = ui.categoryNames(categories);
          /** @type {Record<string, unknown>} */
          const catPatch = { categories, names };
          if (
            activeCategory &&
            Array.isArray(categories) &&
            !categories.some((c) => c && c.code === activeCategory)
          ) {
            activeCategory = "";
            catPatch.category = "";
          }
          this.setData(catPatch);
        }
        await loadCatalogPage(this, {
          scene: SCENE,
          q: this.data.q,
          category: activeCategory,
          saleMode: this.data.saleMode,
          sortBy: this.data.sortBy !== "DEFAULT" ? this.data.sortBy : "",
          inStockOnly: this.data.onlyInStock ? true : "",
          singleUnitOnly: this.data.singleUnitOnly ? true : "",
          inspectionOnly: this.data.inspectionOnly ? true : "",
          cursor,
        }, { sceneDisabled: false });
      } catch (err) {
        if (err && err.code === "SCENE_NOT_ENABLED") {
          this.setData({
            sceneDisabled: true,
            rawItems: [],
            items: [],
            cursor: "",
            loaded: true,
            error: "",
            errorRef: "",
            authState: "",
          });
          return;
        }
        throw err;
      }
    });
  },
  goWholesale() {
    ui.go("/pages/wholesale/index");
  },
  onShareAppMessage() {
    const q = String(this.data.q || "").trim();
    return {
      title: `${brand.brandName}企业清仓 · 整批买断与实拍验货`,
      path: q
        ? "/pages/clearance/index?q=" + encodeURIComponent(q)
        : "/pages/clearance/index",
    };
  },
  onShareTimeline() {
    const q = String(this.data.q || "").trim();
    return {
      title: `${brand.brandName}企业清仓 · 整批买断与实拍验货`,
      query: q ? "q=" + encodeURIComponent(q) : "",
    };
  },
});
