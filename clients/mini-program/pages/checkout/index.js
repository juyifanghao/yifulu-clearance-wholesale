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

function persistContactDraft(receiver, phone, address) {
  if (!receiver && !phone && !address) return;
  try {
    wx.setStorageSync("market.checkout.contact", {
      receiver: receiver || "",
      phone: phone || "",
      address: address || "",
    });
  } catch (ignored) {}
}

Page({
  data: {
    selections: [],
    previewItems: [],
    estGoodsText: "",
    hasNegotiated: false,
    canChooseAddress: typeof wx.chooseAddress === "function",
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
    const init = {
      selections,
      canChooseAddress: typeof wx.chooseAddress === "function",
    };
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
  onUnload() {
    if (this._previewTimer && typeof clearTimeout === "function") {
      clearTimeout(this._previewTimer);
      this._previewTimer = null;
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
  schedulePreview() {
    if (typeof setTimeout !== "function") return;
    if (this._previewTimer && typeof clearTimeout === "function") {
      clearTimeout(this._previewTimer);
    }
    this._previewTimer = setTimeout(() => {
      this._previewTimer = null;
      if (!this.data.quote && !this.data.busy && this.canAutoPreview()) {
        this.preview();
      }
    }, 480);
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
      let estGoodsCents = 0;
      let hasPriceEstimate = false;
      let hasNegotiated = false;
      const previewItems = selections.map((s, idx) => {
        const d = details[idx];
        const unit = d
          ? d.scene === "CLEARANCE"
            ? d.saleMode === "TAKE_ALL"
              ? "整批"
              : "件"
            : d.unit || "件"
          : "件";
        const imgs = d ? ui.images(d) : [];
        let lineEstText = "";
        if (s.quotationId) {
          hasNegotiated = true;
        } else if (d && d.priceCents !== undefined && d.priceCents !== null) {
          const hitTier =
            d.scene === "WHOLESALE" ? ui.matchedTier(d.tiers, s.quantity) : null;
          const unitCents = hitTier ? hitTier.unitPriceCents : Number(d.priceCents || 0);
          const mult =
            d.scene === "CLEARANCE" && d.saleMode === "TAKE_ALL"
              ? 1
              : Number(s.quantity || 1);
          const sub = unitCents * mult;
          estGoodsCents += sub;
          hasPriceEstimate = true;
          lineEstText = money(sub);
        }
        return {
          listingId: s.listingId,
          title: (d && d.title) || "待结算商品",
          thumb: imgs[0] || "",
          specSummary: d ? ui.specText(d.specs) : "",
          quantity: s.quantity,
          unit,
          lineEstText,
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
        estGoodsText: hasPriceEstimate ? money(estGoodsCents) : "",
        hasNegotiated,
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
    const patch = Object.assign(form(e), { quote: null });
    this.setData(patch);
    persistContactDraft(this.data.receiver, this.data.phone, this.data.address);
    this.schedulePreview();
  },
  importWechatAddress() {
    if (typeof wx.chooseAddress !== "function") return;
    wx.chooseAddress({
      success: (res) => {
        const receiver = res.userName || this.data.receiver || "";
        const phone = res.telNumber || this.data.phone || "";
        const fullAddr = [
          res.provinceName,
          res.cityName,
          res.countyName,
          res.detailInfo,
        ]
          .filter(Boolean)
          .join("");
        const address = fullAddr || this.data.address || "";
        persistContactDraft(receiver, phone, address);
        this.setData({ receiver, phone, address, quote: null });
        if (this.canAutoPreview()) {
          this.preview();
        }
      },
    });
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
    if (this._previewTimer && typeof clearTimeout === "function") {
      clearTimeout(this._previewTimer);
      this._previewTimer = null;
    }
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
      persistContactDraft(this.data.receiver, this.data.phone, this.data.address);
      const q = await api.command("checkout.preview", payload);
      const pricingMap = {};
      for (const p of q.pricingBreakdown || []) {
        pricingMap[p.lineId] = p;
      }
      const thumbMap = {};
      for (const p of this.data.previewItems || []) {
        if (p.thumb) thumbMap[p.listingId] = p.thumb;
      }
      const lines = (q.lines || []).map((x) => {
        const p = pricingMap[x.lineId] || null;
        return Object.assign({}, x, {
          thumb: thumbMap[x.lineId] || "",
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
    let staleQuote = false;
    await run(this, async () => {
      try {
        const result = await api.command(
          "order.place",
          { checkoutQuoteId: this.data.quote.id },
          "place." + this.data.quote.id,
        );
        wx.removeStorageSync("market.checkout.selections");
        ui.go("/pages/order/index?id=" + encodeURIComponent(result.id), {
          redirect: true,
        });
      } catch (e) {
        if (
          e &&
          (e.code === "CHECKOUT_QUOTE_EXPIRED" ||
            e.code === "CHECKOUT_CHANGED_REPREVIEW") &&
          this.data.selections &&
          this.data.selections.length
        ) {
          staleQuote = true;
          return;
        }
        throw e;
      }
    });
    if (staleQuote) {
      this.setData({ quote: null });
      await this.preview();
      if (!this.data.error && typeof wx.showToast === "function") {
        wx.showToast({
          title: "报价已刷新，请确认最新金额后再次提交",
          icon: "none",
        });
      }
    }
  },
  backCart() {
    ui.go("/pages/cart/index");
  },
});
