const ui = require("../../utils/ui");
const {
  formatCartCheckoutDiffEntry,
  reconcileCheckoutSelectionsWithCart,
} = require("../../utils/checkoutCartSync");
const {
  isNegotiatedQuoteInvalidCode,
} = require("../../utils/clearanceValidity");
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

function contactStorageKey() {
  const s = api && typeof api.session === "function" ? api.session() : null;
  return s && s.userId ? "market.checkout.contact." + s.userId : "";
}

function persistContactDraft(receiver, phone, address) {
  if (!receiver && !phone && !address) return;
  const key = contactStorageKey();
  if (!key) return;
  try {
    wx.setStorageSync(key, {
      receiver: receiver || "",
      phone: phone || "",
      address: address || "",
    });
  } catch (ignored) {}
}

function buildDisclosureView(opts) {
  const sellerType = (opts && opts.sellerType) || "";
  const legalName = (opts && opts.shopLegalName) || "";
  const shopName = (opts && opts.shopName) || "";
  const modes = Array.isArray(opts && opts.fulfillmentModes)
    ? opts.fulfillmentModes
    : [];
  const method = (opts && opts.method) || "SHIP";
  const quote = (opts && opts.quote) || null;
  const displayEntity = legalName || shopName || "认证入驻商家";

  const sellerSubject =
    sellerType === "SELF_OPERATED"
      ? legalName
        ? "平台自营（" + legalName + "）"
        : "平台自营"
      : displayEntity + "（商家直收）";

  const hasDropship = modes.includes("SUPPLIER_DROPSHIP");
  const hasWarehouse =
    modes.includes("COMPANY_WAREHOUSE") ||
    modes.some((m) => m && m !== "SUPPLIER_DROPSHIP" && m !== "PICKUP");
  let fulfillmentSubject = "商家直发";
  if (method === "PICKUP") {
    fulfillmentSubject = "门店自提";
  } else if (hasWarehouse && hasDropship) {
    fulfillmentSubject = "多仓分包裹发货";
  } else if (hasDropship) {
    fulfillmentSubject = "厂家直发";
  }

  let freightRule = "按收货地区计费";
  if (quote) {
    freightRule =
      Number(quote.freightCents || 0) === 0
        ? "免运费"
        : "¥" + money(quote.freightCents);
  } else if (method === "PICKUP") {
    freightRule = "免运费";
  }

  const invoiceRule =
    sellerType === "SELF_OPERATED"
      ? "支持在线开具电子普票 / 专票"
      : "由卖家开票，请联系商家";

  return {
    sellerSubject,
    fulfillmentSubject,
    freightRule,
    invoiceRule,
  };
}

Page({
  /** @type {number | null} */
  _previewTimer: null,
  data: {
    selections: [],
    fromCart: false,
    previewItems: [],
    estGoodsText: "",
    hasNegotiated: false,
    negotiatedQuoteFailed: false,
    canChooseAddress: typeof wx.chooseAddress === "function",
    shopName: "",
    shopLegalName: "",
    sellerType: "",
    fulfillmentModes: [],
    disclosureView: null,
    detailLoadError: "",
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
    lastShownQuote: null,
    quoteDirty: false,
    priceDiffNotice: null,
    cartChangeNotice: null,
    busy: false,
    verifyingPending: false,
    pendingTx: null,
    canReplayPending: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  syncPendingTx() {
    const s = api && typeof api.session === "function" ? api.session() : null;
    if (!s || !s.userId || !api || typeof api.listTxHandles !== "function") {
      return null;
    }
    const pending = api.listTxHandles(s.userId, "order.place")[0] || null;
    this.setData({
      pendingTx: pending,
      canReplayPending: pending ? this.data.canReplayPending : false,
    });
    return pending;
  },
  onLoad() {
    const selections = wx.getStorageSync("market.checkout.selections") || [];
    const fromCart = Boolean(wx.getStorageSync("market.checkout.fromCart"));
    const contactKey = contactStorageKey();
    const savedContact = contactKey ? wx.getStorageSync(contactKey) : null;
    const init = {
      selections,
      fromCart,
      canChooseAddress: typeof wx.chooseAddress === "function",
    };
    if (savedContact && typeof savedContact === "object") {
      if (savedContact.receiver) init.receiver = savedContact.receiver;
      if (savedContact.phone) init.phone = savedContact.phone;
      if (savedContact.address) init.address = savedContact.address;
    }
    this.setData(init);
    this.syncPendingTx();
    if (selections.length && api && typeof api.request === "function") {
      this.loadContext(selections);
    }
  },
  onShow() {
    if (api && typeof api.requireLogin === "function") {
      if (!api.requireLogin()) return;
    }
    this.syncPendingTx();
    if (!this.data.receiver && !this.data.phone && !this.data.address) {
      const contactKey = contactStorageKey();
      const savedContact = contactKey ? wx.getStorageSync(contactKey) : null;
      if (savedContact && typeof savedContact === "object") {
        const patch = {};
        if (savedContact.receiver) patch.receiver = savedContact.receiver;
        if (savedContact.phone) patch.phone = savedContact.phone;
        if (savedContact.address) patch.address = savedContact.address;
        if (Object.keys(patch).length > 0) {
          this.setData(patch);
          this.autoPreview();
        }
      }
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
  retryLoadContext() {
    if (this.data.selections && this.data.selections.length) {
      return this.loadContext(this.data.selections);
    }
    return Promise.resolve();
  },
  async loadContext(selections) {
    try {
      const settled = await Promise.allSettled(
        selections.map((s) =>
          api.request("/api/catalog/" + encodeURIComponent(s.listingId)),
        ),
      );
      let failedCount = 0;
      const details = settled.map((entry) => {
        if (entry.status === "fulfilled" && entry.value) {
          return entry.value;
        }
        failedCount++;
        return null;
      });
      const valid = details.filter(Boolean);
      const detailLoadError =
        failedCount > 0
          ? "商品详情或自提网点加载异常，请点击重新加载"
          : "";
      let estGoodsCents = 0;
      let hasPriceEstimate = false;
      let hasNegotiated = false;
      const fulfillmentModes = [];
      const previewItems = selections.map((s, idx) => {
        const d = details[idx];
        if (d && d.fulfillmentMode && !fulfillmentModes.includes(d.fulfillmentMode)) {
          fulfillmentModes.push(d.fulfillmentMode);
        }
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
      if (valid.length > 0 && failedCount === 0) {
        for (const d of valid) {
          const methods = d.deliveryMethods || [];
          if (methods.length) {
            if (!methods.includes("SHIP")) allowShip = false;
            if (!methods.includes("PICKUP")) allowPickup = false;
          }
        }
      }
      const deliveryMethods = [];
      if (allowShip) deliveryMethods.push("SHIP");
      if (allowPickup) deliveryMethods.push("PICKUP");
      if (!deliveryMethods.length) deliveryMethods.push("SHIP", "PICKUP");
      let method = this.data.method;
      if (!deliveryMethods.includes(method)) method = deliveryMethods[0];

      let shopName = (valid[0] && valid[0].merchantName) || "";
      let shopLegalName = "";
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
          shopLegalName = shop.legalName || "";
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
      const disclosureView = buildDisclosureView({
        sellerType,
        shopLegalName,
        shopName,
        fulfillmentModes,
        method,
        quote: this.data.quote,
      });
      this.setData({
        previewItems,
        detailLoadError,
        estGoodsText: hasPriceEstimate ? money(estGoodsCents) : "",
        hasNegotiated,
        shopName,
        shopLegalName,
        sellerType,
        fulfillmentModes,
        disclosureView,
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
    } catch (err) {
      this.setData({
        detailLoadError: (err && err.message) || "页面加载失败，点击重试",
      });
    }
  },
  input(e) {
    const patch = Object.assign(form(e), {
      quote: null,
      lastShownQuote: null,
      quoteDirty: false,
      priceDiffNotice: null,
      cartChangeNotice: null,
    });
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
        this.setData({
          receiver,
          phone,
          address,
          quote: null,
          lastShownQuote: null,
          quoteDirty: false,
          priceDiffNotice: null,
          cartChangeNotice: null,
        });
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
    const disclosureView = buildDisclosureView({
      sellerType: this.data.sellerType,
      shopLegalName: this.data.shopLegalName,
      shopName: this.data.shopName,
      fulfillmentModes: this.data.fulfillmentModes,
      method: next,
      quote: null,
    });
    this.setData({
      method: next,
      pickupPoints: list,
      pickupPointId: chosenId,
      selectedPickupPoint: selected,
      disclosureView,
      quote: null,
      lastShownQuote: null,
      quoteDirty: false,
      priceDiffNotice: null,
      cartChangeNotice: null,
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
      lastShownQuote: null,
      quoteDirty: false,
      priceDiffNotice: null,
      cartChangeNotice: null,
    });
    if (this.data.method === "PICKUP" && (hadQuote || hasContact)) {
      return this.preview();
    }
    return Promise.resolve();
  },
  preview(options) {
    if (this._previewTimer && typeof clearTimeout === "function") {
      clearTimeout(this._previewTimer);
      this._previewTimer = null;
    }
    const opts = options && typeof options === "object" ? options : {};
    const preserveCartNotice = Boolean(opts.preserveCartNotice);
    const syncAttempt = Number(opts.syncAttempt || 0);
    const prevShown = this.data.lastShownQuote;
    let cartChanged = false;
    return run(this, async () => {
      let payload;
      if (this.data.method === "PICKUP") {
        const points = this.data.pickupPoints || [];
        if (points.length > 0) {
          const pointId = this.data.pickupPointId || points[0].id;
          payload = {
            selections: this.data.selections,
            fromCart: Boolean(this.data.fromCart),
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
            fromCart: Boolean(this.data.fromCart),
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
          fromCart: Boolean(this.data.fromCart),
          delivery: {
            method: "SHIP",
            receiver: this.data.receiver,
            phone: this.data.phone,
            address: this.data.address,
          },
        };
      }
      persistContactDraft(this.data.receiver, this.data.phone, this.data.address);
      let q;
      try {
        q = await api.command("checkout.preview", payload);
      } catch (e) {
        if (
          e &&
          e.code === "CART_CHANGED_REPREVIEW" &&
          this.data.fromCart &&
          syncAttempt < 2
        ) {
          cartChanged = true;
          return;
        }
        const hasQuotedSel = (this.data.selections || []).some((s) =>
          Boolean(s && s.quotationId),
        );
        if (hasQuotedSel && isNegotiatedQuoteInvalidCode(e && e.code)) {
          this.setData({ quote: null, negotiatedQuoteFailed: true });
        }
        throw e;
      }
      if (this.data.negotiatedQuoteFailed) {
        this.setData({ negotiatedQuoteFailed: false });
      }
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
          thumb: thumbMap[x.listingId] || thumbMap[x.lineId] || "",
          goodsText: money(x.goodsCents),
          unitPriceText: p ? money(p.unitPriceCents) : "",
          explain: p ? ui.humanizeExplain(p.explanation || p.explain) : "",
        });
      });
      const qDelivery = q.delivery || payload.delivery;
      let priceDiffNotice = null;
      if (
        !preserveCartNotice &&
        prevShown &&
        (Number(q.goodsCents) !== Number(prevShown.goodsCents) ||
          Number(q.freightCents) !== Number(prevShown.freightCents) ||
          Number(q.totalCents) !== Number(prevShown.totalCents))
      ) {
        priceDiffNotice = {
          prevGoodsText: money(prevShown.goodsCents),
          prevFreightText: money(prevShown.freightCents),
          prevTotalText: money(prevShown.totalCents),
          nextGoodsText: money(q.goodsCents),
          nextFreightText: money(q.freightCents),
          nextTotalText: money(q.totalCents),
        };
      }
      const decoratedQuote = Object.assign({}, q, {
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
      });
      const disclosureView = buildDisclosureView({
        sellerType: this.data.sellerType,
        shopLegalName: this.data.shopLegalName,
        shopName: this.data.shopName,
        fulfillmentModes: this.data.fulfillmentModes,
        method: qDelivery.method || this.data.method,
        quote: decoratedQuote,
      });
      const lineById = {};
      for (const ql of lines) {
        if (ql.listingId) lineById[ql.listingId] = ql;
        if (ql.lineId) lineById[ql.lineId] = ql;
      }
      const prevItems = this.data.previewItems || [];
      const activeIds = new Set(
        (this.data.selections || []).map((s) => s.listingId),
      );
      const filteredPrevItems = prevItems.filter((pi) =>
        activeIds.has(pi.listingId),
      );
      const syncedPreviewItems = filteredPrevItems.length
        ? filteredPrevItems.map((pi) => {
            const ql = lineById[pi.listingId];
            if (!ql) return pi;
            return Object.assign({}, pi, {
              quantity: ql.quantity,
              lineEstText: ql.goodsText,
              unitPriceText: ql.unitPriceText || "",
              explain: ql.explain || "",
            });
          })
        : lines.map((ql) => ({
            listingId: ql.listingId || ql.lineId,
            title: ql.title,
            thumb: ql.thumb || "",
            specSummary: "",
            quantity: ql.quantity,
            unit: "件",
            lineEstText: ql.goodsText,
            unitPriceText: ql.unitPriceText || "",
            explain: ql.explain || "",
            negotiated: false,
          }));
      const patch = {
        quote: decoratedQuote,
        previewItems: syncedPreviewItems,
        lastShownQuote: {
          id: q.id,
          goodsCents: q.goodsCents,
          freightCents: q.freightCents,
          totalCents: q.totalCents,
        },
        quoteDirty: false,
        priceDiffNotice,
        disclosureView,
      };
      if (!preserveCartNotice) {
        patch.cartChangeNotice = null;
      }
      this.setData(patch);
    }).then(() => {
      if (cartChanged) {
        return this.syncCartAndRePreview(prevShown, syncAttempt);
      }
      return undefined;
    });
  },
  async syncCartAndRePreview(shownBefore, attempt) {
    const syncAttempt = Number(attempt || 0);
    if (!api || typeof api.request !== "function") {
      this.setData({
        quote: null,
        error: "购物车已变更，请返回进货车重新核对",
      });
      return;
    }
    let latestCart;
    try {
      latestCart = await api.request("/api/cart");
    } catch (err) {
      this.setData({
        quote: null,
        error: (err && err.message) || "购物车已变更，请返回进货车重新核对",
      });
      return;
    }
    if (latestCart && typeof ui.syncCartBadge === "function") {
      ui.syncCartBadge(latestCart);
    }
    const titleById = Object.create(null);
    for (const pi of this.data.previewItems || []) {
      if (pi && pi.listingId && pi.title) titleById[pi.listingId] = pi.title;
    }
    for (const g of (latestCart && latestCart.merchantGroups) || []) {
      for (const line of (g && g.lines) || []) {
        if (line && line.listingId && line.title) {
          titleById[line.listingId] = line.title;
        }
      }
    }
    const reconciled = reconcileCheckoutSelectionsWithCart(
      this.data.selections || [],
      (latestCart && latestCart.items) || [],
      titleById,
    );
    if (reconciled.empty) {
      wx.removeStorageSync("market.checkout.selections");
      wx.removeStorageSync("market.checkout.fromCart");
      this.setData({
        selections: [],
        previewItems: [],
        quote: null,
        lastShownQuote: null,
        priceDiffNotice: null,
        cartChangeNotice: null,
        error: "",
      });
      if (typeof wx.showToast === "function") {
        wx.showToast({
          title: "购物车已变更，已返回进货单",
          icon: "none",
        });
      }
      this.backCart();
      return;
    }
    wx.setStorageSync("market.checkout.selections", reconciled.nextSelections);
    const nextQtyById = Object.create(null);
    for (const s of reconciled.nextSelections) {
      nextQtyById[s.listingId] = s.quantity;
    }
    const nextPreviewItems = (this.data.previewItems || [])
      .filter((pi) => Object.prototype.hasOwnProperty.call(nextQtyById, pi.listingId))
      .map((pi) =>
        Object.assign({}, pi, {
          quantity: nextQtyById[pi.listingId],
        }),
      );
    this.setData({
      selections: reconciled.nextSelections,
      previewItems: nextPreviewItems,
      quote: null,
      lastShownQuote: shownBefore || this.data.lastShownQuote,
      priceDiffNotice: null,
      error: "",
    });
    await this.preview({
      preserveCartNotice: true,
      syncAttempt: syncAttempt + 1,
    });
    const changeText = reconciled.changes
      .map(formatCartCheckoutDiffEntry)
      .filter(Boolean)
      .join("；");
    const refreshedQuote = this.data.quote;
    if (refreshedQuote && !this.data.error) {
      this.setData({
        cartChangeNotice: {
          summaryText: reconciled.summaryText,
          changeText,
          prevGoodsText: shownBefore ? money(shownBefore.goodsCents) : "",
          prevFreightText: shownBefore ? money(shownBefore.freightCents) : "",
          prevTotalText: shownBefore ? money(shownBefore.totalCents) : "",
          nextGoodsText: money(refreshedQuote.goodsCents),
          nextFreightText: money(refreshedQuote.freightCents),
          nextTotalText: money(refreshedQuote.totalCents),
          hasAmountDiff: Boolean(shownBefore),
        },
      });
      if (typeof wx.showToast === "function") {
        wx.showToast({
          title: "购物车已变更，请核对后提交",
          icon: "none",
        });
      }
    } else if (this.data.selections && this.data.selections.length) {
      this.setData({
        cartChangeNotice: {
          summaryText:
            "购物车已变更，当前待结算商品暂不满足下单条件，请返回进货车调整",
          changeText,
          hasAmountDiff: false,
        },
      });
    }
  },
  async verifyPendingOrder() {
    const pending = this.data.pendingTx || this.syncPendingTx();
    const s = api && typeof api.session === "function" ? api.session() : null;
    if (
      !pending ||
      !s ||
      !s.userId ||
      this.data.verifyingPending ||
      !api ||
      typeof api.queryCommandReceipt !== "function"
    ) {
      return;
    }
    this.setData({ verifyingPending: true, error: "" });
    try {
      const receipt = await api.queryCommandReceipt(
        "order.place",
        pending.key,
        pending.quoteId,
      );
      if (receipt && receipt.status === "COMMITTED" && receipt.resultId) {
        if (typeof api.removeTxHandle === "function") {
          api.removeTxHandle(s.userId, pending.key);
        }
        wx.removeStorageSync("market.checkout.selections");
        wx.removeStorageSync("market.checkout.fromCart");
        this.setData({ pendingTx: null, canReplayPending: false });
        ui.go("/pages/order/index?id=" + encodeURIComponent(receipt.resultId), {
          redirect: true,
        });
        return;
      }
      if (
        receipt &&
        receipt.status === "NOT_FOUND" &&
        receipt.quoteStatus === "EXPIRED_UNCLAIMED"
      ) {
        if (typeof api.removeTxHandle === "function") {
          api.removeTxHandle(s.userId, pending.key);
        }
        this.setData({
          pendingTx: null,
          canReplayPending: false,
          error: "服务端已确认原结算单过期且未生成订单，已解除锁定，请重新核价下单",
        });
        return;
      }
      if (
        receipt &&
        receipt.status === "NOT_FOUND" &&
        receipt.quoteStatus === "CLAIMED"
      ) {
        if (typeof api.removeTxHandle === "function") {
          api.removeTxHandle(s.userId, pending.key);
        }
        this.setData({ pendingTx: null, canReplayPending: false });
        ui.go("/pages/orders/index");
        return;
      }
      if (
        receipt &&
        receipt.status === "NOT_FOUND" &&
        receipt.quoteStatus === "ACTIVE"
      ) {
        this.setData({
          canReplayPending: true,
          error: "服务端暂未查到成交记录且原结算单仍有效，可按原结算单重试提交或稍后再核对",
        });
        return;
      }
      this.setData({
        error: "暂无法确认提交结果，请稍后再次核对（请勿重复下单）",
      });
    } catch (e) {
      this.setData({
        error: (e && e.message) || "核对结果失败，请稍后重试",
      });
    } finally {
      this.setData({ verifyingPending: false });
    }
  },
  async retryPendingOrder() {
    const pending = this.data.pendingTx;
    const s = api && typeof api.session === "function" ? api.session() : null;
    if (!pending || !pending.quoteId || !s || !s.userId || this.data.busy) {
      return;
    }
    await run(this, async () => {
      try {
        const result = await api.command(
          "order.place",
          { checkoutQuoteId: pending.quoteId },
          "place." + pending.quoteId,
          pending.key,
        );
        if (typeof api.removeTxHandle === "function") {
          api.removeTxHandle(s.userId, pending.key);
        }
        wx.removeStorageSync("market.checkout.selections");
        wx.removeStorageSync("market.checkout.fromCart");
        this.setData({ pendingTx: null, canReplayPending: false, priceDiffNotice: null, cartChangeNotice: null });
        ui.go("/pages/order/index?id=" + encodeURIComponent(result.id), {
          redirect: true,
        });
      } catch (e) {
        const isRejected =
          api && typeof api.classifyCommandOutcome === "function"
            ? api.classifyCommandOutcome(e) === "REJECTED"
            : Boolean(e && e.txOutcome === "REJECTED");
        if (isRejected) {
          if (typeof api.removeTxHandle === "function") {
            api.removeTxHandle(s.userId, pending.key);
          }
          this.setData({ pendingTx: null, canReplayPending: false });
        } else {
          this.setData({ canReplayPending: false });
        }
        throw e;
      }
    });
  },
  async submit() {
    if (this.data.busy) return;
    const blocking = this.data.pendingTx || this.syncPendingTx();
    if (blocking) {
      this.setData({
        error: "存在未确认结果的订单提交，请先点击「核对提交结果」，切勿重复下单",
      });
      return;
    }
    if (!this.data.quote) {
      if (!this.data.selections || !this.data.selections.length) return;
      await this.preview();
      return;
    }
    if (this.data.quoteDirty) {
      await this.preview();
      if (
        this.data.error ||
        !this.data.quote ||
        this.data.priceDiffNotice ||
        this.data.cartChangeNotice
      ) {
        return;
      }
    }
    const shownBeforePlace = this.data.lastShownQuote || {
      id: this.data.quote.id,
      goodsCents: Number(this.data.quote.goodsCents || 0),
      freightCents: Number(this.data.quote.freightCents || 0),
      totalCents: Number(this.data.quote.totalCents || 0),
    };
    const s = api && typeof api.session === "function" ? api.session() : null;
    const txKey =
      api && typeof api.uid === "function"
        ? api.uid()
        : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    let savedHandle = null;
    if (s && s.userId && api && typeof api.saveTxHandle === "function") {
      savedHandle = api.saveTxHandle({
        userId: s.userId,
        command: "order.place",
        key: txKey,
        quoteId: this.data.quote.id,
        quoteExpiresAt: this.data.quote.expiresAt || "",
        fromCart: Boolean(this.data.fromCart),
      });
    }
    let staleQuote = false;
    let cartChanged = false;
    await run(this, async () => {
      try {
        const result = await api.command(
          "order.place",
          { checkoutQuoteId: this.data.quote.id },
          "place." + this.data.quote.id,
          txKey,
        );
        if (s && s.userId && api && typeof api.removeTxHandle === "function") {
          api.removeTxHandle(s.userId, txKey);
        }
        const placedFromCart = Boolean(this.data.fromCart);
        wx.removeStorageSync("market.checkout.selections");
        wx.removeStorageSync("market.checkout.fromCart");
        if (placedFromCart && api && typeof api.request === "function") {
          Promise.resolve()
            .then(() => api.request("/api/cart"))
            .then((c) => {
              if (c) ui.syncCartBadge(c);
            })
            .catch(() => {});
        }
        this.setData({
          priceDiffNotice: null,
          cartChangeNotice: null,
          pendingTx: null,
          canReplayPending: false,
        });
        ui.go("/pages/order/index?id=" + encodeURIComponent(result.id), {
          redirect: true,
        });
      } catch (e) {
        const isRejected =
          api && typeof api.classifyCommandOutcome === "function"
            ? api.classifyCommandOutcome(e) === "REJECTED"
            : Boolean(
                e &&
                  (e.txOutcome === "REJECTED" ||
                    (e.txOutcome === undefined &&
                      (e.code === "CART_CHANGED_REPREVIEW" ||
                        e.code === "CHECKOUT_QUOTE_EXPIRED" ||
                        e.code === "CHECKOUT_CHANGED_REPREVIEW"))),
              );
        if (isRejected) {
          if (s && s.userId && api && typeof api.removeTxHandle === "function") {
            api.removeTxHandle(s.userId, txKey);
          }
          if (
            e &&
            e.code === "CART_CHANGED_REPREVIEW" &&
            this.data.fromCart
          ) {
            cartChanged = true;
            return;
          }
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
        } else if (savedHandle) {
          this.setData({ pendingTx: savedHandle, canReplayPending: false });
        }
        throw e;
      }
    });
    if (cartChanged) {
      await this.syncCartAndRePreview(shownBeforePlace, 0);
      return;
    }
    if (staleQuote) {
      this.setData({ quote: null, lastShownQuote: shownBeforePlace });
      await this.preview();
      if (
        !this.data.error &&
        !this.data.cartChangeNotice &&
        typeof wx.showToast === "function"
      ) {
        wx.showToast({
          title: this.data.priceDiffNotice
            ? "价格已变动，请确认后提交"
            : "价格已刷新，请确认提交",
          icon: "none",
        });
      }
    }
  },
  fallbackToListingPrice() {
    const plainSelections = (this.data.selections || []).map((s) =>
      Object.assign({}, s, { quotationId: "" }),
    );
    const nextPreviewItems = (this.data.previewItems || []).map((item) =>
      Object.assign({}, item, { negotiated: false }),
    );
    this.setData({
      selections: plainSelections,
      previewItems: nextPreviewItems,
      hasNegotiated: false,
      negotiatedQuoteFailed: false,
      quote: null,
      lastShownQuote: null,
      priceDiffNotice: null,
      error: "",
      errorRef: "",
    });
    return this.preview();
  },
  backCart() {
    ui.go("/pages/cart/index");
  },
});
