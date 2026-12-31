import { useCallback, useMemo, useState } from "react";
import { Tabs, Tag } from "antd";
import { isWechatShippingAbnormal } from "../constants/domainLabels";
import {
  ANONYMOUS_ACCESS,
  hasAnyPermission,
  hasPermission,
  type AccessContext,
} from "../domain/accessControl";
import {
  buildFinanceMerchantNameMap,
  collectKnownFinanceMerchantIds,
} from "../domain/financeMerchant";
import { useAppQueryClient } from "../hooks/useAppQueryClient";
import {
  financeQueryKeys,
  isForbiddenQueryError,
  useFinanceHealthQuery,
  useFinanceInvoicesQuery,
  useFinanceOverviewQuery,
  useFinancePaymentsQuery,
  useFinanceReconciliationsQuery,
  useFinanceRefundsQuery,
  useFinanceRemoteOrderStatesQuery,
  useFinanceVouchersQuery,
  useFinanceWechatShippingQuery,
  useMissingRefundPaymentsQuery,
} from "../queries/financeQueries";
import { flattenInfinitePages } from "../queries/supplierQueries";
import type { Merchant, Order, ToastMessage } from "../types";
import { mergeById } from "../utils/mergeById";
import { classifyQueryError } from "../utils/queryError";
import { FinanceOverviewHeader } from "./finance/FinanceOverviewHeader";
import {
  buildLateRefundByOrderId,
  buildLatestVoucherByPayment,
  buildOrderStateById,
  computeFinanceTotals,
  filterFinanceViews,
  isSelfOperatedPlatformInvoice,
  type FinanceTab,
} from "./finance/financePageModel";
import { InvoicesSection } from "./finance/InvoicesSection";
import { PaymentsSection } from "./finance/PaymentsSection";
import {
  ReconcileStatementModal,
  ReconciliationSection,
} from "./finance/ReconciliationSection";
import { RefundsSection } from "./finance/RefundsSection";
import { WechatShippingSection } from "./finance/WechatShippingSection";

export function PlatformFinancePage({
  merchants,
  orders = [],
  access = ANONYMOUS_ACCESS,
  liveUserId,
  memberMerchantIds = [],
  onNotify,
  onFinanceMutated,
}: {
  merchants: Merchant[];
  orders?: Order[];
  access?: AccessContext;
  liveUserId?: string;
  memberMerchantIds?: string[];
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onFinanceMutated?: () => void;
}) {
  const queryClient = useAppQueryClient();
  const [tab, setTab] = useState<FinanceTab>("payments");
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<FinanceTab>>(
    () => new Set<FinanceTab>(["payments"]),
  );
  const [filter, setFilter] = useState({ query: "", channel: "全部渠道" });
  const [reconcileOpen, setReconcileOpen] = useState(false);

  const handleTabChange = useCallback((next: FinanceTab) => {
    setTab(next);
    setVisitedTabs((prev) => {
      if (prev.has(next)) return prev;
      const copy = new Set(prev);
      copy.add(next);
      return copy;
    });
  }, []);

  const canVerify = hasPermission(access, "platform.payment.verify");
  const canReconcile = hasPermission(access, "platform.reconciliation.read");
  const canReadPayments = canVerify || canReconcile;
  const canReadPlatformOrders = hasAnyPermission(access, [
    "platform.order.read",
    "platform.aftersales.decide",
    "platform.payment.verify",
  ]);
  const canReadWechatShipping = hasAnyPermission(access, [
    "platform.payment.verify",
    "platform.order.read",
  ]);

  const reconciliationsEnabled =
    canReconcile &&
    (tab === "reconciliation" || visitedTabs.has("reconciliation"));
  const invoicesEnabled =
    canReadPayments && (tab === "invoices" || visitedTabs.has("invoices"));
  const wechatShippingEnabled =
    canReadWechatShipping &&
    (tab === "wechatShipping" || visitedTabs.has("wechatShipping"));

  const healthQuery = useFinanceHealthQuery();
  const overviewQuery = useFinanceOverviewQuery(liveUserId, canReadPayments);
  const paymentsQuery = useFinancePaymentsQuery(liveUserId, canReadPayments);
  const vouchersQuery = useFinanceVouchersQuery(liveUserId, canReadPayments);
  const reconciliationsQuery = useFinanceReconciliationsQuery(
    liveUserId,
    reconciliationsEnabled,
  );
  const invoicesQuery = useFinanceInvoicesQuery(liveUserId, invoicesEnabled);
  const wechatShippingQuery = useFinanceWechatShippingQuery(
    liveUserId,
    wechatShippingEnabled,
  );
  const remoteOrderStatesQuery = useFinanceRemoteOrderStatesQuery(
    liveUserId,
    canReadPlatformOrders,
  );

  const basePayments = useMemo(
    () => flattenInfinitePages(paymentsQuery.data?.pages),
    [paymentsQuery.data?.pages],
  );
  const orderStateById = useMemo(
    () => buildOrderStateById(orders, remoteOrderStatesQuery.data),
    [orders, remoteOrderStatesQuery.data],
  );
  const hasPaymentsRefundSignal =
    Boolean(overviewQuery.data?.pendingRefunds) ||
    (overviewQuery.data?.refundedCents ?? 0) > 0 ||
    basePayments.some(
      (p) =>
        p.refundedCents > 0 ||
        orderStateById.get(p.orderId) === "PAYMENT_EXCEPTION",
    );
  const refundsEnabled =
    canReadPayments &&
    (tab === "refunds" ||
      tab === "invoices" ||
      visitedTabs.has("refunds") ||
      visitedTabs.has("invoices") ||
      reconcileOpen ||
      (tab === "payments" && hasPaymentsRefundSignal));

  const refundsQuery = useFinanceRefundsQuery(liveUserId, refundsEnabled);
  const refunds = useMemo(
    () => flattenInfinitePages(refundsQuery.data?.pages),
    [refundsQuery.data?.pages],
  );
  const missingPaymentIds = useMemo(() => {
    const known = new Set(basePayments.map((p) => p.id));
    const missing = new Set<string>();
    for (const r of refunds) {
      if (r.paymentId && !known.has(r.paymentId)) {
        missing.add(r.paymentId);
      }
    }
    return Array.from(missing);
  }, [basePayments, refunds]);

  const missingRefundPaymentsQuery = useMissingRefundPaymentsQuery(
    liveUserId,
    missingPaymentIds,
    refundsEnabled,
  );

  const payments = useMemo(
    () =>
      missingRefundPaymentsQuery.data?.length
        ? mergeById(basePayments, missingRefundPaymentsQuery.data)
        : basePayments,
    [basePayments, missingRefundPaymentsQuery.data],
  );
  const vouchers = useMemo(
    () => vouchersQuery.data ?? [],
    [vouchersQuery.data],
  );
  const reconciliations = useMemo(
    () => flattenInfinitePages(reconciliationsQuery.data?.pages),
    [reconciliationsQuery.data?.pages],
  );
  const invoices = useMemo(
    () => flattenInfinitePages(invoicesQuery.data?.pages),
    [invoicesQuery.data?.pages],
  );
  const selfOperatedInvoices = useMemo(
    () => invoices.filter(isSelfOperatedPlatformInvoice),
    [invoices],
  );
  const activeRefundOrderIds = useMemo(() => {
    const ids = new Set<string>();
    for (const refund of refunds) {
      const st = String(refund.state || "").toUpperCase();
      if (
        refund.orderId &&
        st !== "SUCCEEDED" &&
        st !== "CLOSED" &&
        st !== "CANCELLED" &&
        st !== "REJECTED"
      ) {
        ids.add(refund.orderId);
      }
    }
    return ids;
  }, [refunds]);
  const merchantDirectInvoices = useMemo(
    () => invoices.filter((inv) => !isSelfOperatedPlatformInvoice(inv)),
    [invoices],
  );
  const wechatShippings = useMemo(
    () => flattenInfinitePages(wechatShippingQuery.data?.pages),
    [wechatShippingQuery.data?.pages],
  );

  const primaryErrorCause = useMemo(() => {
    const candidates: unknown[] = [
      ...(canReadPayments
        ? [
            overviewQuery.error,
            paymentsQuery.error,
            vouchersQuery.error,
            refundsQuery.error,
            invoicesQuery.error,
          ]
        : []),
      ...(canReconcile ? [reconciliationsQuery.error] : []),
      ...(canReadWechatShipping ? [wechatShippingQuery.error] : []),
      ...(canReadPlatformOrders ? [remoteOrderStatesQuery.error] : []),
    ];
    return candidates.find(
      (cause) => Boolean(cause) && !isForbiddenQueryError(cause),
    );
  }, [
    canReadPayments,
    canReconcile,
    canReadWechatShipping,
    canReadPlatformOrders,
    overviewQuery.error,
    paymentsQuery.error,
    vouchersQuery.error,
    refundsQuery.error,
    invoicesQuery.error,
    reconciliationsQuery.error,
    wechatShippingQuery.error,
    remoteOrderStatesQuery.error,
  ]);

  const financeError = useMemo(
    () =>
      primaryErrorCause
        ? classifyQueryError(
            primaryErrorCause,
            "财务账单数据读取失败，请稍后刷新重试",
          )
        : null,
    [primaryErrorCause],
  );

  const paymentsError = useMemo(() => {
    if (
      !canReadPayments ||
      !paymentsQuery.error ||
      isForbiddenQueryError(paymentsQuery.error)
    ) {
      return null;
    }
    return classifyQueryError(
      paymentsQuery.error,
      "读取收款核验列表失败，请稍后重试",
    );
  }, [canReadPayments, paymentsQuery.error]);

  const refundsError = useMemo(() => {
    if (
      !canReadPayments ||
      !refundsQuery.error ||
      isForbiddenQueryError(refundsQuery.error)
    ) {
      return null;
    }
    return classifyQueryError(
      refundsQuery.error,
      "读取退款执行列表失败，请稍后重试",
    );
  }, [canReadPayments, refundsQuery.error]);

  const reconciliationsError = useMemo(() => {
    if (
      !canReconcile ||
      !reconciliationsQuery.error ||
      isForbiddenQueryError(reconciliationsQuery.error)
    ) {
      return null;
    }
    return classifyQueryError(
      reconciliationsQuery.error,
      "读取渠道对账记录失败，请稍后重试",
    );
  }, [canReconcile, reconciliationsQuery.error]);

  const invoicesError = useMemo(() => {
    if (
      !canReadPayments ||
      !invoicesQuery.error ||
      isForbiddenQueryError(invoicesQuery.error)
    ) {
      return null;
    }
    return classifyQueryError(
      invoicesQuery.error,
      "读取自营开票记录失败，请稍后重试",
    );
  }, [canReadPayments, invoicesQuery.error]);

  const wechatShippingError = useMemo(() => {
    if (
      !canReadWechatShipping ||
      !wechatShippingQuery.error ||
      isForbiddenQueryError(wechatShippingQuery.error)
    ) {
      return null;
    }
    return classifyQueryError(
      wechatShippingQuery.error,
      "读取微信发货同步状态失败，请稍后重试",
    );
  }, [canReadWechatShipping, wechatShippingQuery.error]);

  const wechatAbnormalCount = useMemo(
    () => wechatShippings.filter(isWechatShippingAbnormal).length,
    [wechatShippings],
  );

  const isReloading =
    overviewQuery.isFetching ||
    paymentsQuery.isFetching ||
    vouchersQuery.isFetching ||
    refundsQuery.isFetching ||
    reconciliationsQuery.isFetching ||
    invoicesQuery.isFetching ||
    wechatShippingQuery.isFetching ||
    remoteOrderStatesQuery.isFetching;

  const reloadAllFinanceQueries = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: financeQueryKeys.prefix(liveUserId),
    });
  }, [queryClient, liveUserId]);

  const merchantNames = useMemo(
    () =>
      buildFinanceMerchantNameMap(
        merchants,
        payments,
        vouchers,
        refunds,
        reconciliations,
        invoices,
      ),
    [merchants, payments, vouchers, refunds, reconciliations, invoices],
  );

  const isMakerCheckerBlocked = useCallback(
    (ownerId: string, merchantId: string) =>
      Boolean(
        (liveUserId && ownerId === liveUserId) ||
          (merchantId && memberMerchantIds.includes(merchantId)),
      ),
    [liveUserId, memberMerchantIds],
  );

  const paymentById = useMemo(
    () => new Map(payments.map((p) => [p.id, p])),
    [payments],
  );
  const lateRefundByOrderId = useMemo(
    () => buildLateRefundByOrderId(refunds),
    [refunds],
  );
  const latestVoucherByPayment = useMemo(
    () => buildLatestVoucherByPayment(vouchers),
    [vouchers],
  );
  const knownMerchantIds = useMemo(
    () =>
      collectKnownFinanceMerchantIds(
        merchants,
        payments,
        refunds,
        reconciliations,
        invoices,
      ),
    [merchants, payments, refunds, reconciliations, invoices],
  );
  const totals = useMemo(() => {
    const base = computeFinanceTotals(overviewQuery.data);
    if (!base) return null;
    if (
      merchantDirectInvoices.length > 0 &&
      !invoicesQuery.isLoading &&
      !invoicesQuery.hasNextPage
    ) {
      const selfPendingInvoices = selfOperatedInvoices.filter(
        (inv) =>
          inv.state === "REQUESTED" ||
          inv.state === "RED_FLUSH_REQUIRED" ||
          inv.state === "RED_FLUSH_PENDING_VERIFICATION" ||
          Boolean(inv.redAmountVerificationRequired),
      ).length;
      const selfPendingRedFlushVerifications = selfOperatedInvoices.filter(
        (inv) =>
          inv.state === "RED_FLUSH_PENDING_VERIFICATION" ||
          Boolean(inv.redAmountVerificationRequired),
      ).length;
      return {
        ...base,
        pendingInvoices: selfPendingInvoices,
        pendingRedFlushVerifications: selfPendingRedFlushVerifications,
      };
    }
    return base;
  }, [
    overviewQuery.data,
    merchantDirectInvoices.length,
    invoicesQuery.isLoading,
    invoicesQuery.hasNextPage,
    selfOperatedInvoices,
  ]);
  const views = useMemo(
    () =>
      filterFinanceViews({
        payments,
        refunds,
        reconciliations,
        invoices,
        wechatShippings,
        paymentById,
        merchantNames,
        query: filter.query,
        channelFilter: filter.channel,
      }),
    [
      payments,
      refunds,
      reconciliations,
      invoices,
      wechatShippings,
      paymentById,
      merchantNames,
      filter.query,
      filter.channel,
    ],
  );

  const channelFilterApplicable =
    tab === "payments" || tab === "refunds" || tab === "reconciliation";

  const overviewFailed = Boolean(
    canReadPayments &&
      overviewQuery.error &&
      !isForbiddenQueryError(overviewQuery.error),
  );
  const formatLazyTabLabel = (
    title: string,
    loaded: boolean,
    loadedCount: number,
    hasNextPage: boolean,
    error: unknown,
    overviewHint?: { count?: number; suffix: string; color?: string },
  ) => {
    if ((error && loadedCount === 0) || (!loaded && overviewFailed)) {
      return `${title} (—)`;
    }
    if (loaded) {
      return `${title} (${loadedCount}${hasNextPage ? "+" : ""})`;
    }
    if (overviewHint?.count && overviewHint.count > 0) {
      return (
        <span className="inline-flex items-center gap-1.5">
          <span>{title}</span>
          <Tag color={overviewHint.color ?? "processing"} className="m-0 text-2xs">
            {overviewHint.count} {overviewHint.suffix}
          </Tag>
        </span>
      );
    }
    return title;
  };

  const tabItems = [
    {
      key: "payments",
      label: `收款核验 (${
        paymentsError && basePayments.length === 0
          ? "—"
          : `${basePayments.length}${paymentsQuery.hasNextPage ? "+" : ""}`
      })`,
    },
    {
      key: "refunds",
      label: formatLazyTabLabel(
        "退款执行",
        refundsQuery.data !== undefined,
        refunds.length,
        Boolean(refundsQuery.hasNextPage),
        refundsError,
        { count: overviewQuery.data?.pendingRefunds, suffix: "待处理" },
      ),
    },
    {
      key: "reconciliation",
      label: formatLazyTabLabel(
        "对账记录",
        reconciliationsQuery.data !== undefined,
        reconciliations.length,
        Boolean(reconciliationsQuery.hasNextPage),
        reconciliationsError,
        {
          count: overviewQuery.data?.reconciliationMismatches,
          suffix: "差异",
          color: "warning",
        },
      ),
    },
    {
      key: "invoices",
      label: formatLazyTabLabel(
        "自营开票",
        invoicesQuery.data !== undefined,
        selfOperatedInvoices.length,
        Boolean(invoicesQuery.hasNextPage),
        invoicesError,
        { count: overviewQuery.data?.pendingInvoices, suffix: "待办" },
      ),
    },
    {
      key: "wechatShipping",
      label: (
        <span className="inline-flex items-center gap-1.5">
          <span>
            {wechatShippingError && wechatShippings.length === 0
              ? "微信发货同步 (—)"
              : wechatShippingQuery.data !== undefined
                ? `微信发货同步 (${wechatShippings.length}${wechatShippingQuery.hasNextPage ? "+" : ""})`
                : "微信发货同步"}
          </span>
          {wechatAbnormalCount > 0 && (
            <Tag color="error" className="m-0 text-2xs">
              {wechatAbnormalCount}
              {wechatShippingQuery.hasNextPage ? "+" : ""} 异常
            </Tag>
          )}
        </span>
      ),
    },
  ];

  return (
    <div className="list-page space-y-4">
      <FinanceOverviewHeader
        health={healthQuery.data ?? null}
        loading={isReloading}
        canReconcile={canReconcile}
        financeError={financeError}
        totals={totals}
        query={filter.query}
        channelFilter={filter.channel}
        channelFilterApplicable={channelFilterApplicable}
        onReload={reloadAllFinanceQueries}
        onOpenReconcile={() => setReconcileOpen(true)}
        onQueryChange={(query) => setFilter((prev) => ({ ...prev, query }))}
        onChannelFilterChange={(channel) =>
          setFilter((prev) => ({ ...prev, channel }))
        }
      />

      <div className="rounded-xl border border-line bg-surface px-4 pt-2 pb-4 shadow-card">
        <Tabs
          activeKey={tab}
          onChange={(next) => handleTabChange(next as FinanceTab)}
          items={tabItems}
        />

        {tab === "payments" && (
          <PaymentsSection
            userId={liveUserId}
            visiblePayments={views.visiblePayments}
            latestVoucherByPayment={latestVoucherByPayment}
            orderStateById={orderStateById}
            lateRefundByOrderId={lateRefundByOrderId}
            merchantNames={merchantNames}
            health={healthQuery.data ?? null}
            canVerify={canVerify}
            loading={paymentsQuery.isLoading}
            error={paymentsError}
            onRetry={() => void paymentsQuery.refetch()}
            hasMore={Boolean(paymentsQuery.hasNextPage)}
            loadingMore={paymentsQuery.isFetchingNextPage}
            onLoadMore={() => void paymentsQuery.fetchNextPage()}
            isMakerCheckerBlocked={isMakerCheckerBlocked}
            onFinanceMutated={onFinanceMutated}
            onSwitchTab={handleTabChange}
            onNotify={onNotify}
          />
        )}

        {tab === "refunds" && (
          <RefundsSection
            userId={liveUserId}
            visibleRefunds={views.visibleRefunds}
            paymentById={paymentById}
            merchantNames={merchantNames}
            health={healthQuery.data ?? null}
            canVerify={canVerify}
            currentUserId={liveUserId}
            loading={refundsQuery.isLoading}
            error={refundsError}
            onRetry={() => void refundsQuery.refetch()}
            hasMore={Boolean(refundsQuery.hasNextPage)}
            loadingMore={refundsQuery.isFetchingNextPage}
            onLoadMore={() => void refundsQuery.fetchNextPage()}
            isMakerCheckerBlocked={isMakerCheckerBlocked}
            onFinanceMutated={onFinanceMutated}
            onNotify={onNotify}
          />
        )}

        {tab === "reconciliation" && (
          <ReconciliationSection
            reconciliations={views.visibleReconciliations}
            merchantNames={merchantNames}
            canReconcile={canReconcile}
            loading={reconciliationsQuery.isLoading}
            error={reconciliationsError}
            onRetry={() => void reconciliationsQuery.refetch()}
            hasMore={Boolean(reconciliationsQuery.hasNextPage)}
            loadingMore={reconciliationsQuery.isFetchingNextPage}
            onLoadMore={() => void reconciliationsQuery.fetchNextPage()}
          />
        )}

        {tab === "invoices" && (
          <InvoicesSection
            userId={liveUserId}
            visibleInvoices={views.visibleInvoices}
            merchantDirectInvoices={views.visibleMerchantDirectInvoices}
            activeRefundOrderIds={activeRefundOrderIds}
            canReadPayments={canReadPayments}
            canVerify={canVerify}
            loading={invoicesQuery.isLoading}
            error={invoicesError}
            onRetry={() => void invoicesQuery.refetch()}
            hasMore={Boolean(invoicesQuery.hasNextPage)}
            loadingMore={invoicesQuery.isFetchingNextPage}
            onLoadMore={() => void invoicesQuery.fetchNextPage()}
            isMakerCheckerBlocked={isMakerCheckerBlocked}
            onFinanceMutated={onFinanceMutated}
            onNotify={onNotify}
          />
        )}

        {tab === "wechatShipping" && (
          <WechatShippingSection
            userId={liveUserId}
            visibleWechatShippings={views.visibleWechatShippings}
            canReadWechatShipping={canReadWechatShipping}
            canVerify={canVerify}
            health={healthQuery.data ?? null}
            loading={
              wechatShippingQuery.isLoading ||
              (wechatShippingQuery.isFetching &&
                !wechatShippingQuery.isFetchingNextPage)
            }
            error={wechatShippingError}
            hasMore={Boolean(wechatShippingQuery.hasNextPage)}
            loadingMore={wechatShippingQuery.isFetchingNextPage}
            onRetry={() => void wechatShippingQuery.refetch()}
            onLoadMore={() => void wechatShippingQuery.fetchNextPage()}
            onFinanceMutated={onFinanceMutated}
            onNotify={onNotify}
          />
        )}
      </div>

      {reconcileOpen && (
        <ReconcileStatementModal
          userId={liveUserId}
          knownMerchantIds={knownMerchantIds}
          merchantNames={merchantNames}
          payments={payments}
          refunds={refunds}
          refundsLoading={refundsQuery.isLoading}
          onClose={() => setReconcileOpen(false)}
          onCompleted={() => {
            onFinanceMutated?.();
            handleTabChange("reconciliation");
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
