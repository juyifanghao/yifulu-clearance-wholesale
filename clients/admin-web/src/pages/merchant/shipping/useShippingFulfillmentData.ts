import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isWechatShippingAbnormal } from "../../../constants/domainLabels";
import { isOrderAwaitingFreight } from "../../../domain/orderModel";
import {
  flattenInfinitePages,
  useMerchantOrdersQuery,
  useMerchantReadyPickupShipmentsQuery,
  useMerchantRuntimeHealthQuery,
  useMerchantShipmentsQuery,
  useMerchantWechatShippingQuery,
  type MerchantShipment,
} from "../../../queries/merchantQueries";
import type { Order, ToastMessage } from "../../../types";
import { classifyQueryError } from "../../../utils/queryError";
import {
  buildShipmentsByOrderMap,
  buildWechatSyncMaps,
  computeShippingCounts,
  isShippingOrderAfterSalesBlocked,
  mergeActiveWarehouseOrders,
} from "./shippingPageModel";

export interface UseShippingFulfillmentDataOptions {
  liveUserId?: string;
  effectiveMerchantId: string;
  merchantName?: string;
  initialOrders: Order[];
  canReadOrders: boolean;
  serverPhoneFilter?: string;
  propLoading: boolean;
  onOrderChange?: (order: Order) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function useShippingFulfillmentData({
  liveUserId,
  effectiveMerchantId,
  merchantName,
  initialOrders,
  canReadOrders,
  serverPhoneFilter,
  propLoading,
  onOrderChange,
  onNotify,
}: UseShippingFulfillmentDataOptions) {
  const [refreshing, setRefreshing] = useState(false);
  const [localUpdatedOrders, setLocalUpdatedOrders] = useState<
    Array<{
      order: Order;
      queryData: unknown;
      queryUpdatedAt: number;
    }>
  >([]);

  const ordersQuery = useMerchantOrdersQuery(liveUserId, effectiveMerchantId, {
    merchantName: merchantName || initialOrders[0]?.merchant,
    phone: serverPhoneFilter,
    enabled: Boolean(effectiveMerchantId && canReadOrders),
  });
  const shipmentsQuery = useMerchantShipmentsQuery(
    liveUserId,
    effectiveMerchantId,
    Boolean(effectiveMerchantId && canReadOrders),
  );
  const readyPickupShipmentsQuery = useMerchantReadyPickupShipmentsQuery(
    liveUserId,
    effectiveMerchantId,
    Boolean(
      effectiveMerchantId && canReadOrders && shipmentsQuery.hasNextPage,
    ),
  );
  const wechatShippingQuery = useMerchantWechatShippingQuery(
    liveUserId,
    effectiveMerchantId,
    Boolean(effectiveMerchantId && canReadOrders),
  );
  const healthQuery = useMerchantRuntimeHealthQuery(liveUserId, true);

  const queriedOrders = useMemo(
    () => flattenInfinitePages(ordersQuery.data?.pages),
    [ordersQuery.data?.pages],
  );
  const shipments = useMemo(
    () => flattenInfinitePages(shipmentsQuery.data?.pages),
    [shipmentsQuery.data?.pages],
  );
  const readyPickupExtraShipments = useMemo(
    () => flattenInfinitePages(readyPickupShipmentsQuery.data?.pages),
    [readyPickupShipmentsQuery.data?.pages],
  );
  const allShipments = useMemo(() => {
    if (readyPickupExtraShipments.length === 0) return shipments;
    const byId = new Map<string, MerchantShipment>();
    for (const s of shipments) {
      byId.set(s.id, s);
    }
    for (const s of readyPickupExtraShipments) {
      if (!byId.has(s.id)) {
        byId.set(s.id, s);
      }
    }
    return Array.from(byId.values());
  }, [shipments, readyPickupExtraShipments]);
  const wechatSyncItems = useMemo(
    () => flattenInfinitePages(wechatShippingQuery.data?.pages),
    [wechatShippingQuery.data?.pages],
  );

  const ordersQuerySnapshotRef = useRef<{
    data: unknown;
    dataUpdatedAt: number;
  }>({
    data: ordersQuery.data,
    dataUpdatedAt: ordersQuery.dataUpdatedAt,
  });

  useEffect(() => {
    ordersQuerySnapshotRef.current = {
      data: ordersQuery.data,
      dataUpdatedAt: ordersQuery.dataUpdatedAt,
    };
  }, [ordersQuery.data, ordersQuery.dataUpdatedAt]);

  useEffect(() => {
    if (ordersQuery.isError) return;
    setLocalUpdatedOrders((prev) => {
      if (prev.length === 0) return prev;
      const next = prev.filter(
        (entry) =>
          entry.queryData === ordersQuery.data &&
          entry.queryUpdatedAt === ordersQuery.dataUpdatedAt,
      );
      return next.length === prev.length ? prev : next;
    });
  }, [ordersQuery.data, ordersQuery.dataUpdatedAt, ordersQuery.isError]);

  const activeLocalUpdatedOrders = useMemo(
    () =>
      localUpdatedOrders
        .filter(
          (entry) =>
            entry.queryData === ordersQuery.data &&
            entry.queryUpdatedAt === ordersQuery.dataUpdatedAt,
        )
        .map((entry) => entry.order),
    [localUpdatedOrders, ordersQuery.data, ordersQuery.dataUpdatedAt],
  );

  const mergedOrders = useMemo(() => {
    const base = mergeActiveWarehouseOrders(initialOrders, queriedOrders);
    return activeLocalUpdatedOrders.length > 0
      ? mergeActiveWarehouseOrders(base, activeLocalUpdatedOrders)
      : base;
  }, [initialOrders, queriedOrders, activeLocalUpdatedOrders]);

  const freightPendingOrders = useMemo(() => {
    const byId = new Map<string, Order>();
    for (const ord of initialOrders) {
      if (isOrderAwaitingFreight(ord)) byId.set(ord.id, ord);
    }
    for (const ord of queriedOrders) {
      if (isOrderAwaitingFreight(ord)) byId.set(ord.id, ord);
    }
    for (const ord of activeLocalUpdatedOrders) {
      if (isOrderAwaitingFreight(ord)) byId.set(ord.id, ord);
      else byId.delete(ord.id);
    }
    return Array.from(byId.values());
  }, [initialOrders, queriedOrders, activeLocalUpdatedOrders]);

  const shipmentsByOrder = useMemo(
    () => buildShipmentsByOrderMap(allShipments),
    [allShipments],
  );
  const wechatSyncMaps = useMemo(
    () => buildWechatSyncMaps(wechatSyncItems),
    [wechatSyncItems],
  );

  const mergedOrderById = useMemo(
    () => new Map(mergedOrders.map((order) => [order.id, order])),
    [mergedOrders],
  );
  const readyPickupShipments = useMemo(
    () =>
      allShipments.filter((s) => s.method === "PICKUP" && s.state === "READY"),
    [allShipments],
  );
  const actionableReadyPickupShipments = useMemo(
    () =>
      readyPickupShipments.filter((s) => {
        const ord = mergedOrderById.get(s.orderId);
        return !ord || !isShippingOrderAfterSalesBlocked(ord);
      }),
    [readyPickupShipments, mergedOrderById],
  );
  const readyPickupOrderIds = useMemo(
    () => new Set(actionableReadyPickupShipments.map((s) => s.orderId)),
    [actionableReadyPickupShipments],
  );

  const rawError =
    ordersQuery.error ??
    shipmentsQuery.error ??
    readyPickupShipmentsQuery.error;
  const loadError = useMemo(
    () =>
      rawError
        ? classifyQueryError(
            rawError,
            "读取订单包裹与自提核销状态失败，请重试",
          )
        : null,
    [rawError],
  );
  const wechatShippingError = useMemo(
    () =>
      wechatShippingQuery.error
        ? classifyQueryError(
            wechatShippingQuery.error,
            "读取微信发货同步状态失败，请重试",
          )
        : null,
    [wechatShippingQuery.error],
  );

  const isInitialLoading =
    propLoading ||
    (mergedOrders.length === 0 &&
      (ordersQuery.isLoading || shipmentsQuery.isLoading));

  const counts = useMemo(
    () => computeShippingCounts(mergedOrders, readyPickupOrderIds),
    [mergedOrders, readyPickupOrderIds],
  );

  const warehouses = useMemo(
    () =>
      Array.from(
        new Set(mergedOrders.map((o) => o.warehouse).filter(Boolean)),
      ) as string[],
    [mergedOrders],
  );

  const { refetch: refetchOrders } = ordersQuery;
  const { refetch: refetchShipments } = shipmentsQuery;
  const { refetch: refetchReadyPickupShipments } = readyPickupShipmentsQuery;
  const { refetch: refetchWechatShipping } = wechatShippingQuery;
  const shouldRefetchReadyPickup = Boolean(shipmentsQuery.hasNextPage);

  const reloadFulfillment = useCallback(async (): Promise<boolean> => {
    try {
      const [ordersRes, shipmentsRes, wechatRes, readyRes] = await Promise.all([
        refetchOrders(),
        refetchShipments(),
        refetchWechatShipping(),
        shouldRefetchReadyPickup
          ? refetchReadyPickupShipments()
          : Promise.resolve(null),
      ]);
      const ordersOk = !ordersRes.isError && !ordersRes.error;
      const shipmentsOk = !shipmentsRes.isError && !shipmentsRes.error;
      const wechatOk = !wechatRes.isError && !wechatRes.error;
      const readyOk = !readyRes || (!readyRes.isError && !readyRes.error);
      if (ordersOk) {
        setLocalUpdatedOrders([]);
      }
      return ordersOk && shipmentsOk && wechatOk && readyOk;
    } catch {
      return false;
    }
  }, [
    refetchOrders,
    refetchShipments,
    refetchWechatShipping,
    refetchReadyPickupShipments,
    shouldRefetchReadyPickup,
  ]);

  const handleManualRefresh = async () => {
    if (
      refreshing ||
      ordersQuery.isFetching ||
      shipmentsQuery.isFetching ||
      readyPickupShipmentsQuery.isFetching ||
      wechatShippingQuery.isFetching
    ) {
      return;
    }
    setRefreshing(true);
    try {
      const ok = await reloadFulfillment();
      if (ok) {
        onNotify("已同步最新发货与自提状态", "info");
      }
    } finally {
      setRefreshing(false);
    }
  };

  const syncUpdatedOrder = useCallback(
    (updated: Order) => {
      const snapshot = ordersQuerySnapshotRef.current;
      const nextEntry = {
        order: updated,
        queryData: snapshot.data,
        queryUpdatedAt: snapshot.dataUpdatedAt,
      };
      setLocalUpdatedOrders((prev) => {
        const exists = prev.some((item) => item.order.id === updated.id);
        return exists
          ? prev.map((item) =>
              item.order.id === updated.id ? nextEntry : item,
            )
          : [nextEntry, ...prev];
      });
      onOrderChange?.(updated);
    },
    [onOrderChange],
  );

  const resetLocalUpdatedOrders = useCallback(
    () => setLocalUpdatedOrders([]),
    [],
  );

  const hasMoreOrders = Boolean(ordersQuery.hasNextPage);
  const hasMoreCursor = Boolean(
    ordersQuery.hasNextPage ||
      shipmentsQuery.hasNextPage ||
      readyPickupShipmentsQuery.hasNextPage,
  );
  const loadingMore = Boolean(
    ordersQuery.isFetchingNextPage ||
      shipmentsQuery.isFetchingNextPage ||
      readyPickupShipmentsQuery.isFetchingNextPage,
  );
  const isTableRefreshing =
    refreshing ||
    ordersQuery.isFetching ||
    shipmentsQuery.isFetching ||
    readyPickupShipmentsQuery.isFetching ||
    wechatShippingQuery.isFetching;

  const wechatFailedCount = useMemo(
    () => wechatSyncItems.filter(isWechatShippingAbnormal).length,
    [wechatSyncItems],
  );

  const handleLoadMore = async () => {
    await Promise.all([
      ordersQuery.hasNextPage ? ordersQuery.fetchNextPage() : Promise.resolve(),
      shipmentsQuery.hasNextPage
        ? shipmentsQuery.fetchNextPage()
        : Promise.resolve(),
      readyPickupShipmentsQuery.hasNextPage
        ? readyPickupShipmentsQuery.fetchNextPage()
        : Promise.resolve(),
    ]);
  };

  return {
    ordersQuery,
    readyPickupShipmentsQuery,
    wechatShippingQuery,
    healthQuery,
    allShipments,
    wechatSyncItems,
    mergedOrders,
    freightPendingOrders,
    shipmentsByOrder,
    wechatSyncMaps,
    actionableReadyPickupShipments,
    readyPickupOrderIds,
    loadError,
    wechatShippingError,
    isInitialLoading,
    counts,
    warehouses,
    hasMoreOrders,
    hasMoreCursor,
    loadingMore,
    isTableRefreshing,
    wechatFailedCount,
    reloadFulfillment,
    handleManualRefresh,
    syncUpdatedOrder,
    resetLocalUpdatedOrders,
    handleLoadMore,
  };
}
