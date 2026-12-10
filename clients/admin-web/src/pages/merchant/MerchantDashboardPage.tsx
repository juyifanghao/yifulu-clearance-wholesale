import { useCallback, useEffect, useMemo, useState } from "react";
import { ReloadOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Col, Row, Skeleton, Tag } from "antd";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  canSeeSection,
  type AccessContext,
} from "../../domain/accessControl";
import {
  flattenInfinitePages,
  flattenMerchantWholesalePages,
  isForbiddenQueryError,
  useMerchantAfterSalesSummaryQuery,
  useMerchantDashboardSummaryQuery,
  useMerchantOrdersQuery,
  useMerchantQuotesQuery,
  useMerchantWholesaleCatalogQuery,
} from "../../queries/merchantQueries";
import type {
  AfterSalesItem,
  DashboardSummary,
  Order,
  Product,
  Quote,
  Section,
} from "../../types";
import {
  buildMerchantDashboardViewModel,
  formatMerchantRefreshTime,
  type TrendRange,
} from "./dashboard/merchantDashboardModel";
import { MerchantDashboardBottomPanels } from "./dashboard/MerchantDashboardBottomPanels";
import { MerchantDashboardChartCard } from "./dashboard/MerchantDashboardChartCard";
import { MerchantDashboardTodoAndKpi } from "./dashboard/MerchantDashboardTodoAndKpi";

export interface MerchantDashboardPageProps {
  liveUserId?: string;
  merchantId?: string;
  products?: Product[];
  orders?: Order[];
  quotes?: Quote[];
  afterSales?: AfterSalesItem[];
  summary?: DashboardSummary | null;
  access?: AccessContext;
  userName?: string;
  merchantName?: string;
  loading?: boolean;
  hasMoreProducts?: boolean;
  loadingMoreProducts?: boolean;
  onLoadMoreProducts?: () => void;
  windowValue?: "7d" | "30d";
  onWindowChange?: (next: "7d" | "30d") => void;
  onRefresh?: () => Promise<void> | void;
  onNavigate: (section: Section) => void;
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
  access = ANONYMOUS_ACCESS,
  userName,
  merchantName,
  loading = false,
  hasMoreProducts: propHasMoreProducts,
  loadingMoreProducts: propLoadingMoreProducts,
  onLoadMoreProducts: propOnLoadMoreProducts,
  windowValue: propWindowValue,
  onWindowChange,
  onRefresh,
  onNavigate,
}: MerchantDashboardPageProps) {
  const [internalWindow, setInternalWindow] = useState<"7d" | "30d">(
    propWindowValue ?? "7d",
  );
  const [refreshedAt, setRefreshedAt] = useState<string>(() =>
    formatMerchantRefreshTime(),
  );

  useEffect(() => {
    if (propWindowValue) {
      setInternalWindow(propWindowValue);
    }
  }, [propWindowValue]);

  const effectiveWindow: "7d" | "30d" = propWindowValue ?? internalWindow;
  const range: TrendRange = effectiveWindow === "30d" ? 30 : 7;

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

  const summaryQuery = useMerchantDashboardSummaryQuery(
    liveUserId,
    effectiveMerchantId,
    effectiveWindow,
    propSummary === undefined && canReadDashboard && Boolean(effectiveMerchantId),
  );
  const ordersQuery = useMerchantOrdersQuery(liveUserId, effectiveMerchantId, {
    enabled:
      propOrders === undefined && canOrders && Boolean(effectiveMerchantId),
    merchantName,
  });
  const quotesQuery = useMerchantQuotesQuery(
    liveUserId,
    effectiveMerchantId,
    propQuotes === undefined && canQuotes && Boolean(effectiveMerchantId),
  );
  const afterSalesQuery = useMerchantAfterSalesSummaryQuery(
    liveUserId,
    effectiveMerchantId,
    propAfterSales === undefined &&
      canAfterSales &&
      Boolean(effectiveMerchantId),
  );
  const wholesaleQuery = useMerchantWholesaleCatalogQuery(
    liveUserId,
    effectiveMerchantId,
    {
      enabled:
        propProducts === undefined &&
        canInventory &&
        Boolean(effectiveMerchantId),
      canReadInventory: canInventory,
      fallbackMerchantName: merchantName,
    },
  );

  const summary =
    propSummary !== undefined ? propSummary : (summaryQuery.data ?? null);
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
    () =>
      propProducts ??
      flattenMerchantWholesalePages(wholesaleQuery.data?.pages).items,
    [propProducts, wholesaleQuery.data?.pages],
  );

  const hasMoreProducts =
    propHasMoreProducts ?? Boolean(wholesaleQuery.hasNextPage);
  const loadingMoreProducts =
    propLoadingMoreProducts ?? wholesaleQuery.isFetchingNextPage;
  const handleLoadMoreProducts = useMemo(() => {
    if (propOnLoadMoreProducts) return propOnLoadMoreProducts;
    if (propProducts === undefined && wholesaleQuery.hasNextPage) {
      return () => {
        void wholesaleQuery.fetchNextPage();
      };
    }
    return undefined;
  }, [propOnLoadMoreProducts, propProducts, wholesaleQuery]);

  const handleRangeChange = useCallback(
    (days: TrendRange) => {
      const next: "7d" | "30d" = days === 30 ? "30d" : "7d";
      setInternalWindow(next);
      onWindowChange?.(next);
    },
    [onWindowChange],
  );

  const handleRefresh = useCallback(() => {
    setRefreshedAt(formatMerchantRefreshTime());
    void onRefresh?.();
    if (propSummary === undefined && canReadDashboard && effectiveMerchantId) {
      void summaryQuery.refetch();
    }
    if (propOrders === undefined && canOrders && effectiveMerchantId) {
      void ordersQuery.refetch();
    }
    if (propQuotes === undefined && canQuotes && effectiveMerchantId) {
      void quotesQuery.refetch();
    }
    if (propAfterSales === undefined && canAfterSales && effectiveMerchantId) {
      void afterSalesQuery.refetch();
    }
    if (propProducts === undefined && canInventory && effectiveMerchantId) {
      void wholesaleQuery.refetch();
    }
  }, [
    afterSalesQuery,
    canAfterSales,
    canInventory,
    canOrders,
    canQuotes,
    canReadDashboard,
    effectiveMerchantId,
    onRefresh,
    ordersQuery,
    propAfterSales,
    propOrders,
    propProducts,
    propQuotes,
    propSummary,
    quotesQuery,
    summaryQuery,
    wholesaleQuery,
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
        range,
        windowValue: effectiveWindow,
        hasMoreProducts,
        canLoadMoreProducts: Boolean(handleLoadMoreProducts),
      }),
    [
      access,
      afterSales,
      effectiveWindow,
      handleLoadMoreProducts,
      hasMoreProducts,
      orders,
      products,
      quotes,
      range,
      summary,
    ],
  );

  const queryError = [
    summaryQuery.error,
    ordersQuery.error,
    quotesQuery.error,
    afterSalesQuery.error,
    wholesaleQuery.error,
  ].find((err) => Boolean(err) && !isForbiddenQueryError(err));

  const initialSummaryLoading =
    loading ||
    (propSummary === undefined &&
      canReadDashboard &&
      Boolean(effectiveMerchantId) &&
      summaryQuery.isPending);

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
              icon={<ReloadOutlined />}
              onClick={handleRefresh}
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

      {Boolean(queryError) && (
        <Alert
          type="warning"
          showIcon
          title="部分工作台看板统计读取异常"
          description={
            queryError instanceof Error
              ? queryError.message
              : "请检查网络连接或点击重试"
          }
          action={
            <Button size="small" onClick={handleRefresh}>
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
            pendingShipmentCount={viewModel.pendingShipmentCount}
            pendingAfterSalesCount={viewModel.pendingAfterSalesCount}
            canQuotes={viewModel.canQuotes}
            canOrders={viewModel.canOrders}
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
            onRangeChange={handleRangeChange}
            series={viewModel.series}
            xAxisLabels={viewModel.xAxisLabels}
            yAxisMaxLabel={viewModel.yAxisMaxLabel}
            yAxisMidLabel={viewModel.yAxisMidLabel}
            chart={viewModel.chart}
            distribution={viewModel.distribution}
          />
          <MerchantDashboardBottomPanels
            products={products}
            orders={orders}
            pendingQuotes={viewModel.pendingQuotes}
            pendingQuoteCount={viewModel.pendingQuoteCount}
            stockAlert={viewModel.stockAlert}
            canOrders={viewModel.canOrders}
            canQuotes={viewModel.canQuotes}
            canInventory={viewModel.canInventory}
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
