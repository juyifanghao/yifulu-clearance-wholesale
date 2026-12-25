import {
  resolveFinanceMerchantSearchName,
  resolveReconciliationMerchantSearchName,
} from "../../domain/financeMerchant";
import { shouldPreferVoucher } from "../../domain/voucherSelection";
import { shortId } from "../../utils/format";
import type {
  DashboardSummary,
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

const FINANCE_REFUND_REASON_RE =
  /([^:：;；]+?)\s*[:：]\s*(refund_[A-Za-z0-9_-]+)/gi;

/**
 * 将后端拼接的内部红冲触发原因（如 `订单退款触发待红冲:refund_as_...`）
 * 格式化为财务可读文案，同时保留人工说明文本并去重。
 */
export function formatFinanceRedFlushReason(reason?: string | null): string {
  const raw = (reason ?? "").trim();
  if (!raw) return "";
  const parts = raw.split(/[;；]+/);
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const formatted = trimmed
      .replace(
        FINANCE_REFUND_REASON_RE,
        (_, label: string, refundId: string) =>
          `${label.trim()}（关联退款单 ${shortId(refundId, 8)}）`,
      )
      .replace(
        /\b(refund_[A-Za-z0-9_-]+)\b/gi,
        (refundId: string) => `退款单 ${shortId(refundId, 8)}`,
      );
    if (seen.has(formatted)) continue;
    seen.add(formatted);
    cleaned.push(formatted);
  }
  return cleaned.join("；");
}

/**
 * 判定发票是否归属平台自营开票主体（兼容历史未下发 issuerMode 字段的存量记录）。
 * 第三方入驻商家直开（MERCHANT_DIRECT）严禁混入自营开票队列与待办 KPI。
 */
export function isSelfOperatedPlatformInvoice(
  invoice: Pick<PlatformInvoiceItem, "issuerMode">,
): boolean {
  return !invoice.issuerMode || invoice.issuerMode === "PLATFORM_SELF_OPERATED";
}

export function buildOrderStateById(
  orders: Order[],
  remoteOrderStates?: Readonly<Record<string, string>>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const o of orders) {
    if (o.id && o.state) map.set(o.id, o.state);
  }
  if (remoteOrderStates) {
    for (const [oid, st] of Object.entries(remoteOrderStates)) {
      map.set(oid, st);
    }
  }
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
  overview: DashboardSummary | null | undefined,
): FinanceTotalsSummary | null {
  return overview ?? null;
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
  const qLower = query.trim().replace(/^#+/, "").toLowerCase();
  const visiblePayments = payments.filter((p) => {
    if (channelFilter !== "全部渠道" && p.channel !== channelFilter) {
      return false;
    }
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

  const visibleReconciliations = reconciliations.filter((rec) => {
    if (channelFilter !== "全部渠道" && (rec.channel ?? "") !== channelFilter) {
      return false;
    }
    if (!qLower) return true;
    return [
      rec.id,
      rec.merchantId,
      resolveReconciliationMerchantSearchName(rec, merchantNames),
      rec.sourceReference,
      rec.payeeRef ?? "",
    ]
      .join(" ")
      .toLowerCase()
      .includes(qLower);
  });

  const matchedInvoices = !qLower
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

  const visibleInvoices = matchedInvoices.filter(isSelfOperatedPlatformInvoice);
  const visibleMerchantDirectInvoices = matchedInvoices.filter(
    (item) => !isSelfOperatedPlatformInvoice(item),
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
    visibleMerchantDirectInvoices,
    visibleWechatShippings,
  };
}
