const ui = require("../../utils/ui");
const wechatPhone = require("../../utils/wechatPhone");
const {
  buildDisclosureView,
  isListingUnavailableError,
} = require("../../utils/listingAvailability");
const {
  CHECKOUT_SELECTIONS_KEY,
  CHECKOUT_FROM_CART_KEY,
  clearCheckoutDraftStorage,
  createInitialCheckoutData,
  normalizePickupPoints,
  readContactDraft,
  persistContactDraft,
  isValidContactPhone,
  isPickupSelectionBlocked,
  buildQuoteInvalidationPatch,
  buildUnavailableStatePatch,
  canAutoPreviewCheckout,
  buildWechatAddressDraft,
  buildFallbackToListingPatch,
  resolveCatalogSettlementContext,
  mergeShopDetails,
  resolveCheckoutDeliveryState,
} = require("../../utils/checkoutContext");
const {
  runCheckoutPreview,
  runSyncCartAndRePreview,
  runCheckoutSubmit,
} = require("../../utils/checkoutOrderSubmit");
const {
  resolveSessionUserId,
  readOrderPlaceHandle,
  reconcilePendingOrderPlace,
} = require("../../utils/txRecovery");
const {
  requestSubscribeFromTap,
  prefetchSubscribeHealth,
} = require("../../utils/subscribeNotify");
const { api, run, form } = ui;

Page({
  /** @type {Record<string, any> | null} */
  _subscribeHealth: null,
  _requestingSubscribe: false,
  /** @type {number | null} */
  _previewTimer: null,
  /** @type {Promise<any> | null} */
  _reconcilePromise: null,
  _unloaded: false,
  _contextSeq: 0,
  _previewSeq: 0,
  _activePreviewSeq: 0,
  _submitting: false,
  data: createInitialCheckoutData(typeof wx.chooseAddress === "function"),
  reconcilePendingOrder() {
    if (this._unloaded || this._submitting) {
      return Promise.resolve(null);
    }
    if (this._reconcilePromise) {
      return this._reconcilePromise;
    }
    const userId = resolveSessionUserId(api);
    if (!userId || !readOrderPlaceHandle(userId)) {
      return Promise.resolve(null);
    }
    this._reconcilePromise = reconcilePendingOrderPlace(api, userId, {
      ui,
      clearOnNotFound: true,
      onClearDraft: clearCheckoutDraftStorage,
      shouldNavigate: () => !this._unloaded,
      onCommitted: () => {
        if (this._unloaded) return;
        this._contextSeq = (this._contextSeq || 0) + 1;
        const resetPatch = {
          selections: [],
          previewItems: [],
          contextLoading: false,
          quote: null,
          lastShownQuote: null,
          priceDiffNotice: null,
          cartChangeNotice: null,
        };
        this._invalidatePreview(resetPatch);
        this.setData(resetPatch);
      },
    }).finally(() => {
      this._reconcilePromise = null;
    });
    return this._reconcilePromise;
  },
  onLoad() {
    this._unloaded = false;
    this._reconcilePromise = null;
    prefetchSubscribeHealth(this, api);
    const selections = wx.getStorageSync(CHECKOUT_SELECTIONS_KEY) || [];
    const fromCart = Boolean(wx.getStorageSync(CHECKOUT_FROM_CART_KEY));
    const userId = resolveSessionUserId(api);
    const hasPendingTx = Boolean(userId && readOrderPlaceHandle(userId));
    const init = Object.assign(
      {
        selections,
        fromCart,
        contextLoading: Boolean(hasPendingTx && selections.length),
        canChooseAddress: typeof wx.chooseAddress === "function",
      },
      readContactDraft(api) || {},
    );
    this.setData(init);
    if (hasPendingTx) {
      this.reconcilePendingOrder().then((recon) => {
        if (this._unloaded) return;
        if (recon && recon.outcome === "COMMITTED") {
          return;
        }
        if (selections.length && api && typeof api.request === "function") {
          this.loadContext(selections);
        } else if (this.data.contextLoading) {
          this.setData({ contextLoading: false });
        }
      });
      return;
    }
    if (selections.length && api && typeof api.request === "function") {
      this.loadContext(selections);
    }
  },
  onShow() {
    if (api && typeof api.requireLogin === "function") {
      if (!api.requireLogin()) return;
    }
    prefetchSubscribeHealth(this, api);
    const userId = resolveSessionUserId(api);
    if (userId && readOrderPlaceHandle(userId)) {
      this.reconcilePendingOrder().then((recon) => {
        if (this._unloaded || (recon && recon.outcome === "COMMITTED")) {
          return;
        }
        if (!this.data.receiver && !this.data.phone && !this.data.address) {
          const contactPatch = readContactDraft(api);
          if (contactPatch) {
            this.setData(contactPatch);
            this.autoPreview();
          }
        }
      });
      return;
    }
    if (!this.data.receiver && !this.data.phone && !this.data.address) {
      const contactPatch = readContactDraft(api);
      if (contactPatch) {
        this.setData(contactPatch);
        this.autoPreview();
      }
    }
    if (!this.data.phone && api && typeof api.request === "function") {
      wechatPhone.fetchBoundPhone(api).then((info) => {
        if (this._unloaded || this._submitting) return;
        if (info.phone && !this.data.phone) {
          this.setData({ phone: info.phone });
          persistContactDraft(
            api,
            this.data.receiver,
            info.phone,
            this.data.address,
          );
          if (this.canAutoPreview()) {
            this.autoPreview();
          }
        }
      });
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
    prefetchSubscribeHealth(this, api);
    const ctxSeq = (this._contextSeq || 0) + 1;
    this._contextSeq = ctxSeq;
    this.setData({
      contextLoading: true,
      contextLoadFailed: false,
      listingUnavailable: false,
      deliveryConflict: false,
      pickupBlocked: false,
      pickupUnavailable: false,
      pickupUnavailableReason: "",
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
        clearanceDisclosures,
        hasNegotiated,
        fulfillmentModes,
        deliveryMethods,
        deliveryConflict,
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
        pickupPointsRestricted,
        isTakeAllClearance,
        shopHasActivePickupPoints,
        hasWhitelist,
      } = mergeShopDetails(resolved, shop);
      const { list, chosenId, selected } = normalizePickupPoints(
        rawPoints,
        this.data.pickupPointId,
      );
      const deliveryState = resolveCheckoutDeliveryState({
        deliveryConflict,
        deliveryMethods,
        currentMethod: this.data.method,
        pickupPoints: list,
        shopHasActivePickupPoints,
        hasWhitelist,
        isTakeAllClearance,
        pickupPointsRestricted,
      });
      const methodChanged =
        Boolean(this.data.quote && this.data.quote.delivery) &&
        this.data.quote.delivery.method !== deliveryState.method;
      const nextQuote =
        contextLoadFailed ||
        deliveryState.deliveryConflict ||
        deliveryState.pickupBlocked ||
        methodChanged
          ? null
          : this.data.quote;
      const disclosureView = buildDisclosureView({
        sellerType,
        shopLegalName,
        shopName,
        fulfillmentModes,
        method: deliveryState.method,
        quote: nextQuote,
        hasValidItems: valid.length > 0 && failedCount === 0,
      });
      this.setData({
        previewItems,
        clearanceDisclosures: clearanceDisclosures || [],
        contextLoading: false,
        contextLoadFailed,
        listingUnavailable: false,
        deliveryConflict: deliveryState.deliveryConflict,
        pickupBlocked: deliveryState.pickupBlocked,
        pickupUnavailable: deliveryState.pickupUnavailable,
        pickupUnavailableReason: deliveryState.pickupUnavailableReason,
        blockedReason: deliveryState.blockedReason,
        detailLoadError,
        hasNegotiated,
        scene: resolved.scene || "",
        isTakeAllClearance: Boolean(isTakeAllClearance),
        pickupPointsRestricted: Boolean(pickupPointsRestricted),
        shopHasActivePickupPoints: Boolean(shopHasActivePickupPoints),
        hasPickupWhitelist: Boolean(hasWhitelist),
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
        deliveryMethods: deliveryState.deliveryMethods,
        allowShip: deliveryState.allowShip,
        allowPickup: deliveryState.allowPickup,
        method: deliveryState.method,
        quote: nextQuote,
      });
      if (
        !contextLoadFailed &&
        !deliveryState.deliveryConflict &&
        !deliveryState.pickupBlocked &&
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
        clearanceDisclosures: [],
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
    persistContactDraft(
      api,
      this.data.receiver,
      this.data.phone,
      this.data.address,
    );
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
  onGetPhoneNumber(e) {
    if (this._submitting || this.data.busy) return Promise.resolve();
    const parsed = wechatPhone.extractPhoneCode(e);
    if (parsed.status === "DENIED") {
      return Promise.resolve();
    }
    if (parsed.status !== "OK") {
      this.setData({ error: parsed.message, errorRef: "" });
      return Promise.resolve();
    }
    this.setData({ error: "", errorRef: "" });
    return wechatPhone
      .bindWechatPhoneCode(api, parsed.code)
      .then((bound) => {
        if (this._unloaded || this._submitting || !bound.phone) return;
        const patch = buildQuoteInvalidationPatch({ phone: bound.phone });
        this._invalidatePreview(patch);
        this.setData(patch);
        persistContactDraft(
          api,
          this.data.receiver,
          bound.phone,
          this.data.address,
        );
        if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "已填入微信手机号", icon: "success" });
        }
        if (this.canAutoPreview()) {
          this.preview();
        }
      })
      .catch((err) => {
        if (this._unloaded) return;
        this.setData({
          error: (err && (err.message || err.errMsg)) || "获取手机号失败，请手动输入",
          errorRef: (err && err.ref) || "",
        });
      });
  },
  pickMethod(e) {
    const next = e.currentTarget.dataset.method;
    if (
      this._submitting ||
      !next ||
      !this.data.deliveryMethods.includes(next) ||
      (next === "PICKUP" && !this.data.allowPickup) ||
      (next === "SHIP" && !this.data.allowShip)
    ) {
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
  pickPurpose(e) {
    const next =
      e && e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.purpose
        : "";
    if (this._submitting || !next) return;
    this.setData({ purchasePurpose: next, error: "", errorRef: "" });
  },
  toggleDisclosureAck() {
    if (this._submitting) return;
    this.setData({
      disclosureAcknowledged: !this.data.disclosureAcknowledged,
      error: "",
      errorRef: "",
    });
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
  preview(options) {
    return runCheckoutPreview(this, options, {
      api,
      ui,
      buildDisclosureView,
    });
  },
  syncCartAndRePreview(shownBefore, attempt, expectedSeq) {
    return runSyncCartAndRePreview(this, shownBefore, attempt, expectedSeq, {
      api,
      ui,
    });
  },
  async submit() {
    if (this._requestingSubscribe) {
      return;
    }
    const quote = this.data.quote;
    const quoteDelivery =
      quote && quote.delivery && typeof quote.delivery === "object"
        ? quote.delivery
        : null;
    const effectiveMethod =
      (quoteDelivery && quoteDelivery.method) || this.data.method || "SHIP";
    const effectivePhone = String(this.data.phone || "").trim()
      ? this.data.phone
      : quoteDelivery && quoteDelivery.phone;
    const canPromptSubscribe =
      !this._unloaded &&
      !this._submitting &&
      !this.data.busy &&
      !this.data.listingUnavailable &&
      !(this.data.deliveryConflict && !this.data.pickupBlocked) &&
      !this.data.contextLoading &&
      !this.data.contextLoadFailed &&
      !this.data.detailLoadError &&
      !this.data.pickupBlocked &&
      !isPickupSelectionBlocked(this.data) &&
      Boolean(quote) &&
      !this.data.quoteDirty &&
      (!quote.requiresDisclosureAck || this.data.disclosureAcknowledged) &&
      (effectiveMethod !== "SHIP" || isValidContactPhone(effectivePhone));
    if (canPromptSubscribe) {
      const wxRuntime = /** @type {any} */ (
        typeof wx !== "undefined" ? wx : null
      );
      if (wxRuntime && typeof wxRuntime.requestSubscribeMessage === "function") {
        this._requestingSubscribe = true;
        try {
          await requestSubscribeFromTap(this, api, [
            "SHIPMENT_CREATED",
            "PICKUP_PREPARED",
          ]);
        } finally {
          this._requestingSubscribe = false;
        }
      }
    }
    return runCheckoutSubmit(this, { api, ui, run });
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
