import { useEffect, useMemo, useState } from "react";
import { Alert, Button } from "antd";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  type AccessContext,
} from "../../domain/accessControl";
import type { PlatformOrderTab } from "../../domain/orderModel";
import { isForbiddenQueryError } from "../../queries/financeQueries";
import { usePlatformProductsQuery } from "../../queries/platform/platformCatalogQueries";
import { useSearchSeedAutoPageLoad } from "../../hooks/useSearchSeedAutoPageLoad";
import { usePlatformOrdersQuery } from "../../queries/platform/platformOrdersQueries";
import { flattenInfinitePages } from "../../queries/supplierQueries";
import type { Order, Product, SearchSeed, ToastMessage } from "../../types";
import { OrderDetailDrawer } from "./orders/OrderDetailDrawer";
import {
  buildOrdersSummary,
  exportOrderRows,
  filterOrders,
} from "./orders/ordersPageModel";
import { OrdersTableSection } from "./orders/OrdersTableSection";
import { OrdersToolbarSection } from "./orders/OrdersToolbarSection";
import { useOrdersDetailActions } from "./orders/useOrdersDetailActions";

export { exportOrderRows };

/** 订单监管 / 交易订单主页面（Ant Design v6 + TanStack Query 自主订阅） */
export function OrdersPage({
  orders: propOrders,
  products: propProducts,
  isPlatform = true,
  liveUserId,
  access = ANONYMOUS_ACCESS,
  searchSeed,
  hasMoreOrders: propHasMore,
  loadingMoreOrders: propLoadingMore,
  onLoadMoreOrders,
  onOrderRefreshed,
  onNotify,
}: {
  orders?: Order[];
  products?: Product[];
  isPlatform?: boolean;
  liveUserId?: string;
  access?: AccessContext;
  merchantName?: string;
  searchSeed?: SearchSeed | null;
  hasMoreOrders?: boolean;
  loadingMoreOrders?: boolean;
  onLoadMoreOrders?: () => void;
  onOrderRefreshed?: (order: Order) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState<PlatformOrderTab>("ALL");
  const [query, setQuery] = useState("");
  const [scene, setScene] = useState("全部板块");
  const [dateRange, setDateRange] = useState<[string, string] | null>(null);

  const isAutonomous = propOrders === undefined;
  const canReadOrders = canReadWorkspaceResource(access, "orders");
  const canReadProducts = canReadWorkspaceResource(access, "products");
  const canReadInventory = canReadWorkspaceResource(access, "inventory");

  const trimmedQuery = query.trim();
  const serverPhoneFilter = /^1[3-9]\d{9}$/.test(trimmedQuery)
    ? trimmedQuery
    : undefined;

  const ordersQuery = usePlatformOrdersQuery(liveUserId, {
    enabled: isAutonomous && canReadOrders,
    phone: serverPhoneFilter,
  });
  const productsQuery = usePlatformProductsQuery(liveUserId, {
    enabled: propProducts === undefined && isAutonomous && canReadProducts,
    canReadInventory,
  });

  const orders = useMemo(
    () => propOrders ?? flattenInfinitePages(ordersQuery.data?.pages),
    [propOrders, ordersQuery.data?.pages],
  );
  const products = useMemo(
    () => propProducts ?? flattenInfinitePages(productsQuery.data?.pages),
    [propProducts, productsQuery.data?.pages],
  );

  useEffect(() => {
    if (searchSeed?.section === "orders") {
      setQuery(searchSeed.keyword);
      setTab("ALL");
      setScene("全部板块");
      setDateRange(null);
    }
  }, [searchSeed]);

  const visible = useMemo(() => {
    const baseFiltered = filterOrders(orders, {
      tab,
      scene,
      query: isAutonomous && serverPhoneFilter ? "" : query,
    });
    if (!dateRange) return baseFiltered;
    const [startDay, endDay] = dateRange;
    return baseFiltered.filter((order) => {
      const orderDay = order.createdAt.split(" ")[0] ?? "";
      if (!orderDay || !/^\d{4}-\d{2}-\d{2}$/.test(orderDay)) return true;
      return orderDay >= startDay && orderDay <= endDay;
    });
  }, [orders, tab, scene, query, dateRange, isAutonomous, serverPhoneFilter]);

  const summary = useMemo(() => buildOrdersSummary(orders), [orders]);

  const {
    detailOrder,
    refreshingDetail,
    setDetailOrder,
    handleRefreshDetailOrder,
    resolveThumbProduct,
  } = useOrdersDetailActions({
    visible,
    products,
    liveUserId,
    onOrderRefreshed,
    onNotify,
  });

  const hasMoreOrders = isAutonomous
    ? Boolean(ordersQuery.hasNextPage)
    : Boolean(propHasMore);
  const loadingMoreOrders = isAutonomous
    ? ordersQuery.isFetchingNextPage
    : Boolean(propLoadingMore);
  const handleLoadMore = isAutonomous
    ? () => void ordersQuery.fetchNextPage()
    : onLoadMoreOrders;

  const {
    loading: autoSearchingOrders,
    reachedPageLimit: autoSearchLimitReached,
    maxPages: autoSearchMaxPages,
  } = useSearchSeedAutoPageLoad({
    activeSeed:
      isAutonomous && !serverPhoneFilter && searchSeed?.section === "orders"
        ? searchSeed
        : null,
    currentQuery: query,
    matchedCount: visible.length,
    initialLoaded: !ordersQuery.isPending,
    hasNextPage: Boolean(ordersQuery.hasNextPage),
    isFetchingNextPage: ordersQuery.isFetchingNextPage,
    isError: ordersQuery.isError,
    fetchNextPage: ordersQuery.fetchNextPage,
  });

  const loadError =
    isAutonomous &&
    ordersQuery.error &&
    !isForbiddenQueryError(ordersQuery.error)
      ? ordersQuery.error
      : null;

  return (
    <div className="space-y-4">
      {Boolean(loadError) && (
        <Alert
          type="error"
          showIcon
          title="平台订单列表读取失败"
          description={
            loadError instanceof Error ? loadError.message : "请稍后重试"
          }
          action={
            <Button size="small" onClick={() => void ordersQuery.refetch()}>
              重新加载
            </Button>
          }
        />
      )}

      {autoSearchLimitReached && (
        <Alert
          type="info"
          showIcon
          title={`已自动检索前 ${autoSearchMaxPages} 页仍未命中，仍有更多订单可继续加载`}
          action={
            <Button
              size="small"
              loading={loadingMoreOrders}
              onClick={() => void handleLoadMore?.()}
            >
              继续加载
            </Button>
          }
        />
      )}

      <OrdersToolbarSection
        isPlatform={isPlatform}
        visibleCount={visible.length}
        summary={summary}
        onExportCsv={() => exportOrderRows(visible)}
      />

      <OrdersTableSection
        visible={visible}
        tab={tab}
        tabCounts={summary.tabCounts}
        query={query}
        scene={scene}
        dateRange={dateRange}
        loading={(isAutonomous && ordersQuery.isPending) || autoSearchingOrders}
        hasMoreOrders={hasMoreOrders}
        loadingMoreOrders={loadingMoreOrders}
        resolveThumbProduct={resolveThumbProduct}
        onTabChange={setTab}
        onQueryChange={setQuery}
        onSceneChange={setScene}
        onDateRangeChange={setDateRange}
        onOpenDetail={setDetailOrder}
        onLoadMoreOrders={handleLoadMore}
      />

      <OrderDetailDrawer
        detailOrder={detailOrder}
        refreshingDetail={refreshingDetail}
        resolveThumbProduct={resolveThumbProduct}
        onRefresh={handleRefreshDetailOrder}
        onNotify={onNotify}
        onClose={() => setDetailOrder(null)}
      />
    </div>
  );
}
