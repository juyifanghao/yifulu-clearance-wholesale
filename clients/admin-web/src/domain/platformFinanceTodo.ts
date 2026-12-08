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
 * 统一平台「财务与对账」侧栏红标与「收款与退款处理」经营概览待办口径（Issue #337）：
 * 当服务端返回待核收款 / 退款 / 开票队列时，统一按 pendingPayments + pendingRefunds + pendingInvoices 汇总；
 * 仅存在 pendingBankVouchers 时回退银行水单计数，缺失时返回 null（概览展示 "—"，侧栏降级为 0）。
 */
export function resolvePlatformFinanceQueueCount(
  summary: DashboardSummary | null | undefined,
): number | null {
  if (!summary) return null;
  const payments = readOptionalQueueCount(summary.pendingPayments);
  const refunds = readOptionalQueueCount(summary.pendingRefunds);
  const invoices = readOptionalQueueCount(summary.pendingInvoices);
  if (payments != null || refunds != null || invoices != null) {
    return (payments ?? 0) + (refunds ?? 0) + (invoices ?? 0);
  }
  return readOptionalQueueCount(summary.pendingBankVouchers);
}

/** 生成平台经营概览「收款与退款处理」待办条目，副标题清晰拆解待核收款 / 水单、退款、开票明细 */
export function buildPlatformFinanceTodoItem(
  summary: DashboardSummary | null | undefined,
): PlatformFinanceTodoItem {
  const totalCount = resolvePlatformFinanceQueueCount(summary);
  const vouchers = readOptionalQueueCount(summary?.pendingBankVouchers);
  const payments = readOptionalQueueCount(summary?.pendingPayments);
  const refunds = readOptionalQueueCount(summary?.pendingRefunds);
  const invoices = readOptionalQueueCount(summary?.pendingInvoices);

  let subtitle = "待核验银行转账";
  if (summary && (payments != null || refunds != null || invoices != null)) {
    const voucherPart = vouchers != null ? `水单 ${vouchers}` : `收款 ${payments ?? 0}`;
    subtitle = `${voucherPart} · 退款 ${refunds ?? 0} · 开票 ${invoices ?? 0}`;
  } else if (vouchers != null) {
    subtitle = vouchers > 0 ? `${vouchers} 笔银行转账水单待核验` : "暂无待核验银行水单";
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
