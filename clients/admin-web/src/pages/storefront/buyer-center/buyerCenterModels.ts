import { resolveQuoteValidity } from "../../../domain/clearanceValidity";
import { shouldPreferVoucher } from "../../../domain/voucherSelection";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import { formatYuan, orderStatusInfo } from "../storefrontFormat";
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

/**
 * 统一买家首页与买家中心侧栏「议价与看货」待处理计数（Issue #336）：
 * 计入全部可处理议价单（REQUESTED / ISSUED / ACCEPTED）与待处理预约（REQUESTED / ACCEPTED）。
 */
export function summarizeBuyerInquiryStats(
  quotes: BuyerQuote[],
  appointments: BuyerAppointment[],
  nowMs = Date.now(),
  resolveValidity = resolveQuoteValidity,
) {
  const pendingQuoteCount = quotes.filter(
    (q) => resolveValidity(q, nowMs).countsAsPendingInquiry,
  ).length;
  const pendingAppointmentCount = appointments.filter(
    (a) => a.state === "REQUESTED" || a.state === "ACCEPTED",
  ).length;
  return {
    pendingQuoteCount,
    pendingAppointmentCount,
    activeInquiries: pendingQuoteCount + pendingAppointmentCount,
  };
}
