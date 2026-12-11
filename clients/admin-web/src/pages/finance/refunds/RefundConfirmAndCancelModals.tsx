import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, DatePicker, Descriptions, Input, Modal, Space } from "antd";
import dayjs from "dayjs";
import { CopyId } from "../../../components/ui";
import { paymentChannelDisplay } from "../../../constants/domainLabels";
import { toLocalDateTimeInputValue } from "../../../domain/dateTime";
import { resolveFinanceMerchantName } from "../../../domain/financeMerchant";
import { formatMoneyFromCents } from "../../../domain/money";
import {
  useCancelRefundMutation,
  useExecuteRefundMutation,
} from "../../../queries/financeQueries";
import { formatClientError } from "../../../services/httpClient";
import type {
  HealthStatus,
  PlatformPaymentItem,
  PlatformRefundItem,
  ToastMessage,
} from "../../../types";
import { shortId } from "../../../utils/format";
import {
  MAX_REFUND_REFERENCE_LENGTH,
  validateRefundReference,
} from "./refundActionRules";

export interface RefundModalTarget {
  refund: PlatformRefundItem;
  payment?: PlatformPaymentItem;
}

export function RefundConfirmAndCancelModals({
  userId,
  refundModal,
  cancelModal,
  merchantNames,
  health,
  onCloseRefund,
  onCloseCancel,
  onFinanceMutated,
  onNotify,
}: {
  userId?: string;
  refundModal: RefundModalTarget | null;
  cancelModal: PlatformRefundItem | null;
  merchantNames: Map<string, string>;
  health: HealthStatus | null;
  onCloseRefund: () => void;
  onCloseCancel: () => void;
  onFinanceMutated?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [refundExternalRef, setRefundExternalRef] = useState("");
  const [refundedAtInput, setRefundedAtInput] = useState("");
  const [cancelReasonInput, setCancelReasonInput] = useState("");
  const [modalError, setModalError] = useState("");

  useEffect(() => {
    if (!refundModal) return;
    setModalError("");
    setRefundExternalRef(`REF_FACT_${refundModal.refund.id.slice(-8)}`);
    setRefundedAtInput(toLocalDateTimeInputValue(new Date()));
  }, [refundModal]);

  useEffect(() => {
    if (!cancelModal) return;
    setModalError("");
    setCancelReasonInput("");
  }, [cancelModal]);

  const executeRefundMutation = useExecuteRefundMutation(userId, {
    onSuccess: (result) => {
      onFinanceMutated?.();
      onNotify(
        result.isWechat
          ? result.wechatExecuting
            ? "已提交微信退款申请，正在原路退回中"
            : health?.wechatPaySimulator
              ? "模拟微信退款已执行完成（演示通道，未发生真实扣退）"
              : "微信原路退款已执行完成"
          : "退款打款回执已核验确认",
        "success",
      );
      onCloseRefund();
    },
    onError: (cause) =>
      setModalError(formatClientError(cause, "platform", "退款执行失败")),
  });

  const cancelRefundMutation = useCancelRefundMutation(userId, {
    onSuccess: () => {
      onFinanceMutated?.();
      onNotify("已取消零出金退款单并释放订单冻结退款预算", "success");
      onCloseCancel();
    },
    onError: (cause) =>
      setModalError(formatClientError(cause, "platform", "取消退款单失败")),
  });

  const submitRefundAction = (event: FormEvent) => {
    event.preventDefault();
    if (!refundModal) return;
    const { refund, payment } = refundModal;
    if (!payment) {
      setModalError("原收款单渠道信息尚未加载完成，请关闭弹窗刷新账单后再试");
      return;
    }
    const isWechat = payment.channel === "WECHAT";
    if (isWechat) {
      setModalError("");
      executeRefundMutation.submit({ kind: "wechat", refundId: refund.id });
      return;
    }
    const checkedExternalRef = validateRefundReference(
      refundExternalRef,
      "请填写银行或渠道退款回执单号",
      "退款回执流水号最多 160 个字符，请精简后重试",
    );
    if (!checkedExternalRef.ok) {
      setModalError(checkedExternalRef.error);
      return;
    }
    let isoRefundedAt: string | null = null;
    const trimmedTime = refundedAtInput.trim();
    if (!trimmedTime) {
      if (payment.channel === "BANK" && health?.liveMode) {
        setModalError("正式环境确认银行退款请填写银行回单退款成功时间");
        return;
      }
    } else {
      let parsedMs = Date.parse(trimmedTime);
      if (Number.isNaN(parsedMs)) {
        setModalError("请填写有效的退款成功时间");
        return;
      }
      if (payment.paidAt) {
        const paidMs = Date.parse(payment.paidAt);
        if (
          !Number.isNaN(paidMs) &&
          parsedMs < paidMs &&
          paidMs <= Date.now() + 5_000 &&
          Math.floor(parsedMs / 60_000) === Math.floor(paidMs / 60_000)
        ) {
          parsedMs = paidMs;
        }
      }
      isoRefundedAt = new Date(parsedMs).toISOString();
    }
    setModalError("");
    executeRefundMutation.submit({
      kind: "offline",
      refundId: refund.id,
      amountCents: refund.amountCents,
      externalReference: refundExternalRef.trim(),
      refundedAt: isoRefundedAt,
    });
  };

  const submitCancelRefund = (event: FormEvent) => {
    event.preventDefault();
    if (!cancelModal) return;
    const trimmedReason = cancelReasonInput.trim();
    if (!trimmedReason) {
      setModalError("请填写取消零出金退款单的核实原因");
      return;
    }
    if (trimmedReason.length > 1000) {
      setModalError("取消核实说明最多 1000 个字符，请精简后重试");
      return;
    }
    setModalError("");
    cancelRefundMutation.submit({
      refundId: cancelModal.id,
      reason: trimmedReason,
    });
  };

  const parsedRefundDate =
    refundedAtInput && dayjs(refundedAtInput).isValid()
      ? dayjs(refundedAtInput)
      : null;

  return (
    <>
      <Modal
        open={Boolean(refundModal)}
        destroyOnHidden
        mask={{ closable: !executeRefundMutation.isPending }}
        closable={!executeRefundMutation.isPending}
        onCancel={() => !executeRefundMutation.isPending && onCloseRefund()}
        title={
          <div>
            <div className="text-base font-semibold text-ink-primary">
              {refundModal?.payment?.channel === "WECHAT"
                ? health?.wechatPaySimulator
                  ? "执行模拟微信原路退款"
                  : "执行微信支付原路退款"
                : "确认退款打款完成"}
            </div>
            {refundModal && (
              <div className="text-dense font-normal text-ink-muted">
                所属商家：
                {resolveFinanceMerchantName(refundModal.refund, merchantNames)}
              </div>
            )}
          </div>
        }
        footer={
          <Space>
            <Button
              disabled={executeRefundMutation.isPending}
              onClick={onCloseRefund}
            >
              取消
            </Button>
            <Button
              type="primary"
              htmlType="submit"
              form="finance-refund-confirm-form"
              loading={executeRefundMutation.isPending}
            >
              {executeRefundMutation.isPending
                ? "执行中…"
                : refundModal?.payment?.channel === "WECHAT"
                  ? health?.wechatPaySimulator
                    ? "确认执行模拟微信退款"
                    : "确认执行微信退款"
                  : "确认退款完成"}
            </Button>
          </Space>
        }
      >
        {refundModal && (
          <form
            id="finance-refund-confirm-form"
            onSubmit={submitRefundAction}
            className="space-y-3.5 pt-1"
          >
            {(refundModal.payment?.channel === "TEST" ||
              (refundModal.payment?.channel === "WECHAT" &&
                health?.wechatPaySimulator)) && (
              <Alert
                type="warning"
                showIcon
                title="模拟资金通道 · 不发生真实资金划拨"
              />
            )}

            <Descriptions
              size="small"
              bordered
              column={2}
              items={[
                {
                  key: "id",
                  label: "退款单编号",
                  children: <CopyId id={refundModal.refund.id} />,
                },
                {
                  key: "order",
                  label: "关联订单",
                  children: (
                    <Space size={4} wrap>
                      <CopyId id={refundModal.refund.orderId} />
                      {refundModal.refund.afterSalesId && (
                        <CopyId id={refundModal.refund.afterSalesId} />
                      )}
                    </Space>
                  ),
                },
                {
                  key: "payment",
                  label: "原收款单与渠道",
                  children: (
                    <Space size={6} wrap>
                      <CopyId id={refundModal.refund.paymentId} />
                      <span>
                        {paymentChannelDisplay(
                          refundModal.payment?.channel,
                          health?.wechatPaySimulator,
                        )}
                      </span>
                    </Space>
                  ),
                },
                {
                  key: "amount",
                  label: "核定应退金额",
                  children: (
                    <strong>
                      {formatMoneyFromCents(refundModal.refund.amountCents)}
                    </strong>
                  ),
                },
                ...(refundModal.refund.requestedBy
                  ? [
                      {
                        key: "requestedBy",
                        label: "申请人",
                        children: (
                          <CopyId id={refundModal.refund.requestedBy} />
                        ),
                      },
                    ]
                  : []),
                ...(refundModal.refund.authorizedBy
                  ? [
                      {
                        key: "authorizedBy",
                        label: "复核人",
                        children: (
                          <CopyId id={refundModal.refund.authorizedBy} />
                        ),
                      },
                    ]
                  : []),
              ]}
            />

            {refundModal.payment?.channel !== "WECHAT" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-dense font-medium text-ink-secondary">
                    退款回执流水号{" "}
                    <em className="not-italic text-status-danger">*</em>
                  </span>
                  <Input
                    maxLength={MAX_REFUND_REFERENCE_LENGTH}
                    showCount
                    value={refundExternalRef}
                    onPaste={(e) => {
                      const pasted = e.clipboardData?.getData("text") ?? "";
                      if (pasted.trim().length > MAX_REFUND_REFERENCE_LENGTH) {
                        e.preventDefault();
                        setModalError(
                          "退款回执流水号最多 160 个字符，请精简后重试",
                        );
                      }
                    }}
                    onChange={(e) => {
                      setRefundExternalRef(e.target.value);
                      if (modalError) setModalError("");
                    }}
                    placeholder="例如：REF_FACT_20261124_01"
                    aria-label="退款回执流水号"
                  />
                </label>

                <div className="space-y-1">
                  <span className="text-dense font-medium text-ink-secondary">
                    渠道实际退款成功时间
                    {refundModal.payment?.channel === "BANK" &&
                      health?.liveMode && (
                        <>
                          {" "}
                          <em className="not-italic text-status-danger">*</em>
                        </>
                      )}
                  </span>
                  <DatePicker
                    showTime
                    format="YYYY-MM-DD HH:mm:ss"
                    value={parsedRefundDate}
                    onChange={(nextDate) =>
                      setRefundedAtInput(
                        nextDate && !Array.isArray(nextDate)
                          ? nextDate.format("YYYY-MM-DDTHH:mm:ss")
                          : "",
                      )
                    }
                    className="w-full"
                  />
                </div>
              </div>
            )}

            {modalError && <Alert type="error" showIcon title={modalError} />}
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(cancelModal)}
        destroyOnHidden
        mask={{ closable: !cancelRefundMutation.isPending }}
        closable={!cancelRefundMutation.isPending}
        onCancel={() => !cancelRefundMutation.isPending && onCloseCancel()}
        title={
          <div>
            <div className="text-base font-semibold text-ink-primary">
              取消零出金退款单并释放冻结额度
            </div>
            {cancelModal && (
              <div className="text-dense font-normal text-ink-muted">
                退款单：{shortId(cancelModal.id)} · 订单：
                {shortId(cancelModal.orderId)}
              </div>
            )}
          </div>
        }
        footer={
          <Space>
            <Button
              disabled={cancelRefundMutation.isPending}
              onClick={onCloseCancel}
            >
              返回
            </Button>
            <Button
              type="primary"
              htmlType="submit"
              form="finance-refund-cancel-form"
              loading={cancelRefundMutation.isPending}
            >
              {cancelRefundMutation.isPending
                ? "取消处理中…"
                : "确认取消并释放预算"}
            </Button>
          </Space>
        }
      >
        {cancelModal && (
          <form
            id="finance-refund-cancel-form"
            onSubmit={submitCancelRefund}
            className="space-y-3.5 pt-1"
          >
            <Alert
              type="warning"
              showIcon
              title="仅确认外部渠道未发生任何真实退款划扣（待执行或微信已确认关闭）时可取消；取消后将关闭关联售后单并释放订单冻结退款预算。"
            />
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                取消核实说明 <em className="not-italic text-status-danger">*</em>
              </span>
              <Input.TextArea
                rows={2}
                maxLength={1000}
                value={cancelReasonInput}
                onChange={(e) => {
                  setCancelReasonInput(e.target.value);
                  if (modalError) setModalError("");
                }}
                placeholder="填写核实零出金及买卖双方协商取消原因"
                aria-label="取消核实说明"
              />
            </label>
            {modalError && <Alert type="error" showIcon title={modalError} />}
          </form>
        )}
      </Modal>
    </>
  );
}
