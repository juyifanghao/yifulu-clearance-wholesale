import type {
  PlatformPaymentItem,
  PlatformRefundItem,
  PlatformVoucherItem,
} from "../../../types";

export function PaymentRowActions({
  payment,
  voucher,
  closingOrder,
  lateException,
  lateRefund,
  verifyPermOrMakerReason,
  testDisabledReason,
  showBankVerify,
  showBankClaim,
  bankDisabledReason,
  bankTransferDisabledReason,
  onOpenCloseUnpaid,
  onOpenTestConfirm,
  onOpenBankVerify,
  onOpenBankClaim,
  onOpenReverseLate,
  onSwitchTab,
}: {
  payment: PlatformPaymentItem;
  voucher?: PlatformVoucherItem;
  closingOrder: boolean;
  lateException: boolean;
  lateRefund?: PlatformRefundItem;
  verifyPermOrMakerReason?: string;
  testDisabledReason?: string;
  showBankVerify: boolean;
  showBankClaim: boolean;
  bankDisabledReason?: string;
  bankTransferDisabledReason?: string;
  onOpenCloseUnpaid: (payment: PlatformPaymentItem) => void;
  onOpenTestConfirm: (payment: PlatformPaymentItem) => void;
  onOpenBankVerify: (payment: PlatformPaymentItem, voucher: PlatformVoucherItem) => void;
  onOpenBankClaim: (payment: PlatformPaymentItem) => void;
  onOpenReverseLate: (payment: PlatformPaymentItem) => void;
  onSwitchTab?: (tab: "refunds") => void;
}) {
  return (
    <span className="row-actions">
      {closingOrder && (
        <button
          type="button"
          className="link-button link-orange"
          disabled={Boolean(verifyPermOrMakerReason)}
          title={verifyPermOrMakerReason}
          onClick={() => onOpenCloseUnpaid(payment)}
        >
          关闭超时未付单
        </button>
      )}
      {payment.channel === "TEST" && payment.state === "PENDING" && (
        <button
          type="button"
          className="link-button link-green"
          disabled={Boolean(testDisabledReason)}
          title={testDisabledReason}
          onClick={() => onOpenTestConfirm(payment)}
        >
          确认模拟入账
        </button>
      )}
      {showBankVerify && (
        <button
          type="button"
          className="link-button link-blue"
          disabled={Boolean(bankDisabledReason)}
          title={bankDisabledReason}
          onClick={() => voucher && onOpenBankVerify(payment, voucher)}
        >
          核验水单
        </button>
      )}
      {showBankClaim && (
        <button
          type="button"
          className="link-button link-green"
          disabled={Boolean(verifyPermOrMakerReason ?? bankTransferDisabledReason)}
          title={verifyPermOrMakerReason ?? bankTransferDisabledReason}
          onClick={() => onOpenBankClaim(payment)}
        >
          登记无水单银行到账
        </button>
      )}
      {payment.channel === "WECHAT" && payment.state === "PENDING" && (
        <span className="muted-text">待买家付款</span>
      )}
      {lateException && !lateRefund && (
        <button
          type="button"
          className="link-button link-red"
          disabled={Boolean(verifyPermOrMakerReason)}
          title={verifyPermOrMakerReason}
          onClick={() => onOpenReverseLate(payment)}
        >
          退回逾期到账
        </button>
      )}
      {lateException && lateRefund && lateRefund.state !== "SUCCEEDED" && (
        <button
          type="button"
          className="link-button link-orange"
          onClick={() => onSwitchTab?.("refunds")}
        >
          去执行退款
        </button>
      )}
      {payment.state !== "PENDING" &&
        !lateException &&
        !showBankVerify &&
        !showBankClaim && <span className="muted-text">—</span>}
      {lateException && lateRefund?.state === "SUCCEEDED" && (
        <span className="muted-text">—</span>
      )}
    </span>
  );
}
