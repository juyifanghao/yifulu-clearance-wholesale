import { useState, type FormEvent } from "react";
import { Alert, Button, Drawer, Input, Space } from "antd";
import { ConsoleEvidenceUpload } from "../../../components/console/ConsoleEvidenceUpload";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import { formatMoneyFromCents } from "../../../domain/money";
import { useSubmitInvoiceActionMutation } from "../../../queries/financeQueries";
import type { ApiClientError } from "../../../services/apiBoundary";
import { formatClientError } from "../../../services/httpClient";
import type { PlatformInvoiceItem, ToastMessage } from "../../../types";
import { InvoiceSummaryCards } from "./InvoiceSummaryCards";

export type InvoiceActionMode = "issue" | "reject" | "redFlush" | "detail";

export interface InvoiceModalState {
  mode: InvoiceActionMode;
  item: PlatformInvoiceItem;
  defaultNo: string;
}

export const requiresAmountCheck = (invoice: PlatformInvoiceItem) =>
  Boolean(invoice.redAmountVerificationRequired) ||
  invoice.state === "RED_FLUSH_PENDING_VERIFICATION";

const INVOICE_REJECT_PRESETS = [
  "纳税人识别号与企业营业执照抬头不匹配，请核对后重新提交",
  "订单已发生部分退款，可开票金额已更新，请重新发起申请",
  "增值税专票缺少完整的开户行、账号或注册地址电话，请补齐后重提",
  "个人抬头仅支持开具增值税普通发票，请修改票种后重提",
];

export function InvoiceActionDrawer({
  userId,
  modal,
  isSpecial,
  onClose,
  onFinanceMutated,
  onNotify,
  onOpenEvidencePdf,
}: {
  userId?: string;
  modal: InvoiceModalState;
  isSpecial: boolean;
  onClose: () => void;
  onFinanceMutated?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onOpenEvidencePdf: (evidenceId: string, label: string) => Promise<void>;
}) {
  const [invoiceNoInput, setInvoiceNoInput] = useState(modal.defaultNo);
  const [redAmountInput, setRedAmountInput] = useState("");
  const [invoiceReasonInput, setInvoiceReasonInput] = useState("");
  const [invoicePdfFile, setInvoicePdfFile] = useState<File | null>(null);
  const [modalError, setModalError] = useState("");

  const submitMutation = useSubmitInvoiceActionMutation(userId, {
    onSuccess: (mode) => {
      onFinanceMutated?.();
      if (mode === "issue") {
        onNotify("电子发票已开具完成并同步至买家下载中心", "success");
      } else if (mode === "reject") {
        onNotify("开票申请已驳回，已通知买家修改后重提", "info");
      } else {
        onNotify("退款红冲发票已登记归档", "success");
      }
      onClose();
    },
    onError: (cause) => {
      const err = cause as ApiClientError | undefined;
      if (err?.code === "UNSUPPORTED_FILE_TYPE") {
        setModalError("不支持的文件格式，发票请上传标准 PDF 文件");
        return;
      }
      setModalError(
        formatClientError(cause, "platform", "开票处理失败，请重试"),
      );
    },
  });

  const submitInvoiceAction = (event: FormEvent) => {
    event.preventDefault();
    if (modal.mode === "detail") return;
    const { mode, item } = modal;
    const trimmedNo = invoiceNoInput.trim();
    const trimmedReason = invoiceReasonInput.trim();
    if (mode === "issue") {
      if (!trimmedNo) {
        setModalError("请填写税局开具的电子发票号码");
        return;
      }
      if (!invoicePdfFile) {
        setModalError("请先上传电子发票 PDF 文件（不超过 2MB）");
        return;
      }
      setModalError("");
      submitMutation.submit({
        mode: "issue",
        invoiceId: item.id,
        invoiceNo: trimmedNo,
        pdfFile: invoicePdfFile,
      });
      return;
    }
    if (mode === "reject") {
      if (!trimmedReason) {
        setModalError("请填写开票驳回原因");
        return;
      }
      setModalError("");
      submitMutation.submit({
        mode: "reject",
        invoiceId: item.id,
        reason: trimmedReason,
      });
      return;
    }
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
    setModalError("");
    submitMutation.submit({
      mode: "redFlush",
      invoiceId: item.id,
      redFlushInvoiceNo: trimmedNo,
      actualRedAmountCents: actual,
      pdfFile: invoicePdfFile,
    });
  };

  const { item, mode } = modal;
  const amountCheckRequired = requiresAmountCheck(item);

  return (
    <Drawer
      open
      size="large"
      destroyOnHidden
      mask={{ closable: !submitMutation.isPending }}
      closable={!submitMutation.isPending}
      onClose={() => !submitMutation.isPending && onClose()}
      title={
        <div>
          <Space size={8} align="center">
            <span className="text-base font-semibold text-ink-primary">
              {mode === "issue"
                ? "上传电子发票并完成开具"
                : mode === "reject"
                  ? "驳回买家开票申请"
                  : mode === "redFlush"
                    ? "登记退款红冲发票"
                    : "开票抬头与税务资质详情"}
            </span>
            <ConsoleStatusTag
              domain="invoice"
              code={
                amountCheckRequired
                  ? "RED_FLUSH_PENDING_VERIFICATION"
                  : item.state
              }
            />
          </Space>
          <div className="mt-0.5 text-dense font-normal text-ink-muted">
            {isSpecial ? "增值税专用发票" : "增值税普通发票"} · 开票金额{" "}
            {formatMoneyFromCents(item.amountCents)}
          </div>
        </div>
      }
      footer={
        <div className="flex justify-end gap-2">
          <Button disabled={submitMutation.isPending} onClick={onClose}>
            {mode === "detail" ? "关闭" : "取消"}
          </Button>
          {mode !== "detail" && (
            <Button
              type="primary"
              danger={mode === "reject"}
              htmlType="submit"
              form="invoice-action-form"
              loading={submitMutation.isPending}
            >
              {submitMutation.isPending
                ? "提交中…"
                : mode === "issue"
                  ? "确认开票"
                  : mode === "reject"
                    ? "确认驳回"
                    : "确认登记红冲"}
            </Button>
          )}
        </div>
      }
    >
      <form
        id="invoice-action-form"
        onSubmit={submitInvoiceAction}
        className="space-y-4"
      >
        <InvoiceSummaryCards
          item={item}
          isSpecial={isSpecial}
          showHistory={mode === "detail"}
          onOpenEvidencePdf={onOpenEvidencePdf}
        />

        {(mode === "issue" || mode === "redFlush") && (
          <div className="space-y-3 border-t border-line pt-3">
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                {mode === "issue" ? "蓝字电子发票号码" : "红字电子发票号码"}{" "}
                <em className="not-italic text-status-danger">*</em>
              </span>
              <Input
                value={invoiceNoInput}
                readOnly={amountCheckRequired}
                onChange={(e) => setInvoiceNoInput(e.target.value)}
                placeholder="请输入税局开具的 20 位电子发票号码"
                aria-label="电子发票号码"
              />
            </label>

            {mode === "redFlush" && (
              <label className="block space-y-1">
                <span className="text-dense font-medium text-ink-secondary">
                  实际红冲金额（分，填正数）{" "}
                  <em className="not-italic text-status-danger">*</em>
                </span>
                <Input
                  inputMode="numeric"
                  value={redAmountInput}
                  onChange={(e) => setRedAmountInput(e.target.value)}
                  aria-label="实际红冲金额（分）"
                />
              </label>
            )}

            {!amountCheckRequired && (
              <div className="space-y-1">
                <span className="text-dense font-medium text-ink-secondary">
                  {mode === "issue" ? (
                    <>
                      电子发票 PDF 原件{" "}
                      <em className="not-italic text-status-danger">*</em>
                    </>
                  ) : (
                    "红字发票 PDF 原件（选填）"
                  )}
                </span>
                <ConsoleEvidenceUpload
                  value={invoicePdfFile}
                  onChange={(file) => {
                    setModalError("");
                    setInvoicePdfFile(file);
                  }}
                  acceptMode="pdf"
                  disabled={submitMutation.isPending}
                  onValidationError={setModalError}
                />
              </div>
            )}
          </div>
        )}

        {mode === "reject" && (
          <div className="space-y-2.5 border-t border-line pt-3">
            <div className="space-y-1">
              <span className="text-dense text-ink-muted">常见驳回原因：</span>
              <div className="flex flex-wrap gap-1.5">
                {INVOICE_REJECT_PRESETS.map((preset) => (
                  <Button
                    key={preset}
                    size="small"
                    type={invoiceReasonInput === preset ? "primary" : "default"}
                    onClick={() => setInvoiceReasonInput(preset)}
                  >
                    {preset}
                  </Button>
                ))}
              </div>
            </div>
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                驳回原因说明{" "}
                <em className="not-italic text-status-danger">*</em>
              </span>
              <Input.TextArea
                rows={3}
                value={invoiceReasonInput}
                onChange={(e) => setInvoiceReasonInput(e.target.value)}
                placeholder="请说明抬头、税号、专票四要素或订单退款变动原因"
                aria-label="驳回原因说明"
              />
            </label>
          </div>
        )}

        {modalError && <Alert type="error" showIcon title={modalError} />}
      </form>
    </Drawer>
  );
}
