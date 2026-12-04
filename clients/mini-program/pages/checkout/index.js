const ui = require("../../utils/ui");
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
} = require("../../utils/checkoutContext");
const {
  runCheckoutPreview,
  runSyncCartAndRePreview,
} = require("../../utils/checkoutPricing");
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
const { api, run, form } = ui;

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
  preview(options) {
    return runCheckoutPreview(this, options, {
      api,
      ui,
      buildDisclosureView,
      isListingUnavailableError,
    });
  },
  syncCartAndRePreview(shownBefore, attempt, expectedSeq) {
    return runSyncCartAndRePreview(this, shownBefore, attempt, expectedSeq, {
      api,
      ui,
    });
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
