/** @module orderDocument
 * 企业《采购订单确认单》（GET /api/orders/{orderId}/document）只读归一化与摘要复制辅助。
 */
const { label, money, shortId, state, timeText } = require("./format");
const { summarizeTaxPolicy } = require("./invoice");

/**
 * @param {unknown} raw
 * @returns {number}
 */
function safeCents(raw) {
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : 0;
}

/**
 * @param {string} sellerType
 * @returns {string}
 */
function sellerTypeText(sellerType) {
  if (sellerType === "SELF_OPERATED") return "平台自营";
  if (sellerType === "FACTORY") return "认证源头工厂";
  if (sellerType === "MERCHANT") return "认证入驻商家";
  if (sellerType === "DISTRIBUTOR") return "认证经销商";
  if (sellerType === "INDIVIDUAL") return "认证个体商户";
  return sellerType || "认证卖家";
}

/**
 * @param {string} method
 * @returns {string}
 */
function deliveryMethodText(method) {
  if (method === "PICKUP") return "门店自提";
  if (method === "SHIP") return "快递物流配送";
  return label("delivery", method) || "快递物流配送";
}

/**
 * @param {string} summary
 * @returns {string}
 */
function fulfillmentSummaryText(summary) {
  if (!summary) return "商家自有仓直发";
  const mapped = String(summary)
    .split(",")
    .map((part) => {
      const token = part.trim();
      if (token === "COMPANY_WAREHOUSE" || token === "MERCHANT_STOCK") {
        return "商家自有仓直发";
      }
      if (token === "SUPPLIER_DROPSHIP") return "合作工厂直发";
      if (token === "MIXED") return "混合履约";
      return token;
    })
    .filter(Boolean);
  return mapped.length ? mapped.join(" / ") : "商家自有仓直发";
}

/**
 * @param {string} orderState
 * @returns {string}
 */
function documentOrderStateText(orderState) {
  switch (orderState) {
    case "AWAITING_FREIGHT_QUOTE":
      return "待商家核定运费";
    case "AWAITING_FREIGHT_CONFIRM":
      return "待确认核定运费";
    case "PENDING_PAYMENT":
      return "待支付";
    case "CLOSING":
      return "关单处理中";
    case "ACTIVE":
      return "履约进行中";
    case "COMPLETED":
      return "已完成";
    case "CANCELLED":
      return "已取消";
    case "CLOSED":
      return "已关闭";
    case "PAYMENT_EXCEPTION":
      return "支付异常待处理";
    default:
      return state(orderState) || "处理中";
  }
}

/**
 * @param {string} paymentState
 * @returns {string}
 */
function documentPaymentStateText(paymentState) {
  switch (paymentState) {
    case "UNPAID":
      return "待支付";
    case "PAID":
      return "已付款";
    case "CAPTURED_EXCEPTION":
      return "异常入账待退";
    case "REFUNDED_EXCEPTION":
      return "异常款已退回";
    default:
      return state(paymentState) || "—";
  }
}

/**
 * @param {string} basis
 * @returns {string}
 */
function priceBasisText(basis) {
  const token = String(basis || "").trim();
  if (!token) return "";
  if (/^SKU_TIER_UNIT_\d+$/.test(token)) return "阶梯批发价";
  if (token === "LOT_TOTAL" || token === "TAKE_ALL") return "整批一口价";
  if (token === "PIECE_PRICE") return "按件清仓价";
  if (token === "NEGOTIATED_GOODS_TOTAL" || token === "QUOTATION") return "议价锁价";
  if (token === "TIERED") return "阶梯批发价";
  if (token === "SAMPLE") return "拿样试购价";
  if (token === "LISTING") return "挂牌价";
  return "";
}

/**
 * @param {any} rawDoc
 * @param {any} orderFallback
 * @param {{ freightCents: number, freightText: string, deliveryMethod: string, orderState: string }} base
 * @returns {string}
 */
function resolveFreightSummaryText(rawDoc, orderFallback, base) {
  const freightSettlement = String(
    (rawDoc && rawDoc.freightSettlement) ||
      (orderFallback && orderFallback.freightSettlement) ||
      "",
  ).trim();
  const freightMode = String(
    (rawDoc && rawDoc.freightMode) ||
      (orderFallback && orderFallback.freightMode) ||
      "",
  ).trim();
  const freightNote = String(
    (rawDoc && rawDoc.freightNote) ||
      (orderFallback && orderFallback.freightNote) ||
      "",
  ).trim();
  const suffix = freightNote ? "（" + freightNote + "）" : "";

  if (
    base.orderState === "AWAITING_FREIGHT_QUOTE" ||
    freightMode === "NEGOTIATED_FREIGHT"
  ) {
    if (base.orderState === "AWAITING_FREIGHT_QUOTE") {
      return "大宗协商运费 · 待商家核定（当前仅锁定货款）" + suffix;
    }
    if (base.orderState === "AWAITING_FREIGHT_CONFIRM") {
      return (
        "大宗协商运费 · 商家已核定 ¥" +
        base.freightText +
        "（待买方确认）" +
        suffix
      );
    }
    return "大宗协商运费 · ¥" + base.freightText + suffix;
  }
  if (freightSettlement === "MIXED" || freightMode === "MIXED") {
    return (
      "线上预付运费 ¥" +
      base.freightText +
      " + 部分商品专线到付/专车运费" +
      suffix
    );
  }
  if (
    freightSettlement === "COLLECT_ON_DELIVERY" ||
    freightMode === "FREIGHT_COLLECT"
  ) {
    if (base.freightCents > 0) {
      return (
        "线上运费 ¥" +
        base.freightText +
        " + 部分商品专线到付（线下结算）" +
        suffix
      );
    }
    return "专线运费到付（线下与承运物流商结算，线上运费 ¥0.00）" + suffix;
  }
  if (base.deliveryMethod === "PICKUP" && base.freightCents === 0) {
    return "门店自提免运费（¥0.00）";
  }
  if (base.freightCents === 0) {
    return "免运费（¥0.00）" + suffix;
  }
  return "运费 ¥" + base.freightText + suffix;
}

/**
 * 归一化企业《采购订单确认单》响应，补齐中文枚举与可缺省字段兜底。
 * @param {any} rawDoc
 * @param {any} [orderFallback]
 */
function normalizeOrderDocument(rawDoc, orderFallback) {
  if (!rawDoc || typeof rawDoc !== "object" || Array.isArray(rawDoc)) {
    return null;
  }
  const orderId = String(
    rawDoc.orderId || (orderFallback && orderFallback.id) || "",
  ).trim();
  const documentNo =
    String(rawDoc.documentNo || "").trim() ||
    (orderId ? "DOC-" + orderId.toUpperCase() : "—");
  const scene = String(
    rawDoc.scene || (orderFallback && orderFallback.scene) || "",
  ).trim();
  const sceneText =
    scene === "CLEARANCE"
      ? "清仓专区"
      : scene === "WHOLESALE"
        ? "批发专区"
        : label("scene", scene) || "B2B 采购";
  const orderState = String(
    rawDoc.orderState || (orderFallback && orderFallback.state) || "",
  ).trim();
  const paymentState = String(
    rawDoc.paymentState || (orderFallback && orderFallback.paymentState) || "",
  ).trim();
  const buyerId = String(
    rawDoc.buyerId || (orderFallback && orderFallback.ownerId) || "",
  ).trim();
  const merchantId = String(
    rawDoc.merchantId || (orderFallback && orderFallback.merchantId) || "",
  ).trim();
  const sellerLegalName =
    String(rawDoc.sellerLegalName || "").trim() || "—";
  const shopName =
    String(rawDoc.shopName || "").trim() || sellerLegalName;
  const sellerType = String(
    rawDoc.sellerType || (orderFallback && orderFallback.sellerType) || "",
  ).trim();
  const payeeRefSummary =
    String(rawDoc.payeeRefSummary || "").trim() || "未绑定收款引用";
  const taxPromise =
    rawDoc.taxPromise &&
    typeof rawDoc.taxPromise === "object" &&
    !Array.isArray(rawDoc.taxPromise)
      ? rawDoc.taxPromise
      : null;
  const taxPromiseSummary =
    String(rawDoc.taxPromiseSummary || "").trim() ||
    (taxPromise ? summarizeTaxPolicy(taxPromise, sellerType) : "") ||
    (orderFallback && orderFallback.taxPolicySummary) ||
    "以订单税票条款为准";

  const goodsCents = safeCents(rawDoc.goodsCents);
  const freightCents = safeCents(rawDoc.freightCents);
  const totalCents = safeCents(rawDoc.totalCents);
  const refundedCents = safeCents(rawDoc.refundedCents);
  const netPaidCents = safeCents(rawDoc.netPaidCents);
  const goodsText = money(goodsCents);
  const freightText = money(freightCents);
  const totalText = money(totalCents);
  const refundedText = money(refundedCents);
  const netPaidText = money(netPaidCents);

  const deliveryMethod = String(
    rawDoc.deliveryMethod ||
      (orderFallback &&
        orderFallback.delivery &&
        orderFallback.delivery.method) ||
      "",
  ).trim();
  const fulfillmentModesSummary = String(
    rawDoc.fulfillmentModesSummary || "",
  ).trim();
  const fulfillmentText = fulfillmentSummaryText(fulfillmentModesSummary);
  const freightSummaryText = resolveFreightSummaryText(rawDoc, orderFallback, {
    freightCents,
    freightText,
    deliveryMethod,
    orderState,
  });

  const antiCounterfeitSha256 = String(
    rawDoc.antiCounterfeitSha256 || "",
  ).trim();
  const disclosureAckDigest = String(
    rawDoc.disclosureAckDigest ||
      (orderFallback && orderFallback.disclosureAckDigest) ||
      "",
  ).trim();
  const disclosureAckAt = String(
    rawDoc.disclosureAckAt ||
      (orderFallback && orderFallback.disclosureAckAt) ||
      "",
  ).trim();
  const disclosureAckAtText = timeText(disclosureAckAt, true);
  const orderCreatedAt = String(
    rawDoc.orderCreatedAt || (orderFallback && orderFallback.createdAt) || "",
  ).trim();
  const generatedAt = String(rawDoc.generatedAt || "").trim();

  const rawLines = Array.isArray(rawDoc.lines) ? rawDoc.lines : [];
  const lines = rawLines
    .filter((line) => line && typeof line === "object")
    .map((line, index) => {
      const unitPriceCents = safeCents(line.unitPriceCents);
      const lineSubtotalCents = safeCents(line.lineSubtotalCents);
      const basis = String(line.priceBasis || "").trim();
      const fm = String(line.fulfillmentMode || "").trim();
      return {
        lineId: String(line.lineId || "line_" + (index + 1)).trim(),
        listingId: String(line.listingId || "").trim(),
        title: String(line.title || "").trim() || "采购商品",
        specAndDisclosureSummary: String(
          line.specAndDisclosureSummary || "",
        ).trim(),
        quantity: Math.max(0, Math.round(Number(line.quantity || 0))),
        unitPriceCents,
        unitPriceText: money(unitPriceCents),
        priceBasis: basis,
        priceBasisText: priceBasisText(basis),
        lineSubtotalCents,
        lineSubtotalText: money(lineSubtotalCents),
        fulfillmentMode: fm,
        fulfillmentModeText: fm ? fulfillmentSummaryText(fm) : "",
      };
    });

  return {
    documentNo,
    antiCounterfeitSha256,
    disclosureAckDigest,
    disclosureAckAt,
    disclosureAckAtText,
    orderId,
    orderShortNo: orderId ? "#" + shortId(orderId) : "",
    scene,
    sceneText,
    orderState,
    orderStateText: documentOrderStateText(orderState),
    paymentState,
    paymentStateText: documentPaymentStateText(paymentState),
    buyerId: buyerId || "—",
    merchantId,
    sellerLegalName,
    shopName,
    sellerType,
    sellerTypeText: sellerTypeText(sellerType),
    payeeRefSummary,
    taxPromise,
    taxPromiseSummary,
    deliveryMethod,
    deliveryMethodText: deliveryMethodText(deliveryMethod),
    fulfillmentModesSummary,
    fulfillmentSummaryText: fulfillmentText,
    freightSummaryText,
    goodsCents,
    freightCents,
    totalCents,
    refundedCents,
    netPaidCents,
    goodsText,
    freightText,
    totalText,
    refundedText,
    netPaidText,
    orderCreatedAt,
    orderCreatedText: timeText(orderCreatedAt, true) || "—",
    generatedAt,
    generatedAtText: timeText(generatedAt, true) || "—",
    lines,
  };
}

/**
 * 生成可一键复制到剪贴板的标准化《采购订单确认单》纯文本摘要。
 * @param {any} docOrRaw
 * @param {any} [orderFallback]
 * @returns {string}
 */
function buildOrderDocumentCopyText(docOrRaw, orderFallback) {
  const doc =
    docOrRaw &&
    typeof docOrRaw === "object" &&
    typeof docOrRaw.orderStateText === "string" &&
    typeof docOrRaw.goodsText === "string" &&
    Array.isArray(docOrRaw.lines)
      ? docOrRaw
      : normalizeOrderDocument(docOrRaw, orderFallback);
  if (!doc) return "";

  const out = [
    "《采购订单确认单》 " + doc.documentNo,
    "订单编号：" + (doc.orderId || "—"),
    "业务板块：" + doc.sceneText + " · " + doc.sellerTypeText,
    "订单状态：" + doc.orderStateText + " / " + doc.paymentStateText,
    "买方账号：" + doc.buyerId,
    "卖方主体：" + doc.sellerLegalName + "（店铺：" + doc.shopName + "）",
    "收款引用：" + doc.payeeRefSummary,
    "交付方式：" + doc.deliveryMethodText + " · " + doc.fulfillmentSummaryText,
    "运费说明：" + doc.freightSummaryText,
    "税票承诺：" + doc.taxPromiseSummary,
    "商品明细：",
  ];

  if (!doc.lines.length) {
    out.push("  （暂无商品明细）");
  } else {
    doc.lines.forEach((line, idx) => {
      const basisPart = line.priceBasisText ? " [" + line.priceBasisText + "]" : "";
      out.push(
        idx +
          1 +
          ". " +
          line.title +
          " ×" +
          line.quantity +
          " | 单价 ¥" +
          line.unitPriceText +
          basisPart +
          " | 小计 ¥" +
          line.lineSubtotalText,
      );
      if (line.specAndDisclosureSummary) {
        out.push("   规格/披露：" + line.specAndDisclosureSummary);
      }
    });
  }

  out.push(
    "费用汇总：货款 ¥" +
      doc.goodsText +
      " | 运费 ¥" +
      doc.freightText +
      " | 订单总额 ¥" +
      doc.totalText +
      " | 已退 ¥" +
      doc.refundedText +
      " | 净实付 ¥" +
      doc.netPaidText,
  );
  out.push(
    "下单时间：" + doc.orderCreatedText + " | 单据生成：" + doc.generatedAtText,
  );
  if (doc.disclosureAckDigest || doc.disclosureAckAtText) {
    const ackParts = [];
    if (doc.disclosureAckAtText) {
      ackParts.push("已确认（" + doc.disclosureAckAtText + "）");
    }
    if (doc.disclosureAckDigest) {
      ackParts.push("留痕摘要：" + doc.disclosureAckDigest);
    }
    out.push("瑕疵知情确认留痕：" + ackParts.join(" · "));
  }
  out.push(
    "防伪核验摘要（SHA-256）：" + (doc.antiCounterfeitSha256 || "—"),
  );
  return out.join("\n");
}

module.exports = {
  sellerTypeText,
  deliveryMethodText,
  fulfillmentSummaryText,
  documentOrderStateText,
  documentPaymentStateText,
  priceBasisText,
  normalizeOrderDocument,
  buildOrderDocumentCopyText,
};
