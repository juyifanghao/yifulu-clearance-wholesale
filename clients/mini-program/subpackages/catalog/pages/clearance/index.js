const ui = require("../../../../utils/ui");

const FILTERS = [
  { key: "ALL", label: "全部清仓" },
  { key: "TAKE_ALL", label: "整批处置" },
  { key: "PIECE", label: "按件特卖" },
  { key: "NEGOTIABLE", label: "支持议价" },
  { key: "INSPECTION", label: "支持看货" },
];

const SORTS = [
  { key: "DEFAULT", label: "综合" },
  { key: "PRICE_ASC", label: "价格从低到高" },
  { key: "NEWEST", label: "最新上架" },
];

function enrichClearanceCard(raw, names) {
  const d = ui.decorateListing(raw, names);
  const hotspots =
    raw && raw.disclosure && Array.isArray(raw.disclosure.flawHotspots)
      ? raw.disclosure.flawHotspots
      : [];
  const assets = raw && Array.isArray(raw.assets) ? raw.assets : [];
  return Object.assign({}, d, {
    cover: d.thumb || ui.resolveFallbackProductImage(d, "CLEARANCE"),
    hotspotCount: hotspots.length,
    assetCount: assets.length,
    canNegotiate: raw.negotiable !== false,
    canInspect: raw.supportsInspection !== false,
    isTakeAll: raw.saleMode === "TAKE_ALL",
  });
}

function applyClientFilterAndSort(rawItems, filterKey, sortKey) {
  let list = Array.isArray(rawItems) ? rawItems.slice() : [];
  if (filterKey === "TAKE_ALL") {
    list = list.filter((it) => it.isTakeAll);
  } else if (filterKey === "PIECE") {
    list = list.filter((it) => !it.isTakeAll);
  } else if (filterKey === "NEGOTIABLE") {
    list = list.filter((it) => it.canNegotiate);
  } else if (filterKey === "INSPECTION") {
    list = list.filter((it) => it.canInspect);
  }
  list.sort((a, b) => {
    const soldDiff = (a.soldOut ? 1 : 0) - (b.soldOut ? 1 : 0);
    if (soldDiff !== 0) return soldDiff;
    if (sortKey === "PRICE_ASC") {
      return Number(a.priceCents || 0) - Number(b.priceCents || 0);
    }
    if (sortKey === "NEWEST") {
      const ta = a.expiresAt ? Date.parse(String(a.expiresAt)) : 0;
      const tb = b.expiresAt ? Date.parse(String(b.expiresAt)) : 0;
      return tb - ta;
    }
    return 0;
  });
  return list;
}

Page({
  data: {
    loading: true,
    loadingMore: false,
    error: "",
    filters: FILTERS,
    sorts: SORTS,
    activeFilter: "ALL",
    activeSort: "DEFAULT",
    categories: [],
    category: "",
    items: [],
    cursor: "",
    loaded: false,
  },

  /** @type {Array<any>} */
  _rawItems: [],
  /** @type {Record<string, string>} */
  _names: {},
  /** @type {number} */
  _catalogSeq: 0,

  onLoad() {
    this._rawItems = [];
    this._names = {};
    this._catalogSeq = 0;
    this.bootstrap();
  },

  onPullDownRefresh() {
    this.bootstrap().finally(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },

  onReachBottom() {
    if (this.data.cursor && !this.data.loadingMore) {
      this.load(this.data.cursor);
    }
  },

  async bootstrap() {
    const catTask = ui.api
      .request("/api/categories?scene=CLEARANCE")
      .then((categories) => {
        const list = Array.isArray(categories) ? categories : [];
        const currentCategory = this.data.category || "";
        const stillValid =
          !currentCategory || list.some((c) => c && c.code === currentCategory);
        this._names = ui.categoryNames(list);
        this.setData({
          categories: list,
          category: stillValid ? currentCategory : "",
        });
        if (Array.isArray(this._rawItems) && this._rawItems.length > 0) {
          this._rawItems = this._rawItems.map((it) =>
            Object.assign({}, it, {
              categoryText: ui.resolveCategoryText(it.category, this._names),
            }),
          );
          this.setData({
            items: applyClientFilterAndSort(
              this._rawItems,
              this.data.activeFilter,
              this.data.activeSort,
            ),
          });
        }
      })
      .catch(() => {});
    const loadTask = this.load("");
    await Promise.allSettled([catTask, loadTask]);
  },

  async load(cursor) {
    const isFirst = !cursor;
    const seq = (this._catalogSeq = (this._catalogSeq || 0) + 1);
    if (isFirst) {
      this.setData({ loading: true, error: "" });
    } else {
      this.setData({ loadingMore: true });
    }
    try {
      const params = {
        scene: "CLEARANCE",
      };
      if (this.data.activeFilter === "TAKE_ALL") {
        params.saleMode = "TAKE_ALL";
      } else if (this.data.activeFilter === "PIECE") {
        params.saleMode = "PIECE";
      } else if (this.data.activeFilter === "INSPECTION") {
        params.inspectionOnly = true;
      }
      if (this.data.activeSort === "PRICE_ASC") {
        params.sortBy = "PRICE_ASC";
      }
      if (cursor) {
        params.cursor = cursor;
      }
      const res = await ui.api.request("/api/catalog?" + ui.query(params));
      if (seq !== this._catalogSeq) return;
      const rows = ((res && res.items) || []).map((raw) =>
        enrichClearanceCard(raw, this._names || {}),
      );
      const prevRaw = Array.isArray(this._rawItems) ? this._rawItems : [];
      const rawItems = isFirst ? rows : prevRaw.concat(rows);
      this._rawItems = rawItems;
      const items = applyClientFilterAndSort(
        rawItems,
        this.data.activeFilter,
        this.data.activeSort,
      );
      this.setData({
        items,
        cursor: (res && res.nextCursor) || "",
        loaded: true,
        loading: false,
        loadingMore: false,
      });
    } catch (e) {
      if (seq !== this._catalogSeq) return;
      this.setData({
        loading: false,
        loadingMore: false,
        error: (e && (e.message || e.errMsg)) || "清仓货源加载失败，请重试",
      });
    }
  },

  pickFilter(e) {
    const key =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.key) ||
      "ALL";
    if (key === this.data.activeFilter) return;
    this._rawItems = [];
    this.setData({ activeFilter: key, items: [], cursor: "" });
    this.load("");
  },

  pickSort(e) {
    const key =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.key) ||
      "DEFAULT";
    const prevSort = this.data.activeSort;
    if (key === prevSort) return;
    this.setData({ activeSort: key });
    if (key === "PRICE_ASC" || prevSort === "PRICE_ASC") {
      this._rawItems = [];
      this.setData({ items: [], cursor: "" });
      this.load("");
    } else {
      const prevRaw = Array.isArray(this._rawItems) ? this._rawItems : [];
      this.setData({
        items: applyClientFilterAndSort(
          prevRaw,
          this.data.activeFilter,
          key,
        ),
      });
    }
  },

  openDetail(e) {
    const id = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || "";
    if (!id) return;
    ui.go(ui.routes.ROUTES.DETAIL + "?id=" + encodeURIComponent(String(id)));
  },

  onCoverError(e) {
    const idx = Number(
      e && e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.index
        : -1,
    );
    const items = Array.isArray(this.data.items) ? this.data.items : [];
    if (idx < 0 || idx >= items.length) return;
    const it = items[idx];
    if (!it || it._coverFallback) return;
    const fb = ui.resolveFallbackProductImage(it, "CLEARANCE");
    if (it.cover === fb) return;
    const patch = {};
    patch["items[" + idx + "].cover"] = fb;
    patch["items[" + idx + "]._coverFallback"] = true;
    this.setData(patch);
  },

  resetFilter() {
    this._rawItems = [];
    this.setData({ activeFilter: "ALL", activeSort: "DEFAULT", items: [], cursor: "" });
    this.load("");
  },
});
