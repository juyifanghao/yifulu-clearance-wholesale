import { Button, Space } from "antd";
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
  onOpenBankVerify: (
    payment: PlatformPaymentItem,
    voucher: PlatformVoucherItem,
  ) => void;
  onOpenBankClaim: (payment: PlatformPaymentItem) => void;
  onOpenReverseLate: (payment: PlatformPaymentItem) => void;
  onSwitchTab?: (tab: "refunds") => void;
}) {
  return (
    <Space wrap size={4}>
      {closingOrder && (
        <Button
          size="small"
          danger
          disabled={Boolean(verifyPermOrMakerReason)}
          title={verifyPermOrMakerReason}
          onClick={() => onOpenCloseUnpaid(payment)}
        >
          关闭超时未付单
        </Button>
      )}
      {payment.channel === "TEST" && payment.state === "PENDING" && (
        <Button
          size="small"
          type="primary"
          disabled={Boolean(testDisabledReason)}
          title={testDisabledReason}
          onClick={() => onOpenTestConfirm(payment)}
        >
          确认模拟入账
        </Button>
      )}
      {showBankVerify && (
        <Button
          size="small"
          type="primary"
          disabled={Boolean(bankDisabledReason)}
          title={bankDisabledReason}
          onClick={() => voucher && onOpenBankVerify(payment, voucher)}
        >
          核验水单
        </Button>
      )}
      {showBankClaim && (
        <Button
          size="small"
          disabled={Boolean(
            verifyPermOrMakerReason ?? bankTransferDisabledReason,
          )}
          title={verifyPermOrMakerReason ?? bankTransferDisabledReason}
          onClick={() => onOpenBankClaim(payment)}
        >
          登记无水单银行到账
        </Button>
      )}
      {payment.channel === "WECHAT" && payment.state === "PENDING" && (
        <span className="text-dense text-ink-muted">待买家付款</span>
      )}
      {lateException && !lateRefund && (
        <Button
          size="small"
          danger
          disabled={Boolean(verifyPermOrMakerReason)}
          title={verifyPermOrMakerReason}
          onClick={() => onOpenReverseLate(payment)}
        >
          退回逾期到账
        </Button>
      )}
      {lateException && lateRefund && lateRefund.state !== "SUCCEEDED" && (
        <Button size="small" onClick={() => onSwitchTab?.("refunds")}>
          去执行退款
        </Button>
      )}
      {payment.state !== "PENDING" &&
        !lateException &&
        !showBankVerify &&
        !showBankClaim && <span className="text-dense text-ink-muted">—</span>}
      {lateException && lateRefund?.state === "SUCCEEDED" && (
        <span className="text-dense text-ink-muted">—</span>
      )}
    </Space>
  );
}
