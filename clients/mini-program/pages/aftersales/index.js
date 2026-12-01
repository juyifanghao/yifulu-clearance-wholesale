const ui = require("../../utils/ui");
const { api, run, runQuery, form, state, money } = ui;

const REASON_PILLS = [
  "少件/漏发",
  "包装破损",
  "规格不符",
  "协商一致退款",
];

const CARRIER_PILLS = ["顺丰速运", "德邦快递", "中通快递", "圆通速递"];

const TIMELINE_ACTION_LABELS = {
  OPENED: "发起售后申请",
  MERCHANT_APPROVED: "商家审核通过",
  MERCHANT_REJECTED: "商家驳回申请",
  BUYER_DISPUTED: "申请平台客服介入",
  PLATFORM_ARBITRATED_APPROVE: "平台支持退款/退货",
  PLATFORM_ARBITRATED_REJECT: "平台驳回申请",
  RETURN_SHIPPED: "寄出退货包裹",
  RETURN_INSPECTED: "商家验货确认无误",
  REFUND_REQUESTED: "发起原路退款",
  REFUND_CONFIRMED: "退款已原路退回",
  BUYER_WITHDREW: "买家撤回申请",
};

const ROLE_LABELS = {
  BUYER: "买家",
  MERCHANT: "商家",
  PLATFORM: "平台客服",
  SYSTEM: "系统",
};

function calcRefundCents(x) {
  if (!x) return null;
  if (x.amountCents !== undefined && x.amountCents !== null) {
    return Number(x.amountCents);
  }
  if (x.allocation && typeof x.allocation === "object") {
    const centsMap = x.allocation.cents || {};
    const goodsSum = Object.keys(centsMap).reduce(
      (sum, k) => sum + Number(centsMap[k] || 0),
      0,
    );
    return goodsSum + Number(x.allocation.freightCents || 0);
  }
  return null;
}

function cleanTimelineNote(entry) {
  const raw = String((entry && entry.note) || "").trim();
  if (!raw) return "";
  if (entry.action === "REFUND_REQUESTED" && raw.startsWith("refund_")) {
    return "已发起原路退款";
  }
  if (entry.action === "RETURN_SHIPPED" && raw.includes(":")) {
    return "退货物流：" + raw.replace(":", " ");
  }
  return raw;
}

function decorateCase(x) {
  const totalCents = calcRefundCents(x);
  const freightCents =
    x && x.allocation && x.allocation.freightCents
      ? Number(x.allocation.freightCents)
      : 0;
  const qtyMap = (x && x.allocation && x.allocation.quantities) || {};
  const totalPieces = Object.keys(qtyMap).reduce(
    (sum, k) => sum + Number(qtyMap[k] || 0),
    0,
  );
  const rawTimeline = Array.isArray(x && x.timeline) ? x.timeline : [];
  const withdrew =
    x.state === "CLOSED" &&
    rawTimeline.some((t) => t && t.action === "BUYER_WITHDREW");
  const timelineView = rawTimeline
    .slice()
    .reverse()
    .map((t, idx) => ({
      index: idx,
      latest: idx === 0,
      roleText: ROLE_LABELS[t.actorRole] || "系统",
      actionText:
        TIMELINE_ACTION_LABELS[t.action] || state(t.targetState) || "进度更新",
      noteText: cleanTimelineNote(t),
      timeText: ui.timeText(t.occurredAt),
    }));
  const decisionLabel = x.state === "DISPUTED" ? "介入说明" : "处理意见";
  return Object.assign({}, x, {
    shortNo: "#" + ui.shortId(x.id),
    orderShortNo: "#" + ui.shortId(x.orderId),
    stateText: withdrew ? "已撤回" : state(x.state),
    stateTone:
      x.state === "REFUNDED"
        ? "done"
        : x.state === "WITHDRAWN" || x.state === "CLOSED"
          ? "muted"
          : "active",
    typeText: ui.label("aftersalesType", x.type),
    amountText: totalCents !== null ? money(totalCents) : "",
    freightText: freightCents > 0 ? money(freightCents) : "",
    totalPieces,
    createdText: ui.timeText(x.createdAt),
    timelineView,
    evidenceList: Array.isArray(x.evidenceIds) ? x.evidenceIds : [],
    decisionLabel,
    canWithdraw:
      x.state === "APPLIED" ||
      x.state === "REJECTED" ||
      x.state === "DISPUTED" || x.state === "RETURN_REQUIRED" || x.state === "APPROVED",
  });
}

function decorateRowsForType(rawRows, type) {
  return (rawRows || []).map((r) => {
    const cap =
      type === "RETURN_REFUND"
        ? Math.min(r.maximum, r.receivedQty)
        : r.maximum;
    const nextQty = Math.min(Number(r.quantity || 0), cap);
    return Object.assign({}, r, {
      currentMax: cap,
      quantity: nextQty,
      canMinus: nextQty > 0,
      canPlus: nextQty < cap,
    });
  });
}

Page({
  data: {
    id: "",
    orderId: "",
    cases: [],
    casesCursor: "",
    order: null,
    item: null,
    types: ["REFUND_ONLY", "RETURN_REFUND"],
    type: "REFUND_ONLY",
    canReturnRefund: false,
    canRefundFreight: false,
    rows: [],
    reasonPills: REASON_PILLS,
    carrierPills: CARRIER_PILLS,
    reason: "",
    evidenceIds: [],
    evidenceItems: [],
    includeFreight: false,
    carrier: "",
    trackingNo: "",
    loaded: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onLoad(o) {
    this.setData({
      id: (o && o.id) || "",
      orderId: (o && o.orderId) || "",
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
  onReachBottom() {
    if (!this.data.id && !this.data.orderId && this.data.casesCursor && api.session()) {
      this.moreCases();
    }
  },
  load() {
    const activeId = this.data.id;
    const activeOrderId = this.data.orderId;
    return runQuery(
      this,
      async ({ isCurrent }) => {
        if (activeId) {
          const x = await api.request(
            "/api/resources/aftersales/" + encodeURIComponent(activeId),
          );
          if (!isCurrent()) return;
          this.setData({
            item: decorateCase(x),
            orderId: x.orderId,
            loaded: true,
          });
        } else if (activeOrderId) {
          const o = await api.request(
            "/api/resources/orders/" + encodeURIComponent(activeOrderId),
          );
          if (!isCurrent()) return;
          const shippedMap = o.shipped || {};
          const receivedMap = o.received || {};
          const parcels = o.delivery && o.delivery.method === "SHIP" && Object.keys(shippedMap).length
            ? (await api.all("shipments", { orderId: o.id })).filter(parcel => parcel.orderId === o.id && parcel.method === "SHIP"
              && Object.entries(parcel.quantities).some(([line, qty]) => qty >
                Number((parcel.received || {})[line] || 0) + Number((parcel.inTransitRefunded || {})[line] || 0)))
            : [];
          if (!isCurrent()) return;
          const refundTargets = [{ label: "自动识别唯一来源", value: "" }, { label: "未签收商品", value: "PRE_RECEIPT" }];
          if (Object.values(receivedMap).some(qty => qty > 0))
            refundTargets.push({ label: "已签收商品", value: "POST_RECEIPT" });
          for (const parcel of parcels)
            refundTargets.push({ label: "在途包裹 · " + (parcel.trackingNo || parcel.id), value: parcel.id });
          const budget = o.refundBudget || {};
          const heldQty = budget.heldQty || {};
          const paidQty = budget.paidQty || {};
          const hasShippedAny = Object.keys(shippedMap).some(
            (k) => Number(shippedMap[k] || 0) > 0,
          );
          const baseRows = (o.lines || []).map((line) => {
            const remaining = Math.max(
              0,
              Number(line.quantity || 0) -
                Number(heldQty[line.lineId] || 0) -
                Number(paidQty[line.lineId] || 0),
            );
            const receivedQty = Number(receivedMap[line.lineId] || 0);
            return {
              id: line.lineId,
              title: line.title,
              evidenceId: ui.snapshotImageId(line),
              thumb: ui.snapshotThumb(line, o.id),
              maximum: remaining,
              receivedQty,
              currentMax: remaining,
              quantity: remaining,
              canMinus: remaining > 0,
              canPlus: false,
            };
          });
          const canReturnRefund = baseRows.some(
            (r) => r.receivedQty > 0 && r.maximum > 0,
          );
          const activeType =
            this.data.type === "RETURN_REFUND" && canReturnRefund
              ? "RETURN_REFUND"
              : "REFUND_ONLY";
          const canRefundFreight =
            !hasShippedAny &&
            Number(o.freightCents || 0) -
              Number(budget.freightHeld || 0) -
              Number(budget.freightPaid || 0) >
              0;
          this.setData({
            order: Object.assign({}, o, {
              shortNo: "#" + ui.shortId(o.id),
              freightText: money(o.freightCents || 0),
            }),
            type: activeType,
            refundTargets,
            refundTargetIndex: 0,
            hasShippedAny,
            canReturnRefund,
            canRefundFreight,
            includeFreight: canRefundFreight ? this.data.includeFreight : false,
            rows: decorateRowsForType(baseRows, activeType),
            loaded: true,
          });
        } else {
          const res =
            typeof api.page === "function"
              ? await api.page("aftersales")
              : { items: (await api.all("aftersales")) || [], nextCursor: "" };
          if (!isCurrent()) return;
          this.setData({
            cases: (res.items || []).map(decorateCase),
            casesCursor: res.nextCursor || "",
            loaded: true,
          });
        }
      },
      { mode: "replace", channel: "aftersales" },
    );
  },
  moreCases() {
    const cursor = this.data.casesCursor;
    if (!cursor || typeof api.page !== "function") return Promise.resolve();
    return runQuery(
      this,
      async ({ isCurrent }) => {
        const res = await api.page("aftersales", { cursor });
        if (!isCurrent()) return;
        const seen = new Set((this.data.cases || []).map((c) => c.id));
        const appended = (res.items || [])
          .filter((c) => !seen.has(c.id))
          .map(decorateCase);
        this.setData({
          cases: (this.data.cases || []).concat(appended),
          casesCursor: res.nextCursor || "",
        });
      },
      { mode: "append", channel: "aftersales" },
    );
  },
  openCase(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    ui.go("/pages/aftersales/index?id=" + encodeURIComponent(id));
  },
  openOrder(e) {
    const orderId =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.orderId) ||
      this.data.orderId;
    if (!orderId) return;
    ui.go("/pages/order/index?id=" + encodeURIComponent(orderId));
  },
  copyCaseNo() {
    if (this.data.item && this.data.item.id) {
      ui.copyText(this.data.item.id, "服务单号已复制");
    }
  },
  input(e) {
    this.setData(form(e));
  },
  pickReason(e) {
    const val = e.currentTarget.dataset.reason || "";
    if (!val) return;
    this.setData({ reason: val, error: "", errorRef: "" });
  },
  pickCarrier(e) {
    const val = e.currentTarget.dataset.carrier || "";
    if (!val) return;
    this.setData({ carrier: val, error: "", errorRef: "" });
  },
  stepRowQty(e) {
    const id = e.currentTarget.dataset.id;
    const delta = Number(e.currentTarget.dataset.delta || 0);
    const rows = this.data.rows.map((r) => {
      if (r.id !== id) return r;
      const cap = r.currentMax !== undefined ? r.currentMax : r.maximum;
      const next = Math.max(0, Math.min(cap, Number(r.quantity || 0) + delta));
      return Object.assign({}, r, {
        quantity: next,
        canMinus: next > 0,
        canPlus: next < cap,
      });
    });
    this.setData({ rows });
  },
  qty(e) {
    const rows = this.data.rows.map((x) => {
      if (x.id !== e.currentTarget.dataset.id) return x;
      const raw = Math.max(0, Math.floor(Number(e.detail.value) || 0));
      const cap = x.currentMax !== undefined ? x.currentMax : x.maximum;
      const clamped = cap !== undefined ? Math.min(cap, raw) : raw;
      return Object.assign({}, x, {
        quantity: clamped,
        canMinus: clamped > 0,
        canPlus: cap !== undefined ? clamped < cap : true,
      });
    });
    this.setData({ rows });
  },
  pickType(e) {
    const next = e.currentTarget.dataset.type;
    if (!next) return;
    if (next === "RETURN_REFUND" && !this.data.canReturnRefund) {
      if (typeof wx.showToast === "function") {
        wx.showToast({
          title: "收货后可申请退货退款",
          icon: "none",
        });
      }
      return;
    }
    this.setData({
      type: next,
      rows: decorateRowsForType(this.data.rows, next),
      error: "",
      errorRef: "",
    });
  },
  type(e) {
    const next = this.data.types[Number(e.detail.value)];
    if (next) this.pickType({ currentTarget: { dataset: { type: next } } });
  },
  freight(e) {
    this.setData({ includeFreight: Boolean(e.detail.value) });
  },
  pickRefundTarget(e) {
    this.setData({ refundTargetIndex: Number(e.detail.value) });
  },
  upload() {
    if ((this.data.evidenceIds || []).length >= 8) {
      this.setData({ error: "最多上传 8 张照片", errorRef: "" });
      return Promise.resolve();
    }
    return run(this, async () => {
      const x = await api.upload("AFTERSALES");
      const nextIds = this.data.evidenceIds.concat(x.id);
      const nextItems = (this.data.evidenceItems || []).concat({
        id: x.id,
        url: x.tempFilePath || "",
      });
      this.setData({ evidenceIds: nextIds, evidenceItems: nextItems });
    });
  },
  removeEvidence(e) {
    const targetId = e.currentTarget.dataset.id;
    const nextIds = (this.data.evidenceIds || []).filter((id) => id !== targetId);
    const nextItems = (this.data.evidenceItems || []).filter(
      (it) => it.id !== targetId,
    );
    this.setData({ evidenceIds: nextIds, evidenceItems: nextItems });
  },
  previewLocalEvidence(e) {
    const current = e.currentTarget.dataset.url;
    if (!current || typeof wx.previewImage !== "function") return;
    const urls = (this.data.evidenceItems || [])
      .map((it) => it.url)
      .filter(Boolean);
    wx.previewImage({ urls: urls.length ? urls : [current], current });
  },
  previewRemoteEvidence(e) {
    const evidenceId = e.currentTarget.dataset.id;
    if (
      !evidenceId ||
      typeof wx.downloadFile !== "function" ||
      typeof wx.previewImage !== "function"
    ) {
      return Promise.resolve();
    }
    return run(this, async () => {
      const s = api.session();
      if (!s) return;
      const downloaded = await new Promise((resolve, reject) =>
        wx.downloadFile({
          url: api.url("/api/evidence/" + encodeURIComponent(evidenceId)),
          header: { Authorization: "Bearer " + s.token },
          success: resolve,
          fail: reject,
        }),
      );
      if (downloaded.statusCode !== 200) {
        throw new Error("图片加载失败，请重试");
      }
      wx.previewImage({
        urls: [downloaded.tempFilePath],
        current: downloaded.tempFilePath,
      });
    });
  },
  submit() {
    const quantities = {};
    this.data.rows
      .filter((x) => x.quantity > 0)
      .forEach((x) => (quantities[x.id] = x.quantity));
    if (!Object.keys(quantities).length) {
      this.setData({ error: "请至少选择 1 件商品", errorRef: "" });
      return Promise.resolve();
    }
    if (!String(this.data.reason || "").trim()) {
      this.setData({ error: "请填写申请原因", errorRef: "" });
      return Promise.resolve();
    }
    if (!this.data.evidenceIds || !this.data.evidenceIds.length) {
      this.setData({ error: "请上传至少 1 张问题照片", errorRef: "" });
      return Promise.resolve();
    }
    return run(this, async () => {
      const result = await api.command("aftersales.open", {
        orderId: this.data.orderId,
        type: this.data.type,
        ...this.refundTargetFields(),
        quantities,
        includeFreight: this.data.includeFreight,
        reason: String(this.data.reason).trim(),
        evidenceIds: this.data.evidenceIds,
      });
      this.setData({
        id: result.id,
        reason: "",
        evidenceIds: [],
        evidenceItems: [],
      });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  refundTargetFields() {
    const target = this.data.refundTargets?.[this.data.refundTargetIndex]?.value;
    if (!target || this.data.type !== "REFUND_ONLY") return {};
    if (target === "POST_RECEIPT" || target === "PRE_RECEIPT") return { refundPool: target };
    return { refundPool: "PRE_RECEIPT", shipmentId: target };
  },
  dispute() {
    if (!String(this.data.reason || "").trim()) {
      this.setData({ error: "请填写争议说明", errorRef: "" });
      return Promise.resolve();
    }
    return run(this, async () => {
      await api.command("aftersales.dispute", {
        afterSalesId: this.data.id,
        reason: String(this.data.reason).trim(),
      });
      this.setData({ reason: "" });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  withdraw() {
    return run(this, async () => {
      if (typeof wx.showModal === "function") {
        const confirm = await new Promise((resolve) =>
          wx.showModal({
            title: "确认撤回售后申请？",
            content: "撤回后可按剩余可退金额重新申请。",
            success: resolve,
          }),
        );
        if (!confirm.confirm) return;
      }
      await api.command("aftersales.withdraw", { afterSalesId: this.data.id });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  sendBack() {
    if (!String(this.data.carrier || "").trim()) {
      this.setData({ error: "请填写快递公司", errorRef: "" });
      return Promise.resolve();
    }
    if (!String(this.data.trackingNo || "").trim()) {
      this.setData({ error: "请填写退货运单号", errorRef: "" });
      return Promise.resolve();
    }
    return run(this, async () => {
      await api.command("aftersales.return", {
        afterSalesId: this.data.id,
        carrier: String(this.data.carrier).trim(),
        trackingNo: String(this.data.trackingNo).trim(),
      });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  onThumbError(e) {
    return ui.fallbackOrderThumb(e, (_orderId, _evId, tempPath, lineId) => {
      const nextRows = (this.data.rows || []).map((r) =>
        r.id === lineId && !r._thumbRetried
          ? Object.assign({}, r, { thumb: tempPath, _thumbRetried: true })
          : r,
      );
      this.setData({ rows: nextRows });
    });
  },
});
