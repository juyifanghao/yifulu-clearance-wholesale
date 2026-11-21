const { api, run, money, form } = require("../../utils/ui");
Page({
  data: {
    selections: [],
    deliveryMethods: ["SHIP", "PICKUP"],
    method: "SHIP",
    receiver: "",
    phone: "",
    address: "",
    quote: null,
    busy: false,
    error: "",
  },
  onLoad() {
    this.setData({
      selections: wx.getStorageSync("market.checkout.selections") || [],
    });
  },
  onShow() {
    api.requireLogin();
  },
  input(e) {
    this.setData(Object.assign(form(e), { quote: null }));
  },
  pick(e) {
    this.setData({
      method: this.data.deliveryMethods[Number(e.detail.value)],
      quote: null,
    });
  },
  preview() {
    return run(this, async () => {
      const q = await api.command("checkout.preview", {
        selections: this.data.selections,
        delivery: {
          method: this.data.method,
          receiver: this.data.receiver,
          phone: this.data.phone,
          address: this.data.address,
        },
      });
      this.setData({
        quote: Object.assign(q, {
          goodsText: money(q.goodsCents),
          freightText: money(q.freightCents),
          totalText: money(q.totalCents),
          lines: q.lines.map((x) =>
            Object.assign(x, { goodsText: money(x.goodsCents) }),
          ),
        }),
      });
    });
  },
  submit() {
    if (!this.data.quote) return;
    return run(this, async () => {
      const result = await api.command(
        "order.place",
        { checkoutQuoteId: this.data.quote.id },
        "place." + this.data.quote.id,
      );
      wx.removeStorageSync("market.checkout.selections");
      wx.redirectTo({ url: "/pages/order/index?id=" + result.id });
    });
  },
});
