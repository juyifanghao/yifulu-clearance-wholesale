// @ts-check
/**
 * Shared clearance quotation validity & checkout fallback logic for WeChat mini-program.
 * Mirrors `clients/admin-web/src/domain/clearanceValidity.ts` and `checkoutQuoteFallback.ts`.
 */

const NEGOTIATED_QUOTE_INVALID_CODES = new Set([
  "QUOTE_EXPIRED_OR_UNAVAILABLE",
  "QUOTE_SCOPE_MISMATCH",
  "QUOTE_ALREADY_USED",
  "QUOTE_NOT_OWNED",
  "INVALID_QUOTE_BINDING",
]);

/**
 * @param {string | null | undefined} value
 * @returns {number | null}
 */
function parseIsoTimestampMs(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed || trimmed === "—") return null;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * @param {string | null | undefined} raw
 * @returns {string}
 */
function normalizeRawQuoteState(raw) {
  const value = String(raw || "").trim().toUpperCase();
  if (value === "QUOTED") return "ISSUED";
  return value;
}

/**
 * @param {string | null | undefined} raw
 * @returns {string | null}
 */
function normalizeInvalidReason(raw) {
  const value = String(raw || "").trim().toUpperCase();
  if (
    value === "EXPIRED" ||
    value === "LOT_EXPIRED" ||
    value === "LOT_REVISED" ||
    value === "LOT_UNAVAILABLE" ||
    value === "OUT_OF_STOCK"
  ) {
    return value;
  }
  return null;
}

/**
 * @param {string} effectiveState
 * @param {boolean} expired
 * @param {string | null} invalidReason
 * @param {boolean} actionable
 */
function buildQuoteValidity(effectiveState, expired, invalidReason, actionable) {
  const canOrder =
    actionable &&
    (effectiveState === "ISSUED" || effectiveState === "ACCEPTED");
  const canWithdraw =
    actionable &&
    (effectiveState === "REQUESTED" || effectiveState === "ISSUED");
  const countsAsPendingInquiry =
    actionable &&
    (effectiveState === "REQUESTED" ||
      effectiveState === "ISSUED" ||
      effectiveState === "ACCEPTED");

  let stateText = "处理中";
  let stateTone = "muted";
  let invalidHint = "";

  if (effectiveState === "CONSUMED") {
    stateText = "已下单";
    stateTone = "done";
  } else if (effectiveState === "WITHDRAWN") {
    stateText = "已撤回";
    stateTone = "muted";
  } else if (effectiveState === "EXPIRED") {
    stateText = invalidReason === "LOT_EXPIRED" ? "批次已过期" : "报价已过期";
    stateTone = "muted";
    invalidHint =
      invalidReason === "LOT_EXPIRED"
        ? "所属清仓批次已超过截止时间，该议价单已失效"
        : "该议价单已超过报价有效期，如需采购请重新发起议价";
  } else if (effectiveState === "INVALIDATED") {
    stateText =
      invalidReason === "LOT_REVISED"
        ? "批次已修订失效"
        : invalidReason === "OUT_OF_STOCK"
          ? "批次已售罄失效"
          : "批次已下架失效";
    stateTone = "muted";
    invalidHint =
      invalidReason === "LOT_REVISED"
        ? "清仓批次已修订改价，原议价单已失效，如需采购请重新发起议价"
        : invalidReason === "OUT_OF_STOCK"
          ? "清仓批次当前已售罄，原议价单已失效"
          : "清仓批次当前已下架或暂不可售，原议价单暂不可使用";
  } else if (effectiveState === "ISSUED") {
    stateText = "商家已报价";
    stateTone = "active";
  } else if (effectiveState === "ACCEPTED") {
    stateText = "已确认报价";
    stateTone = "active";
  } else if (effectiveState === "REQUESTED") {
    stateText = "待商家报价";
    stateTone = "active";
  }

  return {
    effectiveState,
    expired,
    invalidReason,
    actionable,
    canOrder,
    canWithdraw,
    countsAsPendingInquiry,
    canAcceptAndBuy: actionable && effectiveState === "ISSUED",
    canBuy: actionable && effectiveState === "ACCEPTED",
    stateText,
    stateTone,
    invalidHint,
  };
}

/**
 * @param {Record<string, any> | null | undefined} input
 * @param {number} [nowMs]
 */
function resolveQuoteValidity(input, nowMs) {
  const now = typeof nowMs === "number" ? nowMs : Date.now();
  const q = input || {};
  const rawState = normalizeRawQuoteState(q.state);
  if (rawState === "CONSUMED") {
    return buildQuoteValidity("CONSUMED", false, null, false);
  }
  if (rawState === "WITHDRAWN") {
    return buildQuoteValidity("WITHDRAWN", false, null, false);
  }

  const serverEffective = normalizeRawQuoteState(q._effectiveState);
  const serverReason = normalizeInvalidReason(q._invalidReason);
  const serverExpired = q._expired === true;

  if (serverEffective === "EXPIRED" || serverExpired) {
    return buildQuoteValidity("EXPIRED", true, serverReason || "EXPIRED", false);
  }
  if (
    serverEffective === "INVALIDATED" ||
    serverReason === "LOT_REVISED" ||
    serverReason === "LOT_UNAVAILABLE" ||
    serverReason === "OUT_OF_STOCK"
  ) {
    return buildQuoteValidity(
      "INVALIDATED",
      false,
      serverReason || "LOT_UNAVAILABLE",
      false,
    );
  }

  const quoteExpiryMs = parseIsoTimestampMs(q.expiresAt);
  if (
    quoteExpiryMs !== null &&
    quoteExpiryMs <= now &&
    (rawState === "ISSUED" || rawState === "ACCEPTED" || rawState === "EXPIRED")
  ) {
    return buildQuoteValidity("EXPIRED", true, "EXPIRED", false);
  }

  const lot = q._lot && typeof q._lot === "object" ? q._lot : null;
  const lotExpiryMs = parseIsoTimestampMs(lot && lot.expiresAt);
  if (lotExpiryMs !== null && lotExpiryMs <= now) {
    return buildQuoteValidity("EXPIRED", true, "LOT_EXPIRED", false);
  }

  if (
    typeof q.lotVersion === "number" &&
    lot &&
    typeof lot.version === "number" &&
    q.lotVersion !== lot.version
  ) {
    return buildQuoteValidity("INVALIDATED", false, "LOT_REVISED", false);
  }

  if (rawState === "EXPIRED") {
    return buildQuoteValidity("EXPIRED", true, "EXPIRED", false);
  }
  if (rawState === "INVALIDATED") {
    return buildQuoteValidity(
      "INVALIDATED",
      false,
      serverReason || "LOT_UNAVAILABLE",
      false,
    );
  }

  const activeState =
    rawState === "ISSUED"
      ? "ISSUED"
      : rawState === "ACCEPTED"
        ? "ACCEPTED"
        : "REQUESTED";
  return buildQuoteValidity(activeState, false, null, q._actionable !== false);
}

const DEFAULT_MAX_EXPIRY_DELAY_MS = 60 * 60 * 1000;

/**
 * Computes milliseconds until the earliest upcoming expiry timestamp,
 * capped at `maxDelayMs` (default 1 hour) for multi-hop precision wakeups.
 * @param {ReadonlyArray<string | null | undefined>} isoTimestamps
 * @param {number} [nowMs]
 * @param {number} [maxDelayMs]
 * @returns {number | null}
 */
function nextExpiryDelayMs(isoTimestamps, nowMs, maxDelayMs) {
  const now = typeof nowMs === "number" ? nowMs : Date.now();
  const cap =
    typeof maxDelayMs === "number" && maxDelayMs > 0
      ? maxDelayMs
      : DEFAULT_MAX_EXPIRY_DELAY_MS;
  /** @type {number | null} */
  let earliest = null;
  for (const iso of isoTimestamps || []) {
    const ts = parseIsoTimestampMs(iso);
    if (ts === null || ts <= now) continue;
    const delay = ts - now + 250;
    if (earliest === null || delay < earliest) {
      earliest = delay;
    }
  }
  return earliest === null ? null : Math.min(earliest, cap);
}

/**
 * @param {string | null | undefined} code
 * @returns {boolean}
 */
function isNegotiatedQuoteInvalidCode(code) {
  return Boolean(code && NEGOTIATED_QUOTE_INVALID_CODES.has(code));
}

module.exports = {
  NEGOTIATED_QUOTE_INVALID_CODES,
  isNegotiatedQuoteInvalidCode,
  parseIsoTimestampMs,
  resolveQuoteValidity,
  nextExpiryDelayMs,
};
