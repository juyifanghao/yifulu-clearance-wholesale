const ui = require("./ui");
const { calcOrderRefundedCents, calcOrderHeldRefundCents } = require("./orderView");

const INTERNAL_REFUND_ID_RE = /\brefund_(?:as_)?[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)*/gi;
const INTERNAL_REFUND_TOKEN_RE = /(?:\s*[:：]\s*)?\brefund_(?:as_)?[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)*/gi;
const STRICT_EMAIL_RE = /^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/;

function sanitizeBuyerInvoiceReason(reason) {
  if (reason == null) return "";
  const raw = String(reason).trim();
  if (!raw) return "";
  INTERNAL_REFUND_ID_RE.lastIndex = 0;
  if (!INTERNAL_REFUND_ID_RE.test(raw)) return raw;
  const cleaned = raw
    .replace(INTERNAL_REFUND_TOKEN_RE, "")
    .replace(/[（(]\s*[)）]/g, "")
    .replace(/\s*[:：]\s*$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned || "订单发生退款";
}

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
  if (
    st === "REJECTED" ||
    st === "RED_FLUSH_REQUIRED" ||
    st === "RED_FLUSH_PENDING_VERIFICATION"
  ) {
    return "tag-red";
  }
  if (st === "RED_FLUSHED") return "tag-gray";
  return "tag-orange";
}

function validateInvoiceHeader(form) {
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
  if (email && (email.length > 120 || !STRICT_EMAIL_RE.test(email))) {
    return "请填写有效的收票电子邮箱";
  }
  if (form.invoiceType === "SPECIAL") {
    if (!bankName || !bankAccount || !registerAddress || !registerPhone) {
      return "增值税专用发票须完整填写开户行、银行账号、注册地址和注册电话";
    }
  }
  return "";
}

function decorateProfile(x) {
  return Object.assign({}, x, {
    invoiceTypeText: ui.label("invoiceType", x.invoiceType),
    buyerKindText: ui.label("buyerKind", x.buyerKind),
    updatedText: ui.timeText(x.updatedAt),
  });
}

function supportsOnlineInvoicing(taxPolicy, sellerType) {
  if (taxPolicy && Array.isArray(taxPolicy.supportedInvoiceTypes)) {
    if (taxPolicy.supportedInvoiceTypes.length > 0) return true;
    if (sellerType !== "SELF_OPERATED") return false;
  }
  return sellerType === "SELF_OPERATED";
}

function summarizeTaxPolicy(taxPolicy, sellerType) {
  const types =
    taxPolicy && Array.isArray(taxPolicy.supportedInvoiceTypes)
      ? taxPolicy.supportedInvoiceTypes
      : sellerType === "SELF_OPERATED"
        ? ["NORMAL", "SPECIAL"]
        : [];
  const taxBasis =
    taxPolicy && taxPolicy.priceTaxInclusive === false ? "报价不含税" : "报价含税";
  if (!types.length) {
    return taxBasis + " · 暂不支持线上电子开票";
  }
  const names = [];
  if (types.indexOf("NORMAL") >= 0) names.push("增值税普票");
  if (types.indexOf("SPECIAL") >= 0) names.push("增值税专票");
  const freightCopy =
    taxPolicy && taxPolicy.freightInvoicable === false
      ? "运费不计入开票"
      : "运费可开票";
  const leadDays =
    taxPolicy && Number(taxPolicy.issueLeadDays) > 0
      ? Number(taxPolicy.issueLeadDays)
      : 7;
  return (
    taxBasis +
    " · 支持" +
    names.join("/") +
    " · " +
    freightCopy +
    " · 承诺 " +
    leadDays +
    " 个工作日内开具"
  );
}

function invoiceFields(x) {
  return {
    amountText: ui.money(x.amountCents),
    stateText: x.redAmountVerificationRequired ? "红冲金额待核" : ui.label("invoiceState", x.state),
    stateClass: invoiceStateClass(
      x.redAmountVerificationRequired ? "RED_FLUSH_PENDING_VERIFICATION" : x.state,
    ),
    invoiceTypeText: ui.label("invoiceType", x.invoiceType),
    buyerKindText: ui.label("buyerKind", x.buyerKind),
    issuerModeText: x.issuerMode === "MERCHANT_DIRECT" ? "商家直开" : "平台自营开票",
    issuedText: ui.timeText(x.issuedAt),
    redFlushedText: ui.timeText(x.redFlushedAt),
    rejectReasonText: sanitizeBuyerInvoiceReason(x.rejectReason),
    redFlushReasonText: sanitizeBuyerInvoiceReason(x.redFlushReason),
  };
}

function decorateInvoiceRecord(x) {
  return Object.assign({}, x, invoiceFields(x), {
    orderShortNo: "#" + ui.shortId(x.orderId),
    updatedText: ui.timeText(x.updatedAt),
    canResubmit: x.state === "REJECTED",
  });
}

function decorateOrderInvoice(x, order) {
  if (!x) return null;
  const refundedCents = calcOrderRefundedCents(order);
  const heldRefundCents = calcOrderHeldRefundCents(order);
  const totalCents = Number((order && order.totalCents) || 0);
  const netPaidCents = Math.max(0, totalCents - refundedCents);
  const canResubmitRedFlushed =
    x.state === "RED_FLUSHED" && !x.redAmountVerificationRequired && netPaidCents > 0 && heldRefundCents === 0;
  const fields = invoiceFields(x);
  if (x.state === "RED_FLUSHED" && !x.redAmountVerificationRequired) fields.stateText = "已红冲";
  if (canResubmitRedFlushed) fields.stateClass = "tag-orange";
  return Object.assign({}, x, fields, {
    canResubmit: x.state === "REJECTED" || canResubmitRedFlushed,
    isRedFlushedResubmit: canResubmitRedFlushed,
    netPaidText: ui.money(netPaidCents),
    refundedText: refundedCents > 0 ? ui.money(refundedCents) : "",
  });
}

function resolveSupportedInvoiceTypes(taxPolicy, sellerType) {
  if (taxPolicy && Array.isArray(taxPolicy.supportedInvoiceTypes)) {
    return taxPolicy.supportedInvoiceTypes.filter(
      (t) => t === "NORMAL" || t === "SPECIAL",
    );
  }
  return sellerType === "SELF_OPERATED" ? ["NORMAL", "SPECIAL"] : [];
}

/**
 * 标记每条常用抬头是否被当前卖家的开票策略支持。
 * @param {any[]} profiles
 * @param {string[]} supportedTypes
 */
function annotateInvoiceProfiles(profiles, supportedTypes) {
  const allowed = Array.isArray(supportedTypes) ? supportedTypes : [];
  return (profiles || []).map((p) =>
    Object.assign({}, p, {
      supported: allowed.indexOf(p && p.invoiceType) >= 0,
    }),
  );
}

/**
 * 计算订单开票资格、有效冻结税票策略、扣除不可开票运费后的可开票金额及支持的发票类型。
 * 与订单详情页保持一致：优先使用下单冻结的 `order.taxPolicySnapshot`。
 * @param {any} order
 * @param {any} shop
 * @param {any} existingInvoice
 */
function resolveOrderInvoiceEligibility(order, shop, existingInvoice) {
  const o = order || null;
  if (!o || o.paymentState !== "PAID") {
    return { eligible: false };
  }
  if (o.state === "CANCELLED" || o.state === "PAYMENT_EXCEPTION") {
    return { eligible: false };
  }
  if (existingInvoice) {
    const canReapply =
      existingInvoice.state === "REJECTED" ||
      (existingInvoice.state === "RED_FLUSHED" &&
        !existingInvoice.redAmountVerificationRequired);
    if (!canReapply) {
      return { eligible: false };
    }
  }
  const sellerType = o.sellerType || (shop && shop.sellerType) || "";
  const shopTaxPolicy = (shop && shop.taxPolicy) || null;
  const effectiveTaxPolicy = o.taxPolicySnapshot || shopTaxPolicy || null;
  if (!supportsOnlineInvoicing(effectiveTaxPolicy, sellerType)) {
    return { eligible: false };
  }
  const supportedInvoiceTypes = resolveSupportedInvoiceTypes(
    effectiveTaxPolicy,
    sellerType,
  );
  if (!supportedInvoiceTypes.length) {
    return { eligible: false };
  }
  const refundedCents = calcOrderRefundedCents(o);
  const heldRefundCents = calcOrderHeldRefundCents(o);
  if (heldRefundCents > 0) {
    return { eligible: false };
  }
  const totalCents = Math.max(0, Number(o.totalCents || 0));
  const remainingRefundableCents = Math.max(0, totalCents - refundedCents);
  const freightInvoicable = !(
    effectiveTaxPolicy && effectiveTaxPolicy.freightInvoicable === false
  );
  const freightCents = Math.max(0, Number(o.freightCents || 0));
  const freightPaid = Math.max(
    0,
    Number((o.refundBudget && o.refundBudget.freightPaid) || 0),
  );
  const unrefundedFreightCents = Math.max(0, freightCents - freightPaid);
  const excludedFreightCents = freightInvoicable ? 0 : unrefundedFreightCents;
  const netInvoiceableCents = freightInvoicable
    ? remainingRefundableCents
    : Math.max(0, remainingRefundableCents - unrefundedFreightCents);
  if (netInvoiceableCents <= 0) {
    return { eligible: false };
  }
  return {
    eligible: true,
    sellerType,
    effectiveTaxPolicy,
    freightInvoicable,
    excludedFreightCents,
    netInvoiceableCents,
    supportedInvoiceTypes,
    supportsNormal: supportedInvoiceTypes.indexOf("NORMAL") >= 0,
    supportsSpecial: supportedInvoiceTypes.indexOf("SPECIAL") >= 0,
    taxPolicySummary: summarizeTaxPolicy(effectiveTaxPolicy, sellerType),
  };
}

module.exports = {
  emptyInvoiceForm,
  invoiceStateClass,
  sanitizeBuyerInvoiceReason,
  validateInvoiceHeader,
  supportsOnlineInvoicing,
  summarizeTaxPolicy,
  resolveSupportedInvoiceTypes,
  annotateInvoiceProfiles,
  resolveOrderInvoiceEligibility,
  decorateProfile,
  decorateInvoiceRecord,
  decorateOrderInvoice,
};
