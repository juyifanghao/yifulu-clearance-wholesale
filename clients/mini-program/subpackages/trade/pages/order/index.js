const api = require("../../../../utils/api");
const ui = require("../../../../utils/ui");
const routes = require("../../../../utils/routes");
const {
  buildOrderDetailState,
  isMobileBankFloorBlocked,
  withTrackingEntry,
  buildTrackingSuccess,
  buildTrackingError,
  buildWechatPayParams,
  findOrderShipment,
  resolveWechatPayOutcome,
  isWechatPayCancelError,
  validateBankVoucherSubmission,
  resolveShopMeta,
  unpackSettledInvoiceData,
} = require("../../../../utils/orderDetailModel");
const {
  normalizeOrderDocument,
  buildOrderDocumentCopyText,
} = require("../../../../utils/orderDocument");
const { nextExpiryDelayMs } = require("../../../../utils/clearanceValidity");

function formatPickupCodeDisplay(raw) {
  const code = String(raw || "").trim();
  if (/^\d{8}$/.test(code)) {
    return code.slice(0, 4) + "-" + code.slice(4);
  }
  return code;
}

function formatCountdown(deadlineIso) {
  if (!deadlineIso) return "";
  const ms = Date.parse(String(deadlineIso).trim());
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.floor((ms - Date.now()) / 1000);
  if (diffSec <= 0) return "已超过支付时限";
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const pad = (n) => (n < 10 ? "0" + n : String(n));
  return hours + ":" + pad(mins) + ":" + pad(secs);
}

Page({
  _unloaded: false,
  _hidden: false,
  _timer: null,
  _expiryTimer: null,

  data: {
    loggedIn: false,
    loading: true,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
    orderId: "",
    order: null,
    shipments: [],
    payment: null,
    latestVoucher: null,
    bankPayee: null,
    bankFloorBlocked: false,
    refunds: [],
    invoice: null,
    invoiceProfiles: [],
    invoiceLoadError: "",
    merchantSellerType: "",
    shopServicePhone: "",
    taxPolicySummary: "",
    canRequestOnlineInvoice: false,
    logisticsTrackingConfigured: false,
    liveMode: false,
    bank: false,
    simulator: false,
    wechat: false,
    countdownText: "",
    pickupCodes: {},
    pickup: "",
    pickupParcel: "",
    primaryPickupCode: "",
    primaryPickupCodeDisplay: "",
    trackingMap: {},
    bankNote: "",
    payerNote: "",
    showBankPanel: false,
    invoiceFormOpen: false,
    invoiceForm: { invoiceType: "NORMAL" },
    supportsNormalInvoice: true,
    supportsSpecialInvoice: false,
    supportedInvoiceTypesHint: "",
    canRequestInvoice: false,
    canApplyAfterSales: false,
    docVisible: false,
    docOpen: false,
    orderDocOpen: false,
    orderDocLoading: false,
    orderDocError: "",
    orderDoc: null,
    orderDocCopyText: "",
    docLoading: false,
    docData: null,
    docCopyText: "",
  },

  onLoad(options) {
    this._hidden = false;
    this._unloaded = false;
    this._timer = null;
    const id = (options && options.id) || "";
    this.setData({ orderId: id });
    if (!api.session()) {
      this.setData({ loggedIn: false, loading: false });
      return;
    }
    this.setData({ loggedIn: true });
    if (!id) {
      this.setData({ loading: false, error: "缺少订单编号" });
      return;
    }
    this.loadOrder();
  },

  onShow() {
    this._hidden = false;
    if (this._unloaded) return;
    if (!api.session()) {
      this.setData({ loggedIn: false, loading: false });
      return;
    }
    if (!this.data.loggedIn) {
      this.setData({ loggedIn: true });
    }
    if (this.data.orderId && !this.data.loading && this.data.order) {
      this.startCountdownTimer();
    }
  },

  onHide() {
    this._hidden = true;
    this.clearCountdownTimer();
  },

  onUnload() {
    this._unloaded = true;
    this.clearCountdownTimer();
  },

  onPullDownRefresh() {
    this.loadOrder({ forceRefresh: true }).finally(() => {
      if (typeof wx.stopPullDownRefresh === "function") {
        wx.stopPullDownRefresh();
      }
    });
  },

  clearExpiryTimer() {
    this.clearCountdownTimer();
  },

  clearCountdownTimer() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    if (this._expiryTimer) {
      clearTimeout(this._expiryTimer);
      this._expiryTimer = null;
    }
  },

  scheduleExpiryRefresh(nowMs) {
    this.clearCountdownTimer();
    const o = this.data.order;
    if (!o) return;
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    const deadlines = [];
    const payDeadline = o.payDeadline || o.paymentExpiresAt || o.expiresAt || "";
    if (payDeadline && o.state === "PENDING_PAYMENT") deadlines.push(payDeadline);
    for (const sh of this.data.shipments || []) {
      if (sh && sh.method === "PICKUP" && sh.pickupExpiresAt) {
        deadlines.push(sh.pickupExpiresAt);
      }
    }
    const delay = nextExpiryDelayMs(deadlines, now);
    if (delay !== null && delay > 0) {
      this._expiryTimer = setTimeout(() => {
        this._expiryTimer = null;
        this.refreshExpiryView(Date.now());
      }, delay);
      this._timer = this._expiryTimer;
    }
  },

  refreshExpiryView(nowMs) {
    const o = this.data.order;
    if (!o) return;
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    const deadline = o.payDeadline || o.paymentExpiresAt || o.expiresAt || "";
    const ms = deadline ? Date.parse(String(deadline).trim()) : NaN;
    const payExpired = Number.isFinite(ms) && ms <= now;
    let nextOrder = o;
    if (payExpired && o.state === "PENDING_PAYMENT") {
      nextOrder = Object.assign({}, o, { payExpired: true });
    }
    let anyPickupExpired = false;
    const nextShipments = (this.data.shipments || []).map((sh) => {
      if (!sh || sh.method !== "PICKUP" || !sh.pickupExpiresAt) return sh;
      const pMs = Date.parse(String(sh.pickupExpiresAt).trim());
      if (Number.isFinite(pMs) && pMs <= now) {
        anyPickupExpired = true;
        return Object.assign({}, sh, {
          pickupExpired: true,
          stateText: "自提已过期",
        });
      }
      return sh;
    });
    const patch = {
      order: nextOrder,
      shipments: nextShipments,
    };
    if (payExpired) {
      patch.countdownText = "已超过支付时限";
      patch.payExpired = true;
    }
    if (anyPickupExpired) {
      patch.pickup = "";
      patch.primaryPickupCode = "";
      patch.primaryPickupCodeDisplay = "";
    }
    this.setData(patch);
    if (payExpired && !this.data.shipments.length) {
      this.clearCountdownTimer();
    }
  },

  startCountdownTimer() {
    if (this._unloaded || this._hidden) return;
    this.scheduleExpiryRefresh(Date.now());
    const o = this.data.order;
    if (!o || o.state !== "PENDING_PAYMENT") {
      this.setData({ countdownText: "" });
      return;
    }
    const deadline = o.payDeadline || o.paymentExpiresAt || o.expiresAt || "";
    if (!deadline) return;
    const text = formatCountdown(deadline);
    this.setData({ countdownText: text });
    if (!this._expiryTimer && text !== "已超过支付时限") {
      this._timer = setTimeout(() => {
        if (!this._unloaded && !this._hidden) this.startCountdownTimer();
      }, 1000);
      this._expiryTimer = this._timer;
    }
  },

  load() {
    return this.loadOrder();
  },

  /**
   * @param {{forceRefresh?: boolean}} [options]
   */
  async loadOrder(options) {
    const apiRef = ui.api;
    const id = this.data.orderId;
    if (!id) return;
    const reqOpts =
      options && options.forceRefresh ? { forceRefresh: true } : undefined;
    this.setData({ loading: !this.data.order, error: "", authState: "" });
    try {
      const [
        orderRes,
        healthRes,
        shipRes,
        payRes,
        asRes,
        invRes,
        profRes,
      ] = await Promise.allSettled([
        apiRef.request("/api/resources/orders/" + encodeURIComponent(id)),
        apiRef.request("/api/health", "GET", undefined, {}, reqOpts),
        apiRef.all("shipments", { orderId: id }),
        apiRef.all("payments", { orderId: id }),
        apiRef.all("aftersales", { orderId: id }),
        apiRef.all("invoices", { orderId: id }),
        apiRef.all("invoiceProfiles"),
      ]);
      if (this._unloaded) return;
      if (orderRes.status === "rejected") {
        throw orderRes.reason;
      }
      const order = orderRes.value;
      const health = healthRes.status === "fulfilled" ? healthRes.value : {};
      const shipments = shipRes.status === "fulfilled" ? shipRes.value : [];
      const payments = payRes.status === "fulfilled" ? payRes.value : [];
      const aftersales = asRes.status === "fulfilled" ? asRes.value : [];
      const hasBankPayment = Array.isArray(payments)
        ? payments.some((p) => p && p.channel === "BANK")
        : false;
      const [vouchRes, shopRes] = await Promise.allSettled([
        hasBankPayment ? apiRef.all("vouchers") : Promise.resolve([]),
        order && order.merchantId
          ? apiRef.request("/api/shops/" + encodeURIComponent(order.merchantId))
          : Promise.resolve(null),
      ]);
      if (this._unloaded) return;
      const vouchers = vouchRes.status === "fulfilled" ? vouchRes.value : [];
      const shop = shopRes.status === "fulfilled" ? shopRes.value : null;
      const invData = unpackSettledInvoiceData(invRes, profRes);
      const shopMeta = resolveShopMeta(order, shop);

      const statePatch = buildOrderDetailState({
        order,
        health,
        shipments,
        payments,
        aftersales,
        invoices: invData.invoices,
        invoiceProfiles: invData.invoiceProfiles,
        invoiceLoadError: invData.invoiceLoadError,
        vouchers,
        merchantSellerType: shopMeta.merchantSellerType,
        shopServicePhone: shopMeta.shopServicePhone,
        shopTaxPolicy: shopMeta.shopTaxPolicy,
        canRequestOnlineInvoice: shopMeta.canRequestOnlineInvoice,
        taxPolicySummary: shopMeta.taxPolicySummary,
      });

      const rawPayment = (payments || []).find((x) => x && x.orderId === order.id) || null;
      const bankFloorBlocked = isMobileBankFloorBlocked(order, rawPayment);
      // #668/#674/#649: exclude unrefunded freight when freightInvoicable=false & annotate supported invoice types
      const snap = (order && order.taxPolicySnapshot) || (shop && shop.taxPolicy) || null;
      const supportedTypes = snap && Array.isArray(snap.supportedInvoiceTypes)
        ? snap.supportedInvoiceTypes
        : order && order.sellerType === "SELF_OPERATED"
          ? ["NORMAL", "SPECIAL"]
          : ["NORMAL"];
      const supportsNormalInvoice = supportedTypes.includes("NORMAL");
      const supportsSpecialInvoice = supportedTypes.includes("SPECIAL");
      const supportedInvoiceTypesHint =
        supportsNormalInvoice && supportsSpecialInvoice
          ? "支持开具增值税普通发票 / 专用发票"
          : supportsNormalInvoice
            ? "仅支持开具增值税普通发票"
            : supportsSpecialInvoice
              ? "仅支持开具增值税专用发票"
              : "暂不支持线上电子开票";
      if (statePatch.order) {
        const isMixedFreightCollect = Boolean(
          order && order.freightMode === "FREIGHT_COLLECT" && Number(order.freightCents || 0) > 0,
        );
        const orderPatch = { isMixedFreightCollect };
        if (snap && snap.freightInvoicable === false) {
          const total = Math.max(0, Number(order.totalCents || 0));
          const rb = (order && order.refundBudget) || {};
          const refundedTotal = Math.max(0, Number(rb.refunded || 0));
          const freightCents = Math.max(0, Number(order.freightCents || 0));
          const freightRefunded = Math.max(0, Number(rb.freightPaid || 0));
          const unrefundedFreight = Math.max(0, freightCents - freightRefunded);
          const adjustedNet = Math.max(0, total - refundedTotal - unrefundedFreight);
          orderPatch.netInvoiceableCents = adjustedNet;
          orderPatch.netInvoiceableText = ui.money(adjustedNet);
          orderPatch.excludedFreightCents = unrefundedFreight;
          orderPatch.excludedFreightText = unrefundedFreight > 0 ? ui.money(unrefundedFreight) : "";
        }
        statePatch.order = Object.assign({}, statePatch.order, orderPatch);
      }
      if (Array.isArray(statePatch.invoiceProfiles)) {
        statePatch.invoiceProfiles = statePatch.invoiceProfiles.map((p) => {
          const supported =
            p && p.invoiceType === "SPECIAL"
              ? supportsSpecialInvoice
              : supportsNormalInvoice;
          return Object.assign({}, p, { supported });
        });
      }
      const netInv = Number(
        (statePatch.order && statePatch.order.netInvoiceableCents) || 0,
      );
      const isClosedZero =
        order && order.state === "CLOSED" && netInv <= 0;
      const canRequestInvoice =
        Boolean(statePatch.canRequestOnlineInvoice) && !isClosedZero && netInv > 0;
      const canApplyAfterSales =
        Boolean(order && order.paymentState === "PAID") && !isClosedZero;

      // 填充兜底商品缩略图（仅保留缓存/直链，未命中时交由 prefetchOrderLineThumbs 拉取认证订单媒体）
      if (statePatch.order && Array.isArray(statePatch.order.lines)) {
        statePatch.order.lines = statePatch.order.lines.map((ln) =>
          Object.assign({}, ln, {
            thumb: ln.thumb || "",
          }),
        );
      }

      this.setData(
        Object.assign(
          {
            loading: false,
            bankFloorBlocked,
            canRequestInvoice,
            canApplyAfterSales,
            supportsNormalInvoice,
            supportsSpecialInvoice,
            supportedInvoiceTypesHint,
          },
          statePatch,
        ),
      );
      this.startCountdownTimer();
      this.prefetchOrderLineThumbs(statePatch.order);
      this.loadPickupCodesForShipments(statePatch.shipments);
    } catch (e) {
      if (this._unloaded) return;
      const loginReq = Boolean(e && e.loginRequired);
      this.setData({
        loading: false,
        loggedIn: !loginReq,
        error: loginReq ? "" : (e && e.message) || "订单详情加载失败，请重试",
        errorRef: (e && e.ref) || "",
        authState: loginReq ? "LOGIN_REQUIRED" : "",
      });
    }
  },

  async prefetchOrderLineThumbs(order) {
    if (!order || !Array.isArray(order.lines)) return;
    const entries = order.lines
      .filter((ln) => ln && ln.evidenceId)
      .map((ln) => ({ orderId: order.id, evidenceId: ln.evidenceId }));
    if (!entries.length) return;
    const resolved = await ui.prefetchOrderMedia(entries);
    if (this._unloaded || !this.data.order) return;
    const lines = this.data.order.lines || [];
    /** @type {Record<string, string>} */
    const patch = {};
    let changed = false;
    for (let i = 0; i < lines.length; i += 1) {
      const ln = lines[i];
      if (!ln) continue;
      const key = order.id + ":" + ln.evidenceId;
      if (resolved[key] && resolved[key] !== ln.thumb) {
        patch["order.lines[" + i + "].thumb"] = resolved[key];
        changed = true;
      }
    }
    if (changed) {
      this.setData(patch);
    }
  },

  onOrderLineImgError(e) {
    const rawIdx = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.index;
    const idx = Number(rawIdx);
    if (!Number.isInteger(idx) || idx < 0) return;
    const order = this.data.order;
    if (!order || !Array.isArray(order.lines) || !order.lines[idx]) return;
    const line = order.lines[idx];
    const fallback = ui.resolveFallbackProductImage(line, order.scene || line.scene);
    if (!fallback || line.thumb === fallback) return;
    this.setData({ ["order.lines[" + idx + "].thumb"]: fallback });
  },

  async code(e) {
    const o = this.data.order;
    if (
      this.data.busy ||
      (o && (o.hasAfterSalesHold || Number(o.heldRefundCents || 0) > 0))
    ) {
      return;
    }
    const shipmentId =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) ||
      "";
    if (shipmentId) {
      try {
        const res = await ui.api.request(
          "/api/pickup-code/" + encodeURIComponent(shipmentId),
        );
        const code = (res && res.code) || "";
        if (code) {
          const nextCodes = Object.assign({}, this.data.pickupCodes, {
            [shipmentId]: code,
          });
          this.setData({
            pickupCodes: nextCodes,
            pickup: code,
            primaryPickupCode: code,
            primaryPickupCodeDisplay: formatPickupCodeDisplay(code),
          });
        }
      } catch (ignored) {}
      return;
    }
    return this.loadPickupCodesForShipments(this.data.shipments || []);
  },

  async loadPickupCodesForShipments(shipments) {
    if (this.data.order && Number(this.data.order.heldRefundCents || 0) > 0) {
      return;
    }
    const readyPickups = (shipments || []).filter(
      (sh) => sh && sh.method === "PICKUP" && sh.state === "READY",
    );
    if (!readyPickups.length) return;
    const settled = await Promise.allSettled(
      readyPickups.map(async (sh) => {
        const res = await api.request("/api/pickup-code/" + encodeURIComponent(sh.id));
        return { shipmentId: sh.id, code: (res && res.code) || "" };
      }),
    );
    if (this._unloaded) return;
    const nextCodes = Object.assign({}, this.data.pickupCodes);
    let primary = "";
    for (const r of settled) {
      if (r.status === "fulfilled" && r.value && r.value.code) {
        nextCodes[r.value.shipmentId] = r.value.code;
        if (!primary) primary = r.value.code;
      }
    }
    if (primary) {
      this.setData({
        pickupCodes: nextCodes,
        primaryPickupCode: primary,
        primaryPickupCodeDisplay: formatPickupCodeDisplay(primary),
      });
    }
  },

  copyPickupCode(e) {
    const code = (e && e.currentTarget && e.currentTarget.dataset.code) || this.data.primaryPickupCode;
    if (!code) return;
    ui.copyText(code, "已复制8位提货核销码");
  },

  copyOrderNo() {
    if (!this.data.orderId) return;
    ui.copyText(this.data.orderId, "已复制订单编号");
  },

  copyBankAccount() {
    const payee = this.data.bankPayee;
    if (!payee || !payee.accountNo) return;
    ui.copyText(
      "户名：" + payee.accountName + "\n开户行：" + payee.bankBranch + "\n账号：" + payee.accountNo,
      "已复制对公收款专户信息",
    );
  },

  payWithWechat() {
    const o = this.data.order;
    if (!o) return;
    if (this.data.simulator) {
      return this.payWithSimulator();
    }
    return ui.run(this, async () => {
      let payment = this.data.payment;
      if (!payment || payment.channel !== "WECHAT") {
        payment = await api.command("payment.create", {
          orderId: o.id,
          channel: "WECHAT",
        });
      }
      const prepay = await api.request("/api/wechat/prepay", "POST", {
        paymentId: payment.id,
      });
      let clientOutcome = { cancelled: false, error: null };
      if (typeof wx.requestPayment === "function") {
        try {
          await new Promise((resolve, reject) => {
            wx.requestPayment(
              Object.assign(buildWechatPayParams(prepay), {
                success: resolve,
                fail: reject,
              }),
            );
          });
        } catch (err) {
          if (isWechatPayCancelError(err)) {
            clientOutcome = { cancelled: true, error: null };
          } else {
            clientOutcome = { cancelled: false, error: err };
          }
        }
      }
      let queriedPayment = null;
      let queryError = null;
      try {
        queriedPayment = await api.request("/api/wechat/query", "POST", {
          paymentId: payment.id,
        });
      } catch (err) {
        queryError = err;
      }
      const outcome = resolveWechatPayOutcome(clientOutcome, queriedPayment, queryError);
      if (outcome.action === "SUCCEEDED") {
        wx.showToast({ title: "支付成功", icon: "success" });
      } else if (outcome.action === "CANCELLED") {
        wx.showToast({ title: "已取消支付", icon: "none" });
      } else if (outcome.action === "ERROR") {
        throw outcome.error || new Error("支付状态核对失败，请下拉刷新");
      }
      await this.loadOrder();
    });
  },

  payWithSimulator() {
    const o = this.data.order;
    if (!o || this.data.liveMode) return;
    return ui.run(this, async () => {
      let payment = this.data.payment;
      if (!payment || payment.channel !== "WECHAT") {
        payment = await api.command("payment.create", {
          orderId: o.id,
          channel: "WECHAT",
        });
      }
      await api.request("/api/wechat/simulate", "POST", {
        paymentId: payment.id,
        outcome: "SUCCESS",
      });
      wx.showToast({ title: "沙箱模拟支付成功", icon: "success" });
      await this.loadOrder();
    });
  },

  toggleBankPanel() {
    if (this.data.bankFloorBlocked) {
      wx.showToast({
        title: "订单不足¥2,000，移动端请使用微信支付",
        icon: "none",
      });
      return;
    }
    this.setData({ showBankPanel: !this.data.showBankPanel });
  },

  onBankNoteInput(e) {
    this.setData({ bankNote: e.detail.value });
  },

  async historyImage(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const orderId = ds.orderId || this.data.orderId;
    const evidenceId = ds.id || ds.evidenceId || "";
    if (!orderId || !evidenceId) return;
    try {
      const tempPath = await ui.api.downloadOrderMedia(orderId, evidenceId);
      if (typeof ui.api.session === "function" && !ui.api.session()) {
        this.setData({
          error: "登录已失效，请重新登录",
          authState: "LOGIN_REQUIRED",
        });
        return;
      }
      if (tempPath && typeof wx !== "undefined" && typeof wx.previewImage === "function") {
        wx.previewImage({ current: tempPath, urls: [tempPath] });
      }
    } catch (err) {
      this.setData({
        error: (err && err.message) || "图片加载失败",
        errorRef: (err && err.ref) || "",
        authState: err && err.loginRequired ? "LOGIN_REQUIRED" : this.data.authState,
      });
    }
  },

  voucher() {
    return this.uploadBankVoucher();
  },

  uploadBankVoucher() {
    const o = this.data.order;
    if (!o) return Promise.resolve();
    if (this.data.bankFloorBlocked) {
      this.setData({ error: "¥2,000 以下订单请使用微信支付，暂不支持对公转账" });
      return Promise.resolve();
    }
    const check = validateBankVoucherSubmission(
      this.data.payerNote !== undefined ? this.data.payerNote : this.data.bankNote,
      this.data.payment,
    );
    if (!check.ok) {
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: check.error || "请检查水单备注", icon: "none" });
      }
      return Promise.resolve();
    }
    return ui.run(this, async () => {
      let picked = null;
      if (typeof ui.api.pickImage === "function") {
        picked = await ui.api.pickImage();
        if (!picked) return;
      }
      const uploaded = await ui.api.upload("PAYMENT_VOUCHER", picked);
      const evidenceId =
        (uploaded && uploaded.id) ||
        (typeof uploaded === "string" ? uploaded : "");
      let payment = this.data.payment;
      if (!payment) {
        payment = await ui.api.command("payment.create", {
          orderId: o.id,
          channel: "BANK",
        });
      }
      await ui.api.command("payment.voucher", {
        paymentId: payment.id,
        evidenceIds: evidenceId ? [evidenceId] : [],
        payerNote: check.note || "",
      });
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "回单已提交待审核", icon: "success" });
      }
      this.setData({ bankNote: "", showBankPanel: false });
      await this.loadOrder();
    });
  },

  queryTracking(e) {
    const shipmentId = e.currentTarget.dataset.id || "";
    if (!shipmentId) return;
    this.setData({
      trackingMap: withTrackingEntry(this.data.trackingMap, shipmentId, {
        loading: true,
        events: [],
        error: "",
      }),
    });
    api
      .shipmentTracking(shipmentId)
      .then((res) => {
        if (this._unloaded) return;
        this.setData({
          trackingMap: withTrackingEntry(
            this.data.trackingMap,
            shipmentId,
            buildTrackingSuccess(res),
          ),
        });
      })
      .catch((err) => {
        if (this._unloaded) return;
        this.setData({
          trackingMap: withTrackingEntry(
            this.data.trackingMap,
            shipmentId,
            buildTrackingError(err),
          ),
        });
      });
  },

  confirmReceive(e) {
    const shipmentId = e.currentTarget.dataset.id || "";
    const parcel = findOrderShipment(this.data.shipments, shipmentId);
    if (!parcel || !parcel.receiptCumulative || !Object.keys(parcel.receiptCumulative).length) {
      wx.showToast({ title: "暂无可签收货品", icon: "none" });
      return;
    }
    wx.showModal({
      title: "确认收货",
      content: "确认已清点并签收本包裹全部商品吗？",
      confirmText: "确认签收",
      confirmColor: "#059669",
      success: (res) => {
        if (!res || !res.confirm) return;
        ui.run(this, async () => {
          await api.command("shipment.receive", {
            shipmentId: parcel.id,
            cumulative: parcel.receiptCumulative,
          });
          wx.showToast({ title: "已确认收货", icon: "success" });
          await this.loadOrder();
        });
      },
    });
  },

  cancelOrder() {
    const o = this.data.order;
    if (!o) return;
    wx.showModal({
      title: "取消订单",
      content: "取消后库存将释放，确定取消该订单吗？",
      confirmText: "确认取消",
      confirmColor: "#E1251B",
      success: (res) => {
        if (!res || !res.confirm) return;
        ui.run(this, async () => {
          await api.command("order.cancel", { orderId: o.id });
          wx.showToast({ title: "订单已取消", icon: "success" });
          await this.loadOrder();
        });
      },
    });
  },

  openInvoiceForm() {
    if (!this.data.canRequestInvoice) return;
    const firstSupported = (this.data.invoiceProfiles || []).find(
      (p) => p && p.supported !== false,
    );
    const defaultType = firstSupported
      ? firstSupported.invoiceType
      : this.data.supportsNormalInvoice
        ? "NORMAL"
        : "SPECIAL";
    this.setData({
      invoiceFormOpen: true,
      selectedProfileId: firstSupported ? firstSupported.id : "__INLINE__",
      invoiceForm: Object.assign({}, this.data.invoiceForm || {}, {
        invoiceType: defaultType,
      }),
    });
  },

  pickInvoiceProfile(e) {
    const id =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) ||
      "__INLINE__";
    if (id !== "__INLINE__") {
      const prof = (this.data.invoiceProfiles || []).find((p) => p && p.id === id);
      if (prof && prof.supported === false) return;
    }
    this.setData({ selectedProfileId: id });
  },

  pickInvoiceType(e) {
    const val =
      (e && e.currentTarget && e.currentTarget.dataset && (e.currentTarget.dataset.value || e.currentTarget.dataset.val)) ||
      "NORMAL";
    if (val === "SPECIAL" && !this.data.supportsSpecialInvoice) return;
    if (val === "NORMAL" && !this.data.supportsNormalInvoice) return;
    this.setData({
      invoiceForm: Object.assign({}, this.data.invoiceForm || {}, {
        invoiceType: val,
      }),
    });
  },

  openOrderDocument() {
    return this.openDocumentDrawer();
  },

  copyOrderDocumentSummary() {
    const text = this.data.orderDocCopyText || this.data.docCopyText || "";
    if (!text) return;
    if (typeof wx !== "undefined" && typeof wx.setClipboardData === "function") {
      wx.setClipboardData({
        data: text,
        success: () => {
          if (typeof wx.showToast === "function") {
            wx.showToast({ title: "采购确认单摘要已复制", icon: "success" });
          }
        },
      });
    } else {
      ui.copyText(text, "采购确认单摘要已复制");
    }
  },

  closeOrderDocument() {
    this.closeDocumentDrawer();
  },

  onOrderDocVisibleChange(e) {
    if (
      (!e || !e.detail || !e.detail.visible) &&
      (this.data.orderDocOpen || this.data.docVisible)
    ) {
      this.closeOrderDocument();
    }
  },

  async openDocumentDrawer() {
    if (!this.data.orderId) return;
    this.setData({
      docVisible: true,
      docOpen: true,
      orderDocOpen: true,
      docLoading: true,
      orderDocLoading: true,
      orderDocError: "",
      docData: null,
      orderDoc: null,
    });
    try {
      const rawDoc = await ui.api.request(
        "/api/orders/" + encodeURIComponent(this.data.orderId) + "/document",
        "GET",
      );
      const doc = normalizeOrderDocument(rawDoc, this.data.order);
      const copyText = buildOrderDocumentCopyText(doc, this.data.order);
      this.setData({
        docLoading: false,
        orderDocLoading: false,
        docData: doc,
        orderDoc: doc,
        docCopyText: copyText,
        orderDocCopyText: copyText,
      });
    } catch (e) {
      const msg = (e && e.message) || "采购单据加载失败";
      const loginReq = Boolean(e && e.loginRequired);
      this.setData({
        docLoading: false,
        orderDocLoading: false,
        orderDocError: msg,
        docVisible: loginReq ? false : this.data.docVisible,
        docOpen: loginReq ? false : this.data.docOpen,
        orderDocOpen: loginReq ? false : this.data.orderDocOpen,
        authState: loginReq ? "LOGIN_REQUIRED" : this.data.authState,
      });
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: msg, icon: "none" });
      }
    }
  },

  closeDocumentDrawer() {
    this.setData({ docVisible: false, docOpen: false, orderDocOpen: false });
  },

  goAfterSales() {
    if (!this.data.orderId) return;
    ui.go(routes.ROUTES.AFTERSALES + "?orderId=" + encodeURIComponent(this.data.orderId));
  },

  goInvoices() {
    if (!this.data.orderId) return;
    ui.go(routes.ROUTES.INVOICES + "?orderId=" + encodeURIComponent(this.data.orderId));
  },

  goLogin() {
    ui.go(
      routes.ROUTES.LOGIN +
        "?redirect=" +
        encodeURIComponent(routes.ROUTES.ORDER + "?id=" + encodeURIComponent(this.data.orderId)),
    );
  },

  noop() {},
});
