import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type {
  PlatformPaymentItem,
  PlatformReconciliationItem,
  ToastMessage,
} from "../../types";
import { Drawer } from "../../components/Overlays";
import {
  CopyId,
  EmptyState,
  Icon,
  StatusBadge,
  shortId,
} from "../../components/ui";
import { humanizeReconciliationMismatch } from "../../constants/domainLabels";

export function ReconciliationSection({
  reconciliations,
  merchantNames,
  canReconcile,
}: {
  reconciliations: PlatformReconciliationItem[];
  merchantNames: Map<string, string>;
  canReconcile: boolean;
}) {
  const [detailRecon, setDetailRecon] =
    useState<PlatformReconciliationItem | null>(null);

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
          <span>外部账单编号</span>
          <span>核对笔数</span>
          <span>核对结论</span>
          <span>差异摘要</span>
          <span>核对时间</span>
          <span>操作</span>
        </div>
        {reconciliations.map((rec) => {
          const parsedMismatches = rec.mismatches.map(
            humanizeReconciliationMismatch,
          );
          return (
            <div className="data-tr" key={rec.id}>
              <span>
                <CopyId id={rec.id} />
              </span>
              <span>
                <b>{merchantNames.get(rec.merchantId) ?? "入驻商家"}</b>
              </span>
              <span>{rec.sourceReference}</span>
              <span>
                <b>{rec.comparedRows} 笔</b>
              </span>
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
                {parsedMismatches.length === 0 ? (
                  <span className="muted-text">零差异闭环</span>
                ) : (
                  <span className="recon-mismatch-inline">
                    <span className="recon-mismatch-tag">
                      {parsedMismatches[0].tag}
                    </span>
                    <small className="danger-text">
                      {parsedMismatches[0].detail}
                      {parsedMismatches.length > 1
                        ? ` 等 ${parsedMismatches.length} 项`
                        : ""}
                    </small>
                  </span>
                )}
              </span>
              <span className="muted-text">
                {rec.createdAt.replace("T", " ").slice(0, 16)}
              </span>
              <span className="row-actions">
                <button
                  type="button"
                  className="link-button"
                  onClick={() => setDetailRecon(rec)}
                >
                  查看明细
                </button>
              </span>
            </div>
          );
        })}
      </div>
      {reconciliations.length === 0 && (
        <EmptyState
          title="暂无渠道对账记录"
          desc="点击右上角「发起渠道对账」可比对外部渠道账单与本地已入账流水"
        />
      )}

      <Drawer
        open={Boolean(detailRecon)}
        width="md"
        title="渠道对账核对报告"
        badge={
          detailRecon ? (
            <StatusBadge
              status={
                detailRecon.mismatches.length === 0
                  ? "账实一致"
                  : `发现差异 (${detailRecon.mismatches.length})`
              }
            />
          ) : null
        }
        subtitle={
          detailRecon
            ? `对账商家：${merchantNames.get(detailRecon.merchantId) ?? "入驻商家"} · 核对时间 ${detailRecon.createdAt.replace("T", " ").slice(0, 16)}`
            : undefined
        }
        onClose={() => setDetailRecon(null)}
        footer={
          <>
            <span />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setDetailRecon(null)}
            >
              关闭
            </button>
          </>
        }
      >
        {detailRecon && (
          <>
            <dl className="detail-kv-grid">
              <div>
                <dt>对账批次编号</dt>
                <dd>
                  <CopyId id={detailRecon.id} />
                </dd>
              </div>
              <div>
                <dt>对账商家</dt>
                <dd>
                  {merchantNames.get(detailRecon.merchantId) ?? "入驻商家"}
                </dd>
              </div>
              <div>
                <dt>外部对账单编号</dt>
                <dd>{detailRecon.sourceReference}</dd>
              </div>
              <div>
                <dt>本地已入账比对笔数</dt>
                <dd>
                  <b>{detailRecon.comparedRows} 笔</b>
                </dd>
              </div>
            </dl>

            <div className="drawer-sub-section">
              <div className="form-section-title">
                比对差异清单（{detailRecon.mismatches.length} 项）
              </div>
              {detailRecon.mismatches.length === 0 ? (
                <div className="section-tip">
                  <Icon name="check" size={17} />
                  <span>
                    本批次外部渠道流水与平台本地已确认收款、退款金额逐笔核对完全一致，无遗漏或长短款差异。
                  </span>
                </div>
              ) : (
                <div className="recon-mismatch-list">
                  {detailRecon.mismatches.map((raw, idx) => {
                    const parsed = humanizeReconciliationMismatch(raw);
                    return (
                      <div
                        className={`recon-mismatch-card is-${parsed.tone}`}
                        key={`${raw}-${idx}`}
                      >
                        <StatusBadge
                          status={parsed.tag}
                          tone={parsed.tone === "red" ? "red" : "orange"}
                        />
                        <p>{parsed.detail}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </Drawer>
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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !actionBusy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [actionBusy, onClose]);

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
      onNotify("该商家当前暂无已入账收款流水，将以空账单执行核对", "info");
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
      setModalError("请选择要执行对账的商家主体");
      return;
    }
    if (!reconSourceRef.trim()) {
      setModalError("请填写外部对账单批次编号");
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
          "对账单明细格式有误：请填写渠道交易流水号，且已退金额不能大于实收金额",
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
            : `对账发现 ${result.mismatches.length} 项差异，请点击「查看明细」核查`,
          result.mismatches.length === 0 ? "success" : "warning",
        );
      } else {
        await onCompleted();
        onNotify("对账批次已生成", "success");
      }
      onClose();
    } catch (cause) {
      setModalError(cause instanceof Error ? cause.message : "对账提交失败");
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => !actionBusy && onClose()}>
      <div className="editor-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>发起渠道账单核对</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={() => !actionBusy && onClose()}
            aria-label="关闭对账弹窗"
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        <form className="editor-body" onSubmit={submitReconcile}>
          <div className="form-grid">
            <label className="form-field">
              <span>
                对账商家主体 <em>*</em>
              </span>
              {knownMerchantIds.length > 0 ? (
                <select
                  value={reconMerchantId}
                  onChange={(e) => setReconMerchantId(e.target.value)}
                >
                  {knownMerchantIds.map((id) => (
                    <option key={id} value={id}>
                      {merchantNames.get(id)
                        ? `${merchantNames.get(id)}（${shortId(id, 6)}）`
                        : shortId(id, 8)}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={reconMerchantId}
                  onChange={(e) => setReconMerchantId(e.target.value)}
                  placeholder="请输入对账商家编号"
                />
              )}
            </label>
            <label className="form-field">
              <span>
                外部对账单批次号 <em>*</em>
              </span>
              <input
                value={reconSourceRef}
                onChange={(e) => setReconSourceRef(e.target.value)}
                placeholder="例如：WX-STATEMENT-20261124"
              />
            </label>
          </div>
          <div className="form-section-title row-title">
            <span>渠道对账明细行（按渠道交易流水号逐笔比对实收与已退金额）</span>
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
              <span>渠道交易流水号</span>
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
                  placeholder="填写渠道流水单号"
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
                当前无外部流水明细，提交后将核查该商家是否存在未登记在账单中的本地已入账收款单。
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
      </div>
    </div>
  );
}
