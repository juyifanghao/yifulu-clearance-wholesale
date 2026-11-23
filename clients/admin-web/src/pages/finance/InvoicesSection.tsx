import { useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type { PlatformInvoiceItem, ToastMessage } from "../../types";
import { CopyId, EmptyState, Icon, StatusBadge, money } from "../../components/ui";
import { INVOICE_STATE_LABEL } from "../../constants/domainLabels";

export function InvoicesSection({
  visibleInvoices,
  canReadPayments,
  canVerify,
  isMakerCheckerBlocked,
  onMutated,
  onNotify,
}: {
  visibleInvoices: PlatformInvoiceItem[];
  canReadPayments: boolean;
  canVerify: boolean;
  isMakerCheckerBlocked: (ownerId: string, merchantId: string) => boolean;
  onMutated: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [invoiceModal, setInvoiceModal] = useState<{
    mode: "issue" | "reject" | "redFlush";
    item: PlatformInvoiceItem;
  } | null>(null);
  const [invoiceNoInput, setInvoiceNoInput] = useState("");
  const [invoiceReasonInput, setInvoiceReasonInput] = useState("");
  const [invoicePdfFile, setInvoicePdfFile] = useState<File | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const openInvoiceAction = (
    mode: "issue" | "reject" | "redFlush",
    item: PlatformInvoiceItem,
  ) => {
    setModalError("");
    setInvoicePdfFile(null);
    setInvoiceNoInput(
      mode === "issue"
        ? `INV-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${item.orderId.slice(-6)}`
        : mode === "redFlush"
          ? `RED-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${item.orderId.slice(-6)}`
          : "",
    );
    setInvoiceReasonInput("");
    setInvoiceModal({ mode, item });
  };

  const openEvidencePdf = async (evidenceId: string, label: string) => {
    try {
      const url = await api.fetchEvidenceObjectUrl(evidenceId);
      const win = window.open(url, "_blank", "noopener,noreferrer");
      if (!win) {
        const link = document.createElement("a");
        link.href = url;
        link.download = `${label}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (cause) {
      onNotify(
        cause instanceof Error ? cause.message : "发票 PDF 加载失败",
        "warning",
      );
    }
  };

  const submitInvoiceAction = async (event: FormEvent) => {
    event.preventDefault();
    if (!invoiceModal) return;
    const { mode, item } = invoiceModal;
    setActionBusy(true);
    setModalError("");
    try {
      if (mode === "issue") {
        if (!invoiceNoInput.trim()) {
          setModalError("请填写电子发票号码");
          return;
        }
        if (!invoicePdfFile) {
          setModalError("请先选择电子发票 PDF 文件（不超过 2MB）");
          return;
        }
        const uploaded = await api.uploadEvidence(invoicePdfFile, "INVOICE");
        await api.runCommand("invoice.issue", {
          invoiceId: item.id,
          invoiceNo: invoiceNoInput.trim(),
          evidenceId: uploaded.id,
        });
        onNotify("电子发票已开具并同步给买家下载", "success");
      } else if (mode === "reject") {
        if (!invoiceReasonInput.trim()) {
          setModalError("请填写开票驳回原因");
          return;
        }
        await api.runCommand("invoice.reject", {
          invoiceId: item.id,
          reason: invoiceReasonInput.trim(),
        });
        onNotify("开票申请已驳回", "info");
      } else {
        if (!invoiceNoInput.trim()) {
          setModalError("请填写红字发票号码");
          return;
        }
        let redEvidenceId: string | undefined;
        if (invoicePdfFile) {
          const uploaded = await api.uploadEvidence(invoicePdfFile, "INVOICE");
          redEvidenceId = uploaded.id;
        }
        await api.runCommand("invoice.markRedFlushed", {
          invoiceId: item.id,
          redFlushInvoiceNo: invoiceNoInput.trim(),
          redFlushEvidenceId: redEvidenceId ?? null,
        });
        onNotify("退款红冲发票已登记完成", "success");
      }
      await onMutated();
      setInvoiceModal(null);
    } catch (cause) {
      setModalError(
        cause instanceof Error ? cause.message : "开票处理失败，请重试",
      );
    } finally {
      setActionBusy(false);
    }
  };

  if (!canReadPayments) {
    return (
      <EmptyState
        title="暂无开票记录访问权限"
        desc="需财务权限方可查看自营开票申请"
      />
    );
  }

  return (
    <>
      <div className="data-table finance-invoices-table">
        <div className="data-thead">
          <span>开票申请 / 订单</span>
          <span>发票抬头 / 税号</span>
          <span>票种 / 邮箱</span>
          <span>开票金额</span>
          <span>发票号码</span>
          <span>状态</span>
          <span>操作</span>
        </div>
        {visibleInvoices.map((inv) => {
          const blocked = isMakerCheckerBlocked(inv.ownerId, inv.merchantId);
          const disabledReason = !canVerify
            ? "需财务核验权限"
            : blocked
              ? "不能处理本人或所属商家的开票申请"
              : undefined;
          return (
            <div className="data-tr" key={inv.id}>
              <span>
                <CopyId id={inv.id} />
                <small>
                  订单 <CopyId id={inv.orderId} />
                </small>
              </span>
              <span>
                <b>{inv.title}</b>
                <small>
                  {inv.buyerKind === "ENTERPRISE" ? "企业抬头" : "个人抬头"}
                  {inv.taxId ? ` · ${inv.taxId}` : ""}
                </small>
              </span>
              <span>
                <b>
                  {inv.invoiceType === "VAT_SPECIAL"
                    ? "增值税专票"
                    : "增值税普票"}
                </b>
                <small>{inv.email || "未填邮箱"}</small>
              </span>
              <span>
                <b>{money(inv.amountCents / 100)}</b>
              </span>
              <span>
                <b>{inv.invoiceNo || "待开票"}</b>
                {inv.redFlushInvoiceNo && (
                  <small>红字号：{inv.redFlushInvoiceNo}</small>
                )}
                {inv.rejectReason && <small>驳回：{inv.rejectReason}</small>}
                {inv.redFlushReason && !inv.redFlushInvoiceNo && (
                  <small>红冲事由：{inv.redFlushReason}</small>
                )}
              </span>
              <span>
                <StatusBadge
                  status={INVOICE_STATE_LABEL[inv.state] ?? inv.state}
                />
              </span>
              <span className="row-actions">
                {inv.state === "REQUESTED" && (
                  <>
                    <button
                      type="button"
                      className="link-button"
                      disabled={Boolean(disabledReason)}
                      title={disabledReason}
                      onClick={() => openInvoiceAction("issue", inv)}
                    >
                      上传开票
                    </button>
                    <button
                      type="button"
                      className="link-button link-red"
                      disabled={Boolean(disabledReason)}
                      title={disabledReason}
                      onClick={() => openInvoiceAction("reject", inv)}
                    >
                      驳回
                    </button>
                  </>
                )}
                {inv.state === "RED_FLUSH_PENDING" && (
                  <button
                    type="button"
                    className="link-button link-orange"
                    disabled={Boolean(disabledReason)}
                    title={disabledReason}
                    onClick={() => openInvoiceAction("redFlush", inv)}
                  >
                    登记红冲
                  </button>
                )}
                {inv.evidenceId && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() =>
                      void openEvidencePdf(
                        inv.evidenceId!,
                        `invoice-${inv.invoiceNo || inv.id}`,
                      )
                    }
                  >
                    查看蓝票
                  </button>
                )}
                {inv.redFlushEvidenceId && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() =>
                      void openEvidencePdf(
                        inv.redFlushEvidenceId!,
                        `red-invoice-${inv.redFlushInvoiceNo || inv.id}`,
                      )
                    }
                  >
                    查看红票
                  </button>
                )}
              </span>
            </div>
          );
        })}
        {visibleInvoices.length === 0 && (
          <EmptyState
            title="暂无自营开票申请"
            desc="买家对已付自营订单提交开票申请后将展示在此处"
          />
        )}
      </div>

      {invoiceModal && (
        <div
          className="modal-backdrop"
          onClick={() => !actionBusy && setInvoiceModal(null)}
        >
          <div
            className="editor-modal detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">SELF-OPERATED INVOICE</span>
                <h2>
                  {invoiceModal.mode === "issue"
                    ? "上传电子发票 PDF 并开具"
                    : invoiceModal.mode === "reject"
                      ? "驳回开票申请"
                      : "登记退款红冲发票"}
                </h2>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => !actionBusy && setInvoiceModal(null)}
                aria-label="关闭弹窗"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitInvoiceAction}
            >
              <div className="detail-kv-grid">
                <div>
                  <span>订单编号</span>
                  <b>{invoiceModal.item.orderId}</b>
                </div>
                <div>
                  <span>可开票金额</span>
                  <b>{money(invoiceModal.item.amountCents / 100)}</b>
                </div>
                <div>
                  <span>开票抬头</span>
                  <b>{invoiceModal.item.title}</b>
                </div>
                <div>
                  <span>纳税人识别号</span>
                  <b>{invoiceModal.item.taxId || "个人抬头无税号"}</b>
                </div>
              </div>

              {invoiceModal.mode !== "reject" ? (
                <>
                  <label className="form-field">
                    <span>
                      {invoiceModal.mode === "issue"
                        ? "蓝字电子发票号码 *"
                        : "红字电子发票号码 *"}
                    </span>
                    <input
                      value={invoiceNoInput}
                      onChange={(e) => setInvoiceNoInput(e.target.value)}
                      placeholder="请输入税局开出的电子发票号码"
                      required
                    />
                  </label>
                  <label className="form-field">
                    <span>
                      {invoiceModal.mode === "issue"
                        ? "电子发票 PDF 文件 *（不超过 2MB）"
                        : "红字发票 PDF 文件（可选，不超过 2MB）"}
                    </span>
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      onChange={(e) =>
                        setInvoicePdfFile(e.target.files?.[0] ?? null)
                      }
                    />
                    {invoicePdfFile && (
                      <small>
                        已选择：{invoicePdfFile.name}（
                        {(invoicePdfFile.size / 1024).toFixed(1)} KB）
                      </small>
                    )}
                  </label>
                </>
              ) : (
                <label className="form-field">
                  <span>驳回原因 *</span>
                  <textarea
                    rows={3}
                    value={invoiceReasonInput}
                    onChange={(e) => setInvoiceReasonInput(e.target.value)}
                    placeholder="请说明抬头、税号或订单退款变动原因，便于买家修正后重提"
                    required
                  />
                </label>
              )}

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
                  onClick={() => setInvoiceModal(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={actionBusy}
                >
                  {actionBusy
                    ? "提交中…"
                    : invoiceModal.mode === "issue"
                      ? "确认上传并开票"
                      : invoiceModal.mode === "reject"
                        ? "确认驳回"
                        : "确认登记红冲"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
