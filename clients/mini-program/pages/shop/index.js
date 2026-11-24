const ui = require("../../utils/ui");
const { api, run } = ui;

Page({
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
  onPullDownRefresh() {
    this.reload().then(() => {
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
  pickScene(e) {
    this.setData({
      scene: e.currentTarget.dataset.scene || "",
      rawItems: [],
      items: [],
      cursor: "",
    });
    return this.load("");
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
      const nextRaw = (cursor ? this.data.rawItems : []).concat(
        (p.items || []).map((x) => ui.decorateListing(x, this.data.names)),
      );
      this.applyView(nextRaw, {
        cursor: p.nextCursor || "",
        loaded: true,
      });
    });
  },
  quickAction(e) {
    return ui.quickAddToCart(this, e);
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
