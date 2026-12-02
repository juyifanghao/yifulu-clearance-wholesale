const ui = require("../../utils/ui");
const {
  createCatalogListHandlers,
  loadCatalogPage,
} = require("../../utils/catalogPager");
const { api, run } = ui;

Page({
  ...createCatalogListHandlers("reload"),
  data: {
    merchantId: "",
    shop: null,
    shopInitial: "",
    pickupPoints: [],
    shopCategories: [],
    names: {},
    scene: "",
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
    this.setData({ merchantId });
    this.reload();
  },
  onShow() {
    ui.refreshCartBadge();
  },
  pickScene(e) {
    this.setData({
      scene: e.currentTarget.dataset.scene || "",
      rawItems: [],
      items: [],
      cursor: "",
    });
    return this.load("");
  },
  reload() {
    this.setData({
      shop: null,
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
          api.request("/api/categories"),
        ]);
        const names = ui.categoryNames(categories);
        const pickupPoints = Array.isArray(shop.pickupPoints)
          ? shop.pickupPoints.filter((p) => p && p.enabled !== false)
          : [];
        this.setData({
          shop,
          shopInitial: String(shop.shopName || "店").slice(0, 1),
          names,
          pickupPoints,
          shopCategories: (shop.categories || []).map((c) => names[c] || c),
        });
        if (typeof wx.setNavigationBarTitle === "function" && shop.shopName) {
          wx.setNavigationBarTitle({ title: shop.shopName });
        }
      }
      await loadCatalogPage(this, {
        merchantId: this.data.merchantId,
        scene: this.data.scene,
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
});
