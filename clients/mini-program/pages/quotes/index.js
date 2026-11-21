const { api, run, money, state } = require("../../utils/ui");
Page({
  data: { items: [], busy: false, error: "" },
  onShow() {
    if (api.requireLogin()) this.load();
  },
  load() {
    return run(this, async () => {
      const items = await api.all("quotes");
      this.setData({
        items: items.map((x) =>
          Object.assign(x, {
            goodsText: money(x.goodsTotalCents),
            stateText: state(x.state),
          }),
        ),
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
  buy(e) {
    const q = this.data.items.find((x) => x.id === e.currentTarget.dataset.id);
    wx.setStorageSync("market.checkout.selections", [
      { listingId: q.lotId, quantity: q.quantity, quotationId: q.id },
    ]);
    wx.navigateTo({ url: "/pages/checkout/index" });
  },
});
