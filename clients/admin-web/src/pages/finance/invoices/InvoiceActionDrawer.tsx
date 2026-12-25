import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Input, Space } from "antd";
import { ConsoleDrawer } from "../../../components/console/ConsoleDrawer";
import { ConsoleEvidenceUpload } from "../../../components/console/ConsoleEvidenceUpload";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import {
  centsToYuanInput,
  formatMoneyFromCents,
  parseYuanToCents,
} from "../../../domain/money";
import {
  fetchFinanceResource,
  useSubmitInvoiceActionMutation,
} from "../../../queries/financeQueries";
import type { ApiClientError } from "../../../services/apiBoundary";
import { formatClientError } from "../../../services/httpClient";
import type { PlatformInvoiceItem, ToastMessage } from "../../../types";
import { isSelfOperatedPlatformInvoice } from "../financePageModel";
import { InvoiceSummaryCards } from "./InvoiceSummaryCards";

export const INVOICE_NO_MAX_LENGTH = 80;
export const INVOICE_REJECT_REASON_MAX_LENGTH = 500;

const POSITIVE_YUAN_PATTERN = /^\d+(?:\.\d{1,2})?$/;

interface OrderRefundBudgetLike {
  held?: number;
  freightHeld?: number;
  heldCents?: Record<string, number>;
  refunded?: number;
  freightPaid?: number;
  paidCents?: Record<string, number>;
}

function sumPositiveRecord(map?: Record<string, number>): number {
  if (!map || typeof map !== "object") return 0;
  return Object.values(map).reduce(
    (sum, val) =>
      sum + (typeof val === "number" && Number.isFinite(val) && val > 0 ? val : 0),
    0,
  );
}

export function extractOrderRefundHeldCents(
  refundBudget?: OrderRefundBudgetLike | null,
): number {
  if (!refundBudget) return 0;
  if (
    typeof refundBudget.held === "number" &&
    Number.isFinite(refundBudget.held)
  ) {
    return Math.max(0, refundBudget.held);
  }
  const freightHeld =
    typeof refundBudget.freightHeld === "number" &&
    Number.isFinite(refundBudget.freightHeld)
      ? Math.max(0, refundBudget.freightHeld)
      : 0;
  return sumPositiveRecord(refundBudget.heldCents) + freightHeld;
}

function extractOrderRefundPaidCents(
  refundBudget?: OrderRefundBudgetLike | null,
): number | null {
  if (!refundBudget) return null;
  if (
    typeof refundBudget.refunded === "number" &&
    Number.isFinite(refundBudget.refunded)
  ) {
    return Math.max(0, refundBudget.refunded);
  }
  const hasPaidFields =
    typeof refundBudget.freightPaid === "number" ||
    Boolean(refundBudget.paidCents && typeof refundBudget.paidCents === "object");
  if (!hasPaidFields) return null;
  const freightPaid =
    typeof refundBudget.freightPaid === "number" &&
    Number.isFinite(refundBudget.freightPaid)
      ? Math.max(0, refundBudget.freightPaid)
      : 0;
  return sumPositiveRecord(refundBudget.paidCents) + freightPaid;
}

export function parseRedFlushAmountCents(input: string): number | null {
  const trimmed = input.trim();
  if (!POSITIVE_YUAN_PATTERN.test(trimmed)) return null;
  const cents = parseYuanToCents(trimmed);
  if (cents === null || !Number.isSafeInteger(cents) || cents <= 0) {
    return null;
  }
  return cents;
}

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
  hasActiveRefundHold = false,
  onClose,
  onFinanceMutated,
  onNotify,
  onOpenEvidencePdf,
}: {
  userId?: string;
  modal: InvoiceModalState;
  isSpecial: boolean;
  hasActiveRefundHold?: boolean;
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
  const [orderNetCents, setOrderNetCents] = useState<number | null>(null);
  const [refundHeldCents, setRefundHeldCents] = useState(0);
  const [refundBlockedByServer, setRefundBlockedByServer] = useState(false);

  useEffect(() => {
    if (
      (modal.mode !== "issue" && modal.mode !== "redFlush") ||
      !modal.item.orderId
    ) {
      return;
    }
    let cancelled = false;
    fetchFinanceResource<{
      totalCents?: number;
      refundedCents?: number;
      netPaidCents?: number;
      refundBudget?: OrderRefundBudgetLike;
    }>("orders", modal.item.orderId)
      .then((ord) => {
        if (cancelled || !ord) return;
        const held = extractOrderRefundHeldCents(ord.refundBudget);
        setRefundHeldCents(held);
        if (modal.mode === "redFlush") {
          const paidFromBudget = extractOrderRefundPaidCents(ord.refundBudget);
          const refunded =
            typeof ord.refundedCents === "number"
              ? ord.refundedCents
              : paidFromBudget;
          const net =
            typeof ord.netPaidCents === "number"
              ? ord.netPaidCents
              : typeof ord.totalCents === "number"
                ? Math.max(0, ord.totalCents - Number(refunded ?? 0))
                : null;
          setOrderNetCents(net);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setRefundHeldCents(0);
        if (modal.mode === "redFlush") setOrderNetCents(null);
      });
    return () => {
      cancelled = true;
    };
  }, [modal.item.orderId, modal.mode]);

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
      if (err?.code === "REFUND_IN_PROGRESS_BLOCKS_INVOICE") {
        setRefundBlockedByServer(true);
      }
      setModalError(
        formatClientError(cause, "platform", "开票处理失败，请重试"),
      );
    },
  });

  const submitInvoiceAction = (event: FormEvent) => {
    event.preventDefault();
    if (modal.mode === "detail" || !isSelfOperatedPlatformInvoice(modal.item)) {
      return;
    }
    const { mode, item } = modal;
    const trimmedNo = invoiceNoInput.trim();
    const trimmedReason = invoiceReasonInput.trim();
    if (mode === "issue") {
      if (hasActiveRefundHold || refundHeldCents > 0 || refundBlockedByServer) {
        setModalError("订单存在处理中的退款，完成后方可上传并开具发票");
        return;
      }
      if (!trimmedNo) {
        setModalError("请填写税局开具的电子发票号码");
        return;
      }
      if (trimmedNo.length > INVOICE_NO_MAX_LENGTH) {
        setModalError("请填写有效的发票号码（1-80 位字符）");
        return;
      }
      if (item.redFlushInvoiceNo && trimmedNo === item.redFlushInvoiceNo) {
        setModalError("红字发票号码不能与原蓝字发票号码相同，请核对后重新填写");
        return;
      }
      if (!invoicePdfFile) {
        setModalError("请先上传电子发票 PDF 文件（不超过 5MB）");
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
      if (trimmedReason.length > INVOICE_REJECT_REASON_MAX_LENGTH) {
        setModalError("请填写有效的驳回原因（1-500 字）");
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
    if (trimmedNo.length > INVOICE_NO_MAX_LENGTH) {
      setModalError("请填写有效的红字发票号码（1-80 位字符）");
      return;
    }
    if (item.invoiceNo && trimmedNo === item.invoiceNo) {
      setModalError("红字发票号码不能与原蓝字发票号码相同，请核对后重新填写");
      return;
    }
    const actualCents = parseRedFlushAmountCents(redAmountInput);
    if (actualCents === null || actualCents !== item.amountCents) {
      setModalError("请核对红字票面金额，整张原蓝票须已全额红冲");
      return;
    }
    setModalError("");
    submitMutation.submit({
      mode: "redFlush",
      invoiceId: item.id,
      redFlushInvoiceNo: trimmedNo,
      actualRedAmountCents: actualCents,
      pdfFile: invoicePdfFile,
    });
  };

  const { item } = modal;
  const mode: InvoiceActionMode = isSelfOperatedPlatformInvoice(item)
    ? modal.mode
    : "detail";
  const amountCheckRequired = requiresAmountCheck(item);
  const refundBlocksIssue =
    mode === "issue" &&
    (Boolean(hasActiveRefundHold) ||
      refundHeldCents > 0 ||
      refundBlockedByServer);
  const dirty =
    mode !== "detail" &&
    (invoiceNoInput.trim() !== modal.defaultNo.trim() ||
      redAmountInput.trim().length > 0 ||
      invoiceReasonInput.trim().length > 0 ||
      invoicePdfFile !== null);

  return (
    <ConsoleDrawer
      open
      size="large"
      destroyOnHidden
      busy={submitMutation.isPending}
      dirty={dirty}
      onClose={onClose}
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
      footer={(controls) => (
        <div className="flex justify-end gap-2">
          <Button
            disabled={submitMutation.isPending}
            onClick={controls.requestClose}
          >
            {mode === "detail" ? "关闭" : "取消"}
          </Button>
          {mode !== "detail" && (
            <Button
              type="primary"
              danger={mode === "reject"}
              htmlType="submit"
              form="invoice-action-form"
              loading={submitMutation.isPending}
              disabled={submitMutation.isPending || refundBlocksIssue}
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
      )}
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

        {refundBlocksIssue && (
          <Alert
            type="warning"
            showIcon
            title="订单存在处理中的退款，暂不可开具发票"
            description={
              refundHeldCents > 0
                ? `当前关联订单存在冻结中的退款金额 ${formatMoneyFromCents(refundHeldCents)}。为避免产生无效 PDF 文件，已暂停上传与确认开票，请待退款完结后再行处理（或先驳回当前开票申请）。`
                : "当前关联订单存在处理中的退款单。为避免产生无效 PDF 文件，已暂停上传与确认开票，请待退款完结后再行处理（或先驳回当前开票申请）。"
            }
          />
        )}

        {mode === "redFlush" && (
          <Alert
            type="warning"
            showIcon
            title={`本单原蓝票金额 ${formatMoneyFromCents(item.amountCents)}；若订单已发生部分退款，须先对原蓝票全额红冲归档，随后再按订单最新实付净额重新开票。`}
            description={
              orderNetCents != null
                ? `关联订单当前实付净额参考：${formatMoneyFromCents(orderNetCents)}（全额红冲金额仍须填写原蓝票金额 ${formatMoneyFromCents(item.amountCents)}）。`
                : undefined
            }
          />
        )}

        {(mode === "issue" || mode === "redFlush") && (
          <div className="space-y-3 border-t border-line pt-3">
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                {mode === "issue" ? "蓝字电子发票号码" : "红字电子发票号码"}{" "}
                <em className="not-italic text-status-danger">*</em>
              </span>
              <Input
                value={invoiceNoInput}
                maxLength={INVOICE_NO_MAX_LENGTH}
                readOnly={amountCheckRequired}
                onChange={(e) => {
                  setModalError("");
                  setInvoiceNoInput(e.target.value);
                }}
                placeholder="请输入税局开具的 20 位电子发票号码"
                aria-label="电子发票号码"
              />
            </label>

            {mode === "redFlush" && (
              <label className="block space-y-1">
                <span className="text-dense font-medium text-ink-secondary">
                  实际红冲金额（元，填正数）{" "}
                  <em className="not-italic text-status-danger">*</em>
                </span>
                <Input
                  inputMode="decimal"
                  value={redAmountInput}
                  placeholder={centsToYuanInput(item.amountCents)}
                  onChange={(e) => {
                    setModalError("");
                    setRedAmountInput(e.target.value);
                  }}
                  aria-label="实际红冲金额（元）"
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
                  disabled={submitMutation.isPending || refundBlocksIssue}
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
                    onClick={() => {
                      setModalError("");
                      setInvoiceReasonInput(preset);
                    }}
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
                maxLength={INVOICE_REJECT_REASON_MAX_LENGTH}
                value={invoiceReasonInput}
                onChange={(e) => {
                  setModalError("");
                  setInvoiceReasonInput(e.target.value);
                }}
                placeholder="请说明抬头、税号、专票四要素或订单退款变动原因"
                aria-label="驳回原因说明"
              />
            </label>
          </div>
        )}

        {modalError && <Alert type="error" showIcon title={modalError} />}
      </form>
    </ConsoleDrawer>
  );
}
