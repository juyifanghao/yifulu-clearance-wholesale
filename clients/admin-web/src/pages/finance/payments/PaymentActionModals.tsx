import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Descriptions, Input, Modal, Space } from "antd";
import { CopyId } from "../../../components/ui";
import {
  CLOSE_UNPAID_PRESETS,
  REVERSE_LATE_PRESETS,
  formatPayeeAccount,
} from "../../../constants/domainLabels";
import { formatMoneyFromCents } from "../../../domain/money";
import {
  useCloseUnpaidPaymentMutation,
  useCloseWechatOrderMutation,
  useReverseLatePaymentMutation,
  useTestPaymentConfirmMutation,
} from "../../../queries/financeQueries";
import { formatClientError } from "../../../services/httpClient";
import type { PlatformPaymentItem, ToastMessage } from "../../../types";

const MAX_CLOSE_CHECK_REFERENCE_LENGTH = 200;

export function PaymentActionModals({
  userId,
  testModal,
  closeModal,
  wechatCloseModal,
  reverseModal,
  onCloseTest,
  onCloseUnpaid,
  onCloseWechatClose,
  onCloseReverse,
  onFinanceMutated,
  onNotify,
}: {
  userId?: string;
  testModal: PlatformPaymentItem | null;
  closeModal: PlatformPaymentItem | null;
  wechatCloseModal: PlatformPaymentItem | null;
  reverseModal: PlatformPaymentItem | null;
  onCloseTest: () => void;
  onCloseUnpaid: () => void;
  onCloseWechatClose: () => void;
  onCloseReverse: () => void;
  onFinanceMutated?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [testTradeNo, setTestTradeNo] = useState("");
  const [closeReference, setCloseReference] = useState("");
  const [reverseReason, setReverseReason] = useState("");
  const [modalError, setModalError] = useState("");

  useEffect(() => {
    if (!testModal) return;
    setModalError("");
    setTestTradeNo(`TEST_FACT_${testModal.id.slice(-8)}`);
  }, [testModal]);

  useEffect(() => {
    if (!closeModal) return;
    setModalError("");
    setCloseReference(CLOSE_UNPAID_PRESETS[0]);
  }, [closeModal]);

  useEffect(() => {
    if (!wechatCloseModal) return;
    setModalError("");
  }, [wechatCloseModal]);

  useEffect(() => {
    if (!reverseModal) return;
    setModalError("");
    setReverseReason(REVERSE_LATE_PRESETS[0]);
  }, [reverseModal]);

  const testConfirmMutation = useTestPaymentConfirmMutation(userId, {
    onSuccess: () => {
      onFinanceMutated?.();
      onNotify("测试收款已确认入账（模拟通道，非真实资金）", "success");
      onCloseTest();
    },
    onError: (cause) =>
      setModalError(formatClientError(cause, "platform", "测试支付确认失败")),
  });

  const closeUnpaidMutation = useCloseUnpaidPaymentMutation(userId, {
    onSuccess: () => {
      onFinanceMutated?.();
      onNotify("已确认未付并关闭超时/取消订单，锁定库存已释放", "success");
      onCloseUnpaid();
    },
    onError: (cause) =>
      setModalError(formatClientError(cause, "platform", "关闭未付订单失败")),
  });

  const closeWechatMutation = useCloseWechatOrderMutation(userId, {
    onSuccess: (closedOrder) => {
      onFinanceMutated?.();
      if (closedOrder?.state === "CANCELLED") {
        onNotify("微信侧已确认未付并关单，订单锁定库存已释放", "success");
      } else {
        onNotify(
          "已同步微信支付最新状态（买家已在微信侧付款），订单已更新",
          "info",
        );
      }
      onCloseWechatClose();
    },
    onError: (cause) =>
      setModalError(
        formatClientError(cause, "platform", "微信查单并关单失败"),
      ),
  });

  const reverseLateMutation = useReverseLatePaymentMutation(userId, {
    onSuccess: () => {
      onFinanceMutated?.();
      onNotify(
        "已登记逾期冲正退款申请，请由另一位财务在「退款执行」复核处理",
        "success",
      );
      onCloseReverse();
    },
    onError: (cause) =>
      setModalError(formatClientError(cause, "platform", "登记迟到款冲正失败")),
  });

  const submitTestConfirm = (event: FormEvent) => {
    event.preventDefault();
    if (!testModal) return;
    const providerTradeNo = testTradeNo.trim();
    if (!providerTradeNo) {
      setModalError("请填写测试交易流水号");
      return;
    }
    setModalError("");
    testConfirmMutation.submit({
      paymentId: testModal.id,
      amountCents: testModal.amountCents,
      payeeRef: testModal.payeeRef,
      providerTradeNo,
    });
  };

  const submitCloseUnpaid = (event: FormEvent) => {
    event.preventDefault();
    if (!closeModal) return;
    const refText = closeReference.trim();
    if (!refText) {
      setModalError("请填写未到账核实说明或网银流水核查凭据");
      return;
    }
    if (refText.length > MAX_CLOSE_CHECK_REFERENCE_LENGTH) {
      setModalError(
        `未到账核实凭据最多 ${MAX_CLOSE_CHECK_REFERENCE_LENGTH} 个字符，请精简后重试`,
      );
      return;
    }
    setModalError("");
    closeUnpaidMutation.submit({
      orderId: closeModal.orderId,
      paymentId: closeModal.id,
      bankCheckReference: refText,
    });
  };

  const submitWechatClose = (event: FormEvent) => {
    event.preventDefault();
    if (!wechatCloseModal) return;
    setModalError("");
    closeWechatMutation.submit({ paymentId: wechatCloseModal.id });
  };

  const submitReverseLate = (event: FormEvent) => {
    event.preventDefault();
    if (!reverseModal) return;
    const reasonText = reverseReason.trim();
    if (!reasonText) {
      setModalError("请填写迟到款冲正退款原因说明");
      return;
    }
    setModalError("");
    reverseLateMutation.submit({
      orderId: reverseModal.orderId,
      reason: reasonText,
    });
  };

  return (
    <>
      <Modal
        open={Boolean(testModal)}
        destroyOnHidden
        mask={{ closable: !testConfirmMutation.isPending }}
        closable={!testConfirmMutation.isPending}
        onCancel={() => !testConfirmMutation.isPending && onCloseTest()}
        title="确认测试收款入账（沙箱演示，非真实资金）"
        footer={
          <Space>
            <Button disabled={testConfirmMutation.isPending} onClick={onCloseTest}>
              取消
            </Button>
            <Button
              type="primary"
              htmlType="submit"
              form="finance-test-confirm-form"
              loading={testConfirmMutation.isPending}
            >
              {testConfirmMutation.isPending ? "提交中…" : "确认模拟入账"}
            </Button>
          </Space>
        }
      >
        {testModal && (
          <form
            id="finance-test-confirm-form"
            onSubmit={submitTestConfirm}
            className="space-y-3.5 pt-1"
          >
            <Descriptions
              size="small"
              bordered
              column={2}
              items={[
                {
                  key: "id",
                  label: "收款单编号",
                  children: <CopyId id={testModal.id} />,
                },
                {
                  key: "order",
                  label: "关联订单",
                  children: <CopyId id={testModal.orderId} />,
                },
                {
                  key: "amount",
                  label: "核验入账金额",
                  children: (
                    <strong>{formatMoneyFromCents(testModal.amountCents)}</strong>
                  ),
                },
                {
                  key: "payee",
                  label: "目标结算账户",
                  children: formatPayeeAccount(testModal.payeeRef),
                },
              ]}
            />
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                模拟渠道流水号 <em className="not-italic text-status-danger">*</em>
              </span>
              <Input
                value={testTradeNo}
                onChange={(e) => {
                  setTestTradeNo(e.target.value);
                  setModalError("");
                }}
                placeholder="例如：TEST_FACT_20261124_01"
                aria-label="模拟渠道流水号"
              />
            </label>
            {modalError && <Alert type="error" showIcon title={modalError} />}
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(closeModal)}
        destroyOnHidden
        mask={{ closable: !closeUnpaidMutation.isPending }}
        closable={!closeUnpaidMutation.isPending}
        onCancel={() => !closeUnpaidMutation.isPending && onCloseUnpaid()}
        title="关闭超时或申请取消的未付款订单"
        footer={
          <Space>
            <Button
              disabled={closeUnpaidMutation.isPending}
              onClick={onCloseUnpaid}
            >
              取消
            </Button>
            <Button
              type="primary"
              danger
              htmlType="submit"
              form="finance-close-unpaid-form"
              loading={closeUnpaidMutation.isPending}
            >
              {closeUnpaidMutation.isPending ? "执行中…" : "确认未付并关单"}
            </Button>
          </Space>
        }
      >
        {closeModal && (
          <form
            id="finance-close-unpaid-form"
            onSubmit={submitCloseUnpaid}
            className="space-y-3.5 pt-1"
          >
            <Descriptions
              size="small"
              bordered
              column={1}
              items={[
                {
                  key: "ids",
                  label: "收款单 / 关联订单",
                  children: (
                    <Space size={4} wrap>
                      <span className="text-dense text-ink-muted">收款</span>
                      <CopyId id={closeModal.id} />
                      <span className="text-ink-muted">/</span>
                      <span className="text-dense text-ink-muted">订单</span>
                      <CopyId id={closeModal.orderId} />
                    </Space>
                  ),
                },
                {
                  key: "amount",
                  label: "核对金额与结算户",
                  children: `${formatMoneyFromCents(closeModal.amountCents)} · ${formatPayeeAccount(closeModal.payeeRef)}`,
                },
              ]}
            />
            <div className="flex flex-wrap gap-1.5">
              {CLOSE_UNPAID_PRESETS.map((preset) => (
                <Button
                  key={preset}
                  size="small"
                  type={closeReference === preset ? "primary" : "default"}
                  onClick={() => {
                    setCloseReference(preset);
                    setModalError("");
                  }}
                >
                  {preset}
                </Button>
              ))}
            </div>
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                未到账核实凭据 / 说明（限 {MAX_CLOSE_CHECK_REFERENCE_LENGTH} 字）{" "}
                <em className="not-italic text-status-danger">*</em>
              </span>
              <Input.TextArea
                rows={3}
                showCount={{
                  formatter: ({ count }) =>
                    `${count} / ${MAX_CLOSE_CHECK_REFERENCE_LENGTH}`,
                }}
                value={closeReference}
                onChange={(e) => {
                  setCloseReference(e.target.value);
                  setModalError("");
                }}
                placeholder="请记录网银流水核查时间与未到账核对结论"
                aria-label="未到账核实凭据"
              />
            </label>
            {modalError && <Alert type="error" showIcon title={modalError} />}
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(wechatCloseModal)}
        destroyOnHidden
        mask={{ closable: !closeWechatMutation.isPending }}
        closable={!closeWechatMutation.isPending}
        onCancel={() => !closeWechatMutation.isPending && onCloseWechatClose()}
        title="微信待付订单查单并关单"
        footer={
          <Space>
            <Button
              disabled={closeWechatMutation.isPending}
              onClick={onCloseWechatClose}
            >
              取消
            </Button>
            <Button
              type="primary"
              danger
              htmlType="submit"
              form="finance-wechat-close-form"
              loading={closeWechatMutation.isPending}
            >
              {closeWechatMutation.isPending ? "查单关单中…" : "确认查单并关单"}
            </Button>
          </Space>
        }
      >
        {wechatCloseModal && (
          <form
            id="finance-wechat-close-form"
            onSubmit={submitWechatClose}
            className="space-y-3.5 pt-1"
          >
            <Alert
              type="info"
              showIcon
              title="将向微信支付实时查询该笔交易结果：确认未付时执行关单并释放锁定库存；若微信侧已付款成功则自动同步为已付款状态，绝不误关已付单。"
            />
            <Descriptions
              size="small"
              bordered
              column={1}
              items={[
                {
                  key: "ids",
                  label: "收款单 / 关联订单",
                  children: (
                    <Space size={4} wrap>
                      <span className="text-dense text-ink-muted">收款</span>
                      <CopyId id={wechatCloseModal.id} />
                      <span className="text-ink-muted">/</span>
                      <span className="text-dense text-ink-muted">订单</span>
                      <CopyId id={wechatCloseModal.orderId} />
                    </Space>
                  ),
                },
                {
                  key: "amount",
                  label: "核对金额与结算户",
                  children: `${formatMoneyFromCents(wechatCloseModal.amountCents)} · ${formatPayeeAccount(wechatCloseModal.payeeRef)}`,
                },
              ]}
            />
            {modalError && <Alert type="error" showIcon title={modalError} />}
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(reverseModal)}
        destroyOnHidden
        mask={{ closable: !reverseLateMutation.isPending }}
        closable={!reverseLateMutation.isPending}
        onCancel={() => !reverseLateMutation.isPending && onCloseReverse()}
        title="退回逾期到账"
        footer={
          <Space>
            <Button
              disabled={reverseLateMutation.isPending}
              onClick={onCloseReverse}
            >
              取消
            </Button>
            <Button
              type="primary"
              htmlType="submit"
              form="finance-reverse-late-form"
              loading={reverseLateMutation.isPending}
            >
              {reverseLateMutation.isPending ? "登记中…" : "确认登记退款"}
            </Button>
          </Space>
        }
      >
        {reverseModal && (
          <form
            id="finance-reverse-late-form"
            onSubmit={submitReverseLate}
            className="space-y-3.5 pt-1"
          >
            <Alert
              type="warning"
              showIcon
              title="遵循财务双人复核（四眼原则）：当前账号登记逾期冲正后，须由另一位独立财务在「退款执行」中复核确认或触发原路退回。"
            />
            <Descriptions
              size="small"
              bordered
              column={2}
              items={[
                {
                  key: "ids",
                  label: "收款单 / 关联订单",
                  children: (
                    <Space size={4} wrap>
                      <span className="text-dense text-ink-muted">收款</span>
                      <CopyId id={reverseModal.id} />
                      <span className="text-ink-muted">/</span>
                      <span className="text-dense text-ink-muted">订单</span>
                      <CopyId id={reverseModal.orderId} />
                    </Space>
                  ),
                },
                {
                  key: "amount",
                  label: "应退金额",
                  children: (
                    <strong>
                      {formatMoneyFromCents(reverseModal.amountCents)}
                    </strong>
                  ),
                },
              ]}
            />
            <div className="flex flex-wrap gap-1.5">
              {REVERSE_LATE_PRESETS.map((preset) => (
                <Button
                  key={preset}
                  size="small"
                  type={reverseReason === preset ? "primary" : "default"}
                  onClick={() => {
                    setReverseReason(preset);
                    setModalError("");
                  }}
                >
                  {preset}
                </Button>
              ))}
            </div>
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                退款原因 <em className="not-italic text-status-danger">*</em>
              </span>
              <Input.TextArea
                rows={2}
                value={reverseReason}
                onChange={(e) => {
                  setReverseReason(e.target.value);
                  setModalError("");
                }}
                placeholder="填写退款原因"
                aria-label="退款原因"
              />
            </label>
            {modalError && <Alert type="error" showIcon title={modalError} />}
          </form>
        )}
      </Modal>
    </>
  );
}
