import { resolveFinanceMerchantName } from "../../domain/financeMerchant";
import { formatMoneyFromCents } from "../../domain/money";
import { useState } from "react";
import { api } from "../../services/api";
import type {
  HealthStatus,
  PlatformPaymentItem,
  PlatformRefundItem,
  ToastMessage,
} from "../../types";
import { CopyId, EmptyState, StatusBadge } from "../../components/ui";
import {
  financeRefundStateDisplay,
  formatShanghaiDateTime,
  paymentChannelDisplay,
} from "../../constants/domainLabels";
import {
  AbnormalRefundResolveModal,
  type AbnormalRefundSubmitPayload,
} from "./refunds/AbnormalRefundResolveModal";
import {
  RefundConfirmAndCancelModals,
  type RefundModalTarget,
} from "./refunds/RefundConfirmAndCancelModals";

export function RefundsSection({
  visibleRefunds,
  paymentById,
  merchantNames,
  health,
  canVerify,
  currentUserId,
  isMakerCheckerBlocked,
  onMutated,
  onDemoRefundConfirmed,
  onNotify,
}: {
  visibleRefunds: PlatformRefundItem[];
  paymentById: Map<string, PlatformPaymentItem>;
  merchantNames: Map<string, string>;
  health: HealthStatus | null;
  canVerify: boolean;
  currentUserId?: string;
  isMakerCheckerBlocked: (ownerId: string, merchantId: string) => boolean;
  onMutated: () => Promise<void>;
  onDemoRefundConfirmed: (
    refundId: string,
    providerRefundNo: string,
    providerRefundedAt?: string | null,
  ) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [refundModal, setRefundModal] = useState<RefundModalTarget | null>(null);
  const [abnormalModal, setAbnormalModal] = useState<RefundModalTarget | null>(null);
  const [cancelModal, setCancelModal] = useState<PlatformRefundItem | null>(null);

  const openRefundAction = (refund: PlatformRefundItem) => {
    setRefundModal({ refund, payment: paymentById.get(refund.paymentId) });
  };

  const openAbnormalResolve = (refund: PlatformRefundItem) => {
    setAbnormalModal({ refund, payment: paymentById.get(refund.paymentId) });
  };

  const handleAbnormalResolveSubmit = async (
    payload: AbnormalRefundSubmitPayload,
  ) => {
    if (api.isLive()) {
      await api.resolveWechatAbnormalRefund(payload);
      await onMutated();
    } else {
      onDemoRefundConfirmed(
        payload.refundId,
        payload.offlineReference,
        payload.refundedAt,
      );
    }
  };

  const openCancelRefund = (refund: PlatformRefundItem) => {
    setCancelModal(refund);
  };

  return (
    <>
      <div className="data-table finance-refunds-table">
        <div className="data-thead">
          <span>退款单 / 关联订单</span>
          <span>所属商家</span>
          <span>原付款渠道</span>
          <span>应退金额</span>
          <span>退款回执单号</span>
          <span>状态</span>
          <span>操作</span>
        </div>
        {visibleRefunds.map((refund) => {
          const payment = paymentById.get(refund.paymentId);
          const channel = payment?.channel ?? (api.isLive() ? "UNKNOWN" : "TEST");
          const isWechat = channel === "WECHAT";
          const isAbnormal = refund.state === "ABNORMAL";
          const actionable =
            refund.state === "REQUESTED" ||
            refund.state === "EXECUTING" ||
            refund.state === "UNKNOWN";
          const blocked = isMakerCheckerBlocked(
            refund.ownerId,
            refund.merchantId,
          );
          const selfRequestedBlocked = Boolean(
            currentUserId &&
              (refund.state === "REQUESTED" || isAbnormal) &&
              refund.requestedBy &&
              refund.requestedBy === currentUserId,
          );
          const paymentMissing = api.isLive() && !payment;
          const wechatUnavailable =
            api.isLive() &&
            (isWechat || isAbnormal) &&
            !health?.wechatPayments &&
            !health?.wechatPaySimulator;
          const disabledReason = !canVerify
            ? "需财务核验权限"
            : paymentMissing
              ? "正在读取原收款渠道信息，请稍候或刷新账单"
              : blocked
                ? "不能确认本人或所属商家的退款"
                : selfRequestedBlocked
                  ? "本人发起的退款需另一位财务复核"
                  : wechatUnavailable
                    ? "当前未启用微信退款通道"
                    : undefined;
          return (
            <div className="data-tr" key={refund.id}>
              <span>
                <CopyId id={refund.id} />
                <small>
                  订单 <CopyId id={refund.orderId} />
                  {!refund.afterSalesId && refund.id.startsWith("late_")
                    ? " · 迟到款冲正"
                    : ""}
                </small>
                {refund.requestedBy && (
                  <small>
                    申请人 <CopyId id={refund.requestedBy} />
                  </small>
                )}
              </span>
              <span>
                <b>{resolveFinanceMerchantName(refund, merchantNames)}</b>
                <small>
                  收款单 <CopyId id={refund.paymentId} />
                </small>
              </span>
              <span>
                <b>
                  {paymentChannelDisplay(channel, health?.wechatPaySimulator)}
                </b>
                {(channel === "TEST" ||
                  (isWechat && health?.wechatPaySimulator)) && (
                  <small className="warning-text">模拟通道 · 非真实资金</small>
                )}
              </span>
              <span>
                <strong className="price-text">
                  {formatMoneyFromCents(refund.amountCents)}
                </strong>
              </span>
              <span>
                {refund.providerRefundNo ? (
                  <>
                    <CopyId id={refund.providerRefundNo} />
                    <small>
                      {refund.providerRefundedAt
                        ? `渠道退回 ${formatShanghaiDateTime(refund.providerRefundedAt)}`
                        : refund.confirmedAt
                          ? formatShanghaiDateTime(refund.confirmedAt)
                          : "已确认"}
                    </small>
                    {refund.providerRefundedAt &&
                      refund.confirmedAt &&
                      formatShanghaiDateTime(refund.providerRefundedAt) !==
                        formatShanghaiDateTime(refund.confirmedAt) && (
                        <small>
                          入账确认{" "}
                          {formatShanghaiDateTime(refund.confirmedAt)}
                        </small>
                      )}
                  </>
                ) : (
                  <span className="muted-text">待执行退款</span>
                )}
                {refund.authorizedBy && (
                  <small>
                    复核人 <CopyId id={refund.authorizedBy} />
                  </small>
                )}
              </span>
              <span>
                <StatusBadge
                  status={financeRefundStateDisplay(refund.state)}
                  tone={isAbnormal ? "red" : undefined}
                />
              </span>
              <span className="row-actions finance-refund-actions">
                {isAbnormal ? (
                  <>
                    <button
                      type="button"
                      className="link-button link-orange"
                      disabled={Boolean(disabledReason)}
                      title={disabledReason}
                      onClick={() => openAbnormalResolve(refund)}
                    >
                      登记线下退款收口
                    </button>
                    {refund.providerStatus === "CLOSED" && (
                      <button
                        type="button"
                        className="link-button"
                        disabled={!canVerify || blocked}
                        onClick={() => openCancelRefund(refund)}
                      >
                        取消零出金退款
                      </button>
                    )}
                    {selfRequestedBlocked && (
                      <small className="warning-text finance-refund-review-hint">
                        本人发起的退款需另一位财务复核
                      </small>
                    )}
                  </>
                ) : actionable ? (
                  <>
                    <button
                      type="button"
                      className="link-button link-green"
                      disabled={Boolean(disabledReason)}
                      title={disabledReason}
                      onClick={() => openRefundAction(refund)}
                    >
                      {isWechat
                        ? health?.wechatPaySimulator
                          ? "执行模拟微信退款"
                          : "执行微信退款"
                        : "确认退款完成"}
                    </button>
                    {refund.state === "REQUESTED" && (
                      <button
                        type="button"
                        className="link-button"
                        disabled={!canVerify || blocked}
                        onClick={() => openCancelRefund(refund)}
                      >
                        取消退款单
                      </button>
                    )}
                    {selfRequestedBlocked && (
                      <small className="warning-text finance-refund-review-hint">
                        本人发起的退款需另一位财务复核
                      </small>
                    )}
                  </>
                ) : (
                  <span className="muted-text">—</span>
                )}
              </span>
            </div>
          );
        })}
      </div>
      {visibleRefunds.length === 0 && (
        <EmptyState
          title="暂无退款单记录"
          desc="售后审核通过并生成退款申请单后将在此展示"
        />
      )}

      <RefundConfirmAndCancelModals
        refundModal={refundModal}
        cancelModal={cancelModal}
        merchantNames={merchantNames}
        health={health}
        onCloseRefund={() => setRefundModal(null)}
        onCloseCancel={() => setCancelModal(null)}
        onMutated={onMutated}
        onDemoRefundConfirmed={onDemoRefundConfirmed}
        onNotify={onNotify}
      />

      <AbnormalRefundResolveModal
        target={abnormalModal}
        merchantNames={merchantNames}
        onClose={() => setAbnormalModal(null)}
        onSubmitResolve={handleAbnormalResolveSubmit}
        onNotify={onNotify}
      />
    </>
  );
}
