import { useMemo, useState } from "react";
import { CopyId, EmptyState, StatusBadge } from "../../components/ui";
import {
  INVOICE_STATE_LABEL,
  isInvoiceRedFlushRequired,
} from "../../constants/domainLabels";
import { formatShanghaiDate } from "../../domain/dateTime";
import { describeInvoiceSummary } from "../../domain/invoicePresentation";
import { formatMoneyFromCents } from "../../domain/money";
import { api } from "../../services/api";
import type { PlatformInvoiceItem, ToastMessage } from "../../types";
import { useFinanceWriteGuard } from "../../utils/useFinanceWriteGuard";
import {
  InvoiceActionDrawer,
  requiresAmountCheck,
  type InvoiceActionMode,
  type InvoiceModalState,
} from "./invoices/InvoiceActionDrawer";

const isSpecialInvoice = (invoiceType?: string | null): boolean =>
  invoiceType === "SPECIAL" || invoiceType === "VAT_SPECIAL";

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
  const [invoiceModal, setInvoiceModal] = useState<InvoiceModalState | null>(
    null,
  );
  const { isMounted } = useFinanceWriteGuard();

  const openInvoiceAction = (
    mode: InvoiceActionMode,
    item: PlatformInvoiceItem,
  ) => {
    const defaultNo =
      mode === "issue"
        ? `INV-${formatShanghaiDate().replace(/-/g, "")}-${item.orderId.slice(-6)}`
        : mode === "redFlush"
          ? requiresAmountCheck(item)
            ? (item.redFlushInvoiceNo ?? "")
            : `RED-${formatShanghaiDate().replace(/-/g, "")}-${item.orderId.slice(-6)}`
          : "";
    setInvoiceModal({ mode, item, defaultNo });
  };

  const filteredInvoices = useMemo(() => {
    if (stateFilter === "ALL") return visibleInvoices;
    if (stateFilter === "RED_FLUSH_REQUIRED") {
      return visibleInvoices.filter(
        (inv) => isInvoiceRedFlushRequired(inv.state) || requiresAmountCheck(inv),
      );
    }
    return visibleInvoices.filter(
      (inv) =>
        inv.state === stateFilter &&
        (stateFilter !== "RED_FLUSHED" || !requiresAmountCheck(inv)),
    );
  }, [visibleInvoices, stateFilter]);

  const countByState = useMemo(
    () => ({
      requested: visibleInvoices.filter((inv) => inv.state === "REQUESTED")
        .length,
      redFlushRequired: visibleInvoices.filter(
        (inv) => isInvoiceRedFlushRequired(inv.state) || requiresAmountCheck(inv),
      ).length,
      issued: visibleInvoices.filter((inv) => inv.state === "ISSUED").length,
      redFlushed: visibleInvoices.filter(
        (inv) => inv.state === "RED_FLUSHED" && !requiresAmountCheck(inv),
      ).length,
      rejected: visibleInvoices.filter((inv) => inv.state === "REJECTED").length,
    }),
    [visibleInvoices],
  );

  const openEvidencePdf = async (evidenceId: string, label: string) => {
    try {
      const url = await api.fetchEvidenceObjectUrl(evidenceId);
      if (!isMounted()) {
        URL.revokeObjectURL(url);
        return;
      }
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
      if (isMounted()) {
        onNotify(
          cause instanceof Error ? cause.message : "发票 PDF 加载失败",
          "warning",
        );
      }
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
          const needsRedFlush =
            isInvoiceRedFlushRequired(inv.state) || requiresAmountCheck(inv);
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
                    className={needsRedFlush ? "warning-text" : "muted-text"}
                  >
                    {`${docSummary.financeRedFlushReasonLabel}：${inv.redFlushReason}`}
                  </small>
                )}
              </span>
              <span>
                <StatusBadge
                  status={
                    requiresAmountCheck(inv)
                      ? "红冲金额待核"
                      : (INVOICE_STATE_LABEL[inv.state] ?? inv.state)
                  }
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

      {invoiceModal && (
        <InvoiceActionDrawer
          key={`${invoiceModal.mode}:${invoiceModal.item.id}`}
          modal={invoiceModal}
          isSpecial={isSpecialInvoice(invoiceModal.item.invoiceType)}
          onClose={() => setInvoiceModal(null)}
          onMutated={onMutated}
          onNotify={onNotify}
          onOpenEvidencePdf={openEvidencePdf}
        />
      )}
    </>
  );
}
