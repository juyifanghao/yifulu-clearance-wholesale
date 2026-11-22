const ui = require("../../utils/ui");
const { api, run } = ui;

Page({
  data: {
    merchantId: "",
    shop: null,
    pickupPoints: [],
    shopCategories: [],
    names: {},
    scene: "",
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
  onPullDownRefresh() {
    this.reload().then(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },
  onReachBottom() {
    if (this.data.cursor) this.more();
  },
  pickScene(e) {
    this.setData({
      scene: e.currentTarget.dataset.scene || "",
      items: [],
      cursor: "",
    });
    return this.load("");
  },
  reload() {
    this.setData({ shop: null, items: [], cursor: "", loaded: false });
    return this.load("");
  },
  more() {
    return this.load(this.data.cursor);
  },
  load(cursor) {
    return run(this, async () => {
      if (!this.data.merchantId) {
        throw new Error("未指定店铺编号");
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
      const p = await api.request(
        "/api/catalog?" +
          ui.query({
            merchantId: this.data.merchantId,
            scene: this.data.scene,
            cursor,
          }),
      );
      this.setData({
        items: (cursor ? this.data.items : []).concat(
          (p.items || []).map((x) => ui.decorateListing(x, this.data.names)),
        ),
        cursor: p.nextCursor || "",
        loaded: true,
      });
    });
  },
  call() {
    const phone = this.data.shop && this.data.shop.servicePhone;
    if (phone && typeof wx.makePhoneCall === "function") {
      wx.makePhoneCall({ phoneNumber: phone });
    }
  },
  openDetail(e) {
    ui.go(
      "/pages/detail/index?id=" +
        encodeURIComponent(e.currentTarget.dataset.id),
    );
  },
  openShop() {
    /* 已在当前店铺主页，不重复压栈跳转。 */
  },
});
