import { useEffect, useRef, useState } from "react";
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
  const mountedRef = useRef(true);
  const inFlightRef = useRef<Set<string>>(new Set());
  const failedKeysRef = useRef<Set<string>>(new Set());
  const resolvedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const skipKeys = new Set<string>([
      ...inFlightRef.current,
      ...failedKeysRef.current,
      ...resolvedKeysRef.current,
    ]);
    const queue = collectPendingOrderMediaTasks({
      visible,
      detailOrder,
      products,
      lazyMediaUrls: {},
      skipKeys,
      getCachedOrderMediaUrl: (orderId, evidenceId) =>
        api.getCachedOrderMediaUrl(orderId, evidenceId),
    });
    if (queue.length === 0) return;

    for (const item of queue) {
      inFlightRef.current.add(`${item.orderId}:${item.evidenceId}`);
    }

    const runWorkers = async () => {
      let cursor = 0;
      const worker = async () => {
        while (mountedRef.current && cursor < queue.length) {
          const item = queue[cursor];
          cursor += 1;
          const key = `${item.orderId}:${item.evidenceId}`;
          try {
            const url = await api.fetchOrderMediaObjectUrl(
              item.orderId,
              item.evidenceId,
            );
            if (url) {
              resolvedKeysRef.current.add(key);
              if (mountedRef.current) {
                setLazyMediaUrls((prev) =>
                  prev[key] === url ? prev : { ...prev, [key]: url },
                );
              }
            } else {
              failedKeysRef.current.add(key);
            }
          } catch {
            failedKeysRef.current.add(key);
          } finally {
            inFlightRef.current.delete(key);
          }
        }
        // 若卸载提前中断，释放未开始任务的 inFlight 标记以便下次重挂可重试
        while (cursor < queue.length) {
          const item = queue[cursor];
          cursor += 1;
          inFlightRef.current.delete(`${item.orderId}:${item.evidenceId}`);
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(4, queue.length) }, () => worker()),
      );
    };
    void runWorkers();
  }, [visible, detailOrder, products]);

  const handleRefreshDetailOrder = async () => {
    if (!detailOrder || refreshingDetail) return;
    setRefreshingDetail(true);
    try {
      const fresh = await fetchPlatformOrderDetail(detailOrder.id, products);
      const orderPrefix = `${detailOrder.id}:`;
      for (const key of failedKeysRef.current) {
        if (key.startsWith(orderPrefix)) {
          failedKeysRef.current.delete(key);
        }
      }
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
