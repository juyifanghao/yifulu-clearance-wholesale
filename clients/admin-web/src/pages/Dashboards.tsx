import { useCallback, useMemo, useState } from "react";
import {
  ArrowRightOutlined,
  ReloadOutlined,
  ShopOutlined,
} from "@ant-design/icons";
import { Alert, Button, Card, Empty, Segmented, Space, Statistic, Tag } from "antd";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  canSeeSection,
  type AccessContext,
} from "../domain/accessControl";
import { formatMoneyFromCents } from "../domain/money";
import {
  isClearanceSceneEnabled,
  isWholesaleSceneEnabled,
} from "../domain/navigation";
import {
  buildPlatformDashboardViewModel,
  type PlatformDashboardWindow,
} from "../domain/platformDashboardModel";
import { isForbiddenQueryError } from "../queries/financeQueries";
import {
  usePlatformCategoriesQuery,
  usePlatformProductsQuery,
} from "../queries/platform/platformCatalogQueries";
import { usePlatformDashboardSummaryQuery } from "../queries/platform/platformDashboardQueries";
import { usePlatformOrdersQuery } from "../queries/platform/platformOrdersQueries";
import { flattenInfinitePages } from "../queries/supplierQueries";
import type {
  AfterSalesItem,
  DashboardSummary,
  MarketScene,
  Merchant,
  Order,
  PlatformSection,
  Product,
} from "../types";
import { classifyQueryError } from "../utils/queryError";
import { money } from "../utils/format";
import { dashboardSales } from "./dashboardSales";
import { OrderMiniTable } from "./dashboards/OrderMiniTable";
import { PlatformComboChart } from "./dashboards/PlatformComboChart";
import {
  PlatformCatalogPanel,
  PlatformStatCardsGrid,
  PlatformTodoPanel,
} from "./dashboards/PlatformDashboardPanels";

export { OrderMiniTable };

export interface PlatformDashboardProps {
  products?: Product[];
  orders?: Order[];
  merchants?: Merchant[];
  afterSales?: AfterSalesItem[];
  summary?: DashboardSummary | null;
  liveUserId?: string;
  access?: AccessContext;
  enabledScenes?: readonly MarketScene[];
  windowValue?: PlatformDashboardWindow;
  onWindowChange?: (next: PlatformDashboardWindow) => void;
  onNavigate: (section: PlatformSection) => void;
}

/**
 * 平台经营概览看板（Ant Design v6 Card + Statistic + Segmented + TanStack Query 自主订阅）：
 * 100% 保留 `dashboardSales.ts` 滚动窗口算法与岗位权限诚实裁剪语义。
 */
export function PlatformDashboard({
  products: propProducts,
  orders: propOrders,
  merchants: propMerchants,
  afterSales: propAfterSales,
  summary: propSummary,
  liveUserId,
  access = ANONYMOUS_ACCESS,
  enabledScenes,
  windowValue = "7d",
  onWindowChange,
  onNavigate,
}: PlatformDashboardProps) {
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const canReadDashboard = canReadWorkspaceResource(access, "dashboard");
  const canOrdersSection = canSeeSection("platform", "orders", access);
  const canCatalog =
    (isClearanceSceneEnabled(enabledScenes) &&
      canSeeSection("platform", "clearance", access)) ||
    (isWholesaleSceneEnabled(enabledScenes) &&
      canSeeSection("platform", "wholesale", access));
  const canReadInventory = canReadWorkspaceResource(access, "inventory");

  const summaryQuery = usePlatformDashboardSummaryQuery(
    liveUserId,
    windowValue,
    propSummary === undefined && canReadDashboard,
  );
  const ordersQuery = usePlatformOrdersQuery(liveUserId, {
    enabled: propOrders === undefined && canOrdersSection,
  });
  const productsQuery = usePlatformProductsQuery(liveUserId, {
    enabled: propProducts === undefined && canCatalog,
    canReadInventory,
  });
  const categoriesQuery = usePlatformCategoriesQuery(
    liveUserId,
    Boolean(liveUserId) && canCatalog,
  );

  const summary =
    propSummary !== undefined ? propSummary : (summaryQuery.data ?? null);
  const summaryTransitioning =
    propSummary === undefined &&
    Boolean(summaryQuery.isPlaceholderData && summaryQuery.isFetching);
  const orders = useMemo(
    () => propOrders ?? flattenInfinitePages(ordersQuery.data?.pages),
    [propOrders, ordersQuery.data?.pages],
  );
  const products = useMemo(
    () => propProducts ?? flattenInfinitePages(productsQuery.data?.pages),
    [propProducts, productsQuery.data?.pages],
  );
  const categoryLabels = useMemo(() => {
    if (!categoriesQuery.data || categoriesQuery.data.length === 0) {
      return undefined;
    }
    const map = new Map<string, string>();
    for (const item of categoriesQuery.data) {
      const code = item.code?.trim().toUpperCase();
      const name = item.name?.trim();
      if (code && name) map.set(code, name);
    }
    return map;
  }, [categoriesQuery.data]);

  const vm = useMemo(
    () =>
      buildPlatformDashboardViewModel({
        products,
        orders,
        merchants: propMerchants,
        afterSales: propAfterSales,
        summary,
        categoryLabels,
        access,
        enabledScenes,
        summaryTransitioning,
        windowValue,
      }),
    [
      products,
      orders,
      propMerchants,
      propAfterSales,
      summary,
      categoryLabels,
      access,
      enabledScenes,
      summaryTransitioning,
      windowValue,
    ],
  );

  const effectiveSeriesWindow: PlatformDashboardWindow =
    summary?.window === "30d"
      ? "30d"
      : summary?.window === "7d"
        ? "7d"
        : windowValue;
  const days = effectiveSeriesWindow === "30d" ? 30 : 7;
  const series = useMemo(() => dashboardSales(summary, days), [summary, days]);

  const handleRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshError(null);
    const runRefetch = async (
      refetchFn: () => Promise<{ isError: boolean; error: unknown }>,
    ) => {
      const result = await refetchFn();
      if (result.isError && !isForbiddenQueryError(result.error)) {
        throw result.error ?? new Error("平台看板刷新失败");
      }
    };
    try {
      const tasks: Array<Promise<unknown>> = [];
      if (propSummary === undefined && canReadDashboard) {
        tasks.push(runRefetch(() => summaryQuery.refetch()));
      }
      if (propOrders === undefined && canOrdersSection) {
        tasks.push(runRefetch(() => ordersQuery.refetch()));
      }
      if (propProducts === undefined && canCatalog) {
        tasks.push(runRefetch(() => productsQuery.refetch()));
      }
      const settled = await Promise.allSettled(tasks);
      const firstFailed = settled.find(
        (item): item is PromiseRejectedResult =>
          item.status === "rejected" && !isForbiddenQueryError(item.reason),
      );
      if (firstFailed) {
        setRefreshError(
          classifyQueryError(
            firstFailed.reason,
            "刷新经营概览失败，请检查网络连接或稍后重试",
          ).message,
        );
      }
    } finally {
      setRefreshing(false);
    }
  }, [
    canCatalog,
    canOrdersSection,
    canReadDashboard,
    ordersQuery,
    productsQuery,
    propOrders,
    propProducts,
    propSummary,
    refreshing,
    summaryQuery,
  ]);

  const queryError = [
    summaryQuery.error,
    ordersQuery.error,
    productsQuery.error,
  ].find((err) => Boolean(err) && !isForbiddenQueryError(err));

  const alertErrorMessage =
    refreshError ??
    (queryError
      ? classifyQueryError(queryError, "请检查网络连接或点击重试").message
      : null);

  const ordersQueryError =
    propOrders === undefined &&
    ordersQuery.isError &&
    !isForbiddenQueryError(ordersQuery.error)
      ? "最新订单读取失败，请点击重新加载"
      : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">经营概览</h1>
          <p className="mt-0.5 mb-0 text-dense text-ink-muted">
            实时聚合平台交易趋势、准入提审队列与重点类目分布
          </p>
        </div>
        <Space>
          <Button
            icon={<ReloadOutlined />}
            loading={refreshing}
            onClick={() => void handleRefresh()}
            aria-label="刷新经营概览"
          >
            刷新
          </Button>
          {vm.canMerchants && (
            <Button
              type="primary"
              icon={<ShopOutlined />}
              onClick={() => onNavigate("merchants")}
            >
              入驻商家管理
            </Button>
          )}
        </Space>
      </div>

      {Boolean(alertErrorMessage) && (
        <Alert
          type="warning"
          showIcon
          title={refreshError ? "刷新经营概览失败" : "部分看板统计读取异常"}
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

      <PlatformStatCardsGrid statCards={vm.statCards} onNavigate={onNavigate} />

      <div
        className={
          vm.showMoney
            ? "grid grid-cols-1 gap-4 xl:grid-cols-3"
            : "grid grid-cols-1 gap-4"
        }
      >
        {vm.showMoney && (
          <Card
            title="交易额与订单趋势"
            className="border-line shadow-card xl:col-span-2"
            extra={
              <div className="flex items-center gap-2">
                {summaryTransitioning && (
                  <Tag color="processing" variant="filled" className="m-0 text-2xs">
                    更新中…
                  </Tag>
                )}
                <Segmented<"7d" | "30d">
                  size="small"
                  value={windowValue}
                  disabled={!onWindowChange}
                  options={[
                    { label: "近 7 天", value: "7d" },
                    { label: "近 30 天", value: "30d" },
                  ]}
                  onChange={(val) => onWindowChange?.(val)}
                />
              </div>
            }
          >
            <div className={summaryTransitioning ? "opacity-70 transition-opacity" : "transition-opacity"}>
            <div className="mb-4 grid grid-cols-1 gap-4 rounded-lg border border-line bg-canvas-subtle p-3.5 sm:grid-cols-2">
              <Statistic
                title={<span className="text-dense text-ink-muted">成交额</span>}
                value={money(vm.paidAmount)}
                suffix={
                  <span className="ml-1.5 text-dense font-normal text-ink-muted">
                    {vm.paidOrdersCount ?? 0} 笔成交
                  </span>
                }
              />
              <Statistic
                title={
                  <span className="text-dense text-ink-muted">已退款金额</span>
                }
                value={formatMoneyFromCents(vm.refundedCents)}
                suffix={
                  <span className="ml-1.5 text-dense font-normal text-ink-muted">
                    {windowValue === "30d" ? "近 30 天汇总" : "近 7 天汇总"}
                  </span>
                }
              />
            </div>
            <PlatformComboChart series={series} windowValue={effectiveSeriesWindow} />
            </div>
          </Card>
        )}

        <PlatformTodoPanel
          todoHeaderAction={vm.todoHeaderAction}
          todoItems={vm.todoItems}
          onNavigate={onNavigate}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card
          title="最新订单"
          className="border-line shadow-card xl:col-span-2"
          extra={
            vm.canOrdersSection ? (
              <Button
                type="link"
                size="small"
                onClick={() => onNavigate("orders")}
              >
                全部订单 <ArrowRightOutlined />
              </Button>
            ) : null
          }
        >
          {vm.canOrdersSection ? (
            <OrderMiniTable
              orders={orders.slice(0, 5)}
              products={products}
              loading={propOrders === undefined && ordersQuery.isPending}
              error={ordersQueryError}
              onRetry={() => void ordersQuery.refetch()}
            />
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="当前岗位暂无订单明细查看权限"
            />
          )}
        </Card>

        <PlatformCatalogPanel
          catalogPanel={vm.catalogPanel}
          onNavigate={onNavigate}
        />
      </div>
    </div>
  );
}
