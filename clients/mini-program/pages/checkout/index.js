const ui = require("../../utils/ui");
const { api, run, money, form } = ui;

Page({
  data: {
    selections: [],
    previewItems: [],
    shopName: "",
    shopPickupAddress: "",
    shopPhone: "",
    deliveryMethods: ["SHIP", "PICKUP"],
    allowShip: true,
    allowPickup: true,
    method: "SHIP",
    receiver: "",
    phone: "",
    address: "",
    quote: null,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onLoad() {
    const selections = wx.getStorageSync("market.checkout.selections") || [];
    this.setData({ selections });
    if (selections.length && api && typeof api.request === "function") {
      this.loadContext(selections);
    }
  },
  onShow() {
    if (api && typeof api.requireLogin === "function") {
      api.requireLogin();
    }
  },
  async loadContext(selections) {
    try {
      const details = await Promise.all(
        selections.map((s) =>
          api
            .request("/api/catalog/" + encodeURIComponent(s.listingId))
            .catch(() => null),
        ),
      );
      const valid = details.filter(Boolean);
      const previewItems = selections.map((s, idx) => {
        const d = details[idx];
        const unit = d
          ? d.scene === "CLEARANCE"
            ? d.saleMode === "TAKE_ALL"
              ? "整批"
              : "件"
            : d.unit || "件"
          : "件";
        return {
          listingId: s.listingId,
          title: (d && d.title) || s.listingId,
          specSummary: d ? ui.specText(d.specs) : "",
          quantity: s.quantity,
          unit,
          negotiated: !!s.quotationId,
        };
      });
      let allowShip = true;
      let allowPickup = true;
      for (const d of valid) {
        const methods = d.deliveryMethods || [];
        if (methods.length) {
          if (!methods.includes("SHIP")) allowShip = false;
          if (!methods.includes("PICKUP")) allowPickup = false;
        }
      }
      const deliveryMethods = [];
      if (allowShip) deliveryMethods.push("SHIP");
      if (allowPickup) deliveryMethods.push("PICKUP");
      if (!deliveryMethods.length) deliveryMethods.push("SHIP", "PICKUP");
      let method = this.data.method;
      if (!deliveryMethods.includes(method)) method = deliveryMethods[0];

      let shopName = (valid[0] && valid[0].merchantName) || "";
      let shopPickupAddress = "";
      let shopPhone = "";
      if (valid[0] && valid[0].merchantId) {
        const shop = await api
          .request("/api/shops/" + encodeURIComponent(valid[0].merchantId))
          .catch(() => null);
        if (shop) {
          shopName = shop.shopName || shopName;
          shopPickupAddress = shop.pickupAddress || "";
          shopPhone = shop.servicePhone || "";
        }
      }
      const nextAddress =
        method === "PICKUP" && !this.data.address
          ? shopPickupAddress || "到店自提"
          : this.data.address;
      this.setData({
        previewItems,
        shopName,
        shopPickupAddress,
        shopPhone,
        deliveryMethods,
        allowShip: deliveryMethods.includes("SHIP"),
        allowPickup: deliveryMethods.includes("PICKUP"),
        method,
        address: nextAddress,
      });
    } catch (ignored) {
      /* 摘要辅助查询失败不阻断服务端 checkout.preview 主链路。 */
    }
  },
  input(e) {
    this.setData(Object.assign(form(e), { quote: null }));
  },
  pickMethod(e) {
    const next = e.currentTarget.dataset.method;
    if (!next || !this.data.deliveryMethods.includes(next)) return;
    let address = this.data.address;
    if (next === "PICKUP" && !address) {
      address = this.data.shopPickupAddress || "到店自提";
    } else if (
      next === "SHIP" &&
      (address === "到店自提" || address === this.data.shopPickupAddress)
    ) {
      address = "";
    }
    this.setData({ method: next, address, quote: null });
  },
  pick(e) {
    const next = this.data.deliveryMethods[Number(e.detail.value)] || "SHIP";
    this.pickMethod({ currentTarget: { dataset: { method: next } } });
  },
  preview() {
    return run(this, async () => {
      const addressValue =
        this.data.method === "PICKUP" && !String(this.data.address || "").trim()
          ? this.data.shopPickupAddress || "到店自提"
          : this.data.address;
      const q = await api.command("checkout.preview", {
        selections: this.data.selections,
        delivery: {
          method: this.data.method,
          receiver: this.data.receiver,
          phone: this.data.phone,
          address: addressValue,
        },
      });
      const pricingMap = {};
      for (const p of q.pricingBreakdown || []) {
        pricingMap[p.lineId] = p;
      }
      const lines = (q.lines || []).map((x) => {
        const p = pricingMap[x.lineId] || null;
        return Object.assign({}, x, {
          goodsText: money(x.goodsCents),
          unitPriceText: p ? money(p.unitPriceCents) : "",
          explain: p ? p.explain : "",
        });
      });
      this.setData({
        address: addressValue,
        quote: Object.assign({}, q, {
          goodsText: money(q.goodsCents),
          freightText: money(q.freightCents),
          totalText: money(q.totalCents),
          expiresText: ui.timeText(q.expiresAt),
          deliveryText: ui.label(
            "delivery",
            (q.delivery && q.delivery.method) || this.data.method,
          ),
          lines,
        }),
      });
    });
  },
  submit() {
    if (!this.data.quote) return Promise.resolve();
    return run(this, async () => {
      const result = await api.command(
        "order.place",
        { checkoutQuoteId: this.data.quote.id },
        "place." + this.data.quote.id,
      );
      wx.removeStorageSync("market.checkout.selections");
      ui.go("/pages/order/index?id=" + encodeURIComponent(result.id), {
        redirect: true,
      });
    });
  },
  backCart() {
    ui.go("/pages/cart/index");
  },
});
