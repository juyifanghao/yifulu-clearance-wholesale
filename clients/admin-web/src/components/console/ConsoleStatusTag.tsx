import { Tag, type TagProps } from "antd";
import {
  AFTERSALES_RAW_LABEL,
  INVOICE_STATE_LABEL,
  MERCHANT_STATUS_LABEL,
  ORDER_RAW_STATE_LABEL,
  PAYMENT_STATE_LABEL,
  WECHAT_SHIPPING_SYNC_STATE_LABEL,
  financePaymentStateDisplay,
  financeRefundStateDisplay,
  productStatusLabel,
} from "../../constants/domainLabels";
import { TRACKING_SOURCE_LABEL } from "../../constants/trackingSources";
import type { Merchant, Product } from "../../types";

export type ConsoleStatusDomain =
  | "dispatch"
  | "trackingSource"
  | "financePayment"
  | "financeRefund"
  | "invoice"
  | "reconciliation"
  | "wechatShipping"
  | "product"
  | "merchant"
  | "order"
  | "afterSales";

export type ConsoleTagColor = NonNullable<TagProps["color"]>;

export interface ConsoleStatusMeta {
  label: string;
  color: ConsoleTagColor;
}

const DISPATCH_STATUS_MAP: Readonly<Record<string, ConsoleStatusMeta>> = {
  PENDING: { label: "待发货", color: "warning" },
  PARTIALLY_SHIPPED: { label: "部分发货", color: "processing" },
  PARTIAL: { label: "部分发货", color: "processing" },
  SHIPPED: { label: "已发完", color: "success" },
  CANCELLED: { label: "已取消（退款）", color: "error" },
};

const TRACKING_SOURCE_MAP: Readonly<Record<string, ConsoleStatusMeta>> = {
  MERCHANT_CONSOLE: { label: TRACKING_SOURCE_LABEL.MERCHANT_CONSOLE, color: "blue" },
  WAYBILL_API: { label: TRACKING_SOURCE_LABEL.WAYBILL_API, color: "cyan" },
  SUPPLIER_PORTAL: { label: TRACKING_SOURCE_LABEL.SUPPLIER_PORTAL, color: "orange" },
  SUPPLIER_API: { label: TRACKING_SOURCE_LABEL.SUPPLIER_API, color: "geekblue" },
};

const FINANCE_PAYMENT_MAP: Readonly<Record<string, ConsoleStatusMeta>> = {
  SUCCEEDED: { label: financePaymentStateDisplay("SUCCEEDED"), color: "success" },
  PAID: { label: PAYMENT_STATE_LABEL.PAID, color: "success" },
  PENDING: { label: financePaymentStateDisplay("PENDING"), color: "warning" },
  PRE_VERIFIED: { label: "待二次复核", color: "processing" },
  UNPAID: { label: PAYMENT_STATE_LABEL.UNPAID, color: "warning" },
  CLOSING: { label: "待核实关单", color: "warning" },
  LATE_REFUND_PENDING: { label: "冲正待打款", color: "warning" },
  PAYMENT_EXCEPTION: { label: PAYMENT_STATE_LABEL.PAYMENT_EXCEPTION, color: "error" },
  CAPTURED_EXCEPTION: { label: PAYMENT_STATE_LABEL.CAPTURED_EXCEPTION, color: "error" },
  REFUNDED_EXCEPTION: { label: PAYMENT_STATE_LABEL.REFUNDED_EXCEPTION, color: "success" },
  PARTIAL_REFUNDED: { label: PAYMENT_STATE_LABEL.PARTIAL_REFUNDED, color: "processing" },
  REFUNDED: { label: PAYMENT_STATE_LABEL.REFUNDED, color: "default" },
  CLOSED: { label: financePaymentStateDisplay("CLOSED"), color: "default" },
};

const FINANCE_REFUND_MAP: Readonly<Record<string, ConsoleStatusMeta>> = {
  SUCCEEDED: { label: financeRefundStateDisplay("SUCCEEDED"), color: "success" },
  REQUESTED: { label: financeRefundStateDisplay("REQUESTED"), color: "warning" },
  EXECUTING: { label: financeRefundStateDisplay("EXECUTING"), color: "processing" },
  UNKNOWN: { label: financeRefundStateDisplay("UNKNOWN"), color: "warning" },
  ABNORMAL: { label: financeRefundStateDisplay("ABNORMAL"), color: "error" },
  CANCELLED: { label: financeRefundStateDisplay("CANCELLED"), color: "default" },
};

const INVOICE_STATUS_MAP: Readonly<Record<string, ConsoleStatusMeta>> = {
  REQUESTED: { label: INVOICE_STATE_LABEL.REQUESTED, color: "warning" },
  ISSUED: { label: INVOICE_STATE_LABEL.ISSUED, color: "success" },
  REJECTED: { label: INVOICE_STATE_LABEL.REJECTED, color: "error" },
  RED_FLUSH_REQUIRED: { label: INVOICE_STATE_LABEL.RED_FLUSH_REQUIRED, color: "warning" },
  RED_FLUSH_PENDING: { label: INVOICE_STATE_LABEL.RED_FLUSH_PENDING, color: "warning" },
  RED_FLUSH_PENDING_VERIFICATION: {
    label: INVOICE_STATE_LABEL.RED_FLUSH_PENDING_VERIFICATION,
    color: "error",
  },
  RED_FLUSHED: { label: INVOICE_STATE_LABEL.RED_FLUSHED, color: "processing" },
};

const RECONCILIATION_STATUS_MAP: Readonly<Record<string, ConsoleStatusMeta>> = {
  MATCHED: { label: "账实一致", color: "success" },
  MISMATCH: { label: "发现差异", color: "error" },
  MISMATCH_RED: { label: "金额差异", color: "error" },
  MISMATCH_ORANGE: { label: "对账差异", color: "warning" },
};

const WECHAT_SHIPPING_MAP: Readonly<Record<string, ConsoleStatusMeta>> = {
  SYNCED: { label: WECHAT_SHIPPING_SYNC_STATE_LABEL.SYNCED, color: "success" },
  PENDING: { label: WECHAT_SHIPPING_SYNC_STATE_LABEL.PENDING, color: "warning" },
  VERIFY_REQUIRED: { label: "待人工核查", color: "warning" },
  SKIPPED_NON_WECHAT: { label: WECHAT_SHIPPING_SYNC_STATE_LABEL.SKIPPED_NON_WECHAT, color: "default" },
  SKIPPED_NOT_CONFIGURED: {
    label: WECHAT_SHIPPING_SYNC_STATE_LABEL.SKIPPED_NOT_CONFIGURED,
    color: "default",
  },
  FAILED: { label: WECHAT_SHIPPING_SYNC_STATE_LABEL.FAILED, color: "error" },
  DEAD: { label: WECHAT_SHIPPING_SYNC_STATE_LABEL.DEAD, color: "error" },
};

const PRODUCT_STATUS_MAP: Readonly<
  Record<Product["status"] | "EXPIRED", ConsoleStatusMeta>
> = {
  PUBLISHED: { label: productStatusLabel.PUBLISHED, color: "success" },
  PENDING_REVIEW: { label: productStatusLabel.PENDING_REVIEW, color: "warning" },
  REJECTED: { label: productStatusLabel.REJECTED, color: "error" },
  SUSPENDED: { label: productStatusLabel.SUSPENDED, color: "default" },
  ARCHIVED: { label: productStatusLabel.ARCHIVED, color: "default" },
  EXPIRED: { label: "已过期", color: "default" },
};

const MERCHANT_STATUS_MAP: Readonly<Record<Merchant["status"] | "APPLIED", ConsoleStatusMeta>> = {
  ACTIVE: { label: MERCHANT_STATUS_LABEL.ACTIVE, color: "success" },
  PENDING: { label: MERCHANT_STATUS_LABEL.PENDING, color: "warning" },
  APPLIED: { label: MERCHANT_STATUS_LABEL.PENDING, color: "warning" },
  SUSPENDED: { label: MERCHANT_STATUS_LABEL.SUSPENDED, color: "error" },
  REJECTED: { label: MERCHANT_STATUS_LABEL.REJECTED, color: "error" },
};

const ORDER_STATUS_MAP: Readonly<Record<string, ConsoleStatusMeta>> = {
  AWAITING_FREIGHT_QUOTE: { label: ORDER_RAW_STATE_LABEL.AWAITING_FREIGHT_QUOTE, color: "warning" },
  AWAITING_FREIGHT_CONFIRM: { label: ORDER_RAW_STATE_LABEL.AWAITING_FREIGHT_CONFIRM, color: "warning" },
  PENDING_PAYMENT: { label: ORDER_RAW_STATE_LABEL.PENDING_PAYMENT, color: "warning" },
  ACTIVE: { label: ORDER_RAW_STATE_LABEL.ACTIVE, color: "processing" },
  TO_SHIP: { label: "待发货", color: "warning" },
  PARTIALLY_SHIPPED: { label: "部分发货", color: "processing" },
  SHIPPED: { label: "已发货", color: "processing" },
  IN_TRANSIT: { label: "配送中", color: "processing" },
  PENDING_RECEIPT: { label: "待收货", color: "warning" },
  COMPLETED: { label: ORDER_RAW_STATE_LABEL.COMPLETED, color: "success" },
  CANCELLED: { label: ORDER_RAW_STATE_LABEL.CANCELLED, color: "default" },
  CLOSED: { label: ORDER_RAW_STATE_LABEL.CLOSED, color: "default" },
  CLOSING: { label: ORDER_RAW_STATE_LABEL.CLOSING, color: "warning" },
  AFTER_SALES: { label: "售后中", color: "error" },
  PAYMENT_EXCEPTION: { label: ORDER_RAW_STATE_LABEL.PAYMENT_EXCEPTION, color: "error" },
  SHIPPING_EXCEPTION: { label: "发货异常", color: "error" },
};

const AFTERSALES_STATUS_MAP: Readonly<Record<string, ConsoleStatusMeta>> = {
  APPLIED: { label: AFTERSALES_RAW_LABEL.APPLIED, color: "warning" },
  COUNTER_OFFERED: { label: AFTERSALES_RAW_LABEL.COUNTER_OFFERED, color: "processing" },
  REJECTED: { label: AFTERSALES_RAW_LABEL.REJECTED, color: "error" },
  DISPUTED: { label: AFTERSALES_RAW_LABEL.DISPUTED, color: "error" },
  RETURN_REQUIRED: { label: AFTERSALES_RAW_LABEL.RETURN_REQUIRED, color: "warning" },
  RETURN_IN_TRANSIT: { label: AFTERSALES_RAW_LABEL.RETURN_IN_TRANSIT, color: "processing" },
  APPROVED: { label: AFTERSALES_RAW_LABEL.APPROVED, color: "warning" },
  REFUNDING: { label: AFTERSALES_RAW_LABEL.REFUNDING, color: "processing" },
  REFUNDED: { label: AFTERSALES_RAW_LABEL.REFUNDED, color: "success" },
  CLOSED: { label: AFTERSALES_RAW_LABEL.CLOSED, color: "default" },
};

const DOMAIN_REGISTRY: Readonly<
  Record<ConsoleStatusDomain, Readonly<Record<string, ConsoleStatusMeta>>>
> = {
  dispatch: DISPATCH_STATUS_MAP,
  trackingSource: TRACKING_SOURCE_MAP,
  financePayment: FINANCE_PAYMENT_MAP,
  financeRefund: FINANCE_REFUND_MAP,
  invoice: INVOICE_STATUS_MAP,
  reconciliation: RECONCILIATION_STATUS_MAP,
  wechatShipping: WECHAT_SHIPPING_MAP,
  product: PRODUCT_STATUS_MAP,
  merchant: MERCHANT_STATUS_MAP,
  order: ORDER_STATUS_MAP,
  afterSales: AFTERSALES_STATUS_MAP,
};

/**
 * 基于后端强类型状态码确定性映射 Antd Tag 颜色与标准中文标签（零中文子串猜色）。
 */
export function resolveConsoleStatusMeta(
  domain: ConsoleStatusDomain,
  code?: string | null,
): ConsoleStatusMeta {
  const normalized = (code ?? "").trim();
  if (!normalized) {
    return { label: "未知状态", color: "default" };
  }
  const table = DOMAIN_REGISTRY[domain];
  return table[normalized] ?? { label: normalized, color: "default" };
}

export interface ConsoleStatusTagProps {
  domain: ConsoleStatusDomain;
  code?: string | null;
  labelOverride?: string;
  variant?: TagProps["variant"];
  className?: string;
}

export function ConsoleStatusTag({
  domain,
  code,
  labelOverride,
  variant = "filled",
  className,
}: ConsoleStatusTagProps) {
  const resolved = resolveConsoleStatusMeta(domain, code);
  return (
    <Tag
      color={resolved.color}
      variant={variant}
      className={["m-0 font-medium", className].filter(Boolean).join(" ")}
    >
      {labelOverride ?? resolved.label}
    </Tag>
  );
}
