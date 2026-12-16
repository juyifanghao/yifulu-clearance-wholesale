import { useEffect, useState } from "react";
import { centsToYuanInput } from "../../../domain/money";
import {
  clearPendingPartialRefundAlert,
  formatMerchantClientError,
  getPendingPartialRefundAlert,
  isPartialRefundRequestError,
  useInspectMerchantReturnMutation,
  useRequestMerchantRefundMutation,
  useReviewMerchantAfterSalesMutation,
  type MerchantAfterSalesDetail,
} from "../../../queries/merchantQueries";
import type { ToastMessage } from "../../../types";
import {
  DEFAULT_INSPECT_NOTE,
  resolveCounterOfferSubmission,
  resolveInspectSubmission,
  resolveReviewSubmission,
  type AfterSalesInspectDecision,
} from "./afterSalesModel";

export interface UseAfterSalesDrawerActionsOptions {
  liveUserId?: string;
  merchantId?: string;
  detail: MerchantAfterSalesDetail;
  canReview: boolean;
  canRefundRequest: boolean;
  onChanged?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/**
 * 商家售后抽屉处置动作 Hook（基于 useCommandMutation 防双点锁 + 多租户缓存自动失效）：
 * 封装初审同意/驳回、退货拆箱验货（含拒收/同意并退款）、以及发起退款单的表单状态与提交流程。
 */
export function useAfterSalesDrawerActions({
  liveUserId,
  merchantId,
  detail,
  canReview,
  canRefundRequest,
  onChanged,
  onNotify,
}: UseAfterSalesDrawerActionsOptions) {
  const effectiveMerchantId = merchantId || detail.merchantId || "";
  const [reviewNote, setReviewNote] = useState("");
  const [inspectNote, setInspectNote] = useState(DEFAULT_INSPECT_NOTE);
  const [initialCounterAmounts] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const [lineId, cents] of Object.entries(detail.lineCents ?? {})) {
      initial[lineId] = cents > 0 ? centsToYuanInput(cents) : "";
    }
    return initial;
  });
  const [counterAmountsYuan, setCounterAmountsYuan] = useState<
    Record<string, string>
  >(() => ({ ...initialCounterAmounts }));
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setErrorState] = useState(() =>
    detail.state === "APPROVED"
      ? getPendingPartialRefundAlert(detail.id)
      : "",
  );

  const setError = (next: string) => {
    if (!next) {
      clearPendingPartialRefundAlert(detail.id);
    }
    setErrorState(next);
  };

  useEffect(() => {
    if (
      detail.state !== "APPLIED" &&
      detail.state !== "RETURN_IN_TRANSIT" &&
      getPendingPartialRefundAlert(detail.id)
    ) {
      clearPendingPartialRefundAlert(detail.id);
    }
  }, [detail.id, detail.state]);

  const reviewMutation = useReviewMerchantAfterSalesMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const inspectMutation = useInspectMerchantReturnMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const refundMutation = useRequestMerchantRefundMutation(
    liveUserId,
    effectiveMerchantId,
  );

  const handleReview = async (approve: boolean, alsoRequestRefund = false) => {
    const decision = resolveReviewSubmission({
      canReview,
      approve,
      alsoRequestRefund,
      reviewNote,
      type: detail.type,
    });
    if (!decision.ok) {
      setError(decision.error);
      return;
    }

    setError("");
    setBusyAction(decision.busyKey);
    try {
      const outcome = await reviewMutation.submitAsync({
        afterSalesId: detail.id,
        approve,
        reason: decision.effectiveReason,
        alsoRequestRefund: approve && alsoRequestRefund && canRefundRequest,
      });
      if (!outcome.executed) return;
      await onChanged?.();
      onNotify(decision.successMessage, "success");
    } catch (cause) {
      if (isPartialRefundRequestError(cause)) {
        setError(cause.message);
        try {
          await onChanged?.();
        } catch {
          // 若工单列表刷新短暂失败，保留当前错误提示以便手动重试
        }
      } else {
        setError(formatMerchantClientError(cause, "售后审核提交失败"));
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleCounterOffer = async () => {
    const decision = resolveCounterOfferSubmission({
      canReview,
      reviewNote,
      lineCents: detail.lineCents,
      counterAmountsYuan,
    });
    if (!decision.ok) {
      setError(decision.error);
      return;
    }

    setError("");
    setBusyAction("counter-offer");
    try {
      const outcome = await reviewMutation.submitAsync({
        afterSalesId: detail.id,
        approve: true,
        counterOffer: true,
        approvedOrCounterLineAmountsCents:
          decision.approvedOrCounterLineAmountsCents,
        reason: decision.effectiveReason,
      });
      if (!outcome.executed) return;
      await onChanged?.();
      onNotify("协商还价方案已发送，等待买家确认", "success");
    } catch (cause) {
      setError(formatMerchantClientError(cause, "发起协商还价失败"));
    } finally {
      setBusyAction(null);
    }
  };

  const handleInspect = async (decision: AfterSalesInspectDecision) => {
    const resolved = resolveInspectSubmission({
      canReview,
      inspectNote,
      decision,
    });
    if (!resolved.ok) {
      setError(resolved.error);
      return;
    }

    setError("");
    setBusyAction(resolved.busyKey);
    try {
      const outcome = await inspectMutation.submitAsync({
        afterSalesId: detail.id,
        approved: decision !== "reject",
        note: resolved.trimmedNote,
        alsoRequestRefund: resolved.alsoRequestRefund && canRefundRequest,
      });
      if (!outcome.executed) return;
      await onChanged?.();
      onNotify(resolved.successMessage, "success");
    } catch (cause) {
      if (isPartialRefundRequestError(cause)) {
        setError(cause.message);
        try {
          await onChanged?.();
        } catch {
          // 若工单列表刷新短暂失败，保留当前错误提示以便手动重试
        }
      } else {
        setError(formatMerchantClientError(cause, "退货验货提交失败"));
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefundRequest = async () => {
    if (!canRefundRequest) {
      setError("当前岗位无发起退款申请权限");
      return;
    }
    setError("");
    setBusyAction("refund");
    try {
      const outcome = await refundMutation.submitAsync({
        afterSalesId: detail.id,
      });
      if (!outcome.executed) return;
      await onChanged?.();
      onNotify("退款申请已提交，等待平台财务执行退回", "success");
    } catch (cause) {
      setError(formatMerchantClientError(cause, "发起退款申请失败"));
    } finally {
      setBusyAction(null);
    }
  };

  const counterAmountsDirty = Object.keys({
    ...initialCounterAmounts,
    ...counterAmountsYuan,
  }).some(
    (lineId) =>
      (counterAmountsYuan[lineId] ?? "").trim() !==
      (initialCounterAmounts[lineId] ?? "").trim(),
  );

  const dirty = Boolean(
    (detail.state === "APPLIED" &&
      (Boolean(reviewNote.trim()) || counterAmountsDirty)) ||
      (detail.state === "RETURN_IN_TRANSIT" &&
        inspectNote !== DEFAULT_INSPECT_NOTE),
  );

  return {
    reviewNote,
    setReviewNote,
    inspectNote,
    setInspectNote,
    counterAmountsYuan,
    setCounterLineAmountYuan: (lineId: string, value: string) =>
      setCounterAmountsYuan((prev) => ({ ...prev, [lineId]: value })),
    busyAction,
    error,
    setError,
    dirty,
    handleReview,
    handleCounterOffer,
    handleInspect,
    handleRefundRequest,
  };
}
