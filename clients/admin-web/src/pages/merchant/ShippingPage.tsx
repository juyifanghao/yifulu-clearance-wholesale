import { useCallback, useEffect, useMemo, useRef, useState, type Key } from "react";
import { useSearchSeedAutoPageLoad } from "../../hooks/useSearchSeedAutoPageLoad";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  hasPermission,
  type AccessContext,
} from "../../domain/accessControl";
import type { Order, Product, SearchSeed, ToastMessage } from "../../types";
import { PickupVerificationStation } from "./shipping/PickupVerificationStation";
import { ShippingActionModals } from "./shipping/ShippingActionModals";
import { ShippingFreightPendingPanel } from "./shipping/ShippingFreightPendingPanel";
import {
  ShippingHeaderAndKpi,
  type ShippingKpiCardItem,
} from "./shipping/ShippingHeaderAndKpi";
import { ShippingOrdersTable } from "./shipping/ShippingOrdersTable";
import {
  orderVisualProduct,
  shouldApplyAutoTabAfterRefresh,
  tabForOrder,
  type ShippingTab,
} from "./shipping/shippingHelpers";
import {
  INITIAL_DRAWER_STATE,
  INITIAL_FILTER_STATE,
  filterShippingOrders,
  isShippingOrderAfterSalesBlocked,
  matchesShippingOrderQuery,
  type ShippingDrawerState,
  type ShippingFilterState,
} from "./shipping/shippingPageModel";
import { useShippingAutoTab } from "./shipping/useShippingAutoTab";
import { useShippingFulfillmentData } from "./shipping/useShippingFulfillmentData";
import { useShippingPickupActions } from "./shipping/useShippingPickupActions";

export interface ShippingPageProps {
  liveUserId?: string;
  merchantId?: string;
  merchantName?: string;
  orders?: Order[];
  products?: Product[];
  searchSeed?: SearchSeed | null;
  access?: AccessContext;
  loading?: boolean;
  onOrderChange?: (order: Order) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function ShippingPage({
  liveUserId,
  merchantId,
  merchantName,
  orders: propOrders,
  products: propProducts,
  searchSeed,
  access = ANONYMOUS_ACCESS,
  loading: propLoading = false,
  onOrderChange,
  onNotify,
}: ShippingPageProps) {
  const products = useMemo(() => propProducts ?? [], [propProducts]);
  const initialOrders = useMemo(() => propOrders ?? [], [propOrders]);

  const effectiveMerchantId =
    merchantId || initialOrders[0]?.merchantId || products[0]?.merchantId || "";
  const canReadOrders = canReadWorkspaceResource(access, "orders");
  const canShip = hasPermission(access, "merchant.order.ship");
  const canQuoteFreight =
    canShip || hasPermission(access, "merchant.quote.reply");
  const canVerifyPickup = hasPermission(access, "merchant.pickup.verify");

  const [filters, setFilters] =
    useState<ShippingFilterState>(INITIAL_FILTER_STATE);
  const [selectedKeys, setSelectedKeys] = useState<Key[]>([]);
  const [drawer, setDrawer] =
    useState<ShippingDrawerState>(INITIAL_DRAWER_STATE);
  const [wechatModalOpen, setWechatModalOpen] = useState(false);
  const [batchImportOpen, setBatchImportOpen] = useState(false);

  const hasManualTabRef = useRef(false);
  const tabEpochRef = useRef(0);
  const prevMerchantIdRef = useRef(effectiveMerchantId);
  const appliedSeedTabSeqRef = useRef<number | null>(null);

  const selectTabManually = useCallback((nextTab: ShippingTab) => {
    hasManualTabRef.current = true;
    tabEpochRef.current += 1;
    setSelectedKeys([]);
    setFilters((prev) => ({ ...prev, tab: nextTab }));
  }, []);

  const applyAutoTab = useCallback((nextTab: ShippingTab) => {
    setSelectedKeys([]);
    setFilters((prev) => ({ ...prev, tab: nextTab }));
  }, []);

  const patchFilters = useCallback((patch: Partial<ShippingFilterState>) => {
    setSelectedKeys([]);
    setFilters((prev) => ({ ...prev, ...patch }));
  }, []);

  const clearDrawerSelection = useCallback(
    () => setDrawer((prev) => ({ ...prev, selectedId: null })),
    [],
  );

  const trimmedQuery = filters.query.trim();
  const serverPhoneFilter = /^1[3-9]\d{9}$/.test(trimmedQuery)
    ? trimmedQuery
    : undefined;

  const {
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
  } = useShippingFulfillmentData({
    liveUserId,
    effectiveMerchantId,
    merchantName,
    initialOrders,
    canReadOrders,
    serverPhoneFilter,
    propLoading,
    onOrderChange,
    onNotify,
  });

  useShippingAutoTab({
    loading: isInitialLoading,
    loadError,
    hasManualTabRef,
    currentTab: filters.tab,
    waitCount: counts.WAIT,
    partialCount: counts.PARTIAL,
    applyAutoTab,
  });

  useEffect(() => {
    if (searchSeed?.section === "orders" && searchSeed.keyword) {
      setSelectedKeys([]);
      setFilters({ ...INITIAL_FILTER_STATE, query: searchSeed.keyword });
    }
  }, [searchSeed]);

  useEffect(() => {
    if (
      searchSeed?.section !== "orders" ||
      !searchSeed.keyword ||
      appliedSeedTabSeqRef.current === searchSeed.seq ||
      mergedOrders.length === 0
    ) {
      return;
    }
    const kw = searchSeed.keyword.trim().replace(/^#/, "").toLowerCase();
    const matched =
      mergedOrders.find((order) => order.id.toLowerCase() === kw) ??
      mergedOrders.find((order) =>
        matchesShippingOrderQuery(order, searchSeed.keyword),
      );
    if (!matched) return;
    appliedSeedTabSeqRef.current = searchSeed.seq;
    const nextTab: ShippingTab =
      !isShippingOrderAfterSalesBlocked(matched) &&
      readyPickupOrderIds.has(matched.id)
        ? "PICKUP_WAIT"
        : tabForOrder(matched);
    hasManualTabRef.current = true;
    tabEpochRef.current += 1;
    setSelectedKeys([]);
    setFilters((prev) => ({ ...prev, tab: nextTab, query: searchSeed.keyword }));
  }, [searchSeed, mergedOrders, readyPickupOrderIds]);

  const filtered = useMemo(
    () =>
      filterShippingOrders(
        mergedOrders,
        serverPhoneFilter ? { ...filters, query: "" } : filters,
        readyPickupOrderIds,
      ),
    [mergedOrders, filters, readyPickupOrderIds, serverPhoneFilter],
  );

  const visibleFilteredIds = useMemo(
    () => new Set(filtered.map((order) => order.id)),
    [filtered],
  );
  const activeSelectedKeys = useMemo(
    () => selectedKeys.filter((key) => visibleFilteredIds.has(String(key))),
    [selectedKeys, visibleFilteredIds],
  );

  const selectedOrder = drawer.selectedId
    ? (mergedOrders.find((order) => order.id === drawer.selectedId) ??
      freightPendingOrders.find((order) => order.id === drawer.selectedId) ??
      null)
    : null;

  const selectedProduct = useMemo(
    () => (selectedOrder ? orderVisualProduct(selectedOrder, products) : null),
    [selectedOrder, products],
  );

  const {
    quick,
    setQuick,
    station,
    setStation,
    stationRef,
    resetPickupState,
    handleStationLookup,
    handleStationConfirmHandover,
    quickReadyPickup,
  } = useShippingPickupActions({
    liveUserId,
    effectiveMerchantId,
    canShip,
    canVerifyPickup,
    mergedOrders,
    allShipments,
    merchantIdRef: prevMerchantIdRef,
    tabEpochRef,
    clearDrawerSelection,
    syncUpdatedOrder,
    applyAutoTab,
    onNotify,
  });

  useEffect(() => {
    if (prevMerchantIdRef.current === effectiveMerchantId) {
      return;
    }
    prevMerchantIdRef.current = effectiveMerchantId;
    tabEpochRef.current += 1;
    hasManualTabRef.current = false;
    appliedSeedTabSeqRef.current = null;
    setFilters(INITIAL_FILTER_STATE);
    setDrawer(INITIAL_DRAWER_STATE);
    resetPickupState();
    setSelectedKeys([]);
    resetLocalUpdatedOrders();
  }, [effectiveMerchantId, resetLocalUpdatedOrders, resetPickupState]);

  const {
    loading: autoSearchingOrders,
    reachedPageLimit: autoSearchLimitReached,
    maxPages: autoSearchMaxPages,
  } = useSearchSeedAutoPageLoad({
    activeSeed:
      !serverPhoneFilter && searchSeed?.section === "orders"
        ? searchSeed
        : null,
    currentQuery: filters.query,
    matchedCount: filtered.length,
    initialLoaded: !ordersQuery.isPending,
    hasNextPage: Boolean(ordersQuery.hasNextPage),
    isFetchingNextPage: ordersQuery.isFetchingNextPage,
    isError: ordersQuery.isError,
    fetchNextPage: ordersQuery.fetchNextPage,
  });

  const openDetail = (id: string) =>
    setDrawer((prev) => ({
      selectedId: id,
      mode: "detail",
      editorKey: prev.editorKey + 1,
    }));
  const openShip = (id: string) =>
    setDrawer((prev) => ({
      selectedId: id,
      mode: "ship",
      editorKey: prev.editorKey + 1,
    }));

  const kpiCards: ShippingKpiCardItem[] = [
    {
      key: "WAIT",
      label: "待发货订单",
      value: hasMoreCursor ? `${counts.WAIT}+` : counts.WAIT,
      highlight: counts.WAIT > 0,
    },
    {
      key: "PARTIAL",
      label: "部分发货",
      value: hasMoreCursor ? `${counts.PARTIAL}+` : counts.PARTIAL,
    },
    {
      key: "PICKUP_WAIT",
      label: "待自提核销",
      value: loadError
        ? "—"
        : hasMoreCursor
          ? `${counts.PICKUP_WAIT}+`
          : counts.PICKUP_WAIT,
      highlight: !loadError && counts.PICKUP_WAIT > 0,
    },
    {
      key: "SHIPPED",
      label: "已发 / 运输中",
      value: hasMoreCursor ? `${counts.SHIPPED}+` : counts.SHIPPED,
    },
    {
      key: "DONE",
      label: "已完成",
      value: hasMoreCursor ? `${counts.DONE}+` : counts.DONE,
    },
  ];

  return (
    <div className="space-y-4">
      <ShippingHeaderAndKpi
        merchantName={merchantName}
        isInitialLoading={isInitialLoading}
        filtered={filtered}
        activeSelectedKeys={activeSelectedKeys}
        canShip={canShip}
        wechatShippingError={wechatShippingError}
        wechatFailedCount={wechatFailedCount}
        wechatSyncItemsCount={wechatSyncItems.length}
        wechatHasNextPage={Boolean(wechatShippingQuery.hasNextPage)}
        loadError={loadError}
        activeTab={filters.tab}
        kpiCards={kpiCards}
        readyPickupOrderIds={readyPickupOrderIds}
        onOpenBatchImport={() => setBatchImportOpen(true)}
        onOpenWechatModal={() => setWechatModalOpen(true)}
        onReloadFulfillment={() => void reloadFulfillment()}
        onSelectTab={selectTabManually}
        onNotify={onNotify}
      />

      <PickupVerificationStation
        stationRef={stationRef}
        readyPickupCount={actionableReadyPickupShipments.length}
        readyPickupOrderCount={readyPickupOrderIds.size}
        hasMore={Boolean(readyPickupShipmentsQuery.hasNextPage)}
        loadError={Boolean(loadError)}
        canVerifyPickup={canVerifyPickup}
        station={station}
        onCodeChange={(value) =>
          setStation((prev) => ({
            ...prev,
            code: value,
            preview: null,
            verifiedCode: "",
            error: prev.error ? "" : prev.error,
          }))
        }
        onLookup={() => void handleStationLookup()}
        onResetPreview={() =>
          setStation((prev) => ({
            ...prev,
            preview: null,
            verifiedCode: "",
            error: "",
          }))
        }
        onConfirmHandover={handleStationConfirmHandover}
      />

      <ShippingFreightPendingPanel
        freightPendingOrders={freightPendingOrders}
        hasMoreOrders={hasMoreOrders}
        canQuoteFreight={canQuoteFreight}
        onOpenDetail={openDetail}
      />

      <ShippingOrdersTable
        products={products}
        shipmentsByOrder={shipmentsByOrder}
        wechatSyncByOrder={wechatSyncMaps.byOrder}
        readyPickupOrderIds={readyPickupOrderIds}
        mergedOrdersCount={mergedOrders.length}
        filtered={filtered}
        filters={filters}
        counts={counts}
        warehouses={warehouses}
        activeSelectedKeys={activeSelectedKeys}
        canShip={canShip}
        canVerifyPickup={canVerifyPickup}
        quickBusyOrderId={quick.busyOrderId}
        rowPickupCodes={quick.rowPickupCodes}
        stationBusy={station.lookupBusy || station.verifyBusy}
        isInitialLoading={isInitialLoading}
        autoSearchingOrders={autoSearchingOrders}
        autoSearchLimitReached={autoSearchLimitReached}
        autoSearchMaxPages={autoSearchMaxPages}
        hasMoreCursor={hasMoreCursor}
        loadingMore={loadingMore}
        isRefreshing={isTableRefreshing}
        loadError={Boolean(loadError)}
        onSelectTab={selectTabManually}
        onPatchFilters={patchFilters}
        onManualRefresh={() => void handleManualRefresh()}
        onLoadMore={() => void handleLoadMore()}
        onSelectionChange={(keys) => setSelectedKeys(keys)}
        onClearSelection={() => setSelectedKeys([])}
        onRowPickupCodeChange={(orderId, code) =>
          setQuick((prev) => ({
            ...prev,
            rowPickupCodes: {
              ...prev.rowPickupCodes,
              [orderId]: code,
            },
          }))
        }
        onQuickReadyPickup={(order) => void quickReadyPickup(order)}
        onLookupOrderPickup={(orderId, code) =>
          void handleStationLookup(code, { kind: "order", orderId })
        }
        onOpenShip={openShip}
        onOpenDetail={openDetail}
        onNotify={onNotify}
      />

      <ShippingActionModals
        liveUserId={liveUserId}
        merchantId={effectiveMerchantId}
        drawer={drawer}
        selectedOrder={selectedOrder}
        selectedProduct={selectedProduct}
        shipmentsByOrder={shipmentsByOrder}
        wechatSyncByShipment={wechatSyncMaps.byShipment}
        canShip={canShip}
        canQuoteFreight={canQuoteFreight}
        canVerifyPickup={canVerifyPickup}
        health={healthQuery.data}
        mergedOrders={mergedOrders}
        batchImportOpen={batchImportOpen}
        wechatModalOpen={wechatModalOpen}
        wechatSyncItems={wechatSyncItems}
        wechatLoading={
          wechatShippingQuery.isLoading ||
          (wechatShippingQuery.isFetching &&
            !wechatShippingQuery.isFetchingNextPage)
        }
        wechatShippingError={wechatShippingError}
        wechatHasMore={Boolean(wechatShippingQuery.hasNextPage)}
        wechatLoadingMore={wechatShippingQuery.isFetchingNextPage}
        onDrawerModeChange={(nextMode) =>
          setDrawer((prev) => ({ ...prev, mode: nextMode }))
        }
        onFreightQuoted={(updated) => {
          syncUpdatedOrder(updated);
        }}
        onShipmentCreated={(updated) => {
          const tabEpochAtAction = tabEpochRef.current;
          syncUpdatedOrder(updated);
          if (
            shouldApplyAutoTabAfterRefresh(
              tabEpochAtAction,
              tabEpochRef.current,
            )
          ) {
            applyAutoTab(
              updated.delivery === "自提" ? "PICKUP_WAIT" : tabForOrder(updated),
            );
          }
          setDrawer((prev) => ({ ...prev, mode: "detail" }));
        }}
        onPickupLookup={(shipment, code) =>
          handleStationLookup(code, {
            kind: "shipment",
            shipmentId: shipment.id,
            orderId: selectedOrder?.id ?? shipment.orderId,
          })
        }
        onReloadFulfillment={reloadFulfillment}
        onCloseDrawer={clearDrawerSelection}
        onCloseBatchImport={() => setBatchImportOpen(false)}
        onReloadWechat={() => void wechatShippingQuery.refetch()}
        onLoadMoreWechat={() => void wechatShippingQuery.fetchNextPage()}
        onCloseWechatModal={() => setWechatModalOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
}
