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
  decoratePayment,
  isPickupShipmentExpired,
  isOrderPaymentExpired,
  decorateShipment,
  buildProgressSteps,
  decorateOrderDetail,
  calcAfterSalesAmountText,
  buildSnapshotView,
};
