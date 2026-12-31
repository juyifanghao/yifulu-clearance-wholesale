const ui = require("../../../../utils/ui");
const detailModel = require("../../../../utils/detailModel");
const cartBadge = require("../../../../utils/cartBadge");
const { buildProductSharePayload } = require("../../../../utils/shareCard");
const {
  isListingUnavailableError,
  isListingStatusUnavailable,
} = require("../../../../utils/listingAvailability");
const subscribeNotify = require("../../../../utils/subscribeNotify");
const { summarizeTaxPolicy } = require("../../../../utils/invoice");
const {
  clearCheckoutDraftStorage,
  CHECKOUT_SELECTIONS_KEY,
  CHECKOUT_FROM_CART_KEY,
} = require("../../../../utils/checkoutContext");
const { fetchBoundPhone } = require("../../../../utils/wechatPhone");
const config = require("../../../../config");

function buildParamRows(raw, decorated) {
  const rows = [];
  if (raw.skuCode) rows.push({ label: "货号 / 编号", value: raw.skuCode });
  if (decorated.categoryText) rows.push({ label: "所属类目", value: decorated.categoryText });
  if (raw.packagingSpecText) rows.push({ label: "包装规格", value: raw.packagingSpecText });
  if (raw.referenceBaseUnitPriceText) {
    rows.push({ label: "折合单价", value: raw.referenceBaseUnitPriceText });
  }
  if (raw.scene === "CLEARANCE") {
    if (decorated.conditionText) rows.push({ label: "资产成色", value: decorated.conditionText });
    if (raw.disclosure && raw.disclosure.manufactureYear) {
      rows.push({ label: "生产年份", value: raw.disclosure.manufactureYear + "年" });
    }
    if (decorated.location) rows.push({ label: "存放仓点", value: decorated.location });
    if (raw.disclosure && raw.disclosure.handoverTerms) {
      rows.push({ label: "交割条款", value: raw.disclosure.handoverTerms });
    }
    if (raw.disclosure && raw.disclosure.afterSalesTerms) {
      rows.push({ label: "售后保障", value: raw.disclosure.afterSalesTerms });
    }
  } else {
    if (decorated.moqText) rows.push({ label: "起批规则", value: decorated.moqText });
    if (decorated.deliveryText) rows.push({ label: "履约方式", value: decorated.deliveryText });
    if (decorated.freightText) rows.push({ label: "运费说明", value: decorated.freightText });
  }
  const specs = raw.specs || {};
  Object.keys(specs).forEach((k) => {
    if (specs[k]) rows.push({ label: k, value: String(specs[k]) });
  });
  return rows;
}

function buildQuickChips(raw, decorated) {
  const chips = [];
  const tiers = Array.isArray(raw.tiers) ? raw.tiers : [];
  const minQty = Math.max(1, Number(raw.minOrderQty) || 1);
  const stepQty = Math.max(1, Number(raw.purchaseStep) || 1);
  const available = Number(raw.available || 0);
  const unit = decorated.unitText || "件";
  const singleWaived = detailModel.isSingleSkuMixedWaived(raw);
  const canSample = Boolean(raw.supportsSampleBuy) || minQty === 1 || singleWaived;
  const sampleQty = minQty === 1 ? 1 : singleWaived ? stepQty : 1;

  if (canSample && sampleQty <= Math.max(1, available)) {
    chips.push({
      label: sampleQty === 1 ? "1" + unit + "拿样" : sampleQty + unit + "试采",
      qty: sampleQty,
      kind: "sample",
    });
  }
  chips.push({
    label: minQty + unit + "起批档",
    qty: minQty,
    kind: "moq",
  });
  if (tiers.length > 0) {
    const top = tiers[tiers.length - 1];
    const topThreshold = Math.max(minQty, Number(top.threshold) || minQty);
    if (topThreshold !== minQty && topThreshold <= Math.max(topThreshold, available)) {
      chips.push({
        label: topThreshold + unit + "封顶价",
        qty: topThreshold,
        kind: "max",
      });
    }
  }
  return chips;
}

// 原生 <slider> 的 bindchanging 触发在逻辑层 JS 线程，非纯 WXS 视图层直驱；
// 此处仅做 JS 节流以降低低端安卓 setData 桥接频率，松手 bindchange 无节流精准落盘。
// applyQty 仅更新标量与小字段（已剥离 qtyState.item），取 100ms 节流（峰值 10.0 次/秒，较 60ms 约 16.7 次/秒降 40%）；
// bidCents 仅单字段取 80ms（峰值 12.5 次/秒，较 60ms 降 25%）。
const QTY_SLIDER_THROTTLE_MS = 100;
const BID_SLIDER_THROTTLE_MS = 80;

Page({
  _qtySlideAt: 0,
  _bidSlideAt: 0,

  data: {
    id: "",
    loading: true,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
    listingUnavailable: false,
    unavailableReason: "",

    item: null,
    isWholesale: true,
    isClearance: false,
    isTakeAll: false,
    images: [],
    swiperIndex: 0,
    fallbackImage: "/assets/flagship/prod-paper.png",

    siblingList: [],
    hasMultiSku: false,
    mixedText: "",
    paramRows: [],

    // 批发阶梯拖拽引擎状态
    qty: "1",
    sliderQty: 1,
    sliderMin: 1,
    sliderMax: 100,
    sliderStep: 1,
    quickChips: [],
    qtyHint: "",
    cartHint: "",
    unitText: "件",
    canMinus: false,
    canPlus: false,
    canSubmit: false,
    canAddToCart: false,
    clearanceActionDisabled: false,
    tierList: [],

    // 清仓瑕疵点位与批内明细
    hotspots: [],
    hasHotspots: false,
    activeHotspotIndex: 0,
    activeHotspot: null,
    defectSummary: "",
    defectLines: [],
    assetRows: [],
    assetCount: 0,
    hasAssetAllocation: false,
    totalAllocatedText: "",
    countdownText: "",
    countdownUrgent: false,

    // 自提与店铺
    pickupPoints: [],
    taxPolicySummary: "",
    cartCount: 0,
    isFavorite: false,
    favBusy: false,

    // 自营保障说明抽屉
    guaranteeSheetOpen: false,

    // 清仓议价 / 预约看货双 Tab 抽屉
    clearanceSheetOpen: false,
    clearanceTab: "bid", // "bid" | "visit"
    bidMinCents: 0,
    bidMaxCents: 0,
    bidStepCents: 100,
    bidCents: 0,
    bidNote: "",
    bidPills: [],
    bidResult: null,

    visitDate: detailModel.tomorrowDate(),
    visitTime: "10:00",
    visitPhone: "",
    visitNote: "",
    visitPills: [],
    visitResult: null,
    sheetError: "",
  },

  _rawItem: null,
  _subscribeHealth: null,

  onLoad(options) {
    const id = options && options.id ? decodeURIComponent(String(options.id)) : "";
    this.setData({
      id,
      visitDate: detailModel.tomorrowDate(),
      cartCount: cartBadge.getCartBadgeCount(),
    });
    subscribeNotify.prefetchSubscribeHealth(this, ui.api);
    if (id) {
      this.loadDetail(id);
    } else {
      this.setData({
        loading: false,
        listingUnavailable: true,
        unavailableReason: "缺少商品编号，请返回重新选择",
      });
    }
  },

  onShow() {
    this.setData({ cartCount: cartBadge.getCartBadgeCount() });
  },

  onPullDownRefresh() {
    const id = this.data.id;
    if (!id) {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
      return;
    }
    this.loadDetail(id, { forceRefresh: true }).finally(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },

  onShareAppMessage() {
    return buildProductSharePayload(this._rawItem || this.data.item || {}, {
      apiBase: config.apiBase,
    });
  },

  load(id) {
    return this.loadDetail(id || this.data.id);
  },

  /**
   * @param {string} id
   * @param {{forceRefresh?: boolean}} [options]
   */
  async loadDetail(id, options) {
    const reqOpts =
      options && options.forceRefresh ? { forceRefresh: true } : undefined;
    this.setData({ loading: true, error: "", errorRef: "", authState: "" });
    try {
      const [raw, categories] = await Promise.all([
        ui.api.request("/api/catalog/" + encodeURIComponent(id)),
        ui.api
          .request("/api/categories", "GET", undefined, {}, reqOpts)
          .catch(() => []),
      ]);
      if (!raw || isListingStatusUnavailable(raw)) {
        this._rawItem = null;
        this.setData(
          Object.assign(
            { loading: false },
            detailModel.buildUnavailableState({ code: "LISTING_NOT_PUBLISHED" }),
          ),
        );
        return;
      }
      // 不阻塞首屏骨架屏渲染：先发出 /api/shops 请求，主 setData 立即落屏后按需回填税票政策
      const shopTask = raw.merchantId
        ? ui.api
            .request("/api/shops/" + encodeURIComponent(String(raw.merchantId)))
            .then((shop) => {
              if (
                this._rawItem === raw &&
                this.data.id === id &&
                shop &&
                shop.taxPolicy
              ) {
                const summary = summarizeTaxPolicy(shop.taxPolicy);
                if (summary) {
                  this.setData({ taxPolicySummary: summary });
                }
              }
            })
            .catch(() => {})
        : Promise.resolve();
      this._rawItem = raw;
      const catMap = ui.categoryNames(Array.isArray(categories) ? categories : []);
      const view = detailModel.buildDetailViewState(
        raw,
        catMap,
        cartBadge.getCartBadgeCount(),
      );
      const decorated = view.decorated;
      const isWholesale = raw.scene === "WHOLESALE";
      const isClearance = raw.scene === "CLEARANCE";
      const isTakeAll = isClearance && raw.saleMode === "TAKE_ALL";
      const fallbackImage = ui.resolveFallbackProductImage(decorated, raw.scene);

      // 数量与阶梯滑块
      const qtyState = detailModel.computeQuantityState(view.defaultQty, decorated);
      const rawTiers = Array.isArray(raw.tiers) ? raw.tiers : [];
      const minQty = isTakeAll ? 1 : Math.max(1, Number(raw.minOrderQty) || 1);
      const stepQty = isTakeAll ? 1 : Math.max(1, Number(raw.purchaseStep) || 1);
      const singleWaived = !isTakeAll && detailModel.isSingleSkuMixedWaived(raw);
      const available = Number(raw.available || 0);
      const sliderMin = singleWaived ? stepQty : minQty;
      const tierList = rawTiers
        .map((t) => {
          const rawThreshold = Number(t && t.threshold);
          const rawPrice = Number(t && t.unitPriceCents);
          const threshold =
            Number.isFinite(rawThreshold) && rawThreshold >= 1
              ? Math.floor(rawThreshold)
              : 1;
          const unitPriceCents =
            Number.isFinite(rawPrice) && rawPrice >= 0
              ? Math.floor(rawPrice)
              : 0;
          return {
            threshold,
            unitPriceCents,
            priceText: ui.money(unitPriceCents),
          };
        })
        .sort((a, b) => a.threshold - b.threshold);
      const topTierThreshold =
        tierList.length > 0 ? tierList[tierList.length - 1].threshold : minQty;
      const desiredMax = Math.max(topTierThreshold * 2, minQty * 5, 100);
      const sliderMax =
        available >= sliderMin ? Math.min(available, Math.max(sliderMin, desiredMax)) : sliderMin;

      // 清仓瑕疵点位与批内明细折算
      const flaw = detailModel.normalizeFlawHotspots(raw.disclosure, raw);
      const clampedHotspots = flaw.hotspots.map((h) =>
        Object.assign({}, h, {
          displayXPct: Math.max(8, Math.min(92, Number(h.xPct) || 50)),
          displayYPct: Math.max(8, Math.min(82, Number(h.yPct) || 40)),
        }),
      );
      const assetView = detailModel.buildAssetAllocationView(
        raw.assets,
        raw.priceCents,
      );
      const countdown = isClearance
        ? detailModel.buildClearanceCountdown(raw.expiresAt)
        : { expired: false, text: "", urgent: false };
      const bidBounds = isClearance
        ? detailModel.computeBidBounds(raw.priceCents)
        : { minCents: 0, maxCents: 0, stepCents: 100, defaultCents: 0 };

      const gallery =
        view.patch.images && view.patch.images.length > 0
          ? view.patch.images
          : [fallbackImage];

      this.setData(
        Object.assign({}, view.patch, qtyState, {
          loading: false,
          images: gallery,
          fallbackImage,
          isWholesale,
          isClearance,
          isTakeAll,
          paramRows: buildParamRows(raw, decorated),
          tierList,
          sliderQty: Number(qtyState.qty) || sliderMin,
          sliderMin,
          sliderMax,
          sliderStep: stepQty,
          quickChips: isWholesale ? buildQuickChips(raw, decorated) : [],
          hotspots: clampedHotspots,
          hasHotspots: flaw.hasHotspots,
          activeHotspotIndex: 0,
          activeHotspot: clampedHotspots[0] || null,
          defectSummary: flaw.defectSummary,
          defectLines: flaw.defectLines,
          assetRows: assetView.rows,
          assetCount: assetView.assetCount,
          hasAssetAllocation: assetView.hasAllocation,
          totalAllocatedText: assetView.totalAllocatedText,
          countdownText: countdown.text,
          countdownUrgent: countdown.urgent,
          bidMinCents: bidBounds.minCents,
          bidMaxCents: bidBounds.maxCents,
          bidStepCents: bidBounds.stepCents,
          bidCents: bidBounds.defaultCents,
          bidPills: detailModel.pillsForMode("INQUIRE", raw),
          visitPills: detailModel.pillsForMode("APPOINT", raw),
          bidResult: null,
          visitResult: null,
          sheetError: "",
          taxPolicySummary: "",
        }),
      );

      if (typeof wx.setNavigationBarTitle === "function") {
        wx.setNavigationBarTitle({
          title: isClearance ? "企业清仓详情" : "源头批发详情",
        });
      }

      // 异步检查云端收藏态与已绑定手机号（静默失败不阻塞首屏）
      if (ui.api.session()) {
        this.syncFavoriteState(id);
        fetchBoundPhone(ui.api).then((info) => {
          if (info && info.phone && !this.data.visitPhone) {
            this.setData({ visitPhone: info.phone });
          }
        });
      }
      await shopTask;
    } catch (e) {
      if (isListingUnavailableError(e)) {
        this._rawItem = null;
        this.setData(
          Object.assign({ loading: false }, detailModel.buildUnavailableState(e)),
        );
        return;
      }
      this.setData({
        loading: false,
        error: (e && (e.message || e.errMsg)) || "商品详情加载失败，请重试",
        errorRef: (e && e.ref) || "",
      });
    }
  },

  async syncFavoriteState(listingId) {
    try {
      const res = await ui.api.listFavorites();
      const list = Array.isArray(res)
        ? res
        : res && Array.isArray(res.items)
          ? res.items
          : [];
      const hit = list.some(
        (it) =>
          it &&
          (String(it.listingId || it.id || "") === String(listingId)),
      );
      this.setData({ isFavorite: hit });
    } catch (ignored) {}
  },

  onSwiperChange(e) {
    const idx = Number((e && e.detail && e.detail.current) || 0);
    this.setData({ swiperIndex: idx });
  },

  onThumbTap(e) {
    const idx = Number((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.index) || 0);
    this.setData({ swiperIndex: idx });
  },

  onGalleryImgError(e) {
    const fb =
      this.data.fallbackImage ||
      ui.resolveFallbackProductImage(
        this.data.item || this._rawItem || {},
        this.data.isClearance ? "CLEARANCE" : "WHOLESALE",
      );
    const rawIdx =
      e && e.currentTarget && e.currentTarget.dataset
        ? e.currentTarget.dataset.index
        : undefined;
    const idx = rawIdx !== undefined ? Number(rawIdx) : this.data.swiperIndex;
    const imgs = Array.isArray(this.data.images) ? this.data.images : [];
    if (!imgs.length) {
      this.setData({ images: [fb] });
      return;
    }
    if (idx >= 0 && idx < imgs.length && imgs[idx] !== fb) {
      this.setData({ ["images[" + idx + "]"]: fb });
    }
  },

  previewGallery(e) {
    const idx = Number((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.index) || 0);
    const urls = this.data.images || [];
    if (!urls.length) return;
    if (typeof wx.previewImage === "function") {
      wx.previewImage({
        current: urls[idx] || urls[0],
        urls,
      });
    }
  },

  previewFlawEvidence(e) {
    const url = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.url) || "";
    if (!url || typeof wx.previewImage !== "function") return;
    wx.previewImage({ current: url, urls: [url] });
  },

  selectHotspot(e) {
    const idx = Number((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.index) || 0);
    const list = this.data.hotspots || [];
    if (!list[idx]) return;
    this.setData({
      activeHotspotIndex: idx,
      activeHotspot: list[idx],
    });
  },

  // 批发数量与阶梯滑块联动
  applyQty(rawQty) {
    if (!this.data.item) return;
    const qtyState = detailModel.computeQuantityState(rawQty, this.data.item);
    const num = Number(qtyState.qty) || this.data.sliderMin;
    const clampedSlider = Math.max(
      this.data.sliderMin,
      Math.min(this.data.sliderMax, num),
    );
    this.setData({
      qty: qtyState.qty,
      qtyHint: qtyState.qtyHint,
      cartHint: qtyState.cartHint,
      unitText: qtyState.unitText,
      canMinus: qtyState.canMinus,
      canPlus: qtyState.canPlus,
      canSubmit: qtyState.canSubmit,
      canAddToCart: qtyState.canAddToCart,
      clearanceActionDisabled: qtyState.clearanceActionDisabled,
      sliderQty: clampedSlider,
    });
  },

  onQtySliderChanging(e) {
    const now = Date.now();
    if (now - (this._qtySlideAt || 0) < QTY_SLIDER_THROTTLE_MS) return;
    const val = Number((e && e.detail && e.detail.value) || this.data.sliderMin);
    if (val === this.data.sliderQty && Number(this.data.qty) === val) return;
    this._qtySlideAt = now;
    this.applyQty(val);
  },

  onQtySliderChange(e) {
    this._qtySlideAt = Date.now();
    const val = Number((e && e.detail && e.detail.value) || this.data.sliderMin);
    this.applyQty(val);
  },

  plus() {
    return this.stepPlus();
  },

  minus() {
    return this.stepMinus();
  },

  stepMinus() {
    if (!this.data.item || !this.data.canMinus) return;
    const step = Math.max(1, Number(this.data.item.purchaseStep) || 1);
    const cur = Number(this.data.qty) || this.data.sliderMin;
    const waived = detailModel.isSingleSkuMixedWaived(this.data.item);
    const minFloor = waived ? step : Math.max(1, Number(this.data.item.minOrderQty) || 1);
    const next = Math.max(minFloor, cur - step);
    this.applyQty(next);
  },

  stepPlus() {
    if (!this.data.item || !this.data.canPlus) return;
    const step = Math.max(1, Number(this.data.item.purchaseStep) || 1);
    const cur = Number(this.data.qty) || this.data.sliderMin;
    const maxAvail = Math.max(cur, Number(this.data.item.available) || cur);
    const next = Math.min(maxAvail, cur + step);
    this.applyQty(next);
  },

  onQtyInput(e) {
    const raw = (e && e.detail && e.detail.value) || "";
    const digits = String(raw).replace(/[^\d]/g, "");
    this.applyQty(digits || "");
  },

  onQtyBlur() {
    const n = Number(this.data.qty);
    if (!Number.isInteger(n) || n <= 0) {
      this.applyQty(this.data.sliderMin);
    }
  },

  pickQuickChip(e) {
    const q = Number((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.qty) || 0);
    if (q > 0) this.applyQty(q);
  },

  pickTierBox(e) {
    const q = Number((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.qty) || 0);
    if (q > 0) this.applyQty(q);
  },

  switchSku(e) {
    const listingId = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || "";
    if (!listingId || listingId === this.data.id) return;
    this.setData({ id: listingId });
    this.loadDetail(listingId);
  },

  async toggleFavorite() {
    if (!this.data.id || this.data.favBusy) return;
    if (!ui.api.requireLogin()) return;
    this.setData({ favBusy: true });
    try {
      const res = await ui.api.toggleFavorite(this.data.id);
      const nextFav =
        res && typeof res.favorited === "boolean"
          ? res.favorited
          : res && typeof res.favorite === "boolean"
            ? res.favorite
            : !this.data.isFavorite;
      this.setData({ isFavorite: nextFav });
      if (typeof wx.showToast === "function") {
        wx.showToast({
          title: nextFav ? "已加入收藏夹" : "已取消收藏",
          icon: "success",
        });
      }
    } catch (e) {
      if (typeof wx.showToast === "function") {
        wx.showToast({
          title: (e && e.message) || "操作失败，请重试",
          icon: "none",
        });
      }
    } finally {
      this.setData({ favBusy: false });
    }
  },

  openShop() {
    const merchantId = this.data.item && this.data.item.merchantId;
    if (!merchantId) return;
    ui.go(
      ui.routes.ROUTES.SHOP +
        "?merchantId=" +
        encodeURIComponent(String(merchantId)),
    );
  },

  goCart() {
    ui.go(ui.routes.ROUTES.CART);
  },

  goQuotes() {
    ui.go(ui.routes.ROUTES.QUOTES);
  },

  enterUnavailableState(err) {
    this._rawItem = null;
    this.setData(
      Object.assign(
        { loading: false, taxPolicySummary: "" },
        detailModel.buildUnavailableState(err),
      ),
    );
  },

  goHome() {
    ui.go(ui.routes.ROUTES.HOME);
  },

  retryLoad() {
    if (this.data.id) {
      this.loadDetail(this.data.id);
    }
  },

  async precheckAvailability() {
    const latest = await ui.api.request(
      "/api/catalog/" + encodeURIComponent(this.data.id),
    );
    if (!latest || isListingStatusUnavailable(latest)) {
      this.setData(detailModel.buildUnavailableState({ code: "LISTING_NOT_PUBLISHED" }));
      return false;
    }
    if (detailModel.isPrecheckSoldOut(latest)) {
      this.setData({
        siblingList: detailModel.markSiblingSoldOut(
          this.data.siblingList,
          this.data.id,
        ),
        canSubmit: false,
        canAddToCart: false,
        clearanceActionDisabled: true,
      });
      if (typeof wx.showToast === "function") {
        wx.showToast({
          title:
            detailModel.clearanceUnavailableToast(latest) ||
            "库存不足或已售罄，请切换其他规格",
          icon: "none",
        });
      }
      return false;
    }
    return true;
  },

  launchOrbToCart(startX, startY) {
    const self = /** @type {any} */ (this);
    const orb =
      typeof self.selectComponent === "function"
        ? self.selectComponent("#flyCartOrb")
        : null;
    if (!orb || typeof orb.fly !== "function") return;
    const fallbackTargetX = () => {
      const winInfo =
        typeof wx !== "undefined" && typeof wx.getWindowInfo === "function"
          ? wx.getWindowInfo()
          : typeof wx !== "undefined" && typeof wx.getSystemInfoSync === "function"
            ? wx.getSystemInfoSync()
            : { windowWidth: 375 };
      return Math.round(Number((winInfo && winInfo.windowWidth) || 375) * 0.21);
    };
    const wxAny = typeof wx !== "undefined" ? /** @type {any} */ (wx) : null;
    if (wxAny && typeof wxAny.createSelectorQuery === "function") {
      const query = wxAny.createSelectorQuery().in(this);
      query.select(".bar-cart-btn").boundingClientRect((rect) => {
        if (rect && Number.isFinite(rect.left) && Number.isFinite(rect.top)) {
          const targetX = Math.round(rect.left + (Number(rect.width) || 0) / 2);
          const targetY = Math.round(rect.top + (Number(rect.height) || 0) / 2);
          orb.fly(startX, startY, targetX, targetY);
        } else {
          orb.fly(startX, startY, fallbackTargetX());
        }
      });
      query.exec();
      return;
    }
    orb.fly(startX, startY, fallbackTargetX());
  },

  addToCart(e) {
    if (!this.data.item || !this.data.canAddToCart) {
      if (typeof wx.showToast === "function") {
        wx.showToast({
          title: this.data.cartHint || this.data.qtyHint || "暂不可加购",
          icon: "none",
        });
      }
      return Promise.resolve();
    }
    if (!ui.api.requireLogin()) return Promise.resolve();
    const touch = (e && e.touches && e.touches[0]) || (e && e.detail) || {};
    const startX = Number(touch.clientX || touch.x || 180);
    const startY = Number(touch.clientY || touch.y || 520);
    return ui.run(this, async () => {
      const ok = await this.precheckAvailability();
      if (!ok) return;
      const qtyNum = Math.max(1, Number(this.data.qty) || 1);
      const res = await cartBadge.addDetailListingToCart(this.data.item, qtyNum);
      if (res && !res.maxStock) {
        this.setData({ cartCount: Number(res.cartCount || cartBadge.getCartBadgeCount()) });
        this.launchOrbToCart(startX, startY);
      }
    });
  },

  buyNow() {
    if (!this.data.item || !this.data.canSubmit) {
      const msg =
        (this.data.isClearance && detailModel.clearanceUnavailableToast(this.data.item)) ||
        this.data.qtyHint ||
        "当前商品暂不可下单";
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: msg, icon: "none" });
      }
      return Promise.resolve();
    }
    if (!ui.api.requireLogin()) return Promise.resolve();
    subscribeNotify.requestSubscribeFromTap(this, ui.api, [
      "SHIPMENT_CREATED",
      "PICKUP_PREPARED",
    ]);
    return ui.run(this, async () => {
      const ok = await this.precheckAvailability();
      if (!ok) return;
      const quantity = this.data.isTakeAll
        ? 1
        : Math.max(1, Number(this.data.qty) || 1);
      const selections = [{ listingId: this.data.id, quantity }];
      clearCheckoutDraftStorage();
      wx.setStorageSync(CHECKOUT_SELECTIONS_KEY, selections);
      wx.setStorageSync(CHECKOUT_FROM_CART_KEY, false);
      ui.go(ui.routes.ROUTES.CHECKOUT);
    });
  },

  openGuaranteeSheet() {
    this.setData({ guaranteeSheetOpen: true });
  },

  closeGuaranteeSheet() {
    this.setData({ guaranteeSheetOpen: false });
  },

  onGuaranteePopupVisibleChange(e) {
    const visible = Boolean(e && e.detail && e.detail.visible);
    if (!visible && this.data.guaranteeSheetOpen) {
      this.closeGuaranteeSheet();
    }
  },

  // 清仓议价 & 到仓看货抽屉
  openClearanceSheet(e) {
    const blocked = detailModel.clearanceUnavailableToast(this.data.item);
    if (blocked) {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: blocked, icon: "none" });
      }
      return;
    }
    const tab =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.tab) ||
      "bid";
    this.setData({
      clearanceSheetOpen: true,
      clearanceTab: tab === "visit" ? "visit" : "bid",
      sheetError: "",
    });
  },

  closeClearanceSheet() {
    this.setData({ clearanceSheetOpen: false, sheetError: "" });
  },

  onClearancePopupVisibleChange(e) {
    const visible = Boolean(e && e.detail && e.detail.visible);
    if (!visible && this.data.clearanceSheetOpen) {
      this.closeClearanceSheet();
    }
  },

  switchClearanceTab(e) {
    const tab =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.tab) ||
      "bid";
    this.setData({
      clearanceTab: tab === "visit" ? "visit" : "bid",
      sheetError: "",
    });
  },

  onBidSliderChanging(e) {
    const now = Date.now();
    if (now - (this._bidSlideAt || 0) < BID_SLIDER_THROTTLE_MS) return;
    const val = Math.round(Number((e && e.detail && e.detail.value) || this.data.bidCents));
    if (val === this.data.bidCents) return;
    this._bidSlideAt = now;
    this.setData({ bidCents: val });
  },

  onBidSliderChange(e) {
    this._bidSlideAt = Date.now();
    const val = Math.round(Number((e && e.detail && e.detail.value) || this.data.bidCents));
    this.setData({ bidCents: val });
  },

  onBidNoteInput(e) {
    this.setData({ bidNote: (e && e.detail && e.detail.value) || "" });
  },

  pickBidPill(e) {
    const text = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "";
    if (!text) return;
    this.setData({ bidNote: text });
  },

  inquire() {
    if (!this.data.item || this.data.busy) return Promise.resolve();
    const blocked = detailModel.clearanceUnavailableToast(this.data.item);
    if (blocked) {
      this.setData({ sheetError: blocked });
      return Promise.resolve();
    }
    if (!ui.api.requireLogin()) return Promise.resolve();
    subscribeNotify.requestSubscribeFromTap(this, ui.api, ["QUOTATION_ISSUED"]);
    const quantity = this.data.isTakeAll
      ? 1
      : Math.max(1, Number(this.data.qty) || 1);
    const message = String(this.data.bidNote || "").trim() || "申请议价";
    return ui.run(this, async () => {
      const ok = await this.precheckAvailability();
      if (!ok) return;
      const res = await ui.api.command("quotation.request", {
        lotId: this.data.id,
        quantity,
        message,
      });
      this.setData({
        bidResult: {
          id: (res && res.id) || "",
          shortId: ui.shortId(res && res.id),
          targetText: "",
          zheText: "",
        },
      });
    });
  },

  async submitBid() {
    if (!this.data.item || this.data.busy) return;
    const blocked = detailModel.clearanceUnavailableToast(this.data.item);
    if (blocked) {
      this.setData({ sheetError: blocked });
      return;
    }
    if (!ui.api.requireLogin()) return;
    subscribeNotify.requestSubscribeFromTap(this, ui.api, ["QUOTATION_ISSUED"]);
    const listed = Math.round(Number(this.data.item.priceCents) || 0);
    const bid = Math.round(Number(this.data.bidCents) || listed);
    const saved = Math.max(0, listed - bid);
    const tenths = listed > 0 ? Math.max(10, Math.min(100, Math.round((bid * 100) / listed))) : 100;
    const zheText = Math.floor(tenths / 10) + "." + (tenths % 10) + "折";
    const extraNote = String(this.data.bidNote || "").trim();
    const message =
      "期望目标出价：¥" +
      ui.money(bid) +
      "（" +
      zheText +
      "，省¥" +
      ui.money(saved) +
      "）" +
      (extraNote ? "；" + extraNote : "");
    const quantity = this.data.isTakeAll
      ? 1
      : Math.max(1, Number(this.data.qty) || 1);

    this.setData({ busy: true, sheetError: "" });
    try {
      const ok = await this.precheckAvailability();
      if (!ok) {
        this.setData({ clearanceSheetOpen: false });
        return;
      }
      const res = await ui.api.command("quotation.request", {
        lotId: this.data.id,
        quantity,
        message,
      });
      this.setData({
        bidResult: {
          id: (res && res.id) || "",
          shortId: ui.shortId(res && res.id),
          targetText: ui.money(bid),
          zheText,
        },
      });
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "议价单已提交", icon: "success" });
      }
    } catch (e) {
      this.setData({
        sheetError: (e && (e.message || e.errMsg)) || "议价提交失败，请重试",
      });
    } finally {
      this.setData({ busy: false });
    }
  },

  onVisitDateChange(e) {
    this.setData({ visitDate: (e && e.detail && e.detail.value) || "" });
  },

  onVisitTimeChange(e) {
    this.setData({ visitTime: (e && e.detail && e.detail.value) || "10:00" });
  },

  onVisitPhoneInput(e) {
    this.setData({
      visitPhone: String((e && e.detail && e.detail.value) || "").replace(/[^\d]/g, "").slice(0, 11),
      sheetError: "",
    });
  },

  onVisitNoteInput(e) {
    this.setData({ visitNote: (e && e.detail && e.detail.value) || "" });
  },

  pickVisitPill(e) {
    const text = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "";
    if (!text) return;
    this.setData({ visitNote: text });
  },

  async submitVisit() {
    if (!this.data.item || this.data.busy) return;
    const blocked = detailModel.clearanceUnavailableToast(this.data.item);
    if (blocked) {
      this.setData({ sheetError: blocked });
      return;
    }
    const phone = String(this.data.visitPhone || "").trim();
    if (!detailModel.isValidMobilePhone(phone)) {
      this.setData({ sheetError: "请填写有效的 11 位联系人手机号" });
      return;
    }
    const iso = detailModel.resolveAppointmentIso(
      "",
      this.data.visitDate,
      this.data.visitTime,
    );
    if (!iso) {
      this.setData({ sheetError: "请选择有效的到仓预约时间" });
      return;
    }
    if (!ui.api.requireLogin()) return;
    subscribeNotify.requestSubscribeFromTap(this, ui.api, ["APPOINTMENT_REPLIED"]);

    this.setData({ busy: true, sheetError: "" });
    try {
      const ok = await this.precheckAvailability();
      if (!ok) {
        this.setData({ clearanceSheetOpen: false });
        return;
      }
      const res = await ui.api.command("appointment.request", {
        lotId: this.data.id,
        requestedAt: iso,
        message: String(this.data.visitNote || "").trim() || "预约到仓当面验货",
        contactPhone: phone,
      });
      this.setData({
        visitResult: {
          id: (res && res.id) || "",
          shortId: ui.shortId(res && res.id),
          requestedText: this.data.visitDate + " " + this.data.visitTime,
          phone,
        },
      });
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "看货预约已提交", icon: "success" });
      }
    } catch (e) {
      this.setData({
        sheetError: (e && (e.message || e.errMsg)) || "预约提交失败，请重试",
      });
    } finally {
      this.setData({ busy: false });
    }
  },
});
