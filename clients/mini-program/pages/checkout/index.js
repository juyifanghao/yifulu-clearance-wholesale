const ui = require("../../utils/ui");
const { api, run, money, form } = ui;

function normalizePickupPoints(rawList, activeId) {
  const clean = (Array.isArray(rawList) ? rawList : []).filter(
    (p) => p && p.id && p.enabled !== false,
  );
  const chosenId = clean.some((p) => p.id === activeId)
    ? activeId
    : clean.length
      ? clean[0].id
      : "";
  const list = clean.map((p) =>
    Object.assign({}, p, {
      selected: p.id === chosenId,
    }),
  );
  const selected = list.find((p) => p.id === chosenId) || null;
  return { list, chosenId, selected };
}

Page({
  data: {
    selections: [],
    previewItems: [],
    shopName: "",
    shopMeta: null,
    shopPickupAddress: "",
    shopPhone: "",
    pickupPoints: [],
    pickupPointId: "",
    selectedPickupPoint: null,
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
    const savedContact = wx.getStorageSync("market.checkout.contact");
    const init = { selections };
    if (savedContact && typeof savedContact === "object") {
      if (savedContact.receiver) init.receiver = savedContact.receiver;
      if (savedContact.phone) init.phone = savedContact.phone;
      if (savedContact.address) init.address = savedContact.address;
    }
    this.setData(init);
    if (selections.length && api && typeof api.request === "function") {
      this.loadContext(selections);
    }
  },
  onShow() {
    if (api && typeof api.requireLogin === "function") {
      api.requireLogin();
    }
  },
  canAutoPreview() {
    const hasSelections =
      Array.isArray(this.data.selections) && this.data.selections.length > 0;
    const hasReceiver = Boolean(String(this.data.receiver || "").trim());
    const hasPhone = String(this.data.phone || "").trim().length >= 7;
    if (!hasSelections || !hasReceiver || !hasPhone) return false;
    if (this.data.method === "PICKUP") {
      return this.data.pickupPoints.length > 0
        ? Boolean(this.data.pickupPointId)
        : true;
    }
    return Boolean(String(this.data.address || "").trim());
  },
  autoPreview() {
    if (!this.data.quote && !this.data.busy && this.canAutoPreview()) {
      return this.preview();
    }
    return Promise.resolve();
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
          title: (d && d.title) || "待结算商品",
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
      let sellerType = (valid[0] && valid[0].sellerType) || "";
      let shopPickupAddress = "";
      let shopPhone = "";
      let rawPoints =
        valid[0] && Array.isArray(valid[0].pickupPoints)
          ? valid[0].pickupPoints
          : [];
      if (valid[0] && valid[0].merchantId) {
        const shop = await api
          .request("/api/shops/" + encodeURIComponent(valid[0].merchantId))
          .catch(() => null);
        if (shop) {
          shopName = shop.shopName || shopName;
          sellerType = shop.sellerType || sellerType;
          shopPickupAddress = shop.pickupAddress || "";
          shopPhone = shop.servicePhone || "";
          if (Array.isArray(shop.pickupPoints)) {
            rawPoints = shop.pickupPoints;
          }
        }
      }
      const { list, chosenId, selected } = normalizePickupPoints(
        rawPoints,
        this.data.pickupPointId,
      );
      this.setData({
        previewItems,
        shopName,
        shopMeta: sellerType ? { sellerType } : null,
        shopPickupAddress,
        shopPhone,
        pickupPoints: list,
        pickupPointId: chosenId,
        selectedPickupPoint: selected,
        deliveryMethods,
        allowShip: deliveryMethods.includes("SHIP"),
        allowPickup: deliveryMethods.includes("PICKUP"),
        method,
      });
      if (
        !this.data.quote &&
        this.canAutoPreview() &&
        (!api.session || api.session())
      ) {
        await this.preview();
      }
    } catch (ignored) {
      /* 摘要辅助查询失败不阻断服务端 checkout.preview 主链路。 */
    }
  },
  input(e) {
    this.setData(Object.assign(form(e), { quote: null }));
  },
  pickMethod(e) {
    const next = e.currentTarget.dataset.method;
    if (!next || !this.data.deliveryMethods.includes(next)) {
      return Promise.resolve();
    }
    const { list, chosenId, selected } = normalizePickupPoints(
      this.data.pickupPoints,
      this.data.pickupPointId,
    );
    this.setData({
      method: next,
      pickupPoints: list,
      pickupPointId: chosenId,
      selectedPickupPoint: selected,
      quote: null,
    });
    if (this.canAutoPreview()) {
      return this.preview();
    }
    return Promise.resolve();
  },
  pick(e) {
    const next = this.data.deliveryMethods[Number(e.detail.value)] || "SHIP";
    return this.pickMethod({ currentTarget: { dataset: { method: next } } });
  },
  selectPickupPoint(e) {
    const nextId =
      e && e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.id
        : "";
    if (!nextId) return Promise.resolve();
    const { list, chosenId, selected } = normalizePickupPoints(
      this.data.pickupPoints,
      nextId,
    );
    if (!selected || chosenId !== nextId) return Promise.resolve();
    if (chosenId === this.data.pickupPointId && this.data.quote) {
      return Promise.resolve();
    }
    const hadQuote = Boolean(this.data.quote);
    const hasContact =
      Boolean(String(this.data.receiver || "").trim()) &&
      Boolean(String(this.data.phone || "").trim());
    this.setData({
      pickupPoints: list,
      pickupPointId: chosenId,
      selectedPickupPoint: selected,
      quote: null,
    });
    if (this.data.method === "PICKUP" && (hadQuote || hasContact)) {
      return this.preview();
    }
    return Promise.resolve();
  },
  preview() {
    return run(this, async () => {
      let payload;
      if (this.data.method === "PICKUP") {
        const points = this.data.pickupPoints || [];
        if (points.length > 0) {
          const pointId = this.data.pickupPointId || points[0].id;
          payload = {
            selections: this.data.selections,
            pickupPointId: pointId,
            delivery: {
              method: "PICKUP",
              receiver: this.data.receiver,
              phone: this.data.phone,
              address: "",
              pickupPointId: pointId,
            },
          };
        } else {
          const fallbackAddress =
            this.data.shopPickupAddress ||
            String(this.data.address || "").trim() ||
            "到店自提";
          payload = {
            selections: this.data.selections,
            delivery: {
              method: "PICKUP",
              receiver: this.data.receiver,
              phone: this.data.phone,
              address: fallbackAddress,
            },
          };
        }
      } else {
        payload = {
          selections: this.data.selections,
          delivery: {
            method: "SHIP",
            receiver: this.data.receiver,
            phone: this.data.phone,
            address: this.data.address,
          },
        };
      }
      if (this.data.receiver || this.data.phone || this.data.address) {
        try {
          wx.setStorageSync("market.checkout.contact", {
            receiver: this.data.receiver || "",
            phone: this.data.phone || "",
            address: this.data.address || "",
          });
        } catch (ignored) {}
      }
      const q = await api.command("checkout.preview", payload);
      const pricingMap = {};
      for (const p of q.pricingBreakdown || []) {
        pricingMap[p.lineId] = p;
      }
      const lines = (q.lines || []).map((x) => {
        const p = pricingMap[x.lineId] || null;
        return Object.assign({}, x, {
          goodsText: money(x.goodsCents),
          unitPriceText: p ? money(p.unitPriceCents) : "",
          explain: p ? ui.humanizeExplain(p.explain) : "",
        });
      });
      const qDelivery = q.delivery || payload.delivery;
      this.setData({
        quote: Object.assign({}, q, {
          delivery: qDelivery,
          goodsText: money(q.goodsCents),
          freightText: money(q.freightCents),
          totalText: money(q.totalCents),
          expiresText: ui.timeText(q.expiresAt),
          deliveryText:
            qDelivery.method === "PICKUP"
              ? "门店自提"
              : ui.label("delivery", qDelivery.method || this.data.method),
          lines,
        }),
      });
    });
  },
  async submit() {
    if (this.data.busy) return;
    if (!this.data.quote) {
      if (!this.data.selections || !this.data.selections.length) return;
      await this.preview();
      if (!this.data.quote || this.data.error) return;
    }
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
