import {
  parseIsoTimestampMs,
  resolveQuoteValidity,
  type QuoteValidity,
} from "./clearanceValidity";
import type {
  BuyerAppointment,
  BuyerAppointmentLotSnapshot,
  BuyerQuote,
} from "./storefrontTypes";

export type EnrichedBuyerAppointment = BuyerAppointment & {
  _lotTitle?: string | null;
  _effectiveState?: string | null;
  _expired?: boolean | null;
  _invalidReason?: string | null;
  _actionable?: boolean | null;
  _lot?: BuyerAppointmentLotSnapshot | null;
};

export interface BuyerQuoteDisplayValidity
  extends Omit<QuoteValidity, "invalidReason"> {
  invalidReason: QuoteValidity["invalidReason"] | "OUT_OF_STOCK";
  isOutOfStock: boolean;
}

export interface BuyerAppointmentValidity {
  effectiveState: string;
  invalidReason: string | null;
  countsAsPendingAppointment: boolean;
  canCancel: boolean;
  label: string;
  tone: "orange" | "green" | "muted";
  invalidHint: string;
}

export interface BuyerInquiryStatsSummary {
  pendingQuoteCount: number;
  pendingAppointmentCount: number;
  activeInquiries: number;
}

function resolveAppointmentStateBadge(state: string): {
  label: string;
  tone: "orange" | "green" | "muted";
} {
  if (state === "ACCEPTED") return { label: "已确认接待", tone: "green" };
  if (state === "DECLINED") return { label: "已婉拒", tone: "muted" };
  if (state === "CANCELLED") return { label: "已取消", tone: "muted" };
  return { label: "待商家确认", tone: "orange" };
}

export function resolveBuyerQuoteValidity(
  quote: BuyerQuote,
  nowMs = Date.now(),
  baseResolver: (q: BuyerQuote, ts: number) => QuoteValidity = resolveQuoteValidity,
): BuyerQuoteDisplayValidity {
  const base = baseResolver(quote, nowMs);
  const rawState = String(quote.state ?? "").trim().toUpperCase();
  const rawReason = String(quote._invalidReason ?? "").trim().toUpperCase();

  if (rawState !== "CONSUMED" && rawState !== "WITHDRAWN") {
    if (rawReason === "OUT_OF_STOCK") {
      return {
        ...base,
        effectiveState: "INVALIDATED",
        invalidReason: "OUT_OF_STOCK",
        actionable: false,
        canOrder: false,
        canWithdraw: false,
        countsAsPendingInquiry: false,
        isOutOfStock: true,
        buyerBadgeLabel: "已售罄失效",
        buyerTone: "muted",
        buyerInvalidHint:
          "当前清仓批次已被抢订售罄或剩余可售库存不足，暂无法接受报价下单",
        merchantStatus: "已失效",
      };
    }
    if (
      quote._actionable === false &&
      base.effectiveState !== "EXPIRED" &&
      base.effectiveState !== "INVALIDATED"
    ) {
      return {
        ...base,
        effectiveState: "INVALIDATED",
        actionable: false,
        canOrder: false,
        canWithdraw: false,
        countsAsPendingInquiry: false,
        isOutOfStock: false,
        buyerBadgeLabel: "批次暂不可售",
        buyerTone: "muted",
        buyerInvalidHint:
          base.buyerInvalidHint ||
          "当前清仓批次库存不足或暂不可售，原议价单暂不可下单",
        merchantStatus: "已失效",
      };
    }
  }

  return {
    ...base,
    isOutOfStock: false,
  };
}

export function resolveBuyerAppointmentValidity(
  apt: EnrichedBuyerAppointment,
  nowMs = Date.now(),
): BuyerAppointmentValidity {
  const rawState = String(apt.state ?? "REQUESTED").trim().toUpperCase();
  if (rawState === "DECLINED" || rawState === "CANCELLED") {
    const st = resolveAppointmentStateBadge(rawState);
    return {
      effectiveState: rawState,
      invalidReason: null,
      countsAsPendingAppointment: false,
      canCancel: false,
      label: st.label,
      tone: st.tone,
      invalidHint: "",
    };
  }

  const serverEffective = String(apt._effectiveState ?? "")
    .trim()
    .toUpperCase();
  const serverReason = String(apt._invalidReason ?? "")
    .trim()
    .toUpperCase();
  const requestedAtMs = parseIsoTimestampMs(apt.requestedAt);
  const isTimeExpired = requestedAtMs !== null && requestedAtMs <= nowMs;

  const lot = apt._lot ?? null;
  const lotExpiresAtMs = parseIsoTimestampMs(lot?.expiresAt);
  const isLotTimeExpired = lotExpiresAtMs !== null && lotExpiresAtMs <= nowMs;
  const lotListingState = String(lot?.listingState ?? "")
    .trim()
    .toUpperCase();
  const isLotUnpublished =
    lotListingState.length > 0 && lotListingState !== "PUBLISHED";
  const isLotSoldOut =
    typeof lot?.available === "number" && lot.available <= 0;

  const isLotExpiredBeforeArrival =
    isLotTimeExpired &&
    (!isTimeExpired ||
      (lotExpiresAtMs !== null &&
        requestedAtMs !== null &&
        lotExpiresAtMs < requestedAtMs));

  if (rawState === "ACCEPTED" || rawState === "CONFIRMED") {
    if (
      serverEffective === "EXPIRED" ||
      apt._expired === true ||
      serverReason === "EXPIRED" ||
      serverReason === "LOT_EXPIRED" ||
      isTimeExpired ||
      isLotTimeExpired
    ) {
      const lotExpired =
        serverReason === "LOT_EXPIRED" ||
        (serverReason !== "EXPIRED" && isLotExpiredBeforeArrival);
      return {
        effectiveState: "EXPIRED",
        invalidReason: lotExpired
          ? "LOT_EXPIRED"
          : serverReason || "EXPIRED",
        countsAsPendingAppointment: false,
        canCancel: false,
        label: "看货已过时",
        tone: "muted",
        invalidHint: "",
      };
    }
    if (
      serverEffective === "INVALIDATED" ||
      serverReason === "LOT_UNAVAILABLE" ||
      serverReason === "OUT_OF_STOCK" ||
      isLotSoldOut ||
      isLotUnpublished
    ) {
      const outOfStock =
        serverReason === "OUT_OF_STOCK" ||
        (serverReason !== "LOT_UNAVAILABLE" && isLotSoldOut);
      return {
        effectiveState: "INVALIDATED",
        invalidReason: outOfStock ? "OUT_OF_STOCK" : "LOT_UNAVAILABLE",
        countsAsPendingAppointment: false,
        canCancel: false,
        label: outOfStock ? "批次已售罄" : "批次已下架",
        tone: "muted",
        invalidHint: outOfStock
          ? "关联清仓批次已被抢订售罄，该场预约已失效"
          : "关联清仓批次已下架，该场预约已失效",
      };
    }
    const st = resolveAppointmentStateBadge("ACCEPTED");
    return {
      effectiveState: "ACCEPTED",
      invalidReason: null,
      countsAsPendingAppointment: true,
      canCancel: true,
      label: st.label,
      tone: st.tone,
      invalidHint: "",
    };
  }

  if (
    serverEffective === "EXPIRED" ||
    apt._expired === true ||
    serverReason === "EXPIRED" ||
    serverReason === "LOT_EXPIRED" ||
    isTimeExpired ||
    isLotTimeExpired
  ) {
    const lotExpired =
      serverReason === "LOT_EXPIRED" ||
      (serverReason !== "EXPIRED" && isLotExpiredBeforeArrival);
    return {
      effectiveState: "EXPIRED",
      invalidReason: lotExpired ? "LOT_EXPIRED" : "EXPIRED",
      countsAsPendingAppointment: false,
      canCancel: false,
      label: lotExpired ? "批次已过期" : "预约已过期",
      tone: "muted",
      invalidHint: lotExpired
        ? "所属清仓批次已超过截止时间，该预约已自动失效"
        : "已超过预约到场时间，如需现场查验请重新发起预约",
    };
  }

  if (
    serverEffective === "INVALIDATED" ||
    serverReason === "LOT_UNAVAILABLE" ||
    serverReason === "OUT_OF_STOCK" ||
    isLotSoldOut ||
    isLotUnpublished ||
    apt._actionable === false
  ) {
    const outOfStock =
      serverReason === "OUT_OF_STOCK" ||
      (serverReason !== "LOT_UNAVAILABLE" && isLotSoldOut);
    return {
      effectiveState: "INVALIDATED",
      invalidReason: outOfStock ? "OUT_OF_STOCK" : "LOT_UNAVAILABLE",
      countsAsPendingAppointment: false,
      canCancel: false,
      label: outOfStock ? "批次已售罄" : "批次已下架失效",
      tone: "muted",
      invalidHint: outOfStock
        ? "关联清仓批次已被抢订售罄，该看货预约已自动失效"
        : "关联清仓批次当前已下架或暂不可售，该看货预约已自动失效",
    };
  }

  const st = resolveAppointmentStateBadge("REQUESTED");
  return {
    effectiveState: "REQUESTED",
    invalidReason: null,
    countsAsPendingAppointment: true,
    canCancel: true,
    label: st.label,
    tone: st.tone,
    invalidHint: "",
  };
}

export function summarizeBuyerInquiryStats(
  quotes: ReadonlyArray<BuyerQuote>,
  appointments: ReadonlyArray<EnrichedBuyerAppointment>,
  nowMs = Date.now(),
  resolveValidity: (
    q: BuyerQuote,
    ts: number,
  ) => Pick<QuoteValidity, "countsAsPendingInquiry"> = resolveBuyerQuoteValidity,
): BuyerInquiryStatsSummary {
  const pendingQuoteCount = quotes.filter(
    (q) => resolveValidity(q, nowMs).countsAsPendingInquiry,
  ).length;
  const pendingAppointmentCount = appointments.filter(
    (a) => resolveBuyerAppointmentValidity(a, nowMs).countsAsPendingAppointment,
  ).length;
  return {
    pendingQuoteCount,
    pendingAppointmentCount,
    activeInquiries: pendingQuoteCount + pendingAppointmentCount,
  };
}
