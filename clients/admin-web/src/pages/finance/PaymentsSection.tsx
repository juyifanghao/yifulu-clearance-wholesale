import { useCallback, useMemo, useState } from "react";
import { Button, type TableColumnsType } from "antd";
import { BankClaimModal } from "../../components/BankClaimModal";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { CopyId } from "../../components/ui";
import {
  formatPayeeAccount,
  formatShanghaiDateTime,
  paymentChannelDisplay,
} from "../../constants/domainLabels";
import { toLocalDateTimeInputValue } from "../../domain/dateTime";
import { resolveFinanceMerchantName } from "../../domain/financeMerchant";
import { formatMoneyFromCents } from "../../domain/money";
import { voucherStatusLabel } from "../../domain/voucherSelection";
import {
  useClaimBankPaymentMutation,
  useVerifyBankVoucherMutation,
} from "../../queries/financeQueries";
import { formatClientError } from "../../services/httpClient";
import type {
  HealthStatus,
  PlatformPaymentItem,
  PlatformRefundItem,
  PlatformVoucherItem,
  ToastMessage,
} from "../../types";
import type { QueryErrorInfo } from "../../utils/queryError";
import { BankVerificationDrawer } from "./payments/BankVerificationDrawer";
import { PaymentActionModals } from "./payments/PaymentActionModals";
import { PaymentRowActions } from "./payments/PaymentRowActions";
import {
  createInitialBankVerificationDraft,
  resolveBankPaymentRowDecision,
  resolveBankTransferDisabledReason,
  type BankVerificationTarget,
} from "./payments/paymentsVerificationModel";

export function PaymentsSection({
  userId,
  visiblePayments,
  latestVoucherByPayment,
  orderStateById,
  lateRefundByOrderId,
  merchantNames,
  health,
  canVerify,
  loading = false,
  error = null,
  onRetry,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  isMakerCheckerBlocked,
  onFinanceMutated,
  onSwitchTab,
  onNotify,
}: {
  userId?: string;
  visiblePayments: PlatformPaymentItem[];
  latestVoucherByPayment: Map<string, PlatformVoucherItem>;
  orderStateById?: Map<string, string>;
  lateRefundByOrderId?: Map<string, PlatformRefundItem>;
  merchantNames: Map<string, string>;
  health: HealthStatus | null;
  canVerify: boolean;
  loading?: boolean;
  error?: QueryErrorInfo | null;
  onRetry?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  isMakerCheckerBlocked: (ownerId: string, merchantId: string) => boolean;
  onFinanceMutated?: () => void;
  onSwitchTab?: (tab: "refunds") => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [subFilter, setSubFilter] = useState<
    "ALL" | "PENDING" | "CLOSING" | "EXCEPTION" | "SUCCEEDED"
  >("ALL");
  const [testModal, setTestModal] = useState<PlatformPaymentItem | null>(null);
  const [bankModal, setBankModal] = useState<BankVerificationTarget | null>(null);
  const [closeModal, setCloseModal] = useState<PlatformPaymentItem | null>(null);
  const [wechatCloseModal, setWechatCloseModal] =
    useState<PlatformPaymentItem | null>(null);
  const [reverseModal, setReverseModal] = useState<PlatformPaymentItem | null>(
    null,
  );
  const [claimModalState, setClaimModalState] = useState<{
    open: boolean;
    preset: PlatformPaymentItem | null;
  }>({ open: false, preset: null });
  const [verifyError, setVerifyError] = useState("");
  const [claimError, setClaimError] = useState("");

  const isClosingPayment = useCallback(
    (payment: PlatformPaymentItem): boolean =>
      orderStateById?.get(payment.orderId) === "CLOSING" &&
      payment.state === "PENDING" &&
      (payment.channel === "BANK" ||
        payment.channel === "TEST" ||
        payment.channel === "WECHAT"),
    [orderStateById],
  );

  const isLateExceptionPayment = useCallback(
    (payment: PlatformPaymentItem): boolean => {
      if (payment.state !== "SUCCEEDED") return false;
      if (orderStateById?.get(payment.orderId) === "PAYMENT_EXCEPTION") {
        return true;
      }
      const lateRefund = lateRefundByOrderId?.get(payment.orderId);
      return Boolean(lateRefund && lateRefund.state !== "CANCELLED");
    },
    [orderStateById, lateRefundByOrderId],
  );

  const counts = useMemo(
    () => ({
      pending: visiblePayments.filter(
        (p) => p.state === "PENDING" && !isClosingPayment(p),
      ).length,
      closing: visiblePayments.filter(isClosingPayment).length,
      exception: visiblePayments.filter(isLateExceptionPayment).length,
      succeeded: visiblePayments.filter(
        (p) => p.state === "SUCCEEDED" && !isLateExceptionPayment(p),
      ).length,
    }),
    [visiblePayments, isClosingPayment, isLateExceptionPayment],
  );

  const filteredPayments = useMemo(() => {
    if (subFilter === "PENDING") {
      return visiblePayments.filter(
        (p) => p.state === "PENDING" && !isClosingPayment(p),
      );
    }
    if (subFilter === "CLOSING") {
      return visiblePayments.filter(isClosingPayment);
    }
    if (subFilter === "EXCEPTION") {
      return visiblePayments.filter(isLateExceptionPayment);
    }
    if (subFilter === "SUCCEEDED") {
      return visiblePayments.filter(
        (p) => p.state === "SUCCEEDED" && !isLateExceptionPayment(p),
      );
    }
    return visiblePayments;
  }, [visiblePayments, subFilter, isClosingPayment, isLateExceptionPayment]);

  const verifyBankMutation = useVerifyBankVoucherMutation(userId, {
    onSuccess: (result) => {
      onFinanceMutated?.();
      setBankModal(null);
      setVerifyError("");
      if (!result.approve) {
        onNotify("银行转账水单已驳回，已通知买家核实重传", "info");
      } else if (result.preVerifiedOnly) {
        onNotify(
          "大额水单初核已登记，请由另一位独立财务完成二次复核放行",
          "info",
        );
      } else if (result.orderBecamePaymentException) {
        onNotify(
          "银行到账已登记，因超过锁库截止时间已转入异常收款（请由另一财务复核退款）",
          "warning",
        );
      } else {
        onNotify("银行对公转账核验通过，关联订单已入账放行", "success");
      }
    },
    onError: (cause) =>
      setVerifyError(formatClientError(cause, "platform", "银行凭证核验失败")),
  });

  const claimBankMutation = useClaimBankPaymentMutation(userId, {
    onSuccess: (result) => {
      onFinanceMutated?.();
      setClaimModalState({ open: false, preset: null });
      setClaimError("");
      if (result.preVerifiedOnly) {
        onNotify(
          "大额无水单到账初核已登记，请由另一位独立财务完成二次复核放行",
          "info",
        );
      } else if (result.orderBecamePaymentException) {
        onNotify(
          "无水单银行到账已登记，因原订单已超期或关闭已转入异常收款（请由另一财务复核原路退款）",
          "warning",
        );
      } else {
        onNotify("无水单银行对公到账已登记确认，订单收款状态已更新", "success");
      }
    },
    onError: (cause) =>
      setClaimError(
        formatClientError(cause, "platform", "无水单银行到账登记失败"),
      ),
  });

  const bankTransferDisabledReason = resolveBankTransferDisabledReason(health);

  const columns: TableColumnsType<PlatformPaymentItem> = [
    {
      title: "收款单 / 订单",
      key: "ids",
      width: 190,
      render: (_, payment) => (
        <div className="space-y-1">
          <div className="flex items-center gap-1 whitespace-nowrap text-dense text-ink-muted">
            <span>收款</span>
            <CopyId id={payment.id} />
          </div>
          <div className="flex items-center gap-1 whitespace-nowrap text-dense text-ink-muted">
            <span>订单</span>
            <CopyId id={payment.orderId} />
          </div>
        </div>
      ),
    },
    {
      title: "收款商家与账户",
      key: "merchant",
      width: 210,
      render: (_, payment) => (
        <div className="space-y-0.5">
          <div className="font-semibold text-ink-primary">
            {resolveFinanceMerchantName(payment, merchantNames)}
          </div>
          <div className="text-dense text-ink-muted">
            {formatPayeeAccount(payment.payeeRef)}
          </div>
        </div>
      ),
    },
    {
      title: "收款渠道",
      key: "channel",
      width: 170,
      render: (_, payment) => (
        <div className="space-y-0.5">
          <div className="font-medium text-ink-primary">
            {paymentChannelDisplay(payment.channel, health?.wechatPaySimulator)}
          </div>
          {(payment.channel === "TEST" ||
            (payment.channel === "WECHAT" && health?.wechatPaySimulator)) && (
            <div className="text-dense text-status-warning-orange">
              模拟通道 · 非真实资金
            </div>
          )}
        </div>
      ),
    },
    {
      title: "应收/实收金额",
      key: "amount",
      width: 145,
      render: (_, payment) => (
        <div className="space-y-0.5">
          <strong className="font-semibold text-ink-primary">
            {formatMoneyFromCents(payment.amountCents)}
          </strong>
          {payment.refundedCents > 0 && (
            <div className="text-dense text-ink-muted">
              已退 {formatMoneyFromCents(payment.refundedCents)}
            </div>
          )}
        </div>
      ),
    },
    {
      title: "渠道流水 / 水单",
      key: "reference",
      width: 220,
      render: (_, payment) => {
        const voucher = latestVoucherByPayment.get(payment.id);
        if (payment.providerTradeNo) {
          return (
            <div className="space-y-0.5">
              <CopyId id={payment.providerTradeNo} full />
              <div className="whitespace-nowrap text-dense text-ink-muted tabular-nums">
                {payment.paidAt
                  ? formatShanghaiDateTime(payment.paidAt)
                  : "已确认"}
              </div>
            </div>
          );
        }
        if (voucher) {
          return (
            <div className="space-y-0.5">
              <CopyId id={voucher.id} />
              <div className="whitespace-nowrap text-dense text-ink-muted tabular-nums">
                {voucherStatusLabel(voucher.state)}
                {voucher.submittedAt
                  ? ` · ${formatShanghaiDateTime(voucher.submittedAt)}`
                  : ""}
              </div>
            </div>
          );
        }
        return <span className="text-dense text-ink-muted">待付款回执</span>;
      },
    },
    {
      title: "状态",
      key: "state",
      width: 135,
      render: (_, payment) => {
        const voucher = latestVoucherByPayment.get(payment.id);
        const closingOrder = isClosingPayment(payment);
        const lateException = isLateExceptionPayment(payment);
        const lateRefund = lateException
          ? lateRefundByOrderId?.get(payment.orderId)
          : undefined;
        const isPreVerified =
          voucher?.state === "PRE_VERIFIED" ||
          (payment.state === "PENDING" && Boolean(payment.claimMakerBy));
        const statusCode = closingOrder
          ? "CLOSING"
          : lateException
            ? lateRefund?.state === "SUCCEEDED"
              ? "REFUNDED_EXCEPTION"
              : lateRefund
                ? "LATE_REFUND_PENDING"
                : "PAYMENT_EXCEPTION"
            : isPreVerified
              ? "PRE_VERIFIED"
              : payment.state;
        return <ConsoleStatusTag domain="financePayment" code={statusCode} />;
      },
    },
    {
      title: "操作",
      key: "actions",
      width: 210,
      fixed: "right",
      render: (_, payment) => {
        const voucher = latestVoucherByPayment.get(payment.id);
        const closingOrder = isClosingPayment(payment);
        const lateException = isLateExceptionPayment(payment);
        const lateRefund = lateException
          ? lateRefundByOrderId?.get(payment.orderId)
          : undefined;
        const blocked = isMakerCheckerBlocked(
          payment.ownerId,
          payment.merchantId,
        );
        const verifyPermOrMakerReason = !canVerify
          ? "需财务核验权限"
          : blocked
            ? "不能操作本人或所属商家的账款单据"
            : undefined;
        const claimDisabledReason =
          userId && payment.claimMakerBy && payment.claimMakerBy === userId
            ? "本人已提交大额初核，需另一位独立财务复核放行"
            : undefined;
        const testDisabledReason =
          verifyPermOrMakerReason ??
          (!health?.testPayments || health?.liveMode
            ? "当前未启用测试收款通道"
            : undefined);
        const wechatCloseDisabledReason =
          verifyPermOrMakerReason ??
          (health && !health.wechatPayments && !health.wechatPaySimulator
            ? "当前未启用微信支付通道"
            : undefined);
        const { showBankVerify, showBankClaim, bankDisabledReason } =
          resolveBankPaymentRowDecision({
            payment,
            voucher,
            canVerify,
            isMakerCheckerBlocked: blocked,
            currentUserId: userId,
            bankTransferDisabledReason,
          });
        return (
          <PaymentRowActions
            payment={payment}
            voucher={voucher}
            closingOrder={closingOrder}
            lateException={lateException}
            lateRefund={lateRefund}
            verifyPermOrMakerReason={verifyPermOrMakerReason}
            wechatCloseDisabledReason={wechatCloseDisabledReason}
            claimDisabledReason={claimDisabledReason}
            testDisabledReason={testDisabledReason}
            showBankVerify={showBankVerify}
            showBankClaim={showBankClaim}
            bankDisabledReason={bankDisabledReason}
            bankTransferDisabledReason={bankTransferDisabledReason}
            onOpenCloseUnpaid={setCloseModal}
            onOpenWechatClose={setWechatCloseModal}
            onOpenTestConfirm={setTestModal}
            onOpenBankVerify={(targetPayment, targetVoucher) => {
              setVerifyError("");
              setBankModal({
                payment: targetPayment,
                voucher: targetVoucher,
                initialDraft: createInitialBankVerificationDraft({
                  bankAmountYuan: "",
                  bankReceivedAt: toLocalDateTimeInputValue(new Date()),
                }),
              });
            }}
            onOpenBankClaim={(target) => {
              setClaimError("");
              setClaimModalState({ open: true, preset: target });
            }}
            onOpenReverseLate={setReverseModal}
            onSwitchTab={onSwitchTab}
          />
        );
      },
    },
  ];

  const subFilterPills = (
    [
      { key: "ALL", label: "全部收款", count: visiblePayments.length },
      { key: "PENDING", label: "待核验入账", count: counts.pending },
      { key: "CLOSING", label: "待核实关单", count: counts.closing },
      { key: "EXCEPTION", label: "逾期到账", count: counts.exception },
      { key: "SUCCEEDED", label: "已到账", count: counts.succeeded },
    ] as const
  ).map((pill) => (
    <Button
      key={pill.key}
      size="small"
      type={subFilter === pill.key ? "primary" : "default"}
      onClick={() => setSubFilter(pill.key)}
    >
      {pill.label}（{pill.count}）
    </Button>
  ));

  return (
    <>
      <ConsoleTableCard<PlatformPaymentItem>
        toolbar={subFilterPills}
        toolbarExtra={
          <Button
            size="small"
            disabled={!canVerify || Boolean(bankTransferDisabledReason)}
            title={!canVerify ? "需财务核验权限" : bankTransferDisabledReason}
            onClick={() => {
              setClaimError("");
              setClaimModalState({ open: true, preset: null });
            }}
          >
            登记无水单银行到账
          </Button>
        }
        error={
          error
            ? {
                title: "读取收款核验列表失败",
                message: error.message,
                onRetry,
              }
            : null
        }
        columns={columns}
        dataSource={filteredPayments}
        rowKey="id"
        loading={loading}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={onLoadMore}
        emptyTitle="暂无匹配收款单记录"
        emptyDescription="切换上方状态筛选或等待买家发起订单付款"
      />

      <PaymentActionModals
        userId={userId}
        testModal={testModal}
        closeModal={closeModal}
        wechatCloseModal={wechatCloseModal}
        reverseModal={reverseModal}
        onCloseTest={() => setTestModal(null)}
        onCloseUnpaid={() => setCloseModal(null)}
        onCloseWechatClose={() => setWechatCloseModal(null)}
        onCloseReverse={() => setReverseModal(null)}
        onFinanceMutated={onFinanceMutated}
        onNotify={onNotify}
      />

      <BankVerificationDrawer
        target={bankModal}
        merchantNames={merchantNames}
        dualCheckThresholdCents={health?.bankDualCheckThresholdCents ?? 500000}
        busy={verifyBankMutation.isPending}
        submitError={verifyError}
        onClearSubmitError={() => setVerifyError("")}
        onClose={() => setBankModal(null)}
        onSubmitVerify={(payload, target) => {
          setVerifyError("");
          verifyBankMutation.submit({
            orderId: target.payment.orderId,
            payload,
          });
        }}
      />

      <BankClaimModal
        open={claimModalState.open}
        preset={claimModalState.preset}
        dualCheckThresholdCents={health?.bankDualCheckThresholdCents ?? 500000}
        busy={claimBankMutation.isPending}
        submitError={claimError}
        onClearSubmitError={() => setClaimError("")}
        onClose={() => setClaimModalState({ open: false, preset: null })}
        onSubmitClaim={(payload) => {
          setClaimError("");
          claimBankMutation.submit(payload);
        }}
      />
    </>
  );
}
