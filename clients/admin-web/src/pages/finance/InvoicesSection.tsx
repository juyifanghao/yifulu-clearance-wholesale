import { formatShanghaiDate } from "../../domain/dateTime";
import { describeInvoiceSummary } from "../../domain/invoicePresentation";
import { formatMoneyFromCents } from "../../domain/money";
import { useMemo, useState, type FormEvent } from "react";
import { InvoiceHistory } from "../../components/InvoiceHistory";
import { api } from "../../services/api";
import type { PlatformInvoiceItem, ToastMessage } from "../../types";
import {
  CopyTextButton,
  Drawer,
  PdfUploadCard,
  PresetReasonPills,
} from "../../components/Overlays";
import { CopyId, EmptyState, Icon, StatusBadge } from "../../components/ui";
import { INVOICE_STATE_LABEL, formatShanghaiDateTime, isInvoiceRedFlushRequired } from "../../constants/domainLabels";
import { useFinanceWriteGuard } from "../../utils/useFinanceWriteGuard";

const requiresAmountCheck = (invoice: PlatformInvoiceItem) =>
  invoice.redAmountVerificationRequired || invoice.state === "RED_FLUSH_PENDING_VERIFICATION";

const isSpecialInvoice = (invoiceType?: string | null): boolean =>
  invoiceType === "SPECIAL" || invoiceType === "VAT_SPECIAL";

const INVOICE_REJECT_PRESETS = [
  "纳税人识别号与企业营业执照抬头不匹配，请核对后重新提交",
  "订单已发生部分退款，可开票金额已更新，请重新发起申请",
  "增值税专票缺少完整的开户行、账号或注册地址电话，请补齐后重提",
  "个人抬头仅支持开具增值税普通发票，请修改票种后重提",
];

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
  const [stateFilter, setStateFilter] = useState<
    "ALL" | "REQUESTED" | "RED_FLUSH_REQUIRED" | "ISSUED" | "RED_FLUSHED" | "REJECTED"
  >("ALL");
  const [invoiceModal, setInvoiceModal] = useState<{
    mode: "issue" | "reject" | "redFlush" | "detail";
    item: PlatformInvoiceItem;
    defaultNo: string;
  } | null>(null);
  const [invoiceNoInput, setInvoiceNoInput] = useState("");
  const [redAmountInput, setRedAmountInput] = useState("");
  const [invoiceReasonInput, setInvoiceReasonInput] = useState("");
  const [invoicePdfFile, setInvoicePdfFile] = useState<File | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const { runExclusive, isMounted } = useFinanceWriteGuard();

  const openInvoiceAction = (
    mode: "issue" | "reject" | "redFlush" | "detail",
    item: PlatformInvoiceItem,
  ) => {
    setModalError("");
    setInvoicePdfFile(null);
    const defaultNo =
      mode === "issue"
        ? `INV-${formatShanghaiDate().replace(/-/g, "")}-${item.orderId.slice(-6)}`
        : mode === "redFlush"
          ? (requiresAmountCheck(item) ? item.redFlushInvoiceNo ?? "" :
            `RED-${formatShanghaiDate().replace(/-/g, "")}-${item.orderId.slice(-6)}`)
          : "";
    setInvoiceNoInput(defaultNo);
    setRedAmountInput("");
    setInvoiceReasonInput("");
    setInvoiceModal({ mode, item, defaultNo });
  };

  const isDrawerDirty = useMemo(() => {
    if (!invoiceModal || invoiceModal.mode === "detail") return false;
    if (invoicePdfFile || redAmountInput) return true;
    if (invoiceReasonInput.trim().length > 0) return true;
    return invoiceNoInput.trim() !== invoiceModal.defaultNo;
  }, [invoiceModal, invoicePdfFile, invoiceReasonInput, invoiceNoInput, redAmountInput]);

  const filteredInvoices = useMemo(() => {
    if (stateFilter === "ALL") return visibleInvoices;
    if (stateFilter === "RED_FLUSH_REQUIRED") {
      return visibleInvoices.filter((inv) =>
        (isInvoiceRedFlushRequired(inv.state) || requiresAmountCheck(inv)),
      );
    }
    return visibleInvoices.filter((inv) => inv.state === stateFilter &&
      (stateFilter !== "RED_FLUSHED" || !requiresAmountCheck(inv)));
  }, [visibleInvoices, stateFilter]);

  const countByState = useMemo(
    () => ({
      requested: visibleInvoices.filter((inv) => inv.state === "REQUESTED")
        .length,
      redFlushRequired: visibleInvoices.filter((inv) =>
        (isInvoiceRedFlushRequired(inv.state) || requiresAmountCheck(inv)),
      ).length,
      issued: visibleInvoices.filter((inv) => inv.state === "ISSUED").length,
      redFlushed: visibleInvoices.filter((inv) => inv.state === "RED_FLUSHED" && !requiresAmountCheck(inv))
        .length,
      rejected: visibleInvoices.filter((inv) => inv.state === "REJECTED")
        .length,
    }),
    [visibleInvoices],
  );

  const openEvidencePdf = async (evidenceId: string, label: string) => {
    try {
      const url = await api.fetchEvidenceObjectUrl(evidenceId);
      if (!isMounted()) { URL.revokeObjectURL(url); return; }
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
      if (isMounted()) onNotify(cause instanceof Error ? cause.message : "发票 PDF 加载失败", "warning");
    }
  };

  const submitInvoiceAction = (event: FormEvent) => {
    event.preventDefault();
    if (!invoiceModal || invoiceModal.mode === "detail") return;
    const { mode, item } = invoiceModal;
    const trimmedNo = invoiceNoInput.trim();
    const trimmedReason = invoiceReasonInput.trim();
    const pdfFile = invoicePdfFile;
    if (mode === "issue") {
      if (!trimmedNo) { setModalError("请填写税局开具的电子发票号码"); return; }
      if (!pdfFile) { setModalError("请先上传电子发票 PDF 文件（不超过 2MB）"); return; }
    } else if (mode === "reject") {
      if (!trimmedReason) { setModalError("请填写开票驳回原因"); return; }
    } else {
      if (!trimmedNo) { setModalError("请填写红字电子发票号码"); return; }
      const actual = Number(redAmountInput);
      if (!/^\d+$/.test(redAmountInput) || !Number.isSafeInteger(actual) || actual !== item.amountCents) {
        setModalError("请核对红字票面金额，整张原蓝票须已全额红冲");
        return;
      }
    }
    setModalError("");
    void runExclusive(setActionBusy, async ({ isMounted: stillMounted }) => {
      if (mode === "issue") {
        if (!pdfFile) return;
        const uploaded = await api.uploadEvidence(pdfFile, "INVOICE");
        if (!stillMounted()) return;
        await api.runCommand("invoice.issue", { invoiceId: item.id, invoiceNo: trimmedNo, evidenceId: uploaded.id });
        if (!stillMounted()) return;
        onNotify("电子发票已开具完成并同步至买家下载中心", "success");
      } else if (mode === "reject") {
        await api.runCommand("invoice.reject", { invoiceId: item.id, reason: trimmedReason });
        if (!stillMounted()) return;
        onNotify("开票申请已驳回，已通知买家修改后重提", "info");
      } else {
        let redEvidenceId: string | undefined;
        if (pdfFile) {
          const uploaded = await api.uploadEvidence(pdfFile, "INVOICE");
          if (!stillMounted()) return;
          redEvidenceId = uploaded.id;
        }
        await api.runCommand("invoice.markRedFlushed", {
          invoiceId: item.id, redFlushInvoiceNo: trimmedNo,
          redFlushEvidenceId: redEvidenceId ?? null, actualRedAmountCents: Number(redAmountInput),
        });
        if (!stillMounted()) return;
        onNotify("退款红冲发票已登记归档", "success");
      }
      await onMutated();
      if (stillMounted()) setInvoiceModal(null);
    }, (cause) => setModalError(cause instanceof Error ? cause.message : "开票处理失败，请重试"));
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
      <div className="finance-subfilter-bar">
        {(
          [
            { key: "ALL", label: "全部申请", count: visibleInvoices.length },
            { key: "REQUESTED", label: "待开票", count: countByState.requested },
            {
              key: "RED_FLUSH_REQUIRED",
              label: "待红冲",
              count: countByState.redFlushRequired,
            },
            { key: "ISSUED", label: "已开票", count: countByState.issued },
            {
              key: "RED_FLUSHED",
              label: "已红冲",
              count: countByState.redFlushed,
            },
            { key: "REJECTED", label: "已驳回", count: countByState.rejected },
          ] as const
        ).map((pill) => (
          <button
            key={pill.key}
            type="button"
            className={`quick-pill ${stateFilter === pill.key ? "is-active" : ""}`}
            onClick={() => setStateFilter(pill.key)}
          >
            {pill.label}（{pill.count}）
          </button>
        ))}
      </div>
      <div className="data-table finance-invoices-table">
        <div className="data-thead">
          <span>开票申请 / 订单</span>
          <span>发票抬头 / 税号</span>
          <span>发票票种 / 邮箱</span>
          <span>开票金额</span>
          <span>发票号码与备注</span>
          <span>状态</span>
          <span>操作</span>
        </div>
        {filteredInvoices.map((inv) => {
          const special = isSpecialInvoice(inv.invoiceType);
          const needsRedFlush = (isInvoiceRedFlushRequired(inv.state) || requiresAmountCheck(inv));
          const docSummary = describeInvoiceSummary(inv);
          const blocked = isMakerCheckerBlocked(inv.ownerId, inv.merchantId);
          const blueEvidenceId = inv.evidenceId;
          const redEvidenceId = inv.redFlushEvidenceId;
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
                <span
                  className={`invoice-type-pill ${special ? "is-special" : ""}`}
                >
                  {special ? "增值税专票" : "增值税普票"}
                </span>
                <small>{inv.email || "未留接收邮箱"}</small>
              </span>
              <span>
                <strong className="price-text">
                  {formatMoneyFromCents(inv.amountCents)}
                </strong>
              </span>
              <span>
                <b>{inv.invoiceNo || "待开票"}</b>
                {docSummary.financeRedFlushSummary && (
                  <small>{docSummary.financeRedFlushSummary}</small>
                )}
                {inv.rejectReason && (
                  <small className="warning-text">驳回：{inv.rejectReason}</small>
                )}
                {inv.redFlushReason && (
                  <small
                    className={
                      needsRedFlush ? "warning-text" : "muted-text"
                    }
                  >
                    {`${docSummary.financeRedFlushReasonLabel}：${inv.redFlushReason}`}
                  </small>
                )}
              </span>
              <span>
                <StatusBadge
                  status={requiresAmountCheck(inv) ? "红冲金额待核" : INVOICE_STATE_LABEL[inv.state] ?? inv.state}
                />
              </span>
              <span className="row-actions">
                <button
                  type="button"
                  className="link-button"
                  onClick={() => openInvoiceAction("detail", inv)}
                >
                  抬头详情
                </button>
                {inv.state === "REQUESTED" && (
                  <>
                    <button
                      type="button"
                      className="link-button link-green"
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
                {needsRedFlush && (
                  <button
                    type="button"
                    className="link-button link-orange"
                    disabled={Boolean(disabledReason)}
                    title={disabledReason}
                    onClick={() => openInvoiceAction("redFlush", inv)}
                  >
                    {requiresAmountCheck(inv) ? "核对红冲金额" : "登记红冲"}
                  </button>
                )}
                {blueEvidenceId && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() =>
                      void openEvidencePdf(
                        blueEvidenceId,
                        `invoice-${inv.invoiceNo || inv.id}`,
                      )
                    }
                  >
                    查看蓝票
                  </button>
                )}
                {redEvidenceId && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() =>
                      void openEvidencePdf(
                        redEvidenceId,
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
        {filteredInvoices.length === 0 && (
          <EmptyState
            title="暂无匹配的自营开票申请"
            desc="买家对已付自营订单发起开票申请或退款触发红冲后将在此处展示"
          />
        )}
      </div>

      <Drawer
        open={Boolean(invoiceModal)}
        width="lg"
        dirty={isDrawerDirty}
        busy={actionBusy}
        title={
          invoiceModal?.mode === "issue"
            ? "上传电子发票并完成开具"
            : invoiceModal?.mode === "reject"
              ? "驳回买家开票申请"
              : invoiceModal?.mode === "redFlush"
                ? "登记退款红冲发票"
                : "开票抬头与税务资质详情"
        }
        badge={
          invoiceModal ? (
            <StatusBadge
              status={
                INVOICE_STATE_LABEL[invoiceModal.item.state] ??
                invoiceModal.item.state
              }
            />
          ) : null
        }
        subtitle={
          invoiceModal
            ? `${isSpecialInvoice(invoiceModal.item.invoiceType) ? "增值税专用发票" : "增值税普通发票"} · 开票金额 ${formatMoneyFromCents(invoiceModal.item.amountCents)}`
            : undefined
        }
        onClose={() => !actionBusy && setInvoiceModal(null)}
        footer={
          invoiceModal ? (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={actionBusy}
                onClick={() => setInvoiceModal(null)}
              >
                {invoiceModal.mode === "detail" ? "关闭" : "取消"}
              </button>
              {invoiceModal.mode !== "detail" && (
                <button
                  type="submit"
                  form="invoice-action-form"
                  className={`btn ${invoiceModal.mode === "reject" ? "btn-danger" : "btn-primary"}`}
                  disabled={actionBusy}
                >
                  {actionBusy
                    ? "提交中…"
                    : invoiceModal.mode === "issue"
                      ? "确认开票"
                      : invoiceModal.mode === "reject"
                        ? "确认驳回"
                        : "确认登记红冲"}
                </button>
              )}
            </>
          ) : null
        }
      >
        {invoiceModal && (
          <form id="invoice-action-form" onSubmit={submitInvoiceAction}>
            <dl className="detail-kv-grid">
              <div>
                <dt>关联自营订单</dt>
                <dd>
                  <CopyId id={invoiceModal.item.orderId} />
                </dd>
              </div>
              <div>
                <dt>可开票金额</dt>
                <dd>
                  <strong className="price-text">
                    {formatMoneyFromCents(invoiceModal.item.amountCents)}
                  </strong>
                </dd>
              </div>
              <div>
                <dt>发票票种</dt>
                <dd>
                  <span
                    className={`invoice-type-pill ${isSpecialInvoice(invoiceModal.item.invoiceType) ? "is-special" : ""}`}
                  >
                    {isSpecialInvoice(invoiceModal.item.invoiceType)
                      ? "增值税专用发票"
                      : "增值税普通发票"}
                  </span>
                </dd>
              </div>
              <div>
                <dt>接收电子邮箱</dt>
                <dd className="copyable-field-row">
                  <span>{invoiceModal.item.email || "未填写邮箱"}</span>
                  <CopyTextButton value={invoiceModal.item.email} />
                </dd>
              </div>
              <div className="full">
                <dt>发票抬头名称</dt>
                <dd className="copyable-field-row">
                  <b>{invoiceModal.item.title}</b>
                  <CopyTextButton value={invoiceModal.item.title} label="复制抬头" />
                </dd>
              </div>
              <div className="full">
                <dt>税号</dt>
                <dd className="copyable-field-row">
                  <b>{invoiceModal.item.taxId || "个人抬头无税号"}</b>
                  <CopyTextButton value={invoiceModal.item.taxId} label="复制税号" />
                </dd>
              </div>
            </dl>

            {(isSpecialInvoice(invoiceModal.item.invoiceType) ||
              invoiceModal.item.bankName ||
              invoiceModal.item.bankAccount ||
              invoiceModal.item.registerAddress ||
              invoiceModal.item.registerPhone) && (
              <div className="special-vat-box mt-14">
                <div className="special-vat-head">
                  <b>专票开票信息</b>
                </div>
                <dl className="detail-kv-grid">
                  <div>
                    <dt>开户银行</dt>
                    <dd className="copyable-field-row">
                      <span>{invoiceModal.item.bankName || "—"}</span>
                      <CopyTextButton value={invoiceModal.item.bankName} />
                    </dd>
                  </div>
                  <div>
                    <dt>银行账号</dt>
                    <dd className="copyable-field-row">
                      <span>{invoiceModal.item.bankAccount || "—"}</span>
                      <CopyTextButton value={invoiceModal.item.bankAccount} />
                    </dd>
                  </div>
                  <div>
                    <dt>企业注册地址</dt>
                    <dd className="copyable-field-row">
                      <span>{invoiceModal.item.registerAddress || "—"}</span>
                      <CopyTextButton value={invoiceModal.item.registerAddress} />
                    </dd>
                  </div>
                  <div>
                    <dt>企业注册电话</dt>
                    <dd className="copyable-field-row">
                      <span>{invoiceModal.item.registerPhone || "—"}</span>
                      <CopyTextButton value={invoiceModal.item.registerPhone} />
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {invoiceModal.mode === "detail" && (invoiceModal.item.invoiceNo || invoiceModal.item.redFlushInvoiceNo || Boolean(invoiceModal.item.history?.length)) && (
              <InvoiceHistory key={invoiceModal.item.id + ":" + invoiceModal.item.version}
                load={() => api.resource<PlatformInvoiceItem>("invoices", invoiceModal.item.id)}
                download={openEvidencePdf}
                currentState={invoiceModal.item.state}
                currentInvoiceNo={invoiceModal.item.invoiceNo} />
            )}
            {(invoiceModal.item.invoiceNo ||
              invoiceModal.item.redFlushInvoiceNo ||
              invoiceModal.item.redFlushReason ||
              invoiceModal.item.rejectReason) && (() => {
              const modalDocSummary = describeInvoiceSummary(invoiceModal.item);
              return (
              <div className="drawer-sub-section mt-14">
                <div className="form-section-title">
                  开具与红冲归档记录
                </div>
                <dl className="detail-kv-grid">
                  {invoiceModal.item.invoiceNo && (
                    <div>
                      <dt>{modalDocSummary.currentBlueLabel}</dt>
                      <dd className="copyable-field-row">
                        <b>{invoiceModal.item.invoiceNo}</b>
                        <CopyTextButton value={invoiceModal.item.invoiceNo} />
                      </dd>
                    </div>
                  )}
                  {invoiceModal.item.redFlushInvoiceNo && (
                    <div>
                      <dt>{modalDocSummary.financeRedFlushDetailTerm}</dt>
                      <dd className="copyable-field-row">
                        <b>{invoiceModal.item.redFlushInvoiceNo}</b>
                        <CopyTextButton
                          value={invoiceModal.item.redFlushInvoiceNo}
                        />
                      </dd>
                    </div>
                  )}
                  {invoiceModal.item.redFlushedAt && (
                    <div>
                      <dt>{modalDocSummary.isHistoricalRedFlush ? "历史红冲登记时间" : "红冲登记时间"}</dt>
                      <dd>
                        {formatShanghaiDateTime(invoiceModal.item.redFlushedAt)}
                      </dd>
                    </div>
                  )}
                  {invoiceModal.item.redFlushReason && (
                    <div className="full">
                      <dt>{modalDocSummary.isHistoricalRedFlush ? "历史红冲触发原因" : "红冲触发原因"}</dt>
                      <dd>{invoiceModal.item.redFlushReason}</dd>
                    </div>
                  )}
                  {invoiceModal.item.rejectReason && (
                    <div className="full">
                      <dt>最近驳回原因</dt>
                      <dd>{invoiceModal.item.rejectReason}</dd>
                    </div>
                  )}
                </dl>
              </div>
              );
            })()}

            {(invoiceModal.mode === "issue" ||
              invoiceModal.mode === "redFlush") && (
              <div className="mt-16">
                <label className="form-field">
                  <span>
                    {invoiceModal.mode === "issue"
                      ? "蓝字电子发票号码"
                      : "红字电子发票号码"}{" "}
                    <em>*</em>
                  </span>
                  <input
                    value={invoiceNoInput}
                    readOnly={Boolean(requiresAmountCheck(invoiceModal.item))}
                    onChange={(e) => setInvoiceNoInput(e.target.value)}
                    placeholder="请输入税局开具的 20 位电子发票号码"
                    required
                  />
                </label>
                {invoiceModal.mode === "redFlush" && (
                  <label className="form-field mt-12">
                    <span>实际红冲金额（分，填正数）</span>
                    <input inputMode="numeric" value={redAmountInput} required
                      onChange={(event) => setRedAmountInput(event.target.value)} />
                  </label>
                )}
                {!requiresAmountCheck(invoiceModal.item) && (
                <div className="form-field mt-12">
                  <span>
                    {invoiceModal.mode === "issue" ? (
                      <>
                        电子发票 PDF 原件 <em>*</em>
                      </>
                    ) : (
                      "红字发票 PDF 原件（选填）"
                    )}
                  </span>
                  <PdfUploadCard
                    file={invoicePdfFile}
                    required={invoiceModal.mode === "issue"}
                    onSelect={setInvoicePdfFile}
                  />
                </div>
                )}
              </div>
            )}

            {invoiceModal.mode === "reject" && (
              <div className="mt-16">
                <PresetReasonPills
                  options={INVOICE_REJECT_PRESETS}
                  value={invoiceReasonInput}
                  onSelect={setInvoiceReasonInput}
                  label="常见驳回原因："
                />
                <label className="form-field mt-10">
                  <span>
                    驳回原因说明 <em>*</em>
                  </span>
                  <textarea
                    rows={3}
                    value={invoiceReasonInput}
                    onChange={(e) => setInvoiceReasonInput(e.target.value)}
                    placeholder="请说明抬头、税号、专票四要素或订单退款变动原因"
                    required
                  />
                </label>
              </div>
            )}

            {modalError && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{modalError}</span>
              </div>
            )}
          </form>
        )}
      </Drawer>
    </>
  );
}
