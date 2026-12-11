import {
  parseIsoTimestampMs,
  resolveQuoteValidity,
} from "../../../domain/clearanceValidity";
import {
  formatShanghaiDate,
  formatShanghaiDateTime,
  parseShanghaiInputTime,
} from "../../../domain/dateTime";
import { centsToYuanInput, parseYuanToCents } from "../../../domain/money";
import type { MerchantAppointmentItem } from "../../../queries/merchantQueries";
import type { Product, Quote } from "../../../types";
import { downloadCsvFile } from "../../../utils/csv";

export type InquiryScene = "quotes" | "appointments";
export type InquiryTab = "WAIT" | "QUOTED" | "DEAL" | "CLOSED";
export type AppointmentTab = "ALL" | "REQUESTED" | "CONFIRMED" | "DECLINED";

export type AppointmentInvalidReason =
  | "EXPIRED"
  | "LOT_EXPIRED"
  | "LOT_UNAVAILABLE"
  | "OUT_OF_STOCK";

export interface EnrichedMerchantAppointmentItem extends MerchantAppointmentItem {
  _lotTitle?: string;
  _effectiveState?: string;
  _expired?: boolean;
  _invalidReason?: string | null;
  _actionable?: boolean;
}

export interface ResolvedMerchantAppointmentMeta {
  label: string;
  tone: "orange" | "green" | "red" | "gray";
  tab: Exclude<AppointmentTab, "ALL">;
  effectiveState: string;
  invalidReason: AppointmentInvalidReason | null;
  actionable: boolean;
}

export const MAX_APPOINTMENT_REPLY_LENGTH = 1000;
export const QUOTE_REPLY_MAX_DAYS = 7;
export const DEFAULT_QUOTE_REPLY_HOURS = 72;

export const VALIDITY_PRESETS: Array<{ label: string; hours: number }> = [
  { label: "24小时", hours: 24 },
  { label: "3天", hours: 72 },
  { label: "7天", hours: 168 },
];

export const APPOINTMENT_TAB_LABELS: Readonly<Record<AppointmentTab, string>> =
  Object.freeze({
    ALL: "全部",
    REQUESTED: "待确认接待",
    CONFIRMED: "已确认接待",
    DECLINED: "已婉拒 / 已取消",
  });

export const APPOINTMENT_ACCEPT_PRESETS = [
  "已安排仓管接待，请携带身份证件准时到场",
  "现场已预留看货通道，支持通电验机与清点数量",
  "到场前 30 分钟可致电门店负责人协助指引车位",
];

export const APPOINTMENT_DECLINE_PRESETS = [
  "该时段仓库盘点，建议改约次日上午 10:00",
  "本批次正在整仓移库，建议顺延 1 个工作日到场看货",
  "所约时段接待已满，请重新提交其他时段预约",
];

export const APPOINTMENT_STATE_META: Record<
  string,
  {
    label: string;
    tone: "orange" | "green" | "red" | "gray";
    tab: Exclude<AppointmentTab, "ALL">;
  }
> = {
  REQUESTED: { label: "待确认接待", tone: "orange", tab: "REQUESTED" },
  ACCEPTED: { label: "已确认接待", tone: "green", tab: "CONFIRMED" },
  CONFIRMED: { label: "已确认接待", tone: "green", tab: "CONFIRMED" },
  DECLINED: { label: "已婉拒改期", tone: "red", tab: "DECLINED" },
  CANCELLED: { label: "已取消", tone: "gray", tab: "DECLINED" },
  EXPIRED: { label: "预约已过期", tone: "gray", tab: "DECLINED" },
  INVALIDATED: { label: "批次已失效", tone: "gray", tab: "DECLINED" },
};

function normalizeAppointmentInvalidReason(
  raw?: string | null,
): AppointmentInvalidReason | null {
  const normalized = String(raw ?? "").trim().toUpperCase();
  if (
    normalized === "EXPIRED" ||
    normalized === "LOT_EXPIRED" ||
    normalized === "LOT_UNAVAILABLE" ||
    normalized === "OUT_OF_STOCK"
  ) {
    return normalized;
  }
  return null;
}

export function resolveMerchantAppointmentMeta(
  apt: EnrichedMerchantAppointmentItem,
  nowMs: number = Date.now(),
): ResolvedMerchantAppointmentMeta {
  const rawState = String(apt.state ?? "REQUESTED").trim().toUpperCase();
  if (rawState === "ACCEPTED" || rawState === "CONFIRMED") {
    return {
      label: "已确认接待",
      tone: "green",
      tab: "CONFIRMED",
      effectiveState: rawState,
      invalidReason: null,
      actionable: false,
    };
  }
  if (rawState === "DECLINED") {
    return {
      label: "已婉拒改期",
      tone: "red",
      tab: "DECLINED",
      effectiveState: "DECLINED",
      invalidReason: null,
      actionable: false,
    };
  }
  if (rawState === "CANCELLED") {
    return {
      label: "已取消",
      tone: "gray",
      tab: "DECLINED",
      effectiveState: "CANCELLED",
      invalidReason: null,
      actionable: false,
    };
  }

  const serverEffective = String(apt._effectiveState ?? "")
    .trim()
    .toUpperCase();
  const serverReason = normalizeAppointmentInvalidReason(apt._invalidReason);
  const requestedAtMs = parseIsoTimestampMs(apt.requestedAt);
  const isTimeExpired = requestedAtMs !== null && requestedAtMs <= nowMs;

  if (
    serverEffective === "EXPIRED" ||
    apt._expired === true ||
    serverReason === "EXPIRED" ||
    serverReason === "LOT_EXPIRED" ||
    isTimeExpired
  ) {
    const reason: AppointmentInvalidReason =
      serverReason === "LOT_EXPIRED" ? "LOT_EXPIRED" : "EXPIRED";
    return {
      label: reason === "LOT_EXPIRED" ? "批次已过期" : "预约已过期",
      tone: "gray",
      tab: "DECLINED",
      effectiveState: "EXPIRED",
      invalidReason: reason,
      actionable: false,
    };
  }

  if (
    serverEffective === "INVALIDATED" ||
    serverReason === "LOT_UNAVAILABLE" ||
    serverReason === "OUT_OF_STOCK" ||
    apt._actionable === false
  ) {
    const reason: AppointmentInvalidReason =
      serverReason === "OUT_OF_STOCK" ? "OUT_OF_STOCK" : "LOT_UNAVAILABLE";
    return {
      label: reason === "OUT_OF_STOCK" ? "批次已售罄" : "批次已下架",
      tone: "gray",
      tab: "DECLINED",
      effectiveState: "INVALIDATED",
      invalidReason: reason,
      actionable: false,
    };
  }

  return {
    label: "待确认接待",
    tone: "orange",
    tab: "REQUESTED",
    effectiveState: "REQUESTED",
    invalidReason: null,
    actionable: true,
  };
}

export function formatMerchantAppointmentReply(
  apt: EnrichedMerchantAppointmentItem,
  nowMs: number = Date.now(),
): string {
  const reply = (apt.reply ?? "").trim();
  if (reply) return reply;
  const rawState = String(apt.state ?? "").trim().toUpperCase();
  if (rawState === "CANCELLED") {
    return "预约已取消";
  }
  const meta = resolveMerchantAppointmentMeta(apt, nowMs);
  if (!meta.actionable && rawState === "REQUESTED") {
    if (meta.invalidReason === "LOT_UNAVAILABLE") {
      return "清仓批次已下架，预约自动失效";
    }
    if (meta.invalidReason === "OUT_OF_STOCK") {
      return "清仓批次已售罄，预约自动失效";
    }
    if (meta.invalidReason === "LOT_EXPIRED") {
      return "清仓批次已过期，预约自动失效";
    }
    if (meta.effectiveState === "EXPIRED") {
      return "预约时间已过，未确认自动失效";
    }
  }
  if (rawState === "REQUESTED") {
    return "等待商家确认回复";
  }
  return "—";
}

export function resolveMerchantInquiryQuoteStatus(
  quote: Quote,
  nowMs: number = Date.now(),
): Quote["status"] {
  const rawState = String(quote.rawState ?? "").trim().toUpperCase();
  if (
    quote.rawState ||
    quote.effectiveState ||
    quote.invalidReason !== undefined ||
    quote.actionable !== undefined ||
    quote.expiresAtIso ||
    quote.lotExpiresAtIso
  ) {
    const validity = resolveQuoteValidity(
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
    );
    if (
      quote.actionable === false &&
      rawState !== "CONSUMED" &&
      rawState !== "WITHDRAWN" &&
      validity.effectiveState !== "EXPIRED"
    ) {
      return "已失效";
    }
    return validity.merchantStatus;
  }
  return quote.status;
}

const EXPLICIT_TZ_SUFFIX_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const PLAIN_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function computeQuoteReplyMaxExpiryMs(
  lotExpiresAtIso?: string | null,
  nowMs: number = Date.now(),
): number {
  const sevenDayMaxMs = nowMs + QUOTE_REPLY_MAX_DAYS * 86400_000 - 120_000;
  const lotExpiryMs = parseIsoTimestampMs(lotExpiresAtIso);
  if (lotExpiryMs === null) {
    return sevenDayMaxMs;
  }
  const lotMinuteFloorMs = Math.floor(lotExpiryMs / 60_000) * 60_000;
  return Math.min(sevenDayMaxMs, lotMinuteFloorMs);
}

export function computeCappedValidityPresetMs(
  hours: number,
  lotExpiresAtIso?: string | null,
  nowMs: number = Date.now(),
): number {
  const maxMs = computeQuoteReplyMaxExpiryMs(lotExpiresAtIso, nowMs);
  return Math.min(maxMs, nowMs + hours * 3600_000);
}

export function resolveCappedQuoteReplyExpiryMs(
  quote: Pick<Quote, "expires" | "expiresAtIso" | "lotExpiresAtIso">,
  nowMs: number = Date.now(),
): number {
  const maximum = computeQuoteReplyMaxExpiryMs(quote.lotExpiresAtIso, nowMs);
  const isoMs = parseIsoTimestampMs(quote.expiresAtIso);
  let candidateMs: number;
  if (typeof isoMs === "number" && Number.isFinite(isoMs)) {
    candidateMs = isoMs;
  } else {
    const rawExpires = (quote.expires ?? "").trim().replace(" ", "T");
    if (!rawExpires || rawExpires === "—") {
      candidateMs = Number.NaN;
    } else if (EXPLICIT_TZ_SUFFIX_RE.test(rawExpires)) {
      candidateMs = Date.parse(rawExpires);
    } else if (PLAIN_DATE_ONLY_RE.test(rawExpires)) {
      candidateMs = parseShanghaiInputTime(`${rawExpires}T00:00:00`);
    } else {
      candidateMs = parseShanghaiInputTime(rawExpires);
    }
  }
  if (Number.isFinite(candidateMs) && candidateMs > nowMs) {
    return Math.min(maximum, candidateMs);
  }
  return Math.min(maximum, nowMs + DEFAULT_QUOTE_REPLY_HOURS * 3600_000);
}

export const tabForQuoteStatus = (status: Quote["status"]): InquiryTab => {
  if (status === "待回复") return "WAIT";
  if (status === "已报价") return "QUOTED";
  if (
    status === "已接受" ||
    status === "已接受 · 待下单" ||
    status === "已下单成交"
  ) {
    return "DEAL";
  }
  return "CLOSED";
};

export const quoteStatusTone = (status: Quote["status"]) => {
  if (status === "待回复") return "orange";
  if (status === "已报价") return "blue";
  if (status === "已下单成交") return "green";
  if (status === "已接受" || status === "已接受 · 待下单") return "blue";
  return "gray";
};

export const quoteVisualProduct = (
  quote: Quote,
  products: ReadonlyArray<Product>,
  merchantName?: string,
): Product => {
  const matched = products.find(
    (product) =>
      product.id === quote.lotId ||
      product.title.includes(quote.product) ||
      quote.product.includes(product.title),
  );
  if (matched) return matched;
  return {
    id: quote.id,
    title: quote.product,
    mode: "clearance",
    status: "PUBLISHED",
    merchantId: quote.merchantId ?? "m-001",
    merchantName: merchantName || "当前商家",
    category: "清仓物资",
    price: quote.target,
    stock: quote.quantity,
    sold: 0,
    updatedAt: "—",
    cover: "询",
    accent: "steel",
  };
};

export const formatAppointmentTime = (iso: string): string =>
  formatShanghaiDateTime(iso) || "—";

export function computeQuoteCounts(
  resolvedQuotes: ReadonlyArray<Quote>,
): Record<InquiryTab, number> {
  return {
    WAIT: resolvedQuotes.filter((q) => tabForQuoteStatus(q.status) === "WAIT")
      .length,
    QUOTED: resolvedQuotes.filter(
      (q) => tabForQuoteStatus(q.status) === "QUOTED",
    ).length,
    DEAL: resolvedQuotes.filter((q) => tabForQuoteStatus(q.status) === "DEAL")
      .length,
    CLOSED: resolvedQuotes.filter(
      (q) => tabForQuoteStatus(q.status) === "CLOSED",
    ).length,
  };
}

export function computeAppointmentCounts(
  appointments: ReadonlyArray<EnrichedMerchantAppointmentItem>,
  nowMs: number = Date.now(),
): Record<AppointmentTab, number> {
  const res: Record<AppointmentTab, number> = {
    ALL: appointments.length,
    REQUESTED: 0,
    CONFIRMED: 0,
    DECLINED: 0,
  };
  for (const apt of appointments) {
    const meta = resolveMerchantAppointmentMeta(apt, nowMs);
    res[meta.tab] += 1;
  }
  return res;
}

export function isQuoteExpiringSoon(quote: Quote, nowMs: number): boolean {
  if (quote.status !== "已报价" && quote.status !== "待回复") return false;
  const end =
    parseIsoTimestampMs(quote.expiresAtIso) ??
    parseIsoTimestampMs(quote.expires.replace(" ", "T"));
  return end !== null && end > nowMs && end - nowMs <= 48 * 3600_000;
}

export function filterQuotes(
  resolvedQuotes: ReadonlyArray<Quote>,
  tab: InquiryTab,
  query: string,
  options?: {
    expiringOnly?: boolean;
    nowMs?: number;
  },
): Quote[] {
  const trimmed = query.trim().toLowerCase();
  const expiringOnly = Boolean(options?.expiringOnly);
  const nowMs = options?.nowMs ?? Date.now();
  return resolvedQuotes.filter((quote) => {
    if (expiringOnly) {
      if (!isQuoteExpiringSoon(quote, nowMs)) return false;
    } else if (tabForQuoteStatus(quote.status) !== tab) {
      return false;
    }
    if (
      trimmed &&
      !`${quote.id}${quote.buyer}${quote.product}${quote.message ?? ""}${quote.orderId ?? ""}`
        .toLowerCase()
        .includes(trimmed)
    ) {
      return false;
    }
    return true;
  });
}

export function filterAppointments(
  appointments: ReadonlyArray<EnrichedMerchantAppointmentItem>,
  aptTab: AppointmentTab,
  query: string,
  nowMs: number = Date.now(),
): EnrichedMerchantAppointmentItem[] {
  const trimmed = query.trim().toLowerCase();
  return appointments.filter((apt) => {
    const meta = resolveMerchantAppointmentMeta(apt, nowMs);
    if (aptTab !== "ALL" && meta.tab !== aptTab) return false;
    if (trimmed) {
      const replyText = formatMerchantAppointmentReply(apt, nowMs);
      const hay = `${apt.id}${apt.lotId}${apt.lotTitle}${apt.buyerDisplay}${apt.message}${replyText}`;
      if (!hay.toLowerCase().includes(trimmed)) return false;
    }
    return true;
  });
}

export function countExpiringSoonQuotes(
  resolvedQuotes: ReadonlyArray<Quote>,
  nowMs: number,
): number {
  return resolvedQuotes.filter((quote) => isQuoteExpiringSoon(quote, nowMs))
    .length;
}

export const exportQuotesCsv = (quotes: ReadonlyArray<Quote>) => {
  const headers = [
    "询价编号",
    "采购客户",
    "商品",
    "数量",
    "期望/报价单价",
    "状态",
    "截止时间",
  ];
  const rows = quotes.map((quote) => [
    quote.id,
    quote.buyer,
    quote.product,
    quote.quantity,
    quote.target > 0
      ? centsToYuanInput(parseYuanToCents(quote.target) ?? 0)
      : "待议价",
    quote.status,
    quote.expires,
  ]);
  downloadCsvFile(`清仓议价单-${formatShanghaiDate()}.csv`, headers, rows);
};

export const exportAppointmentsCsv = (
  items: ReadonlyArray<EnrichedMerchantAppointmentItem>,
  nowMs: number = Date.now(),
) => {
  const headers = [
    "预约编号",
    "清仓批次号",
    "清仓物资名称",
    "预约客户与电话",
    "期望看货时间",
    "预约备注",
    "接待状态",
    "商家回复",
  ];
  const rows = items.map((item) => {
    const meta = resolveMerchantAppointmentMeta(item, nowMs);
    return [
      item.id,
      item.lotId,
      item.lotTitle,
      item.buyerDisplay,
      formatAppointmentTime(item.requestedAt),
      item.message,
      meta.label,
      formatMerchantAppointmentReply(item, nowMs),
    ];
  });
  downloadCsvFile(`实地看货预约-${formatShanghaiDate()}.csv`, headers, rows);
};
