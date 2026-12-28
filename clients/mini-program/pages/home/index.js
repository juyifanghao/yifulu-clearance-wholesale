const ui = require("../../utils/ui");
const brand = require("../../generated/brand");
const capabilities = require("../../utils/capabilities");

function resolveHomeBrandSub(caps) {
  if (caps && !caps.wholesaleEnabled && caps.clearanceEnabled) {
    return "企业清仓 · 工业尾货";
  }
  return (caps && caps.homeBrandSub) || "源头批发 · 企业清仓";
}

const SEARCH_DEBOUNCE_MS = 260;

const FLAGSHIP_KINGKONG = Object.freeze([
  { code: "OFFICE", name: "办公文具", icon: "/assets/flagship/kk-office.png", keywords: ["办公", "文具", "打印", "复印", "硒鼓", "墨盒", "纸"] },
  { code: "CLEAN", name: "个护家清", icon: "/assets/flagship/kk-clean.png", keywords: ["个护", "家清", "清洁", "保洁", "卫生", "洗涤", "消毒", "抽纸", "纸巾", "拖把", "垃圾袋"] },
  { code: "GENERAL", name: "家居百货", icon: "/assets/flagship/kk-general.png", keywords: ["家居", "百货", "家纺", "床品", "四件套", "收纳", "日用"] },
  { code: "APPLIANCE", name: "家用电器", icon: "/assets/flagship/kk-appliance.png", keywords: ["家电", "电器", "饮水", "水壶", "空调", "微波", "小家电"] },
  { code: "PACKAGING", name: "包装耗材", icon: "/assets/flagship/kk-packaging.png", keywords: ["包装", "耗材", "纸箱", "胶带", "打包", "缠绕膜", "牛皮纸"] },
  { code: "LOGISTICS", name: "仓储物流", icon: "/assets/flagship/kk-logistics.png", keywords: ["仓储", "物流", "货架", "托盘", "周转箱", "叉车", "手推车"] },
  { code: "FURNITURE", name: "商用家具", icon: "/assets/flagship/kk-furniture.png", keywords: ["家具", "办公椅", "工学椅", "桌", "文件柜", "工位"] },
  { code: "HARDWARE", name: "五金工具", icon: "/assets/flagship/kk-hardware.png", keywords: ["五金", "工具", "机电", "螺丝", "电机", "轴承"] },
  { code: "SAFETY", name: "劳保防护", icon: "/assets/flagship/kk-safety.png", keywords: ["劳保", "防护", "手套", "口罩", "安全", "工装", "护目"] },
  { code: "ALL", name: "全部分类", icon: "/assets/flagship/kk-all.png", keywords: [] },
]);

const HOT_KEYWORDS = Object.freeze([
  "A4打印纸",
  "电热水壶",
  "抽纸",
  "封箱胶带",
  "登机箱",
  "四件套",
  "工学椅",
  "手推车",
]);

const FEED_TABS = Object.freeze([
  { key: "ALL", label: "全部推荐" },
  { key: "WHOLESALE", label: "源头批发" },
  { key: "CLEARANCE", label: "企业清仓" },
  { key: "INVOICE", label: "可开专票" },
]);

const DEFAULT_BANNERS = Object.freeze([
  {
    id: "bnr_clearance_default",
    tag: "限时清仓",
    title: "企业清仓专场",
    subtitle: "库存尾货 · 整批特卖 · 限时直降",
    ctaText: "立即抢购",
    targetScene: "CLEARANCE",
    targetCategory: "",
    listingId: "",
    image: "/assets/flagship/hero-clearance.png",
    theme: "clearance",
  },
  {
    id: "bnr_wholesale_default",
    tag: "源头直供",
    title: "企业批采直降",
    subtitle: "自营严选货源 · 阶梯起批 · 混批更省",
    ctaText: "逛批发专场",
    targetScene: "WHOLESALE",
    targetCategory: "",
    listingId: "",
    image: "/assets/flagship/channel-wholesale.png",
    theme: "wholesale",
  },
]);

function resolveImg(rawImg, itemOrTitle, scene) {
  const val = typeof rawImg === "string" ? rawImg.trim() : "";
  if (val && (/^https?:\/\//i.test(val) || val.startsWith("/assets/"))) {
    return val;
  }
  if (val && itemOrTitle && typeof itemOrTitle === "object" && (itemOrTitle.listingId || itemOrTitle.id)) {
    return ui.mediaUrl(itemOrTitle.listingId || itemOrTitle.id, val);
  }
  return ui.resolveFallbackProductImage(itemOrTitle, scene);
}

function buildKingkongList(backendList) {
  const fallbackList =
    ui.routes && Array.isArray(ui.routes.KINGKONG_CATEGORIES)
      ? ui.routes.KINGKONG_CATEGORIES
      : FLAGSHIP_KINGKONG;
  const serverItems = Array.isArray(backendList) ? backendList : [];
  const usedServerCodes = new Set();
  /** @type {Map<string, any>} */
  const exactMatches = new Map();

  for (const slot of FLAGSHIP_KINGKONG) {
    if (slot.code === "ALL") continue;
    const exact = serverItems.find(
      (s) => s && String(s.code || "").toUpperCase() === slot.code && !usedServerCodes.has(s.code),
    );
    if (exact) {
      usedServerCodes.add(exact.code);
      exactMatches.set(slot.code, exact);
    }
  }

  return FLAGSHIP_KINGKONG.map((slot) => {
    if (slot.code === "ALL") {
      return {
        code: "ALL",
        name: slot.name,
        icon: slot.icon,
        listingCount: 0,
      };
    }
    const routeFallback = fallbackList.find((r) => r.code === slot.code);
    let matched = exactMatches.get(slot.code) || null;
    if (!matched) {
      matched = serverItems.find((s) => {
        if (!s || !s.code || usedServerCodes.has(s.code)) return false;
        const name = String(s.name || "");
        return slot.keywords.some((kw) => name.includes(kw));
      });
      if (matched) {
        usedServerCodes.add(matched.code);
      }
    }
    return {
      code: matched ? String(matched.code) : slot.code,
      name: slot.name,
      icon: (routeFallback && routeFallback.icon) || slot.icon,
      listingCount: matched ? Math.max(0, Number(matched.listingCount) || 0) : 0,
    };
  });
}

function buildBannerList(serverBanners) {
  const list = Array.isArray(serverBanners) ? serverBanners : [];
  if (!list.length) {
    return DEFAULT_BANNERS.map((b) => Object.assign({}, b));
  }
  const normalized = list.map((b, idx) => {
    const isClearance = String((b && b.targetScene) || "").toUpperCase() === "CLEARANCE";
    const defaultImg = isClearance
      ? "/assets/flagship/hero-clearance.png"
      : "/assets/flagship/channel-wholesale.png";
    const rawImg = typeof (b && b.image) === "string" ? b.image.trim() : "";
    const image =
      rawImg && (/^https?:\/\//i.test(rawImg) || rawImg.startsWith("/assets/"))
        ? rawImg
        : defaultImg;
    return {
      id: (b && b.id) || "bnr_" + idx,
      tag: (b && b.tag) || (isClearance ? "限时清仓" : "源头直供"),
      title: (b && b.title) || (isClearance ? "企业清仓专场" : "源头批采专场"),
      subtitle: (b && b.subtitle) || (isClearance ? "库存尾货 · 整批特卖 · 限时直降" : "自营严选货源 · 阶梯起批更省"),
      ctaText: (b && b.ctaText) || (isClearance ? "立即抢购" : "逛批发频道"),
      targetScene: (b && b.targetScene) || (isClearance ? "CLEARANCE" : "WHOLESALE"),
      targetCategory: (b && b.targetCategory) || "",
      listingId: (b && b.listingId) || "",
      image,
      theme: isClearance ? "clearance" : "wholesale",
    };
  });
  normalized.sort((a, b) => {
    if (a.targetScene === "CLEARANCE" && b.targetScene !== "CLEARANCE") return -1;
    if (a.targetScene !== "CLEARANCE" && b.targetScene === "CLEARANCE") return 1;
    return 0;
  });
  return normalized;
}

function decorateFlashDeal(deal) {
  const scene = String((deal && deal.scene) || "WHOLESALE").toUpperCase();
  const unitPriceCents = Math.max(0, Number((deal && deal.unitPriceCents) || 0));
  const originalPriceCents = Math.max(0, Number((deal && deal.originalPriceCents) || 0));
  const parts = ui.priceParts(unitPriceCents);
  const unitText = (deal && deal.unit) || (scene === "CLEARANCE" ? "批" : "件");
  return {
    listingId: String((deal && deal.listingId) || ""),
    scene,
    title: (deal && deal.title) || "精选货源",
    promoTag: (deal && deal.promoTag) || "限时抢购",
    unitPriceCents,
    priceText: parts.text,
    priceInt: parts.int,
    priceDec: parts.dec,
    originalPriceCents,
    originalPriceText: originalPriceCents > unitPriceCents ? ui.money(originalPriceCents) : "",
    showOriginalPrice: originalPriceCents > unitPriceCents,
    minOrderQty: Math.max(1, Number((deal && deal.minOrderQty) || 1)),
    unitText,
    soldCount: Math.max(0, Number((deal && deal.soldCount) || 0)),
    image: resolveImg(deal && deal.image, deal, scene),
    merchantId: (deal && deal.merchantId) || "",
    merchantName: (deal && deal.merchantName) || "",
  };
}

function decorateHotRanking(item, idx) {
  const scene = String((item && item.scene) || "WHOLESALE").toUpperCase();
  const unitPriceCents = Math.max(0, Number((item && item.unitPriceCents) || 0));
  const parts = ui.priceParts(unitPriceCents);
  return {
    rank: Number((item && item.rank) || idx + 1),
    listingId: String((item && item.listingId) || ""),
    id: String((item && item.listingId) || ""),
    scene,
    title: (item && item.title) || "热销商品",
    unitPriceCents,
    priceText: parts.text,
    priceInt: parts.int,
    priceDec: parts.dec,
    unitText: (item && item.unit) || "件",
    minOrderQty: Math.max(1, Number((item && item.minOrderQty) || 1)),
    soldCount: Math.max(0, Number((item && item.soldCount) || 0)),
    image: resolveImg(item && item.image, item, scene),
    merchantName: (item && item.merchantName) || "",
  };
}

function decorateQuickRebuy(item) {
  const scene = String((item && item.scene) || "WHOLESALE").toUpperCase();
  const unitPriceCents = Math.max(
    0,
    Number((item && (item.currentUnitPriceCents || item.unitPriceCents || item.priceCents)) || 0),
  );
  const parts = ui.priceParts(unitPriceCents);
  const lastQty = Math.max(
    1,
    Number((item && (item.lastPurchasedQty || item.suggestedQty || item.minOrderQty)) || 1),
  );
  const unitText = (item && item.unit) || "件";
  const imgRaw = item && (item.image || item.thumb || item.thumbnail);
  return {
    listingId: String((item && (item.listingId || item.id)) || ""),
    scene,
    title: (item && item.title) || "常购货源",
    unitPriceCents,
    priceText: parts.text,
    priceInt: parts.int,
    priceDec: parts.dec,
    unitText,
    lastPurchasedQty: lastQty,
    minOrderQty: Math.max(1, Number((item && item.minOrderQty) || 1)),
    image: resolveImg(imgRaw, item, scene),
    merchantName: (item && item.merchantName) || "",
  };
}

function decorateFeedItem(raw, categoryMap) {
  const d = ui.decorateListing(raw, categoryMap);
  const image = d.thumb || ui.resolveFallbackProductImage(d, d.scene);
  return Object.assign({}, d, {
    image,
    cornerText: d.scene === "CLEARANCE" ? "企业清仓" : "源头直供",
    isClearance: d.scene === "CLEARANCE",
    supportsInvoice: raw && typeof raw.supportsInvoice === "boolean" ? raw.supportsInvoice : true,
  });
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
  return { x: 260, y: 420 };
}

Page({
  data: {
    navTotalHeight: 64,
    loading: true,
    loaded: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
    feedError: "",
    hasSession: false,

    brandName: brand.brandName,
    legalEntityName: brand.legalEntityName,
    supportPhone: brand.supportPhone,
    siteNotice: "",

    wholesaleEnabled: true,
    clearanceEnabled: true,
    factorySellerEnabled: false,
    homeWholesalePill: "自营严选·阶梯价",
    homeBrandSub: "官方自营 · 批采直供",
    categories: [],
    category: "",
    sampleOnly: false,
    mixedBatchOnly: false,

    q: "",
    searchFocused: false,
    hotKeywords: HOT_KEYWORDS,
    searchHistory: [],
    liveMatches: [],
    searchingLive: false,

    bannerIndex: 0,
    banners: DEFAULT_BANNERS.map((b) => Object.assign({}, b)),
    kingkongList: buildKingkongList([]),

    dualChannels: {
      wholesaleCount: 0,
      clearanceCount: 0,
      lowestWholesalePriceText: "",
      clearanceNegotiableCount: 0,
    },
    channelImgFailed: {
      wholesale: false,
      clearance: false,
    },

    flashRemainMs: 0,
    flashDeals: [],
    hotRankings: [],
    hotPreview: [],
    quickRebuy: [],
    rebuyPreview: [],

    feedTabs: FEED_TABS,
    activeFeedTab: "ALL",
    feedScrollTarget: "",
    items: [],
    cursor: "",
    feedLoading: false,
    feedLoaded: false,
    names: {},

    sheetType: "",
    skuQuery: "",
    skuSamples: [],
  },

  /** @type {Array<any>} */
  _rawItems: [],
  /** @type {number} */
  _flashEndsAtEpochMs: 0,
  /** @type {number} */
  _clockOffsetMs: 0,
  /** @type {number | null} */
  _searchTimer: null,
  /** @type {number | null} */
  _blurTimer: null,

  onNavbarReady(e) {
    const h = e && e.detail && Number(e.detail.totalHeight);
    if (h > 0) {
      this.setData({ navTotalHeight: h });
    }
  },

  applyCapabilities(caps) {
    if (!caps) return;
    const patch = {
      wholesaleEnabled: caps.wholesaleEnabled,
      clearanceEnabled: caps.clearanceEnabled,
      factorySellerEnabled: caps.factorySellerEnabled,
      homeWholesalePill: caps.homeWholesalePill,
      homeBrandSub: resolveHomeBrandSub(caps),
    };
    if (!caps.wholesaleEnabled) {
      patch.sampleOnly = false;
      patch.mixedBatchOnly = false;
    }
    this.setData(patch);
  },

  onLoad() {
    const cachedCaps = capabilities.readCachedCapabilities();
    if (cachedCaps) {
      this.applyCapabilities(cachedCaps);
    }
    this.setData({
      searchHistory: ui.getSearchHistory(),
      hasSession: Boolean(ui.api.session()),
    });
    this.loadHomeData(false);
  },

  onShow() {
    this.setData({
      hasSession: Boolean(ui.api.session()),
      searchHistory: ui.getSearchHistory(),
    });
    ui.refreshCartBadge();
    if (this._flashEndsAtEpochMs > 0) {
      const syncedNow = Date.now() + this._clockOffsetMs;
      this.setData({ flashRemainMs: Math.max(0, this._flashEndsAtEpochMs - syncedNow) });
    }
  },

  onHide() {
    this.clearTimers();
  },

  onUnload() {
    this.clearTimers();
  },

  clearTimers() {
    if (typeof this._searchTimer === "number") {
      clearTimeout(this._searchTimer);
      this._searchTimer = null;
    }
    if (typeof this._blurTimer === "number") {
      clearTimeout(this._blurTimer);
      this._blurTimer = null;
    }
  },

  onPullDownRefresh() {
    return this.loadHomeData(true).finally(() => {
      if (typeof wx.stopPullDownRefresh === "function") {
        wx.stopPullDownRefresh();
      }
    });
  },

  onReachBottom() {
    if (this.data.cursor && !this.data.feedLoading) {
      this.loadCatalogFeed(this.data.cursor);
    }
  },

  onRetry() {
    return this.loadHomeData(true);
  },

  loadHomeData(isRefresh) {
    if (!this.data.loaded || isRefresh) {
      this.setData({ loading: !this.data.loaded, error: "", feedError: "" });
    }
    const healthTask = ui.api
      .request("/api/health")
      .then((health) => {
        if (health && typeof health === "object") {
          capabilities.persistHealthCapabilities(health);
          this.applyCapabilities(capabilities.resolveDeploymentCapabilities(health));
        }
      })
      .catch(() => {});
    const catsTask = ui.api
      .request("/api/categories")
      .then((cats) => {
        const list = Array.isArray(cats) ? cats : [];
        const currentCategory = this.data.category || "";
        const stillValid =
          !currentCategory || list.some((c) => c && c.code === currentCategory);
        this.setData({
          categories: list,
          names: ui.categoryNames(list),
          category: stillValid ? currentCategory : "",
        });
      })
      .catch(() => {});
    const homeTask = ui.api.portalHome();
    const catTask = ui.api.request("/api/catalog?limit=12");

    return Promise.allSettled([healthTask, catsTask, homeTask, catTask]).then((results) => {
      const homeRes = results[2];
      const catRes = results[3];

      if (homeRes.status === "fulfilled" && homeRes.value) {
        const home = homeRes.value;
        const serverNow = Number(home.serverNowEpochMs) || Date.now();
        const flashEnds = Number(home.flashEndsAtEpochMs) || 0;
        this._clockOffsetMs = serverNow - Date.now();
        this._flashEndsAtEpochMs = flashEnds;
        const flashRemainMs = flashEnds > 0 ? Math.max(0, flashEnds - serverNow) : 0;

        const kingkongList = buildKingkongList(home.kingkongCategories);
        const banners = buildBannerList(home.banners);
        const rawChannels = home.dualChannels || {};
        const lowestCents = Number(rawChannels.lowestWholesalePriceCents) || 0;
        const flashDeals = (Array.isArray(home.flashDeals) ? home.flashDeals : [])
          .slice(0, 4)
          .map(decorateFlashDeal);
        const hotRankings = (Array.isArray(home.hotRankings) ? home.hotRankings : []).map(
          decorateHotRanking,
        );
        const quickRebuy = (Array.isArray(home.quickRebuy) ? home.quickRebuy : []).map(
          decorateQuickRebuy,
        );
        const names = ui.categoryNames(home.kingkongCategories || []);

        this.setData({
          loading: false,
          loaded: true,
          error: "",
          siteNotice: home.siteNotice || "",
          banners,
          bannerIndex: 0,
          kingkongList,
          dualChannels: {
            wholesaleCount: Math.max(0, Number(rawChannels.wholesaleCount) || 0),
            clearanceCount: Math.max(0, Number(rawChannels.clearanceCount) || 0),
            lowestWholesalePriceText: lowestCents > 0 ? ui.money(lowestCents) : "",
            clearanceNegotiableCount: Math.max(0, Number(rawChannels.clearanceNegotiableCount) || 0),
          },
          flashRemainMs,
          flashDeals,
          hotRankings,
          hotPreview: hotRankings.slice(0, 2),
          quickRebuy,
          rebuyPreview: quickRebuy.slice(0, 2),
          names,
          skuSamples: flashDeals.slice(0, 4),
        });
      } else if (catRes.status === "rejected") {
        const err = homeRes.status === "rejected" ? homeRes.reason : null;
        this.setData({
          loading: false,
          error: (err && err.message) || "网络异常，请稍后重试",
        });
      } else {
        this.setData({
          loading: false,
          loaded: true,
          error: "",
        });
      }

      if (catRes.status === "fulfilled" && catRes.value) {
        const payload = catRes.value;
        const list = ui.routes.markMultiSpecItems(
          (Array.isArray(payload.items) ? payload.items : []).map((row) =>
            decorateFeedItem(row, this.data.names),
          ),
        );
        const skuSamples =
          this.data.skuSamples && this.data.skuSamples.length
            ? this.data.skuSamples
            : list.slice(0, 4).map((x) => ({
                listingId: x.id,
                title: x.title,
                image: x.image,
                scene: x.scene,
                priceText: x.priceText,
                priceInt: x.priceInt,
                priceDec: x.priceDec,
                unitPriceCents: x.priceCents,
                unitText: x.unitText,
              }));
        this._rawItems = list;
        this.setData({
          items: this.applyFeedFilter(list, this.data.activeFeedTab),
          cursor: payload.nextCursor || "",
          feedLoaded: true,
          feedLoading: false,
          feedError: "",
          skuSamples,
        });
      } else {
        const catErr = catRes.status === "rejected" ? catRes.reason : null;
        this.setData({
          feedLoading: false,
          feedLoaded: true,
          feedError: (catErr && catErr.message) || "精选货源加载失败",
        });
      }
    });
  },

  applyFeedFilter(list, tabKey) {
    if (!Array.isArray(list)) return [];
    if (tabKey === "INVOICE") {
      return list.filter((x) => x && x.supportsInvoice !== false);
    }
    return list;
  },

  toggleSampleOnly() {
    if (!this.data.wholesaleEnabled) {
      if (this.data.sampleOnly) {
        this.setData({ sampleOnly: false });
      }
      return Promise.resolve();
    }
    this._rawItems = [];
    this.setData({ sampleOnly: !this.data.sampleOnly, items: [], cursor: "" });
    return this.loadCatalogFeed("");
  },

  toggleMixedBatchOnly() {
    if (!this.data.wholesaleEnabled) {
      if (this.data.mixedBatchOnly) {
        this.setData({ mixedBatchOnly: false });
      }
      return Promise.resolve();
    }
    this._rawItems = [];
    this.setData({ mixedBatchOnly: !this.data.mixedBatchOnly, items: [], cursor: "" });
    return this.loadCatalogFeed("");
  },

  loadCatalogFeed(cursor) {
    if (this.data.feedLoading) return Promise.resolve();
    const tabKey = this.data.activeFeedTab;
    /** @type {Record<string, any>} */
    const params = { limit: 12 };
    if (cursor) params.cursor = cursor;
    if (this.data.q && String(this.data.q).trim()) {
      params.q = String(this.data.q).trim();
    }
    if (tabKey === "WHOLESALE") {
      params.scene = "WHOLESALE";
    } else if (tabKey === "CLEARANCE") {
      params.scene = "CLEARANCE";
    } else if (this.data.wholesaleEnabled && this.data.sampleOnly) {
      params.sampleOnly = true;
    }
    if (this.data.wholesaleEnabled && this.data.mixedBatchOnly) {
      params.mixedBatchOnly = true;
    }

    this.setData({ feedLoading: true, feedError: "" });
    return ui.api
      .request("/api/catalog?" + ui.query(params))
      .then((res) => {
        const rows = (res && Array.isArray(res.items) ? res.items : []).map((row) =>
          decorateFeedItem(row, this.data.names),
        );
        const prevRaw = Array.isArray(this._rawItems) ? this._rawItems : [];
        const rawItems = ui.routes.markMultiSpecItems(cursor ? prevRaw.concat(rows) : rows);
        this._rawItems = rawItems;
        this.setData({
          items: this.applyFeedFilter(rawItems, tabKey),
          cursor: (res && res.nextCursor) || "",
          feedLoading: false,
          feedLoaded: true,
        });
      })
      .catch((err) => {
        this.setData({
          feedLoading: false,
          feedLoaded: true,
          feedError: (err && err.message) || "加载货源失败，请重试",
        });
      });
  },

  /* ---------- Search ---------- */
  onSearchFocus() {
    if (typeof this._blurTimer === "number") {
      clearTimeout(this._blurTimer);
      this._blurTimer = null;
    }
    this.setData({
      searchFocused: true,
      searchHistory: ui.getSearchHistory(),
    });
  },

  onSearchBlur() {
    if (typeof this._blurTimer === "number") {
      clearTimeout(this._blurTimer);
    }
    this._blurTimer = setTimeout(() => {
      this._blurTimer = null;
      if (this.data.searchFocused) {
        this.setData({ searchFocused: false });
      }
    }, 180);
  },

  onSearchInput(e) {
    const val = (e && e.detail && e.detail.value) || "";
    this.setData({ q: val });
    if (typeof this._searchTimer === "number") {
      clearTimeout(this._searchTimer);
      this._searchTimer = null;
    }
    const kw = String(val).trim();
    if (!kw) {
      this.setData({ liveMatches: [], searchingLive: false });
      return;
    }
    this.setData({ searchingLive: true });
    this._searchTimer = setTimeout(() => {
      ui.api
        .request("/api/catalog?" + ui.query({ q: kw, limit: 5 }))
        .then((res) => {
          if (String(this.data.q || "").trim() !== kw) return;
          const matches = (res && Array.isArray(res.items) ? res.items : []).map((row) => {
            const d = decorateFeedItem(row, this.data.names);
            return {
              id: d.id,
              title: String((row && row.title) || ""),
              sceneText: d.sceneText,
              priceText: d.priceText,
              unitText: d.unitText,
              image: d.image,
            };
          });
          this.setData({ liveMatches: matches, searchingLive: false });
        })
        .catch(() => {
          this.setData({ liveMatches: [], searchingLive: false });
        });
    }, SEARCH_DEBOUNCE_MS);
  },

  onCloseSearchSuggest() {
    this.setData({ searchFocused: false });
  },

  onClearSearch() {
    this.setData({ q: "", liveMatches: [], searchingLive: false });
    this.loadCatalogFeed("");
  },

  onPickKeyword(e) {
    const kw = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.kw) || "";
    if (!kw) return;
    this.setData({
      q: kw,
      searchFocused: false,
      searchHistory: ui.saveSearchHistory(kw),
    });
    this.loadCatalogFeed("");
    this.scrollToFeed();
  },

  onClearHistory() {
    this.setData({ searchHistory: ui.clearSearchHistory() });
  },

  onSearchSubmit() {
    const kw = String(this.data.q || "").trim();
    this.setData({ searchFocused: false });
    if (kw) {
      this.setData({ searchHistory: ui.saveSearchHistory(kw) });
    }
    this.loadCatalogFeed("");
    this.scrollToFeed();
  },

  /* ---------- Banner & Kingkong & Dual Channels ---------- */
  onBannerChange(e) {
    const idx = Number(e && e.detail && e.detail.current) || 0;
    this.setData({ bannerIndex: idx });
  },

  onTapBanner(e) {
    const idx =
      e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.index !== undefined
        ? Number(e.currentTarget.dataset.index)
        : this.data.bannerIndex;
    const banner = this.data.banners[idx];
    if (!banner) return;
    if (banner.targetScene === "CLEARANCE") {
      ui.go("/subpackages/catalog/pages/clearance/index");
      return;
    }
    if (banner.listingId && !banner.targetCategory) {
      ui.go("/subpackages/catalog/pages/detail/index?id=" + encodeURIComponent(banner.listingId));
      return;
    }
    if (banner.targetCategory) {
      ui.setTabIntent("/pages/category/index", {
        categoryCode: banner.targetCategory,
        scene: banner.targetScene || "WHOLESALE",
      });
      wx.switchTab({ url: "/pages/category/index" });
      return;
    }
    this.onChannelWholesale();
  },

  onTapKingkong(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const code = ds.code || "ALL";
    const name = ds.name || "全部分类";
    ui.setTabIntent("/pages/category/index", {
      categoryCode: code,
      categoryName: name,
    });
    if (typeof wx !== "undefined" && typeof wx.switchTab === "function") {
      wx.switchTab({ url: "/pages/category/index" });
    } else {
      ui.go("/pages/category/index");
    }
  },

  onChannelWholesale() {
    this._rawItems = [];
    this.setData({ activeFeedTab: "WHOLESALE", items: [], cursor: "" });
    this.loadCatalogFeed("");
    this.scrollToFeed();
  },

  onChannelClearance() {
    ui.go("/subpackages/catalog/pages/clearance/index");
  },

  onMoreFlashDeals() {
    this._rawItems = [];
    this.setData({ activeFeedTab: "ALL", items: [], cursor: "" });
    this.loadCatalogFeed("");
    this.scrollToFeed();
  },

  /* ---------- Feed Filter & Cart Orb ---------- */
  onPickFeedTab(e) {
    const key = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.key) || "ALL";
    if (key === this.data.activeFeedTab) return;
    this._rawItems = [];
    this.setData({ activeFeedTab: key, items: [], cursor: "" });
    this.loadCatalogFeed("");
  },

  onImgError(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const listKey = ds.list;
    const idx = Number(ds.index);
    if (!listKey || !Number.isInteger(idx) || idx < 0) return;
    const list = this.data[listKey];
    if (!Array.isArray(list) || !list[idx]) return;
    const item = list[idx];
    if (item._imgErrFinal) return;
    const field = listKey === "kingkongList" ? "icon" : "image";
    const currentSrc = item[field] || "";
    if (listKey === "kingkongList" || listKey === "banners") {
      const fallback = listKey === "kingkongList" ? "/assets/flagship/kk-all.png" : "";
      const nextSrc = currentSrc !== fallback ? fallback : "";
      this.setData({
        [listKey + "[" + idx + "]." + field]: nextSrc,
        [listKey + "[" + idx + "]._imgErrFinal"]: true,
      });
      return;
    }
    if (!item._imgFallbackUsed) {
      const fallback = ui.resolveFallbackProductImage(item, item.scene);
      if (fallback && fallback !== currentSrc) {
        this.setData({
          [listKey + "[" + idx + "].image"]: fallback,
          [listKey + "[" + idx + "]._imgFallbackUsed"]: true,
        });
        return;
      }
    }
    const emptyIcon = "/assets/icons/empty-box.png";
    if (currentSrc !== emptyIcon && !item._imgEmptyTried) {
      this.setData({
        [listKey + "[" + idx + "].image"]: emptyIcon,
        [listKey + "[" + idx + "]._imgFallbackUsed"]: true,
        [listKey + "[" + idx + "]._imgEmptyTried"]: true,
      });
      return;
    }
    this.setData({
      [listKey + "[" + idx + "].image"]: "",
      [listKey + "[" + idx + "]._imgErrFinal"]: true,
    });
  },

  onChannelImgError(e) {
    const key = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.key;
    if (key !== "wholesale" && key !== "clearance") return;
    if (this.data.channelImgFailed && this.data.channelImgFailed[key]) return;
    this.setData({ ["channelImgFailed." + key]: true });
  },

  scrollToFeed() {
    const wxAny = /** @type {any} */ (typeof wx !== "undefined" ? wx : null);
    if (wxAny && typeof wxAny.pageScrollTo === "function" && typeof wxAny.createSelectorQuery === "function") {
      wxAny
        .createSelectorQuery()
        .select("#homeFeedAnchor")
        .boundingClientRect()
        .selectViewport()
        .scrollOffset()
        .exec((res) => {
          const rect = res && res[0];
          const vp = res && res[1];
          if (rect && typeof rect.top === "number") {
            const currentScrollTop = vp && typeof vp.scrollTop === "number" ? vp.scrollTop : 0;
            wxAny.pageScrollTo({
              scrollTop: Math.max(0, rect.top + currentScrollTop - this.data.navTotalHeight),
              duration: 280,
            });
          }
        });
    }
  },

  triggerFlyOrb(e) {
    const self = /** @type {any} */ (this);
    const orb = typeof self.selectComponent === "function" ? self.selectComponent("#flyOrb") : null;
    if (orb && typeof orb.fly === "function") {
      const pt = extractTouchPoint(e);
      orb.fly(pt.x, pt.y);
    }
  },

  onQuickAdd(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id;
    const item = this.data.items.find((x) => x.id === id);
    const isMultiSpec = Boolean(
      item &&
        ((Array.isArray(item.siblingSkus) && item.siblingSkus.length > 1) ||
          item.multiSpec),
    );
    if (id && isMultiSpec) {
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
      this.triggerFlyOrb(e);
    }
    return ui.quickAddToCart(this, e);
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
      this.triggerFlyOrb(e);
    }
    return ui.quickAddToCart(this, { currentTarget: { dataset: { id } } });
  },

  onOpenDetail(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id;
    if (!id) return;
    ui.go("/subpackages/catalog/pages/detail/index?id=" + encodeURIComponent(id));
  },

  onRetryFeed() {
    this.loadCatalogFeed("");
  },

  /* ---------- Bottom Sheets ---------- */
  openSkuLookupSheet() {
    this.setData({ sheetType: "skuLookup", searchFocused: false, skuQuery: "" });
  },

  onSkuInput(e) {
    this.setData({ skuQuery: (e && e.detail && e.detail.value) || "" });
  },

  onSubmitSkuLookup() {
    const kw = String(this.data.skuQuery || "").trim();
    if (!kw) return;
    this.setData({
      q: kw,
      sheetType: "",
      searchHistory: ui.saveSearchHistory(kw),
    });
    this.loadCatalogFeed("");
    this.scrollToFeed();
  },

  openTrustSheet() {
    this.setData({ sheetType: "trust", searchFocused: false });
  },

  onCallSupport() {
    const phone = String(this.data.supportPhone || "").trim();
    if (!phone) return;
    if (typeof wx !== "undefined" && typeof wx.makePhoneCall === "function") {
      wx.makePhoneCall({ phoneNumber: phone });
    } else {
      ui.copyText(phone, "已复制客服电话");
    }
  },

  openHotRankSheet() {
    this.setData({ sheetType: "hotRank", searchFocused: false });
  },

  openQuickRebuySheet() {
    this.setData({
      sheetType: "quickRebuy",
      searchFocused: false,
      hasSession: Boolean(ui.api.session()),
    });
  },

  onPopupVisibleChange(e) {
    if (e && e.detail && e.detail.visible === false) {
      this.setData({ sheetType: "" });
    }
  },

  closeSheet() {
    this.setData({ sheetType: "" });
  },

  noop() {},

  onSheetQuickAdd(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const id = ds.id || "";
    const scene = String(ds.scene || "WHOLESALE").toUpperCase();
    if (!id) return;
    if (scene !== "WHOLESALE") {
      this.setData({ sheetType: "" });
      ui.go("/subpackages/catalog/pages/detail/index?id=" + encodeURIComponent(id));
      return;
    }
    const feedHit = this.data.items.find((x) => x.id === id);
    if (feedHit) {
      const isMultiSpec = Boolean(
        (Array.isArray(feedHit.siblingSkus) && feedHit.siblingSkus.length > 1) ||
          feedHit.multiSpec,
      );
      if (isMultiSpec) {
        this.setData({ sheetType: "" });
        ui.go("/subpackages/catalog/pages/detail/index?id=" + encodeURIComponent(id));
        return Promise.resolve();
      }
      if (ui.api.session()) {
        this.triggerFlyOrb(e);
      }
      return ui.quickAddToCart(this, e);
    }
    if (!ui.api.requireLogin()) return;
    this.triggerFlyOrb(e);
    const minQty = Math.max(1, Number(ds.moq) || 1);
    const unit = ds.unit || "件";
    return ui.run(this, async () => {
      const nextCart = await ui.api.command("cart.batchChange", {
        items: [{ listingId: id, delta: minQty, selected: true }],
      });
      ui.syncCartBadge(nextCart);
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "已加购 +" + minQty + unit, icon: "success" });
      }
    });
  },

  onQuickRebuyOne(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const id = ds.id || "";
    const qty = Math.max(1, Number(ds.qty) || 1);
    const unit = ds.unit || "件";
    if (!id) return;
    if (!ui.api.requireLogin()) return;
    return ui.run(this, async () => {
      const nextCart = await ui.api.command("cart.batchChange", {
        items: [{ listingId: id, delta: qty, selected: true }],
      });
      ui.syncCartBadge(nextCart);
      this.setData({ sheetType: "" });
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "已导入 " + qty + unit + " 至购物车", icon: "success" });
      }
      if (typeof wx !== "undefined" && typeof wx.switchTab === "function") {
        wx.switchTab({ url: "/pages/cart/index" });
      }
    });
  },

  onGoLogin() {
    this.setData({ sheetType: "" });
    ui.go("/subpackages/service/pages/login/index");
  },

  onBrowseCategory() {
    this.setData({ sheetType: "" });
    if (typeof wx !== "undefined" && typeof wx.switchTab === "function") {
      wx.switchTab({ url: "/pages/category/index" });
    }
  },
});
