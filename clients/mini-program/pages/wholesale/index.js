const ui = require("../../utils/ui");
const { api, runQuery } = ui;
const SCENE = "WHOLESALE";

Page({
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
  onPullDownRefresh() {
    this.search().then(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },
  onReachBottom() {
    if (this.data.cursor) this.more();
  },
  applyView(rawList, extra) {
    const items = ui.filterAndSortListings(rawList, {
      sortBy: this.data.sortBy,
      onlyInStock: this.data.onlyInStock,
    });
    this.setData(Object.assign({ rawItems: rawList, items }, extra || {}));
  },
  onSearchFocus() {
    this.setData({ searchFocused: true });
  },
  onSearchBlur() {
    setTimeout(() => this.setData({ searchFocused: false }), 150);
  },
  input(e) {
    this.setData({ q: e.detail.value });
  },
  clearSearch() {
    this.setData({ q: "", searchFocused: false });
    return this.search();
  },
  pickHistory(e) {
    const kw = e.currentTarget.dataset.q || "";
    if (!kw) return Promise.resolve();
    this.setData({ q: kw, searchFocused: false });
    return this.search();
  },
  clearHistory() {
    this.setData({ searchHistory: ui.clearSearchHistory() });
  },
  pickCategory(e) {
    this.setData({ category: e.currentTarget.dataset.code || "" });
    return this.search();
  },
  resetSort() {
    if (this.data.sortBy === "DEFAULT") return;
    this.setData({ sortBy: "DEFAULT" });
    this.applyView(this.data.rawItems);
  },
  togglePriceSort() {
    const next =
      this.data.sortBy === "PRICE_ASC" ? "PRICE_DESC" : "PRICE_ASC";
    this.setData({ sortBy: next });
    this.applyView(this.data.rawItems);
  },
  toggleInStock() {
    const next = !this.data.onlyInStock;
    this.setData({ onlyInStock: next });
    const items = ui.filterAndSortListings(this.data.rawItems, {
      sortBy: this.data.sortBy,
      onlyInStock: next,
    });
    this.setData({ items });
  },
  search() {
    if (this.data.q && String(this.data.q).trim()) {
      this.setData({ searchHistory: ui.saveSearchHistory(this.data.q) });
    }
    this.setData({ rawItems: [], items: [], cursor: "" });
    return this.load("");
  },
  more() {
    return this.load(this.data.cursor);
  },
  load(cursor) {
    const queryQ = this.data.q;
    const queryCategory = this.data.category;
    return runQuery(
      this,
      async ({ isCurrent }) => {
        if (!this.data.categories.length) {
          const categories = await api.request("/api/categories?scene=" + SCENE);
          if (!isCurrent()) return;
          this.setData({ categories, names: ui.categoryNames(categories) });
        }
        const p = await api.request(
          "/api/catalog?" +
            ui.query({
              scene: SCENE,
              q: queryQ,
              category: queryCategory,
              cursor,
            }),
        );
        if (!isCurrent()) return;
        const nextRaw = (cursor ? this.data.rawItems : []).concat(
          (p.items || []).map((x) => ui.decorateListing(x, this.data.names)),
        );
        this.applyView(nextRaw, {
          cursor: p.nextCursor || "",
          loaded: true,
        });
      },
      { mode: cursor ? "append" : "replace", channel: "wholesale" },
    );
  },
  quickAction(e) {
    return ui.quickAddToCart(this, e);
  },
  openDetail(e) {
    ui.go(
      "/pages/detail/index?id=" +
        encodeURIComponent(e.currentTarget.dataset.id),
    );
  },
  openShop(e) {
    const merchantId =
      e.currentTarget.dataset.merchantId || e.currentTarget.dataset.id;
    ui.go("/pages/shop/index?merchantId=" + encodeURIComponent(merchantId));
  },
});
