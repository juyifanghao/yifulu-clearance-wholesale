import { useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type {
  PlatformPaymentItem,
  PlatformReconciliationItem,
  ToastMessage,
} from "../../types";
import { CopyId, EmptyState, Icon, StatusBadge } from "../../components/ui";

export function ReconciliationSection({
  reconciliations,
  merchantNames,
  canReconcile,
}: {
  reconciliations: PlatformReconciliationItem[];
  merchantNames: Map<string, string>;
  canReconcile: boolean;
}) {
  if (!canReconcile) {
    return (
      <EmptyState
        title="暂无对账记录查看权限"
        desc="请联系管理员开通财务对账权限"
      />
    );
  }
  return (
    <>
      <div className="data-table finance-recon-table">
        <div className="data-thead">
          <span>对账批次</span>
          <span>对账商家</span>
          <span>账单来源编号</span>
          <span>核对笔数</span>
          <span>核对结果</span>
          <span>差异说明</span>
          <span>核对时间</span>
        </div>
        {reconciliations.map((rec) => (
          <div className="data-tr" key={rec.id}>
            <span>
              <CopyId id={rec.id} />
            </span>
            <span>
              <b>{merchantNames.get(rec.merchantId) ?? "入驻商家"}</b>
            </span>
            <span>{rec.sourceReference}</span>
            <span>{rec.comparedRows} 笔</span>
            <span>
              <StatusBadge
                status={
                  rec.mismatches.length === 0
                    ? "账实一致"
                    : `发现差异 (${rec.mismatches.length})`
                }
              />
            </span>
            <span>
              {rec.mismatches.length === 0 ? (
                <span className="muted-text">无差异</span>
              ) : (
                <small className="danger-text">
                  {rec.mismatches.join("；")}
                </small>
              )}
            </span>
            <span className="muted-text">
              {rec.createdAt.replace("T", " ").slice(0, 16)}
            </span>
          </div>
        ))}
      </div>
      {reconciliations.length === 0 && (
        <EmptyState
          title="暂无对账核对记录"
          desc="点击右上角「发起对账核对」可核对渠道流水与订单账单"
        />
      )}
    </>
  );
}

export function ReconcileStatementModal({
  knownMerchantIds,
  merchantNames,
  payments,
  onClose,
  onCompleted,
  onNotify,
}: {
  knownMerchantIds: string[];
  merchantNames: Map<string, string>;
  payments: PlatformPaymentItem[];
  onClose: () => void;
  onCompleted: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [reconMerchantId, setReconMerchantId] = useState(
    () => knownMerchantIds[0] ?? "",
  );
  const [reconSourceRef, setReconSourceRef] = useState(
    () => `RECON-${new Date().toISOString().slice(0, 10)}`,
  );
  const [reconRows, setReconRows] = useState<
    Array<{ providerTradeNo: string; paidYuan: string; refundedYuan: string }>
  >([{ providerTradeNo: "", paidYuan: "", refundedYuan: "0" }]);
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const prefillReconcileFromSucceeded = () => {
    if (!reconMerchantId) return;
    const succeeded = payments.filter(
      (p) =>
        p.merchantId === reconMerchantId &&
        p.state === "SUCCEEDED" &&
        p.providerTradeNo,
    );
    if (succeeded.length === 0) {
      setReconRows([]);
      onNotify("该商家当前暂无已到账支付单，将以空账单进行零差异对账", "info");
      return;
    }
    setReconRows(
      succeeded.map((p) => ({
        providerTradeNo: String(p.providerTradeNo ?? ""),
        paidYuan: (Number(p.amountCents ?? 0) / 100).toFixed(2),
        refundedYuan: (Number(p.refundedCents ?? 0) / 100).toFixed(2),
      })),
    );
  };

  const submitReconcile = async (event: FormEvent) => {
    event.preventDefault();
    if (!reconMerchantId.trim()) {
      setModalError("请选择或输入要对账的商家 ID");
      return;
    }
    if (!reconSourceRef.trim()) {
      setModalError("请填写对账单编号");
      return;
    }
    const cleanRows = reconRows
      .filter((r) => r.providerTradeNo.trim() || r.paidYuan.trim())
      .map((r) => ({
        providerTradeNo: r.providerTradeNo.trim(),
        paidCents: Math.round(Number(r.paidYuan || 0) * 100),
        refundedCents: Math.round(Number(r.refundedYuan || 0) * 100),
      }));
    for (const row of cleanRows) {
      if (
        !row.providerTradeNo ||
        row.paidCents < 0 ||
        row.refundedCents < 0 ||
        row.refundedCents > row.paidCents
      ) {
        setModalError(
          "对账单明细行格式有误：请填写渠道交易号，且已退金额不能大于实收金额",
        );
        return;
      }
    }
    setActionBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        const result = await api.runCommand<
          "finance.reconcile",
          PlatformReconciliationItem
        >("finance.reconcile", {
          merchantId: reconMerchantId.trim(),
          sourceReference: reconSourceRef.trim(),
          rows: cleanRows,
        });
        await onCompleted();
        onNotify(
          result.mismatches.length === 0
            ? `对账核对完成（核对 ${result.comparedRows} 笔，账实一致）`
            : `对账发现 ${result.mismatches.length} 项差异，请核查明细`,
          result.mismatches.length === 0 ? "success" : "warning",
        );
      } else {
        await onCompleted();
        onNotify("演示对账单已生成", "success");
      }
      onClose();
    } catch (cause) {
      setModalError(cause instanceof Error ? cause.message : "对账提交失败");
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="editor-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <span className="eyebrow">STATEMENT RECONCILIATION</span>
            <h2>发起渠道对账</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="关闭弹窗"
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        <form className="editor-body" onSubmit={submitReconcile}>
          <div className="form-grid">
            <label className="form-field">
              <span>
                对账商家 ID <em>*</em>
              </span>
              {knownMerchantIds.length > 0 ? (
                <select
                  value={reconMerchantId}
                  onChange={(e) => setReconMerchantId(e.target.value)}
                >
                  {knownMerchantIds.map((id) => (
                    <option key={id} value={id}>
                      {merchantNames.get(id)
                        ? `${merchantNames.get(id)} (${id})`
                        : id}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={reconMerchantId}
                  onChange={(e) => setReconMerchantId(e.target.value)}
                  placeholder="输入商家 ID，例如 mer_..."
                />
              )}
            </label>
            <label className="form-field">
              <span>
                外部对账单来源编号 <em>*</em>
              </span>
              <input
                value={reconSourceRef}
                onChange={(e) => setReconSourceRef(e.target.value)}
                placeholder="例如：WX-SIM-STATEMENT-20261122"
              />
            </label>
          </div>
          <div className="form-section-title row-title">
            <span>渠道对账明细行（按渠道流水号比对实收与已退金额）</span>
            <div className="row-actions">
              <button
                type="button"
                className="link-button"
                onClick={prefillReconcileFromSucceeded}
              >
                从已到账支付单填入（演示辅助）
              </button>
              <button
                type="button"
                className="link-button link-blue"
                onClick={() =>
                  setReconRows((prev) => [
                    ...prev,
                    { providerTradeNo: "", paidYuan: "", refundedYuan: "0" },
                  ])
                }
              >
                + 新增明细行
              </button>
            </div>
          </div>
          <div className="tier-table">
            <div className="tier-row tier-head">
              <span>渠道交易单号</span>
              <span>实收金额（元）</span>
              <span>已退金额（元）</span>
            </div>
            {reconRows.map((row, idx) => (
              <div className="tier-row" key={idx}>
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
                  placeholder="例如：SIMULATED_TX_..."
                />
                <input
                  value={row.paidYuan}
                  onChange={(e) =>
                    setReconRows((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? { ...item, paidYuan: e.target.value }
                          : item,
                      ),
                    )
                  }
                  placeholder="0.00"
                />
                <div className="row-actions">
                  <input
                    className="flex-1"
                    value={row.refundedYuan}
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
                        setReconRows((prev) =>
                          prev.filter((_, i) => i !== idx),
                        )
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
                当前无渠道流水行，提交后将核查该商家是否存在未登记的本地已到账支付单。
              </div>
            )}
          </div>
          {modalError && (
            <div className="form-error">
              <Icon name="alert" size={15} />
              <span>{modalError}</span>
            </div>
          )}
          <div className="modal-footer modal-form-footer">
            <button
              type="button"
              className="btn btn-secondary"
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
      </div>
    </div>
  );
}
