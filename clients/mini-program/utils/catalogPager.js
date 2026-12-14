/** @module catalogPager
 * Shared catalog page handlers. Pages own their request parameters and errors.
 */
const ui = require("./ui");

/**
 * Fetch a cursor page with server-side sort/stock/capability parameters and decorate combined rows.
 * @param {{data: {names: Record<string, string>, rawItems: ReturnType<typeof ui.decorateListing>[], sortBy?: string, onlyInStock?: boolean, singleUnitOnly?: boolean, sampleOnly?: boolean, mixedBatchOnly?: boolean, inspectionOnly?: boolean},
 *   applyView(rows: ReturnType<typeof ui.decorateListing>[], patch: object): void}} page Mini-program page with an applyView handler.
 * @param {{cursor?: string, sortBy?: string, inStockOnly?: boolean | string, singleUnitOnly?: boolean | string, sampleOnly?: boolean | string, mixedBatchOnly?: boolean | string, inspectionOnly?: boolean | string, [key: string]: unknown}} params Catalog query, including the requested cursor.
 * @param {object} [extraPatch] Page-specific state to publish with the results.
 */
async function loadCatalogPage(page, params, extraPatch) {
  const queryParams = Object.assign({}, params);
  const activeSort =
    queryParams.sortBy !== undefined
      ? queryParams.sortBy
      : page && page.data && page.data.sortBy;
  const activeInStock =
    queryParams.inStockOnly !== undefined
      ? queryParams.inStockOnly === true || queryParams.inStockOnly === "true"
      : Boolean(page && page.data && page.data.onlyInStock);
  const resolveBoolParam = (paramKey, dataKey) =>
    queryParams[paramKey] !== undefined
      ? queryParams[paramKey] === true || queryParams[paramKey] === "true"
      : Boolean(page && page.data && page.data[dataKey]);
  const activeSingleUnit = resolveBoolParam("singleUnitOnly", "singleUnitOnly");
  const activeSample = resolveBoolParam("sampleOnly", "sampleOnly");
  const activeMixedBatch = resolveBoolParam("mixedBatchOnly", "mixedBatchOnly");
  const activeInspection = resolveBoolParam("inspectionOnly", "inspectionOnly");
  if (activeSort && activeSort !== "DEFAULT") {
    queryParams.sortBy = activeSort;
  } else {
    delete queryParams.sortBy;
  }
  if (activeInStock) {
    queryParams.inStockOnly = true;
  } else {
    delete queryParams.inStockOnly;
  }
  if (activeSingleUnit) {
    queryParams.singleUnitOnly = true;
  } else {
    delete queryParams.singleUnitOnly;
  }
  if (activeSample) {
    queryParams.sampleOnly = true;
  } else {
    delete queryParams.sampleOnly;
  }
  if (activeMixedBatch) {
    queryParams.mixedBatchOnly = true;
  } else {
    delete queryParams.mixedBatchOnly;
  }
  if (activeInspection) {
    queryParams.inspectionOnly = true;
  } else {
    delete queryParams.inspectionOnly;
  }
  /** @type {{items: import("./catalog").CatalogListing[], nextCursor?: string}} */
  const result = await ui.api.request("/api/catalog?" + ui.query(queryParams));
  const rows = (result.items || []).map((item) =>
    ui.decorateListing(item, page.data.names),
  );
  const rawItems = (params && params.cursor ? page.data.rawItems : []).concat(
    rows,
  );
  page.applyView(
    rawItems,
    Object.assign({ cursor: result.nextCursor || "", loaded: true }, extraPatch),
  );
}

/** @param {"reload"|"search"} [refreshMethod] Page entry point for pull-to-refresh. */
function createCatalogListHandlers(refreshMethod = "search") {
  return {
    onPullDownRefresh() {
      return Promise.resolve(this[refreshMethod]({ forceRefresh: true })).finally(() => {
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
        singleUnitOnly: this.data.singleUnitOnly,
        sampleOnly: this.data.sampleOnly,
        mixedBatchOnly: this.data.mixedBatchOnly,
        inspectionOnly: this.data.inspectionOnly,
      });
      this.setData(Object.assign({ rawItems: rawList, items }, extra || {}));
    },
    resetSort() {
      if (this.data.sortBy === "DEFAULT") return Promise.resolve();
      this.setData({
        sortBy: "DEFAULT",
        rawItems: [],
        items: [],
        cursor: "",
      });
      return this.load("");
    },
    togglePriceSort() {
      const next =
        this.data.sortBy === "PRICE_ASC" ? "PRICE_DESC" : "PRICE_ASC";
      this.setData({
        sortBy: next,
        rawItems: [],
        items: [],
        cursor: "",
      });
      return this.load("");
    },
    toggleInStock() {
      const next = !this.data.onlyInStock;
      this.setData({
        onlyInStock: next,
        rawItems: [],
        items: [],
        cursor: "",
      });
      return this.load("");
    },
    toggleSingleUnit() {
      const next = !this.data.singleUnitOnly;
      this.setData({
        singleUnitOnly: next,
        rawItems: [],
        items: [],
        cursor: "",
      });
      return this.load("");
    },
    toggleSampleOnly() {
      const next = !this.data.sampleOnly;
      this.setData({
        sampleOnly: next,
        rawItems: [],
        items: [],
        cursor: "",
      });
      return this.load("");
    },
    toggleMixedBatchOnly() {
      const next = !this.data.mixedBatchOnly;
      this.setData({
        mixedBatchOnly: next,
        rawItems: [],
        items: [],
        cursor: "",
      });
      return this.load("");
    },
    toggleInspectionOnly() {
      const next = !this.data.inspectionOnly;
      this.setData({
        inspectionOnly: next,
        rawItems: [],
        items: [],
        cursor: "",
      });
      return this.load("");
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
  search(opts) {
    if (this.data.q && String(this.data.q).trim()) {
      this.setData({ searchHistory: ui.saveSearchHistory(this.data.q) });
    }
    this.setData({ rawItems: [], items: [], cursor: "" });
    const forceRefresh = Boolean(opts && opts.forceRefresh === true);
    return this.load("", forceRefresh ? { forceRefresh: true } : undefined);
  },
};

module.exports = { createCatalogListHandlers, searchHandlers, loadCatalogPage };
