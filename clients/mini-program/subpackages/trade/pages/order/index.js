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
  _timer: null,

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
    primaryPickupCode: "",
    primaryPickupCodeDisplay: "",
    trackingMap: {},
    bankNote: "",
    showBankPanel: false,
    docVisible: false,
    docLoading: false,
    docData: null,
    docCopyText: "",
  },

  onLoad(options) {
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
    this.clearCountdownTimer();
  },

  onUnload() {
    this._unloaded = true;
    this.clearCountdownTimer();
  },

  onPullDownRefresh() {
    this.loadOrder().finally(() => {
      if (typeof wx.stopPullDownRefresh === "function") {
        wx.stopPullDownRefresh();
      }
    });
  },

  clearCountdownTimer() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
  },

  startCountdownTimer() {
    this.clearCountdownTimer();
    const o = this.data.order;
    if (!o || o.state !== "PENDING_PAYMENT") {
      this.setData({ countdownText: "" });
      return;
    }
    const deadline = o.payDeadline || o.expiresAt || "";
    if (!deadline) return;
    const tick = () => {
      if (this._unloaded) return;
      const text = formatCountdown(deadline);
      this.setData({ countdownText: text });
      if (text === "已超过支付时限") {
        this.clearCountdownTimer();
        return;
      }
      this._timer = setTimeout(tick, 1000);
    };
    tick();
  },

  async loadOrder() {
    const id = this.data.orderId;
    if (!id) return;
    this.setData({ loading: !this.data.order, error: "", authState: "" });
    try {
      const order = await api.request("/api/resources/orders/" + encodeURIComponent(id));
      if (this._unloaded) return;
      const [
        healthRes,
        shipRes,
        payRes,
        asRes,
        invRes,
        profRes,
        vouchRes,
        shopRes,
      ] = await Promise.allSettled([
        api.request("/api/health"),
        api.all("shipments", { orderId: id }),
        api.all("payments", { orderId: id }),
        api.all("aftersales", { orderId: id }),
        api.all("invoices", { orderId: id }),
        api.all("invoiceProfiles"),
        api.all("vouchers"),
        order && order.merchantId
          ? api.request("/api/shops/" + encodeURIComponent(order.merchantId))
          : Promise.resolve(null),
      ]);
      if (this._unloaded) return;

      const health = healthRes.status === "fulfilled" ? healthRes.value : {};
      const shipments = shipRes.status === "fulfilled" ? shipRes.value : [];
      const payments = payRes.status === "fulfilled" ? payRes.value : [];
      const aftersales = asRes.status === "fulfilled" ? asRes.value : [];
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

      // 填充兜底商品缩略图
      if (statePatch.order && Array.isArray(statePatch.order.lines)) {
        statePatch.order.lines = statePatch.order.lines.map((ln) =>
          Object.assign({}, ln, {
            thumb:
              ln.thumb ||
              routes.resolveFallbackProductImage(
                { title: ln.title, scene: statePatch.order.scene },
                statePatch.order.scene,
              ),
          }),
        );
      }

      this.setData(
        Object.assign({ loading: false, bankFloorBlocked }, statePatch),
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
    let changed = false;
    const nextLines = (this.data.order.lines || []).map((ln) => {
      const key = order.id + ":" + ln.evidenceId;
      if (resolved[key] && resolved[key] !== ln.thumb) {
        changed = true;
        return Object.assign({}, ln, { thumb: resolved[key] });
      }
      return ln;
    });
    if (changed) {
      this.setData({
        order: Object.assign({}, this.data.order, { lines: nextLines }),
      });
    }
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

  uploadBankVoucher() {
    const o = this.data.order;
    if (!o) return;
    const check = validateBankVoucherSubmission(this.data.bankNote, this.data.payment);
    if (!check.ok) {
      wx.showToast({ title: check.error || "请检查水单备注", icon: "none" });
      return;
    }
    return ui.run(this, async () => {
      const uploaded = await api.upload("PAYMENT_VOUCHER");
      let payment = this.data.payment;
      if (!payment) {
        payment = await api.command("payment.create", {
          orderId: o.id,
          channel: "BANK",
        });
      }
      await api.command("payment.voucher", {
        paymentId: payment.id,
        evidenceIds: [uploaded.id],
        payerNote: check.note || "",
      });
      wx.showToast({ title: "回单已提交待审核", icon: "success" });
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

  async openDocumentDrawer() {
    if (!this.data.orderId) return;
    this.setData({ docVisible: true, docLoading: true, docData: null });
    try {
      const rawDoc = await api.orderDocument(this.data.orderId);
      const doc = normalizeOrderDocument(rawDoc, this.data.order);
      const copyText = buildOrderDocumentCopyText(doc, this.data.order);
      this.setData({
        docLoading: false,
        docData: doc,
        docCopyText: copyText,
      });
    } catch (e) {
      this.setData({ docLoading: false });
      wx.showToast({ title: (e && e.message) || "采购单据加载失败", icon: "none" });
    }
  },

  closeDocumentDrawer() {
    this.setData({ docVisible: false });
  },

  copyDocumentText() {
    if (!this.data.docCopyText) return;
    ui.copyText(this.data.docCopyText, "已复制采购订单确认单");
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
