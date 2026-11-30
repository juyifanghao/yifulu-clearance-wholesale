const ui = require("../../utils/ui");
const { api, run, money, state } = ui;

function emptyInvoiceForm() {
  return {
    invoiceType: "NORMAL",
    buyerKind: "ENTERPRISE",
    title: "",
    taxId: "",
    email: "",
    bankName: "",
    bankAccount: "",
    registerAddress: "",
    registerPhone: "",
  };
}

function invoiceStateClass(st) {
  if (st === "ISSUED") return "tag-green";
  if (st === "REJECTED" || st === "RED_FLUSH_REQUIRED") return "tag-red";
  if (st === "RED_FLUSHED") return "tag-gray";
  return "tag-orange";
}

function calcOrderRefundedCents(o) {
  const rb = (o && o.refundBudget) || {};
  if (typeof rb.refunded === "number") return rb.refunded;
  const paidMap = rb.paidCents || {};
  const paidLines = Object.keys(paidMap).reduce(
    (sum, k) => sum + Number(paidMap[k] || 0),
    0,
  );
  return paidLines + Number(rb.freightPaid || 0);
}

function calcOrderHeldRefundCents(o) {
  const rb = (o && o.refundBudget) || {};
  if (typeof rb.held === "number") return rb.held;
  const heldMap = rb.heldCents || {};
  const heldLines = Object.keys(heldMap).reduce(
    (sum, k) => sum + Number(heldMap[k] || 0),
    0,
  );
  return heldLines + Number(rb.freightHeld || 0);
}

function decorateInvoice(x, order) {
  if (!x) return null;
  const refundedCents = calcOrderRefundedCents(order);
  const heldRefundCents = calcOrderHeldRefundCents(order);
  const totalCents = Number((order && order.totalCents) || 0);
  const netPaidCents = Math.max(0, totalCents - refundedCents);
  const canResubmitRedFlushed =
    x.state === "RED_FLUSHED" && !x.redAmountVerificationRequired && netPaidCents > 0 && heldRefundCents === 0;
  let stateText = ui.label("invoiceState", x.state);
  let stateClass = invoiceStateClass(x.state);
  if (x.redAmountVerificationRequired) {
    stateText = "红冲金额待核";
  } else if (x.state === "RED_FLUSHED") {
    if (canResubmitRedFlushed) {
      stateText = "已红冲";
      stateClass = "tag-orange";
    } else if (netPaidCents > 0 && heldRefundCents > 0) {
      stateText = "已红冲";
    } else {
      stateText = "已红冲";
    }
  }
  return Object.assign({}, x, {
    amountText: money(x.amountCents),
    stateText,
    stateClass,
    invoiceTypeText: ui.label("invoiceType", x.invoiceType),
    buyerKindText: ui.label("buyerKind", x.buyerKind),
    issuedText: ui.timeText(x.issuedAt),
    redFlushedText: ui.timeText(x.redFlushedAt),
    canResubmit: x.state === "REJECTED" || canResubmitRedFlushed,
    isRedFlushedResubmit: canResubmitRedFlushed,
    netPaidText: money(netPaidCents),
    refundedText: refundedCents > 0 ? money(refundedCents) : "",
  });
}

function decorateProfile(x) {
  return Object.assign({}, x, {
    invoiceTypeText: ui.label("invoiceType", x.invoiceType),
    buyerKindText: ui.label("buyerKind", x.buyerKind),
  });
}

function validateInlineInvoice(form) {
  const title = String(form.title || "").trim();
  const taxId = String(form.taxId || "").trim();
  const email = String(form.email || "").trim();
  const bankName = String(form.bankName || "").trim();
  const bankAccount = String(form.bankAccount || "").trim();
  const registerAddress = String(form.registerAddress || "").trim();
  const registerPhone = String(form.registerPhone || "").trim();
  if (!title) return "请填写发票抬头名称";
  if (form.invoiceType === "SPECIAL" && form.buyerKind !== "ENTERPRISE") {
    return "增值税专用发票仅支持企业抬头申请";
  }
  if (form.buyerKind === "ENTERPRISE" || form.invoiceType === "SPECIAL") {
    if (!/^[0-9A-Za-z]{15,20}$/.test(taxId)) {
      return "纳税人识别号须为 15-20 位数字或字母";
    }
  } else if (taxId && !/^[0-9A-Za-z]{15,20}$/.test(taxId)) {
    return "纳税人识别号须为 15-20 位数字或字母";
  }
  if (email && (!email.includes("@") || !email.includes(".") || email.includes(" "))) {
    return "请填写有效的收票电子邮箱";
  }
  if (form.invoiceType === "SPECIAL") {
    if (!bankName || !bankAccount || !registerAddress || !registerPhone) {
      return "增值税专用发票须完整填写开户行、银行账号、注册地址和注册电话";
    }
  }
  return "";
}

function decoratePayment(p) {
  if (!p) return null;
  const channelText =
    p.channel === "WECHAT"
      ? "微信支付"
      : p.channel === "BANK"
        ? "对公银行转账"
        : p.channel === "TEST"
          ? "平台核销收款"
          : p.channel || "";
  const stateText =
    p.state === "SUCCEEDED"
      ? "已支付确认"
      : p.state === "PENDING"
        ? "待确认到账"
        : p.state === "FAILED"
          ? "支付未完成"
          : state(p.state);
  return Object.assign({}, p, { channelText, stateText });
}

function receiptQuantities(order, parcels, parcel) {
  const cumulative = {};
  const blocked = [];
  for (const [line, sent] of Object.entries(parcel.quantities ?? {})) {
    let net = sent - (parcel.inTransitRefunded?.[line] ?? 0);
    if (net <= (parcel.received?.[line] ?? 0)) continue;
    const historicTotal = order.refundBudget?.inTransitRefundedQty?.[line] ?? 0;
    if (historicTotal > 0) {
      const assigned = parcels.reduce((sum, p) => sum + (p.inTransitRefunded?.[line] ?? 0), 0);
      const missing = historicTotal - assigned;
      if (missing > 0) {
        const sentTotal = parcels.reduce((sum, p) => sum + (p.quantities?.[line] ?? 0), 0);
        const candidates = parcels.filter(p => (p.quantities?.[line] ?? 0) >
          (p.received?.[line] ?? 0) + (p.inTransitRefunded?.[line] ?? 0));
        if (candidates.length !== 1 || sentTotal !== order.shipped?.[line]) {
          blocked.push(line);
          continue;
        }
        net -= missing;
      }
    }
    const frozen = order.refundBudget?.frozenByShipment?.[parcel.id]?.[line] ?? 0;
    if (frozen > 0) {
      blocked.push(line);
      net -= frozen;
    }
    if (net > (parcel.received?.[line] ?? 0)) cumulative[line] = net;
  }
  return { cumulative, blocked };
}

function decorateShipment(s) {
  const isPickup = s.method === "PICKUP";
  const methodText = isPickup
    ? "门店自提"
    : ui.label("delivery", s.method) || s.method || "";
  const stateText =
    s.state === "READY"
      ? "已备妥待自提"
      : s.state === "SHIPPED"
        ? "已发货待收货"
        : s.state === "RECEIVED"
          ? isPickup
            ? "已核销提货"
            : "已确认收货"
          : state(s.state);
  return Object.assign({}, s, {
    shortNo: "#" + ui.shortId(s.id),
    isPickup,
    isDropship: s.fulfillmentMode === "SUPPLIER_DROPSHIP",
    methodText,
    stateText,
    pickupExpiresText: ui.timeText(s.pickupExpiresAt),
    hasCorrectedTracking: Number(s.trackingCorrectionCount || 0) > 0,
  });
}

function buildProgressSteps(o, orderShipments) {
  if (
    o.state === "CANCELLED" ||
    o.state === "CLOSED" ||
    o.state === "CLOSING" ||
    o.state === "PAYMENT_EXCEPTION"
  ) {
    return [];
  }
  const isPickup = o.delivery && o.delivery.method === "PICKUP";
  const paid = o.paymentState === "PAID";
  const completed = o.state === "COMPLETED";
  const shippedMap = o.shipped || {};
  const hasShippedQty = Object.keys(shippedMap).some(
    (k) => Number(shippedMap[k] || 0) > 0,
  );
  const hasShipmentRecord = Array.isArray(orderShipments) && orderShipments.length > 0;
  const fulfilled = hasShippedQty || hasShipmentRecord || completed;

  return [
    {
      label: "提交订单",
      status: "done",
    },
    {
      label: paid ? "已付款" : "待付款",
      status: paid ? "done" : "current",
    },
    {
      label: isPickup ? "门店备货" : "商家发货",
      status: fulfilled
        ? "done"
        : paid
          ? "current"
          : "",
    },
    {
      label: "已完成",
      status: completed
        ? "done"
        : fulfilled
          ? "current"
          : "",
    },
  ];
}

function decorateOrderDetail(o, orderShipments) {
  const d = o.delivery || {};
  const isPickup = d.method === "PICKUP";
  const deliveryBadge = isPickup
    ? "门店自提"
    : d.method === "SHIP"
      ? "快递物流"
      : "";
  const lines = (o.lines || []).map((x) => {
    const evidenceId = ui.snapshotImageId(x);
    return Object.assign({}, x, {
      goodsText: money(x.goodsCents),
      evidenceId,
      thumb: ui.snapshotThumb(x, o.id),
    });
  });
  const goodsCents =
    o.goodsCents !== undefined && o.goodsCents !== null
      ? o.goodsCents
      : o.totalCents;
  const freightCents = o.freightCents || 0;
  const refundedCents = calcOrderRefundedCents(o);
  const netInvoiceableCents = Math.max(0, Number(o.totalCents || 0) - refundedCents);
  const displayState =
    o.state === "ACTIVE" ? ui.orderStateText(o) : state(o.state);
  return Object.assign({}, o, {
    shortNo: "#" + ui.shortId(o.id),
    stateText: displayState,
    paymentStateText: state(o.paymentState),
    sceneText: o.scene ? ui.label("sceneShort", o.scene) : "",
    goodsCents,
    freightCents,
    goodsText: money(goodsCents),
    freightText: money(freightCents),
    totalText: money(o.totalCents),
    refundedCents,
    refundedText: refundedCents > 0 ? money(refundedCents) : "",
    netInvoiceableCents,
    netInvoiceableText: money(netInvoiceableCents),
    createdText: ui.timeText(o.createdAt),
    payDeadlineText: ui.timeText(o.payDeadline || o.expiresAt),
    isPickup,
    deliveryBadge,
    pickupPointName: isPickup ? d.pickupPointName || "" : "",
    pickupAddress: d.address || "",
    pickupPointPhone: isPickup ? d.pickupPointPhone || "" : "",
    pickupPointHours: isPickup ? d.pickupPointHours || "" : "",
    progressSteps: buildProgressSteps(o, orderShipments),
    lines,
  });
}

function calcAfterSalesAmountText(x) {
  if (!x) return "";
  if (x.amountCents !== undefined && x.amountCents !== null) {
    return money(x.amountCents);
  }
  if (x.allocation && typeof x.allocation === "object") {
    const centsMap = x.allocation.cents || {};
    const sum =
      Object.keys(centsMap).reduce((acc, k) => acc + Number(centsMap[k] || 0), 0) +
      Number(x.allocation.freightCents || 0);
    return money(sum);
  }
  return "";
}

function buildSnapshotView(line) {
  const snap = JSON.parse(line.disclosureSnapshot);
  const disc = snap && snap.disclosure ? snap.disclosure : null;
  const fields = [];
  if (disc) {
    if (disc.condition) {
      fields.push({
        label: "成色情况",
        value: ui.label("condition", disc.condition),
      });
    }
    const sourceParts = [];
    if (disc.publicLocation) sourceParts.push(disc.publicLocation);
    if (disc.manufactureYear) sourceParts.push(disc.manufactureYear + "年出厂");
    if (disc.ownershipDeclaration) sourceParts.push(disc.ownershipDeclaration);
    if (sourceParts.length) {
      fields.push({ label: "来源与归属", value: sourceParts.join(" · ") });
    }
    fields.push({
      label: "瑕疵说明",
      value: disc.defects || "无额外瑕疵说明",
    });
    if (disc.afterSalesTerms) {
      fields.push({ label: "质保说明", value: disc.afterSalesTerms });
    }
    if (disc.handoverTerms) {
      fields.push({ label: "交接说明", value: disc.handoverTerms });
    }
  } else if (snap) {
    const specsText = ui.specText(snap.specs);
    if (specsText) fields.push({ label: "已选规格", value: specsText });
    if (snap.skuCode) fields.push({ label: "商品货号", value: snap.skuCode });
    if (snap.minOrderQty) {
      const unit = snap.unit || "件";
      fields.push({
        label: "起批规则",
        value:
          snap.minOrderQty +
          unit +
          "起批" +
          (snap.purchaseStep > 1
            ? " · 每次加减 " + snap.purchaseStep + unit
            : ""),
      });
    }
    if (snap.description) {
      fields.push({ label: "商品说明", value: snap.description });
    }
  }
  const assets = Array.isArray(snap && snap.assets)
    ? snap.assets.map((a) => ({
        name: a.name || "清单货品",
        quantity: a.quantity || 1,
        unit: a.unit || "件",
      }))
    : [];
  const imgs =
    disc && Array.isArray(disc.images)
      ? disc.images
      : snap && Array.isArray(snap.images)
        ? snap.images
        : [];
  const text = fields.length
    ? fields.map((f) => f.label + "：" + f.value).join("\n")
    : "下单时无额外补充说明";
  return {
    title: line.title,
    fields,
    assets,
    text,
    images: imgs,
  };
}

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
        invoice: decorateInvoice(rawInvoice, o),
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
      const hint = validateInlineInvoice(f);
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
    const shipment = this.data.shipments.find(
      (x) => x.id === e.currentTarget.dataset.id,
    );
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
      const parcel = this.data.shipments.find((shipment) => shipment.id === id);
      if (!parcel || !parcel.pickupQty) return;
      const value = await api.request("/api/pickup-code/" + id);
      this.setData({ pickup: value.code, pickupParcel: parcel.shortNo });
    });
  },
  history(e) {
    const line = this.data.order.lines.find(
      (x) => x.lineId === e.currentTarget.dataset.id,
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
