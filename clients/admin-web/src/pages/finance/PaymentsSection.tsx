import { toLocalDateTimeInputValue } from "../../domain/dateTime";
import { resolveFinanceMerchantName } from "../../domain/financeMerchant";
import { centsToYuanInput, formatMoneyFromCents } from "../../domain/money";
import { voucherStatusLabel } from "../../domain/voucherSelection";
import { useCallback, useMemo, useState } from "react";
import type { CommandsBankVerify } from "../../generated/contracts";
import { api } from "../../services/api";
import type {
  HealthStatus,
  PlatformPaymentItem,
  PlatformRefundItem,
  PlatformVoucherItem,
  ToastMessage,
} from "../../types";
import { BankClaimModal } from "../../components/BankClaimModal";
import { CopyId, EmptyState, StatusBadge } from "../../components/ui";
import {
  financePaymentStateDisplay,
  formatPayeeAccount,
  formatShanghaiDateTime,
  paymentChannelDisplay,
} from "../../constants/domainLabels";
import { BankVerificationDrawer } from "./payments/BankVerificationDrawer";
import { PaymentActionModals } from "./payments/PaymentActionModals";
import { PaymentRowActions } from "./payments/PaymentRowActions";
import { useFinanceWriteGuard } from "../../utils/useFinanceWriteGuard";
import {
  createInitialBankVerificationDraft,
  resolveBankPaymentRowDecision,
  resolveBankTransferDisabledReason,
  type BankVerificationTarget,
} from "./payments/paymentsVerificationModel";

export function PaymentsSection({
  visiblePayments,
  latestVoucherByPayment,
  orderStateById,
  lateRefundByOrderId,
  merchantNames,
  health,
  canVerify,
  isMakerCheckerBlocked,
  onMutated,
  onDemoPaymentConfirmed,
  onDemoPaymentClosed,
  onSwitchTab,
  onNotify,
}: {
  visiblePayments: PlatformPaymentItem[];
  latestVoucherByPayment: Map<string, PlatformVoucherItem>;
  orderStateById?: Map<string, string>;
  lateRefundByOrderId?: Map<string, PlatformRefundItem>;
  merchantNames: Map<string, string>;
  health: HealthStatus | null;
  canVerify: boolean;
  isMakerCheckerBlocked: (ownerId: string, merchantId: string) => boolean;
  onMutated: () => Promise<void>;
  onDemoPaymentConfirmed: (paymentId: string, providerTradeNo: string) => void;
  onDemoPaymentClosed?: (paymentId: string, orderId: string) => void;
  onSwitchTab?: (tab: "refunds") => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [subFilter, setSubFilter] = useState<
    "ALL" | "PENDING" | "CLOSING" | "EXCEPTION" | "SUCCEEDED"
  >("ALL");
  const [testModal, setTestModal] = useState<PlatformPaymentItem | null>(null);
  const [bankModal, setBankModal] = useState<BankVerificationTarget | null>(null);
  const [closeModal, setCloseModal] = useState<PlatformPaymentItem | null>(null);
  const [reverseModal, setReverseModal] = useState<PlatformPaymentItem | null>(null);
  const [claimModalState, setClaimModalState] = useState<{
    open: boolean;
    preset: PlatformPaymentItem | null;
  }>({ open: false, preset: null });
  const { isMounted } = useFinanceWriteGuard();

  const isClosingPayment = useCallback(
    (payment: PlatformPaymentItem): boolean =>
      orderStateById?.get(payment.orderId) === "CLOSING" &&
      payment.state === "PENDING" &&
      (payment.channel === "BANK" || payment.channel === "TEST"),
    [orderStateById],
  );

  const isLateExceptionPayment = useCallback(
    (payment: PlatformPaymentItem): boolean =>
      orderStateById?.get(payment.orderId) === "PAYMENT_EXCEPTION" &&
      payment.state === "SUCCEEDED",
    [orderStateById],
  );

  const counts = useMemo(
    () => ({
      pending: visiblePayments.filter(
        (p) => p.state === "PENDING" && !isClosingPayment(p),
      ).length,
      closing: visiblePayments.filter(isClosingPayment).length,
      exception: visiblePayments.filter(
        (p) =>
          isLateExceptionPayment(p) &&
          lateRefundByOrderId?.get(p.orderId)?.state !== "SUCCEEDED",
      ).length,
      succeeded: visiblePayments.filter((p) => p.state === "SUCCEEDED").length,
    }),
    [visiblePayments, isClosingPayment, isLateExceptionPayment, lateRefundByOrderId],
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
      return visiblePayments.filter((p) => p.state === "SUCCEEDED");
    }
    return visiblePayments;
  }, [visiblePayments, subFilter, isClosingPayment, isLateExceptionPayment]);

  const openTestConfirm = (payment: PlatformPaymentItem) => {
    setTestModal(payment);
  };

  const openBankVerify = (
    payment: PlatformPaymentItem,
    voucher: PlatformVoucherItem,
  ) => {
    const bankReceivedAt = toLocalDateTimeInputValue(new Date());
    const bankAmountYuan = centsToYuanInput(payment.amountCents);
    setBankModal({
      payment,
      voucher,
      initialDraft: createInitialBankVerificationDraft({
        bankAmountYuan,
        bankReceivedAt,
      }),
    });
  };

  const submitBankVerify = async (
    payload: CommandsBankVerify,
    target: BankVerificationTarget,
  ) => {
    let orderBecamePaymentException = false;
    if (api.isLive()) {
      await api.runCommand("payment.verifyBank", payload);
      if (payload.approve && isMounted()) {
        const latestOrd = await api
          .resource<{ state?: string }>("orders", target.payment.orderId)
          .catch(() => null);
        orderBecamePaymentException = latestOrd?.state === "PAYMENT_EXCEPTION";
      }
      if (!isMounted()) return;
      await onMutated();
    }
    if (!isMounted()) return;
    if (!payload.approve) {
      onNotify("银行转账水单已驳回，已通知买家核实重传", "info");
    } else if (orderBecamePaymentException) {
      onNotify(
        "银行到账已登记，因超过锁库截止时间已转入异常收款（请由另一财务复核退款）",
        "warning",
      );
    } else {
      onNotify("银行对公转账核验通过，关联订单已入账放行", "success");
    }
  };

  const openCloseUnpaid = (payment: PlatformPaymentItem) => {
    setCloseModal(payment);
  };

  const openReverseLate = (payment: PlatformPaymentItem) => {
    setReverseModal(payment);
  };

  const bankTransferDisabledReason = resolveBankTransferDisabledReason(
    api.isLive(),
    health,
  );

  return (
    <>
      <div className="finance-subfilter-bar">
        {(
          [
            { key: "ALL", label: "全部收款", count: visiblePayments.length },
            { key: "PENDING", label: "待核验入账", count: counts.pending },
            { key: "CLOSING", label: "待核实关单", count: counts.closing },
            { key: "EXCEPTION", label: "逾期到账", count: counts.exception },
            { key: "SUCCEEDED", label: "已到账", count: counts.succeeded },
          ] as const
        ).map((pill) => (
          <button
            key={pill.key}
            type="button"
            className={`quick-pill ${subFilter === pill.key ? "is-active" : ""}`}
            onClick={() => setSubFilter(pill.key)}
          >
            {pill.label}（{pill.count}）
          </button>
        ))}
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          disabled={!canVerify || Boolean(bankTransferDisabledReason)}
          title={!canVerify ? "需财务核验权限" : bankTransferDisabledReason}
          onClick={() => setClaimModalState({ open: true, preset: null })}
        >
          登记无水单银行到账
        </button>
      </div>
      <div className="data-table finance-payments-table">
        <div className="data-thead">
          <span>收款单 / 订单</span>
          <span>收款商家与账户</span>
          <span>收款渠道</span>
          <span>应收/实收金额</span>
          <span>渠道流水 / 水单</span>
          <span>状态</span>
          <span>操作</span>
        </div>
        {filteredPayments.map((payment) => {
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
          const testDisabledReason =
            verifyPermOrMakerReason ??
            (api.isLive() && (!health?.testPayments || health?.liveMode)
              ? "当前未启用测试收款通道"
              : undefined);
          const { showBankVerify, showBankClaim, bankDisabledReason } =
            resolveBankPaymentRowDecision({
              payment,
              voucher,
              canVerify,
              isMakerCheckerBlocked: blocked,
              bankTransferDisabledReason,
            });
          return (
            <div className="data-tr" key={payment.id}>
              <span>
                <CopyId id={payment.id} />
                <small>
                  订单 <CopyId id={payment.orderId} />
                </small>
              </span>
              <span>
                <b>{resolveFinanceMerchantName(payment, merchantNames)}</b>
                <small>{formatPayeeAccount(payment.payeeRef)}</small>
              </span>
              <span>
                <b>
                  {paymentChannelDisplay(
                    payment.channel,
                    health?.wechatPaySimulator,
                  )}
                </b>
                {(payment.channel === "TEST" ||
                  (payment.channel === "WECHAT" &&
                    health?.wechatPaySimulator)) && (
                  <small className="warning-text">模拟通道 · 非真实资金</small>
                )}
              </span>
              <span>
                <strong className="price-text">
                  {formatMoneyFromCents(payment.amountCents)}
                </strong>
                {payment.refundedCents > 0 && (
                  <small>已退 {formatMoneyFromCents(payment.refundedCents)}</small>
                )}
              </span>
              <span>
                {payment.providerTradeNo ? (
                  <>
                    <CopyId id={payment.providerTradeNo} />
                    <small>
                      {payment.paidAt
                        ? formatShanghaiDateTime(payment.paidAt)
                        : "已确认"}
                    </small>
                  </>
                ) : voucher ? (
                  <>
                    <CopyId id={voucher.id} />
                    <small>
                      {voucherStatusLabel(voucher.state)}
                      {voucher.submittedAt
                        ? ` · ${formatShanghaiDateTime(voucher.submittedAt)}`
                        : ""}
                    </small>
                  </>
                ) : (
                  <span className="muted-text">待付款回执</span>
                )}
              </span>
              <span>
                <StatusBadge
                  status={
                    closingOrder
                      ? "待核实关单"
                      : lateException
                        ? lateRefund?.state === "SUCCEEDED"
                          ? "异常已退回"
                          : lateRefund
                            ? "冲正待打款"
                            : "付款异常"
                        : financePaymentStateDisplay(payment.state)
                  }
                  tone={
                    closingOrder
                      ? "orange"
                      : lateException
                        ? lateRefund?.state === "SUCCEEDED"
                          ? "green"
                          : lateRefund
                            ? "orange"
                            : "red"
                        : undefined
                  }
                />
              </span>
              <PaymentRowActions
                payment={payment}
                voucher={voucher}
                closingOrder={closingOrder}
                lateException={lateException}
                lateRefund={lateRefund}
                verifyPermOrMakerReason={verifyPermOrMakerReason}
                testDisabledReason={testDisabledReason}
                showBankVerify={showBankVerify}
                showBankClaim={showBankClaim}
                bankDisabledReason={bankDisabledReason}
                bankTransferDisabledReason={bankTransferDisabledReason}
                onOpenCloseUnpaid={openCloseUnpaid}
                onOpenTestConfirm={openTestConfirm}
                onOpenBankVerify={openBankVerify}
                onOpenBankClaim={(target) => setClaimModalState({ open: true, preset: target })}
                onOpenReverseLate={openReverseLate}
                onSwitchTab={onSwitchTab}
              />
            </div>
          );
        })}
      </div>
      {filteredPayments.length === 0 && (
        <EmptyState
          title="暂无匹配收款单记录"
          desc="切换上方状态筛选或等待买家发起订单付款"
        />
      )}

      <PaymentActionModals
        testModal={testModal}
        closeModal={closeModal}
        reverseModal={reverseModal}
        onCloseTest={() => setTestModal(null)}
        onCloseUnpaid={() => setCloseModal(null)}
        onCloseReverse={() => setReverseModal(null)}
        onMutated={onMutated}
        onDemoPaymentConfirmed={onDemoPaymentConfirmed}
        onDemoPaymentClosed={onDemoPaymentClosed}
        onNotify={onNotify}
      />

      {/* Bank Voucher Verification Right Drawer */}
      <BankVerificationDrawer
        target={bankModal}
        merchantNames={merchantNames}
        onClose={() => setBankModal(null)}
        onSubmitVerify={submitBankVerify}
      />

      <BankClaimModal
        open={claimModalState.open}
        preset={claimModalState.preset}
        onClose={() => setClaimModalState({ open: false, preset: null })}
        onSubmitClaim={async (payload) => {
          let orderBecamePaymentException = false;
          if (api.isLive()) {
            await api.runCommand("payment.claimBank", payload);
            if (!isMounted()) return;
            const latestOrd = await api
              .resource<{ state?: string }>("orders", payload.orderId)
              .catch(() => null);
            orderBecamePaymentException = latestOrd?.state === "PAYMENT_EXCEPTION";
            if (!isMounted()) return;
            await onMutated();
          }
          if (!isMounted()) return;
          if (orderBecamePaymentException) {
            onNotify(
              "无水单银行到账已登记，因原订单已超期或关闭已转入异常收款（请由另一财务复核原路退款）",
              "warning",
            );
          } else {
            onNotify("无水单银行对公到账已登记确认，订单收款状态已更新", "success");
          }
        }}
      />
    </>
  );
}
