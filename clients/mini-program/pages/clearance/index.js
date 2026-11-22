const ui = require("../../utils/ui");
const { api, run } = ui;
const SCENE = "CLEARANCE";

Page({
  data: {
    scene: SCENE,
    items: [],
    categories: [],
    names: {},
    category: "",
    q: "",
    cursor: "",
    loaded: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onLoad(o) {
    if (o && o.q) this.setData({ q: o.q });
    this.search();
  },
  onShow() {
    const pending = wx.getStorageSync("market.pending.search");
    if (pending && pending.scene === SCENE) {
      wx.removeStorageSync("market.pending.search");
      this.setData({ q: pending.q || "" });
      this.search();
    }
  },
  onPullDownRefresh() {
    this.search().then(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },
  onReachBottom() {
    if (this.data.cursor) this.more();
  },
  input(e) {
    this.setData({ q: e.detail.value });
  },
  clearSearch() {
    this.setData({ q: "" });
    return this.search();
  },
  pickCategory(e) {
    this.setData({ category: e.currentTarget.dataset.code || "" });
    return this.search();
  },
  search() {
    this.setData({ items: [], cursor: "" });
    return this.load("");
  },
  more() {
    return this.load(this.data.cursor);
  },
  load(cursor) {
    return run(this, async () => {
      if (!this.data.categories.length) {
        const categories = await api.request("/api/categories?scene=" + SCENE);
        this.setData({ categories, names: ui.categoryNames(categories) });
      }
      const p = await api.request(
        "/api/catalog?" +
          ui.query({
            scene: SCENE,
            q: this.data.q,
            category: this.data.category,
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
});
