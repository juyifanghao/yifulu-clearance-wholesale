const ui = require("../../utils/ui");
const {
  formatCartCheckoutDiffEntry,
  reconcileCheckoutSelectionsWithCart,
} = require("../../utils/checkoutCartSync");
const {
  isNegotiatedQuoteInvalidCode,
} = require("../../utils/clearanceValidity");
const {
  buildDisclosureView,
  isListingUnavailableError,
} = require("../../utils/listingAvailability");
const {
  createInitialCheckoutData,
  normalizePickupPoints,
  readContactDraft,
  persistContactDraft,
  buildQuoteInvalidationPatch,
  buildUnavailableStatePatch,
  canAutoPreviewCheckout,
  buildWechatAddressDraft,
  buildFallbackToListingPatch,
  resolveCatalogSettlementContext,
  mergeShopDetails,
  buildCheckoutPreviewPayload,
} = require("../../utils/checkoutContext");
const {
  CHECKOUT_SELECTIONS_KEY,
  CHECKOUT_FROM_CART_KEY,
  ORDER_PLACE_COMMAND,
  PENDING_TX_MESSAGES,
  resolvePendingTxSyncState,
  createOrderPlaceTxKey,
  buildOrderPlaceTxHandleInput,
  decidePendingReceiptOutcome,
  decideRetryPendingFailure,
  decideSubmitOrderFailure,
  removePendingTxHandle,
  clearCheckoutDraftStorage,
} = require("../../utils/checkoutTx");
const { api, run, money, form } = ui;

Page({
  /** @type {number | null} */
  _previewTimer: null,
  _unloaded: false,
  _contextSeq: 0,
  _previewSeq: 0,
  _activePreviewSeq: 0,
  _submitting: false,
  data: createInitialCheckoutData(typeof wx.chooseAddress === "function"),
  syncPendingTx() {
    const synced = resolvePendingTxSyncState(api, this.data.canReplayPending);
    if (!synced.supported) {
      return null;
    }
    this.setData(synced.patch);
    return synced.pending;
  },
  onLoad() {
    this._unloaded = false;
    const selections = wx.getStorageSync(CHECKOUT_SELECTIONS_KEY) || [];
    const fromCart = Boolean(wx.getStorageSync(CHECKOUT_FROM_CART_KEY));
    const init = Object.assign(
      {
        selections,
        fromCart,
        canChooseAddress: typeof wx.chooseAddress === "function",
      },
      readContactDraft(api) || {},
    );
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
      const contactPatch = readContactDraft(api);
      if (contactPatch) {
        this.setData(contactPatch);
        this.autoPreview();
      }
    }
  },
  _invalidatePreview(patch) {
    if (this._previewTimer && typeof clearTimeout === "function") {
      clearTimeout(this._previewTimer);
      this._previewTimer = null;
    }
    this._previewSeq = (this._previewSeq || 0) + 1;
    if (this._activePreviewSeq > 0 && !this._submitting) {
      this._activePreviewSeq = 0;
      if (patch && typeof patch === "object") {
        patch.busy = false;
      }
    }
  },
  onUnload() {
    this._unloaded = true;
    this._contextSeq = (this._contextSeq || 0) + 1;
    this._previewSeq = (this._previewSeq || 0) + 1;
    this._activePreviewSeq = 0;
    if (this._previewTimer && typeof clearTimeout === "function") {
      clearTimeout(this._previewTimer);
      this._previewTimer = null;
    }
  },
  enterUnavailableState(cause) {
    this._contextSeq = (this._contextSeq || 0) + 1;
    const patch = buildUnavailableStatePatch(cause);
    this._invalidatePreview(patch);
    this.setData(patch);
  },
  canAutoPreview() {
    return canAutoPreviewCheckout(this.data);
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
    if (this._submitting) return Promise.resolve();
    if (this.data.selections && this.data.selections.length) {
      return this.loadContext(this.data.selections);
    }
    return Promise.resolve();
  },
  async loadContext(selections) {
    const ctxSeq = (this._contextSeq || 0) + 1;
    this._contextSeq = ctxSeq;
    this.setData({
      contextLoading: true,
      contextLoadFailed: false,
      listingUnavailable: false,
      blockedReason: "",
      detailLoadError: "",
    });
    try {
      const settled = await Promise.allSettled(
        selections.map((s) =>
          api.request("/api/catalog/" + encodeURIComponent(s.listingId)),
        ),
      );
      if (this._unloaded || ctxSeq !== this._contextSeq) {
        return;
      }
      const resolved = resolveCatalogSettlementContext(settled, selections, ui);
      if (resolved.unavailableError) {
        this.enterUnavailableState(resolved.unavailableError);
        return;
      }
      const {
        valid,
        failedCount,
        contextLoadFailed,
        detailLoadError,
        previewItems,
        estGoodsText,
        hasNegotiated,
        fulfillmentModes,
        deliveryMethods,
      } = resolved;
      let shop = null;
      if (resolved.merchantId && failedCount === 0) {
        try {
          shop = await api.request(
            "/api/shops/" + encodeURIComponent(resolved.merchantId),
          );
        } catch (shopErr) {
          if (this._unloaded || ctxSeq !== this._contextSeq) {
            return;
          }
          if (isListingUnavailableError(shopErr)) {
            this.enterUnavailableState(shopErr);
            return;
          }
          shop = null;
        }
        if (this._unloaded || ctxSeq !== this._contextSeq) {
          return;
        }
      }
      const {
        shopName,
        shopLegalName,
        sellerType,
        shopPickupAddress,
        shopPhone,
        rawPoints,
      } = mergeShopDetails(resolved, shop);
      let method = this.data.method;
      if (!deliveryMethods.includes(method)) method = deliveryMethods[0];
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
        hasValidItems: valid.length > 0 && failedCount === 0,
      });
      this.setData({
        previewItems,
        contextLoading: false,
        contextLoadFailed,
        listingUnavailable: false,
        blockedReason: "",
        detailLoadError,
        estGoodsText,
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
        quote: contextLoadFailed ? null : this.data.quote,
      });
      if (
        !contextLoadFailed &&
        !this.data.quote &&
        this.canAutoPreview() &&
        (!api.session || api.session())
      ) {
        await this.preview();
      }
    } catch (err) {
      if (this._unloaded || ctxSeq !== this._contextSeq) {
        return;
      }
      if (isListingUnavailableError(err)) {
        this.enterUnavailableState(err);
        return;
      }
      this.setData({
        contextLoading: false,
        contextLoadFailed: true,
        previewItems: [],
        disclosureView: null,
        quote: null,
        detailLoadError: (err && err.message) || "页面加载失败，请点击重试",
      });
    }
  },
  input(e) {
    if (this._submitting) return;
    const patch = buildQuoteInvalidationPatch(form(e));
    this._invalidatePreview(patch);
    this.setData(patch);
    persistContactDraft(api, this.data.receiver, this.data.phone, this.data.address);
    this.schedulePreview();
  },
  importWechatAddress() {
    if (this._submitting || typeof wx.chooseAddress !== "function") return;
    wx.chooseAddress({
      success: (res) => {
        if (this._unloaded || this._submitting) return;
        const draft = buildWechatAddressDraft(res, this.data);
        persistContactDraft(api, draft.receiver, draft.phone, draft.address);
        const patch = buildQuoteInvalidationPatch(draft);
        this._invalidatePreview(patch);
        this.setData(patch);
        if (this.canAutoPreview()) {
          this.preview();
        }
      },
    });
  },
  pickMethod(e) {
    const next = e.currentTarget.dataset.method;
    if (this._submitting || !next || !this.data.deliveryMethods.includes(next)) {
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
      hasValidItems:
        (this.data.previewItems || []).length > 0 &&
        !this.data.listingUnavailable &&
        !this.data.contextLoadFailed,
    });
    const patch = buildQuoteInvalidationPatch({
      method: next,
      pickupPoints: list,
      pickupPointId: chosenId,
      selectedPickupPoint: selected,
      disclosureView,
    });
    this._invalidatePreview(patch);
    this.setData(patch);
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
    if (this._submitting || !nextId) return Promise.resolve();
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
    const patch = buildQuoteInvalidationPatch({
      pickupPoints: list,
      pickupPointId: chosenId,
      selectedPickupPoint: selected,
    });
    this._invalidatePreview(patch);
    this.setData(patch);
    if (this.data.method === "PICKUP" && (hadQuote || hasContact)) {
      return this.preview();
    }
    return Promise.resolve();
  },
  async preview(options) {
    if (
      this._unloaded ||
      this._submitting ||
      this.data.listingUnavailable ||
      this.data.contextLoadFailed
    ) {
      return false;
    }
    if (this._previewTimer && typeof clearTimeout === "function") {
      clearTimeout(this._previewTimer);
      this._previewTimer = null;
    }
    const opts = options && typeof options === "object" ? options : {};
    const preserveCartNotice = Boolean(opts.preserveCartNotice);
    const syncAttempt = Number(opts.syncAttempt || 0);
    const prevShown = this.data.lastShownQuote;
    const reqSeq = (this._previewSeq || 0) + 1;
    this._previewSeq = reqSeq;
    this._activePreviewSeq = reqSeq;
    let cartChanged = false;
    this.setData({ busy: true, error: "", errorRef: "", authState: "" });
    const executeAttempt = async () => {
      const payload = buildCheckoutPreviewPayload(this.data);
      persistContactDraft(api, this.data.receiver, this.data.phone, this.data.address);
      let q;
      try {
        q = await api.command("checkout.preview", payload);
      } catch (e) {
        if (this._unloaded || reqSeq !== this._previewSeq) {
          return false;
        }
        if (isListingUnavailableError(e)) {
          this.enterUnavailableState(e);
          return false;
        }
        if (
          e &&
          e.code === "CART_CHANGED_REPREVIEW" &&
          this.data.fromCart &&
          syncAttempt < 2
        ) {
          cartChanged = true;
          return false;
        }
        const hasQuotedSel = (this.data.selections || []).some((s) =>
          Boolean(s && s.quotationId),
        );
        if (hasQuotedSel && isNegotiatedQuoteInvalidCode(e && e.code)) {
          this.setData({ quote: null, negotiatedQuoteFailed: true });
        }
        throw e;
      }
      if (this._unloaded || reqSeq !== this._previewSeq) {
        return false;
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
        hasValidItems:
          (this.data.previewItems || []).length > 0 &&
          !this.data.listingUnavailable &&
          !this.data.contextLoadFailed,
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
      return true;
    };
    let applied = false;
    try {
      applied = await executeAttempt();
    } catch (e) {
      if (this._unloaded || reqSeq !== this._previewSeq) {
        return false;
      }
      this.setData({
        error: (e && (e.message || e.errMsg)) || "操作失败",
        errorRef: (e && e.ref) || "",
        authState:
          e && e.loginRequired
            ? "LOGIN_REQUIRED"
            : e && e.forbidden
              ? "FORBIDDEN"
              : "",
      });
      return false;
    } finally {
      if (!this._unloaded && this._activePreviewSeq === reqSeq) {
        this._activePreviewSeq = 0;
        this.setData({ busy: false });
      }
    }
    if (
      cartChanged &&
      !this._unloaded &&
      !this._submitting &&
      reqSeq === this._previewSeq
    ) {
      return this.syncCartAndRePreview(prevShown, syncAttempt, reqSeq);
    }
    return Boolean(applied);
  },
  async syncCartAndRePreview(shownBefore, attempt, expectedSeq) {
    const syncAttempt = Number(attempt || 0);
    if (this._unloaded || this._submitting) {
      return false;
    }
    let syncSeq;
    if (typeof expectedSeq === "number") {
      if (expectedSeq !== this._previewSeq) {
        return false;
      }
      syncSeq = expectedSeq;
    } else {
      syncSeq = (this._previewSeq || 0) + 1;
      this._previewSeq = syncSeq;
    }
    const isStale = () =>
      this._unloaded || this._submitting || syncSeq !== this._previewSeq;
    if (!api || typeof api.request !== "function") {
      this.setData({
        quote: null,
        error: "购物车已变更，请返回进货车重新核对",
      });
      return false;
    }
    this._activePreviewSeq = syncSeq;
    this.setData({ busy: true, error: "" });
    let latestCart;
    try {
      latestCart = await api.request("/api/cart");
    } catch (err) {
      if (!this._unloaded && this._activePreviewSeq === syncSeq) {
        this._activePreviewSeq = 0;
        if (!isStale()) {
          this.setData({
            busy: false,
            quote: null,
            error: (err && err.message) || "购物车已变更，请返回进货车重新核对",
          });
        } else {
          this.setData({ busy: false });
        }
      }
      return false;
    }
    if (isStale()) {
      if (!this._unloaded && this._activePreviewSeq === syncSeq) {
        this._activePreviewSeq = 0;
        this.setData({ busy: false });
      }
      return false;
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
      clearCheckoutDraftStorage();
      if (this._activePreviewSeq === syncSeq) {
        this._activePreviewSeq = 0;
      }
      this.setData({
        busy: false,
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
      return false;
    }
    wx.setStorageSync(CHECKOUT_SELECTIONS_KEY, reconciled.nextSelections);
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
    if (this._activePreviewSeq === syncSeq) {
      this._activePreviewSeq = 0;
    }
    this.setData({
      busy: false,
      selections: reconciled.nextSelections,
      previewItems: nextPreviewItems,
      quote: null,
      lastShownQuote: shownBefore || this.data.lastShownQuote,
      priceDiffNotice: null,
      error: "",
    });
    const expectedNestedSeq = syncSeq + 1;
    const repreviewApplied = await this.preview({
      preserveCartNotice: true,
      syncAttempt: syncAttempt + 1,
    });
    if (
      this._unloaded ||
      this._submitting ||
      this._previewSeq !== expectedNestedSeq
    ) {
      return false;
    }
    const changeText = reconciled.changes
      .map(formatCartCheckoutDiffEntry)
      .filter(Boolean)
      .join("；");
    const refreshedQuote = this.data.quote;
    if (repreviewApplied && refreshedQuote && !this.data.error) {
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
    } else if (
      this.data.selections &&
      this.data.selections.length &&
      !this.data.listingUnavailable
    ) {
      this.setData({
        cartChangeNotice: {
          summaryText:
            "购物车已变更，当前待结算商品暂不满足下单条件，请返回进货车调整",
          changeText,
          hasAmountDiff: false,
        },
      });
    }
    return false;
  },
  async verifyPendingOrder() {
    const pending = this.data.pendingTx || this.syncPendingTx();
    const s = api && typeof api.session === "function" ? api.session() : null;
    if (
      this._unloaded ||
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
        ORDER_PLACE_COMMAND,
        pending.key,
        pending.quoteId,
      );
      const decision = decidePendingReceiptOutcome(receipt);
      if (decision.removeHandle) {
        removePendingTxHandle(api, s.userId, pending.key);
      }
      if (decision.clearCheckoutStorage) {
        clearCheckoutDraftStorage();
      }
      if (this._unloaded) {
        return;
      }
      this.setData(decision.patch);
      if (decision.navigateUrl) {
        ui.go(
          decision.navigateUrl,
          decision.redirect ? { redirect: true } : undefined,
        );
      }
    } catch (e) {
      if (this._unloaded) {
        return;
      }
      this.setData({
        error: (e && e.message) || PENDING_TX_MESSAGES.VERIFY_FAILED_FALLBACK,
      });
    } finally {
      if (!this._unloaded) {
        this.setData({ verifyingPending: false });
      }
    }
  },
  async retryPendingOrder() {
    const pending = this.data.pendingTx;
    const s = api && typeof api.session === "function" ? api.session() : null;
    if (
      this._unloaded ||
      this._submitting ||
      !pending ||
      !pending.quoteId ||
      !s ||
      !s.userId ||
      this.data.busy
    ) {
      return;
    }
    this._submitting = true;
    try {
      await run(this, async () => {
        try {
          const result = await api.command(
            "order.place",
            { checkoutQuoteId: pending.quoteId },
            "place." + pending.quoteId,
            pending.key,
          );
          removePendingTxHandle(api, s.userId, pending.key);
          clearCheckoutDraftStorage();
          if (this._unloaded) {
            return;
          }
          this.setData({
            pendingTx: null,
            canReplayPending: false,
            priceDiffNotice: null,
            cartChangeNotice: null,
          });
          ui.go("/pages/order/index?id=" + encodeURIComponent(result.id), {
            redirect: true,
          });
        } catch (e) {
          const decision = decideRetryPendingFailure(api, e);
          if (decision.removeHandle) {
            removePendingTxHandle(api, s.userId, pending.key);
          }
          if (this._unloaded) {
            return;
          }
          this.setData(decision.patch);
          if (decision.enterUnavailable) {
            this.enterUnavailableState(e);
            return;
          }
          throw e;
        }
      });
    } finally {
      this._submitting = false;
    }
  },
  async submit() {
    if (
      this._unloaded ||
      this._submitting ||
      this.data.busy ||
      this.data.listingUnavailable ||
      this.data.contextLoading ||
      this.data.contextLoadFailed ||
      this.data.detailLoadError
    ) {
      return;
    }
    const blocking = this.data.pendingTx || this.syncPendingTx();
    if (blocking) {
      this.setData({
        error: PENDING_TX_MESSAGES.BLOCKING_SUBMIT,
      });
      return;
    }
    if (!this.data.quote) {
      if (
        !this.data.selections ||
        !this.data.selections.length ||
        !this.data.previewItems ||
        !this.data.previewItems.length
      ) {
        return;
      }
      await this.preview();
      return;
    }
    if (this.data.quoteDirty) {
      const applied = await this.preview();
      if (
        !applied ||
        this._unloaded ||
        this._submitting ||
        this.data.busy ||
        this.data.quoteDirty ||
        this.data.error ||
        !this.data.quote ||
        this.data.priceDiffNotice ||
        this.data.cartChangeNotice
      ) {
        return;
      }
      const blockingAfter = this.data.pendingTx || this.syncPendingTx();
      if (blockingAfter) {
        this.setData({ error: PENDING_TX_MESSAGES.BLOCKING_SUBMIT });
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
    const txKey = createOrderPlaceTxKey(api);
    let savedHandle = null;
    if (s && s.userId && api && typeof api.saveTxHandle === "function") {
      savedHandle = api.saveTxHandle(
        buildOrderPlaceTxHandleInput({
          userId: s.userId,
          txKey,
          quote: this.data.quote,
          fromCart: Boolean(this.data.fromCart),
        }),
      );
    }
    let staleQuote = false;
    let cartChanged = false;
    this._submitting = true;
    try {
      await run(this, async () => {
        try {
          const result = await api.command(
            "order.place",
            { checkoutQuoteId: this.data.quote.id },
            "place." + this.data.quote.id,
            txKey,
          );
          removePendingTxHandle(api, s && s.userId, txKey);
          const placedFromCart = Boolean(this.data.fromCart);
          clearCheckoutDraftStorage();
          if (placedFromCart && api && typeof api.request === "function") {
            Promise.resolve()
              .then(() => api.request("/api/cart"))
              .then((c) => {
                if (c) ui.syncCartBadge(c);
              })
              .catch(() => {});
          }
          if (this._unloaded) {
            return;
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
          const decision = decideSubmitOrderFailure({
            apiClient: api,
            err: e,
            fromCart: Boolean(this.data.fromCart),
            hasSelections: Boolean(
              this.data.selections && this.data.selections.length,
            ),
            savedHandle,
          });
          if (decision.removeHandle) {
            removePendingTxHandle(api, s && s.userId, txKey);
          }
          if (this._unloaded) {
            return;
          }
          if (decision.patch) {
            this.setData(decision.patch);
          }
          if (decision.recovery === "UNAVAILABLE") {
            this.enterUnavailableState(e);
            return;
          }
          if (decision.recovery === "SYNC_CART") {
            cartChanged = true;
            return;
          }
          if (decision.recovery === "REPREVIEW") {
            staleQuote = true;
            return;
          }
          if (decision.rethrow) {
            throw e;
          }
        }
      });
    } finally {
      this._submitting = false;
    }
    if (cartChanged && !this._unloaded) {
      await this.syncCartAndRePreview(shownBeforePlace, 0);
      return;
    }
    if (staleQuote && !this._unloaded) {
      this.setData({ quote: null, lastShownQuote: shownBeforePlace });
      const refreshed = await this.preview();
      if (
        refreshed &&
        !this._unloaded &&
        this.data.quote &&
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
    if (this._submitting) return Promise.resolve();
    const patch = buildFallbackToListingPatch(this.data);
    this._invalidatePreview(patch);
    this.setData(patch);
    return this.preview();
  },
  backCart() {
    ui.go("/pages/cart/index");
  },
  backHome() {
    ui.go("/pages/home/index");
  },
  backPrev() {
    if (typeof wx.navigateBack === "function") {
      wx.navigateBack({
        fail: () => {
          ui.go("/pages/home/index");
        },
      });
      return;
    }
    ui.go("/pages/home/index");
  },
});
