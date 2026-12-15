/** @module afterSalesView
 * 售后单详情与时间线视图、订单退款池来源目标与商品可退行视图纯函数模块。
 */
const {
  label, money, shortId, snapshotImageId, snapshotThumb, state, timeText,
} = require("./format");
const errors = require("./errors");
const poolCap = require("./afterSalesPoolCap");

const REASON_PILLS = ["少件/漏发", "包装破损", "规格不符", "协商一致退款"];
const CARRIER_PILLS = ["顺丰速运", "德邦快递", "中通快递", "圆通速递"];

const TIMELINE_ACTION_LABELS = {
  OPENED: "发起售后申请",
  MERCHANT_APPROVED: "商家审核通过",
  MERCHANT_REJECTED: "商家驳回申请",
  MERCHANT_COUNTER_OFFERED: "商家提出协商还价",
  BUYER_ACCEPTED_COUNTER: "买家接受协商金额",
  BUYER_REJECTED_COUNTER: "买家拒绝协商金额",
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

/** @param {any} x @returns {number | null} */
function calcRefundCents(x) {
  if (!x) return null;
  if (x.amountCents !== undefined && x.amountCents !== null) {
    return Number(x.amountCents);
  }
  if (x.allocation && typeof x.allocation === "object") {
    const centsMap = x.allocation.cents || {};
    const goodsSum = Object.keys(centsMap).reduce((sum, k) => sum + Number(centsMap[k] || 0), 0);
    return goodsSum + Number(x.allocation.freightCents || 0);
  }
  return null;
}

/** 脱敏内部退款单号并规范化退货物流时间线备注。 @param {any} entry @returns {string} */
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

/** 装饰售后单详情与倒序进度时间线。 @param {any} x */
function decorateCase(x) {
  const totalCents = calcRefundCents(x);
  const freightCents =
    x && x.allocation && x.allocation.freightCents ? Number(x.allocation.freightCents) : 0;
  const qtyMap = (x && x.allocation && x.allocation.quantities) || {};
  const totalPieces = Object.keys(qtyMap).reduce((sum, k) => sum + Number(qtyMap[k] || 0), 0);
  const resolutionMode = (x && x.resolutionMode) || "QUANTITY_REFUND";
  const isCompensationMode =
    resolutionMode === "NEGOTIATED_COMPENSATION" || resolutionMode === "PARTIAL_ASSET_RETURN";
  const counterMap = (x && x.counterLineAmountsCents) || {};
  const counterTotalCents = Object.keys(counterMap).reduce(
    (sum, k) => sum + Number(counterMap[k] || 0),
    0,
  );
  const assetClaimsView = Array.isArray(x && x.assetClaims)
    ? x.assetClaims.map((claim) => ({
        assetRef: claim.assetRef || "",
        damagedQty: Number(claim.damagedQty || 0),
        amountText: money(Number(claim.agreedAmountCents || 0)),
      }))
    : [];
  const rawTimeline = Array.isArray(x && x.timeline) ? x.timeline : [];
  const withdrew =
    x.state === "CLOSED" && rawTimeline.some((t) => t && t.action === "BUYER_WITHDREW");
  const timelineView = rawTimeline
    .slice()
    .reverse()
    .map((t, idx) => ({
      index: idx,
      latest: idx === 0,
      roleText: ROLE_LABELS[t.actorRole] || "系统",
      actionText: TIMELINE_ACTION_LABELS[t.action] || state(t.targetState) || "进度更新",
      noteText: cleanTimelineNote(t),
      timeText: timeText(t.occurredAt),
    }));
  return Object.assign({}, x, {
    shortNo: "#" + shortId(x.id),
    orderShortNo: "#" + shortId(x.orderId),
    stateText: withdrew ? "已撤回" : state(x.state),
    stateTone:
      x.state === "REFUNDED" ? "done" : x.state === "WITHDRAWN" || x.state === "CLOSED" ? "muted" : "active",
    typeText: label("aftersalesType", x.type),
    resolutionMode,
    resolutionModeText: label("aftersalesResolutionMode", resolutionMode),
    isCompensationMode,
    amountText: totalCents !== null ? money(totalCents) : "",
    counterTotalCents,
    counterAmountText: counterTotalCents > 0 ? money(counterTotalCents) : "",
    showCounterCompare: x.state === "COUNTER_OFFERED" && counterTotalCents > 0,
    assetClaimsView,
    freightText: freightCents > 0 ? money(freightCents) : "",
    totalPieces,
    createdText: timeText(x.createdAt),
    timelineView,
    evidenceList: Array.isArray(x.evidenceIds) ? x.evidenceIds : [],
    decisionLabel: x.state === "DISPUTED" ? "介入说明" : "处理意见",
    canWithdraw: ["APPLIED", "COUNTER_OFFERED", "REJECTED", "DISPUTED", "RETURN_REQUIRED", "APPROVED"].includes(x.state),
  });
}

/**
 * 根据售后类型与退款池来源重算各订单行的可退上限、提示语及钳位数量。
 * @param {any[]} rawRows
 * @param {string} type
 * @param {string} targetValue
 * @param {any} pools
 * @param {Record<string, any>} shipmentsById
 */
function decorateRowsForTarget(rawRows, type, targetValue, pools, shipmentsById) {
  const rows = rawRows || [];
  /** @type {"REFUND_ONLY" | "RETURN_REFUND"} */
  const normalizedType = type === "RETURN_REFUND" ? "RETURN_REFUND" : "REFUND_ONLY";
  const effectiveTarget = normalizedType === "RETURN_REFUND" ? "" : targetValue || "";
  const selectedShipment =
    effectiveTarget && effectiveTarget !== "PRE_RECEIPT" && effectiveTarget !== "POST_RECEIPT" && shipmentsById
      ? shipmentsById[effectiveTarget]
      : null;
  const resolvedByLine = {};
  const capsByLine = {};
  const prevQtys = {};
  for (const r of rows) {
    prevQtys[r.id] = r.quantity;
    if (
      r.budgetExhausted ||
      (Number(r.goodsCents || 0) > 0 &&
        r.remainingCents !== undefined &&
        Number(r.remainingCents) <= 0)
    ) {
      resolvedByLine[r.id] = {
        maxQty: 0,
        caption: "已全额赔付，无剩余可退额度",
        needsPoolSelection: false,
        blockedCode: "",
      };
      capsByLine[r.id] = 0;
      continue;
    }
    const linePool = pools && pools.lines && pools.lines[r.id];
    if (linePool) {
      const physical = selectedShipment
        ? poolCap.shipmentPhysicalInTransitQty(selectedShipment, r.id)
        : null;
      const cap = poolCap.resolveAfterSalesLineCap(linePool, normalizedType, effectiveTarget, physical);
      resolvedByLine[r.id] = cap;
      capsByLine[r.id] = cap.maxQty;
    } else {
      const maxQty = normalizedType === "RETURN_REFUND" ? Math.min(r.maximum, r.receivedQty) : r.maximum;
      resolvedByLine[r.id] = {
        maxQty,
        caption: "最多可退 " + maxQty + " 件",
        needsPoolSelection: false,
        blockedCode: "",
      };
      capsByLine[r.id] = maxQty;
    }
  }
  const clamped = poolCap.clampAfterSalesQuantities(rows.map((r) => r.id), prevQtys, capsByLine);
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

/**
 * 与 Web 端 `computeCanIncludeFreight` 与后端 `TradeOrder.requireEligibleForFreightRefund` 对齐：
 * 仅当整单未发货、仍有可退运费，且当前所选退款件数覆盖全部原订单件数（无历史部分退/冻结）时，才允许勾选「同时退运费」。
 * @param {any} order
 * @param {any[]} rows
 * @returns {boolean}
 */
function computeCanRefundFreight(order, rows) {
  if (!order || !Array.isArray(order.lines) || order.lines.length === 0) {
    return false;
  }
  const shippedMap = order.shipped || {};
  const hasShippedAny = Object.keys(shippedMap).some(
    (k) => Number(shippedMap[k] || 0) > 0,
  );
  if (hasShippedAny) return false;

  const budget = order.refundBudget || {};
  const refundableFreight =
    Number(order.freightCents || 0) -
    Number(budget.freightHeld || 0) -
    Number(budget.freightPaid || 0);
  if (refundableFreight <= 0) return false;

  const heldQty = budget.heldQty || {};
  const paidQty = budget.paidQty || {};
  /** @type {Record<string, number>} */
  const selectedByLine = {};
  for (const r of rows || []) {
    selectedByLine[r.id] = Math.floor(Number(r.quantity || 0) || 0);
  }

  return order.lines.every((line) => {
    const lineQty = Number(line.quantity || 0);
    const held = Number(heldQty[line.lineId] || 0);
    const paid = Number(paidQty[line.lineId] || 0);
    const rem = Math.max(0, lineQty - held - paid);
    const val = selectedByLine[line.lineId] || 0;
    return val > 0 && val === lineQty && rem === lineQty;
  });
}

/**
 * 组装按订单发起售后表单的完整 `setData` 状态（含退款池来源下拉与各行上限）。
 * @param {any} o
 * @param {any[]} allShipments
 * @param {any} pools
 * @param {string} currentType
 * @param {boolean} currentIncludeFreight
 */
function buildOrderAfterSalesFormState(o, allShipments, pools, currentType, currentIncludeFreight) {
  const shippedMap = o.shipped || {};
  const receivedMap = o.received || {};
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
                qty > Number((parcel.received || {})[line] || 0) + Number((parcel.inTransitRefunded || {})[line] || 0),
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
      label: pools ? "未签收商品（可退 " + poolSummary.totalPreReceiptAvailable + " 件）" : "未签收商品",
      value: "PRE_RECEIPT",
    },
  ];
  if (pools ? poolSummary.totalPostReceiptAvailable > 0 : Object.values(receivedMap).some((qty) => qty > 0)) {
    refundTargets.push({
      label: pools ? "已签收商品（可退 " + poolSummary.totalPostReceiptAvailable + " 件）" : "已签收商品",
      value: "POST_RECEIPT",
    });
  }
  for (const entry of selectableParcels) {
    const parcel = entry.shipment;
    refundTargets.push({
      label: "在途包裹 · " + (parcel.trackingNo || parcel.id) + (pools ? "（可退 " + entry.remainingQty + " 件）" : ""),
      value: parcel.id,
    });
  }
  const budget = o.refundBudget || {};
  const heldQty = budget.heldQty || {};
  const paidQty = budget.paidQty || {};
  const heldCents = budget.heldCents || {};
  const paidCents = budget.paidCents || {};
  const hasShippedAny = Object.keys(shippedMap).some((k) => Number(shippedMap[k] || 0) > 0);
  const baseRows = (o.lines || []).map((line) => {
    const shippedQty = Number(shippedMap[line.lineId] || 0);
    const receivedQty = Number(receivedMap[line.lineId] || 0);
    const goodsCents = Number(line.goodsCents || 0);
    const remainingCents = Math.max(
      0,
      goodsCents - Number(heldCents[line.lineId] || 0) - Number(paidCents[line.lineId] || 0),
    );
    const budgetExhausted = goodsCents > 0 && remainingCents <= 0;
    const remaining = budgetExhausted
      ? 0
      : Math.max(
          0,
          Number(line.quantity || 0) - Number(heldQty[line.lineId] || 0) - Number(paidQty[line.lineId] || 0),
        );
    return {
      id: line.lineId,
      title: line.title,
      evidenceId: snapshotImageId(line),
      thumb: snapshotThumb(line, o.id),
      maximum: remaining,
      shippedQty,
      receivedQty,
      goodsCents,
      remainingCents,
      budgetExhausted,
      remainingMoneyText: money(remainingCents),
      canCompensate: shippedQty > 0 && remaining > 0 && remainingCents > 0,
      claimYuan: "",
      currentMax: remaining,
      quantity: remaining,
      canMinus: remaining > 0,
      canPlus: false,
    };
  });
  const canReturnRefund = pools
    ? baseRows.length > 0
      ? baseRows.some((r) => {
          const lp = pools.lines && pools.lines[r.id];
          const postAvail = lp ? Number(lp.postReceiptAvailable || 0) : 0;
          return !r.budgetExhausted && postAvail > 0;
        })
      : poolSummary.totalPostReceiptAvailable > 0
    : baseRows.some((r) => r.receivedQty > 0 && r.maximum > 0);
  const canNegotiatedCompensation = baseRows.some((r) => r.canCompensate);
  /** @type {"REFUND_ONLY" | "RETURN_REFUND"} */
  const activeType = currentType === "RETURN_REFUND" && canReturnRefund ? "RETURN_REFUND" : "REFUND_ONLY";
  const rows = decorateRowsForTarget(baseRows, activeType, "", pools, shipmentsById);
  const canRefundFreight = computeCanRefundFreight(o, rows);

  return {
    order: Object.assign({}, o, { shortNo: "#" + shortId(o.id), freightText: money(o.freightCents || 0) }),
    pools,
    shipmentsById,
    resolutionMode: "QUANTITY_REFUND",
    canNegotiatedCompensation,
    type: activeType,
    refundTargets,
    refundTargetIndex: 0,
    hasShippedAny,
    canReturnRefund,
    canRefundFreight,
    includeFreight: canRefundFreight ? Boolean(currentIncludeFreight) : false,
    rows,
    loaded: true,
  };
}

/** @param {Array<{label: string, value: string}>} refundTargets @param {number} index @returns {string} */
function resolveTargetValue(refundTargets, index) {
  return (refundTargets && refundTargets[index] && refundTargets[index].value) || "";
}

/** @param {Array<{label: string, value: string}>} refundTargets @param {number} index @param {string} type */
function buildRefundTargetFields(refundTargets, index, type) {
  const target = resolveTargetValue(refundTargets, index);
  if (!target || type !== "REFUND_ONLY") return {};
  if (target === "POST_RECEIPT" || target === "PRE_RECEIPT") {
    return { refundPool: target };
  }
  return { refundPool: "PRE_RECEIPT", shipmentId: target };
}

/**
 * 校验售后发起表单并构造 `aftersales.open` 命令载荷。
 * @param {any} data
 * @returns {{ ok: boolean, payload?: Record<string, any>, error?: string }}
 */
function validateAndBuildOpenPayload(data) {
  const trimmedReason = String(data.reason || "").trim();
  if (data.resolutionMode === "NEGOTIATED_COMPENSATION") {
    /** @type {Record<string, number>} */
    const requestedLineAmountsCents = {};
    for (const x of data.rows || []) {
      const raw = String(x.claimYuan || "").trim();
      if (!raw) continue;
      if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) {
        return { ok: false, error: "请输入有效的索赔金额（最多保留两位小数）" };
      }
      const cents = Math.round(Number(raw) * 100);
      if (cents <= 0) continue;
      if (!x.canCompensate) {
        return { ok: false, error: "当前商品行暂不支持定额协商赔偿" };
      }
      if (x.remainingCents !== undefined && cents > Number(x.remainingCents)) {
        return {
          ok: false,
          error: "索赔金额不能超过剩余可赔额度 ¥" + money(Number(x.remainingCents)),
        };
      }
      requestedLineAmountsCents[x.id] = cents;
    }
    if (!Object.keys(requestedLineAmountsCents).length) {
      return { ok: false, error: "请至少为 1 项已发货商品填写大于 0 的索赔金额" };
    }
    if (!trimmedReason) return { ok: false, error: "请填写申请原因" };
    if (trimmedReason.length > 1000) return { ok: false, error: "申请原因最多 1000 个字符" };
    if (!data.evidenceIds || !data.evidenceIds.length) {
      return { ok: false, error: "请上传至少 1 张问题照片" };
    }
    return {
      ok: true,
      payload: {
        orderId: data.orderId,
        type: "REFUND_ONLY",
        resolutionMode: "NEGOTIATED_COMPENSATION",
        requestedLineAmountsCents,
        includeFreight: false,
        reason: trimmedReason,
        evidenceIds: data.evidenceIds,
      },
    };
  }
  const selectedTarget = resolveTargetValue(data.refundTargets, data.refundTargetIndex);
  /** @type {Record<string, number>} */
  const quantities = {};
  for (const x of data.rows || []) {
    if (Number(x.quantity || 0) <= 0) continue;
    if (data.pools) {
      if (x.blockedCode) {
        return { ok: false, error: errors.message(x.blockedCode, 422) };
      }
      if (data.type === "REFUND_ONLY" && !selectedTarget && x.needsPoolSelection) {
        return { ok: false, error: "请选择本次退款对应已签收还是未签收商品" };
      }
      if (x.currentMax !== undefined && Number(x.quantity) > Number(x.currentMax)) {
        return { ok: false, error: "最多可退 " + x.currentMax + " 件，请调整数量" };
      }
    }
    quantities[x.id] = x.quantity;
  }
  if (!Object.keys(quantities).length) return { ok: false, error: "请至少选择 1 件商品" };
  if (!trimmedReason) return { ok: false, error: "请填写申请原因" };
  if (trimmedReason.length > 1000) return { ok: false, error: "申请原因最多 1000 个字符" };
  if (!data.evidenceIds || !data.evidenceIds.length) return { ok: false, error: "请上传至少 1 张问题照片" };
  const effectiveCanRefundFreight = data.order
    ? computeCanRefundFreight(data.order, data.rows)
    : Boolean(data.canRefundFreight);
  return {
    ok: true,
    payload: Object.assign(
      { orderId: data.orderId, type: data.type },
      buildRefundTargetFields(data.refundTargets, data.refundTargetIndex, data.type),
      {
        quantities,
        includeFreight: Boolean(effectiveCanRefundFreight && data.includeFreight),
        reason: trimmedReason,
        evidenceIds: data.evidenceIds,
      },
    ),
  };
}

module.exports = {
  REASON_PILLS,
  CARRIER_PILLS,
  TIMELINE_ACTION_LABELS,
  ROLE_LABELS,
  calcRefundCents,
  cleanTimelineNote,
  decorateCase,
  decorateRowsForTarget,
  computeCanRefundFreight,
  buildOrderAfterSalesFormState,
  resolveTargetValue,
  buildRefundTargetFields,
  validateAndBuildOpenPayload,
};
