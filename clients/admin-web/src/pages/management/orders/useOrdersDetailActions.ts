import { useEffect, useState } from "react";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import { platformQueryKeys } from "../../../queries/platform/platformDashboardQueries";
import { fetchPlatformOrderDetail } from "../../../queries/platform/platformOrdersQueries";
import { api } from "../../../services/api";
import type { Order, OrderLineItem, Product, ToastMessage } from "../../../types";
import {
  buildOrderThumbProduct,
  collectPendingOrderMediaTasks,
} from "./ordersPageModel";

export interface UseOrdersDetailActionsOptions {
  visible: Order[];
  products: Product[];
  liveUserId?: string;
  onOrderRefreshed?: (order: Order) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}

export interface OrdersDetailActionsState {
  detailOrder: Order | null;
  refreshingDetail: boolean;
  setDetailOrder: (order: Order | null) => void;
  handleRefreshDetailOrder: () => Promise<void>;
  resolveThumbProduct: (order: Order, line?: OrderLineItem) => Product;
}

/** 封装订单详情抽屉状态、Query 缓存失效同步与缩略图凭证懒加载 */
export function useOrdersDetailActions({
  visible,
  products,
  liveUserId,
  onOrderRefreshed,
  onNotify,
}: UseOrdersDetailActionsOptions): OrdersDetailActionsState {
  const queryClient = useAppQueryClient();
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);
  const [refreshingDetail, setRefreshingDetail] = useState(false);
  const [lazyMediaUrls, setLazyMediaUrls] = useState<Record<string, string>>(
    {},
  );

  useEffect(() => {
    let cancelled = false;
    const queue = collectPendingOrderMediaTasks({
      visible,
      detailOrder,
      products,
      lazyMediaUrls,
      getCachedOrderMediaUrl: (orderId, evidenceId) =>
        api.getCachedOrderMediaUrl(orderId, evidenceId),
    });
    if (queue.length === 0) return;

    const runWorkers = async () => {
      let cursor = 0;
      const worker = async () => {
        while (!cancelled && cursor < queue.length) {
          const item = queue[cursor];
          cursor += 1;
          const url = await api.fetchOrderMediaObjectUrl(
            item.orderId,
            item.evidenceId,
          );
          if (!cancelled && url) {
            const key = `${item.orderId}:${item.evidenceId}`;
            setLazyMediaUrls((prev) =>
              prev[key] === url ? prev : { ...prev, [key]: url },
            );
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(4, queue.length) }, () => worker()),
      );
    };
    void runWorkers();
    return () => {
      cancelled = true;
    };
  }, [visible, detailOrder, products, lazyMediaUrls]);

  const handleRefreshDetailOrder = async () => {
    if (!detailOrder || refreshingDetail) return;
    setRefreshingDetail(true);
    try {
      const fresh = await fetchPlatformOrderDetail(detailOrder.id, products);
      setDetailOrder(fresh);
      onOrderRefreshed?.(fresh);
      await queryClient.invalidateQueries({
        queryKey: platformQueryKeys.ordersPrefix(liveUserId),
      });
      onNotify?.("订单最新履约与资金状态已同步", "info");
    } catch (cause) {
      onNotify?.(
        cause instanceof Error ? cause.message : "刷新订单状态失败",
        "warning",
      );
    } finally {
      setRefreshingDetail(false);
    }
  };

  const resolveThumbProduct = (order: Order, line?: OrderLineItem): Product =>
    buildOrderThumbProduct({
      order,
      products,
      lazyMediaUrls,
      getCachedOrderMediaUrl: (orderId, evidenceId) =>
        api.getCachedOrderMediaUrl(orderId, evidenceId),
      line,
    });

  return {
    detailOrder,
    refreshingDetail,
    setDetailOrder,
    handleRefreshDetailOrder,
    resolveThumbProduct,
  };
}
