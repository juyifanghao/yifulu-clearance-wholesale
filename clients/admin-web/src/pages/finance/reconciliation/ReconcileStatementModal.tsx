import { useState, type FormEvent } from "react";
import { ModalDialog } from "../../../components/Overlays";
import { Icon } from "../../../components/ui";
import { formatFinanceMerchantOptionLabel } from "../../../domain/financeMerchant";
import { api } from "../../../services/api";
import type {
  PlatformPaymentItem,
  PlatformReconciliationItem,
  PlatformRefundItem,
  ToastMessage,
} from "../../../types";
import { useFinanceWriteGuard } from "../../../utils/useFinanceWriteGuard";
import {
  buildPrefillReconcileRows,
  createBlankReconcileRow,
  createInitialReconcileHeader,
  isRowTouched,
  validateReconcileSubmission,
  type EditableStatementRow,
  type ReconEntryType,
  type ReconcileHeaderState,
} from "./reconcileStatementModel";

export function ReconcileStatementModal({
  knownMerchantIds,
  merchantNames,
  payments,
  refunds = [],
  onClose,
  onCompleted,
  onNotify,
}: {
  knownMerchantIds: string[];
  merchantNames: Map<string, string>;
  payments: PlatformPaymentItem[];
  refunds?: PlatformRefundItem[];
  onClose: () => void;
  onCompleted: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [header, setHeader] = useState<ReconcileHeaderState>(() =>
    createInitialReconcileHeader(knownMerchantIds),
  );
  const [reconRows, setReconRows] = useState<EditableStatementRow[]>(() => [
    createBlankReconcileRow("PAYMENT"),
  ]);
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const { runExclusive } = useFinanceWriteGuard();

  const updateHeader = (patch: Partial<ReconcileHeaderState>) =>
    setHeader((prev) => ({ ...prev, ...patch }));

  const isDirty =
    Boolean(
      header.periodStart ||
        header.periodEnd ||
        header.channel ||
        header.payeeRef.trim(),
    ) || reconRows.some(isRowTouched);

  const prefillReconcileFromSucceeded = () => {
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
    void runExclusive(
      setActionBusy,
      async ({ isMounted }) => {
        if (api.isLive()) {
          const result = await api.runCommand<
            "finance.reconcile",
            PlatformReconciliationItem
          >("finance.reconcile", checked.payload);
          if (!isMounted()) return;
          await onCompleted();
          if (!isMounted()) return;
          onNotify(
            result.mismatches.length === 0
              ? `对账核对完成（核对 ${result.comparedRows} 笔，账实一致）`
              : `对账发现 ${result.mismatches.length} 项差异，请点击「查看明细」核查`,
            result.mismatches.length === 0 ? "success" : "warning",
          );
        } else {
          await onCompleted();
          if (!isMounted()) return;
          onNotify("对账批次已生成", "success");
        }
        onClose();
      },
      (cause) =>
        setModalError(cause instanceof Error ? cause.message : "对账提交失败"),
    );
  };

  return (
    <ModalDialog
      open
      width="lg"
      title="发起渠道账单核对"
      dirty={isDirty}
      busy={actionBusy}
      onClose={onClose}
    >
      <form onSubmit={submitReconcile}>
        <div className="form-grid">
          <label className="form-field">
            <span>
              对账商家 <em>*</em>
            </span>
            {knownMerchantIds.length > 0 ? (
              <select
                value={header.merchantId}
                onChange={(e) => updateHeader({ merchantId: e.target.value })}
              >
                {knownMerchantIds.map((id) => (
                  <option key={id} value={id}>
                    {formatFinanceMerchantOptionLabel(id, merchantNames)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={header.merchantId}
                onChange={(e) => updateHeader({ merchantId: e.target.value })}
                placeholder="请输入对账商家编号"
              />
            )}
          </label>
          <label className="form-field">
            <span>
              外部对账单批次号 <em>*</em>
            </span>
            <input
              value={header.sourceRef}
              onChange={(e) => updateHeader({ sourceRef: e.target.value })}
              placeholder="例如：WX-STATEMENT-20261126"
            />
          </label>
          <label className="form-field">
            <span>账期开始（北京时间，可选，最长 35 天）</span>
            <input
              type="datetime-local"
              value={header.periodStart}
              onChange={(e) => updateHeader({ periodStart: e.target.value })}
            />
          </label>
          <label className="form-field">
            <span>账期结束（北京时间，可选，不含结束点）</span>
            <input
              type="datetime-local"
              value={header.periodEnd}
              onChange={(e) => updateHeader({ periodEnd: e.target.value })}
            />
          </label>
          <label className="form-field">
            <span>对账渠道（可选）</span>
            <select
              value={header.channel}
              onChange={(e) => updateHeader({ channel: e.target.value })}
            >
              <option value="">全部渠道</option>
              <option value="WECHAT">微信支付 (WECHAT)</option>
              <option value="BANK">对公银行转账 (BANK)</option>
              <option value="TEST">测试通道 (TEST)</option>
            </select>
          </label>
          <label className="form-field">
            <span>收款账户引用（可选）</span>
            <input
              value={header.payeeRef}
              onChange={(e) => updateHeader({ payeeRef: e.target.value })}
              placeholder="限定收款商户号或银行账户引用"
            />
          </label>
        </div>

        <div className="form-section-title row-title">
          <span>外部账单收退款明细</span>
          <div className="row-actions">
            <button
              type="button"
              className="link-button"
              onClick={prefillReconcileFromSucceeded}
            >
              一键导入已入账流水
            </button>
            <button
              type="button"
              className="link-button link-blue"
              onClick={() =>
                setReconRows((prev) => [
                  ...prev,
                  createBlankReconcileRow("PAYMENT"),
                ])
              }
            >
              + 新增收款行
            </button>
            <button
              type="button"
              className="link-button link-blue"
              onClick={() =>
                setReconRows((prev) => [
                  ...prev,
                  createBlankReconcileRow("REFUND"),
                ])
              }
            >
              + 新增退款行
            </button>
          </div>
        </div>

        <div className="tier-table">
          <div className="tier-row tier-head recon-statement-row">
            <span>流水类型</span>
            <span>渠道交易流水号</span>
            <span>渠道退款单号</span>
            <span>实收金额（元）</span>
            <span>已退金额（元）</span>
          </div>
          {reconRows.map((row, idx) => (
            <div className="tier-row recon-statement-row" key={idx}>
              <select
                value={row.entryType}
                onChange={(e) => {
                  const nextType = e.target.value as ReconEntryType;
                  setReconRows((prev) =>
                    prev.map((item, i) =>
                      i === idx
                        ? {
                            ...item,
                            entryType: nextType,
                            paidYuan:
                              nextType === "REFUND" ? "0" : item.paidYuan,
                            refundedYuan:
                              nextType === "PAYMENT" ? "0" : item.refundedYuan,
                          }
                        : item,
                    ),
                  );
                }}
              >
                <option value="PAYMENT">收款流水</option>
                <option value="REFUND">退款流水</option>
                <option value="SUMMARY">汇总对账</option>
              </select>
              <input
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
              />
              <input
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
              />
              <input
                value={row.paidYuan}
                disabled={row.entryType === "REFUND"}
                onChange={(e) =>
                  setReconRows((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, paidYuan: e.target.value } : item,
                    ),
                  )
                }
                placeholder="0.00"
              />
              <div className="row-actions">
                <input
                  className="flex-1"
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
                  placeholder="0.00"
                />
                {reconRows.length > 0 && (
                  <button
                    type="button"
                    className="link-button link-red"
                    onClick={() =>
                      setReconRows((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    删除
                  </button>
                )}
              </div>
            </div>
          ))}
          {reconRows.length === 0 && (
            <div className="empty-inline compact-empty">
              当前无外部流水明细，提交后将核查所选账期与渠道内是否存在未登记在账单中的本地收退款单。
            </div>
          )}
        </div>
        {modalError && (
          <div className="form-error">
            <Icon name="alert" size={15} />
            <span>{modalError}</span>
          </div>
        )}
        <div className="modal-form-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={actionBusy}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={actionBusy}
          >
            {actionBusy ? "比对中…" : "提交对账核对"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
