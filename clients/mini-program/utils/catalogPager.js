/** @module catalogPager
 * Shared catalog page handlers. Pages own their request parameters and errors.
 */
const ui = require("./ui");

/**
 * Fetch a cursor page and reapply the current local filters to the combined rows.
 * @param {{data: {names: Record<string, string>, rawItems: ReturnType<typeof ui.decorateListing>[]},
 *   applyView(rows: ReturnType<typeof ui.decorateListing>[], patch: object): void}} page Mini-program page with an applyView handler.
 * @param {{cursor?: string, [key: string]: unknown}} params Catalog query, including the requested cursor.
 * @param {object} [extraPatch] Page-specific state to publish with the results.
 */
async function loadCatalogPage(page, params, extraPatch) {
  /** @type {{items: import("./catalog").CatalogListing[], nextCursor?: string}} */
  const result = await ui.api.request("/api/catalog?" + ui.query(params));
  const rows = (result.items || []).map((item) => ui.decorateListing(item, page.data.names));
  const rawItems = (params.cursor ? page.data.rawItems : []).concat(rows);
  page.applyView(rawItems, Object.assign({ cursor: result.nextCursor || "", loaded: true }, extraPatch));
}

/** @param {"reload"|"search"} [refreshMethod] Page entry point for pull-to-refresh. */
function createCatalogListHandlers(refreshMethod = "search") {
  return {
    onPullDownRefresh() {
      this[refreshMethod]().then(() => {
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
    more() {
      return this.load(this.data.cursor);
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
  };
}

const searchHandlers = {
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
  search() {
    if (this.data.q && String(this.data.q).trim()) {
      this.setData({ searchHistory: ui.saveSearchHistory(this.data.q) });
    }
    this.setData({ rawItems: [], items: [], cursor: "" });
    return this.load("");
  },
};

module.exports = { createCatalogListHandlers, searchHandlers, loadCatalogPage };
