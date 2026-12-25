import { useState } from "react";
import { Button, Space, type TableColumnsType } from "antd";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { CopyId } from "../../components/ui";
import {
  formatShanghaiDateTime,
  paymentChannelDisplay,
} from "../../constants/domainLabels";
import { resolveFinanceMerchantName } from "../../domain/financeMerchant";
import { formatMoneyFromCents } from "../../domain/money";
import type {
  HealthStatus,
  PlatformPaymentItem,
  PlatformRefundItem,
  ToastMessage,
} from "../../types";
import type { QueryErrorInfo } from "../../utils/queryError";
import { AbnormalRefundResolveModal } from "./refunds/AbnormalRefundResolveModal";
import { ApprovedAfterSalesRefundDrawer } from "./refunds/ApprovedAfterSalesRefundDrawer";
import { evaluateRefundRowActions } from "./refunds/refundActionRules";
import {
  RefundConfirmAndCancelModals,
  type RefundModalTarget,
} from "./refunds/RefundConfirmAndCancelModals";

export function RefundsSection({
  userId,
  visibleRefunds,
  paymentById,
  merchantNames,
  health,
  canVerify,
  currentUserId,
  loading = false,
  error = null,
  onRetry,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  isMakerCheckerBlocked,
  onFinanceMutated,
  onNotify,
}: {
  userId?: string;
  visibleRefunds: PlatformRefundItem[];
  paymentById: Map<string, PlatformPaymentItem>;
  merchantNames: Map<string, string>;
  health: HealthStatus | null;
  canVerify: boolean;
  currentUserId?: string;
  loading?: boolean;
  error?: QueryErrorInfo | null;
  onRetry?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  isMakerCheckerBlocked: (ownerId: string, merchantId: string) => boolean;
  onFinanceMutated?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [refundModal, setRefundModal] = useState<RefundModalTarget | null>(null);
  const [abnormalModal, setAbnormalModal] = useState<RefundModalTarget | null>(
    null,
  );
  const [cancelModal, setCancelModal] = useState<PlatformRefundItem | null>(
    null,
  );
  const [approvedDrawerOpen, setApprovedDrawerOpen] = useState(false);

  const columns: TableColumnsType<PlatformRefundItem> = [
    {
      title: "退款单 / 关联订单",
      key: "ids",
      width: 210,
      render: (_, refund) => (
        <div className="space-y-1">
          <div className="flex items-center gap-1 whitespace-nowrap text-dense text-ink-muted">
            <span>退款</span>
            <CopyId id={refund.id} />
          </div>
          <div className="flex items-center gap-1 whitespace-nowrap text-dense text-ink-muted">
            <span>订单</span>
            <CopyId id={refund.orderId} />
            {!refund.afterSalesId && refund.id.startsWith("late_")
              ? " · 迟到款冲正"
              : ""}
          </div>
          {refund.requestedBy && (
            <div className="text-dense text-ink-muted">
              申请人 <CopyId id={refund.requestedBy} />
            </div>
          )}
        </div>
      ),
    },
    {
      title: "所属商家",
      key: "merchant",
      width: 190,
      render: (_, refund) => (
        <div className="space-y-0.5">
          <div className="font-semibold text-ink-primary">
            {resolveFinanceMerchantName(refund, merchantNames)}
          </div>
          <div className="text-dense text-ink-muted">
            收款单 <CopyId id={refund.paymentId} />
          </div>
        </div>
      ),
    },
    {
      title: "原付款渠道",
      key: "channel",
      width: 170,
      render: (_, refund) => {
        const payment = paymentById.get(refund.paymentId);
        const channel = payment?.channel ?? "UNKNOWN";
        return (
          <div className="space-y-0.5">
            <div className="font-medium text-ink-primary">
              {paymentChannelDisplay(channel, health?.wechatPaySimulator)}
            </div>
            {(channel === "TEST" ||
              (channel === "WECHAT" && health?.wechatPaySimulator)) && (
              <div className="text-dense text-status-warning-orange">
                模拟通道 · 非真实资金
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "应退金额",
      key: "amount",
      width: 130,
      render: (_, refund) => (
        <strong className="font-semibold text-ink-primary">
          {formatMoneyFromCents(refund.amountCents)}
        </strong>
      ),
    },
    {
      title: "退款回执单号",
      key: "receipt",
      width: 220,
      render: (_, refund) => (
        <div className="space-y-0.5">
          {refund.providerRefundNo ? (
            <>
              <CopyId id={refund.providerRefundNo} full />
              <div className="whitespace-nowrap text-dense text-ink-muted tabular-nums">
                {refund.providerRefundedAt
                  ? `渠道退回 ${formatShanghaiDateTime(refund.providerRefundedAt)}`
                  : refund.confirmedAt
                    ? formatShanghaiDateTime(refund.confirmedAt)
                    : "已确认"}
              </div>
              {refund.providerRefundedAt &&
                refund.confirmedAt &&
                formatShanghaiDateTime(refund.providerRefundedAt) !==
                  formatShanghaiDateTime(refund.confirmedAt) && (
                  <div className="whitespace-nowrap text-dense text-ink-muted tabular-nums">
                    入账确认 {formatShanghaiDateTime(refund.confirmedAt)}
                  </div>
                )}
            </>
          ) : refund.state === "CANCELLED" ? (
            <span className="text-dense text-ink-muted">已取消（无出金）</span>
          ) : (
            <span className="text-dense text-ink-muted">待执行退款</span>
          )}
          {refund.authorizedBy && (
            <div className="text-dense text-ink-muted">
              复核人 <CopyId id={refund.authorizedBy} />
            </div>
          )}
        </div>
      ),
    },
    {
      title: "状态",
      key: "state",
      width: 150,
      render: (_, refund) => (
        <ConsoleStatusTag domain="financeRefund" code={refund.state} />
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 240,
      render: (_, refund) => {
        const payment = paymentById.get(refund.paymentId);
        const channel = payment?.channel ?? "UNKNOWN";
        const isWechat = channel === "WECHAT";
        const blocked = isMakerCheckerBlocked(
          refund.ownerId,
          refund.merchantId,
        );
        const policy = evaluateRefundRowActions({
          refund,
          isWechat,
          paymentMissing: !payment,
          canVerify,
          makerCheckerBlocked: blocked,
          currentUserId,
          health,
        });

        if (policy.isAbnormal) {
          return (
            <div className="space-y-1">
              <Space wrap size={6}>
                <Button
                  size="small"
                  disabled={Boolean(policy.offlineDisabledReason)}
                  title={policy.offlineDisabledReason}
                  onClick={() =>
                    setAbnormalModal({
                      refund,
                      payment: paymentById.get(refund.paymentId),
                    })
                  }
                >
                  登记线下退款收口
                </Button>
                {refund.providerStatus === "CLOSED" && (
                  <Button
                    size="small"
                    disabled={!canVerify || blocked}
                    onClick={() => setCancelModal(refund)}
                  >
                    取消零出金退款
                  </Button>
                )}
              </Space>
              {policy.offlineMakerCheckerReason && (
                <div className="text-dense text-status-warning-orange">
                  {policy.offlineMakerCheckerReason}
                </div>
              )}
            </div>
          );
        }

        if (policy.actionable) {
          return (
            <div className="space-y-1">
              <Space wrap size={6}>
                <Button
                  size="small"
                  type="primary"
                  disabled={Boolean(policy.onlineDisabledReason)}
                  title={policy.onlineDisabledReason}
                  onClick={() =>
                    setRefundModal({
                      refund,
                      payment: paymentById.get(refund.paymentId),
                    })
                  }
                >
                  {isWechat
                    ? health?.wechatPaySimulator
                      ? "执行模拟微信退款"
                      : "执行微信退款"
                    : "确认退款完成"}
                </Button>
                {policy.isStaleUnknown && (
                  <Button
                    size="small"
                    disabled={Boolean(policy.offlineDisabledReason)}
                    title={policy.offlineDisabledReason}
                    onClick={() =>
                      setAbnormalModal({
                        refund,
                        payment: paymentById.get(refund.paymentId),
                      })
                    }
                  >
                    登记线下退款收口
                  </Button>
                )}
                {refund.state === "REQUESTED" && (
                  <Button
                    size="small"
                    disabled={!canVerify || blocked}
                    onClick={() => setCancelModal(refund)}
                  >
                    取消退款单
                  </Button>
                )}
              </Space>
              {(policy.selfRequestedBlocked ||
                policy.offlineMakerCheckerReason) && (
                <div className="text-dense text-status-warning-orange">
                  {policy.offlineMakerCheckerReason ??
                    "本人发起的退款需另一位财务复核"}
                </div>
              )}
            </div>
          );
        }

        return <span className="text-dense text-ink-muted">—</span>;
      },
    },
  ];

  return (
    <>
      <ConsoleTableCard<PlatformRefundItem>
        toolbarExtra={
          canVerify ? (
            <Button
              size="small"
              onClick={() => setApprovedDrawerOpen(true)}
            >
              待发起退款的已批售后单
            </Button>
          ) : undefined
        }
        error={
          error
            ? {
                title: "读取退款执行列表失败",
                message: error.message,
                onRetry,
              }
            : null
        }
        columns={columns}
        dataSource={visibleRefunds}
        rowKey="id"
        loading={loading}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={onLoadMore}
        emptyTitle="暂无退款单记录"
        emptyDescription="售后审核通过并生成退款申请单后将在此展示"
      />

      <ApprovedAfterSalesRefundDrawer
        open={approvedDrawerOpen}
        userId={userId}
        canVerify={canVerify}
        isMakerCheckerBlocked={isMakerCheckerBlocked}
        onClose={() => setApprovedDrawerOpen(false)}
        onFinanceMutated={onFinanceMutated}
        onNotify={onNotify}
      />

      <RefundConfirmAndCancelModals
        userId={userId}
        refundModal={refundModal}
        cancelModal={cancelModal}
        merchantNames={merchantNames}
        health={health}
        onCloseRefund={() => setRefundModal(null)}
        onCloseCancel={() => setCancelModal(null)}
        onFinanceMutated={onFinanceMutated}
        onNotify={onNotify}
      />

      <AbnormalRefundResolveModal
        userId={userId}
        target={abnormalModal}
        merchantNames={merchantNames}
        onClose={() => setAbnormalModal(null)}
        onFinanceMutated={onFinanceMutated}
        onNotify={onNotify}
      />
    </>
  );
}
