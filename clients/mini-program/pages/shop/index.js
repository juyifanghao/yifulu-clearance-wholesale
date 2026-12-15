const ui = require("../../utils/ui");
const { shopLogoUrl, sortPickupPoints } = require("../../utils/format");
const {
  createCatalogListHandlers,
  loadCatalogPage,
} = require("../../utils/catalogPager");
const { buildShopSharePayload } = require("../../utils/shareCard");
const { summarizeTaxPolicy } = require("../../utils/invoice");
const { api, run } = ui;

Page({
  ...createCatalogListHandlers("reload"),
  data: {
    merchantId: "",
    shop: null,
    shopInitial: "",
    shopLogoSrc: "",
    logoFailed: false,
    taxPolicySummary: "",
    pickupPoints: [],
    shopCategories: [],
    names: {},
    scene: "",
    clearanceEnabled: true,
    wholesaleEnabled: true,
    healthChecked: false,
    sortBy: "DEFAULT",
    onlyInStock: false,
    rawItems: [],
    items: [],
    cursor: "",
    loaded: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onLoad(o) {
    const merchantId = (o && (o.merchantId || o.id)) || "";
    try {
      const stored = wx.getStorageSync("market.enabledScenes");
      if (Array.isArray(stored)) {
        this.applyEnabledScenes(stored, false);
      }
    } catch (ignored) {}
    this.setData({ merchantId, shopLogoSrc: "", logoFailed: false });
    this.reload();
  },
  onShow() {
    ui.refreshCartBadge();
    return this.syncCapabilities();
  },
  applyEnabledScenes(enabledScenes, markChecked) {
    const hasList = Array.isArray(enabledScenes);
    const wholesaleEnabled = !hasList || enabledScenes.includes("WHOLESALE");
    const clearanceEnabled = !hasList || enabledScenes.includes("CLEARANCE");
    /** @type {Record<string, unknown>} */
    const patch = { wholesaleEnabled, clearanceEnabled };
    if (markChecked) patch.healthChecked = true;
    let sceneChanged = false;
    if (!clearanceEnabled && this.data.scene === "CLEARANCE") {
      patch.scene = "";
      sceneChanged = true;
    } else if (!wholesaleEnabled && this.data.scene === "WHOLESALE") {
      patch.scene = "";
      sceneChanged = true;
    }
    this.setData(patch);
    return sceneChanged;
  },
  async syncCapabilities() {
    if (this.data.healthChecked) return;
    const h = await Promise.resolve()
      .then(() => api.request("/api/health"))
      .catch(() => null);
    if (h && Array.isArray(h.enabledScenes)) {
      try {
        wx.setStorageSync("market.enabledScenes", h.enabledScenes);
      } catch (ignored) {}
    }
    const sceneChanged = this.applyEnabledScenes(
      h && Array.isArray(h.enabledScenes) ? h.enabledScenes : null,
      true,
    );
    if (sceneChanged && this.data.loaded && this.data.merchantId) {
      this.setData({ rawItems: [], items: [], cursor: "" });
      await this.load("");
    }
  },
  onLogoError() {
    if (!this.data.logoFailed) {
      this.setData({ logoFailed: true });
    }
  },
  pickScene(e) {
    const nextScene = e.currentTarget.dataset.scene || "";
    if (nextScene === "CLEARANCE" && !this.data.clearanceEnabled) {
      return Promise.resolve();
    }
    if (nextScene === "WHOLESALE" && !this.data.wholesaleEnabled) {
      return Promise.resolve();
    }
    this.setData({
      scene: nextScene,
      rawItems: [],
      items: [],
      cursor: "",
    });
    return this.load("");
  },
  reload() {
    this.setData({
      shop: null,
      shopInitial: "",
      shopLogoSrc: "",
      logoFailed: false,
      taxPolicySummary: "",
      rawItems: [],
      items: [],
      cursor: "",
      loaded: false,
    });
    return this.load("");
  },
  load(cursor) {
    return run(this, async () => {
      if (!this.data.merchantId) {
        throw new Error("未找到该店铺");
      }
      if (!this.data.shop) {
        const [shop, categories] = await Promise.all([
          api.request(
            "/api/shops/" + encodeURIComponent(this.data.merchantId),
          ),
          api.request("/api/categories").catch(() => []),
        ]);
        const names = ui.categoryNames(categories);
        const pickupPoints = sortPickupPoints(
          Array.isArray(shop.pickupPoints)
            ? shop.pickupPoints.filter((p) => p && p.enabled !== false)
            : [],
        );
        const hasLogoRef = Boolean(
          shop && typeof shop.logoRef === "string" && shop.logoRef.trim(),
        );
        const resolvedMerchantId =
          (shop && shop.merchantId) || this.data.merchantId;
        const shopLogoSrc = hasLogoRef ? shopLogoUrl(resolvedMerchantId) : "";
        const taxPolicySummary = summarizeTaxPolicy(shop.taxPolicy);
        this.setData({
          shop,
          shopInitial: String(shop.shopName || "店").slice(0, 1),
          shopLogoSrc,
          logoFailed: false,
          taxPolicySummary,
          names,
          pickupPoints,
          shopCategories: ui.resolveShopCategories(shop.categories, names),
        });
        if (typeof wx.setNavigationBarTitle === "function" && shop.shopName) {
          wx.setNavigationBarTitle({ title: shop.shopName });
        }
      }
      const effectiveScene =
        (!this.data.clearanceEnabled && this.data.scene === "CLEARANCE") ||
        (!this.data.wholesaleEnabled && this.data.scene === "WHOLESALE")
          ? ""
          : this.data.scene;
      await loadCatalogPage(this, {
        merchantId: this.data.merchantId,
        scene: effectiveScene,
        sortBy: this.data.sortBy !== "DEFAULT" ? this.data.sortBy : "",
        inStockOnly: this.data.onlyInStock ? true : "",
        cursor,
      });
    });
  },
  call() {
    const phone = this.data.shop && this.data.shop.servicePhone;
    if (phone && typeof wx.makePhoneCall === "function") {
      wx.makePhoneCall({ phoneNumber: phone });
    }
  },
  callStore(e) {
    const phone = e.currentTarget.dataset.phone;
    if (phone && typeof wx.makePhoneCall === "function") {
      wx.makePhoneCall({ phoneNumber: phone });
    }
  },
  openShop() {
    /* 已在当前店铺主页，不重复压栈跳转。 */
  },
  onShareAppMessage() {
    const shop = this.data.shop || {};
    return buildShopSharePayload(
      Object.assign({}, shop, {
        merchantId: this.data.merchantId || shop.merchantId || "",
        shopLogoSrc: this.data.logoFailed ? "" : this.data.shopLogoSrc || "",
      }),
    );
  },
  onShareTimeline() {
    const shop = this.data.shop || {};
    const merchantId = String(
      this.data.merchantId || shop.merchantId || "",
    ).trim();
    const payload = buildShopSharePayload(
      Object.assign({}, shop, {
        merchantId,
        shopLogoSrc: this.data.logoFailed ? "" : this.data.shopLogoSrc || "",
      }),
    );
    return {
      title: payload.title,
      query: merchantId ? "merchantId=" + encodeURIComponent(merchantId) : "",
      imageUrl: payload.imageUrl || "",
    };
  },
});
