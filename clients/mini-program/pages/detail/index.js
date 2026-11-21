const { api, run, money, form } = require("../../utils/ui");
Page({
  data: {
    id: "",
    item: null,
    qty: "1",
    message: "",
    visitAt: "",
    busy: false,
    error: "",
  },
  onLoad(o) {
    this.setData({ id: o.id || "" });
  },
  onShow() {
    this.load();
  },
  input(e) {
    this.setData(form(e));
  },
  load() {
    return run(this, async () => {
      const x = await api.request(
        "/api/catalog/" + encodeURIComponent(this.data.id),
      );
      const images = x.disclosure ? x.disclosure.images : x.images;
      this.setData({
        item: Object.assign(x, {
          priceText: money(x.priceCents),
          freightText: money(x.deliveryFeeCents),
          tiers: (x.tiers || []).map((t) =>
            Object.assign(t, { priceText: money(t.unitPriceCents) }),
          ),
        }),
        images: images.map((id) => api.url("/api/media/" + x.id + "/" + id)),
        qty: String(x.minOrderQty || 1),
      });
    });
  },
  buy() {
    if (!api.requireLogin()) return;
    wx.setStorageSync("market.checkout.selections", [
      {
        listingId: this.data.id,
        quantity: Number(this.data.qty),
        quotationId: "",
      },
    ]);
    wx.navigateTo({ url: "/pages/checkout/index" });
  },
  add() {
    if (!api.requireLogin()) return;
    return run(this, async () => {
      const c = await api.request("/api/cart");
      await api.command("cart.change", {
        listingId: this.data.id,
        quantity: Number(this.data.qty),
        expectedVersion: c.version,
      });
      wx.showToast({ title: "进货车已保存", icon: "success" });
    });
  },
  inquire() {
    if (!api.requireLogin()) return;
    return run(this, async () => {
      await api.command("quotation.request", {
        lotId: this.data.id,
        quantity: Number(this.data.qty),
        message: this.data.message,
      });
      wx.navigateTo({ url: "/pages/quotes/index" });
    });
  },
  appointment() {
    if (!api.requireLogin()) return;
    return run(this, async () => {
      const dt = new Date(this.data.visitAt);
      if (!Number.isFinite(dt.getTime()))
        throw new Error("请输入含时区的时间，例如2027-01-01T10:00:00+08:00");
      await api.command("appointment.request", {
        lotId: this.data.id,
        requestedAt: dt.toISOString(),
        message: this.data.message,
      });
      wx.showToast({ title: "申请已提交，不锁货", icon: "none" });
    });
  },
});
