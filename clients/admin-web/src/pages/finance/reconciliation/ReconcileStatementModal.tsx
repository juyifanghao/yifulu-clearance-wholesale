import { useState, type FormEvent } from "react";
import { Alert, Button, DatePicker, Input, Modal, Select, Space } from "antd";
import dayjs from "dayjs";
import {
  PLATFORM_RECONCILIATION_MERCHANT_LABEL,
  formatFinanceMerchantOptionLabel,
} from "../../../domain/financeMerchant";
import { useReconcileStatementMutation } from "../../../queries/financeQueries";
import { formatClientError } from "../../../services/httpClient";
import type {
  PlatformPaymentItem,
  PlatformRefundItem,
  ToastMessage,
} from "../../../types";
import {
  buildPrefillReconcileRows,
  createBlankReconcileRow,
  createInitialReconcileHeader,
  validateReconcileSubmission,
  type EditableStatementRow,
  type ReconEntryType,
  type ReconcileHeaderState,
} from "./reconcileStatementModel";

const CHANNEL_OPTIONS = [
  { label: "全部渠道", value: "" },
  { label: "微信支付 (WECHAT)", value: "WECHAT" },
  { label: "对公银行转账 (BANK)", value: "BANK" },
  { label: "测试通道 (TEST)", value: "TEST" },
];

const ENTRY_TYPE_OPTIONS: Array<{ label: string; value: ReconEntryType }> = [
  { label: "收款流水", value: "PAYMENT" },
  { label: "退款流水", value: "REFUND" },
  { label: "汇总对账", value: "SUMMARY" },
];

export function ReconcileStatementModal({
  userId,
  knownMerchantIds,
  merchantNames,
  payments,
  refunds = [],
  refundsLoading = false,
  onClose,
  onCompleted,
  onNotify,
}: {
  userId?: string;
  knownMerchantIds: string[];
  merchantNames: Map<string, string>;
  payments: PlatformPaymentItem[];
  refunds?: PlatformRefundItem[];
  refundsLoading?: boolean;
  onClose: () => void;
  onCompleted: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [header, setHeader] = useState<ReconcileHeaderState>(() =>
    createInitialReconcileHeader(knownMerchantIds),
  );
  const [reconRows, setReconRows] = useState<EditableStatementRow[]>(() => [
    createBlankReconcileRow("PAYMENT"),
  ]);
  const [modalError, setModalError] = useState("");

  const updateHeader = (patch: Partial<ReconcileHeaderState>) =>
    setHeader((prev) => ({ ...prev, ...patch }));

  const reconcileMutation = useReconcileStatementMutation(userId, {
    onSuccess: (result) => {
      onCompleted();
      onNotify(
        result.mismatches.length === 0
          ? `对账核对完成（核对 ${result.comparedRows} 笔，账实一致）`
          : `对账发现 ${result.mismatches.length} 项差异，请点击「查看明细」核查`,
        result.mismatches.length === 0 ? "success" : "warning",
      );
      onClose();
    },
    onError: (cause) =>
      setModalError(formatClientError(cause, "platform", "对账提交失败")),
  });

  const prefillReconcileFromSucceeded = () => {
    if (refundsLoading) return;
    const result = buildPrefillReconcileRows(header, payments, refunds);
    if (result.kind === "noop") return;
    if (result.kind === "error") {
      setModalError(result.message);
      return;
    }
    setModalError("");
    setReconRows(result.rows);
    if (result.emptyNotice) onNotify(result.emptyNotice, "info");
  };

  const submitReconcile = (event: FormEvent) => {
    event.preventDefault();
    const checked = validateReconcileSubmission(header, reconRows);
    if (!checked.ok) {
      setModalError(checked.error);
      return;
    }
    setModalError("");
    reconcileMutation.submit(checked.payload);
  };

  const parsedStart =
    header.periodStart && dayjs(header.periodStart).isValid()
      ? dayjs(header.periodStart)
      : null;
  const parsedEnd =
    header.periodEnd && dayjs(header.periodEnd).isValid()
      ? dayjs(header.periodEnd)
      : null;

  const merchantOptions = [
    { label: PLATFORM_RECONCILIATION_MERCHANT_LABEL, value: "" },
    ...knownMerchantIds
      .filter((id) => id.trim() !== "")
      .map((id) => ({
        label: formatFinanceMerchantOptionLabel(id, merchantNames),
        value: id,
      })),
  ];

  return (
    <Modal
      open
      width={880}
      destroyOnHidden
      mask={{ closable: !reconcileMutation.isPending }}
      closable={!reconcileMutation.isPending}
      onCancel={() => !reconcileMutation.isPending && onClose()}
      title="发起渠道账单核对"
      footer={
        <Space>
          <Button disabled={reconcileMutation.isPending} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            htmlType="submit"
            form="reconcile-statement-form"
            loading={reconcileMutation.isPending}
          >
            {reconcileMutation.isPending ? "比对中…" : "提交对账核对"}
          </Button>
        </Space>
      }
    >
      <form
        id="reconcile-statement-form"
        onSubmit={submitReconcile}
        className="space-y-4 pt-1"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              对账商家 <em className="not-italic text-status-danger">*</em>
            </span>
            <Select
              aria-label="对账商家"
              value={header.merchantId}
              onChange={(merchantId) => updateHeader({ merchantId })}
              options={merchantOptions}
              className="w-full"
            />
          </div>

          <label className="block space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              外部对账单批次号{" "}
              <em className="not-italic text-status-danger">*</em>
            </span>
            <Input
              value={header.sourceRef}
              onChange={(e) => updateHeader({ sourceRef: e.target.value })}
              placeholder="输入对账批次号"
              aria-label="外部对账单批次号"
            />
          </label>

          <div className="space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              账期开始（北京时间，可选，最长 35 天）
            </span>
            <DatePicker
              showTime={{ format: "HH:mm" }}
              format="YYYY-MM-DD HH:mm"
              value={parsedStart}
              onChange={(nextDate) =>
                updateHeader({
                  periodStart:
                    nextDate && !Array.isArray(nextDate)
                      ? nextDate.format("YYYY-MM-DDTHH:mm")
                      : "",
                })
              }
              className="w-full"
            />
          </div>

          <div className="space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              账期结束（北京时间，可选，不含结束点）
            </span>
            <DatePicker
              showTime={{ format: "HH:mm" }}
              format="YYYY-MM-DD HH:mm"
              value={parsedEnd}
              onChange={(nextDate) =>
                updateHeader({
                  periodEnd:
                    nextDate && !Array.isArray(nextDate)
                      ? nextDate.format("YYYY-MM-DDTHH:mm")
                      : "",
                })
              }
              className="w-full"
            />
          </div>

          <div className="space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              对账渠道（可选）
            </span>
            <Select
              aria-label="对账渠道"
              value={header.channel}
              onChange={(channel) => updateHeader({ channel })}
              options={CHANNEL_OPTIONS}
              className="w-full"
            />
          </div>

          <label className="block space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              收款账户引用（可选）
            </span>
            <Input
              value={header.payeeRef}
              onChange={(e) => updateHeader({ payeeRef: e.target.value })}
              placeholder="收款商户号或账户引用"
              aria-label="收款账户引用"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <span className="text-console font-semibold text-ink-primary">
            外部账单收退款明细
          </span>
          <Space wrap size={6}>
            <Button
              size="small"
              loading={refundsLoading}
              disabled={refundsLoading}
              onClick={prefillReconcileFromSucceeded}
            >
              {refundsLoading ? "退款流水加载中…" : "一键导入已入账流水"}
            </Button>
            <Button
              size="small"
              onClick={() =>
                setReconRows((prev) => [
                  ...prev,
                  createBlankReconcileRow("PAYMENT"),
                ])
              }
            >
              + 新增收款行
            </Button>
            <Button
              size="small"
              onClick={() =>
                setReconRows((prev) => [
                  ...prev,
                  createBlankReconcileRow("REFUND"),
                ])
              }
            >
              + 新增退款行
            </Button>
          </Space>
        </div>

        <div className="space-y-2 rounded-lg border border-line bg-canvas-subtle p-3">
          {reconRows.map((row, idx) => (
            <div
              key={idx}
              className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center"
            >
              <div className="sm:col-span-2">
                <Select<ReconEntryType>
                  aria-label={`流水类型-${idx + 1}`}
                  value={row.entryType}
                  options={ENTRY_TYPE_OPTIONS}
                  className="w-full"
                  onChange={(nextType) =>
                    setReconRows((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? {
                              ...item,
                              entryType: nextType,
                              paidYuan:
                                nextType === "REFUND" ? "0" : item.paidYuan,
                              refundedYuan:
                                nextType === "PAYMENT"
                                  ? "0"
                                  : item.refundedYuan,
                            }
                          : item,
                      ),
                    )
                  }
                />
              </div>
              <div className="sm:col-span-3">
                <Input
                  value={row.providerTradeNo}
                  onChange={(e) =>
                    setReconRows((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? { ...item, providerTradeNo: e.target.value }
                          : item,
                      ),
                    )
                  }
                  placeholder={
                    row.entryType === "REFUND"
                      ? "原交易单号（可选）"
                      : "填写渠道交易流水号"
                  }
                  aria-label={`渠道交易流水号-${idx + 1}`}
                />
              </div>
              <div className="sm:col-span-3">
                <Input
                  value={row.providerRefundNo}
                  disabled={row.entryType === "PAYMENT"}
                  onChange={(e) =>
                    setReconRows((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? { ...item, providerRefundNo: e.target.value }
                          : item,
                      ),
                    )
                  }
                  placeholder={
                    row.entryType === "PAYMENT"
                      ? "收款行无需填写"
                      : "填写渠道退款单号"
                  }
                  aria-label={`渠道退款单号-${idx + 1}`}
                />
              </div>
              <div className="sm:col-span-2">
                <Input
                  value={row.paidYuan}
                  disabled={row.entryType === "REFUND"}
                  onChange={(e) =>
                    setReconRows((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, paidYuan: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="实收 0.00"
                  aria-label={`实收金额-${idx + 1}`}
                />
              </div>
              <div className="sm:col-span-2 flex items-center gap-1.5">
                <Input
                  value={row.refundedYuan}
                  disabled={row.entryType === "PAYMENT"}
                  onChange={(e) =>
                    setReconRows((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? { ...item, refundedYuan: e.target.value }
                          : item,
                      ),
                    )
                  }
                  placeholder="已退 0.00"
                  aria-label={`已退金额-${idx + 1}`}
                />
                {reconRows.length > 0 && (
                  <Button
                    size="small"
                    danger
                    type="link"
                    onClick={() =>
                      setReconRows((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    删除
                  </Button>
                )}
              </div>
            </div>
          ))}
          {reconRows.length === 0 && (
            <div className="py-3 text-center text-dense text-ink-muted">
              暂无外部流水，提交将按空账单核对
            </div>
          )}
        </div>

        {modalError && <Alert type="error" showIcon title={modalError} />}
      </form>
    </Modal>
  );
}
