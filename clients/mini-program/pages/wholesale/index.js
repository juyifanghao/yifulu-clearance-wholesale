const ui = require("../../utils/ui");
const brand = require("../../generated/brand");
const {
  createCatalogListHandlers,
  searchHandlers,
  loadCatalogPage,
} = require("../../utils/catalogPager");
const { api, run } = ui;
const SCENE = "WHOLESALE";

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
    q: "",
    sortBy: "DEFAULT",
    onlyInStock: false,
    singleUnitOnly: false,
    sampleOnly: false,
    mixedBatchOnly: false,
    searchFocused: false,
    searchHistory: [],
    cursor: "",
    loaded: false,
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
  load(cursor, opts) {
    const forceRefresh = Boolean(opts && opts.forceRefresh === true);
    return run(this, async () => {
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
        sortBy: this.data.sortBy !== "DEFAULT" ? this.data.sortBy : "",
        inStockOnly: this.data.onlyInStock ? true : "",
        singleUnitOnly: this.data.singleUnitOnly ? true : "",
        sampleOnly: this.data.sampleOnly ? true : "",
        mixedBatchOnly: this.data.mixedBatchOnly ? true : "",
        cursor,
      });
    });
  },
  onShareAppMessage() {
    const q = String(this.data.q || "").trim();
    return {
      title: `${brand.brandName}源头批发 · 阶梯透明价与同店混批`,
      path: q
        ? "/pages/wholesale/index?q=" + encodeURIComponent(q)
        : "/pages/wholesale/index",
    };
  },
  onShareTimeline() {
    const q = String(this.data.q || "").trim();
    return {
      title: `${brand.brandName}源头批发 · 阶梯透明价与同店混批`,
      query: q ? "q=" + encodeURIComponent(q) : "",
    };
  },
});
