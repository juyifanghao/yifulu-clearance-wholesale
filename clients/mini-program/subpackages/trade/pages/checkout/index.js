const api = require("../../../../utils/api");
const ui = require("../../../../utils/ui");
const routes = require("../../../../utils/routes");
const { summarizeTaxPolicy } = require("../../../../utils/invoice");
const {
  CHECKOUT_SELECTIONS_KEY,
  CHECKOUT_FROM_CART_KEY,
  createInitialCheckoutData,
  normalizePickupPoints,
  buildQuoteInvalidationPatch,
  buildUnavailableStatePatch,
  canAutoPreviewCheckout,
  buildWechatAddressDraft,
  buildFallbackToListingPatch,
  applyCloudCheckoutContext,
  formatCloudAddressText,
  pickDefaultCloudAddress,
  clearCheckoutDraftStorage,
} = require("../../../../utils/checkoutContext");
const {
  runCheckoutPreview,
  runSyncCartAndRePreview,
  runCheckoutSubmit,
} = require("../../../../utils/checkoutOrderSubmit");
const {
  PENDING_ORDER_CONFIRM_MESSAGE,
  resolveSessionUserId,
  readOrderPlaceHandle,
  reconcilePendingOrderPlace,
} = require("../../../../utils/txRecovery");
const {
  prefetchSubscribeHealth,
  requestSubscribeFromTap,
} = require("../../../../utils/subscribeNotify");

function buildSimpleDisclosureView(input) {
  const safe = input || {};
  const q = safe.quote || {};
  const items = [];
  if (safe.shopLegalName) {
    items.push("销售主体：" + safe.shopLegalName);
  }
  if (q.isFreightCollect) {
    items.push("专线物流运费到付（线下与承运商结算，线上运费 ¥0.00）");
  } else if (q.isMixedFreight) {
    items.push("部分商品含专线到付/专车运费，线上仅收可核算预付运费");
  } else if (q.isNegotiatedFreight) {
    items.push("大宗协商运费，下单先锁货款，待自营仓核定运费并由您确认后支付");
  } else if (safe.method === "PICKUP") {
    items.push("门店/自营仓自提免线上运费，付款后生成8位提货核销码");
  }
  return {
    visible: Boolean(safe.hasValidItems && items.length > 0),
    lines: items,
  };
}

Page({
  _unloaded: false,
  _previewTimer: null,
  _contextSeq: 0,
  _previewSeq: 0,
  _activePreviewSeq: 0,
  _submitting: false,
  _reconcilePromise: null,

  data: Object.assign(
    createInitialCheckoutData(typeof wx !== "undefined" && typeof wx.chooseAddress === "function"),
    {
      loggedIn: false,
      invoiceProfiles: [],
      invoiceProfileIndex: 0,
      selectedInvoiceProfileId: "",
      selectedInvoiceTitle: "",
      purchasePurposeIndex: 0,
      purchasePurposeLabel: "企业采购",
      buyerRemark: "",
      disclosureHighlight: false,
      discountText: "0.00",
      totalPartsInt: "0",
      totalPartsDec: ".00",
    },
  ),

  onLoad(options) {
    this._unloaded = false;
    this._previewTimer = null;
    this._contextSeq = 0;
    this._previewSeq = 0;
    this._activePreviewSeq = 0;
    this._submitting = false;
    this._reconcilePromise = null;

    if (!api.session()) {
      this.setData({ loggedIn: false });
      return;
    }
    this.setData({ loggedIn: true });
    prefetchSubscribeHealth(this, api);

    const parsed = this.readSelections(options);
    if (!parsed.selections.length) {
      this.setData({
        contextLoading: false,
        error: "未找到待结算商品，请返回购物车重新勾选",
      });
      return;
    }
    this.setData({
      selections: parsed.selections,
      fromCart: parsed.fromCart,
    });
    this.loadInvoiceProfiles();
    this.reconcileBeforeContext().then((recovered) => {
      if (!recovered && !this._unloaded) {
        this.loadContext();
      }
    });
  },

  onShow() {
    if (this._unloaded) return;
    if (!api.session()) {
      this.setData({ loggedIn: false });
      return;
    }
    if (!this.data.loggedIn) {
      this.setData({ loggedIn: true });
    }
    this.consumePickedAddress();
    this.reconcileBeforeContext();
  },

  onHide() {
    if (this._previewTimer && typeof clearTimeout === "function") {
      clearTimeout(this._previewTimer);
      this._previewTimer = null;
    }
  },

  onUnload() {
    this._unloaded = true;
    if (this._previewTimer && typeof clearTimeout === "function") {
      clearTimeout(this._previewTimer);
      this._previewTimer = null;
    }
  },

  readSelections(options) {
    let selections = [];
    let fromCart = false;
    if (options && options.selections) {
      try {
        const parsed = JSON.parse(decodeURIComponent(options.selections));
        if (Array.isArray(parsed)) {
          selections = parsed.filter((s) => s && s.listingId && Number(s.quantity) > 0);
        }
      } catch (ignored) {}
    }
    if (!selections.length) {
      const cached = wx.getStorageSync(CHECKOUT_SELECTIONS_KEY);
      if (Array.isArray(cached)) {
        selections = cached.filter((s) => s && s.listingId && Number(s.quantity) > 0);
        fromCart = Boolean(wx.getStorageSync(CHECKOUT_FROM_CART_KEY));
      }
    }
    return { selections, fromCart };
  },

  onAddressSelected(picked) {
    if (!picked || !picked.id) return;
    const addressText = String(
      picked.address || formatCloudAddressText(picked) || "",
    ).trim();
    const receiver = String(picked.receiver || "").trim();
    const phone = String(picked.phone || "").trim();
    if (!receiver || !phone) return;
    this.setData(
      buildQuoteInvalidationPatch({
        selectedAddressId: picked.id,
        selectedAddress: picked,
        receiver,
        phone,
        address: addressText,
        error: "",
      }),
    );
    this.scheduleAutoPreview();
  },

  consumePickedAddress() {
    const app = typeof getApp === "function" ? getApp() : null;
    const picked =
      app && app.globalData
        ? app.globalData.pickedAddress || app.globalData.selectedAddress
        : null;
    if (!picked || !picked.id) return;
    app.globalData.pickedAddress = null;
    app.globalData.selectedAddress = null;
    this.onAddressSelected(picked);
  },

  reconcileBeforeContext() {
    const userId = resolveSessionUserId(api);
    if (!userId || !readOrderPlaceHandle(userId)) {
      return Promise.resolve(false);
    }
    const promise = reconcilePendingOrderPlace(api, userId, {
      ui,
      onClearDraft: clearCheckoutDraftStorage,
      shouldNavigate: () => !this._unloaded,
    });
    this._reconcilePromise = promise;
    return promise
      .then((res) => {
        if (res && res.outcome === "COMMITTED") return true;
        if (res && res.outcome === "UNKNOWN" && !this._unloaded) {
          this.setData({ error: PENDING_ORDER_CONFIRM_MESSAGE });
        }
        return false;
      })
      .finally(() => {
        if (this._reconcilePromise === promise) {
          this._reconcilePromise = null;
        }
      });
  },

  async loadContext(explicitSelections) {
    const selections =
      Array.isArray(explicitSelections) && explicitSelections.length
        ? explicitSelections
        : this.data.selections || [];
    if (!selections.length) return;
    if (Array.isArray(explicitSelections) && explicitSelections.length) {
      this.setData({ selections });
    }
    const seq = (this._contextSeq || 0) + 1;
    this._contextSeq = seq;
    this.setData({
      contextLoading: true,
      contextLoadFailed: false,
      detailLoadError: "",
      error: "",
    });
    try {
      const payload = {
        selections: selections.map((s) => {
          const entry = { listingId: s.listingId, quantity: Number(s.quantity) };
          if (s.quotationId) entry.quotationId = s.quotationId;
          return entry;
        }),
        fromCart: Boolean(this.data.fromCart),
      };
      const ctx = await ui.api.request("/api/buyer/checkout-context", "POST", payload);
      if (this._unloaded || seq !== this._contextSeq) return;
      const patch = applyCloudCheckoutContext(ctx, this.data, ui);
      patch.taxPolicySummary = summarizeTaxPolicy(patch.taxPolicy, patch.sellerType);
      patch.previewItems = (patch.previewItems || []).map((it) =>
        Object.assign({}, it, {
          thumb:
            it.thumb ||
            routes.resolveFallbackProductImage(
              { title: it.title, scene: patch.scene },
              patch.scene,
            ),
        }),
      );
      this.setData(patch);
      this.scheduleAutoPreview();
    } catch (e) {
      if (this._unloaded || seq !== this._contextSeq) return;
      const loginReq = Boolean(e && e.loginRequired);
      this.setData({
        contextLoading: false,
        contextLoadFailed: !loginReq,
        loggedIn: !loginReq,
        detailLoadError: loginReq ? "" : (e && e.message) || "结算上下文加载失败，请重试",
        error: loginReq ? "" : (e && e.message) || "结算上下文加载失败，请重试",
        errorRef: (e && e.ref) || "",
        authState: loginReq ? "LOGIN_REQUIRED" : "",
      });
    }
  },

  async loadInvoiceProfiles() {
    try {
      const profiles = await api.all("invoiceProfiles");
      if (this._unloaded) return;
      const active = (profiles || []).filter((p) => p && p.state === "ACTIVE");
      const currentId = this.data.selectedInvoiceProfileId;
      const matchedIdx = currentId
        ? active.findIndex((p) => p.id === currentId)
        : -1;
      const chosenIdx = matchedIdx >= 0 ? matchedIdx : 0;
      const chosen = active[chosenIdx] || null;
      this.setData({
        invoiceProfiles: active,
        invoiceProfileIndex: chosenIdx,
        selectedInvoiceProfileId: chosen ? chosen.id : "",
        selectedInvoiceTitle: chosen ? chosen.title : "",
      });
    } catch (ignored) {}
  },

  enterUnavailableState(err) {
    this.setData(buildUnavailableStatePatch(err));
  },

  scheduleAutoPreview() {
    if (this._previewTimer && typeof clearTimeout === "function") {
      clearTimeout(this._previewTimer);
    }
    if (!canAutoPreviewCheckout(this.data)) return;
    this._previewTimer = setTimeout(() => {
      this._previewTimer = null;
      if (!this._unloaded && canAutoPreviewCheckout(this.data)) {
        this.preview();
      }
    }, 180);
  },

  async preview(options) {
    const ok = await runCheckoutPreview(this, options, {
      api,
      ui,
      buildDisclosureView: buildSimpleDisclosureView,
    });
    if (ok && this.data.quote) {
      const q = this.data.quote;
      const parts = ui.priceParts(q.totalCents || 0);
      this.setData({
        discountText: ui.money(Number(q.discountCents || 0)),
        totalPartsInt: parts.int,
        totalPartsDec: parts.dec,
      });
    }
    return ok;
  },

  syncCartAndRePreview(shownBefore, attempt, expectedSeq) {
    return runSyncCartAndRePreview(this, shownBefore, attempt, expectedSeq, {
      api,
      ui,
    });
  },

  pickMethod(e) {
    const method = e.currentTarget.dataset.method || "SHIP";
    if (method === this.data.method) return;
    if (method === "SHIP" && !this.data.allowShip) {
      wx.showToast({ title: "当前商品仅支持到仓自提", icon: "none" });
      return;
    }
    if (method === "PICKUP" && !this.data.allowPickup) {
      wx.showToast({
        title: this.data.pickupUnavailableReason || "当前商品暂不支持自提",
        icon: "none",
      });
      return;
    }
    this.setData(buildQuoteInvalidationPatch({ method, error: "" }));
    this.scheduleAutoPreview();
  },

  pickPickupPoint(e) {
    const id = e.currentTarget.dataset.id || "";
    const normalized = normalizePickupPoints(this.data.pickupPoints, id);
    this.setData(
      buildQuoteInvalidationPatch({
        pickupPoints: normalized.list,
        pickupPointId: normalized.chosenId,
        selectedPickupPoint: normalized.selected,
        error: "",
      }),
    );
    this.scheduleAutoPreview();
  },

  openAddressBook() {
    ui.go(routes.ROUTES.ADDRESSES + "?select=1");
  },

  chooseWechatAddress() {
    if (typeof wx.chooseAddress !== "function") {
      this.openAddressBook();
      return;
    }
    wx.chooseAddress({
      success: async (res) => {
        const draft = buildWechatAddressDraft(res, this.data);
        this.setData(
          buildQuoteInvalidationPatch({
            receiver: draft.receiver,
            phone: draft.phone,
            address: draft.address,
            error: "",
          }),
        );
        try {
          const saved = await api.saveAddress({
            receiver: draft.receiver,
            phone: draft.phone,
            address: draft.address,
            isDefault: !this.data.savedAddresses.length,
          });
          if (saved && saved.id && !this._unloaded) {
            const nextList = [saved].concat(
              (this.data.savedAddresses || []).filter((a) => a.id !== saved.id),
            );
            const picked = pickDefaultCloudAddress(nextList, saved.id);
            this.setData({
              savedAddresses: picked.list,
              selectedAddressId: picked.selectedId,
              selectedAddress: picked.selected,
            });
          }
        } catch (ignored) {}
        this.scheduleAutoPreview();
      },
      fail: () => {},
    });
  },

  onContactInput(e) {
    const field = e.currentTarget.dataset.field;
    if (!field) return;
    const patch = {};
    patch[field] = e.detail.value;
    this.setData(buildQuoteInvalidationPatch(patch));
    this.scheduleAutoPreview();
  },

  onPurchasePurposePickerChange(e) {
    const idx = Number((e && e.detail && e.detail.value) || 0);
    const opts = this.data.purchasePurposeOptions || [];
    const hit = opts[idx] || opts[0] || null;
    this.setData({
      purchasePurposeIndex: hit ? opts.indexOf(hit) : 0,
      purchasePurpose: (hit && hit.value) || "ENTERPRISE_PROCUREMENT",
      purchasePurposeLabel: (hit && hit.label) || "企业采购",
    });
  },

  _setInvoiceProfileIndex(idx) {
    const list = this.data.invoiceProfiles || [];
    const hit = idx >= 0 ? list[idx] || null : null;
    this.setData({
      invoiceProfileIndex: idx >= 0 ? idx : 0,
      selectedInvoiceProfileId: hit ? hit.id : "",
      selectedInvoiceTitle: hit ? hit.title : "",
    });
  },

  pickInvoiceProfile(e) {
    const id = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || "";
    const list = this.data.invoiceProfiles || [];
    this._setInvoiceProfileIndex(list.findIndex((p) => p && p.id === id));
  },

  onInvoiceProfilePickerChange(e) {
    this._setInvoiceProfileIndex(Number((e && e.detail && e.detail.value) || 0));
  },

  onRemarkInput(e) {
    this.setData({ buyerRemark: e.detail.value });
  },

  onItemImgError(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id;
    if (!id) return;
    const fallback =
      this.data.scene === "CLEARANCE"
        ? "/assets/flagship/prod-rack.png"
        : "/assets/flagship/prod-box.png";
    const items = this.data.previewItems || [];
    /** @type {Record<string, string>} */
    const patch = {};
    let changed = false;
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (it && it.listingId === id && it.thumb !== fallback) {
        patch["previewItems[" + i + "].thumb"] = fallback;
        changed = true;
      }
    }
    if (changed) this.setData(patch);
  },

  toggleDisclosureAck() {
    this.setData({
      disclosureAcknowledged: !this.data.disclosureAcknowledged,
      disclosureHighlight: false,
      error: "",
    });
  },

  fallbackToListing() {
    this.setData(buildFallbackToListingPatch(this.data));
    this.scheduleAutoPreview();
  },

  refreshPreview() {
    this.preview();
  },

  submit() {
    return this.submitOrder();
  },

  submitOrder() {
    // 清仓瑕疵未确认时滚动定位并高亮提示，绝不发起下单或订阅授权
    if (
      this.data.quote &&
      this.data.quote.requiresDisclosureAck &&
      !this.data.disclosureAcknowledged
    ) {
      const tip = "请先勾选确认清仓成色与瑕疵条款";
      this.setData({ disclosureHighlight: true, error: tip });
      if (typeof wx !== "undefined" && typeof wx.pageScrollTo === "function") {
        wx.pageScrollTo({ selector: "#coDiscCard", duration: 260 });
      }
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: tip, icon: "none" });
      }
      return Promise.resolve();
    }
    // 必须在点击事件同步入口请求订阅授权，避免 await 丢失手势上下文
    if (
      this.data.quote &&
      !this.data.quoteDirty &&
      canAutoPreviewCheckout(this.data) &&
      (!this.data.quote.requiresDisclosureAck || this.data.disclosureAcknowledged)
    ) {
      requestSubscribeFromTap(this, ui.api, [
        "SHIPMENT_CREATED",
        "PICKUP_PREPARED",
      ]);
    }
    return runCheckoutSubmit(this, {
      api: ui.api,
      ui,
      run: ui.run,
    });
  },

  backCart() {
    ui.go(routes.ROUTES.CART);
  },

  goLogin() {
    ui.go(routes.ROUTES.LOGIN + "?redirect=" + encodeURIComponent(routes.ROUTES.CHECKOUT));
  },
});
