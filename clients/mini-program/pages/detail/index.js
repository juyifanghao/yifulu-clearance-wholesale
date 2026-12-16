const ui = require("../../utils/ui");
const {
  isListingUnavailableError,
  isListingStatusUnavailable,
} = require("../../utils/listingAvailability");
const {
  APPOINT_NOTE_PILLS,
  tomorrowDate,
  pillsForMode,
  isSingleSkuMixedWaived,
  clearanceUnavailableToast,
  computeQuantityState,
  buildDetailViewState,
  markSiblingSoldOut,
  buildUnavailableState,
  isPrecheckSoldOut,
  resolveAppointmentIso,
} = require("../../utils/detailModel");
const { addDetailListingToCart } = require("../../utils/cartBadge");
const { buildProductSharePayload } = require("../../utils/shareCard");
const { summarizeTaxPolicy } = require("../../utils/invoice");
const {
  requestSubscribeFromTap,
  prefetchSubscribeHealth,
} = require("../../utils/subscribeNotify");
const { api, run, form } = ui;

Page({
  /** @type {Record<string, any> | null} */
  _subscribeHealth: null,
  data: {
    id: "",
    item: null,
    pickupPoints: [],
    images: [],
    swiperIndex: 0,
    categoryNames: null,
    qty: "1",
    qtyHint: "",
    cartHint: "",
    canMinus: false,
    canPlus: false,
    canSubmit: false,
    canAddToCart: false,
    clearanceActionDisabled: false,
    activeUnitPriceText: "",
    estSubtotalText: "",
    unitText: "件",
    nextTier: null,
    tierDiff: 0,
    nextTierPrice: "",
    nextTierThreshold: 0,
    atBestTier: false,
    specSummary: "",
    specGroups: [],
    siblingList: [],
    hasMultiSku: false,
    sheetOpen: false,
    clearanceSheetOpen: false,
    clearanceMode: "APPOINT",
    notePills: APPOINT_NOTE_PILLS,
    cartCount: 0,
    mixedText: "",
    packagingText: "",
    sampleText: "",
    taxPolicySummary: "",
    expiresText: "",
    message: "",
    contactPhone: "",
    visitDate: tomorrowDate(),
    visitTime: "10:00",
    visitAt: "",
    busy: false,
    listingUnavailable: false,
    unavailableReason: "",
    error: "",
    errorRef: "",
    authState: "",
  },
  onLoad(o) {
    prefetchSubscribeHealth(this, api);
    this.setData({
      id: (o && o.id) || "",
      cartCount: ui.getCartBadgeCount(),
    });
  },
  onShow() {
    prefetchSubscribeHealth(this, api);
    this.setData({ cartCount: ui.getCartBadgeCount() });
    if (this.data.id) this.load(this.data.id);
  },
  onPullDownRefresh() {
    this.load(this.data.id).then(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },
  onSwiperChange(e) {
    this.setData({ swiperIndex: Number(e.detail && e.detail.current) || 0 });
  },
  input(e) {
    this.setData(Object.assign(form(e), { error: "", errorRef: "" }));
  },
  pickQuickNote(e) {
    const note = e.currentTarget.dataset.note || "";
    if (note) this.setData({ message: note });
  },
  pickDate(e) {
    this.setData({ visitDate: e.detail.value, visitAt: "" });
  },
  pickTime(e) {
    this.setData({ visitTime: e.detail.value, visitAt: "" });
  },
  syncQuantity(rawQty, baseItem) {
    const x = baseItem || this.data.item;
    if (!x) return;
    this.setData(computeQuantityState(rawQty, x));
  },
  enterUnavailableState(cause) {
    this.setData(
      Object.assign(buildUnavailableState(cause), { taxPolicySummary: "" }),
    );
  },
  applyNextTier() {
    const target = Number(this.data.nextTierThreshold || 0);
    if (target > 0) {
      this.syncQuantity(target);
    }
  },
  load(targetId) {
    const explicitId = typeof targetId === "string" ? targetId.trim() : "";
    const listingId = explicitId || this.data.id;
    const isSiblingSwitch =
      Boolean(explicitId) &&
      Boolean(this.data.id) &&
      explicitId !== this.data.id &&
      Boolean(this.data.item);
    return run(this, async () => {
      prefetchSubscribeHealth(this, api);
      let names = this.data.categoryNames;
      if (!names) {
        try {
          const cats = await api.request("/api/categories");
          names = ui.categoryNames(cats);
          this.setData({ categoryNames: names });
        } catch (ignored) {
          names = {};
        }
      }
      let raw;
      try {
        raw = await api.request(
          "/api/catalog/" + encodeURIComponent(listingId),
        );
      } catch (err) {
        if (isListingUnavailableError(err)) {
          if (isSiblingSwitch) {
            this.setData({
              siblingList: markSiblingSoldOut(this.data.siblingList, listingId),
              error: "所选规格已下架，请选择其他规格",
              errorRef: "",
            });
            return;
          }
          this.enterUnavailableState(err);
          return;
        }
        throw err;
      }
      if (!raw || isListingStatusUnavailable(raw)) {
        if (isSiblingSwitch) {
          this.setData({
            error: "所选规格已下架，请选择其他规格",
            errorRef: "",
          });
          return;
        }
        this.enterUnavailableState({ code: "LISTING_NOT_PUBLISHED" });
        return;
      }
      const prevMerchantId = this.data.item && this.data.item.merchantId;
      const initialTaxSummary = raw.taxPolicy
        ? summarizeTaxPolicy(raw.taxPolicy, raw.sellerType)
        : prevMerchantId && prevMerchantId === raw.merchantId
          ? this.data.taxPolicySummary || ""
          : "";
      const view = buildDetailViewState(raw, names, ui.getCartBadgeCount());
      this.setData(
        Object.assign({}, view.patch, { taxPolicySummary: initialTaxSummary }),
      );
      this.syncQuantity(view.defaultQty, view.decorated);
      if (raw.merchantId && !raw.taxPolicy) {
        const shop = await api
          .request("/api/shops/" + encodeURIComponent(raw.merchantId))
          .catch(() => null);
        if (shop && this.data.id === raw.id) {
          this.setData({
            taxPolicySummary: summarizeTaxPolicy(
              shop.taxPolicy,
              shop.sellerType || raw.sellerType,
            ),
          });
        }
      }
    });
  },
  openSheet() {
    if (!this.data.item || this.data.item.scene !== "WHOLESALE") return;
    this.setData({ sheetOpen: true });
  },
  closeSheet() {
    this.setData({ sheetOpen: false });
  },
  openClearanceSheet(mode) {
    const blockedMsg = clearanceUnavailableToast(this.data.item);
    if (blockedMsg) {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: blockedMsg, icon: "none" });
      }
      this.setData({ error: blockedMsg, errorRef: "" });
      return;
    }
    this.setData({
      clearanceSheetOpen: true,
      clearanceMode: mode,
      notePills: pillsForMode(mode, this.data.item),
      error: "",
      errorRef: "",
    });
  },
  openAppointSheet() {
    this.openClearanceSheet("APPOINT");
  },
  openInquireSheet() {
    this.openClearanceSheet(
      this.data.item && this.data.item.negotiable ? "INQUIRE" : "APPOINT",
    );
  },
  switchClearanceMode(e) {
    const mode = e.currentTarget.dataset.mode || "APPOINT";
    this.setData({
      clearanceMode: mode,
      notePills: pillsForMode(mode, this.data.item),
      error: "",
      errorRef: "",
    });
  },
  closeClearanceSheet() {
    this.setData({ clearanceSheetOpen: false });
  },
  noop() {},
  pickSpec(e) {
    const nextId = e.currentTarget.dataset.listingId;
    if (!nextId || nextId === this.data.id) return Promise.resolve();
    return this.load(nextId);
  },
  stepBy(delta) {
    const x = this.data.item;
    if (!x || (x.scene === "CLEARANCE" && x.saleMode === "TAKE_ALL")) return;
    const minForStep = isSingleSkuMixedWaived(x)
      ? Math.max(1, Number(x.purchaseStep) || 1)
      : Math.max(1, Number(x.minOrderQty) || 1);
    const next = ui.stepQuantity(
      this.data.qty,
      delta,
      minForStep,
      x.purchaseStep || 1,
      x.available,
    );
    this.syncQuantity(next);
  },
  minus() {
    this.stepBy(-1);
  },
  plus() {
    this.stepBy(1);
  },
  qtyInput(e) {
    this.syncQuantity(e.detail.value);
  },
  previewImage(e) {
    const current = e.currentTarget.dataset.src;
    if (current && typeof wx.previewImage === "function") {
      wx.previewImage({ urls: this.data.images, current });
    }
  },
  callStore(e) {
    const phone = e.currentTarget.dataset.phone;
    if (phone && typeof wx.makePhoneCall === "function") {
      wx.makePhoneCall({ phoneNumber: phone });
    }
  },
  openShop() {
    if (!this.data.item) return;
    ui.go(
      "/pages/shop/index?merchantId=" +
        encodeURIComponent(this.data.item.merchantId),
    );
  },
  openCart() {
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
  ensureActionReady(opts) {
    if (!api.requireLogin()) return false;
    if (opts && opts.blockBusy && this.data.busy) return false;
    if (
      this.data.listingUnavailable ||
      !this.data.item ||
      isListingStatusUnavailable(this.data.item)
    ) {
      this.enterUnavailableState({ code: "LISTING_NOT_PUBLISHED" });
      return false;
    }
    if (opts && opts.requireSubmittable && !this.data.canSubmit) {
      this.setData({
        error: this.data.qtyHint || opts.fallbackError,
        errorRef: "",
      });
      return false;
    }
    if (opts && opts.requireCartable && !this.data.canAddToCart) {
      this.setData({
        error: this.data.cartHint || this.data.qtyHint || opts.fallbackError,
        errorRef: "",
      });
      return false;
    }
    return true;
  },
  runAvailabilityGuarded(work) {
    return run(this, async () => {
      try {
        return await work();
      } catch (err) {
        if (isListingUnavailableError(err)) {
          this.enterUnavailableState(err);
          return;
        }
        throw err;
      }
    });
  },
  buy() {
    if (
      !this.ensureActionReady({
        blockBusy: true,
        requireSubmittable: true,
        fallbackError: "当前商品暂不可购买",
      })
    ) {
      return Promise.resolve();
    }
    const listingId = this.data.id;
    const requestedQty = Number(this.data.qty);
    return this.runAvailabilityGuarded(async () => {
      if (listingId && api && typeof api.request === "function") {
        const latest = await api.request(
          "/api/catalog/" + encodeURIComponent(listingId),
        );
        if (!latest || isListingStatusUnavailable(latest)) {
          this.enterUnavailableState({ code: "LISTING_NOT_PUBLISHED" });
          return;
        }
        if (isPrecheckSoldOut(latest)) {
          const refreshed = Object.assign({}, this.data.item, latest, {
            available: Number(latest.available || 0),
          });
          this.syncQuantity(requestedQty, refreshed);
          this.setData({
            sheetOpen: false,
            clearanceSheetOpen: false,
            error: "当前商品暂时无货或暂不可售",
            errorRef: "",
          });
          return;
        }
      }
      this.setData({ sheetOpen: false, clearanceSheetOpen: false });
      wx.setStorageSync("market.checkout.fromCart", false);
      wx.setStorageSync("market.checkout.selections", [
        { listingId, quantity: requestedQty, quotationId: "" },
      ]);
      ui.go("/pages/checkout/index");
    });
  },
  add() {
    if (
      !this.ensureActionReady({
        requireCartable: true,
        fallbackError: "请调整为符合起批规则的数量",
      })
    ) {
      return Promise.resolve();
    }
    return this.runAvailabilityGuarded(async () => {
      const item = Object.assign({}, this.data.item, {
        id: this.data.id,
        unitText: this.data.unitText,
      });
      const res = await addDetailListingToCart(item, Number(this.data.qty));
      this.setData(
        res.maxStock
          ? { sheetOpen: false }
          : { sheetOpen: false, cartCount: res.cartCount },
      );
    });
  },
  inquire() {
    const blockedMsg = clearanceUnavailableToast(this.data.item);
    if (blockedMsg) {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: blockedMsg, icon: "none" });
      }
      this.setData({
        clearanceSheetOpen: false,
        error: blockedMsg,
        errorRef: "",
      });
      return Promise.resolve();
    }
    if (
      !this.ensureActionReady({
        blockBusy: true,
        requireSubmittable: true,
        fallbackError: "请确认采购数量",
      })
    ) {
      return Promise.resolve();
    }
    const subscribePromise = requestSubscribeFromTap(this, api, [
      "QUOTATION_ISSUED",
    ]);
    return this.runAvailabilityGuarded(async () => {
      await subscribePromise;
      await api.command("quotation.request", {
        lotId: this.data.id,
        quantity: Number(this.data.qty),
        message: this.data.message || "申请议价",
      });
      this.setData({ clearanceSheetOpen: false });
      ui.go("/pages/quotes/index");
    });
  },
  appointment() {
    const blockedMsg = clearanceUnavailableToast(this.data.item);
    if (blockedMsg) {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: blockedMsg, icon: "none" });
      }
      this.setData({
        clearanceSheetOpen: false,
        error: blockedMsg,
        errorRef: "",
      });
      return Promise.resolve();
    }
    if (!this.ensureActionReady()) return Promise.resolve();
    const contactPhone = String(this.data.contactPhone || "").trim();
    if (!/^1[3-9]\d{9}$/.test(contactPhone)) {
      this.setData({
        error: "请填写有效的 11 位联系电话，便于仓库接待确认",
        errorRef: "",
      });
      return Promise.resolve();
    }
    return this.runAvailabilityGuarded(async () => {
      const requestedAt = resolveAppointmentIso(
        this.data.visitAt,
        this.data.visitDate,
        this.data.visitTime,
      );
      if (!requestedAt) {
        throw new Error("请选择预约日期和时间");
      }
      await api.command("appointment.request", {
        lotId: this.data.id,
        requestedAt,
        message: this.data.message || "预约到仓看货",
        contactPhone,
      });
      this.setData({
        clearanceSheetOpen: false,
        contactPhone: "",
        message: "",
      });
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "已提交预约", icon: "success" });
      }
      ui.go("/pages/quotes/index?tab=appointments");
    });
  },
  onShareAppMessage() {
    const item = this.data.item || {};
    const firstImage =
      Array.isArray(this.data.images) && this.data.images.length > 0
        ? this.data.images[0]
        : "";
    return buildProductSharePayload(
      Object.assign({}, item, {
        id: this.data.id || item.id || "",
        unitText: this.data.unitText || item.unitText || item.unit || "",
        imageUrl: firstImage,
      }),
    );
  },
  onShareTimeline() {
    const item = this.data.item || {};
    const firstImage =
      Array.isArray(this.data.images) && this.data.images.length > 0
        ? this.data.images[0]
        : "";
    const id = String(this.data.id || item.id || "").trim();
    const payload = buildProductSharePayload(
      Object.assign({}, item, {
        id,
        unitText: this.data.unitText || item.unitText || item.unit || "",
        imageUrl: firstImage,
      }),
    );
    return {
      title: payload.title,
      query: id ? "id=" + encodeURIComponent(id) : "",
      imageUrl: payload.imageUrl || "",
    };
  },
});
