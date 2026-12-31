const ui = require("../../utils/ui");

const FLAGSHIP_CATEGORIES = Object.freeze([
  { code: "OFFICE", name: "办公文具", keywords: ["办公", "文具", "打印", "复印", "硒鼓", "墨盒", "纸"] },
  { code: "CLEAN", name: "个护家清", keywords: ["个护", "家清", "清洁", "保洁", "卫生", "洗涤", "消毒", "抽纸", "纸巾", "拖把", "垃圾袋"] },
  { code: "GENERAL", name: "家居百货", keywords: ["家居", "百货", "家纺", "床品", "四件套", "收纳", "日用"] },
  { code: "APPLIANCE", name: "家用电器", keywords: ["家电", "电器", "饮水", "水壶", "空调", "微波", "小家电"] },
  { code: "APPAREL", name: "箱包服饰", keywords: ["箱包", "服饰", "服装", "工装", "登机箱", "行李箱", "鞋服"] },
  { code: "PACKAGING", name: "包装耗材", keywords: ["包装", "耗材", "纸箱", "胶带", "打包", "缠绕膜", "牛皮纸"] },
  { code: "LOGISTICS", name: "仓储物流", keywords: ["仓储", "物流", "货架", "托盘", "周转箱", "叉车", "手推车"] },
  { code: "FURNITURE", name: "商用家具", keywords: ["家具", "办公椅", "工学椅", "桌", "文件柜", "工位"] },
  { code: "HARDWARE", name: "五金工具", keywords: ["五金", "工具", "机电", "螺丝", "电机", "轴承"] },
  { code: "SAFETY", name: "劳保防护", keywords: ["劳保", "防护", "手套", "口罩", "安全", "护目"] },
  { code: "DISPLAY", name: "展示陈列", keywords: ["展示", "陈列", "展架", "货柜", "灯箱"] },
  { code: "EQUIPMENT", name: "商用设备", keywords: ["商用设备"] },
]);

const SCENE_TABS = Object.freeze([
  { key: "", label: "全部" },
  { key: "WHOLESALE", label: "源头批发" },
  { key: "CLEARANCE", label: "企业清仓" },
]);

const SORT_TABS = Object.freeze([
  { key: "DEFAULT", label: "综合" },
  { key: "PRICE_ASC", label: "价格升序" },
  { key: "MOQ_ASC", label: "起批最少" },
]);

function buildSidebarCategories(serverList) {
  const backend = Array.isArray(serverList) ? serverList : [];
  const usedCodes = new Set();
  /** @type {Map<string, any>} */
  const exactMatches = new Map();
  const totalCount = backend.reduce(
    (sum, s) => sum + Math.max(0, Number((s && s.listingCount) || 0)),
    0,
  );

  for (const slot of FLAGSHIP_CATEGORIES) {
    const exact = backend.find(
      (s) => s && String(s.code || "").toUpperCase() === slot.code && !usedCodes.has(s.code),
    );
    if (exact) {
      usedCodes.add(exact.code);
      exactMatches.set(slot.code, exact);
    }
  }

  const items = [
    {
      domId: "cat_side_ALL",
      code: "",
      canonicalCode: "ALL",
      name: "全部好货",
      count: totalCount,
      keywords: [],
    },
  ];

  for (const slot of FLAGSHIP_CATEGORIES) {
    let matched = exactMatches.get(slot.code) || null;
    if (!matched) {
      matched = backend.find((s) => {
        if (!s || !s.code || usedCodes.has(s.code)) return false;
        const name = String(s.name || "");
        return slot.keywords.some((kw) => name.includes(kw));
      });
      if (matched) {
        usedCodes.add(matched.code);
      }
    }
    items.push({
      domId: "cat_side_" + slot.code,
      code: matched ? String(matched.code) : slot.code,
      canonicalCode: slot.code,
      name: matched && matched.name ? String(matched.name) : slot.name,
      count: matched ? Math.max(0, Number(matched.listingCount) || 0) : 0,
      keywords: slot.keywords,
    });
  }

  for (const extra of backend) {
    if (!extra || !extra.code || usedCodes.has(extra.code)) continue;
    items.push({
      domId: "cat_side_" + String(extra.code).replace(/[^A-Za-z0-9_-]/g, "_"),
      code: String(extra.code),
      canonicalCode: String(extra.code),
      name: String(extra.name || extra.code),
      count: Math.max(0, Number(extra.listingCount) || 0),
      keywords: [],
    });
  }

  return items;
}

function resolveCategoryCode(sidebar, targetCode, targetName) {
  const codeRaw = String(targetCode || "").trim();
  const nameRaw = String(targetName || "").trim();
  if (!codeRaw || codeRaw.toUpperCase() === "ALL" || nameRaw === "全部分类") {
    return { code: "", name: "全部好货", domId: "cat_side_ALL" };
  }
  const byExact = sidebar.find(
    (s) =>
      String(s.code || "").toUpperCase() === codeRaw.toUpperCase() ||
      String(s.canonicalCode || "").toUpperCase() === codeRaw.toUpperCase(),
  );
  if (byExact) {
    return { code: byExact.code, name: byExact.name, domId: byExact.domId };
  }
  if (nameRaw) {
    const byName = sidebar.find(
      (s) => s.name === nameRaw || (s.keywords && s.keywords.some((kw) => nameRaw.includes(kw))),
    );
    if (byName) {
      return { code: byName.code, name: byName.name, domId: byName.domId };
    }
  }
  return { code: codeRaw, name: nameRaw || codeRaw, domId: "cat_side_ALL" };
}

function decorateCategoryItem(raw, categoryMap) {
  const d = ui.decorateListing(raw, categoryMap);
  const image = d.thumb || ui.resolveFallbackProductImage(d, d.scene);
  return Object.assign({}, d, {
    image,
    isClearance: d.scene === "CLEARANCE",
    sceneBadgeText: d.scene === "CLEARANCE" ? "清仓" : "批发",
  });
}

function isCategoryItemUnavailable(item) {
  if (!item) return true;
  if (item.soldOut) return true;
  const av = item.availability || item.listingAvailability;
  if (av && String(av).toUpperCase() !== "AVAILABLE") return true;
  return false;
}

function sortCategoryItems(list, sortBy) {
  const copy = Array.isArray(list) ? list.slice() : [];
  copy.sort((a, b) => {
    const ua = isCategoryItemUnavailable(a);
    const ub = isCategoryItemUnavailable(b);
    if (ua !== ub) return ua ? 1 : -1;
    if (sortBy === "PRICE_ASC") {
      return Number(a.priceCents || 0) - Number(b.priceCents || 0);
    }
    if (sortBy === "MOQ_ASC") {
      const ma = Math.max(1, Number(a.minOrderQty) || 1);
      const mb = Math.max(1, Number(b.minOrderQty) || 1);
      if (ma !== mb) return ma - mb;
      return Number(a.priceCents || 0) - Number(b.priceCents || 0);
    }
    return 0;
  });
  return copy;
}

function extractTouchPoint(e) {
  if (e && e.touches && e.touches[0]) {
    return { x: Number(e.touches[0].clientX) || 0, y: Number(e.touches[0].clientY) || 0 };
  }
  if (e && e.changedTouches && e.changedTouches[0]) {
    return { x: Number(e.changedTouches[0].clientX) || 0, y: Number(e.changedTouches[0].clientY) || 0 };
  }
  if (e && e.detail && typeof e.detail.x === "number") {
    return { x: Number(e.detail.x) || 0, y: Number(e.detail.y) || 0 };
  }
  return { x: 300, y: 380 };
}

function fetchCategorySourceList(forceRefresh) {
  const reqOpts = forceRefresh ? { forceRefresh: true } : undefined;
  // /api/categories?scene=... omits listingCount and onPickScene does not filter the sidebar;
  // keep portalHome().kingkongCategories as the single authoritative source (fallback /api/categories).
  return ui.api
    .portalHome(reqOpts)
    .then((home) => {
      if (
        home &&
        Array.isArray(home.kingkongCategories) &&
        home.kingkongCategories.length > 0
      ) {
        return home.kingkongCategories;
      }
      return null;
    })
    .catch(() => null)
    .then((list) => {
      if (list) return list;
      return ui.api
        .request("/api/categories", "GET", undefined, {}, reqOpts)
        .then((cats) => (Array.isArray(cats) ? cats : null))
        .catch(() => null);
    });
}

Page({
  data: {
    loading: true,
    loaded: false,
    loadingMore: false,
    refreshing: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",

    q: "",
    scene: "",
    sceneTabs: SCENE_TABS,
    sortBy: "DEFAULT",
    sortTabs: SORT_TABS,

    categories: buildSidebarCategories([]),
    activeCategoryCode: "",
    activeCategoryName: "全部好货",
    activeSideScrollId: "cat_side_ALL",
    names: {},

    items: [],
    cursor: "",
  },

  /** @type {Array<any>} */
  _rawItems: [],
  /** @type {boolean} */
  _metaLoaded: false,
  /** @type {number} */
  _catalogSeq: 0,
  /** @type {number} */
  _filterEpoch: 0,

  onLoad(options) {
    this._rawItems = [];
    this._catalogSeq = 0;
    this._filterEpoch = 0;
    const opts = options || {};
    const initialIntent = ui.consumeTabIntent("/pages/category/index");
    const initCat = (initialIntent && (initialIntent.categoryCode || initialIntent.category)) || opts.category || "";
    const initCatName = (initialIntent && initialIntent.categoryName) || opts.categoryName || "";
    const initScene = (initialIntent && initialIntent.scene) || opts.scene || "";
    const initQ = (initialIntent && initialIntent.q) || opts.q || "";

    const sidebar = buildSidebarCategories([]);
    const resolved = resolveCategoryCode(sidebar, initCat, initCatName);

    this.setData({
      categories: sidebar,
      activeCategoryCode: resolved.code,
      activeCategoryName: resolved.name,
      activeSideScrollId: resolved.domId,
      scene: initScene,
      q: initQ,
    });

    this.loadMetaAndCatalog(initCat, initCatName);
  },

  onShow() {
    ui.refreshCartBadge();
    const intent = ui.consumeTabIntent("/pages/category/index");
    if (intent) {
      this._filterEpoch = (this._filterEpoch || 0) + 1;
      const targetCode = intent.categoryCode || intent.category || "";
      const targetName = intent.categoryName || "";
      const resolved = resolveCategoryCode(this.data.categories, targetCode, targetName);
      /** @type {Record<string, any>} */
      const patch = {
        activeCategoryCode: resolved.code,
        activeCategoryName: resolved.name,
        activeSideScrollId: resolved.domId,
        items: [],
        cursor: "",
      };
      this._rawItems = [];
      if (intent.scene !== undefined) {
        patch.scene = intent.scene || "";
      }
      if (intent.q !== undefined) {
        patch.q = intent.q || "";
      }
      this.setData(patch);
      this.loadCatalog("", false);
    }
  },

  onPullDownRefresh() {
    return this.refreshCategoriesAndCatalog().finally(() => {
      if (typeof wx !== "undefined" && typeof wx.stopPullDownRefresh === "function") {
        wx.stopPullDownRefresh();
      }
    });
  },

  refreshCategoriesAndCatalog() {
    return fetchCategorySourceList(true)
      .then((list) => {
        if (!Array.isArray(list)) return;
        const currentCategory = this.data.activeCategoryCode || "";
        const sidebar = buildSidebarCategories(list);
        const stillExists =
          !currentCategory ||
          sidebar.some(
            (c) =>
              c &&
              c.code &&
              String(c.code).toUpperCase() ===
                String(currentCategory).toUpperCase(),
          );
        const names = ui.categoryNames(list);
        for (const s of sidebar) {
          if (s && s.code && !names[s.code]) {
            names[s.code] = s.name;
          }
        }
        const resolved = stillExists
          ? resolveCategoryCode(sidebar, currentCategory, this.data.activeCategoryName)
          : { code: "", name: "全部好货", domId: "cat_side_ALL" };
        this.setData({
          categories: sidebar,
          names,
          activeCategoryCode: resolved.code,
          activeCategoryName: resolved.name,
          activeSideScrollId: resolved.domId,
        });
      })
      .then(() => this.loadCatalog("", true));
  },

  loadMetaAndCatalog(pendingCode, pendingName) {
    this.setData({ loading: true, error: "" });
    const initialCode = this.data.activeCategoryCode || "";
    const metaEpoch = this._filterEpoch || 0;

    const redecorateLoadedItems = (names) => {
      if (!Array.isArray(this._rawItems) || this._rawItems.length === 0) return null;
      const redecorated = ui.routes.markMultiSpecItems(
        this._rawItems.map((row) => decorateCategoryItem(row, names)),
      );
      this._rawItems = redecorated;
      return sortCategoryItems(redecorated, this.data.sortBy);
    };

    const metaTask = fetchCategorySourceList(false).then((list) => {
      const sourceList = Array.isArray(list) ? list : [];

      const sidebar = buildSidebarCategories(sourceList);
      const names = ui.categoryNames(sourceList);
      for (const s of sidebar) {
        if (s && s.code && !names[s.code]) {
          names[s.code] = s.name;
        }
      }
      this._metaLoaded = true;

      if (metaEpoch !== (this._filterEpoch || 0)) {
        /** @type {Record<string, any>} */
        const patch = { categories: sidebar, names };
        const refreshed = redecorateLoadedItems(names);
        if (refreshed) patch.items = refreshed;
        this.setData(patch);
        return null;
      }

      const targetCode = pendingCode || this.data.activeCategoryCode;
      const targetName = pendingName || this.data.activeCategoryName;
      const resolved = resolveCategoryCode(sidebar, targetCode, targetName);
      /** @type {Record<string, any>} */
      const patch = {
        categories: sidebar,
        names,
        activeCategoryCode: resolved.code,
        activeCategoryName: resolved.name,
        activeSideScrollId: resolved.domId,
      };
      if (resolved.code === initialCode) {
        const refreshed = redecorateLoadedItems(names);
        if (refreshed) patch.items = refreshed;
      }
      this.setData(patch);

      return resolved;
    });
    const catalogTask = this.loadCatalog("", false);

    return Promise.all([metaTask, catalogTask]).then(([resolved]) => {
      if (resolved && resolved.code !== initialCode && metaEpoch === (this._filterEpoch || 0)) {
        return this.loadCatalog("", false);
      }
    });
  },

  loadCatalog(cursor, isRefresh) {
    const isMore = Boolean(cursor);
    if (isMore && this.data.loadingMore) return Promise.resolve();
    const seq = (this._catalogSeq = (this._catalogSeq || 0) + 1);

    /** @type {Record<string, any>} */
    const params = { limit: 16 };
    if (cursor) params.cursor = cursor;
    if (this.data.activeCategoryCode) {
      params.category = this.data.activeCategoryCode;
    }
    if (this.data.scene) {
      params.scene = this.data.scene;
    }
    if (this.data.q && String(this.data.q).trim()) {
      params.q = String(this.data.q).trim();
    }
    if (this.data.sortBy === "PRICE_ASC") {
      params.sortBy = "PRICE_ASC";
    }

    if (isMore) {
      this.setData({ loadingMore: true, error: "" });
    } else if (isRefresh) {
      this.setData({ refreshing: true, error: "" });
    } else {
      this.setData({ loading: true, error: "" });
    }

    return ui.api
      .request("/api/catalog?" + ui.query(params))
      .then((res) => {
        if (seq !== this._catalogSeq) return;
        const rows = (res && Array.isArray(res.items) ? res.items : []).map((row) =>
          decorateCategoryItem(row, this.data.names),
        );
        const prevRaw = Array.isArray(this._rawItems) ? this._rawItems : [];
        const prevItems = Array.isArray(this.data.items) ? this.data.items : [];
        const rawItems = ui.routes.markMultiSpecItems(isMore ? prevRaw.concat(rows) : rows);
        this._rawItems = rawItems;
        const items = sortCategoryItems(rawItems, this.data.sortBy);
        /** @type {Record<string, any>} */
        const patch = {
          cursor: (res && res.nextCursor) || "",
          loading: false,
          loadingMore: false,
          refreshing: false,
          loaded: true,
          error: "",
        };
        const canAppend =
          isMore &&
          this.data.sortBy !== "MOQ_ASC" &&
          prevItems.length > 0 &&
          items.length >= prevItems.length &&
          prevItems.every((it, idx) => items[idx] && items[idx].id === it.id);
        if (canAppend) {
          for (let i = 0; i < prevItems.length; i += 1) {
            if (Boolean(items[i].multiSpec) !== Boolean(prevItems[i].multiSpec)) {
              patch["items[" + i + "].multiSpec"] = Boolean(items[i].multiSpec);
            }
          }
          for (let i = prevItems.length; i < items.length; i += 1) {
            patch["items[" + i + "]"] = items[i];
          }
        } else {
          patch.items = items;
        }
        this.setData(patch);
      })
      .catch((err) => {
        if (seq !== this._catalogSeq) return;
        this.setData({
          loading: false,
          loadingMore: false,
          refreshing: false,
          loaded: isMore ? this.data.loaded : false,
          error: (err && err.message) || "分类商品加载失败，请重试",
        });
      });
  },

  /* ---------- Search & Scene & Sort ---------- */
  onSearchInput(e) {
    this.setData({ q: (e && e.detail && e.detail.value) || "" });
  },

  onSearchSubmit() {
    const kw = String(this.data.q || "").trim();
    if (kw) {
      ui.saveSearchHistory(kw);
    }
    this._filterEpoch = (this._filterEpoch || 0) + 1;
    this._rawItems = [];
    this.setData({ items: [], cursor: "" });
    return this.loadCatalog("", false);
  },

  onClearSearch() {
    this._filterEpoch = (this._filterEpoch || 0) + 1;
    this._rawItems = [];
    this.setData({ q: "", items: [], cursor: "" });
    return this.loadCatalog("", false);
  },

  onPickScene(e) {
    const nextScene = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.scene) || "";
    if (nextScene === this.data.scene) return;
    this._filterEpoch = (this._filterEpoch || 0) + 1;
    this._rawItems = [];
    this.setData({ scene: nextScene, items: [], cursor: "" });
    return this.loadCatalog("", false);
  },

  onPickCategory(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const code = ds.code || "";
    const name = ds.name || "全部好货";
    const domId = ds.domId || "cat_side_ALL";
    if (code === this.data.activeCategoryCode && name === this.data.activeCategoryName) return;
    this._filterEpoch = (this._filterEpoch || 0) + 1;
    this._rawItems = [];
    this.setData({
      activeCategoryCode: code,
      activeCategoryName: name,
      activeSideScrollId: domId,
      items: [],
      cursor: "",
    });
    return this.loadCatalog("", false);
  },

  onPickSort(e) {
    const sortBy = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.sort) || "DEFAULT";
    if (sortBy === this.data.sortBy) return;
    this._filterEpoch = (this._filterEpoch || 0) + 1;
    if (sortBy === "MOQ_ASC") {
      const prevRaw = Array.isArray(this._rawItems) ? this._rawItems : [];
      this.setData({
        sortBy,
        items: sortCategoryItems(prevRaw, sortBy),
      });
      return;
    }
    this._rawItems = [];
    this.setData({ sortBy, items: [], cursor: "" });
    return this.loadCatalog("", false);
  },

  resetAllFilters() {
    this._filterEpoch = (this._filterEpoch || 0) + 1;
    this._rawItems = [];
    this.setData({
      q: "",
      scene: "",
      sortBy: "DEFAULT",
      activeCategoryCode: "",
      activeCategoryName: "全部好货",
      activeSideScrollId: "cat_side_ALL",
      items: [],
      cursor: "",
    });
    return this.loadCatalog("", false);
  },

  onScrollRefresh() {
    return this.loadCatalog("", true);
  },

  onScrollBottom() {
    if (this.data.cursor && !this.data.loadingMore && !this.data.loading) {
      return this.loadCatalog(this.data.cursor, false);
    }
  },

  onRetry() {
    if (!this._metaLoaded) {
      return this.loadMetaAndCatalog(this.data.activeCategoryCode, this.data.activeCategoryName);
    }
    return this.loadCatalog("", false);
  },

  onOpenDetail(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id;
    if (!id) return;
    ui.go("/subpackages/catalog/pages/detail/index?id=" + encodeURIComponent(id));
  },

  onCardOpen(e) {
    const id = e && e.detail && e.detail.id;
    if (!id) return;
    ui.go("/subpackages/catalog/pages/detail/index?id=" + encodeURIComponent(id));
  },

  onCardAdd(e) {
    const detail = (e && e.detail) || {};
    const id = detail.id || "";
    if (!id) return;
    const item = detail.item || this.data.items.find((x) => x.id === id);
    const isMultiSpec = Boolean(
      item &&
        ((Array.isArray(item.siblingSkus) && item.siblingSkus.length > 1) ||
          item.multiSpec),
    );
    if (isMultiSpec) {
      ui.go("/subpackages/catalog/pages/detail/index?id=" + encodeURIComponent(id));
      return Promise.resolve();
    }
    if (
      item &&
      item.scene === "WHOLESALE" &&
      !item.soldOut &&
      !isMultiSpec &&
      ui.api.session()
    ) {
      const self = /** @type {any} */ (this);
      const orb = typeof self.selectComponent === "function" ? self.selectComponent("#flyOrb") : null;
      if (orb && typeof orb.fly === "function") {
        const pt = extractTouchPoint(e);
        orb.fly(pt.x, pt.y);
      }
    }
    return ui.quickAddToCart(this, { currentTarget: { dataset: { id } } });
  },
});
