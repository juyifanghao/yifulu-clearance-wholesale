const ui = require("../../utils/ui");
const { api, run, money, state } = ui;

Page({
  data: {
    items: [],
    loaded: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onShow() {
    if (!api.session()) {
      this.setData({
        items: [],
        loaded: false,
        authState: "LOGIN_REQUIRED",
        error: "",
        errorRef: "",
      });
      return;
    }
    this.load();
  },
  onPullDownRefresh() {
    if (!api.session()) {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
      return;
    }
    this.load().then(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },
  load() {
    return run(this, async () => {
      const items = await api.all("quotes");
      const titles = {};
      if (api && typeof api.request === "function") {
        const lotIds = [];
        for (const q of items) {
          if (q.lotId && !lotIds.includes(q.lotId)) lotIds.push(q.lotId);
        }
        await Promise.all(
          lotIds.map((lotId) =>
            api
              .request("/api/catalog/" + encodeURIComponent(lotId))
              .then((detail) => {
                if (detail) {
                  titles[lotId] = {
                    title: detail.title,
                    merchantName: detail.merchantName,
                  };
                }
              })
              .catch(() => null),
          ),
        );
      }
      this.setData({
        loaded: true,
        items: items.map((x) => {
          const meta = (x.lotId && titles[x.lotId]) || null;
          const shortNo = "#" + ui.shortId(x.id);
          return Object.assign({}, x, {
            shortNo,
            lotTitle: (meta && meta.title) || "清仓议价商品",
            merchantName: (meta && meta.merchantName) || "",
            goodsText: money(x.goodsTotalCents),
            hasQuotePrice: Number(x.goodsTotalCents) > 0,
            stateText: state(x.state),
            expiresText: ui.timeText(x.expiresAt),
          });
        }),
      });
    });
  },
  accept(e) {
    return run(this, async () => {
      await api.command("quotation.accept", {
        quotationId: e.currentTarget.dataset.id,
      });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  acceptAndBuy(e) {
    const id = e.currentTarget.dataset.id;
    const q = this.data.items.find((x) => x.id === id);
    if (!q) return Promise.resolve();
    return run(this, async () => {
      await api.command("quotation.accept", { quotationId: id });
      wx.setStorageSync("market.checkout.selections", [
        { listingId: q.lotId, quantity: q.quantity, quotationId: q.id },
      ]);
      ui.go("/pages/checkout/index");
    });
  },
  buy(e) {
    const q = this.data.items.find((x) => x.id === e.currentTarget.dataset.id);
    if (!q) return;
    wx.setStorageSync("market.checkout.selections", [
      { listingId: q.lotId, quantity: q.quantity, quotationId: q.id },
    ]);
    ui.go("/pages/checkout/index");
  },
  openDetail(e) {
    const lotId = e.currentTarget.dataset.lotId;
    if (!lotId) return;
    ui.go("/pages/detail/index?id=" + encodeURIComponent(lotId));
  },
});
