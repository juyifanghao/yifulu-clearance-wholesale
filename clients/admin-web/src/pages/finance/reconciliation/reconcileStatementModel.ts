import { formatShanghaiDate } from "../../../domain/dateTime";
import { centsToYuanInput, parseOptionalYuanToCents } from "../../../domain/money";
import {
  formatShanghaiDateTime,
  parseShanghaiInputTime,
} from "../../../constants/domainLabels";
import type { PlatformPaymentItem, PlatformRefundItem } from "../../../types";

export type ReconEntryType = "SUMMARY" | "PAYMENT" | "REFUND";

export interface EditableStatementRow {
  entryType: ReconEntryType;
  providerTradeNo: string;
  providerRefundNo: string;
  paidYuan: string;
  refundedYuan: string;
}

export interface ReconcileHeaderState {
  merchantId: string;
  sourceRef: string;
  channel: string;
  payeeRef: string;
  periodStart: string;
  periodEnd: string;
}

export interface CleanReconcileRow {
  providerTradeNo?: string | null;
  paidCents: number;
  refundedCents: number;
  entryType?: string | null;
  providerRefundNo?: string | null;
}

export interface ReconcileSubmissionPayload {
  merchantId: string;
  sourceReference: string;
  rows: CleanReconcileRow[];
  periodStart: string | null;
  periodEnd: string | null;
  channel: string | null;
  payeeRef: string | null;
}

export const CHANNEL_LABELS: Record<string, string> = {
  WECHAT: "微信支付",
  BANK: "对公银行转账",
  TEST: "测试通道",
};

export const formatChannel = (channel?: string | null): string => {
  if (!channel) return "全部渠道";
  return CHANNEL_LABELS[channel] ?? channel;
};

export const formatPeriodWindow = (
  periodStart?: string | null,
  periodEnd?: string | null,
): string => {
  if (!periodStart || !periodEnd) return "全量历史快照";
  return `${formatShanghaiDateTime(periodStart)} ~ ${formatShanghaiDateTime(periodEnd)}`;
};

export const createInitialReconcileHeader = (
  knownMerchantIds: string[],
): ReconcileHeaderState => ({
  merchantId: knownMerchantIds.find((id) => id.trim() !== "") ?? "",
  sourceRef: `RECON-${formatShanghaiDate()}`,
  channel: "",
  payeeRef: "",
  periodStart: "",
  periodEnd: "",
});

export const createBlankReconcileRow = (
  entryType: "PAYMENT" | "REFUND",
): EditableStatementRow =>
  entryType === "PAYMENT"
    ? {
        entryType: "PAYMENT",
        providerTradeNo: "",
        providerRefundNo: "",
        paidYuan: "",
        refundedYuan: "0",
      }
    : {
        entryType: "REFUND",
        providerTradeNo: "",
        providerRefundNo: "",
        paidYuan: "0",
        refundedYuan: "",
      };

export const isRowTouched = (r: EditableStatementRow): boolean =>
  Boolean(
    r.providerTradeNo.trim() ||
      r.providerRefundNo.trim() ||
      (r.entryType !== "REFUND" && r.paidYuan.trim()) ||
      (r.entryType !== "PAYMENT" &&
        r.refundedYuan.trim() &&
        Number(r.refundedYuan) !== 0),
  );

export function buildPrefillReconcileRows(
  header: ReconcileHeaderState,
  payments: PlatformPaymentItem[],
  refunds: PlatformRefundItem[],
):
  | { kind: "noop" }
  | { kind: "error"; message: string }
  | { kind: "ok"; rows: EditableStatementRow[]; emptyNotice?: string } {
  const { merchantId, periodStart, periodEnd, channel, payeeRef } = header;
  const targetMerchantId = merchantId.trim();

  const hasWindow = Boolean(periodStart && periodEnd);
  const startMs = hasWindow ? parseShanghaiInputTime(periodStart) : Number.NaN;
  const endMs = hasWindow ? parseShanghaiInputTime(periodEnd) : Number.NaN;
  if (
    (periodStart && !periodEnd) ||
    (!periodStart && periodEnd) ||
    (hasWindow && (Number.isNaN(startMs) || Number.isNaN(endMs) || startMs >= endMs))
  ) {
    return {
      kind: "error",
      message: "请先完整填写合法的账期开始与账期结束时间（结束时间须晚于开始时间）",
    };
  }

  const paymentById = new Map(payments.map((p) => [p.id, p]));
  const trimmedPayee = payeeRef.trim();

  if (hasWindow) {
    const periodPayRows: EditableStatementRow[] = payments
      .filter((p) => {
        if (
          (targetMerchantId && p.merchantId !== targetMerchantId) ||
          p.state !== "SUCCEEDED" ||
          !p.providerTradeNo
        ) {
          return false;
        }
        if (channel && p.channel !== channel) return false;
        if (trimmedPayee && p.payeeRef !== trimmedPayee) return false;
        const paidMs = p.paidAt ? Date.parse(p.paidAt) : Number.NaN;
        return !Number.isNaN(paidMs) && paidMs >= startMs && paidMs < endMs;
      })
      .map((p) => ({
        entryType: "PAYMENT",
        providerTradeNo: String(p.providerTradeNo ?? ""),
        providerRefundNo: "",
        paidYuan: centsToYuanInput(p.amountCents),
        refundedYuan: "0.00",
      }));

    const periodRefundRows: EditableStatementRow[] = refunds
      .filter((r) => {
        if (
          (targetMerchantId && r.merchantId !== targetMerchantId) ||
          r.state !== "SUCCEEDED" ||
          !r.providerRefundNo
        ) {
          return false;
        }
        const parent = paymentById.get(r.paymentId);
        const settlementChannel = r.settlementChannel || parent?.channel;
        if (channel && settlementChannel !== channel) return false;
        if (trimmedPayee && (!parent || parent.payeeRef !== trimmedPayee)) return false;
        const effectiveRefundAt = r.providerRefundedAt ?? r.confirmedAt;
        const refundMs = effectiveRefundAt ? Date.parse(effectiveRefundAt) : Number.NaN;
        return !Number.isNaN(refundMs) && refundMs >= startMs && refundMs < endMs;
      })
      .map((r) => {
        const parent = paymentById.get(r.paymentId);
        return {
          entryType: "REFUND",
          providerTradeNo: String(parent?.providerTradeNo ?? ""),
          providerRefundNo: String(r.providerRefundNo ?? ""),
          paidYuan: "0.00",
          refundedYuan: centsToYuanInput(r.amountCents),
        };
      });

    const merged = [...periodPayRows, ...periodRefundRows];
    return {
      kind: "ok",
      rows: merged,
      emptyNotice:
        merged.length === 0
          ? "所选账期与渠道范围内暂无本地入账/退款流水，将以空账单执行核对"
          : undefined,
    };
  }

  const succeeded = payments.filter((p) => {
    if (
      (targetMerchantId && p.merchantId !== targetMerchantId) ||
      p.state !== "SUCCEEDED" ||
      !p.providerTradeNo
    ) {
      return false;
    }
    if (channel && p.channel !== channel) return false;
    if (trimmedPayee && p.payeeRef !== trimmedPayee) return false;
    return true;
  });
  if (succeeded.length === 0) {
    return {
      kind: "ok",
      rows: [],
      emptyNotice: targetMerchantId
        ? "该商家当前暂无已入账收款流水，将以空账单执行核对"
        : "当前筛选范围内暂无已入账收款流水，将以空账单执行核对",
    };
  }
  return {
    kind: "ok",
    rows: succeeded.map((p) => ({
      entryType: "SUMMARY",
      providerTradeNo: String(p.providerTradeNo ?? ""),
      providerRefundNo: "",
      paidYuan: centsToYuanInput(p.amountCents),
      refundedYuan: centsToYuanInput(p.refundedCents),
    })),
  };
}

export function validateReconcileSubmission(
  header: ReconcileHeaderState,
  reconRows: EditableStatementRow[],
):
  | { ok: false; error: string }
  | { ok: true; payload: ReconcileSubmissionPayload } {
  if (!header.sourceRef.trim()) {
    return { ok: false, error: "请填写外部对账单批次编号" };
  }

  let isoPeriodStart: string | null = null;
  let isoPeriodEnd: string | null = null;
  if (header.periodStart || header.periodEnd) {
    if (!header.periodStart || !header.periodEnd) {
      return {
        ok: false,
        error: "请同时填写账期开始与账期结束时间，或均留空执行全量核对",
      };
    }
    const startMs = parseShanghaiInputTime(header.periodStart);
    const endMs = parseShanghaiInputTime(header.periodEnd);
    const maxWindowMs = 35 * 24 * 60 * 60 * 1000;
    if (
      Number.isNaN(startMs) ||
      Number.isNaN(endMs) ||
      startMs >= endMs ||
      endMs - startMs > maxWindowMs
    ) {
      return {
        ok: false,
        error: "账期时间范围无效：结束时间必须晚于开始时间，且单次跨度不超过 35 天",
      };
    }
    isoPeriodStart = new Date(startMs).toISOString();
    isoPeriodEnd = new Date(endMs).toISOString();
  }

  const cleanRows: CleanReconcileRow[] = [];
  for (const row of reconRows.filter(isRowTouched)) {
    const paidCents = parseOptionalYuanToCents(row.paidYuan);
    const refundedCents = parseOptionalYuanToCents(row.refundedYuan);
    const tradeNo = row.providerTradeNo.trim();
    const refundNo = row.providerRefundNo.trim();

    if (
      paidCents === null ||
      refundedCents === null ||
      paidCents < 0 ||
      refundedCents < 0
    ) {
      return { ok: false, error: "对账单明细金额格式无效，请填写非负金额" };
    }

    if (row.entryType === "PAYMENT") {
      if (!tradeNo || paidCents <= 0 || refundedCents !== 0) {
        return {
          ok: false,
          error: "收款流水行需填写渠道交易流水号、大于 0 的实收金额，且已退金额须为 0",
        };
      }
      cleanRows.push({
        providerTradeNo: tradeNo,
        paidCents,
        refundedCents: 0,
        entryType: "PAYMENT",
      });
    } else if (row.entryType === "REFUND") {
      if (!refundNo || refundedCents <= 0 || paidCents !== 0) {
        return {
          ok: false,
          error: "退款流水行需填写渠道退款单号、大于 0 的已退金额，且实收金额须为 0",
        };
      }
      cleanRows.push({
        providerTradeNo: tradeNo || null,
        providerRefundNo: refundNo,
        paidCents: 0,
        refundedCents,
        entryType: "REFUND",
      });
    } else {
      if (isoPeriodStart) {
        if (paidCents <= 0 && refundedCents <= 0) {
          return {
            ok: false,
            error: "账期汇总行请至少填写大于 0 的实收金额或已退金额",
          };
        }
        if (paidCents > 0 && !tradeNo) {
          return {
            ok: false,
            error: "含实收金额的汇总明细行需填写渠道交易流水号",
          };
        }
        if (refundedCents > 0 && !refundNo) {
          return {
            ok: false,
            error: "账期模式下含已退金额的汇总行需填写渠道退款单号",
          };
        }
      } else if (!tradeNo || refundedCents > paidCents) {
        return {
          ok: false,
          error: "汇总明细行请填写渠道交易流水号，且未指定账期时已退金额不能大于实收金额",
        };
      }
      cleanRows.push({
        providerTradeNo: tradeNo || null,
        providerRefundNo: refundNo || null,
        paidCents,
        refundedCents,
        entryType: isoPeriodStart ? "SUMMARY" : null,
      });
    }
  }

  return {
    ok: true,
    payload: {
      merchantId: header.merchantId.trim(),
      sourceReference: header.sourceRef.trim(),
      rows: cleanRows,
      periodStart: isoPeriodStart,
      periodEnd: isoPeriodEnd,
      channel: header.channel || null,
      payeeRef: header.payeeRef.trim() || null,
    },
  };
}
