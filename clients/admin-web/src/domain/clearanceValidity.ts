import type {
  ClearanceLotResponseDTO,
  EnrichedQUOTESStaff,
} from "../generated/contracts";
import type { ProductStatus, Quote } from "../types";
import { shortCode } from "../utils/format";
import { formatShanghaiDateTime } from "./dateTime";
import { centsToYuan, centsToYuanInput, parseYuanToCents } from "./money";

export type QuoteEffectiveState =
  | "REQUESTED"
  | "ISSUED"
  | "ACCEPTED"
  | "CONSUMED"
  | "WITHDRAWN"
  | "EXPIRED"
  | "INVALIDATED";

export type QuoteInvalidReason =
  | "EXPIRED"
  | "LOT_EXPIRED"
  | "LOT_REVISED"
  | "LOT_UNAVAILABLE"
  | "OUT_OF_STOCK";

export type ClearanceLotEffectiveState = ProductStatus | "EXPIRED";

export interface QuoteValidityInput {
  state?: string | null;
  rawState?: string | null;
  expiresAt?: string | null;
  expiresAtIso?: string | null;
  lotVersion?: number | null;
  currentLotVersion?: number | null;
  lotExpiresAtIso?: string | null;
  _effectiveState?: string | null;
  effectiveState?: string | null;
  _expired?: boolean | null;
  expired?: boolean | null;
  _invalidReason?: string | null;
  invalidReason?: string | null;
  _actionable?: boolean | null;
  actionable?: boolean | null;
  _lot?: {
    version?: number | null;
    expiresAt?: string | null;
  } | null;
}

export interface QuoteValidity {
  effectiveState: QuoteEffectiveState;
  expired: boolean;
  invalidReason: QuoteInvalidReason | null;
  actionable: boolean;
  canOrder: boolean;
  canWithdraw: boolean;
  countsAsPendingInquiry: boolean;
  buyerBadgeLabel: string;
  buyerTone: "orange" | "blue" | "green" | "muted";
  buyerInvalidHint: string;
  merchantStatus: Quote["status"];
}

export interface ClearanceLotValidityInput {
  listingState?: ProductStatus | string | null;
  state?: ProductStatus | string | null;
  effectiveState?: string | null;
  _effectiveState?: string | null;
  expired?: boolean | null;
  _expired?: boolean | null;
  expiresAt?: string | null;
  expiresAtIso?: string | null;
}

export interface ClearanceLotValidity {
  effectiveState: ClearanceLotEffectiveState;
  expired: boolean;
  isOnSale: boolean;
}

export function parseIsoTimestampMs(value?: string | null): number | null {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed || trimmed === "—") return null;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeRawQuoteState(raw?: string | null): string {
  const value = String(raw ?? "").trim().toUpperCase();
  if (value === "QUOTED") return "ISSUED";
  return value;
}

function normalizeInvalidReason(raw?: string | null): QuoteInvalidReason | null {
  const value = String(raw ?? "").trim().toUpperCase();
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

function buildQuoteValidity(
  effectiveState: QuoteEffectiveState,
  expired: boolean,
  invalidReason: QuoteInvalidReason | null,
  actionable: boolean,
): QuoteValidity {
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

  let buyerBadgeLabel = "处理中";
  let buyerTone: QuoteValidity["buyerTone"] = "muted";
  let buyerInvalidHint = "";
  let merchantStatus: Quote["status"] = "已过期";

  if (effectiveState === "CONSUMED") {
    buyerBadgeLabel = "已生成订单";
    buyerTone = "green";
    merchantStatus = "已下单成交";
  } else if (effectiveState === "WITHDRAWN") {
    buyerBadgeLabel = "已撤回";
    buyerTone = "muted";
    merchantStatus = "已撤回";
  } else if (effectiveState === "EXPIRED") {
    buyerBadgeLabel =
      invalidReason === "LOT_EXPIRED" ? "批次已过期" : "报价已过期";
    buyerTone = "muted";
    buyerInvalidHint =
      invalidReason === "LOT_EXPIRED"
        ? "所属清仓批次已超过截止时间，该议价单已失效"
        : "该议价单已超过报价有效期，如需采购请重新发起议价";
    merchantStatus = "已过期";
  } else if (effectiveState === "INVALIDATED") {
    buyerBadgeLabel =
      invalidReason === "LOT_REVISED"
        ? "批次已修订失效"
        : invalidReason === "OUT_OF_STOCK"
          ? "批次已售罄失效"
          : "批次已下架失效";
    buyerTone = "muted";
    buyerInvalidHint =
      invalidReason === "LOT_REVISED"
        ? "清仓批次已修订改价，原议价单已失效，如需采购请重新发起议价"
        : invalidReason === "OUT_OF_STOCK"
          ? "清仓批次当前已售罄，原议价单已失效"
          : "清仓批次当前已下架或暂不可售，原议价单暂不可使用";
    merchantStatus = "已失效";
  } else if (effectiveState === "ISSUED") {
    buyerBadgeLabel = "商家已报价";
    buyerTone = "orange";
    merchantStatus = "已报价";
  } else if (effectiveState === "ACCEPTED") {
    buyerBadgeLabel = "已确认待下单";
    buyerTone = "blue";
    merchantStatus = "已接受 · 待下单";
  } else if (effectiveState === "REQUESTED") {
    buyerBadgeLabel = "待商家报价";
    buyerTone = "blue";
    merchantStatus = "待回复";
  }

  return {
    effectiveState,
    expired,
    invalidReason,
    actionable,
    canOrder,
    canWithdraw,
    countsAsPendingInquiry,
    buyerBadgeLabel,
    buyerTone,
    buyerInvalidHint,
    merchantStatus,
  };
}

/**
 * Single source of truth for clearance quotation validity across Web buyer, merchant, and platform views.
 * Combines server-derived projection fields (`_effectiveState`, `_expired`, `_invalidReason`, `_actionable`)
 * with reactive client clock checks (`expiresAt <= nowMs`, `_lot.expiresAt <= nowMs`, `lotVersion !== _lot.version`).
 */
export function resolveQuoteValidity(
  input: QuoteValidityInput,
  nowMs: number = Date.now(),
): QuoteValidity {
  const rawState = normalizeRawQuoteState(input.rawState ?? input.state);
  if (rawState === "CONSUMED") {
    return buildQuoteValidity("CONSUMED", false, null, false);
  }
  if (rawState === "WITHDRAWN") {
    return buildQuoteValidity("WITHDRAWN", false, null, false);
  }

  const serverEffective = normalizeRawQuoteState(
    input._effectiveState ?? input.effectiveState,
  );
  const serverReason = normalizeInvalidReason(
    input._invalidReason ?? input.invalidReason,
  );
  const serverExpired = input._expired === true || input.expired === true;
  const serverActionable = input._actionable ?? input.actionable;

  // 1. Honor server-authoritative expiry/invalidation first
  if (serverEffective === "EXPIRED" || serverExpired) {
    return buildQuoteValidity(
      "EXPIRED",
      true,
      serverReason ?? "EXPIRED",
      false,
    );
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
      serverReason ?? "LOT_UNAVAILABLE",
      false,
    );
  }

  // 2. Reactive client clock & version check (prevents stale UI between page reloads)
  const quoteExpiryMs = parseIsoTimestampMs(
    input.expiresAtIso ?? input.expiresAt,
  );
  if (
    quoteExpiryMs !== null &&
    quoteExpiryMs <= nowMs &&
    (rawState === "ISSUED" || rawState === "ACCEPTED" || rawState === "EXPIRED")
  ) {
    return buildQuoteValidity("EXPIRED", true, "EXPIRED", false);
  }

  const lotExpiryMs = parseIsoTimestampMs(
    input.lotExpiresAtIso ?? input._lot?.expiresAt,
  );
  if (lotExpiryMs !== null && lotExpiryMs <= nowMs) {
    return buildQuoteValidity("EXPIRED", true, "LOT_EXPIRED", false);
  }

  const currentLotVersion = input.currentLotVersion ?? input._lot?.version;
  if (
    typeof input.lotVersion === "number" &&
    typeof currentLotVersion === "number" &&
    input.lotVersion !== currentLotVersion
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
      serverReason ?? "LOT_UNAVAILABLE",
      false,
    );
  }

  const activeState: QuoteEffectiveState =
    rawState === "ISSUED"
      ? "ISSUED"
      : rawState === "ACCEPTED"
        ? "ACCEPTED"
        : "REQUESTED";
  const actionable = serverActionable !== false;
  return buildQuoteValidity(activeState, false, null, actionable);
}

/**
 * Resolves a merchant/platform Quote view object's live status, preserving mock/non-ISO quotes cleanly.
 */
export function resolveMerchantQuoteStatus(
  quote: Quote,
  nowMs: number = Date.now(),
): Quote["status"] {
  if (
    quote.rawState ||
    quote.effectiveState ||
    quote.invalidReason !== undefined ||
    quote.expiresAtIso ||
    quote.lotExpiresAtIso
  ) {
    return resolveQuoteValidity(
      {
        rawState: quote.rawState,
        effectiveState: quote.effectiveState,
        invalidReason: quote.invalidReason,
        expired: quote.expired,
        actionable: quote.actionable,
        expiresAtIso: quote.expiresAtIso,
        lotVersion: quote.lotVersion,
        currentLotVersion: quote.currentLotVersion,
        lotExpiresAtIso: quote.lotExpiresAtIso,
      },
      nowMs,
    ).merchantStatus;
  }
  return quote.status;
}

/**
 * Single source of truth for clearance lot effective listing state.
 * Keeps persisted `listingState` intact for backend mutations (suspend/revise),
 * while surfacing `EXPIRED` when a `PUBLISHED` lot has passed `expiresAt`.
 */
export function resolveClearanceLotState(
  input: ClearanceLotValidityInput,
  nowMs: number = Date.now(),
): ClearanceLotValidity {
  const rawListing = String(input.listingState ?? input.state ?? "SUSPENDED")
    .trim()
    .toUpperCase() as ProductStatus;
  const serverEffective = String(
    input._effectiveState ?? input.effectiveState ?? "",
  )
    .trim()
    .toUpperCase();
  const expiryMs = parseIsoTimestampMs(input.expiresAtIso ?? input.expiresAt);
  const expired =
    input._expired === true ||
    input.expired === true ||
    serverEffective === "EXPIRED" ||
    (expiryMs !== null && expiryMs <= nowMs);

  const effectiveState: ClearanceLotEffectiveState =
    rawListing === "PUBLISHED" && expired ? "EXPIRED" : rawListing;

  return {
    effectiveState,
    expired,
    isOnSale: effectiveState === "PUBLISHED",
  };
}

/**
 * Computes the milliseconds until the earliest upcoming expiry among active records,
 * so UI components can schedule a single precision timeout without polling intervals.
 */
export function nextExpiryDelayMs(
  isoTimestamps: ReadonlyArray<string | null | undefined>,
  nowMs: number = Date.now(),
  maxDelayMs = 60 * 60 * 1000,
): number | null {
  let earliest: number | null = null;
  for (const iso of isoTimestamps) {
    const ts = parseIsoTimestampMs(iso);
    if (ts === null || ts <= nowMs) continue;
    const delay = ts - nowMs + 250;
    if (earliest === null || delay < earliest) {
      earliest = delay;
    }
  }
  return earliest === null ? null : Math.min(earliest, maxDelayMs);
}

export function formatQuoteSummary(
  raw: EnrichedQUOTESStaff & { createdAt?: string | null },
  lot?: (ClearanceLotResponseDTO & { publicLocation?: string }) | null,
): Quote {
  const resolvedLot:
    | (ClearanceLotResponseDTO & { publicLocation?: string })
    | undefined
    | null = lot ?? raw._lot;
  const quantity = raw.quantity ?? 0;
  const ownerId = raw.ownerId ?? "";
  const enrichedTitle = (raw._lotTitle ?? "").trim();
  const enrichedUnit = (raw._lotUnit ?? "").trim();
  const rawState = raw.state ?? "";
  const expiresAtIso = raw.expiresAt || undefined;
  const lotVersion =
    typeof raw.lotVersion === "number" ? raw.lotVersion : undefined;
  const currentLotVersion =
    typeof resolvedLot?.version === "number" ? resolvedLot.version : undefined;
  const lotExpiresAtIso = resolvedLot?.expiresAt || undefined;
  const validity = resolveQuoteValidity({
    state: rawState,
    expiresAt: expiresAtIso,
    lotVersion,
    currentLotVersion,
    lotExpiresAtIso,
    _effectiveState: raw._effectiveState,
    _expired: raw._expired,
    _invalidReason: raw._invalidReason,
    _actionable: raw._actionable,
  });
  return {
    id: raw.id ?? "",
    buyer: ownerId ? `采购商 #${shortCode(ownerId, 6)}` : "采购客户",
    buyerId: ownerId,
    product: enrichedTitle || (resolvedLot?.title ?? "清仓商品批次"),
    quantity,
    target: quantity > 0 ? centsToYuan(raw.goodsTotalCents) / quantity : 0,
    goodsTotalCents:
      typeof raw.goodsTotalCents === "number" ? raw.goodsTotalCents : undefined,
    status: validity.merchantStatus,
    expires: expiresAtIso ? formatShanghaiDateTime(expiresAtIso) : "—",
    expiresAtIso,
    rawState,
    effectiveState: validity.effectiveState,
    invalidReason: validity.invalidReason,
    expired: validity.expired,
    actionable: validity.actionable,
    lotVersion,
    currentLotVersion,
    lotExpiresAtIso,
    lotId: raw.lotId ?? "",
    orderId: raw.orderId?.trim() || null,
    merchantId: raw.merchantId ?? "",
    version: raw.version ?? 0,
    saleMode: raw.saleMode ?? "",
    message: raw.message ?? "",
    unit: enrichedUnit || (resolvedLot?.assets?.[0]?.unit ?? "件"),
    region:
      resolvedLot?.disclosure?.publicLocation ??
      resolvedLot?.publicLocation ??
      "仓配直发 / 门店自提",
    createdAt: formatShanghaiDateTime(raw.createdAt ?? "") || "近期提交",
    expectedDelivery: "报价确认后安排交接",
  };
}

const QUOTE_UNIT_PRICE_TWO_DECIMALS_RE = /^\d+(?:\.\d{1,2})?$/;

export type QuoteUnitPriceValidationResult =
  | {
      ok: true;
      unitPriceCents: number;
      goodsCents: number;
      normalizedUnitPrice: string;
    }
  | {
      ok: false;
      error: string;
    };

export function validateQuoteUnitPrice(
  rawInput: string | number | null | undefined,
  quantity: number,
): QuoteUnitPriceValidationResult {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    return { ok: false, error: "询价数量无效" };
  }
  const text = String(rawInput ?? "").trim();
  if (!text || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) {
    return { ok: false, error: "请填写有效的含税单价" };
  }
  const numeric = Number(text);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return { ok: false, error: "请填写有效的含税单价" };
  }
  if (numeric < 0.01) {
    return { ok: false, error: "含税单价不能低于 ¥0.01" };
  }
  const unsigned = text.replace(/^\+/, "");
  const normalizedText = unsigned.startsWith(".") ? `0${unsigned}` : unsigned;
  if (!QUOTE_UNIT_PRICE_TWO_DECIMALS_RE.test(normalizedText)) {
    return { ok: false, error: "含税单价最多支持 2 位小数" };
  }
  const unitPriceCents = parseYuanToCents(normalizedText);
  if (unitPriceCents === null || unitPriceCents < 1) {
    return { ok: false, error: "含税单价不能低于 ¥0.01" };
  }
  const goodsCents = unitPriceCents * quantity;
  if (!Number.isSafeInteger(goodsCents) || goodsCents < quantity) {
    return { ok: false, error: "报价金额超出有效范围，请核对单价" };
  }
  return {
    ok: true,
    unitPriceCents,
    goodsCents,
    normalizedUnitPrice: centsToYuanInput(unitPriceCents),
  };
}
