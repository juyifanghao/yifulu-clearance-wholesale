import type { DashboardSummary } from "../types";

export interface PlatformFinanceTodoItem {
  key: "finance";
  title: string;
  subtitle: string;
  countLabel: string;
  icon: "coins";
  tone: "todo-green";
  targetSection: "finance";
}

function readOptionalQueueCount(value: number | null | undefined): number | null {
  return value == null ? null : Number(value);
}

/**
 * 统一平台「财务与对账」侧栏红标与「收款与退款处理」经营概览待办口径：
 * 优先按财务实际可执行的待核水单（pendingBankVouchers，含 SUBMITTED 与大额 PRE_VERIFIED）+ 退款 + 开票 + 未平账对账差异汇总，
 * 排除买家尚未支付的微信 PENDING 订单噪音；仅当旧接口未返回 pendingBankVouchers 时回退 pendingPayments。
 */
export function resolvePlatformFinanceQueueCount(
  summary: DashboardSummary | null | undefined,
): number | null {
  if (!summary) return null;
  const vouchers = readOptionalQueueCount(summary.pendingBankVouchers);
  const payments = readOptionalQueueCount(summary.pendingPayments);
  const refunds = readOptionalQueueCount(summary.pendingRefunds);
  const invoices = readOptionalQueueCount(summary.pendingInvoices);
  const mismatches = readOptionalQueueCount(summary.reconciliationMismatches);
  const actionablePayments = vouchers != null ? vouchers : payments;
  if (
    actionablePayments != null ||
    refunds != null ||
    invoices != null ||
    mismatches != null
  ) {
    return (
      (actionablePayments ?? 0) +
      (refunds ?? 0) +
      (invoices ?? 0) +
      (mismatches ?? 0)
    );
  }
  return null;
}

/** 生成平台经营概览「收款与退款处理」待办条目，副标题清晰拆解待核水单、退款、开票及未平账对账差异明细 */
export function buildPlatformFinanceTodoItem(
  summary: DashboardSummary | null | undefined,
): PlatformFinanceTodoItem {
  const totalCount = resolvePlatformFinanceQueueCount(summary);
  const vouchers = readOptionalQueueCount(summary?.pendingBankVouchers);
  const payments = readOptionalQueueCount(summary?.pendingPayments);
  const refunds = readOptionalQueueCount(summary?.pendingRefunds);
  const invoices = readOptionalQueueCount(summary?.pendingInvoices);
  const mismatches = readOptionalQueueCount(summary?.reconciliationMismatches);

  let subtitle = "待核验银行转账";
  if (
    summary &&
    (vouchers != null ||
      payments != null ||
      refunds != null ||
      invoices != null ||
      mismatches != null)
  ) {
    const voucherPart =
      vouchers != null ? `水单 ${vouchers}` : `收款 ${payments ?? 0}`;
    const parts = [voucherPart, `退款 ${refunds ?? 0}`, `开票 ${invoices ?? 0}`];
    if (mismatches != null && mismatches > 0) {
      parts.push(`对账差异 ${mismatches}`);
    }
    subtitle = parts.join(" · ");
  }

  return {
    key: "finance",
    title: "收款与退款处理",
    subtitle,
    countLabel: totalCount != null ? String(totalCount) : "—",
    icon: "coins",
    tone: "todo-green",
    targetSection: "finance",
  };
}
