import {
  parseIsoTimestampMs,
  resolveQuoteValidity,
  type QuoteValidity,
} from "../../../domain/clearanceValidity";
import { shouldPreferVoucher } from "../../../domain/voucherSelection";
import type { QueryErrorInfo } from "../../../utils/queryError";
import {
  appointmentStateInfo,
  formatYuan,
  orderStatusInfo,
} from "../storefrontFormat";
import type {
  BuyerAfterSales,
  BuyerAppointment,
  BuyerOrder,
  BuyerOrderBucket,
  BuyerPayment,
  BuyerQuote,
  BuyerShipment,
  BuyerVoucher,
  InvoiceProfileItem,
  InvoiceRequestItem,
  ShopDetail,
} from "../storefrontTypes";

export type EnrichedBuyerAppointment = BuyerAppointment & {
  _lotTitle?: string | null;
  _effectiveState?: string | null;
  _expired?: boolean | null;
  _invalidReason?: string | null;
  _actionable?: boolean | null;
};

export interface BuyerQuoteDisplayValidity extends Omit<QuoteValidity, "invalidReason"> {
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

export interface BuyerCenterDatasets {
  orders: BuyerOrder[];
  shipments: BuyerShipment[];
  payments: BuyerPayment[];
  vouchers: BuyerVoucher[];
  quotes: BuyerQuote[];
  appointments: BuyerAppointment[];
  afterSales: BuyerAfterSales[];
  profiles: InvoiceProfileItem[];
  invoices: InvoiceRequestItem[];
  shopsById: Record<string, ShopDetail>;
}

export interface BuyerCenterQueryErrors {
  orders: QueryErrorInfo | null;
  quotes: QueryErrorInfo | null;
  appointments: QueryErrorInfo | null;
  afterSales: QueryErrorInfo | null;
  invoices: QueryErrorInfo | null;
  profiles: QueryErrorInfo | null;
}

export interface InvoiceModalTarget {
  order: BuyerOrder;
  existingInvoice?: InvoiceRequestItem | null;
}

export interface StandaloneInvoiceDraft {
  invoiceType: "NORMAL" | "SPECIAL";
  buyerKind: "ENTERPRISE" | "PERSONAL";
  title: string;
  taxId: string;
  email: string;
  bankName: string;
  bankAccount: string;
  registerAddress: string;
  registerPhone: string;
}

export const INITIAL_DATASETS: BuyerCenterDatasets = {
  orders: [],
  shipments: [],
  payments: [],
  vouchers: [],
  quotes: [],
  appointments: [],
  afterSales: [],
  profiles: [],
  invoices: [],
  shopsById: {},
};

export const INITIAL_QUERY_ERRORS: BuyerCenterQueryErrors = {
  orders: null,
  quotes: null,
  appointments: null,
  afterSales: null,
  invoices: null,
  profiles: null,
};

export const INITIAL_STANDALONE_INVOICE_DRAFT: StandaloneInvoiceDraft = {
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

export function storefrontToneBadgeClass(tone?: string | null): string {
  const base =
    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-caption font-semibold leading-tight";
  switch (tone) {
    case "green":
      return `${base} border-emerald-200 bg-status-success-soft text-status-success-ink`;
    case "blue":
      return `${base} border-sky-200 bg-status-info-soft text-status-info`;
    case "red":
    case "crimson":
      return `${base} border-red-200 bg-status-danger-soft text-status-danger`;
    case "orange":
      return `${base} border-amber-200 bg-status-warning-soft text-status-warning-ink`;
    default:
      return `${base} border-line bg-canvas-muted text-ink-muted`;
  }
}

export function formatSpacedCode(code: string): string {
  const clean = code.trim();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)} ${clean.slice(4)}`;
  }
  return clean;
}

export function allocationYuan(af: BuyerAfterSales): string {
  const lineSum = Object.values(af.allocation?.cents ?? {}).reduce(
    (s, n) => s + Number(n ?? 0),
    0,
  );
  const total = lineSum + Number(af.allocation?.freightCents ?? 0);
  return formatYuan(total);
}

export function buildPaymentByOrderMap(
  payments: BuyerPayment[],
): Map<string, BuyerPayment> {
  const map = new Map<string, BuyerPayment>();
  for (const p of payments) {
    const prev = map.get(p.orderId);
    if (!prev || (p.state === "SUCCEEDED" && prev.state !== "SUCCEEDED")) {
      map.set(p.orderId, p);
    }
  }
  return map;
}

export function buildLatestVoucherByOrderMap(
  payments: BuyerPayment[],
  vouchers: BuyerVoucher[],
): Map<string, BuyerVoucher> {
  const latestByPayment = new Map<string, BuyerVoucher>();
  for (const v of vouchers) {
    if (shouldPreferVoucher(v, latestByPayment.get(v.paymentId))) {
      latestByPayment.set(v.paymentId, v);
    }
  }
  const orderMap = new Map<string, BuyerVoucher>();
  for (const p of payments) {
    const matched = latestByPayment.get(p.id);
    if (matched && shouldPreferVoucher(matched, orderMap.get(p.orderId))) {
      orderMap.set(p.orderId, matched);
    }
  }
  return orderMap;
}

export type OrderBucketCounts = Record<BuyerOrderBucket, number>;

export function computeOrderBucketCounts(
  orders: BuyerOrder[],
  paymentByOrderId: Map<string, BuyerPayment>,
): OrderBucketCounts {
  const counts: OrderBucketCounts = {
    ALL: orders.length,
    PENDING_PAY: 0,
    PENDING_SHIP: 0,
    PENDING_RECEIVE: 0,
    PENDING_PICKUP: 0,
    EXCEPTION: 0,
    DONE: 0,
  };
  for (const order of orders) {
    const bucket = orderStatusInfo(order, paymentByOrderId.get(order.id)).bucket;
    counts[bucket] += 1;
  }
  return counts;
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
    const st = appointmentStateInfo(rawState);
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

  if (rawState === "ACCEPTED" || rawState === "CONFIRMED") {
    if (
      serverEffective === "EXPIRED" ||
      apt._expired === true ||
      serverReason === "EXPIRED" ||
      serverReason === "LOT_EXPIRED" ||
      isTimeExpired
    ) {
      return {
        effectiveState: "EXPIRED",
        invalidReason: serverReason || "EXPIRED",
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
      serverReason === "OUT_OF_STOCK"
    ) {
      const outOfStock = serverReason === "OUT_OF_STOCK";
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
    const st = appointmentStateInfo("ACCEPTED");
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
    isTimeExpired
  ) {
    const lotExpired = serverReason === "LOT_EXPIRED";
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
    apt._actionable === false
  ) {
    const outOfStock = serverReason === "OUT_OF_STOCK";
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

  const st = appointmentStateInfo("REQUESTED");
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
  quotes: BuyerQuote[],
  appointments: ReadonlyArray<EnrichedBuyerAppointment>,
  nowMs = Date.now(),
  resolveValidity: (
    q: BuyerQuote,
    ts: number,
  ) => Pick<QuoteValidity, "countsAsPendingInquiry"> = resolveBuyerQuoteValidity,
) {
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
