const ui = require("./ui");
const { money, state } = ui;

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

function isPickupShipmentExpired(s, nowMs) {
  if (!s || s.method !== "PICKUP" || s.state !== "READY") return false;
  if (s.pickupExpiresAt == null) return false;
  const trimmed = String(s.pickupExpiresAt).trim();
  if (!trimmed || trimmed === "—") return false;
  const expiresAtMs = Date.parse(trimmed);
  const currentMs = typeof nowMs === "number" ? nowMs : Date.now();
  return Number.isFinite(expiresAtMs) && expiresAtMs <= currentMs;
}

function isOrderPaymentExpired(o, nowMs) {
  if (!o || o.state !== "PENDING_PAYMENT") return false;
  const rawDeadline = o.payDeadline || o.expiresAt;
  if (rawDeadline == null) return false;
  const trimmed = String(rawDeadline).trim();
  if (!trimmed || trimmed === "—") return false;
  const expiresAtMs = Date.parse(trimmed);
  const currentMs = typeof nowMs === "number" ? nowMs : Date.now();
  return Number.isFinite(expiresAtMs) && expiresAtMs <= currentMs;
}

function decorateShipment(s) {
  const isPickup = s.method === "PICKUP";
  const pickupExpired = isPickupShipmentExpired(s);
  const methodText = isPickup
    ? "门店自提"
    : ui.label("delivery", s.method) || s.method || "";
  const stateText =
    s.state === "READY"
      ? pickupExpired
        ? "自提已过期"
        : "已备妥待自提"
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
    pickupExpired,
    isDropship: s.fulfillmentMode === "SUPPLIER_DROPSHIP",
    methodText,
    stateText,
    pickupExpiresText: ui.timeText(s.pickupExpiresAt),
    hasCorrectedTracking: Number(s.trackingCorrectionCount || 0) > 0,
  });
}

function sumQtyMap(map) {
  if (!map || typeof map !== "object") return 0;
  return Object.keys(map).reduce(
    (sum, k) => sum + Math.max(0, Number(map[k] || 0)),
    0,
  );
}

function calcOrderFulfillmentQuantities(o) {
  const rb = (o && o.refundBudget) || {};
  const shippedQty = sumQtyMap(o && o.shipped);
  const receivedQty = sumQtyMap(o && o.received);
  const inTransitRefundedQty = sumQtyMap(rb.inTransitRefundedQty);
  const unshippedRefundedQty = sumQtyMap(rb.unshippedRefundedQty);
  const hasLines = Boolean(o && Array.isArray(o.lines) && o.lines.length > 0);
  const orderedQty = hasLines
    ? o.lines.reduce(
        (sum, line) => sum + Math.max(0, Number((line && line.quantity) || 0)),
        0,
      )
    : 0;
  const inTransitUnreceivedQty = Math.max(
    0,
    shippedQty - receivedQty - inTransitRefundedQty,
  );
  const unshippedQty = hasLines
    ? Math.max(0, orderedQty - shippedQty - unshippedRefundedQty)
    : 0;
  return {
    hasLines,
    orderedQty,
    shippedQty,
    receivedQty,
    inTransitRefundedQty,
    unshippedRefundedQty,
    inTransitUnreceivedQty,
    unshippedQty,
  };
}

function attachShipmentLineItems(order, shipments) {
  const lines = (order && Array.isArray(order.lines) && order.lines) || [];
  const lineById = {};
  for (const line of lines) {
    if (line && line.lineId) lineById[line.lineId] = line;
  }
  return (shipments || []).map((s) => {
    if (!s) return s;
    const qtyMap = s.quantities || {};
    const seen = {};
    const parcelItems = [];
    for (const line of lines) {
      if (!line || !line.lineId) continue;
      const qty = Number(qtyMap[line.lineId] || 0);
      if (qty > 0) {
        seen[line.lineId] = true;
        parcelItems.push({
          lineId: line.lineId,
          title: line.title || "采购商品",
          quantity: qty,
        });
      }
    }
    for (const lineId of Object.keys(qtyMap)) {
      if (seen[lineId]) continue;
      const qty = Number(qtyMap[lineId] || 0);
      if (qty > 0) {
        const matched = lineById[lineId];
        parcelItems.push({
          lineId,
          title: (matched && matched.title) || "商品 " + ui.shortId(lineId),
          quantity: qty,
        });
      }
    }
    const parcelTotalQty = parcelItems.reduce((sum, it) => sum + it.quantity, 0);
    const isPickup = Boolean(s.isPickup || s.method === "PICKUP");
    const isDropship = Boolean(s.isDropship || s.fulfillmentMode === "SUPPLIER_DROPSHIP");
    const fulfillmentSourceText = isPickup
      ? ""
      : isDropship
        ? "厂家直发"
        : "中心仓";
    return Object.assign({}, s, {
      parcelItems,
      parcelTotalQty,
      fulfillmentSourceText,
    });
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
  const hasShippedKeys = Object.keys(shippedMap).length > 0;
  const { inTransitUnreceivedQty } = calcOrderFulfillmentQuantities(o);
  const hasUnreceivedShipmentFallback =
    !hasShippedKeys &&
    Array.isArray(orderShipments) &&
    orderShipments.some((s) => s && s.state !== "RECEIVED");
  const awaitingReceipt = completed
    ? true
    : hasShippedKeys
      ? inTransitUnreceivedQty > 0
      : hasUnreceivedShipmentFallback;

  const awaitingFreightQuote = o.state === "AWAITING_FREIGHT_QUOTE";
  const awaitingFreightConfirm = o.state === "AWAITING_FREIGHT_CONFIRM";

  return [
    {
      label: "提交订单",
      status: "done",
    },
    {
      label: paid
        ? "已付款"
        : awaitingFreightQuote
          ? "待核运费"
          : awaitingFreightConfirm
            ? "待确认运费"
            : "待付款",
      status: paid ? "done" : "current",
    },
    {
      label: isPickup ? "门店备货" : "商家发货",
      status: awaitingReceipt
        ? "done"
        : paid
          ? "current"
          : "",
    },
    {
      label: "已完成",
      status: completed
        ? "done"
        : awaitingReceipt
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
  const fulfillment = calcOrderFulfillmentQuantities(o);
  const showLineProgress =
    o.state === "ACTIVE" &&
    o.paymentState === "PAID" &&
    fulfillment.shippedQty > 0;
  const lines = (o.lines || []).map((x) => {
    const evidenceId = ui.snapshotImageId(x);
    const lineShipped = Math.max(0, Number((o.shipped && o.shipped[x.lineId]) || 0));
    const lineReceived = Math.max(0, Number((o.received && o.received[x.lineId]) || 0));
    const lineUnshippedRefunded = Math.max(
      0,
      Number(
        (o.refundBudget &&
          o.refundBudget.unshippedRefundedQty &&
          o.refundBudget.unshippedRefundedQty[x.lineId]) ||
          0,
      ),
    );
    const lineRemainingToShip = Math.max(
      0,
      Number(x.quantity || 0) - lineShipped - lineUnshippedRefunded,
    );
    const progressText = showLineProgress
      ? (isPickup
          ? `已备 ${lineShipped} / 已提 ${lineReceived}`
          : `已发 ${lineShipped} / 已收 ${lineReceived}`) +
        (lineRemainingToShip > 0
          ? isPickup
            ? `（待备 ${lineRemainingToShip}）`
            : `（待发 ${lineRemainingToShip}）`
          : "")
      : "";
    return Object.assign({}, x, {
      goodsText: money(x.goodsCents),
      evidenceId,
      thumb: ui.snapshotThumb(x, o.id),
      progressText,
    });
  });
  const goodsCents =
    o.goodsCents !== undefined && o.goodsCents !== null
      ? o.goodsCents
      : o.totalCents;
  const freightCents = o.freightCents || 0;
  const refundedCents = calcOrderRefundedCents(o);
  const heldRefundCents = calcOrderHeldRefundCents(o);
  const hasAfterSalesHold =
    o.paymentState === "PAID" &&
    o.state !== "PAYMENT_EXCEPTION" &&
    heldRefundCents > 0;
  const netInvoiceableCents = Math.max(0, Number(o.totalCents || 0) - refundedCents);
  const isMixedFreight =
    o.freightSettlement === "MIXED" || o.freightMode === "MIXED";
  const isFreightCollect =
    !isMixedFreight &&
    (o.freightSettlement === "COLLECT_ON_DELIVERY" ||
      o.freightMode === "FREIGHT_COLLECT");
  const isNegotiatedFreight = o.freightMode === "NEGOTIATED_FREIGHT";
  const awaitingFreightQuote = o.state === "AWAITING_FREIGHT_QUOTE";
  const awaitingFreightConfirm = o.state === "AWAITING_FREIGHT_CONFIRM";
  const freightModeText = o.freightMode
    ? ui.label("freightMode", o.freightMode)
    : "";
  const purchasePurposeText = o.purchasePurpose
    ? ui.label("purchasePurpose", o.purchasePurpose)
    : "";
  const disclosureAckAtText = ui.timeText(o.disclosureAckAt);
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
    isMixedFreight,
    isFreightCollect,
    isNegotiatedFreight,
    awaitingFreightQuote,
    awaitingFreightConfirm,
    freightModeText,
    purchasePurposeText,
    disclosureAckAtText,
    refundedCents,
    refundedText: refundedCents > 0 ? money(refundedCents) : "",
    heldRefundCents,
    heldRefundText: heldRefundCents > 0 ? money(heldRefundCents) : "",
    hasAfterSalesHold,
    netInvoiceableCents,
    netInvoiceableText: money(netInvoiceableCents),
    createdText: ui.timeText(o.createdAt),
    payDeadlineText: ui.timeText(o.payDeadline || o.expiresAt),
    payExpired: isOrderPaymentExpired(o),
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
  if (!line || !line.disclosureSnapshot) {
    return {
      title: (line && line.title) || "",
      fields: [],
      assets: [],
      text: "下单时无额外补充说明",
      images: [],
    };
  }
  const parsed = JSON.parse(line.disclosureSnapshot);
  const snap =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : null;
  const disc =
    snap &&
    snap.disclosure &&
    typeof snap.disclosure === "object" &&
    !Array.isArray(snap.disclosure)
      ? snap.disclosure
      : null;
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
    ? snap.assets
        .filter((a) => a && typeof a === "object")
        .map((a) => ({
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

module.exports = {
  calcOrderRefundedCents,
  calcOrderHeldRefundCents,
  calcOrderFulfillmentQuantities,
  attachShipmentLineItems,
  decoratePayment,
  isPickupShipmentExpired,
  isOrderPaymentExpired,
  decorateShipment,
  buildProgressSteps,
  decorateOrderDetail,
  calcAfterSalesAmountText,
  buildSnapshotView,
};
