const ui = require("../../utils/ui");
const { api, run, state } = ui;
const { receiptQuantities } = require("../../utils/receipt");
const { emptyInvoiceForm, validateInvoiceHeader, decorateProfile, decorateOrderInvoice } = require("../../utils/invoice");
const {
  calcOrderHeldRefundCents, decoratePayment, decorateShipment, decorateOrderDetail,
  calcAfterSalesAmountText, buildSnapshotView,
} = require("../../utils/orderView");

Page({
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
    invoiceFormOpen: false,
    canChooseInvoiceTitle: typeof wx.chooseInvoiceTitle === "function",
    selectedProfileId: "__INLINE__",
    invoiceForm: emptyInvoiceForm(),
    trackingByShipment: {},
    logisticsTrackingConfigured: false,
    liveMode: false,
    historyView: null,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
    bank: false,
    wechat: false,
    simulator: false,
    pickup: "",
  },
  onLoad(o) {
    this.setData({
      id: (o && o.id) || "",
      canChooseInvoiceTitle: typeof wx.chooseInvoiceTitle === "function",
    });
  },
  onShow() {
    if (api.requireLogin()) this.load();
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
      const [o, h, sh, pa, af, invSettled, profSettled] = await Promise.all([
        api.request("/api/resources/orders/" + this.data.id),
        api.request("/api/health").catch(() => ({})),
        api.all("shipments", orderFilter),
        api.all("payments", orderFilter),
        api.all("aftersales", orderFilter),
        Promise.allSettled([
          Promise.resolve().then(() => api.all("invoices", orderFilter)),
        ]),
        Promise.allSettled([
          Promise.resolve().then(() => api.all("invoiceProfiles")),
        ]),
      ]);
      const invEntry = invSettled[0];
      const profEntry = profSettled[0];
      const invs =
        invEntry.status === "fulfilled" && Array.isArray(invEntry.value)
          ? invEntry.value
          : [];
      const profs =
        profEntry.status === "fulfilled" && Array.isArray(profEntry.value)
          ? profEntry.value
          : [];
      const invoiceLoadError =
        invEntry.status === "rejected"
          ? (invEntry.reason && invEntry.reason.message) ||
            "电子发票状态加载失败，请点击重试"
          : "";
      let merchantSellerType = (o && o.sellerType) || "";
      let shopServicePhone = "";
      if (o && o.merchantId) {
        try {
          const shop = await api.request(
            "/api/shops/" + encodeURIComponent(o.merchantId),
          );
          if (shop) {
            if (!merchantSellerType) {
              merchantSellerType = shop.sellerType || "";
            }
            shopServicePhone = shop.servicePhone || "";
          }
        } catch (ignored) {
          // keep snapshotted o.sellerType when storefront lookup is unavailable
        }
      }
      const simulator = Boolean(
        h.wechatPaySimulator || h.wechatPayMode === "SIMULATOR",
      );
      const orderShipments = (sh || [])
        .filter((x) => x.orderId === o.id)
        .map(decorateShipment);
      for (const parcel of orderShipments) {
        const receipt = receiptQuantities(o, orderShipments, parcel);
        parcel.receiptCumulative = receipt.cumulative;
        parcel.canReceive = parcel.method === "SHIP" && Object.keys(receipt.cumulative).length > 0;
        parcel.pickupQty = calcOrderHeldRefundCents(o) > 0 ? 0 : Object.entries(receipt.cumulative).reduce(
          (sum, [line, qty]) => sum + qty - (parcel.received?.[line] ?? 0), 0);
        parcel.awaitingRefundReview = receipt.blocked.length > 0;
      }
      const rawPayment = (pa || []).find((x) => x.orderId === o.id) || null;
      let latestVoucher = null;
      if (rawPayment && rawPayment.channel === "BANK") {
        const vocSettled = await Promise.allSettled([
          Promise.resolve().then(() => api.all("vouchers")),
        ]);
        const vocEntry = vocSettled[0];
        const allVouchers =
          vocEntry.status === "fulfilled" && Array.isArray(vocEntry.value)
            ? vocEntry.value
            : [];
        const matchedVouchers = allVouchers.filter(
          (v) => v && v.paymentId === rawPayment.id,
        );
        let picked = null;
        for (const v of matchedVouchers) {
          if (
            !picked ||
            (v.state === "SUBMITTED" && picked.state !== "SUBMITTED") ||
            (picked.state !== "SUBMITTED" &&
              (String(v.submittedAt || "") > String(picked.submittedAt || "") ||
                Number(v.version || 0) >= Number(picked.version || 0)))
          ) {
            picked = v;
          }
        }
        if (picked) {
          const cleanReason =
            String(picked.bankReference || "")
              .replace(/^REJECT:\s*/i, "")
              .trim() || "请核实转账流水后重新上传清晰回单";
          latestVoucher = Object.assign({}, picked, {
            rejectReason: cleanReason,
            submittedText: ui.timeText(picked.submittedAt),
          });
        }
      }
      const isBankEligible =
        Boolean(rawPayment && rawPayment.channel === "BANK") ||
        merchantSellerType === "SELF_OPERATED";
      const bankEnabled = Boolean(h.bankTransfer) && isBankEligible;
      const isLiveMode = Boolean(h.liveMode);
      const bankPayee = bankEnabled
        ? h.bankPayee && h.bankPayee.accountName
          ? h.bankPayee
          : !isLiveMode
            ? {
                accountName: "浙江易富路自营供应链有限公司（演示沙箱户）",
                bankBranch: "招商银行杭州萧山支行（模拟）",
                accountNo: "5719 0000 8888 0001",
                simulated: true,
              }
            : null
        : null;
      const rawInvoice = (invs || []).find((x) => x.orderId === o.id) || null;
      const activeProfiles = (profs || [])
        .filter((x) => x.state === "ACTIVE")
        .map(decorateProfile);
      this.setData({
        order: decorateOrderDetail(o, orderShipments),
        shipments: orderShipments,
        payment: decoratePayment(rawPayment),
        latestVoucher,
        bankPayee,
        refunds: (af || [])
          .filter((x) => x.orderId === o.id)
          .map((x) =>
            Object.assign({}, x, {
              shortNo: "#" + ui.shortId(x.id),
              stateText: state(x.state),
              typeText: x.type ? ui.label("aftersalesType", x.type) : "",
              amountText: calcAfterSalesAmountText(x),
            }),
          ),
        invoice: decorateOrderInvoice(rawInvoice, o),
        invoiceProfiles: activeProfiles,
        invoiceLoadError,
        merchantSellerType,
        shopServicePhone,
        logisticsTrackingConfigured: Boolean(h.logisticsTrackingConfigured),
        liveMode: Boolean(h.liveMode),
        bank: bankEnabled,
        // 演示模拟通道独立展示，绝不触发 wx.requestPayment，也不冒充真实微信收银台。
        simulator,
        wechat: Boolean(h.wechatPayments) && !simulator,
      });
    });
  },
  loadTracking(e) {
    const shipmentId = e.currentTarget.dataset.id;
    if (!shipmentId) return Promise.resolve();
    const map = Object.assign({}, this.data.trackingByShipment);
    map[shipmentId] = { loading: true, events: [], error: "" };
    this.setData({ trackingByShipment: map });
    const fetcher =
      typeof api.shipmentTracking === "function"
        ? () => api.shipmentTracking(shipmentId)
        : () =>
            api.request(
              "/api/shipments/" + encodeURIComponent(shipmentId) + "/tracking",
            );
    return Promise.resolve()
      .then(fetcher)
      .then((res) => {
        const next = Object.assign({}, this.data.trackingByShipment);
        const provider = (res && res.provider) || "";
        next[shipmentId] = {
          loading: false,
          provider,
          isSimulator: provider === "SIMULATOR",
          stateText: ui.label("trackingState", (res && res.state) || "UNKNOWN"),
          fetchedText: ui.timeText(res && res.fetchedAt),
          events: ((res && res.events) || []).map((ev) => ({
            timeText: ui.timeText(ev.time),
            status: ev.status || "",
            description: ev.description || "",
            location: ev.location || "",
          })),
          error: "",
        };
        this.setData({ trackingByShipment: next });
      })
      .catch((err) => {
        const next = Object.assign({}, this.data.trackingByShipment);
        next[shipmentId] = {
          loading: false,
          provider: "",
          stateText: "",
          fetchedText: "",
          events: [],
          error:
            err && err.code === "LOGISTICS_TRACKING_NOT_CONFIGURED"
              ? "当前环境暂未开通实时物流轨迹查询，请复制运单号前往快递官网查询"
              : (err && err.message) || "暂无法获取物流轨迹，请稍后重试",
        };
        this.setData({ trackingByShipment: next });
      });
  },
  openInvoiceForm() {
    const profiles = this.data.invoiceProfiles || [];
    this.setData({
      invoiceFormOpen: true,
      canChooseInvoiceTitle: typeof wx.chooseInvoiceTitle === "function",
      selectedProfileId: profiles.length ? profiles[0].id : "__INLINE__",
      invoiceForm: emptyInvoiceForm(),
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
        const isEnterprise =
          String(res.type) === "0" || Boolean(res.taxNumber);
        const curType = this.data.invoiceForm.invoiceType || "NORMAL";
        const invoiceType =
          curType === "SPECIAL" && isEnterprise ? "SPECIAL" : "NORMAL";
        this.setData({
          selectedProfileId: "__INLINE__",
          invoiceForm: Object.assign({}, this.data.invoiceForm, {
            invoiceType,
            buyerKind: isEnterprise ? "ENTERPRISE" : "PERSONAL",
            title: res.title || "",
            taxId: res.taxNumber || "",
            bankName: res.bankName || "",
            bankAccount: res.bankAccount || "",
            registerAddress: res.companyAddress || "",
            registerPhone: res.telephone || "",
          }),
          error: "",
          errorRef: "",
        });
      },
    });
  },
  pickInvoiceProfile(e) {
    const id = e.currentTarget.dataset.id || "__INLINE__";
    this.setData({ selectedProfileId: id, error: "", errorRef: "" });
  },
  pickInvoiceType(e) {
    const invoiceType = e.currentTarget.dataset.value || "NORMAL";
    const invoiceForm = Object.assign({}, this.data.invoiceForm, {
      invoiceType,
      buyerKind:
        invoiceType === "SPECIAL" ? "ENTERPRISE" : this.data.invoiceForm.buyerKind,
    });
    this.setData({ invoiceForm });
  },
  pickBuyerKind(e) {
    const buyerKind = e.currentTarget.dataset.value || "ENTERPRISE";
    if (
      this.data.invoiceForm.invoiceType === "SPECIAL" &&
      buyerKind !== "ENTERPRISE"
    ) {
      return;
    }
    const invoiceForm = Object.assign({}, this.data.invoiceForm, { buyerKind });
    this.setData({ invoiceForm });
  },
  onInvoiceField(e) {
    const field = e.currentTarget.dataset.field;
    const invoiceForm = Object.assign({}, this.data.invoiceForm, {
      [field]: e.detail.value,
    });
    this.setData({ invoiceForm });
  },
  submitInvoiceRequest() {
    const selected = this.data.selectedProfileId || "__INLINE__";
    let payload;
    if (selected !== "__INLINE__") {
      payload = {
        orderId: this.data.id,
        profileId: selected,
      };
    } else {
      const f = this.data.invoiceForm;
      const hint = validateInvoiceHeader(f);
      if (hint) {
        this.setData({ error: hint, errorRef: "" });
        return Promise.resolve();
      }
      payload = {
        orderId: this.data.id,
        profileId: "",
        invoiceType: f.invoiceType,
        buyerKind: f.buyerKind,
        title: String(f.title || "").trim(),
        taxId: String(f.taxId || "").trim(),
        email: String(f.email || "").trim(),
        bankName: String(f.bankName || "").trim(),
        bankAccount: String(f.bankAccount || "").trim(),
        registerAddress: String(f.registerAddress || "").trim(),
        registerPhone: String(f.registerPhone || "").trim(),
      };
    }
    return run(this, async () => {
      await api.command("invoice.request", payload, "inv.req." + this.data.id);
      this.setData({ invoiceFormOpen: false });
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "开票申请已提交，待财务开具", icon: "none" });
      }
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  openInvoicePdf() {
    const inv = this.data.invoice;
    if (!inv || !inv.evidenceId) return Promise.resolve();
    return run(this, async () => {
      await api.openEvidencePdf(inv.evidenceId);
    });
  },
  openRedFlushPdf() {
    const inv = this.data.invoice;
    if (!inv || !inv.redFlushEvidenceId) return Promise.resolve();
    return run(this, async () => {
      await api.openEvidencePdf(inv.redFlushEvidenceId);
    });
  },
  manageInvoiceProfiles() {
    ui.go("/pages/invoices/index?tab=profiles");
  },
  copyOrderNo() {
    if (this.data.order && this.data.order.id) {
      ui.copyText(this.data.order.id, "订单号已复制");
    }
  },
  copyTrackingNo(e) {
    const no = e.currentTarget.dataset.no;
    if (no) ui.copyText(no, "快递单号已复制");
  },
  copyPickupCode() {
    if (this.data.pickup) {
      ui.copyText(this.data.pickup, "提货核销码已复制");
    }
  },
  copyText(e) {
    const text = e.currentTarget.dataset.text;
    const label = e.currentTarget.dataset.label || "内容已复制";
    if (text) ui.copyText(text, label);
  },
  callPhone(e) {
    const phone = e.currentTarget.dataset.phone;
    if (phone && typeof wx.makePhoneCall === "function") {
      wx.makePhoneCall({ phoneNumber: phone });
    }
  },
  simulatePay() {
    return run(this, async () => {
      if (!this.data.simulator) throw new Error("模拟微信支付未启用");
      const p =
        this.data.payment ||
        (await api.command("payment.create", {
          orderId: this.data.id,
          channel: "WECHAT",
        }));
      this.setData({ payment: decoratePayment(p) });
      if (p.channel !== "WECHAT")
        throw new Error("当前订单已使用其他付款方式，无法切换");
      if (p.state !== "SUCCEEDED") {
        await api.request("/api/wechat/prepay", "POST", { paymentId: p.id });
      }
      await api.request("/api/wechat/simulator/pay", "POST", {
        paymentId: p.id,
        outcome: "SUCCESS",
      });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  pay() {
    return run(this, async () => {
      const p =
        this.data.payment ||
        (await api.command("payment.create", {
          orderId: this.data.id,
          channel: "WECHAT",
        }));
      this.setData({ payment: decoratePayment(p) });
      if (p.channel !== "WECHAT")
        throw new Error("当前订单已使用其他付款方式，无法切换");
      const pre = await api.request("/api/wechat/prepay", "POST", {
        paymentId: p.id,
      });
      let cancelled = false;
      try {
        await new Promise((resolve, reject) =>
          wx.requestPayment({
            timeStamp: pre.timeStamp,
            nonceStr: pre.nonceStr,
            package: pre.packageValue,
            signType: pre.signType,
            paySign: pre.paySign,
            success: resolve,
            fail: reject,
          }),
        );
      } catch (err) {
        const msg = String((err && err.errMsg) || "").toLowerCase();
        if (msg.includes("cancel")) {
          cancelled = true;
        } else {
          throw err;
        }
      } finally {
        await api.request("/api/wechat/query", "POST", { paymentId: p.id });
      }
      if (cancelled && typeof wx.showToast === "function") {
        wx.showToast({ title: "已取消支付", icon: "none" });
      }
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  queryPay() {
    return run(this, async () => {
      if (this.data.payment && this.data.payment.channel === "WECHAT")
        await api.request("/api/wechat/query", "POST", {
          paymentId: this.data.payment.id,
        });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  voucher() {
    return run(this, async () => {
      const p =
        this.data.payment ||
        (await api.command("payment.create", {
          orderId: this.data.id,
          channel: "BANK",
        }));
      this.setData({ payment: decoratePayment(p) });
      if (p.channel !== "BANK")
        throw new Error("当前订单已使用其他付款方式，无法上传转账凭证");
      const e = await api.upload("PAYMENT");
      await api.command("payment.voucher", {
        paymentId: p.id,
        evidenceIds: [e.id],
        payerNote: "买家上传银行转账回单",
      });
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "凭证已提交，待审核", icon: "none" });
      }
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  cancel() {
    return run(this, async () => {
      if (typeof wx.showModal === "function") {
        const confirm = await new Promise((resolve) =>
          wx.showModal({
            title: "确认取消订单？",
            content: "取消后库存将释放，无法恢复。",
            success: resolve,
          }),
        );
        if (!confirm.confirm) return;
      }
      await api.command("order.cancel", { orderId: this.data.id });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  receive(e) {
    const shipments = Array.isArray(this.data.shipments) ? this.data.shipments : [];
    const shipment = shipments.find(
      (x) => x && x.id === e.currentTarget.dataset.id,
    );
    if (!shipment) return Promise.resolve();
    return run(this, async () => {
      const confirm = await new Promise((resolve) =>
        wx.showModal({
          title: "确认已收到本批货物？",
          content: shipment.awaitingRefundReview ? "仅确认无争议商品已验收？" : "请清点数量与外观无误后再确认收货。",
          success: resolve,
        }),
      );
      if (!confirm.confirm) return;
      await api.command("shipment.receive", {
        shipmentId: shipment.id,
        cumulative: receiptQuantities(this.data.order ?? {}, this.data.shipments, shipment).cumulative,
      });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  code(e) {
    this.setData({ pickup: "" });
    return run(this, async () => {
      const id = e.currentTarget.dataset.id;
      const shipments = Array.isArray(this.data.shipments) ? this.data.shipments : [];
      const parcel = shipments.find((shipment) => shipment && shipment.id === id);
      if (!parcel || !parcel.pickupQty || parcel.pickupExpired) return;
      const value = await api.request("/api/pickup-code/" + id);
      this.setData({ pickup: value.code, pickupParcel: parcel.shortNo });
    });
  },
  history(e) {
    const lines =
      this.data.order && Array.isArray(this.data.order.lines)
        ? this.data.order.lines
        : [];
    const line = lines.find(
      (x) => x && x.lineId === e.currentTarget.dataset.id,
    );
    if (!line || !line.disclosureSnapshot) return;
    try {
      this.setData({ historyView: buildSnapshotView(line) });
    } catch (error) {
      this.setData({ error: "商品快照暂时无法展开，请稍后重试" });
    }
  },
  closeHistory() {
    this.setData({ historyView: null });
  },
  historyImage(e) {
    return run(this, async () => {
      const imageId = e.currentTarget.dataset.id;
      const session = api.session();
      if (!session || !session.token) throw api.loginRequired();
      const result = await new Promise((resolve, reject) =>
        wx.downloadFile({
          url: api.url("/api/order-media/" + this.data.id + "/" + imageId),
          header: { Authorization: "Bearer " + session.token },
          success: resolve,
          fail: reject,
        }),
      );
      if (result.statusCode !== 200)
        throw new Error("图片加载失败，请重试");
      if (typeof wx.previewImage === "function") {
        wx.previewImage({
          urls: [result.tempFilePath],
          current: result.tempFilePath,
        });
      }
    });
  },
  aftersales() {
    ui.go("/pages/aftersales/index?orderId=" + encodeURIComponent(this.data.id));
  },
  onThumbError(e) {
    return ui.fallbackOrderThumb(e, (_orderId, _evId, tempPath, lineId) => {
      if (!this.data.order || !Array.isArray(this.data.order.lines)) return;
      const nextLines = this.data.order.lines.map((ln) =>
        ln.lineId === lineId && !ln._thumbRetried
          ? Object.assign({}, ln, { thumb: tempPath, _thumbRetried: true })
          : ln,
      );
      this.setData({
        order: Object.assign({}, this.data.order, { lines: nextLines }),
      });
    });
  },
  openAf(e) {
    ui.go(
      "/pages/aftersales/index?id=" +
        encodeURIComponent(e.currentTarget.dataset.id),
    );
  },
});
