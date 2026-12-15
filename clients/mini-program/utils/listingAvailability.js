// @ts-check
/**
 * Shared listing availability classifier and three-state commercial disclosure
 * builder for the WeChat mini-program.
 * Mirrors `clients/admin-web/src/domain/listingAvailability.ts` (Issue #154 / #192).
 */
const { money } = require("./format");

const LISTING_UNAVAILABLE_CODES = new Set([
  "LISTING_NOT_PUBLISHED",
  "NOT_FOUND",
  "MERCHANT_NOT_ACTIVE",
  "INVALID_LISTING_STATE",
  "LISTING_EXPIRED",
]);

/**
 * @param {unknown} cause
 * @returns {string}
 */
function extractErrorCode(cause) {
  if (!cause || typeof cause !== "object") return "";
  const raw = /** @type {{ code?: unknown }} */ (cause).code;
  return typeof raw === "string" ? raw.trim() : "";
}

/**
 * @param {unknown} cause
 * @returns {number | null}
 */
function extractErrorStatus(cause) {
  if (!cause || typeof cause !== "object") return null;
  const raw = /** @type {{ status?: unknown }} */ (cause).status;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

/**
 * Identifies authoritative server rejections indicating a listing is no longer
 * published, no longer exists, has expired, or belongs to a suspended merchant.
 * Transient network or 5xx errors MUST return false.
 *
 * @param {unknown} cause
 * @returns {boolean}
 */
function isListingUnavailableError(cause) {
  const code = extractErrorCode(cause);
  if (code && LISTING_UNAVAILABLE_CODES.has(code)) {
    return true;
  }
  const status = extractErrorStatus(cause);
  return status === 404;
}

/**
 * Checks whether an explicitly populated listing payload indicates a non-sale
 * lifecycle status (e.g. SUSPENDED / UNPUBLISHED / DRAFT / CLOSED / EXPIRED).
 * Public catalog payloads that omit lifecycle status fields return false.
 *
 * @param {unknown} listing
 * @returns {boolean}
 */
function isListingStatusUnavailable(listing) {
  if (!listing || typeof listing !== "object") return false;
  const record = /** @type {{ state?: unknown, listingState?: unknown, status?: unknown, published?: unknown }} */ (
    listing
  );
  if (record.published === false) return true;
  const rawState = record.state || record.listingState || record.status;
  if (typeof rawState === "string" && rawState.trim()) {
    const normalized = rawState.trim().toUpperCase();
    if (
      normalized !== "PUBLISHED" &&
      normalized !== "ON_SALE" &&
      normalized !== "ACTIVE"
    ) {
      return true;
    }
  }
  return false;
}

/**
 * @param {unknown} cause
 * @returns {string}
 */
function resolveListingUnavailableMessage(cause) {
  const code = extractErrorCode(cause);
  const status = extractErrorStatus(cause);
  if (code === "NOT_FOUND" || status === 404) {
    return "该商品已下架或不存在，暂不可购买";
  }
  if (code === "MERCHANT_NOT_ACTIVE") {
    return "该商品所属店铺已暂停营业，暂不可购买";
  }
  if (code === "LISTING_EXPIRED") {
    return "该清仓批次已过期，暂不可购买";
  }
  return "商品尚未上架或已下架，暂不可购买";
}

/**
 * Three-state commercial disclosure builder (Issue #192 invariant):
 * 1. Unknown (`!sellerType` or `hasValidItems === false`) -> returns `null` so
 *    WXML omits the disclosure card instead of fabricating a third-party
 *    merchant ("认证入驻商家（商家直收）") for failed/unpublished self-operated listings.
 * 2. Self-operated (`sellerType === "SELF_OPERATED"`) -> platform self-operated
 *    seller, fulfillment, and online VAT invoice terms.
 * 3. Third-party merchant (other non-empty `sellerType`) -> merchant direct
 *    collection ("商家直收"), fulfillment, and merchant invoice terms.
 *
 * @param {{
 *   sellerType?: string | null,
 *   shopLegalName?: string | null,
 *   shopName?: string | null,
 *   fulfillmentModes?: ReadonlyArray<string | null | undefined> | null,
 *   method?: string | null,
 *   quote?: {
 *     freightCents?: number | null,
 *     freightMode?: string | null,
 *     freightSettlement?: string | null,
 *     freightPendingConfirmation?: boolean,
 *   } | null,
 *   hasValidItems?: boolean,
 * } | null | undefined} opts
 * @returns {{
 *   sellerSubject: string,
 *   fulfillmentSubject: string,
 *   freightRule: string,
 *   invoiceRule: string,
 * } | null}
 */
function buildDisclosureView(opts) {
  if (!opts || opts.hasValidItems === false) return null;
  const sellerType =
    typeof opts.sellerType === "string" ? opts.sellerType.trim() : "";
  if (!sellerType) return null;

  const legalName =
    typeof opts.shopLegalName === "string" ? opts.shopLegalName.trim() : "";
  const shopName =
    typeof opts.shopName === "string" ? opts.shopName.trim() : "";
  const modes = Array.isArray(opts.fulfillmentModes)
    ? opts.fulfillmentModes
    : [];
  const method = opts.method || "SHIP";
  const quote = opts.quote || null;
  const isSelfOperated = sellerType === "SELF_OPERATED";
  const displayEntity = legalName || shopName || "入驻商家";

  const sellerSubject = isSelfOperated
    ? legalName
      ? "平台自营（" + legalName + "）"
      : "平台自营"
    : displayEntity + "（商家直收）";

  const hasDropship = modes.includes("SUPPLIER_DROPSHIP");
  const hasWarehouse =
    modes.includes("COMPANY_WAREHOUSE") ||
    modes.some((m) => Boolean(m) && m !== "SUPPLIER_DROPSHIP" && m !== "PICKUP");
  let fulfillmentSubject = isSelfOperated ? "平台自营发货" : "商家直发";
  if (method === "PICKUP") {
    fulfillmentSubject = "门店自提";
  } else if (hasWarehouse && hasDropship) {
    fulfillmentSubject = "多仓分包裹发货";
  } else if (hasDropship) {
    fulfillmentSubject = "厂家直发";
  }

  let freightRule = "按收货地区计费";
  if (quote) {
    if (
      quote.freightPendingConfirmation ||
      quote.freightMode === "NEGOTIATED_FREIGHT"
    ) {
      freightRule = "大宗协商运费（下单锁库待商家核价）";
    } else if (
      quote.freightSettlement === "MIXED" ||
      quote.freightMode === "MIXED"
    ) {
      freightRule =
        "组合运费：线上预付 ¥" +
        money(quote.freightCents) +
        " + 部分商品专线到付";
    } else if (
      quote.freightSettlement === "COLLECT_ON_DELIVERY" ||
      quote.freightMode === "FREIGHT_COLLECT"
    ) {
      freightRule = "专线运费到付（线下付给物流商，非包邮）";
    } else {
      freightRule =
        Number(quote.freightCents || 0) === 0
          ? "免运费"
          : "¥" + money(quote.freightCents);
    }
  } else if (method === "PICKUP") {
    freightRule = "免运费";
  }

  const invoiceRule = isSelfOperated
    ? "支持在线开具电子普票 / 专票"
    : "由卖家开票，请联系商家";

  return {
    sellerSubject,
    fulfillmentSubject,
    freightRule,
    invoiceRule,
  };
}

module.exports = {
  LISTING_UNAVAILABLE_CODES,
  isListingUnavailableError,
  isListingStatusUnavailable,
  resolveListingUnavailableMessage,
  buildDisclosureView,
};
