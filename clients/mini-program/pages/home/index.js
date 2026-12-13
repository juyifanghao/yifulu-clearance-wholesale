const ui = require("../../utils/ui");
const {
  createCatalogListHandlers,
  searchHandlers,
  loadCatalogPage,
} = require("../../utils/catalogPager");
const { api, run } = ui;

Page({
  ...createCatalogListHandlers(),
  ...searchHandlers,
  data: {
    rawItems: [],
    items: [],
    categories: [],
    names: {},
    scene: "",
    category: "",
    q: "",
    sortBy: "DEFAULT",
    onlyInStock: false,
    singleUnitOnly: false,
    sampleOnly: false,
    mixedBatchOnly: false,
    inspectionOnly: false,
    searchFocused: false,
    searchHistory: [],
    cursor: "",
    loaded: false,
    clearanceEnabled: true,
    healthChecked: false,
    loggedIn: false,
    userId: "",
    accountText: "",
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onLoad() {
    this.setData({ searchHistory: ui.getSearchHistory() });
    this.search();
  },
  onShow() {
    const s = api.session();
    const uid = (s && s.userId) || "";
    this.setData({
      loggedIn: !!s,
      userId: uid,
      accountText: uid ? ui.accountLabel(uid) : "",
      searchHistory: ui.getSearchHistory(),
    });
    ui.refreshCartBadge();
  },
  pickScene(e) {
    this.setData({ scene: e.currentTarget.dataset.scene || "" });
    return this.search();
  },
  load(cursor) {
    return run(this, async () => {
      if (!this.data.healthChecked) {
        const h = await Promise.resolve()
          .then(() => api.request("/api/health"))
          .catch(() => null);
        if (h && Array.isArray(h.enabledScenes)) {
          try {
            wx.setStorageSync("market.enabledScenes", h.enabledScenes);
          } catch (ignored) {}
        }
        const clearanceEnabled =
          !h ||
          !Array.isArray(h.enabledScenes) ||
          h.enabledScenes.includes("CLEARANCE");
        const patch = { healthChecked: true, clearanceEnabled };
        if (!clearanceEnabled && this.data.scene === "CLEARANCE") {
          patch.scene = "";
        }
        if (!clearanceEnabled && this.data.inspectionOnly) {
          patch.inspectionOnly = false;
        }
        this.setData(patch);
      }
      if (!this.data.categories.length) {
        const categories = await api.request("/api/categories");
        this.setData({ categories, names: ui.categoryNames(categories) });
      }
      const effectiveScene =
        !this.data.clearanceEnabled && this.data.scene === "CLEARANCE"
          ? ""
          : this.data.scene;
      await loadCatalogPage(this, {
        scene: effectiveScene,
        q: this.data.q,
        category: this.data.category,
        sortBy: this.data.sortBy !== "DEFAULT" ? this.data.sortBy : "",
        inStockOnly: this.data.onlyInStock ? true : "",
        singleUnitOnly: this.data.singleUnitOnly ? true : "",
        sampleOnly: this.data.sampleOnly ? true : "",
        mixedBatchOnly: this.data.mixedBatchOnly ? true : "",
        inspectionOnly:
          this.data.clearanceEnabled && this.data.inspectionOnly ? true : "",
        cursor,
      });
    });
  },
  openClearance() {
    if (this.data.q) {
      wx.setStorageSync("market.pending.search", {
        scene: "CLEARANCE",
        q: this.data.q,
      });
    }
    ui.go("/pages/clearance/index");
  },
  openWholesale() {
    if (this.data.q) {
      wx.setStorageSync("market.pending.search", {
        scene: "WHOLESALE",
        q: this.data.q,
      });
    }
    ui.go("/pages/wholesale/index");
  },
});
