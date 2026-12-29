import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, RefreshCw, ShieldCheck, X } from "lucide-react";
import { withChunkReload } from "../../app/chunkReload";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import { useExpiryClock } from "../../hooks/useExpiryClock";
import { queryKeys } from "../../queries/queryKeys";
import {
  flattenPagedItems,
  useStorefrontBuyerAfterSalesQuery,
  useStorefrontBuyerAppointmentsQuery,
  useStorefrontBuyerInvoicesQuery,
  useStorefrontBuyerOrdersQuery,
  useStorefrontBuyerQuotesQuery,
  useStorefrontBuyerStatsQuery,
  useStorefrontInvoiceProfilesQuery,
} from "../../queries/storefrontQueries";
import { copyTextToClipboard } from "../../utils/clipboard";
import { classifyQueryError } from "../../utils/queryError";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "./app/storefrontCatalogRules";
import {
  BuyerCenterNav,
  countPendingBuyerAfterSales,
} from "./buyer-center/BuyerCenterNav";
import { createKeyedActionGate } from "./buyer-center/buyerCenterGuards";
import {
  computeOrderBucketCounts,
  summarizeBuyerInquiryStats,
  type InvoiceModalTarget,
} from "./buyer-center/buyerCenterModels";
import { BuyerInquiriesTab } from "./buyer-center/BuyerInquiriesTab";
import { BuyerOrdersTab } from "./buyer-center/BuyerOrdersTab";

const AfterSalesOpenModal = lazy(() =>
  withChunkReload(() =>
    import("./AfterSalesOpenModal").then((m) => ({
      default: m.AfterSalesOpenModal,
    })),
  ),
);
const BuyerAddressBookPanel = lazy(() =>
  withChunkReload(() =>
    import("./BuyerAddressBookPanel").then((m) => ({
      default: m.BuyerAddressBookPanel,
    })),
  ),
);
const BuyerAfterSalesTab = lazy(() =>
  withChunkReload(() =>
    import("./buyer-center/BuyerAfterSalesTab").then((m) => ({
      default: m.BuyerAfterSalesTab,
    })),
  ),
);
const BuyerFrequentItemsTab = lazy(() =>
  withChunkReload(() =>
    import("./buyer-center/BuyerFrequentItemsTab").then((m) => ({
      default: m.BuyerFrequentItemsTab,
    })),
  ),
);
const BuyerInvoicesTab = lazy(() =>
  withChunkReload(() =>
    import("./buyer-center/BuyerInvoicesTab").then((m) => ({
      default: m.BuyerInvoicesTab,
    })),
  ),
);
const BuyerSecurityModal = lazy(() =>
  withChunkReload(() =>
    import("./buyer-center/BuyerSecurityModal").then((m) => ({
      default: m.BuyerSecurityModal,
    })),
  ),
);
const InvoiceRequestModal = lazy(() =>
  withChunkReload(() =>
    import("./BuyerCenterModals").then((m) => ({
      default: m.InvoiceRequestModal,
    })),
  ),
);
const TrackingDetailModal = lazy(() =>
  withChunkReload(() =>
    import("./BuyerCenterModals").then((m) => ({
      default: m.TrackingDetailModal,
    })),
  ),
);

function BuyerTabLazyFallback() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="animate-pulse rounded-2xl border border-line bg-surface p-6 text-center text-caption text-ink-muted shadow-card"
    >
      正在加载…
    </div>
  );
}
import {
  SF_ALERT_ERROR,
  SF_BTN_GHOST_SM,
  SF_BTN_OUTLINE_SM,
  SF_CONTAINER,
} from "./StorefrontPrimitives";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { buildBuyerOrderHash } from "./storefrontRouting";
import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerOrder,
  BuyerOrderBucket,
  BuyerShipment,
  CheckoutSelection,
  TrackingResultView,
} from "./storefrontTypes";

export function BuyerCenterView({
  userId,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  activeTab,
  initialOrderBucket = "ALL",
  initialInquirySubTab = "quotes",
  highlightOrderId,
  onTabChange,
  onOpenOrder,
  onBackToMarket,
  onOpenShop,
  onOpenProductById,
  onPayOrder,
  onCheckoutWithQuote,
  onReorder,
  onDataChanged,
  onNotify,
}: {
  userId?: string;
  capabilities?: StorefrontCapabilities;
  activeTab: BuyerCenterTab;
  initialOrderBucket?: BuyerOrderBucket;
  initialInquirySubTab?: BuyerInquirySubTab;
  highlightOrderId?: string;
  onTabChange: (next: BuyerCenterTab) => void;
  onOpenOrder?: (orderId: string) => void;
  onBackToMarket: () => void;
  onOpenShop: (merchantId: string) => void;
  onOpenProductById: (listingId: string) => void;
  onPayOrder: (order: BuyerOrder) => void;
  onCheckoutWithQuote: (selections: CheckoutSelection[]) => void;
  onReorder: (
    entries: Array<{ listingId: string; quantity: number }>,
  ) => Promise<void>;
  onDataChanged?: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const queryClient = useAppQueryClient();
  const tabInstanceKey = userId ?? "buyer-center";

  const [actionError, setActionError] = useState("");
  const [localHighlightOrderId, setLocalHighlightOrderId] = useState("");
  const [localPickupCodes, setLocalPickupCodes] = useState<
    Record<string, string>
  >({});
  const [trackingTarget, setTrackingTarget] = useState<BuyerShipment | null>(
    null,
  );
  const [modalTargets, setModalTargets] = useState<{
    invoice: InvoiceModalTarget | null;
    afOrder: BuyerOrder | null;
  }>({ invoice: null, afOrder: null });
  const [securityModalOpen, setSecurityModalOpen] = useState(false);

  const isOrdersTab = activeTab === "orders";
  const isQuotesTab = activeTab === "quotes";
  const isAfterSalesTab = activeTab === "aftersales";
  const isInvoicesTab = activeTab === "invoices";

  const statsQuery = useStorefrontBuyerStatsQuery(tabInstanceKey, {
    clearanceEnabled: capabilities.clearanceEnabled,
  });
  const ordersQuery = useStorefrontBuyerOrdersQuery(tabInstanceKey, isOrdersTab);
  const quotesQuery = useStorefrontBuyerQuotesQuery(tabInstanceKey, isQuotesTab);
  const appointmentsQuery = useStorefrontBuyerAppointmentsQuery(
    tabInstanceKey,
    isQuotesTab,
  );
  const afterSalesQuery = useStorefrontBuyerAfterSalesQuery(
    tabInstanceKey,
    isAfterSalesTab,
  );
  const invoicesQuery = useStorefrontBuyerInvoicesQuery(
    tabInstanceKey,
    isInvoicesTab,
  );
  const invoiceProfilesQuery = useStorefrontInvoiceProfilesQuery(
    tabInstanceKey,
    isInvoicesTab || Boolean(modalTargets.invoice),
  );

  const pagedOrders = useMemo(
    () => flattenPagedItems(ordersQuery.data),
    [ordersQuery.data],
  );
  const quotes = useMemo(
    () => flattenPagedItems(quotesQuery.data),
    [quotesQuery.data],
  );
  const appointments = useMemo(
    () => flattenPagedItems(appointmentsQuery.data),
    [appointmentsQuery.data],
  );
  const afterSales = useMemo(
    () => flattenPagedItems(afterSalesQuery.data),
    [afterSalesQuery.data],
  );
  const invoices = useMemo(
    () => flattenPagedItems(invoicesQuery.data),
    [invoicesQuery.data],
  );
  const profiles = useMemo(
    () => invoiceProfilesQuery.data ?? [],
    [invoiceProfilesQuery.data],
  );

  const effectiveHighlightOrderId =
    highlightOrderId?.trim() || localHighlightOrderId;

  const highlightMissingFromOrders =
    isOrdersTab &&
    Boolean(effectiveHighlightOrderId) &&
    !ordersQuery.isPending &&
    !pagedOrders.some((o) => o.id === effectiveHighlightOrderId);

  const highlightOrderQuery = useQuery<BuyerOrder | null>(
    {
      queryKey: queryKeys.buyer.resource(tabInstanceKey, "orders", {
        orderId: effectiveHighlightOrderId,
        enrich: true,
      }),
      enabled: highlightMissingFromOrders,
      queryFn: async ({ signal }) => {
        const page = await storefrontApi.loadBuyerPage<BuyerOrder>("orders", {
          orderId: effectiveHighlightOrderId,
          enrich: true,
          signal,
        });
        return (
          page.items.find((item) => item.id === effectiveHighlightOrderId) ??
          page.items[0] ??
          null
        );
      },
    },
    queryClient,
  );

  const orders = useMemo(() => {
    const extra = highlightOrderQuery.data;
    if (!extra || pagedOrders.some((o) => o.id === extra.id)) {
      return pagedOrders;
    }
    return [extra, ...pagedOrders];
  }, [highlightOrderQuery.data, pagedOrders]);

  const ordersError = useMemo(
    () =>
      ordersQuery.error
        ? classifyQueryError(ordersQuery.error, "采购订单加载失败，请稍后重试")
        : null,
    [ordersQuery.error],
  );
  const quotesError = useMemo(
    () =>
      quotesQuery.error
        ? classifyQueryError(
            quotesQuery.error,
            "清仓议价单加载失败，请稍后重试",
          )
        : null,
    [quotesQuery.error],
  );
  const appointmentsError = useMemo(
    () =>
      appointmentsQuery.error
        ? classifyQueryError(
            appointmentsQuery.error,
            "预约看货记录加载失败，请稍后重试",
          )
        : null,
    [appointmentsQuery.error],
  );
  const afterSalesError = useMemo(
    () =>
      afterSalesQuery.error
        ? classifyQueryError(
            afterSalesQuery.error,
            "售后与退款单加载失败，请稍后重试",
          )
        : null,
    [afterSalesQuery.error],
  );
  const invoicesError = useMemo(
    () =>
      invoicesQuery.error
        ? classifyQueryError(
            invoicesQuery.error,
            "开票记录加载失败，请稍后重试",
          )
        : null,
    [invoicesQuery.error],
  );
  const profilesError = useMemo(
    () =>
      invoiceProfilesQuery.error
        ? classifyQueryError(
            invoiceProfilesQuery.error,
            "开票抬头加载失败，请稍后重试",
          )
        : null,
    [invoiceProfilesQuery.error],
  );

  const loading = isOrdersTab
    ? ordersQuery.isPending
    : isQuotesTab
      ? quotesQuery.isPending || appointmentsQuery.isPending
      : isAfterSalesTab
        ? afterSalesQuery.isPending
        : isInvoicesTab
          ? invoicesQuery.isPending || invoiceProfilesQuery.isPending
          : false;

  const isRefreshing =
    statsQuery.isFetching ||
    (isOrdersTab
      ? ordersQuery.isFetching || highlightOrderQuery.isFetching
      : isQuotesTab
        ? quotesQuery.isFetching || appointmentsQuery.isFetching
        : isAfterSalesTab
          ? afterSalesQuery.isFetching
          : isInvoicesTab
            ? invoicesQuery.isFetching || invoiceProfilesQuery.isFetching
            : false);

  const trackingQuery = useQuery<TrackingResultView>(
    {
      queryKey: queryKeys.buyer.resource(userId ?? null, "shipment-tracking", {
        shipmentId: trackingTarget?.id ?? "",
      }),
      enabled: Boolean(trackingTarget?.id),
      queryFn: () => storefrontApi.loadTracking(trackingTarget?.id ?? ""),
      retry: false,
    },
    queryClient,
  );

  const trackingNotice = trackingQuery.error
    ? translateStorefrontError(
        trackingQuery.error,
        "包裹已由承运商揽收发出，可凭上方运单号查询实时物流动态",
      )
    : "";

  const setInvoiceModalTarget = useCallback(
    (invoice: InvoiceModalTarget | null) => {
      setModalTargets((prev) => ({ ...prev, invoice }));
    },
    [],
  );
  const setAfOrder = useCallback((afOrder: BuyerOrder | null) => {
    setModalTargets((prev) => ({ ...prev, afOrder }));
  }, []);
  const handlePickupCodeLoaded = useCallback(
    (shipmentId: string, code: string) => {
      setLocalPickupCodes((prev) => ({ ...prev, [shipmentId]: code }));
    },
    [],
  );
  const handlePickupCodeError = useCallback(
    (message: string) => {
      onNotify(message, "warning");
    },
    [onNotify],
  );

  const actionGateRef = useRef(createKeyedActionGate());

  useEffect(() => {
    const actionGate = actionGateRef.current;
    actionGate.activate();
    return () => {
      actionGate.dispose();
    };
  }, []);

  useEffect(() => {
    actionGateRef.current.resetSession();
    setLocalPickupCodes({});
    setActionError("");
    setSecurityModalOpen(false);
  }, [userId]);

  const closeTrackingModal = useCallback(() => {
    setTrackingTarget(null);
  }, []);

  useEffect(() => {
    closeTrackingModal();
    setModalTargets({ invoice: null, afOrder: null });
    setActionError("");
    if (activeTab !== "orders") {
      setLocalHighlightOrderId("");
    }
  }, [activeTab, userId, closeTrackingModal]);

  const handleOpenOrder = useCallback(
    (orderId: string) => {
      const cleanId = orderId.trim();
      if (!cleanId) return;
      if (onOpenOrder) {
        onOpenOrder(cleanId);
        return;
      }
      setLocalHighlightOrderId(cleanId);
      onTabChange("orders");
      if (typeof window !== "undefined") {
        window.location.hash = buildBuyerOrderHash(cleanId);
      }
    },
    [onOpenOrder, onTabChange],
  );

  const refreshActiveTab = useCallback(async () => {
    setActionError("");
    const tasks: Array<Promise<unknown>> = [statsQuery.refetch()];
    if (isOrdersTab) {
      tasks.push(ordersQuery.refetch());
      if (highlightMissingFromOrders) {
        tasks.push(highlightOrderQuery.refetch());
      }
      if (modalTargets.invoice) {
        tasks.push(invoiceProfilesQuery.refetch());
      }
    } else if (isQuotesTab) {
      tasks.push(quotesQuery.refetch(), appointmentsQuery.refetch());
    } else if (isAfterSalesTab) {
      tasks.push(afterSalesQuery.refetch());
    } else if (isInvoicesTab) {
      tasks.push(invoicesQuery.refetch(), invoiceProfilesQuery.refetch());
    }
    await Promise.allSettled(tasks);
  }, [
    appointmentsQuery,
    afterSalesQuery,
    highlightMissingFromOrders,
    highlightOrderQuery,
    invoiceProfilesQuery,
    invoicesQuery,
    isAfterSalesTab,
    isInvoicesTab,
    isOrdersTab,
    isQuotesTab,
    modalTargets.invoice,
    ordersQuery,
    quotesQuery,
    statsQuery,
  ]);

  const invalidateAfterModalSubmit = useCallback(
    async (resources: ReadonlyArray<string>) => {
      await Promise.allSettled(
        resources.map((resource) =>
          queryClient.invalidateQueries({
            queryKey: queryKeys.buyer.resourcePrefix(tabInstanceKey, resource),
          }),
        ),
      );
    },
    [queryClient, tabInstanceKey],
  );

  const copyText = useCallback(
    (value: string, label: string) => {
      void copyTextToClipboard(value).then((ok) => {
        onNotify(
          ok
            ? `${label}已复制到剪贴板`
            : "当前浏览器限制自动复制，请手动选中复制",
          ok ? "success" : "warning",
        );
      });
    },
    [onNotify],
  );

  const bucketCounts = useMemo(
    () => computeOrderBucketCounts(orders),
    [orders],
  );

  const expiryTimestamps = useMemo(() => {
    const timestamps: Array<string | null | undefined> = [];
    for (const q of quotes) {
      if (
        q.state === "REQUESTED" ||
        q.state === "ISSUED" ||
        q.state === "ACCEPTED"
      ) {
        timestamps.push(q.expiresAt, q._lot?.expiresAt);
      }
    }
    for (const apt of appointments) {
      const st = String(apt.state ?? "REQUESTED").trim().toUpperCase();
      if (st === "REQUESTED" || st === "ACCEPTED" || st === "CONFIRMED") {
        timestamps.push(apt.requestedAt, apt._lot?.expiresAt);
      }
    }
    for (const order of orders) {
      if (
        order.paymentState !== "PAID" &&
        order.state !== "CLOSED" &&
        order.state !== "COMPLETED"
      ) {
        timestamps.push(order.expiresAt);
      }
      for (const s of order._shipments ?? []) {
        if (s.method === "PICKUP" && s.state === "READY") {
          timestamps.push(s.pickupExpiresAt);
        }
      }
    }
    return timestamps;
  }, [appointments, orders, quotes]);

  const [quoteNowMs, refreshQuoteNow] = useExpiryClock(expiryTimestamps);

  const ordersLoadedAll = ordersQuery.isSuccess && !ordersQuery.hasNextPage;
  const inquiriesLoadedAll =
    quotesQuery.isSuccess &&
    appointmentsQuery.isSuccess &&
    !quotesQuery.hasNextPage &&
    !appointmentsQuery.hasNextPage;

  const pendingOrdersCount = ordersLoadedAll
    ? bucketCounts.PENDING_PAY +
      bucketCounts.PENDING_RECEIVE +
      bucketCounts.PENDING_PICKUP +
      bucketCounts.EXCEPTION
    : (statsQuery.data?.pendingPay ?? 0) +
      (statsQuery.data?.pendingReceive ?? 0) +
      (statsQuery.data?.pendingPickup ?? 0);

  const pendingInquiriesCount = inquiriesLoadedAll
    ? summarizeBuyerInquiryStats(quotes, appointments, quoteNowMs)
        .activeInquiries
    : (statsQuery.data?.activeInquiries ?? 0);

  const afterSalesLoadedAll =
    afterSalesQuery.isSuccess && !afterSalesQuery.hasNextPage;
  const pendingAfterSalesCount = afterSalesLoadedAll
    ? countPendingBuyerAfterSales(afterSales)
    : (statsQuery.data?.pendingAfterSales ?? 0);

  const hasHistoricalInquiries = quotes.length > 0 || appointments.length > 0;
  const inquiriesSettled =
    !quotesQuery.isPending &&
    !appointmentsQuery.isPending &&
    quotesQuery.isSuccess &&
    appointmentsQuery.isSuccess;

  useEffect(() => {
    if (
      !capabilities.clearanceEnabled &&
      isQuotesTab &&
      inquiriesSettled &&
      !hasHistoricalInquiries
    ) {
      onTabChange("orders");
    }
  }, [
    capabilities.clearanceEnabled,
    hasHistoricalInquiries,
    inquiriesSettled,
    isQuotesTab,
    onTabChange,
  ]);

  const handleSecurityCompleted = useCallback(() => {
    onDataChanged?.();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("yifulu-buyer-identity-updated"));
    }
  }, [onDataChanged]);

  return (
    <div className={`${SF_CONTAINER} space-y-4 pt-3 pb-10`}>
      <div
        className="sticky z-20 flex items-center justify-between gap-3 rounded-xl border border-line bg-surface/95 px-4 py-2.5 backdrop-blur-xs"
        style={{ top: "var(--sf-header-height, 0px)" }}
      >
        <button
          type="button"
          className="inline-flex items-center gap-1 text-console font-semibold text-ink-storefront hover:text-brand-storefront"
          onClick={onBackToMarket}
        >
          <ChevronLeft size={18} />
          返回采购商城
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={SF_BTN_OUTLINE_SM}
            onClick={() => setSecurityModalOpen(true)}
          >
            <ShieldCheck size={14} />
            账号安全
          </button>
          <button
            type="button"
            className={SF_BTN_GHOST_SM}
            disabled={isRefreshing}
            onClick={() => void refreshActiveTab()}
          >
            <RefreshCw
              size={14}
              className={isRefreshing ? "animate-spin" : ""}
            />
            刷新状态
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        <BuyerCenterNav
          activeTab={activeTab}
          clearanceEnabled={
            capabilities.clearanceEnabled ||
            hasHistoricalInquiries ||
            (statsQuery.data?.activeInquiries ?? 0) > 0
          }
          pendingOrdersCount={pendingOrdersCount}
          pendingInquiriesCount={pendingInquiriesCount}
          pendingAfterSalesCount={pendingAfterSalesCount}
          onTabChange={onTabChange}
        />

        <div className="min-w-0 space-y-4">
          {actionError && (
            <div
              className={`${SF_ALERT_ERROR} flex items-center justify-between gap-2`}
              role="alert"
            >
              <span>{actionError}</span>
              <button
                type="button"
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-status-danger/80 hover:bg-red-200/50 hover:text-status-danger"
                onClick={() => setActionError("")}
                aria-label="关闭错误提示"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {loading && (
            <div
              role="status"
              aria-busy="true"
              aria-label="正在加载…"
              data-testid="buyer-center-loading-skeleton"
              className="space-y-3.5"
            >
              <span className="sr-only">正在加载…</span>
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="animate-pulse overflow-hidden rounded-2xl border border-line bg-surface shadow-card"
                >
                  <div className="flex items-center justify-between border-b border-line bg-canvas-subtle px-4 py-3">
                    <div className="h-4 w-36 rounded bg-canvas-muted" />
                    <div className="h-5 w-20 rounded-full bg-canvas-muted" />
                  </div>
                  <div className="space-y-2.5 p-4">
                    <div className="h-4 w-3/4 rounded bg-canvas-muted" />
                    <div className="h-3.5 w-1/2 rounded bg-canvas-muted" />
                  </div>
                  <div className="flex items-center justify-between border-t border-line bg-canvas-subtle/60 px-4 py-2.5">
                    <div className="h-4 w-28 rounded bg-canvas-muted" />
                    <div className="h-7 w-24 rounded-lg bg-canvas-muted" />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div hidden={loading}>
            {isOrdersTab ? (
              <BuyerOrdersTab
                key={tabInstanceKey}
                actionGateRef={actionGateRef}
                capabilities={capabilities}
                initialOrderBucket={initialOrderBucket}
                orders={orders}
                bucketCounts={bucketCounts}
                highlightOrderId={effectiveHighlightOrderId}
                pickupCodes={localPickupCodes}
                quoteNowMs={quoteNowMs}
                ordersError={ordersError}
                hasMore={Boolean(ordersQuery.hasNextPage)}
                loadingMore={ordersQuery.isFetchingNextPage}
                onLoadMore={() => void ordersQuery.fetchNextPage()}
                onReload={refreshActiveTab}
                onBackToMarket={onBackToMarket}
                onOpenShop={onOpenShop}
                onOpenProductById={onOpenProductById}
                onCopyText={copyText}
                onPickupCodeLoaded={handlePickupCodeLoaded}
                onPickupCodeError={handlePickupCodeError}
                onOpenTracking={setTrackingTarget}
                onPayOrder={onPayOrder}
                onReorder={onReorder}
                onOpenInvoiceModal={setInvoiceModalTarget}
                onOpenAfterSales={setAfOrder}
                onDataChanged={onDataChanged}
                onNotify={onNotify}
              />
            ) : activeTab === "frequent" ? (
              <Suspense fallback={<BuyerTabLazyFallback />}>
                <BuyerFrequentItemsTab
                  userId={userId}
                  capabilities={capabilities}
                  onOpenProductById={onOpenProductById}
                  onOpenShop={onOpenShop}
                  onBackToMarket={onBackToMarket}
                  onReorder={onReorder}
                  onNotify={onNotify}
                />
              </Suspense>
            ) : isQuotesTab ? (
              <BuyerInquiriesTab
                key={tabInstanceKey}
                actionGateRef={actionGateRef}
                clearanceEnabled={capabilities.clearanceEnabled}
                initialInquirySubTab={initialInquirySubTab}
                quotes={quotes}
                appointments={appointments}
                quoteNowMs={quoteNowMs}
                quotesError={quotesError}
                appointmentsError={appointmentsError}
                hasMoreQuotes={Boolean(quotesQuery.hasNextPage)}
                loadingMoreQuotes={quotesQuery.isFetchingNextPage}
                onLoadMoreQuotes={() => void quotesQuery.fetchNextPage()}
                hasMoreAppointments={Boolean(appointmentsQuery.hasNextPage)}
                loadingMoreAppointments={appointmentsQuery.isFetchingNextPage}
                onLoadMoreAppointments={() =>
                  void appointmentsQuery.fetchNextPage()
                }
                onSyncQuoteNow={refreshQuoteNow}
                onReload={refreshActiveTab}
                onBackToMarket={onBackToMarket}
                onOpenProductById={onOpenProductById}
                onCheckoutWithQuote={onCheckoutWithQuote}
                onOpenOrder={handleOpenOrder}
                onDataChanged={onDataChanged}
                onNotify={onNotify}
              />
            ) : isAfterSalesTab ? (
              <Suspense fallback={<BuyerTabLazyFallback />}>
                <BuyerAfterSalesTab
                  key={tabInstanceKey}
                  actionGateRef={actionGateRef}
                  afterSales={afterSales}
                  afterSalesError={afterSalesError}
                  hasMore={Boolean(afterSalesQuery.hasNextPage)}
                  loadingMore={afterSalesQuery.isFetchingNextPage}
                  onLoadMore={() => void afterSalesQuery.fetchNextPage()}
                  onReload={refreshActiveTab}
                  onOpenOrder={handleOpenOrder}
                  onBackToOrders={() => onTabChange("orders")}
                  onNotify={onNotify}
                />
              </Suspense>
            ) : activeTab === "addresses" ? (
              <Suspense fallback={<BuyerTabLazyFallback />}>
                <BuyerAddressBookPanel
                  userId={userId}
                  onNotify={onNotify}
                />
              </Suspense>
            ) : (
              <Suspense fallback={<BuyerTabLazyFallback />}>
                <BuyerInvoicesTab
                  key={tabInstanceKey}
                  actionGateRef={actionGateRef}
                  profiles={profiles}
                  invoices={invoices}
                  invoicesError={invoicesError}
                  profilesError={profilesError}
                  hasMore={Boolean(invoicesQuery.hasNextPage)}
                  loadingMore={invoicesQuery.isFetchingNextPage}
                  onLoadMore={() => void invoicesQuery.fetchNextPage()}
                  onOpenInvoiceModal={setInvoiceModalTarget}
                  onReload={refreshActiveTab}
                  onNotify={onNotify}
                />
              </Suspense>
            )}
          </div>
        </div>
      </div>

      {trackingTarget && (
        <Suspense fallback={null}>
          <TrackingDetailModal
            shipment={trackingTarget}
            loading={trackingQuery.isPending && Boolean(trackingTarget)}
            data={trackingQuery.data ?? null}
            notice={trackingNotice}
            onCopy={copyText}
            onClose={closeTrackingModal}
          />
        </Suspense>
      )}

      {modalTargets.invoice && (
        <Suspense fallback={null}>
          <InvoiceRequestModal
            order={modalTargets.invoice.order}
            existingInvoice={modalTargets.invoice.existingInvoice ?? null}
            shopTaxPolicy={
              modalTargets.invoice.order
                ? (modalTargets.invoice.order.taxPolicySnapshot ??
                  modalTargets.invoice.order._taxPolicy ??
                  modalTargets.invoice.existingInvoice?._taxPolicy ??
                  null)
                : null
            }
            profiles={profiles}
            onClose={() => setInvoiceModalTarget(null)}
            onSubmitted={async () => {
              await invalidateAfterModalSubmit([
                "orders",
                "invoices",
                "invoiceProfiles",
                "stats",
              ]);
            }}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {modalTargets.afOrder && (
        <Suspense fallback={null}>
          <AfterSalesOpenModal
            userId={userId}
            order={modalTargets.afOrder}
            shipments={modalTargets.afOrder._shipments ?? []}
            onClose={() => setAfOrder(null)}
            onSubmitted={async () => {
              await invalidateAfterModalSubmit([
                "orders",
                "aftersales",
                "aftersales-pools",
                "stats",
              ]);
              onTabChange("aftersales");
            }}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {securityModalOpen && (
        <Suspense fallback={null}>
          <BuyerSecurityModal
            open={securityModalOpen}
            onClose={() => setSecurityModalOpen(false)}
            onCompleted={handleSecurityCompleted}
            onNotify={onNotify}
          />
        </Suspense>
      )}
    </div>
  );
}
