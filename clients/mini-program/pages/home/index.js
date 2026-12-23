const ui = require("../../utils/ui");
const brand = require("../../generated/brand");
const capabilities = require("../../utils/capabilities");
const {
  createCatalogListHandlers,
  searchHandlers,
  loadCatalogPage,
} = require("../../utils/catalogPager");
const { api, run } = ui;

const baseListHandlers = createCatalogListHandlers();

function resolveHomeBrandSub(caps) {
  if (caps && !caps.wholesaleEnabled && caps.clearanceEnabled) {
    return "企业清仓 · 工业尾货";
  }
  return (caps && caps.homeBrandSub) || "源头批发 · 企业清仓";
}

function resolveHomeShareTitle(wholesaleEnabled, clearanceEnabled) {
  if (!wholesaleEnabled && clearanceEnabled) {
    return `${brand.brandName} · 企业清仓与工业尾货`;
  }
  return clearanceEnabled
    ? `${brand.brandName} · 批发直采与企业清仓`
    : `${brand.brandName} · 源头阶梯批发`;
}

Page({
  ...baseListHandlers,
  ...searchHandlers,
  data: {
    brandName: brand.brandName,
    brandLogoMark: brand.logoMark,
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
    wholesaleEnabled: true,
    clearanceEnabled: true,
    factorySellerEnabled: true,
    homeWholesalePill: "工厂直供·阶梯价",
    homeBrandSub: "源头批发 · 企业清仓",
    siteNotice: "",
    dismissedSiteNotice: "",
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
    const cachedCaps = capabilities.readCachedCapabilities();
    const initPatch = { searchHistory: ui.getSearchHistory() };
    if (cachedCaps) {
      Object.assign(initPatch, {
        wholesaleEnabled: cachedCaps.wholesaleEnabled,
        clearanceEnabled: cachedCaps.clearanceEnabled,
        factorySellerEnabled: cachedCaps.factorySellerEnabled,
        homeWholesalePill: cachedCaps.homeWholesalePill,
        homeBrandSub: resolveHomeBrandSub(cachedCaps),
      });
      if (!cachedCaps.wholesaleEnabled) {
        initPatch.sampleOnly = false;
        initPatch.mixedBatchOnly = false;
      }
      if (!cachedCaps.clearanceEnabled) {
        initPatch.inspectionOnly = false;
      }
    }
    this.setData(initPatch);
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
  toggleSampleOnly() {
    if (!this.data.wholesaleEnabled) {
      if (this.data.sampleOnly) {
        this.setData({ sampleOnly: false });
      }
      return Promise.resolve();
    }
    return baseListHandlers.toggleSampleOnly.call(this);
  },
  toggleMixedBatchOnly() {
    if (!this.data.wholesaleEnabled) {
      if (this.data.mixedBatchOnly) {
        this.setData({ mixedBatchOnly: false });
      }
      return Promise.resolve();
    }
    return baseListHandlers.toggleMixedBatchOnly.call(this);
  },
  toggleInspectionOnly() {
    if (!this.data.clearanceEnabled) {
      if (this.data.inspectionOnly) {
        this.setData({ inspectionOnly: false });
      }
      return Promise.resolve();
    }
    return baseListHandlers.toggleInspectionOnly.call(this);
  },
  load(cursor, opts) {
    const forceRefresh = Boolean(opts && opts.forceRefresh === true);
    return run(this, async () => {
      if (!this.data.healthChecked || (!cursor && forceRefresh)) {
        const h = await Promise.resolve()
          .then(() => api.request("/api/health"))
          .catch(() => null);
        capabilities.persistHealthCapabilities(h);
        const caps = capabilities.resolveDeploymentCapabilities(h);
        /** @type {Record<string, unknown>} */
        const patch = {
          healthChecked: true,
          wholesaleEnabled: caps.wholesaleEnabled,
          clearanceEnabled: caps.clearanceEnabled,
          factorySellerEnabled: caps.factorySellerEnabled,
          homeWholesalePill: caps.homeWholesalePill,
          homeBrandSub: resolveHomeBrandSub(caps),
        };
        if (h && typeof h === "object") {
          patch.siteNotice =
            typeof h.siteNotice === "string" ? h.siteNotice.trim() : "";
        }
        if (
          (!caps.clearanceEnabled && this.data.scene === "CLEARANCE") ||
          (!caps.wholesaleEnabled && this.data.scene === "WHOLESALE")
        ) {
          patch.scene = "";
        }
        if (!caps.wholesaleEnabled) {
          if (this.data.sampleOnly) patch.sampleOnly = false;
          if (this.data.mixedBatchOnly) patch.mixedBatchOnly = false;
        }
        if (!caps.clearanceEnabled && this.data.inspectionOnly) {
          patch.inspectionOnly = false;
        }
        this.setData(patch);
      }
      let activeCategory = this.data.category;
      if (!this.data.categories.length || (!cursor && forceRefresh)) {
        const categories = await api.request("/api/categories");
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
      const effectiveScene =
        (!this.data.clearanceEnabled && this.data.scene === "CLEARANCE") ||
        (!this.data.wholesaleEnabled && this.data.scene === "WHOLESALE")
          ? ""
          : this.data.scene;
      await loadCatalogPage(this, {
        scene: effectiveScene,
        q: this.data.q,
        category: activeCategory,
        sortBy: this.data.sortBy !== "DEFAULT" ? this.data.sortBy : "",
        inStockOnly: this.data.onlyInStock ? true : "",
        singleUnitOnly: this.data.singleUnitOnly ? true : "",
        sampleOnly:
          this.data.wholesaleEnabled && this.data.sampleOnly ? true : "",
        mixedBatchOnly:
          this.data.wholesaleEnabled && this.data.mixedBatchOnly ? true : "",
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
  dismissSiteNotice() {
    if (this.data.siteNotice) {
      this.setData({ dismissedSiteNotice: this.data.siteNotice });
    }
  },
  onShareAppMessage() {
    return {
      title: resolveHomeShareTitle(
        this.data.wholesaleEnabled,
        this.data.clearanceEnabled,
      ),
      path: "/pages/home/index",
    };
  },
  onShareTimeline() {
    return {
      title: resolveHomeShareTitle(
        this.data.wholesaleEnabled,
        this.data.clearanceEnabled,
      ),
      query: "",
    };
  },
});
