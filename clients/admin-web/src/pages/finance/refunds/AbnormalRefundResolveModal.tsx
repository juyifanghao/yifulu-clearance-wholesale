import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, DatePicker, Descriptions, Input, Modal, Space } from "antd";
import dayjs from "dayjs";
import { CopyId } from "../../../components/ui";
import { toLocalDateTimeInputValue } from "../../../domain/dateTime";
import { resolveFinanceMerchantName } from "../../../domain/financeMerchant";
import {
  centsToYuanInput,
  formatMoneyFromCents,
  parseYuanToCents,
} from "../../../domain/money";
import { useResolveAbnormalRefundMutation } from "../../../queries/financeQueries";
import { formatClientError } from "../../../services/httpClient";
import type { ToastMessage } from "../../../types";
import {
  MAX_REFUND_REFERENCE_LENGTH,
  validateRefundReference,
} from "./refundActionRules";
import type { RefundModalTarget } from "./RefundConfirmAndCancelModals";

export function AbnormalRefundResolveModal({
  userId,
  target,
  merchantNames,
  onClose,
  onFinanceMutated,
  onNotify,
}: {
  userId?: string;
  target: RefundModalTarget | null;
  merchantNames: Map<string, string>;
  onClose: () => void;
  onFinanceMutated?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [offlineRefInput, setOfflineRefInput] = useState("");
  const [offlineAmountYuan, setOfflineAmountYuan] = useState("");
  const [offlineRefundedAt, setOfflineRefundedAt] = useState("");
  const [modalError, setModalError] = useState("");

  useEffect(() => {
    if (!target) return;
    setModalError("");
    setOfflineRefInput("");
    setOfflineAmountYuan(centsToYuanInput(target.refund.amountCents));
    setOfflineRefundedAt(toLocalDateTimeInputValue(new Date()));
  }, [target]);

  const resolveMutation = useResolveAbnormalRefundMutation(userId, {
    onSuccess: () => {
      onFinanceMutated?.();
      onNotify("微信异常退款已完成线下打款收口", "success");
      onClose();
    },
    onError: (cause) =>
      setModalError(
        formatClientError(cause, "platform", "登记线下退款收口失败"),
      ),
  });

  const submitAbnormalResolve = (event: FormEvent) => {
    event.preventDefault();
    if (!target) return;
    const { refund, payment } = target;
    const checkedRef = validateRefundReference(offlineRefInput);
    if (!checkedRef.ok) {
      setModalError(checkedRef.error);
      return;
    }
    const trimmedRef = checkedRef.value;
    const amountCents = parseYuanToCents(offlineAmountYuan);
    if (amountCents === null || amountCents <= 0) {
      setModalError("请填写大于 0 的实际线下退款金额（元）");
      return;
    }
    const trimmedTime = offlineRefundedAt.trim();
    let parsedMs = Date.parse(trimmedTime);
    if (!trimmedTime || Number.isNaN(parsedMs)) {
      setModalError("请填写有效的线下打款成功时间");
      return;
    }
    if (payment?.paidAt) {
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
    setModalError("");
    resolveMutation.submit({
      refundId: refund.id,
      offlineReference: trimmedRef,
      amountCents,
      refundedAt: new Date(parsedMs).toISOString(),
    });
  };

  const parsedDate =
    offlineRefundedAt && dayjs(offlineRefundedAt).isValid()
      ? dayjs(offlineRefundedAt)
      : null;

  return (
    <Modal
      open={Boolean(target)}
      width={640}
      destroyOnHidden
      mask={{ closable: !resolveMutation.isPending }}
      closable={!resolveMutation.isPending}
      onCancel={() => !resolveMutation.isPending && onClose()}
      title={
        <div>
          <div className="text-base font-semibold text-ink-primary">
            微信异常退款线下打款收口
          </div>
          {target && (
            <div className="text-dense font-normal text-ink-muted">
              所属商家：{resolveFinanceMerchantName(target.refund, merchantNames)}{" "}
              · 须独立财务复核
            </div>
          )}
        </div>
      }
      footer={
        <Space>
          <Button disabled={resolveMutation.isPending} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            htmlType="submit"
            form="abnormal-refund-resolve-form"
            loading={resolveMutation.isPending}
          >
            {resolveMutation.isPending
              ? "提交收口中…"
              : "确认登记线下退款收口"}
          </Button>
        </Space>
      }
    >
      {target && (
        <form
          id="abnormal-refund-resolve-form"
          onSubmit={submitAbnormalResolve}
          className="space-y-3.5 pt-1"
        >
          <Alert
            type="warning"
            showIcon
            title={
              target.refund.state === "UNKNOWN"
                ? "该笔微信原路退款已滞留待查证状态超过 24 小时。请核实微信渠道确未到账并通过企业网银或线下完成等额退款后，由独立财务登记真实打款凭证收口。"
                : "该笔微信原路退款已被渠道标记为终态异常/关闭（如银行卡注销或超期）。请通过企业网银或线下完成等额退款后，由非申请人的另一位财务登记真实打款凭证收口。"
            }
          />
          <Descriptions
            size="small"
            bordered
            column={2}
            items={[
              {
                key: "id",
                label: "退款单编号",
                children: <CopyId id={target.refund.id} />,
              },
              {
                key: "order",
                label: "关联订单 / 原收款单",
                children: (
                  <Space size={4}>
                    <CopyId id={target.refund.orderId} />
                    <span>/</span>
                    <CopyId id={target.refund.paymentId} />
                  </Space>
                ),
              },
              {
                key: "amount",
                label: "核定应退金额",
                children: (
                  <strong>
                    {formatMoneyFromCents(target.refund.amountCents)}
                  </strong>
                ),
              },
              ...(target.refund.requestedBy
                ? [
                    {
                      key: "requestedBy",
                      label: "原退款申请人",
                      children: <CopyId id={target.refund.requestedBy} />,
                    },
                  ]
                : []),
              ...(target.refund.authorizedBy
                ? [
                    {
                      key: "authorizedBy",
                      label: "原授权复核人",
                      children: <CopyId id={target.refund.authorizedBy} />,
                    },
                  ]
                : []),
            ]}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                线下打款银行流水 / 凭证号{" "}
                <em className="not-italic text-status-danger">*</em>
              </span>
              <Input
                maxLength={MAX_REFUND_REFERENCE_LENGTH}
                showCount
                value={offlineRefInput}
                onPaste={(e) => {
                  const pasted = e.clipboardData?.getData("text") ?? "";
                  if (pasted.trim().length > MAX_REFUND_REFERENCE_LENGTH) {
                    e.preventDefault();
                    setModalError(
                      "线下打款银行流水或转账凭证号最多 160 个字符，请精简后重试",
                    );
                  }
                }}
                onChange={(e) => {
                  setOfflineRefInput(e.target.value);
                  if (modalError) setModalError("");
                }}
                placeholder="请输入企业网银转账回单流水号（最多 160 字符）"
                aria-label="线下打款银行流水"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                实际线下退款金额（元）{" "}
                <em className="not-italic text-status-danger">*</em>
              </span>
              <Input
                value={offlineAmountYuan}
                onChange={(e) => setOfflineAmountYuan(e.target.value)}
                placeholder="0.00"
                aria-label="实际线下退款金额（元）"
              />
            </label>
            <div className="space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                线下打款成功时间{" "}
                <em className="not-italic text-status-danger">*</em>
              </span>
              <DatePicker
                showTime
                format="YYYY-MM-DD HH:mm:ss"
                value={parsedDate}
                onChange={(nextDate) =>
                  setOfflineRefundedAt(
                    nextDate && !Array.isArray(nextDate)
                      ? nextDate.format("YYYY-MM-DDTHH:mm:ss")
                      : "",
                  )
                }
                className="w-full"
              />
            </div>
          </div>
          {modalError && <Alert type="error" showIcon title={modalError} />}
        </form>
      )}
    </Modal>
  );
}
