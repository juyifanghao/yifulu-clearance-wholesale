import { useEffect, useMemo, useState } from "react";
import type { PlatformOrderTab } from "../../domain/orderModel";
import { api } from "../../services/api";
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

/** 订单监管 / 交易订单主页面（瘦入口协调组件） */
export function OrdersPage({
  orders,
  products = [],
  isPlatform,
  searchSeed,
  hasMoreOrders = false,
  loadingMoreOrders = false,
  onLoadMoreOrders,
  onOrderRefreshed,
  onNotify,
}: {
  orders: Order[];
  products?: Product[];
  isPlatform: boolean;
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

  useEffect(() => {
    if (searchSeed?.section === "orders") {
      setQuery(searchSeed.keyword);
      setTab("ALL");
    }
  }, [searchSeed]);

  const visible = useMemo(
    () => filterOrders(orders, { tab, scene, query }),
    [orders, tab, scene, query],
  );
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
    onOrderRefreshed,
    onNotify,
  });

  return (
    <div className="list-page">
      <OrdersToolbarSection
        isPlatform={isPlatform}
        visibleCount={visible.length}
        summary={summary}
        query={query}
        scene={scene}
        onQueryChange={setQuery}
        onSceneChange={setScene}
        onExportCsv={() => exportOrderRows(visible)}
      />
      <OrdersTableSection
        visible={visible}
        tab={tab}
        tabCounts={summary.tabCounts}
        hasMoreOrders={hasMoreOrders}
        loadingMoreOrders={loadingMoreOrders}
        resolveThumbProduct={resolveThumbProduct}
        onTabChange={setTab}
        onOpenDetail={setDetailOrder}
        onLoadMoreOrders={onLoadMoreOrders}
      />
      <OrderDetailDrawer
        detailOrder={detailOrder}
        isLive={api.isLive()}
        refreshingDetail={refreshingDetail}
        resolveThumbProduct={resolveThumbProduct}
        onRefresh={handleRefreshDetailOrder}
        onClose={() => setDetailOrder(null)}
      />
    </div>
  );
}
