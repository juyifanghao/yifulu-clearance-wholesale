import { resolveFinanceMerchantSearchName } from "../../domain/financeMerchant";
import { shouldPreferVoucher } from "../../domain/voucherSelection";
import type {
  DashboardSummary,
  HealthStatus,
  Order,
  PlatformInvoiceItem,
  PlatformPaymentItem,
  PlatformReconciliationItem,
  PlatformRefundItem,
  PlatformVoucherItem,
  WechatShippingSyncItem,
} from "../../types";

export type FinanceTab =
  | "payments"
  | "refunds"
  | "reconciliation"
  | "invoices"
  | "wechatShipping";

export interface FinanceDatasetState {
  overview: DashboardSummary | null;
  health: HealthStatus | null;
  payments: PlatformPaymentItem[];
  vouchers: PlatformVoucherItem[];
  refunds: PlatformRefundItem[];
  reconciliations: PlatformReconciliationItem[];
  invoices: PlatformInvoiceItem[];
  wechatShippings: WechatShippingSyncItem[];
  remoteOrderStates: Record<string, string>;
  nextCursors: Partial<Record<FinanceTab, string | null>>;
}

export interface FinanceTotalsSummary {
  pendingPayments?: number;
  pendingRefunds?: number;
  pendingInvoices?: number;
  pendingRedFlushVerifications?: number;
  reconciliationMismatches?: number;
  confirmedPaymentCents?: number;
  refundedCents?: number;
  netPaidCents?: number;
}

export const createInitialFinanceDataset = (): FinanceDatasetState => ({
  overview: null,
  health: null,
  payments: [],
  vouchers: [],
  refunds: [],
  reconciliations: [],
  invoices: [],
  wechatShippings: [],
  remoteOrderStates: {},
  nextCursors: {},
});

export function buildOrderStateById(
  orders: Order[],
  remoteOrderStates: Record<string, string>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const o of orders) if (o.id && o.state) map.set(o.id, o.state);
  for (const [oid, st] of Object.entries(remoteOrderStates)) map.set(oid, st);
  return map;
}

export function buildLateRefundByOrderId(
  refunds: PlatformRefundItem[],
): Map<string, PlatformRefundItem> {
  const map = new Map<string, PlatformRefundItem>();
  for (const r of refunds) {
    if (
      !r.afterSalesId &&
      r.id.startsWith("late_") &&
      (map.get(r.orderId)?.state === "CANCELLED" ||
        r.state !== "CANCELLED" ||
        !map.has(r.orderId))
    ) {
      map.set(r.orderId, r);
    }
  }
  return map;
}

export function buildLatestVoucherByPayment(
  vouchers: PlatformVoucherItem[],
): Map<string, PlatformVoucherItem> {
  const map = new Map<string, PlatformVoucherItem>();
  for (const v of vouchers) {
    if (shouldPreferVoucher(v, map.get(v.paymentId))) {
      map.set(v.paymentId, v);
    }
  }
  return map;
}

export function computeFinanceTotals(
  overview: DashboardSummary | null,
): FinanceTotalsSummary | null {
  return overview;
}

export function filterFinanceViews({
  payments,
  refunds,
  reconciliations,
  invoices,
  wechatShippings,
  paymentById,
  merchantNames,
  query,
  channelFilter,
}: {
  payments: PlatformPaymentItem[];
  refunds: PlatformRefundItem[];
  reconciliations: PlatformReconciliationItem[];
  invoices: PlatformInvoiceItem[];
  wechatShippings: WechatShippingSyncItem[];
  paymentById: Map<string, PlatformPaymentItem>;
  merchantNames: Map<string, string>;
  query: string;
  channelFilter: string;
}) {
  const qLower = query.trim().toLowerCase();
  const visiblePayments = payments.filter((p) => {
    if (channelFilter !== "全部渠道" && p.channel !== channelFilter) return false;
    if (!qLower) return true;
    const mName = resolveFinanceMerchantSearchName(p, merchantNames);
    return `${p.id}${p.orderId}${p.merchantId}${mName}${p.payeeRef}${p.providerTradeNo ?? ""}`
      .toLowerCase()
      .includes(qLower);
  });

  const visibleRefunds = refunds.filter((r) => {
    const ch = paymentById.get(r.paymentId)?.channel ?? "";
    if (channelFilter !== "全部渠道" && ch !== channelFilter) return false;
    if (!qLower) return true;
    const mName = resolveFinanceMerchantSearchName(r, merchantNames);
    return `${r.id}${r.orderId}${r.paymentId}${r.afterSalesId ?? ""}${r.merchantId}${mName}${r.providerRefundNo ?? ""}${r.requestedBy ?? ""}${r.authorizedBy ?? ""}`
      .toLowerCase()
      .includes(qLower);
  });

  const visibleReconciliations = !qLower
    ? reconciliations
    : reconciliations.filter((rec) =>
        [
          rec.id,
          rec.merchantId,
          resolveFinanceMerchantSearchName(rec, merchantNames),
          rec.sourceReference,
          rec.payeeRef ?? "",
        ]
          .join(" ")
          .toLowerCase()
          .includes(qLower),
      );

  const visibleInvoices = !qLower
    ? invoices
    : invoices.filter((item) =>
        [
          item.id,
          item.orderId,
          item.title,
          item.taxId ?? "",
          item.invoiceNo ?? "",
          item.redFlushInvoiceNo ?? "",
          resolveFinanceMerchantSearchName(item, merchantNames) ||
            item.merchantId,
        ]
          .join(" ")
          .toLowerCase()
          .includes(qLower),
      );

  const visibleWechatShippings = !qLower
    ? wechatShippings
    : wechatShippings.filter((item) =>
        [
          item.id,
          item.orderId,
          item.shipmentId,
          item.trackingNo ?? "",
          item.expressCompany ?? "",
          item.state,
          item.lastError ?? "",
        ]
          .join(" ")
          .toLowerCase()
          .includes(qLower),
      );

  return {
    visiblePayments,
    visibleRefunds,
    visibleReconciliations,
    visibleInvoices,
    visibleWechatShippings,
  };
}
