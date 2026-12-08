import { useState } from "react";
import { api } from "../../../services/api";
import type { ToastMessage } from "../../../types";
import { formatMerchantError } from "../merchantApi";
import {
  inspectMerchantReturn,
  requestMerchantRefund,
  reviewMerchantAfterSales,
  type MerchantAfterSalesDetail,
} from "../api/merchantAfterSalesApi";
import {
  DEFAULT_INSPECT_NOTE,
  resolveInspectSubmission,
  resolveReviewSubmission,
  type AfterSalesInspectDecision,
} from "./afterSalesModel";

export interface UseAfterSalesDrawerActionsOptions {
  detail: MerchantAfterSalesDetail;
  canReview: boolean;
  canRefundRequest: boolean;
  onMockMutate: (nextState: string, reasonText?: string) => void;
  onChanged: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/**
 * 商家售后抽屉处置动作 Hook：
 * 封装初审同意/驳回、退货拆箱验货（含拒收/同意并退款）、以及发起退款单的表单状态与提交流程。
 */
export function useAfterSalesDrawerActions({
  detail,
  canReview,
  canRefundRequest,
  onMockMutate,
  onChanged,
  onNotify,
}: UseAfterSalesDrawerActionsOptions) {
  // 审核说明默认置空，防止驳回时误提交预填的同意话术
  const [reviewNote, setReviewNote] = useState("");
  const [inspectNote, setInspectNote] = useState(DEFAULT_INSPECT_NOTE);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState("");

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
      if (api.isLive()) {
        await reviewMerchantAfterSales({
          afterSalesId: detail.id,
          approve,
          reason: decision.effectiveReason,
        });
        if (approve && alsoRequestRefund && canRefundRequest) {
          await requestMerchantRefund(detail.id);
        }
      } else {
        onMockMutate(decision.mockNextState, decision.effectiveReason);
      }
      await onChanged();
      onNotify(decision.successMessage, "success");
    } catch (cause) {
      setError(formatMerchantError(cause, "售后审核提交失败"));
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
      if (api.isLive()) {
        await inspectMerchantReturn({
          afterSalesId: detail.id,
          approved: decision !== "reject",
          note: resolved.trimmedNote,
        });
        if (resolved.alsoRequestRefund && canRefundRequest) {
          await requestMerchantRefund(detail.id);
        }
      } else {
        onMockMutate(resolved.mockNextState, inspectNote);
      }
      await onChanged();
      onNotify(resolved.successMessage, "success");
    } catch (cause) {
      setError(formatMerchantError(cause, "退货验货提交失败"));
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
      if (api.isLive()) {
        await requestMerchantRefund(detail.id);
      } else {
        onMockMutate("REFUNDING");
      }
      await onChanged();
      onNotify("退款申请已提交，等待平台财务执行退回", "success");
    } catch (cause) {
      setError(formatMerchantError(cause, "发起退款申请失败"));
    } finally {
      setBusyAction(null);
    }
  };

  const dirty = Boolean(detail.state === "APPLIED" && reviewNote.trim());

  return {
    reviewNote,
    setReviewNote,
    inspectNote,
    setInspectNote,
    busyAction,
    error,
    setError,
    dirty,
    handleReview,
    handleInspect,
    handleRefundRequest,
  };
}
