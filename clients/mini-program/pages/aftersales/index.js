const ui = require("../../utils/ui");
const errors = require("../../utils/errors");
const poolCap = require("../../utils/afterSalesPoolCap");
const { api, run, form, state, money } = ui;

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
  PLATFORM_ACCEPTED_RETURN: "平台认定原退货有效",
  PLATFORM_REQUIRED_RESHIP: "平台要求重新寄回",
  RETURN_SHIPPED: "寄出退货包裹",
  RETURN_INSPECTED: "商家验货确认无误",
  RETURN_INSPECT_REJECTED: "商家验货拒收",
  REFUND_REQUESTED: "发起原路退款",
  REFUND_CONFIRMED: "退款已原路退回",
  REFUND_CANCELLED: "退款单已取消",
  REFUND_SOURCE_ATTRIBUTED: "平台核实退款归属",
  BUYER_WITHDREW: "买家撤回申请",
  APPEAL_TIMEOUT_CLOSED: "申诉超期自动关闭",
  RETURN_TIMEOUT_CLOSED: "退货超期自动关闭",
};

const ROLE_LABELS = {
  BUYER: "买家",
  MERCHANT: "商家",
  PLATFORM: "平台客服",
  FINANCE: "平台财务",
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

function decorateRowsForTarget(rawRows, type, targetValue, pools, shipmentsById) {
  const rows = rawRows || [];
  const effectiveTarget = type === "RETURN_REFUND" ? "" : targetValue || "";
  const selectedShipment =
    effectiveTarget &&
    effectiveTarget !== "PRE_RECEIPT" &&
    effectiveTarget !== "POST_RECEIPT" &&
    shipmentsById
      ? shipmentsById[effectiveTarget]
      : null;
  const resolvedByLine = {};
  const capsByLine = {};
  const prevQtys = {};
  for (const r of rows) {
    prevQtys[r.id] = r.quantity;
    const linePool = pools && pools.lines && pools.lines[r.id];
    if (linePool) {
      const physical = selectedShipment
        ? poolCap.shipmentPhysicalInTransitQty(selectedShipment, r.id)
        : null;
      const cap = poolCap.resolveAfterSalesLineCap(linePool, type, effectiveTarget, physical);
      resolvedByLine[r.id] = cap;
      capsByLine[r.id] = cap.maxQty;
    } else {
      const maxQty =
        type === "RETURN_REFUND"
          ? Math.min(r.maximum, r.receivedQty)
          : r.maximum;
      resolvedByLine[r.id] = {
        maxQty,
        caption: "最多可退 " + maxQty + " 件",
        needsPoolSelection: false,
        blockedCode: "",
      };
      capsByLine[r.id] = maxQty;
    }
  }
  const clamped = poolCap.clampAfterSalesQuantities(
    rows.map((r) => r.id),
    prevQtys,
    capsByLine,
  );
  return rows.map((r) => {
    const cap = resolvedByLine[r.id];
    const nextQty = Number(clamped[r.id] || 0);
    return Object.assign({}, r, {
      currentMax: cap.maxQty,
      capText: cap.caption,
      needsPoolSelection: Boolean(cap.needsPoolSelection),
      blockedCode: cap.blockedCode || "",
      quantity: nextQty,
      canMinus: nextQty > 0,
      canPlus: nextQty < cap.maxQty,
    });
  });
}

Page({
  data: {
    id: "",
    orderId: "",
    cases: [],
    order: null,
    item: null,
    types: ["REFUND_ONLY", "RETURN_REFUND"],
    type: "REFUND_ONLY",
    canReturnRefund: false,
    canRefundFreight: false,
    refundTargets: /** @type {Array<{label: string, value: string}>} */ ([]),
    refundTargetIndex: 0,
    pools: /** @type {any} */ (null),
    shipmentsById: /** @type {Record<string, any>} */ ({}),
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
  load() {
    return run(this, async () => {
      if (this.data.id) {
        const x = await api.request(
          "/api/resources/aftersales/" + encodeURIComponent(this.data.id),
        );
        this.setData({
          item: decorateCase(x),
          orderId: x.orderId,
          loaded: true,
        });
      } else if (this.data.orderId) {
        const o = await api.request(
          "/api/resources/orders/" + encodeURIComponent(this.data.orderId),
        );
        const shippedMap = o.shipped || {};
        const receivedMap = o.received || {};
        const needsShipments =
          o.delivery && o.delivery.method === "SHIP" && Object.keys(shippedMap).length > 0;
        const [allShipments, pools] = await Promise.all([
          needsShipments ? api.all("shipments", { orderId: o.id }) : Promise.resolve([]),
          o.paymentState === "PAID"
            ? api.request("/api/orders/" + encodeURIComponent(o.id) + "/aftersales-pools")
            : Promise.resolve(null),
        ]);
        const shipmentsById = {};
        for (const s of allShipments || []) shipmentsById[s.id] = s;
        const poolSummary = poolCap.summarizeOrderAfterSalesPools(pools);
        const selectableParcels = pools
          ? poolCap.listSelectableInTransitShipments(o.id, allShipments, pools)
          : (allShipments || [])
              .filter(
                (parcel) =>
                  parcel.orderId === o.id &&
                  parcel.method === "SHIP" &&
                  Object.entries(parcel.quantities || {}).some(
                    ([line, qty]) =>
                      qty >
                      Number((parcel.received || {})[line] || 0) +
                        Number((parcel.inTransitRefunded || {})[line] || 0),
                  ),
              )
              .map((shipment) => ({
                shipment,
                remainingQty: Object.keys(shipment.quantities || {}).reduce(
                  (sum, line) => sum + poolCap.shipmentPhysicalInTransitQty(shipment, line),
                  0,
                ),
              }));
        const refundTargets = [
          { label: "自动识别唯一来源", value: "" },
          {
            label: pools
              ? "未签收商品（可退 " + poolSummary.totalPreReceiptAvailable + " 件）"
              : "未签收商品",
            value: "PRE_RECEIPT",
          },
        ];
        if (
          pools
            ? poolSummary.totalPostReceiptAvailable > 0
            : Object.values(receivedMap).some((qty) => qty > 0)
        ) {
          refundTargets.push({
            label: pools
              ? "已签收商品（可退 " + poolSummary.totalPostReceiptAvailable + " 件）"
              : "已签收商品",
            value: "POST_RECEIPT",
          });
        }
        for (const entry of selectableParcels) {
          const parcel = entry.shipment;
          refundTargets.push({
            label:
              "在途包裹 · " +
              (parcel.trackingNo || parcel.id) +
              (pools ? "（可退 " + entry.remainingQty + " 件）" : ""),
            value: parcel.id,
          });
        }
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
        const canReturnRefund = pools
          ? poolSummary.totalPostReceiptAvailable > 0
          : baseRows.some((r) => r.receivedQty > 0 && r.maximum > 0);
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
          pools,
          shipmentsById,
          type: activeType,
          refundTargets,
          refundTargetIndex: 0,
          hasShippedAny,
          canReturnRefund,
          canRefundFreight,
          includeFreight: canRefundFreight ? this.data.includeFreight : false,
          rows: decorateRowsForTarget(baseRows, activeType, "", pools, shipmentsById),
          loaded: true,
        });
      } else {
        const list = (await api.all("aftersales")) || [];
        this.setData({
          cases: list.map(decorateCase),
          loaded: true,
        });
      }
    });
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
    const targetValue =
      (this.data.refundTargets &&
        this.data.refundTargets[this.data.refundTargetIndex] &&
        this.data.refundTargets[this.data.refundTargetIndex].value) ||
      "";
    this.setData({
      type: next,
      rows: decorateRowsForTarget(
        this.data.rows,
        next,
        next === "RETURN_REFUND" ? "" : targetValue,
        this.data.pools,
        this.data.shipmentsById,
      ),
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
    const idx = Number(e.detail.value);
    const targetValue =
      (this.data.refundTargets &&
        this.data.refundTargets[idx] &&
        this.data.refundTargets[idx].value) ||
      "";
    this.setData({
      refundTargetIndex: idx,
      rows: decorateRowsForTarget(
        this.data.rows,
        this.data.type,
        targetValue,
        this.data.pools,
        this.data.shipmentsById,
      ),
      error: "",
      errorRef: "",
    });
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
    const selectedTarget =
      (this.data.refundTargets &&
        this.data.refundTargets[this.data.refundTargetIndex] &&
        this.data.refundTargets[this.data.refundTargetIndex].value) ||
      "";
    const quantities = {};
    for (const x of this.data.rows || []) {
      if (Number(x.quantity || 0) <= 0) continue;
      if (this.data.pools) {
        if (x.blockedCode) {
          this.setData({ error: errors.message(x.blockedCode, 422), errorRef: "" });
          return Promise.resolve();
        }
        if (this.data.type === "REFUND_ONLY" && !selectedTarget && x.needsPoolSelection) {
          this.setData({ error: "请选择本次退款对应已签收还是未签收商品", errorRef: "" });
          return Promise.resolve();
        }
        if (x.currentMax !== undefined && Number(x.quantity) > Number(x.currentMax)) {
          this.setData({ error: "最多可退 " + x.currentMax + " 件，请调整数量", errorRef: "" });
          return Promise.resolve();
        }
      }
      quantities[x.id] = x.quantity;
    }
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
