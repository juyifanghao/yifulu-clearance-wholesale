const ui = require("../../utils/ui");
const { api, run } = ui;
const { receiptQuantities } = require("../../utils/receipt");
const {
  emptyInvoiceForm,
  supportsOnlineInvoicing,
  summarizeTaxPolicy,
} = require("../../utils/invoice");
const {
  attachShipmentLineItems,
  decoratePayment,
  buildSnapshotView,
  isOrderPaymentExpired,
  isPickupShipmentExpired,
} = require("../../utils/orderView");
const { nextExpiryDelayMs } = require("../../utils/clearanceValidity");
const orderModel = require("../../utils/orderDetailModel");
const {
  normalizeOrderDocument,
  buildOrderDocumentCopyText,
} = require("../../utils/orderDocument");

function settleCall(fn) {
  return Promise.allSettled([Promise.resolve().then(fn)]).then((list) => list[0]);
}

function resolveSupportedInvoiceTypes(order, shopTaxPolicy, sellerType) {
  const policy = (order && order.taxPolicySnapshot) || shopTaxPolicy || null;
  if (policy && Array.isArray(policy.supportedInvoiceTypes)) {
    return policy.supportedInvoiceTypes.filter(
      (t) => t === "NORMAL" || t === "SPECIAL",
    );
  }
  return sellerType === "SELF_OPERATED" ? ["NORMAL", "SPECIAL"] : [];
}

function buildSupportedInvoiceTypesHint(types) {
  if (!Array.isArray(types) || !types.length) return "";
  const hasNormal = types.includes("NORMAL");
  const hasSpecial = types.includes("SPECIAL");
  if (hasNormal && hasSpecial) return "当前卖家支持增值税普通发票与专用发票";
  if (hasNormal) return "当前卖家仅支持开具增值税普通发票";
  if (hasSpecial) return "当前卖家仅支持开具增值税专用发票";
  return "";
}

Page({
  _thumbSeq: 0,
  _docSeq: 0,
  /** @type {number | null} */
  _expiryTimer: null,
  _hidden: false,
  _unloaded: false,
  data: {
    id: "",
    order: null,
    payment: null,
    latestVoucher: null,
    bankPayee: null,
    shipments: [],
    refunds: [],
    invoice: null,
    invoiceProfiles: [],
    invoiceLoadError: "",
    merchantSellerType: "",
    shopServicePhone: "",
    shopTaxPolicy: null,
    canRequestOnlineInvoice: false,
    canRequestInvoice: false,
    canApplyAfterSales: false,
    supportedInvoiceTypes: ["NORMAL", "SPECIAL"],
    supportsNormalInvoice: true,
    supportsSpecialInvoice: true,
    supportedInvoiceTypesHint: "",
    taxPolicySummary: "",
    invoiceFormOpen: false,
    canChooseInvoiceTitle: typeof wx.chooseInvoiceTitle === "function",
    selectedProfileId: "__INLINE__",
    invoiceForm: emptyInvoiceForm(),
    trackingByShipment: {},
    logisticsTrackingConfigured: false,
    liveMode: false,
    historyView: null,
    orderDocOpen: false,
    orderDocLoading: false,
    orderDocError: "",
    orderDoc: null,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
    bank: false,
    wechat: false,
    simulator: false,
    pickup: "",
    pickupParcel: "",
    payerNote: "",
  },
  onLoad(o) {
    this.setData({
      id: (o && o.id) || "",
      canChooseInvoiceTitle: typeof wx.chooseInvoiceTitle === "function",
    });
  },
  onShow() {
    this._hidden = false;
    this._unloaded = false;
    if (api.requireLogin()) {
      this.load();
    } else {
      this.clearExpiryTimer();
    }
  },
  onHide() {
    this._hidden = true;
    this.clearExpiryTimer();
  },
  onUnload() {
    this._unloaded = true;
    this._hidden = true;
    this._docSeq = (this._docSeq || 0) + 1;
    this.clearExpiryTimer();
  },
  clearExpiryTimer() {
    if (this._expiryTimer !== null) {
      clearTimeout(this._expiryTimer);
      this._expiryTimer = null;
    }
  },
  collectExpiryTimestamps() {
    /** @type {Array<string | null | undefined>} */
    const list = [];
    const order = this.data.order;
    if (order && order.state === "PENDING_PAYMENT") {
      list.push(order.payDeadline || order.expiresAt);
    }
    for (const s of this.data.shipments || []) {
      if (s && s.method === "PICKUP" && s.state === "READY" && s.pickupExpiresAt) {
        list.push(s.pickupExpiresAt);
      }
    }
    return list;
  },
  scheduleExpiryRefresh(nowMs) {
    this.clearExpiryTimer();
    if (this._hidden || this._unloaded) return;
    const delay = nextExpiryDelayMs(this.collectExpiryTimestamps(), nowMs);
    if (delay === null) return;
    this._expiryTimer = setTimeout(() => {
      this._expiryTimer = null;
      if (this._hidden || this._unloaded) return;
      this.refreshExpiryView(Date.now());
    }, delay);
  },
  refreshExpiryView(nowMs) {
    const currentMs = typeof nowMs === "number" ? nowMs : Date.now();
    /** @type {Record<string, any>} */
    const patch = {};
    let changed = false;
    const order = this.data.order;
    if (order && order.state === "PENDING_PAYMENT") {
      const nextPayExpired = isOrderPaymentExpired(order, currentMs);
      if (Boolean(order.payExpired) !== nextPayExpired) {
        patch.order = Object.assign({}, order, { payExpired: nextPayExpired });
        changed = true;
      }
    }
    const shipments = this.data.shipments || [];
    let shipmentsChanged = false;
    let activePickupExpired = false;
    const nextShipments = shipments.map((s) => {
      if (!s || s.method !== "PICKUP" || s.state !== "READY") return s;
      const nextPickupExpired = isPickupShipmentExpired(s, currentMs);
      if (Boolean(s.pickupExpired) === nextPickupExpired) return s;
      shipmentsChanged = true;
      if (
        nextPickupExpired &&
        this.data.pickup &&
        (!this.data.pickupParcel || this.data.pickupParcel === s.shortNo)
      ) {
        activePickupExpired = true;
      }
      return Object.assign({}, s, {
        pickupExpired: nextPickupExpired,
        stateText: nextPickupExpired ? "自提已过期" : "已备妥待自提",
      });
    });
    if (shipmentsChanged) {
      patch.shipments = nextShipments;
      changed = true;
    }
    if (activePickupExpired) {
      patch.pickup = "";
    }
    if (changed) {
      this.setData(patch);
    }
    this.scheduleExpiryRefresh(currentMs);
  },
  onPullDownRefresh() {
    if (!api.session || !api.session()) {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
      return;
    }
    this.load().then(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },
  noop() {},
  load() {
    this.setData({ pickup: "" });
    return run(this, async () => {
      const orderFilter = { orderId: this.data.id };
      const [o, h, sh, pa, af, invEntry, profEntry] = await Promise.all([
        api.request("/api/resources/orders/" + this.data.id),
        api.request("/api/health").catch(() => ({})),
        api.all("shipments", orderFilter),
        api.all("payments", orderFilter),
        api.all("aftersales", orderFilter),
        settleCall(() => api.all("invoices", orderFilter)),
        settleCall(() => api.all("invoiceProfiles")),
      ]);
      const { invoices, invoiceProfiles, invoiceLoadError } =
        orderModel.unpackSettledInvoiceData(invEntry, profEntry);
      let shop = null;
      if (o && o.merchantId) {
        try {
          shop = await api.request("/api/shops/" + encodeURIComponent(o.merchantId));
        } catch (ignored) {
          // keep snapshotted o.sellerType when storefront lookup is unavailable
        }
      }
      const {
        merchantSellerType,
        shopServicePhone,
        shopTaxPolicy,
        canRequestOnlineInvoice,
        taxPolicySummary,
      } = orderModel.resolveShopMeta(o, shop);
      const rawPayment = (pa || []).find((x) => x.orderId === o.id) || null;
      let vouchers = [];
      if (rawPayment && rawPayment.channel === "BANK") {
        const vocEntry = await settleCall(() => api.all("vouchers"));
        if (vocEntry.status === "fulfilled" && Array.isArray(vocEntry.value)) {
          vouchers = vocEntry.value;
        }
      }
      const detailState = orderModel.buildOrderDetailState({
        order: o, health: h, shipments: sh, payments: pa, aftersales: af,
        invoices, invoiceProfiles, invoiceLoadError, vouchers,
        merchantSellerType, shopServicePhone, shopTaxPolicy,
        canRequestOnlineInvoice, taxPolicySummary,
      });
      if (orderModel.isMobileBankFloorBlocked(detailState.order, detailState.payment)) {
        detailState.bank = false;
        detailState.bankPayee = null;
      }
      detailState.shipments = attachShipmentLineItems(o, detailState.shipments);
      const effectiveTaxPolicy = (o && o.taxPolicySnapshot) || shopTaxPolicy || null;
      const effectiveCanRequestOnlineInvoice = Boolean(
        effectiveTaxPolicy
          ? supportsOnlineInvoicing(effectiveTaxPolicy, merchantSellerType)
          : canRequestOnlineInvoice,
      );
      const effectiveTaxPolicySummary = effectiveTaxPolicy
        ? summarizeTaxPolicy(effectiveTaxPolicy, merchantSellerType)
        : detailState.taxPolicySummary;
      const supportedInvoiceTypes = resolveSupportedInvoiceTypes(
        o,
        shopTaxPolicy,
        merchantSellerType,
      );
      const freightInvoicable = !(
        effectiveTaxPolicy && effectiveTaxPolicy.freightInvoicable === false
      );
      const freightCents = Math.max(0, Number((o && o.freightCents) || 0));
      const freightPaid = Math.max(
        0,
        Number((o && o.refundBudget && o.refundBudget.freightPaid) || 0),
      );
      const unrefundedFreightCents = Math.max(0, freightCents - freightPaid);
      const refundedCents = Math.max(
        0,
        Number((detailState.order && detailState.order.refundedCents) || 0),
      );
      const totalCents = Math.max(0, Number((o && o.totalCents) || 0));
      const remainingRefundableCents = Math.max(0, totalCents - refundedCents);
      const netInvoiceableCents = freightInvoicable
        ? remainingRefundableCents
        : Math.max(0, remainingRefundableCents - unrefundedFreightCents);
      const excludedFreightCents = freightInvoicable ? 0 : unrefundedFreightCents;
      const isMixedFreightCollect = Boolean(
        detailState.order && detailState.order.isFreightCollect && freightCents > 0,
      );
      detailState.order = Object.assign({}, detailState.order, {
        netInvoiceableCents,
        netInvoiceableText: ui.money(netInvoiceableCents),
        freightInvoicable,
        excludedFreightCents,
        excludedFreightText:
          excludedFreightCents > 0 ? ui.money(excludedFreightCents) : "",
        isMixedFreightCollect,
      });
      if (detailState.invoice) {
        const heldRefundCents = Math.max(
          0,
          Number((detailState.order && detailState.order.heldRefundCents) || 0),
        );
        const canResubmitRedFlushed =
          detailState.invoice.state === "RED_FLUSHED" &&
          !detailState.invoice.redAmountVerificationRequired &&
          netInvoiceableCents > 0 &&
          heldRefundCents === 0;
        detailState.invoice = Object.assign({}, detailState.invoice, {
          netPaidText: ui.money(netInvoiceableCents),
          isRedFlushedResubmit: canResubmitRedFlushed,
          canResubmit:
            netInvoiceableCents > 0 &&
            (detailState.invoice.state === "REJECTED" || canResubmitRedFlushed),
        });
      }
      const canRequestInvoice =
        effectiveCanRequestOnlineInvoice &&
        netInvoiceableCents > 0 &&
        o.state !== "CANCELLED" &&
        o.state !== "PAYMENT_EXCEPTION";
      const canApplyAfterSales =
        o.paymentState === "PAID" &&
        !(o.state === "CLOSED" && remainingRefundableCents <= 0);
      detailState.invoiceProfiles = (detailState.invoiceProfiles || []).map((p) =>
        Object.assign({}, p, {
          supported:
            !supportedInvoiceTypes.length ||
            supportedInvoiceTypes.includes(p.invoiceType),
        }),
      );
      Object.assign(detailState, {
        canRequestOnlineInvoice: effectiveCanRequestOnlineInvoice,
        taxPolicySummary: effectiveTaxPolicySummary,
        canRequestInvoice,
        canApplyAfterSales,
        supportedInvoiceTypes,
        supportsNormalInvoice: supportedInvoiceTypes.includes("NORMAL"),
        supportsSpecialInvoice: supportedInvoiceTypes.includes("SPECIAL"),
        supportedInvoiceTypesHint: buildSupportedInvoiceTypesHint(supportedInvoiceTypes),
      });
      this.setData(detailState);
      this.prefetchOrderThumbs(detailState.order);
      this.scheduleExpiryRefresh();
    });
  },
  setTracking(shipmentId, entry) {
    this.setData({
      trackingByShipment: orderModel.withTrackingEntry(
        this.data.trackingByShipment,
        shipmentId,
        entry,
      ),
    });
  },
  loadTracking(e) {
    const shipmentId = e.currentTarget.dataset.id;
    if (!shipmentId) return Promise.resolve();
    this.setTracking(shipmentId, { loading: true, events: [], error: "" });
    const fetcher =
      typeof api.shipmentTracking === "function"
        ? () => api.shipmentTracking(shipmentId)
        : () => api.request("/api/shipments/" + encodeURIComponent(shipmentId) + "/tracking");
    return Promise.resolve()
      .then(fetcher)
      .then((res) => this.setTracking(shipmentId, orderModel.buildTrackingSuccess(res)))
      .catch((err) => this.setTracking(shipmentId, orderModel.buildTrackingError(err)));
  },
  openInvoiceForm() {
    if (
      !this.data.canRequestInvoice &&
      !(this.data.invoice && this.data.invoice.canResubmit)
    ) {
      return;
    }
    const supportedTypes =
      Array.isArray(this.data.supportedInvoiceTypes) &&
      this.data.supportedInvoiceTypes.length
        ? this.data.supportedInvoiceTypes
        : ["NORMAL", "SPECIAL"];
    const profiles = (this.data.invoiceProfiles || []).filter(
      (p) => p && supportedTypes.includes(p.invoiceType),
    );
    const defaultType = supportedTypes[0] || "NORMAL";
    this.setData({
      invoiceFormOpen: true,
      canChooseInvoiceTitle: typeof wx.chooseInvoiceTitle === "function",
      selectedProfileId: profiles.length ? profiles[0].id : "__INLINE__",
      invoiceForm: Object.assign(emptyInvoiceForm(), {
        invoiceType: defaultType,
        buyerKind: "ENTERPRISE",
      }),
      error: "",
      errorRef: "",
    });
  },
  closeInvoiceForm() {
    this.setData({ invoiceFormOpen: false, error: "", errorRef: "" });
  },
  importWechatInvoice() {
    if (typeof wx.chooseInvoiceTitle !== "function") return;
    wx.chooseInvoiceTitle({
      success: (res) => {
        const supportedTypes =
          Array.isArray(this.data.supportedInvoiceTypes) &&
          this.data.supportedInvoiceTypes.length
            ? this.data.supportedInvoiceTypes
            : ["NORMAL", "SPECIAL"];
        let merged = orderModel.mergeWechatInvoiceTitle(this.data.invoiceForm, res);
        if (!supportedTypes.includes(merged.invoiceType)) {
          const fallbackType = supportedTypes[0] || "NORMAL";
          merged = Object.assign({}, merged, {
            invoiceType: fallbackType,
            buyerKind:
              fallbackType === "SPECIAL" ? "ENTERPRISE" : merged.buyerKind,
          });
        }
        this.setData({
          selectedProfileId: "__INLINE__",
          invoiceForm: merged,
          error: "",
          errorRef: "",
        });
      },
    });
  },
  pickInvoiceProfile(e) {
    const id = e.currentTarget.dataset.id || "__INLINE__";
    if (id !== "__INLINE__") {
      const target = (this.data.invoiceProfiles || []).find(
        (p) => p && p.id === id,
      );
      const supportedTypes = Array.isArray(this.data.supportedInvoiceTypes)
        ? this.data.supportedInvoiceTypes
        : [];
      if (
        target &&
        (target.supported === false ||
          (supportedTypes.length &&
            !supportedTypes.includes(target.invoiceType)))
      ) {
        this.toastNone("当前卖家不支持该抬头的发票类型");
        return;
      }
    }
    this.setData({ selectedProfileId: id, error: "", errorRef: "" });
  },
  pickInvoiceType(e) {
    const nextType = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.value) || "NORMAL";
    const supportedTypes = Array.isArray(this.data.supportedInvoiceTypes)
      ? this.data.supportedInvoiceTypes
      : [];
    if (supportedTypes.length && !supportedTypes.includes(nextType)) {
      return;
    }
    this.setData({
      invoiceForm: orderModel.applyInvoiceType(this.data.invoiceForm, nextType),
      error: "",
      errorRef: "",
    });
  },
  pickBuyerKind(e) {
    const next = orderModel.applyBuyerKind(
      this.data.invoiceForm,
      e.currentTarget.dataset.value,
    );
    if (next) this.setData({ invoiceForm: next });
  },
  onInvoiceField(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({
      invoiceForm: Object.assign({}, this.data.invoiceForm, {
        [field]: e.detail.value,
      }),
    });
  },
  onPayerNote(e) {
    this.setData({ payerNote: (e && e.detail && e.detail.value) || "" });
  },
  blockIfOrderExpired() {
    if (!isOrderPaymentExpired(this.data.order)) return false;
    this.setData({
      order: Object.assign({}, this.data.order, { payExpired: true }),
      error: "订单支付时效已截止，请重新下单",
      errorRef: "",
    });
    return true;
  },
  toastNone(title) {
    if (typeof wx.showToast === "function") wx.showToast({ title, icon: "none" });
  },
  runAndReload(work) {
    return run(this, work).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  async ensurePaymentChannel(channel, mismatchMessage) {
    const p =
      this.data.payment ||
      (await api.command("payment.create", {
        orderId: this.data.id,
        channel,
      }));
    this.setData({ payment: decoratePayment(p) });
    if (p.channel !== channel) throw new Error(mismatchMessage);
    return p;
  },
  confirmModal(title, content) {
    return new Promise((resolve) =>
      wx.showModal({ title, content, success: resolve }),
    );
  },
  submitInvoiceRequest() {
    const supportedTypes = Array.isArray(this.data.supportedInvoiceTypes)
      ? this.data.supportedInvoiceTypes
      : [];
    const selectedId = this.data.selectedProfileId || "__INLINE__";
    if (supportedTypes.length) {
      if (selectedId !== "__INLINE__") {
        const picked = (this.data.invoiceProfiles || []).find(
          (p) => p && p.id === selectedId,
        );
        if (picked && !supportedTypes.includes(picked.invoiceType)) {
          this.setData({
            error: "当前卖家不支持所选抬头的发票类型",
            errorRef: "",
          });
          return Promise.resolve();
        }
      } else if (
        this.data.invoiceForm &&
        !supportedTypes.includes(this.data.invoiceForm.invoiceType)
      ) {
        this.setData({
          error: "当前卖家不支持所选发票类型",
          errorRef: "",
        });
        return Promise.resolve();
      }
    }
    const built = orderModel.buildInvoiceRequestPayload(
      this.data.id,
      selectedId,
      this.data.invoiceForm,
    );
    if (!built.ok) {
      this.setData({ error: built.error, errorRef: "" });
      return Promise.resolve();
    }
    return this.runAndReload(async () => {
      await api.command("invoice.request", built.payload, "inv.req." + this.data.id);
      this.setData({ invoiceFormOpen: false });
      this.toastNone(
        this.data.merchantSellerType === "SELF_OPERATED"
          ? "开票申请已提交，待财务开具"
          : "开票申请已提交，待商家开具",
      );
    });
  },
  openEvidence(evidenceId) {
    if (!evidenceId) return Promise.resolve();
    return run(this, async () => {
      await api.openEvidencePdf(evidenceId);
    });
  },
  openInvoicePdf() {
    return this.openEvidence(this.data.invoice && this.data.invoice.evidenceId);
  },
  openRedFlushPdf() {
    return this.openEvidence(
      this.data.invoice && this.data.invoice.redFlushEvidenceId,
    );
  },
  manageInvoiceProfiles() { ui.go("/pages/invoices/index?tab=profiles"); },
  copyOrderNo() {
    if (this.data.order && this.data.order.id) ui.copyText(this.data.order.id, "订单号已复制");
  },
  copyTrackingNo(e) {
    if (e.currentTarget.dataset.no) ui.copyText(e.currentTarget.dataset.no, "快递单号已复制");
  },
  copyPickupCode() {
    if (this.data.pickup) ui.copyText(this.data.pickup, "提货核销码已复制");
  },
  copyText(e) {
    const { text, label } = e.currentTarget.dataset;
    if (text) ui.copyText(text, label || "内容已复制");
  },
  callPhone(e) {
    const phone = e.currentTarget.dataset.phone;
    if (phone && typeof wx.makePhoneCall === "function") wx.makePhoneCall({ phoneNumber: phone });
  },
  simulatePay() {
    if (this.blockIfOrderExpired()) return Promise.resolve();
    return this.runAndReload(async () => {
      if (!this.data.simulator) throw new Error("模拟微信支付未启用");
      const p = await this.ensurePaymentChannel(
        "WECHAT",
        "当前订单已使用其他付款方式，无法切换",
      );
      if (p.state !== "SUCCEEDED") {
        await api.request("/api/wechat/prepay", "POST", { paymentId: p.id });
      }
      await api.request("/api/wechat/simulator/pay", "POST", {
        paymentId: p.id,
        outcome: "SUCCESS",
      });
    });
  },
  pay() {
    if (this.blockIfOrderExpired()) return Promise.resolve();
    return this.runAndReload(async () => {
      const p = await this.ensurePaymentChannel("WECHAT", "当前订单已使用其他付款方式，无法切换");
      if (p.state === "SUCCEEDED") return;
      const clientOutcome = { cancelled: false, error: null };
      const pre = await api.request("/api/wechat/prepay", "POST", { paymentId: p.id });
      try {
        await new Promise((resolve, reject) =>
          wx.requestPayment(Object.assign(orderModel.buildWechatPayParams(pre), { success: resolve, fail: reject })),
        );
      } catch (err) {
        if (orderModel.isWechatPayCancelError(err)) clientOutcome.cancelled = true;
        else clientOutcome.error = err;
      }
      let queried = null;
      let queryError = null;
      try {
        queried = await api.request("/api/wechat/query", "POST", { paymentId: p.id });
      } catch (err) {
        queryError = err;
      }
      if (queried && queried.id) this.setData({ payment: decoratePayment(queried) });
      const outcome = orderModel.resolveWechatPayOutcome(clientOutcome, queried, queryError);
      if (outcome.action === "ERROR") throw outcome.error;
      if (outcome.action === "CANCELLED") this.toastNone("已取消支付");
    });
  },
  queryPay() {
    return this.runAndReload(async () => {
      if (this.data.payment && this.data.payment.channel === "WECHAT")
        await api.request("/api/wechat/query", "POST", {
          paymentId: this.data.payment.id,
        });
    });
  },
  voucher() {
    if (this.blockIfOrderExpired()) return Promise.resolve();
    if (orderModel.isMobileBankFloorBlocked(this.data.order, this.data.payment)) {
      this.setData({
        error: "¥2,000 以下订单请使用微信支付，暂不支持对公转账",
        errorRef: "",
      });
      return Promise.resolve();
    }
    if (!this.data.bank) {
      this.setData({
        error: "当前订单暂不支持对公转账，请使用其他方式付款",
        errorRef: "",
      });
      return Promise.resolve();
    }
    const check = orderModel.validateBankVoucherSubmission(
      this.data.payerNote,
      this.data.payment,
    );
    if (!check.ok) {
      this.setData({ error: check.error, errorRef: "" });
      return Promise.resolve();
    }
    let cancelled = false;
    return run(this, async () => {
      let prepared = null;
      if (typeof api.pickImage === "function") {
        try {
          prepared = await api.pickImage();
        } catch (err) {
          if (orderModel.isWechatPayCancelError(err)) {
            cancelled = true;
            return;
          }
          throw err;
        }
      }
      const p = await this.ensurePaymentChannel(
        "BANK",
        "当前订单已使用其他付款方式，无法上传转账凭证",
      );
      let e;
      try {
        e = prepared
          ? await api.upload("PAYMENT", prepared)
          : await api.upload("PAYMENT");
      } catch (err) {
        if (orderModel.isWechatPayCancelError(err)) {
          cancelled = true;
          return;
        }
        throw err;
      }
      await api.command("payment.voucher", {
        paymentId: p.id,
        evidenceIds: [e.id],
        payerNote: check.note || "买家上传银行转账回单",
      });
      this.setData({ payerNote: "" });
      this.toastNone("凭证已提交，待审核");
    }).then(() => {
      if (!cancelled && !this.data.error) return this.load();
    });
  },
  cancel() {
    return this.runAndReload(async () => {
      if (typeof wx.showModal === "function") {
        const confirm = await this.confirmModal(
          "确认取消订单？",
          "取消后库存将释放，无法恢复。",
        );
        if (!confirm.confirm) return;
      }
      await api.command("order.cancel", { orderId: this.data.id });
    });
  },
  confirmFreight() {
    const order = this.data.order;
    if (!order || order.state !== "AWAITING_FREIGHT_CONFIRM") {
      return Promise.resolve();
    }
    return this.runAndReload(async () => {
      if (typeof wx.showModal === "function") {
        const confirm = await this.confirmModal(
          "确认核定运费并解锁支付？",
          "核定运费 ¥" +
            order.freightText +
            "，订单最终应付总额 ¥" +
            order.totalText +
            "。确认后将开放支付通道。",
        );
        if (!confirm.confirm) return;
      }
      await api.command("order.confirmFreight", {
        orderId: this.data.id,
        accept: true,
        expectedTotalCents: Number(order.totalCents),
      });
      this.toastNone("已确认核定运费，请完成支付");
    });
  },
  rejectFreight() {
    const order = this.data.order;
    if (!order || order.state !== "AWAITING_FREIGHT_CONFIRM") {
      return Promise.resolve();
    }
    return this.runAndReload(async () => {
      if (typeof wx.showModal === "function") {
        const confirm = await this.confirmModal(
          "拒绝核定运费并取消订单？",
          "拒绝后将直接取消订单并立即释放预占库存，无法恢复。",
        );
        if (!confirm.confirm) return;
      }
      await api.command("order.confirmFreight", {
        orderId: this.data.id,
        accept: false,
        expectedTotalCents: null,
      });
      this.toastNone("已拒绝运费并取消订单");
    });
  },
  receive(e) {
    const shipment = orderModel.findOrderShipment(
      this.data.shipments,
      e.currentTarget.dataset.id,
    );
    if (!shipment) return Promise.resolve();
    return this.runAndReload(async () => {
      const confirm = await this.confirmModal(
        "确认已收到本批货物？",
        shipment.awaitingRefundReview
          ? "仅确认无争议商品已验收？"
          : "请清点数量与外观无误后再确认收货。",
      );
      if (!confirm.confirm) return;
      await api.command("shipment.receive", {
        shipmentId: shipment.id,
        cumulative: receiptQuantities(
          this.data.order ?? {},
          this.data.shipments,
          shipment,
        ).cumulative,
      });
    });
  },
  code(e) {
    return run(this, async () => {
      const id = e.currentTarget.dataset.id;
      const parcel = orderModel.findOrderShipment(this.data.shipments, id);
      if (
        !parcel ||
        !parcel.pickupQty ||
        parcel.pickupExpired ||
        Boolean(this.data.order && this.data.order.hasAfterSalesHold)
      ) {
        return;
      }
      this.setData({ pickup: "" });
      const value = await api.request("/api/pickup-code/" + id);
      this.setData({ pickup: value.code, pickupParcel: parcel.shortNo });
    });
  },
  history(e) {
    const line = orderModel.findOrderLine(this.data.order, e.currentTarget.dataset.id);
    if (!line || !line.disclosureSnapshot) return;
    try {
      this.setData({ historyView: buildSnapshotView(line) });
    } catch (error) {
      this.setData({ error: "商品快照暂时无法展开，请稍后重试" });
    }
  },
  closeHistory() { this.setData({ historyView: null }); },
  historyImage(e) {
    return run(this, async () => {
      const imageId = e.currentTarget.dataset.id;
      const result = await api.downloadAuthenticatedFile(
        "/api/order-media/" +
          encodeURIComponent(this.data.id) +
          "/" +
          encodeURIComponent(imageId),
        { failureMessage: "图片加载失败，请重试" },
      );
      if (typeof wx.previewImage === "function") {
        wx.previewImage({ urls: [result.tempFilePath], current: result.tempFilePath });
      }
    });
  },
  aftersales() {
    ui.go("/pages/aftersales/index?orderId=" + encodeURIComponent(this.data.id));
  },
  openOrderDocument() {
    if (!this.data.id) return Promise.resolve(null);
    const seq = (this._docSeq || 0) + 1;
    this._docSeq = seq;
    this.setData({
      orderDocOpen: true,
      orderDocLoading: true,
      orderDocError: "",
      orderDoc: null,
    });
    const fetcher =
      typeof api.orderDocument === "function"
        ? () => api.orderDocument(this.data.id)
        : () =>
            api.request(
              "/api/orders/" + encodeURIComponent(this.data.id) + "/document",
              "GET",
            );
    return Promise.resolve()
      .then(fetcher)
      .then((res) => {
        if (this._unloaded || this._docSeq !== seq) return null;
        const normalized = normalizeOrderDocument(res, this.data.order);
        if (!normalized) {
          this.setData({
            orderDocLoading: false,
            orderDocError: "采购订单确认单加载失败，请稍后重试",
            orderDoc: null,
          });
          return null;
        }
        this.setData({
          orderDocLoading: false,
          orderDocError: "",
          orderDoc: normalized,
        });
        return normalized;
      })
      .catch((err) => {
        if (this._unloaded || this._docSeq !== seq) return null;
        /** @type {Record<string, any>} */
        const patch = {
          orderDocLoading: false,
          orderDoc: null,
          orderDocError:
            (err && err.message) || "采购订单确认单加载失败，请稍后重试",
        };
        if (
          err &&
          (err.loginRequired ||
            err.status === 401 ||
            err.code === "LOGIN_REQUIRED" ||
            err.code === "UNAUTHORIZED")
        ) {
          patch.authState = "LOGIN_REQUIRED";
          patch.orderDocOpen = false;
        } else if (err && err.forbidden) {
          patch.authState = "FORBIDDEN";
        }
        this.setData(patch);
        return null;
      });
  },
  closeOrderDocument() {
    this._docSeq = (this._docSeq || 0) + 1;
    this.setData({
      orderDocOpen: false,
      orderDocLoading: false,
      orderDocError: "",
    });
  },
  copyOrderDocumentSummary() {
    const summary = buildOrderDocumentCopyText(this.data.orderDoc, this.data.order);
    if (!summary) return;
    if (typeof ui.copyText === "function") {
      ui.copyText(summary, "采购确认单摘要已复制");
      return;
    }
    if (typeof wx !== "undefined" && typeof wx.setClipboardData === "function") {
      wx.setClipboardData({
        data: summary,
        success: () => this.toastNone("采购确认单摘要已复制"),
      });
    }
  },
  prefetchOrderThumbs(order) {
    if (!order || !order.id || !Array.isArray(order.lines) || !order.lines.length) {
      return Promise.resolve();
    }
    const entries = order.lines
      .filter((ln) => ln && ln.evidenceId && !ln.thumb)
      .map((ln) => ({ orderId: order.id, evidenceId: ln.evidenceId }));
    if (!entries.length) return Promise.resolve();
    const seq = (this._thumbSeq || 0) + 1;
    this._thumbSeq = seq;
    return ui.prefetchOrderMedia(entries).then((resolved) => {
      if (
        this._thumbSeq !== seq ||
        !resolved ||
        !Object.keys(resolved).length ||
        !this.data.order ||
        this.data.order.id !== order.id
      ) {
        return;
      }
      let changed = false;
      const nextLines = (this.data.order.lines || []).map((ln) => {
        if (!ln || ln.thumb || !ln.evidenceId) return ln;
        const hit = resolved[order.id + ":" + ln.evidenceId];
        if (!hit) return ln;
        changed = true;
        return Object.assign({}, ln, { thumb: hit });
      });
      if (changed) {
        this.setData({
          order: Object.assign({}, this.data.order, { lines: nextLines }),
        });
      }
    });
  },
  onThumbError(e) {
    return ui.fallbackOrderThumb(e, (_orderId, _evId, tempPath, lineId) => {
      const nextOrder = orderModel.patchOrderLineThumb(this.data.order, lineId, tempPath);
      if (nextOrder) this.setData({ order: nextOrder });
    });
  },
  openAf(e) {
    ui.go("/pages/aftersales/index?id=" + encodeURIComponent(e.currentTarget.dataset.id));
  },
});
