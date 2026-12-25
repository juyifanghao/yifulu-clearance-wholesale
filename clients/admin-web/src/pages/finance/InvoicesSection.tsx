import { useMemo, useRef, useState } from "react";
import { Alert, Button, Empty, Space, Tag, type TableColumnsType } from "antd";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { CopyId } from "../../components/ui";
import { isInvoiceRedFlushRequired } from "../../constants/domainLabels";
import { formatShanghaiDate } from "../../domain/dateTime";
import { describeInvoiceSummary } from "../../domain/invoicePresentation";
import { formatMoneyFromCents } from "../../domain/money";
import { api } from "../../services/api";
import { formatClientError } from "../../services/httpClient";
import type { PlatformInvoiceItem, ToastMessage } from "../../types";
import type { QueryErrorInfo } from "../../utils/queryError";
import {
  formatFinanceRedFlushReason,
  isSelfOperatedPlatformInvoice,
} from "./financePageModel";
import {
  InvoiceActionDrawer,
  requiresAmountCheck,
  type InvoiceActionMode,
  type InvoiceModalState,
} from "./invoices/InvoiceActionDrawer";

const isSpecialInvoice = (invoiceType?: string | null): boolean =>
  invoiceType === "SPECIAL" || invoiceType === "VAT_SPECIAL";

export function InvoicesSection({
  userId,
  visibleInvoices,
  merchantDirectInvoices = [],
  activeRefundOrderIds,
  canReadPayments,
  canVerify,
  loading = false,
  error = null,
  onRetry,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  isMakerCheckerBlocked,
  onFinanceMutated,
  onNotify,
}: {
  userId?: string;
  visibleInvoices: PlatformInvoiceItem[];
  merchantDirectInvoices?: PlatformInvoiceItem[];
  activeRefundOrderIds?: ReadonlySet<string>;
  canReadPayments: boolean;
  canVerify: boolean;
  loading?: boolean;
  error?: QueryErrorInfo | null;
  onRetry?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  isMakerCheckerBlocked: (ownerId: string, merchantId: string) => boolean;
  onFinanceMutated?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [stateFilter, setStateFilter] = useState<
    | "ALL"
    | "REQUESTED"
    | "RED_FLUSH_REQUIRED"
    | "ISSUED"
    | "RED_FLUSHED"
    | "REJECTED"
    | "MERCHANT_DIRECT_AUDIT"
  >("ALL");
  const [invoiceModal, setInvoiceModal] = useState<InvoiceModalState | null>(
    null,
  );
  const [openingEvidenceIds, setOpeningEvidenceIds] = useState<
    Record<string, boolean>
  >({});
  const openingEvidenceRef = useRef<Set<string>>(new Set());

  const selfOperatedList = useMemo(
    () => visibleInvoices.filter(isSelfOperatedPlatformInvoice),
    [visibleInvoices],
  );

  const merchantDirectAuditList = useMemo(() => {
    const merged = new Map<string, PlatformInvoiceItem>();
    for (const inv of merchantDirectInvoices) {
      if (!isSelfOperatedPlatformInvoice(inv)) {
        merged.set(inv.id, inv);
      }
    }
    for (const inv of visibleInvoices) {
      if (!isSelfOperatedPlatformInvoice(inv)) {
        merged.set(inv.id, inv);
      }
    }
    return Array.from(merged.values());
  }, [merchantDirectInvoices, visibleInvoices]);

  const openInvoiceAction = (
    mode: InvoiceActionMode,
    item: PlatformInvoiceItem,
  ) => {
    if (mode !== "detail" && !isSelfOperatedPlatformInvoice(item)) {
      return;
    }
    const shanghaiDay = formatShanghaiDate().replace(/-/g, "");
    const defaultNo =
      mode === "issue"
        ? `INV-${shanghaiDay}-${item.orderId.slice(-6)}`
        : mode === "redFlush"
          ? requiresAmountCheck(item)
            ? (item.redFlushInvoiceNo ?? "")
            : `RED-${shanghaiDay}-${item.orderId.slice(-6)}`
          : "";
    setInvoiceModal({ mode, item, defaultNo });
  };

  const filteredInvoices = useMemo(() => {
    if (stateFilter === "MERCHANT_DIRECT_AUDIT") {
      return merchantDirectAuditList;
    }
    if (stateFilter === "ALL") return selfOperatedList;
    if (stateFilter === "RED_FLUSH_REQUIRED") {
      return selfOperatedList.filter(
        (inv) =>
          isInvoiceRedFlushRequired(inv.state) || requiresAmountCheck(inv),
      );
    }
    return selfOperatedList.filter(
      (inv) =>
        inv.state === stateFilter &&
        (stateFilter !== "RED_FLUSHED" || !requiresAmountCheck(inv)),
    );
  }, [selfOperatedList, merchantDirectAuditList, stateFilter]);

  const countByState = useMemo(
    () => ({
      requested: selfOperatedList.filter((inv) => inv.state === "REQUESTED")
        .length,
      redFlushRequired: selfOperatedList.filter(
        (inv) =>
          isInvoiceRedFlushRequired(inv.state) || requiresAmountCheck(inv),
      ).length,
      issued: selfOperatedList.filter((inv) => inv.state === "ISSUED").length,
      redFlushed: selfOperatedList.filter(
        (inv) => inv.state === "RED_FLUSHED" && !requiresAmountCheck(inv),
      ).length,
      rejected: selfOperatedList.filter((inv) => inv.state === "REJECTED")
        .length,
    }),
    [selfOperatedList],
  );

  const openEvidencePdf = async (evidenceId: string, label: string) => {
    if (!evidenceId || openingEvidenceRef.current.has(evidenceId)) return;
    openingEvidenceRef.current.add(evidenceId);
    setOpeningEvidenceIds((prev) => ({ ...prev, [evidenceId]: true }));
    try {
      const url = await api.fetchEvidenceObjectUrl(evidenceId);
      // Do NOT pass "noopener" in features here: per WHATWG HTML spec,
      // window.open(..., "noopener") always returns null even when the tab opens,
      // which would falsely trigger the popup-blocked download fallback every time.
      const win = window.open(url, "_blank");
      if (win) {
        try {
          win.opener = null;
        } catch {
          // Ignore cross-context opener assignment errors on restricted browsers.
        }
      } else {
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
        formatClientError(cause, "platform", "发票 PDF 加载失败"),
        "warning",
      );
    } finally {
      openingEvidenceRef.current.delete(evidenceId);
      setOpeningEvidenceIds((prev) => {
        if (!prev[evidenceId]) return prev;
        const next = { ...prev };
        delete next[evidenceId];
        return next;
      });
    }
  };

  if (!canReadPayments) {
    return (
      <div className="rounded-xl border border-line bg-surface py-10">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="暂无开票记录访问权限，需财务权限方可查看自营开票申请"
        />
      </div>
    );
  }

  const columns: TableColumnsType<PlatformInvoiceItem> = [
    {
      title: "开票申请 / 订单",
      key: "ids",
      width: 155,
      fixed: "left",
      render: (_, inv) => (
        <div className="space-y-1">
          <div className="flex items-center gap-1 whitespace-nowrap text-dense text-ink-muted">
            <span>开票</span>
            <CopyId id={inv.id} />
          </div>
          <div className="flex items-center gap-1 whitespace-nowrap text-dense text-ink-muted">
            <span>订单</span>
            <CopyId id={inv.orderId} />
          </div>
        </div>
      ),
    },
    {
      title: "发票抬头 / 税号",
      key: "title",
      width: 185,
      render: (_, inv) => (
        <div className="min-w-0 space-y-0.5">
          <div className="font-semibold break-words text-ink-primary">
            {inv.title}
          </div>
          <div className="break-all text-dense text-ink-muted">
            {inv.buyerKind === "ENTERPRISE" ? "企业抬头" : "个人抬头"}
            {inv.taxId ? ` · ${inv.taxId}` : ""}
          </div>
        </div>
      ),
    },
    {
      title: "发票票种 / 邮箱",
      key: "type",
      width: 160,
      render: (_, inv) => {
        const special = isSpecialInvoice(inv.invoiceType);
        const selfOperated = isSelfOperatedPlatformInvoice(inv);
        return (
          <div className="min-w-0 space-y-0.5">
            <Space size={4} wrap>
              <Tag
                color={special ? "purple" : "blue"}
                variant="filled"
                className="m-0"
              >
                {special ? "增值税专票" : "增值税普票"}
              </Tag>
              {!selfOperated && (
                <Tag color="default" variant="filled" className="m-0">
                  商家直开（仅审计查看）
                </Tag>
              )}
            </Space>
            <div className="break-all text-dense text-ink-muted">
              {inv.email || "未留接收邮箱"}
            </div>
          </div>
        );
      },
    },
    {
      title: "开票金额",
      key: "amount",
      width: 95,
      render: (_, inv) => (
        <strong className="whitespace-nowrap font-semibold tabular-nums text-ink-primary">
          {formatMoneyFromCents(inv.amountCents)}
        </strong>
      ),
    },
    {
      title: "发票号码与备注",
      key: "invoiceNo",
      width: 205,
      render: (_, inv) => {
        const needsRedFlush =
          isInvoiceRedFlushRequired(inv.state) || requiresAmountCheck(inv);
        const hasRefundHold =
          inv.state === "REQUESTED" &&
          Boolean(activeRefundOrderIds?.has(inv.orderId));
        const docSummary = describeInvoiceSummary(inv);
        const formattedRedFlushReason = formatFinanceRedFlushReason(
          inv.redFlushReason,
        );
        return (
          <div className="min-w-0 space-y-0.5 break-words">
            <div className="font-medium break-all text-ink-primary">
              {inv.invoiceNo || (inv.state === "REJECTED" ? "未开票" : "待开票")}
            </div>
            {hasRefundHold && (
              <div>
                <Tag color="warning" variant="filled" className="m-0">
                  退款处理中，暂不可开票
                </Tag>
              </div>
            )}
            {docSummary.financeRedFlushSummary && (
              <div className="break-words text-dense text-ink-muted">
                {docSummary.financeRedFlushSummary}
              </div>
            )}
            {inv.rejectReason && (
              <div className="break-words text-dense text-status-warning-orange">
                驳回：{inv.rejectReason}
              </div>
            )}
            {formattedRedFlushReason && (
              <div
                className={
                  needsRedFlush
                    ? "break-words text-dense text-status-warning-orange"
                    : "break-words text-dense text-ink-muted"
                }
                title={inv.redFlushReason ?? undefined}
              >
                {`${docSummary.financeRedFlushReasonLabel}：${formattedRedFlushReason}`}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "状态",
      key: "state",
      width: 100,
      render: (_, inv) => (
        <ConsoleStatusTag
          domain="invoice"
          code={
            requiresAmountCheck(inv)
              ? "RED_FLUSH_PENDING_VERIFICATION"
              : inv.state
          }
        />
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 180,
      fixed: "right",
      render: (_, inv) => {
        const selfOperated = isSelfOperatedPlatformInvoice(inv);
        const needsRedFlush =
          isInvoiceRedFlushRequired(inv.state) || requiresAmountCheck(inv);
        const blocked = isMakerCheckerBlocked(inv.ownerId, inv.merchantId);
        const refundHoldBlocked =
          inv.state === "REQUESTED" &&
          Boolean(activeRefundOrderIds?.has(inv.orderId));
        const disabledReason = !canVerify
          ? "需财务核验权限"
          : blocked
            ? "不能处理本人或所属商家的开票申请"
            : undefined;
        const issueDisabledReason =
          disabledReason ??
          (refundHoldBlocked
            ? "订单存在处理中的退款，完成后方可开具发票"
            : undefined);
        return (
          <Space wrap size={[4, 4]}>
            <Button
              size="small"
              onClick={() => openInvoiceAction("detail", inv)}
            >
              抬头详情
            </Button>
            {selfOperated && inv.state === "REQUESTED" && (
              <>
                <Button
                  size="small"
                  type="primary"
                  disabled={Boolean(issueDisabledReason)}
                  title={issueDisabledReason}
                  onClick={() => openInvoiceAction("issue", inv)}
                >
                  上传开票
                </Button>
                <Button
                  size="small"
                  danger
                  disabled={Boolean(disabledReason)}
                  title={disabledReason}
                  onClick={() => openInvoiceAction("reject", inv)}
                >
                  驳回
                </Button>
              </>
            )}
            {selfOperated && needsRedFlush && (
              <Button
                size="small"
                disabled={Boolean(disabledReason)}
                title={disabledReason}
                onClick={() => openInvoiceAction("redFlush", inv)}
              >
                {requiresAmountCheck(inv) ? "核对红冲金额" : "登记红冲"}
              </Button>
            )}
            {inv.evidenceId && (
              <Button
                size="small"
                loading={Boolean(openingEvidenceIds[inv.evidenceId])}
                disabled={Boolean(openingEvidenceIds[inv.evidenceId])}
                onClick={() =>
                  void openEvidencePdf(
                    inv.evidenceId ?? "",
                    `invoice-${inv.invoiceNo || inv.id}`,
                  )
                }
              >
                查看蓝票
              </Button>
            )}
            {inv.redFlushEvidenceId && (
              <Button
                size="small"
                loading={Boolean(openingEvidenceIds[inv.redFlushEvidenceId])}
                disabled={Boolean(openingEvidenceIds[inv.redFlushEvidenceId])}
                onClick={() =>
                  void openEvidencePdf(
                    inv.redFlushEvidenceId ?? "",
                    `red-invoice-${inv.redFlushInvoiceNo || inv.id}`,
                  )
                }
              >
                查看红票
              </Button>
            )}
          </Space>
        );
      },
    },
  ];

  const isMerchantAuditView = stateFilter === "MERCHANT_DIRECT_AUDIT";

  const subFilterPills = (
    <>
      {(
        [
          { key: "ALL", label: "全部自营", count: selfOperatedList.length },
          { key: "REQUESTED", label: "待开票", count: countByState.requested },
          {
            key: "RED_FLUSH_REQUIRED",
            label: "待红冲",
            count: countByState.redFlushRequired,
          },
          { key: "ISSUED", label: "已开票", count: countByState.issued },
          { key: "RED_FLUSHED", label: "已红冲", count: countByState.redFlushed },
          { key: "REJECTED", label: "已驳回", count: countByState.rejected },
        ] as const
      ).map((pill) => (
        <Button
          key={pill.key}
          size="small"
          type={stateFilter === pill.key ? "primary" : "default"}
          onClick={() => setStateFilter(pill.key)}
        >
          {pill.label}（{pill.count}）
        </Button>
      ))}
      {merchantDirectAuditList.length > 0 && (
        <Button
          key="MERCHANT_DIRECT_AUDIT"
          size="small"
          type={isMerchantAuditView ? "primary" : "default"}
          onClick={() => setStateFilter("MERCHANT_DIRECT_AUDIT")}
        >
          商家直开（仅审计查看）（{merchantDirectAuditList.length}）
        </Button>
      )}
    </>
  );

  return (
    <>
      {isMerchantAuditView && (
        <Alert
          type="info"
          showIcon
          className="mb-3"
          title="商家直开发票（仅审计查看）"
          description="以下发票的开票义务主体为第三方入驻商家，平台财务仅可查阅抬头与电子票据归档，不可代为开具、驳回或登记红冲。"
        />
      )}
      <ConsoleTableCard<PlatformInvoiceItem>
        toolbar={subFilterPills}
        error={
          error
            ? {
                title: "读取自营开票记录失败",
                message: error.message,
                onRetry,
              }
            : null
        }
        columns={columns}
        dataSource={filteredInvoices}
        rowKey="id"
        loading={loading}
        scroll={{ x: 1080 }}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={onLoadMore}
        emptyTitle={
          isMerchantAuditView
            ? "暂无商家直开发票审计记录"
            : "暂无匹配的自营开票申请"
        }
        emptyDescription={
          isMerchantAuditView
            ? "第三方入驻商家开通线上开票后，其买家申请与开具记录将在此供只读审计"
            : "买家对已付自营订单发起开票申请或退款触发红冲后将在此处展示"
        }
      />

      {invoiceModal && (
        <InvoiceActionDrawer
          key={`${invoiceModal.mode}:${invoiceModal.item.id}`}
          userId={userId}
          modal={invoiceModal}
          isSpecial={isSpecialInvoice(invoiceModal.item.invoiceType)}
          hasActiveRefundHold={Boolean(
            activeRefundOrderIds?.has(invoiceModal.item.orderId),
          )}
          onClose={() => setInvoiceModal(null)}
          onFinanceMutated={onFinanceMutated}
          onNotify={onNotify}
          onOpenEvidencePdf={openEvidencePdf}
        />
      )}
    </>
  );
}
