const ui = require("../../utils/ui");
const { api, run } = ui;

Page({
  data: {
    items: [],
    categories: [],
    names: {},
    scene: "",
    category: "",
    q: "",
    cursor: "",
    loaded: false,
    loggedIn: false,
    userId: "",
    accountText: "",
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onLoad() {
    this.search();
  },
  onShow() {
    const s = api.session();
    const uid = (s && s.userId) || "";
    this.setData({
      loggedIn: !!s,
      userId: uid,
      accountText: uid ? ui.accountLabel(uid) : "",
    });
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
  pickScene(e) {
    this.setData({ scene: e.currentTarget.dataset.scene || "" });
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
        const categories = await api.request("/api/categories");
        this.setData({ categories, names: ui.categoryNames(categories) });
      }
      const p = await api.request(
        "/api/catalog?" +
          ui.query({
            scene: this.data.scene,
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
