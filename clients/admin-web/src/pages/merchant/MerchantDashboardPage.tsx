import { useCallback, useEffect, useMemo, useState } from "react";
import { ReloadOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Col, Row, Skeleton, Tag } from "antd";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  canSeeSection,
  hasAnyPermission,
  hasPermission,
  type AccessContext,
} from "../../domain/accessControl";
import { isClearanceSceneEnabled } from "../../domain/navigation";
import {
  flattenInfinitePages,
  formatMerchantClientError,
  isForbiddenQueryError,
  type MerchantQualificationView,
  useMerchantAfterSalesSummaryQuery,
  useMerchantDashboardSummaryQuery,
  useMerchantInvoicesQuery,
  useMerchantOrdersQuery,
  useMerchantQualificationQuery,
  useMerchantQuotesQuery,
} from "../../queries/merchantQueries";
import { usePlatformInventoryQuery } from "../../queries/platform/platformCatalogQueries";
import type {
  AfterSalesItem,
  DashboardSummary,
  MarketScene,
  Order,
  PlatformInvoiceItem,
  Product,
  Quote,
  Section,
  ToastMessage,
} from "../../types";
import {
  buildMerchantDashboardViewModel,
  formatMerchantRefreshTime,
  type TrendRange,
} from "./dashboard/merchantDashboardModel";
import { MerchantDashboardBottomPanels } from "./dashboard/MerchantDashboardBottomPanels";
import { MerchantDashboardChartCard } from "./dashboard/MerchantDashboardChartCard";
import { MerchantDashboardTodoAndKpi } from "./dashboard/MerchantDashboardTodoAndKpi";
import {
  MerchantReadinessBanner,
  MerchantTaxAndInvoicePanel,
} from "./dashboard/MerchantReadinessAndInvoicePanel";

export interface MerchantDashboardPageProps {
  liveUserId?: string;
  merchantId?: string;
  products?: Product[];
  orders?: Order[];
  quotes?: Quote[];
  afterSales?: AfterSalesItem[];
  summary?: DashboardSummary | null;
  summaryError?: unknown;
  summaryTransitioning?: boolean;
  access?: AccessContext;
  enabledScenes?: readonly MarketScene[];
  userName?: string;
  merchantName?: string;
  loading?: boolean;
  hasMoreProducts?: boolean;
  loadingMoreProducts?: boolean;
  onLoadMoreProducts?: () => void;
  windowValue?: "7d" | "30d";
  onWindowChange?: (next: "7d" | "30d") => void;
  onRefresh?: () => Promise<void> | void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
  onNavigate: (
    section: Section,
    navIntent?: {
      inquiryScene?: "quotes" | "appointments";
      appointmentTab?: string;
    },
  ) => void;
  qualification?: MerchantQualificationView | null;
  merchantInvoices?: PlatformInvoiceItem[];
}

/**
 * 商家工作台经营总览（Ant Design v6 Card + Statistic + Row/Col + Skeleton + Table + Tag + TanStack Query）：
 * - 支持通过 `merchantQueries` 自主按 `(userId, merchantId)` 多租户缓存拉取看板摘要、最近订单、询价单、售后单与库存商品；
 * - 100% 保留销售趋势、订单状态环形分布、库存预警口径与岗位权限诚实裁剪语义。
 */
export function MerchantDashboardPage({
  liveUserId,
  merchantId,
  products: propProducts,
  orders: propOrders,
  quotes: propQuotes,
  afterSales: propAfterSales,
  summary: propSummary,
  summaryError: propSummaryError,
  summaryTransitioning: propSummaryTransitioning = false,
  access = ANONYMOUS_ACCESS,
  enabledScenes,
  userName,
  merchantName,
  loading = false,
  hasMoreProducts: propHasMoreProducts,
  loadingMoreProducts: propLoadingMoreProducts,
  onLoadMoreProducts: propOnLoadMoreProducts,
  windowValue: propWindowValue,
  onWindowChange,
  onRefresh,
  onNotify,
  onNavigate,
  qualification: propQualification,
  merchantInvoices: propMerchantInvoices,
}: MerchantDashboardPageProps) {
  const [internalWindow, setInternalWindow] = useState<"7d" | "30d">(
    propWindowValue ?? "7d",
  );
  const [refreshedAt, setRefreshedAt] = useState<string>(() =>
    formatMerchantRefreshTime(),
  );
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  useEffect(() => {
    if (propWindowValue) {
      setInternalWindow(propWindowValue);
    }
  }, [propWindowValue]);

  const effectiveWindow: "7d" | "30d" = propWindowValue ?? internalWindow;
  const range: TrendRange = effectiveWindow === "30d" ? 30 : 7;
  const clearanceEnabled = isClearanceSceneEnabled(enabledScenes);

  const effectiveMerchantId =
    merchantId ||
    propSummary?.merchantId ||
    propProducts?.[0]?.merchantId ||
    propOrders?.[0]?.merchantId ||
    "";

  const canReadDashboard = canReadWorkspaceResource(access, "dashboard");
  const canOrders = canSeeSection("merchant", "orders", access);
  const canQuotes = canSeeSection("merchant", "quotes", access);
  const canAfterSales = canSeeSection("merchant", "aftersales", access);
  const canInventory = canSeeSection("merchant", "inventory", access);
  const canEditShop = hasPermission(access, "merchant.shop.edit");
  const canManageInvoices = hasAnyPermission(access, [
    "merchant.order.read",
    "merchant.refund.request",
    "merchant.shop.edit",
  ]);

  const summaryQuery = useMerchantDashboardSummaryQuery(
    liveUserId,
    effectiveMerchantId,
    effectiveWindow,
    propSummary === undefined && canReadDashboard && Boolean(effectiveMerchantId),
  );
  const qualificationQuery = useMerchantQualificationQuery(
    liveUserId,
    effectiveMerchantId,
    propQualification === undefined &&
      Boolean(liveUserId) &&
      Boolean(effectiveMerchantId),
  );
  const merchantInvoicesQuery = useMerchantInvoicesQuery(
    liveUserId,
    effectiveMerchantId,
    propMerchantInvoices === undefined &&
      Boolean(liveUserId) &&
      canManageInvoices &&
      Boolean(effectiveMerchantId),
  );
  const ordersQuery = useMerchantOrdersQuery(liveUserId, effectiveMerchantId, {
    enabled:
      propOrders === undefined && canOrders && Boolean(effectiveMerchantId),
    merchantName,
  });
  const quotesQuery = useMerchantQuotesQuery(
    liveUserId,
    effectiveMerchantId,
    propQuotes === undefined &&
      canQuotes &&
      clearanceEnabled &&
      Boolean(effectiveMerchantId),
  );
  const afterSalesQuery = useMerchantAfterSalesSummaryQuery(
    liveUserId,
    effectiveMerchantId,
    propAfterSales === undefined &&
      canAfterSales &&
      Boolean(effectiveMerchantId),
  );
  const inventoryQuery = usePlatformInventoryQuery(liveUserId, {
    enabled:
      propProducts === undefined &&
      canInventory &&
      Boolean(effectiveMerchantId),
    scope: "merchant",
    merchantId: effectiveMerchantId,
    fallbackMerchantName: merchantName,
    canReadInventory: canInventory,
  });

  const summary =
    propSummary !== undefined ? propSummary : (summaryQuery.data ?? null);
  const qualification =
    propQualification !== undefined
      ? propQualification
      : (qualificationQuery.data ?? null);
  const merchantInvoices = useMemo(
    () => propMerchantInvoices ?? merchantInvoicesQuery.data ?? [],
    [propMerchantInvoices, merchantInvoicesQuery.data],
  );
  const summaryTransitioning =
    propSummary !== undefined
      ? propSummaryTransitioning
      : Boolean(summaryQuery.isPlaceholderData && summaryQuery.isFetching);
  const orders = useMemo(
    () => propOrders ?? flattenInfinitePages(ordersQuery.data?.pages),
    [propOrders, ordersQuery.data?.pages],
  );
  const quotes = useMemo(
    () => propQuotes ?? flattenInfinitePages(quotesQuery.data?.pages),
    [propQuotes, quotesQuery.data?.pages],
  );
  const afterSales = useMemo(
    () => propAfterSales ?? flattenInfinitePages(afterSalesQuery.data?.pages),
    [propAfterSales, afterSalesQuery.data?.pages],
  );
  const products = useMemo(
    () => propProducts ?? flattenInfinitePages(inventoryQuery.data?.pages),
    [propProducts, inventoryQuery.data?.pages],
  );

  const hasMoreProducts =
    propHasMoreProducts ?? Boolean(inventoryQuery.hasNextPage);
  const loadingMoreProducts =
    propLoadingMoreProducts ?? inventoryQuery.isFetchingNextPage;
  const handleLoadMoreProducts = useMemo(() => {
    if (propOnLoadMoreProducts) return propOnLoadMoreProducts;
    if (propProducts === undefined && inventoryQuery.hasNextPage) {
      return () => {
        void inventoryQuery.fetchNextPage();
      };
    }
    return undefined;
  }, [propOnLoadMoreProducts, propProducts, inventoryQuery]);

  const handleRangeChange = useCallback(
    (days: TrendRange) => {
      const next: "7d" | "30d" = days === 30 ? "30d" : "7d";
      setInternalWindow(next);
      onWindowChange?.(next);
    },
    [onWindowChange],
  );

  const handleRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshError(null);
    const runRefetch = async (
      refetchFn: () => Promise<{ isError: boolean; error: unknown }>,
    ) => {
      const result = await refetchFn();
      if (result.isError && !isForbiddenQueryError(result.error)) {
        throw result.error ?? new Error("工作台数据刷新失败");
      }
    };
    try {
      const tasks: Array<Promise<unknown>> = [];
      if (onRefresh) {
        tasks.push(Promise.resolve().then(() => onRefresh()));
      }
      if (propSummary === undefined && canReadDashboard && effectiveMerchantId) {
        tasks.push(runRefetch(() => summaryQuery.refetch()));
      }
      if (
        propQualification === undefined &&
        Boolean(liveUserId) &&
        Boolean(effectiveMerchantId)
      ) {
        tasks.push(runRefetch(() => qualificationQuery.refetch()));
      }
      if (
        propMerchantInvoices === undefined &&
        Boolean(liveUserId) &&
        canManageInvoices &&
        Boolean(effectiveMerchantId)
      ) {
        tasks.push(runRefetch(() => merchantInvoicesQuery.refetch()));
      }
      if (propOrders === undefined && canOrders && effectiveMerchantId) {
        tasks.push(runRefetch(() => ordersQuery.refetch()));
      }
      if (
        propQuotes === undefined &&
        canQuotes &&
        clearanceEnabled &&
        effectiveMerchantId
      ) {
        tasks.push(runRefetch(() => quotesQuery.refetch()));
      }
      if (propAfterSales === undefined && canAfterSales && effectiveMerchantId) {
        tasks.push(runRefetch(() => afterSalesQuery.refetch()));
      }
      if (propProducts === undefined && canInventory && effectiveMerchantId) {
        tasks.push(runRefetch(() => inventoryQuery.refetch()));
      }
      const settled = await Promise.allSettled(tasks);
      const firstFailed = settled.find(
        (item): item is PromiseRejectedResult =>
          item.status === "rejected" && !isForbiddenQueryError(item.reason),
      );
      if (firstFailed) {
        const errorMessage = formatMerchantClientError(
          firstFailed.reason,
          "工作台刷新失败，请检查网络连接或稍后重试",
        );
        setRefreshError(errorMessage);
        onNotify?.(errorMessage, "warning");
        return;
      }
      setRefreshedAt(formatMerchantRefreshTime());
    } finally {
      setRefreshing(false);
    }
  }, [
    afterSalesQuery,
    canAfterSales,
    canInventory,
    canManageInvoices,
    canOrders,
    canQuotes,
    canReadDashboard,
    clearanceEnabled,
    effectiveMerchantId,
    inventoryQuery,
    liveUserId,
    merchantInvoicesQuery,
    onNotify,
    onRefresh,
    ordersQuery,
    propAfterSales,
    propMerchantInvoices,
    propOrders,
    propProducts,
    propQualification,
    propQuotes,
    propSummary,
    qualificationQuery,
    quotesQuery,
    refreshing,
    summaryQuery,
  ]);

  const viewModel = useMemo(
    () =>
      buildMerchantDashboardViewModel({
        products,
        orders,
        quotes,
        afterSales,
        summary,
        access,
        enabledScenes,
        summaryTransitioning,
        range,
        windowValue: effectiveWindow,
        hasMoreProducts,
        canLoadMoreProducts: Boolean(handleLoadMoreProducts),
      }),
    [
      access,
      afterSales,
      effectiveWindow,
      enabledScenes,
      handleLoadMoreProducts,
      hasMoreProducts,
      orders,
      products,
      quotes,
      range,
      summary,
      summaryTransitioning,
    ],
  );

  const queryError = [
    propSummaryError,
    summaryQuery.error,
    qualificationQuery.error,
    merchantInvoicesQuery.error,
    ordersQuery.error,
    quotesQuery.error,
    afterSalesQuery.error,
    inventoryQuery.error,
  ].find((err) => Boolean(err) && !isForbiddenQueryError(err));

  const alertErrorMessage =
    refreshError ??
    (queryError
      ? formatMerchantClientError(
          queryError,
          "请检查网络连接或点击重试",
        )
      : null);

  const initialSummaryLoading =
    loading ||
    (propSummary === undefined &&
      canReadDashboard &&
      Boolean(effectiveMerchantId) &&
      summaryQuery.isPending &&
      !summaryQuery.isPlaceholderData);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">工作台总览</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-dense text-ink-muted">
            <span>欢迎回来，{merchantName || userName || "商家伙伴"}</span>
            <span>·</span>
            <span>更新于 {refreshedAt}</span>
            <Button
              type="text"
              size="small"
              loading={refreshing}
              icon={<ReloadOutlined />}
              onClick={() => void handleRefresh()}
              aria-label="刷新工作台"
            >
              刷新
            </Button>
          </div>
        </div>
        <Tag color="default" variant="filled" className="m-0 px-3 py-1 text-dense">
          {viewModel.currentDate}
        </Tag>
      </div>

      <MerchantReadinessBanner qualification={qualification} />

      {Boolean(alertErrorMessage) && (
        <Alert
          type="warning"
          showIcon
          title={refreshError ? "刷新工作台数据失败" : "部分工作台看板统计读取异常"}
          description={alertErrorMessage}
          action={
            <Button
              size="small"
              loading={refreshing}
              onClick={() => void handleRefresh()}
            >
              重新加载
            </Button>
          }
        />
      )}

      {initialSummaryLoading ? (
        <div className="space-y-4">
          <Row gutter={[16, 16]}>
            {[0, 1, 2, 3].map((idx) => (
              <Col xs={24} sm={12} xl={6} key={idx}>
                <Card size="small" className="border-line shadow-card">
                  <Skeleton active paragraph={{ rows: 1 }} />
                </Card>
              </Col>
            ))}
          </Row>
          <Card className="border-line shadow-card">
            <Skeleton active paragraph={{ rows: 5 }} />
          </Card>
          <Row gutter={[16, 16]}>
            <Col xs={24} xl={12}>
              <Card className="border-line shadow-card">
                <Skeleton active paragraph={{ rows: 4 }} />
              </Card>
            </Col>
            <Col xs={24} md={12} xl={6}>
              <Card className="border-line shadow-card">
                <Skeleton active paragraph={{ rows: 4 }} />
              </Card>
            </Col>
            <Col xs={24} md={12} xl={6}>
              <Card className="border-line shadow-card">
                <Skeleton active paragraph={{ rows: 4 }} />
              </Card>
            </Col>
          </Row>
        </div>
      ) : (
        <>
          <MerchantDashboardTodoAndKpi
            pendingQuoteCount={viewModel.pendingQuoteCount}
            pendingAppointmentCount={viewModel.pendingAppointmentCount}
            pendingShipmentCount={viewModel.pendingShipmentCount}
            pendingFreightQuoteCount={viewModel.pendingFreightQuoteCount}
            pendingFreightConfirmCount={viewModel.pendingFreightConfirmCount}
            pendingAfterSalesCount={viewModel.pendingAfterSalesCount}
            clearanceEnabled={viewModel.clearanceEnabled}
            canQuotes={viewModel.canQuotes}
            canAppointments={viewModel.canAppointments}
            canOrders={viewModel.canOrders}
            canShipOrders={viewModel.canShipOrders}
            canAfterSales={viewModel.canAfterSales}
            showMoney={viewModel.showMoney}
            todaySales={viewModel.todaySales}
            windowSales={viewModel.windowSales}
            range={range}
            onNavigate={onNavigate}
          />
          <MerchantDashboardChartCard
            showMoney={viewModel.showMoney}
            range={range}
            transitioning={summaryTransitioning}
            onRangeChange={handleRangeChange}
            series={viewModel.series}
            xAxisLabels={viewModel.xAxisLabels}
            yAxisMaxLabel={viewModel.yAxisMaxLabel}
            yAxisMidLabel={viewModel.yAxisMidLabel}
            chart={viewModel.chart}
            distribution={viewModel.distribution}
          />
          {Boolean(effectiveMerchantId) &&
            (Boolean(qualification) || merchantInvoices.length > 0) && (
              <MerchantTaxAndInvoicePanel
                liveUserId={liveUserId}
                merchantId={effectiveMerchantId}
                qualification={qualification}
                invoices={merchantInvoices}
                invoicesLoading={
                  propMerchantInvoices === undefined &&
                  merchantInvoicesQuery.isPending
                }
                canEditShop={canEditShop}
                canManageInvoices={canManageInvoices}
                onNotify={onNotify}
              />
            )}
          <MerchantDashboardBottomPanels
            products={products}
            orders={orders}
            pendingQuotes={viewModel.pendingQuotes}
            pendingQuoteCount={viewModel.pendingQuoteCount}
            stockAlert={viewModel.stockAlert}
            clearanceEnabled={viewModel.clearanceEnabled}
            canOrders={viewModel.canOrders}
            canShipOrders={viewModel.canShipOrders}
            canQuotes={viewModel.canQuotes}
            canInventory={viewModel.canInventory}
            canAdjustInventory={viewModel.canAdjustInventory}
            ordersLoading={propOrders === undefined && ordersQuery.isPending}
            loadingMoreProducts={loadingMoreProducts}
            onLoadMoreProducts={handleLoadMoreProducts}
            onNavigate={onNavigate}
          />
        </>
      )}
    </div>
  );
}
