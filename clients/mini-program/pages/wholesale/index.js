const ui = require("../../utils/ui");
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
  load(cursor) {
    return run(this, async () => {
      if (!this.data.categories.length) {
        const categories = await api.request("/api/categories?scene=" + SCENE);
        this.setData({ categories, names: ui.categoryNames(categories) });
      }
      await loadCatalogPage(this, {
        scene: SCENE,
        q: this.data.q,
        category: this.data.category,
        sortBy: this.data.sortBy !== "DEFAULT" ? this.data.sortBy : "",
        inStockOnly: this.data.onlyInStock ? true : "",
        singleUnitOnly: this.data.singleUnitOnly ? true : "",
        sampleOnly: this.data.sampleOnly ? true : "",
        mixedBatchOnly: this.data.mixedBatchOnly ? true : "",
        cursor,
      });
    });
  },
});
