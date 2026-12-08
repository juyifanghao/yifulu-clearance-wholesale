import { useMemo, useState, type FormEvent } from "react";
import {
  Drawer,
  PdfUploadCard,
  PresetReasonPills,
} from "../../../components/Overlays";
import { Icon, StatusBadge } from "../../../components/ui";
import { INVOICE_STATE_LABEL } from "../../../constants/domainLabels";
import { formatMoneyFromCents } from "../../../domain/money";
import { api } from "../../../services/api";
import type { ApiClientError } from "../../../services/apiBoundary";
import type { PlatformInvoiceItem, ToastMessage } from "../../../types";
import { useFinanceWriteGuard } from "../../../utils/useFinanceWriteGuard";
import { InvoiceSummaryCards } from "./InvoiceSummaryCards";

export type InvoiceActionMode = "issue" | "reject" | "redFlush" | "detail";

export interface InvoiceModalState {
  mode: InvoiceActionMode;
  item: PlatformInvoiceItem;
  defaultNo: string;
}

export const requiresAmountCheck = (invoice: PlatformInvoiceItem) =>
  invoice.redAmountVerificationRequired ||
  invoice.state === "RED_FLUSH_PENDING_VERIFICATION";

const INVOICE_REJECT_PRESETS = [
  "纳税人识别号与企业营业执照抬头不匹配，请核对后重新提交",
  "订单已发生部分退款，可开票金额已更新，请重新发起申请",
  "增值税专票缺少完整的开户行、账号或注册地址电话，请补齐后重提",
  "个人抬头仅支持开具增值税普通发票，请修改票种后重提",
];

export function InvoiceActionDrawer({
  modal,
  isSpecial,
  onClose,
  onMutated,
  onNotify,
  onOpenEvidencePdf,
}: {
  modal: InvoiceModalState;
  isSpecial: boolean;
  onClose: () => void;
  onMutated: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onOpenEvidencePdf: (evidenceId: string, label: string) => Promise<void>;
}) {
  const [invoiceNoInput, setInvoiceNoInput] = useState(modal.defaultNo);
  const [redAmountInput, setRedAmountInput] = useState("");
  const [invoiceReasonInput, setInvoiceReasonInput] = useState("");
  const [invoicePdfFile, setInvoicePdfFile] = useState<File | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const { runExclusive } = useFinanceWriteGuard();

  const isDrawerDirty = useMemo(() => {
    if (modal.mode === "detail") return false;
    if (invoicePdfFile || redAmountInput) return true;
    if (invoiceReasonInput.trim().length > 0) return true;
    return invoiceNoInput.trim() !== modal.defaultNo;
  }, [modal, invoicePdfFile, invoiceReasonInput, invoiceNoInput, redAmountInput]);

  const submitInvoiceAction = (event: FormEvent) => {
    event.preventDefault();
    if (modal.mode === "detail") return;
    const { mode, item } = modal;
    const trimmedNo = invoiceNoInput.trim();
    const trimmedReason = invoiceReasonInput.trim();
    const pdfFile = invoicePdfFile;
    if (mode === "issue") {
      if (!trimmedNo) {
        setModalError("请填写税局开具的电子发票号码");
        return;
      }
      if (!pdfFile) {
        setModalError("请先上传电子发票 PDF 文件（不超过 2MB）");
        return;
      }
    } else if (mode === "reject") {
      if (!trimmedReason) {
        setModalError("请填写开票驳回原因");
        return;
      }
    } else {
      if (!trimmedNo) {
        setModalError("请填写红字电子发票号码");
        return;
      }
      const actual = Number(redAmountInput);
      if (
        !/^\d+$/.test(redAmountInput) ||
        !Number.isSafeInteger(actual) ||
        actual !== item.amountCents
      ) {
        setModalError("请核对红字票面金额，整张原蓝票须已全额红冲");
        return;
      }
    }
    setModalError("");
    void runExclusive(
      setActionBusy,
      async ({ isMounted: stillMounted }) => {
        if (mode === "issue") {
          if (!pdfFile) return;
          const uploaded = await api.uploadEvidence(pdfFile, "INVOICE");
          if (!stillMounted()) return;
          await api.runCommand("invoice.issue", {
            invoiceId: item.id,
            invoiceNo: trimmedNo,
            evidenceId: uploaded.id,
          });
          if (!stillMounted()) return;
          onNotify("电子发票已开具完成并同步至买家下载中心", "success");
        } else if (mode === "reject") {
          await api.runCommand("invoice.reject", {
            invoiceId: item.id,
            reason: trimmedReason,
          });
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
            invoiceId: item.id,
            redFlushInvoiceNo: trimmedNo,
            redFlushEvidenceId: redEvidenceId ?? null,
            actualRedAmountCents: Number(redAmountInput),
          });
          if (!stillMounted()) return;
          onNotify("退款红冲发票已登记归档", "success");
        }
        await onMutated();
        if (stillMounted()) onClose();
      },
      (cause) => {
        const err = cause as ApiClientError | undefined;
        if (err?.code === "UNSUPPORTED_FILE_TYPE") {
          setModalError("不支持的文件格式，发票请上传标准 PDF 文件");
          return;
        }
        setModalError(
          cause instanceof Error ? cause.message : "开票处理失败，请重试",
        );
      },
    );
  };

  const { item, mode } = modal;
  const amountCheckRequired = requiresAmountCheck(item);

  return (
    <Drawer
      open
      width="lg"
      dirty={isDrawerDirty}
      busy={actionBusy}
      title={
        mode === "issue"
          ? "上传电子发票并完成开具"
          : mode === "reject"
            ? "驳回买家开票申请"
            : mode === "redFlush"
              ? "登记退款红冲发票"
              : "开票抬头与税务资质详情"
      }
      badge={
        <StatusBadge status={INVOICE_STATE_LABEL[item.state] ?? item.state} />
      }
      subtitle={`${isSpecial ? "增值税专用发票" : "增值税普通发票"} · 开票金额 ${formatMoneyFromCents(item.amountCents)}`}
      onClose={() => !actionBusy && onClose()}
      footer={
        <>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={actionBusy}
            onClick={onClose}
          >
            {mode === "detail" ? "关闭" : "取消"}
          </button>
          {mode !== "detail" && (
            <button
              type="submit"
              form="invoice-action-form"
              className={`btn ${mode === "reject" ? "btn-danger" : "btn-primary"}`}
              disabled={actionBusy}
            >
              {actionBusy
                ? "提交中…"
                : mode === "issue"
                  ? "确认开票"
                  : mode === "reject"
                    ? "确认驳回"
                    : "确认登记红冲"}
            </button>
          )}
        </>
      }
    >
      <form id="invoice-action-form" onSubmit={submitInvoiceAction}>
        <InvoiceSummaryCards
          item={item}
          isSpecial={isSpecial}
          showHistory={mode === "detail"}
          onOpenEvidencePdf={onOpenEvidencePdf}
        />

        {(mode === "issue" || mode === "redFlush") && (
          <div className="mt-16">
            <label className="form-field">
              <span>
                {mode === "issue" ? "蓝字电子发票号码" : "红字电子发票号码"}{" "}
                <em>*</em>
              </span>
              <input
                value={invoiceNoInput}
                readOnly={Boolean(amountCheckRequired)}
                onChange={(e) => setInvoiceNoInput(e.target.value)}
                placeholder="请输入税局开具的 20 位电子发票号码"
                required
              />
            </label>
            {mode === "redFlush" && (
              <label className="form-field mt-12">
                <span>实际红冲金额（分，填正数）</span>
                <input
                  inputMode="numeric"
                  value={redAmountInput}
                  required
                  onChange={(event) => setRedAmountInput(event.target.value)}
                />
              </label>
            )}
            {!amountCheckRequired && (
              <div className="form-field mt-12">
                <span>
                  {mode === "issue" ? (
                    <>
                      电子发票 PDF 原件 <em>*</em>
                    </>
                  ) : (
                    "红字发票 PDF 原件（选填）"
                  )}
                </span>
                <PdfUploadCard
                  file={invoicePdfFile}
                  required={mode === "issue"}
                  onSelect={setInvoicePdfFile}
                />
              </div>
            )}
          </div>
        )}

        {mode === "reject" && (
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
    </Drawer>
  );
}
