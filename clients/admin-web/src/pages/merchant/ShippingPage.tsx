import { type AccessContext, ANONYMOUS_ACCESS, hasPermission } from "../../domain/accessControl";
import { isOrderPaidActive } from "../../domain/orderModel";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../services/api";
import type { HealthStatus, Order, Product, ToastMessage } from "../../types";
import { classifyQueryError, useRequestEpoch } from "../../utils/useRequestEpoch";
import { formatMerchantError, isAbortError } from "./merchantApi";
import {
  loadMerchantOrdersPage,
  loadMerchantShipmentsPage,
  shipMerchantOrder,
} from "./api/merchantShippingApi";
import {
  availableToShip,
  exportOrders,
  orderVisualProduct,
  shouldApplyAutoTabAfterRefresh,
  tabForOrder,
  warehouseLines,
  type ShippingTab,
} from "./shipping/shippingHelpers";
import { OrderDrawer } from "./shipping/OrderDrawer";
import { PickupVerificationStation } from "./shipping/PickupVerificationStation";
import { ShippingHeaderAndKpis, ShippingTabsAndFilters } from "./shipping/ShippingKpiAndFilters";
import { ShippingOrderTable } from "./shipping/ShippingOrderTable";
import {
  INITIAL_DATA_STATE,
  INITIAL_DRAWER_STATE,
  INITIAL_FILTER_STATE,
  INITIAL_QUICK_STATE,
  buildMockQuickPickupShipment,
  buildShipmentsByOrderMap,
  computeShippingCounts,
  createShippingWriteGate,
  filterShippingOrders,
  mergeActiveWarehouseOrders,
  mergeOrdersPage,
  mergeShipmentsPage,
  resolveQuickPickupFallbackLocation,
  type ShippingDataState,
  type ShippingDrawerState,
  type ShippingFilterState,
  type ShippingQuickState,
  type ShippingWriteGate,
} from "./shipping/shippingPageModel";
import { usePickupVerificationStation } from "./shipping/usePickupVerificationStation";

export function ShippingPage({
  orders,
  products,
  merchantId,
  access = ANONYMOUS_ACCESS,
  loading = false,
  onOrderChange,
  onNotify,
}: {
  orders: Order[];
  products: Product[];
  merchantId?: string;
  access?: AccessContext;
  loading?: boolean;
  onOrderChange: (order: Order) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [filters, setFilters] = useState<ShippingFilterState>(INITIAL_FILTER_STATE);
  const manualTabEpochRef = useRef(0);
  const selectTabManually = useCallback((nextTab: ShippingTab) => {
    manualTabEpochRef.current += 1;
    setFilters((prev) => ({ ...prev, tab: nextTab }));
  }, []);
  const applyAutoTab = useCallback(
    (nextTab: ShippingTab) => setFilters((prev) => ({ ...prev, tab: nextTab })),
    [],
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [drawer, setDrawer] = useState<ShippingDrawerState>(INITIAL_DRAWER_STATE);
  const [data, setData] = useState<ShippingDataState>(INITIAL_DATA_STATE);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [quick, setQuick] = useState<ShippingQuickState>(INITIAL_QUICK_STATE);

  const patchFilters = (patch: Partial<ShippingFilterState>) =>
    setFilters((prev) => ({ ...prev, ...patch }));
  const clearDrawerSelection = useCallback(
    () => setDrawer((prev) => ({ ...prev, selectedId: null })),
    [],
  );

  const effectiveMerchantId =
    merchantId || orders[0]?.merchantId || products[0]?.merchantId || "";
  const canShip = hasPermission(access, "merchant.order.ship");
  const canVerifyPickup = hasPermission(access, "merchant.pickup.verify");

  const gateRef = useRef<ShippingWriteGate | null>(null);
  const getGate = useCallback(() => (gateRef.current ??= createShippingWriteGate()), []);

  useEffect(() => {
    const gate = getGate();
    gate.activate();
    return () => gate.dispose();
  }, [getGate]);

  const { nextEpoch, isCurrent, resetLoadMore, runLoadMore } = useRequestEpoch(effectiveMerchantId);
  const setLoadingMore = useCallback((loadingMore: boolean) => setData((prev) => ({ ...prev, loadingMore })), []);

  useEffect(() => {
    manualTabEpochRef.current += 1;
    getGate().resetMerchant(effectiveMerchantId);
    setData((prev) => ({ ...prev, ...INITIAL_DATA_STATE }));
    setDrawer((prev) => ({ ...prev, selectedId: null }));
    setQuick(INITIAL_QUICK_STATE);
    setSelected(new Set());
  }, [effectiveMerchantId, getGate]);

  const mergedOrders = useMemo(
    () => mergeActiveWarehouseOrders(orders, data.pagedOrders),
    [orders, data.pagedOrders],
  );

  const reloadFulfillment = useCallback(async () => {
    if (!api.isLive() || !effectiveMerchantId) return;
    const { epoch, signal } = nextEpoch();
    setData((prev) => ({ ...prev, loadError: null }));
    try {
      const existingById = new Map(orders.map((o) => [o.id, o]));
      const [shipPage, ordPage] = await Promise.all([
        loadMerchantShipmentsPage(effectiveMerchantId, { signal }),
        loadMerchantOrdersPage(effectiveMerchantId, {
          existingById,
          fallbackMerchantName: orders[0]?.merchant,
          signal,
        }),
      ]);
      if (!isCurrent(epoch)) return;
      resetLoadMore();
      setData((prev) => ({
        ...prev,
        shipments: shipPage.items,
        shipmentsNextCursor: shipPage.nextCursor,
        pagedOrders: ordPage.items.filter(isOrderPaidActive),
        ordersNextCursor: ordPage.nextCursor,
        loadError: null,
      }));
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      setData((prev) => ({
        ...prev,
        loadError: classifyQueryError(cause, "读取订单包裹与自提核销状态失败，请重试"),
      }));
    }
  }, [effectiveMerchantId, orders, nextEpoch, isCurrent, resetLoadMore]);

  useEffect(() => {
    void reloadFulfillment();
  }, [reloadFulfillment]);

  useEffect(() => {
    if (!api.isLive()) return;
    let active = true;
    void api.health().then((h) => { if (active) setHealth(h); }).catch(() => {});
    return () => { active = false; };
  }, []);

  const handleLoadMore = () => {
    if (!effectiveMerchantId || (!data.ordersNextCursor && !data.shipmentsNextCursor)) return;
    const activeMerchant = effectiveMerchantId;
    const ordCursor = data.ordersNextCursor;
    const shipCursor = data.shipmentsNextCursor;
    return runLoadMore(
      setLoadingMore,
      async ({ signal, isCurrent: isLoadMoreCurrent }) => {
        const existingById = new Map(mergedOrders.map((o) => [o.id, o]));
        const [moreOrders, moreShips] = await Promise.all([
          ordCursor
            ? loadMerchantOrdersPage(activeMerchant, { cursor: ordCursor, existingById, fallbackMerchantName: mergedOrders[0]?.merchant, signal })
            : Promise.resolve(null),
          shipCursor ? loadMerchantShipmentsPage(activeMerchant, { cursor: shipCursor, signal }) : Promise.resolve(null),
        ]);
        if (!isLoadMoreCurrent()) return;
        setData((prev) => ({
          ...prev,
          pagedOrders: moreOrders ? mergeOrdersPage(prev.pagedOrders, moreOrders.items) : prev.pagedOrders,
          ordersNextCursor: moreOrders ? moreOrders.nextCursor : prev.ordersNextCursor,
          shipments: moreShips ? mergeShipmentsPage(prev.shipments, moreShips.items) : prev.shipments,
          shipmentsNextCursor: moreShips ? moreShips.nextCursor : prev.shipmentsNextCursor,
        }));
      },
      (cause) => onNotify(formatMerchantError(cause, "加载更多订单记录失败"), "warning"),
    );
  };

  const shipmentsByOrder = useMemo(() => buildShipmentsByOrderMap(data.shipments), [data.shipments]);
  const readyPickupShipments = useMemo(
    () => data.shipments.filter((s) => s.method === "PICKUP" && s.state === "READY"),
    [data.shipments],
  );
  const readyPickupOrderIds = useMemo(
    () => new Set(readyPickupShipments.map((s) => s.orderId)),
    [readyPickupShipments],
  );
  const readyPickupOrderCount = useMemo(
    () => mergedOrders.filter((order) => readyPickupOrderIds.has(order.id)).length,
    [mergedOrders, readyPickupOrderIds],
  );
  const counts = computeShippingCounts(mergedOrders, readyPickupOrderCount);
  useEffect(() => {
    if (
      !loading &&
      !data.loadError &&
      manualTabEpochRef.current === 0 &&
      filters.tab === "WAIT" &&
      counts.WAIT === 0 &&
      counts.PARTIAL > 0
    ) {
      applyAutoTab("PARTIAL");
    }
  }, [applyAutoTab, counts.PARTIAL, counts.WAIT, data.loadError, filters.tab, loading]);
  const warehouses = useMemo(
    () => Array.from(new Set(mergedOrders.map((o) => o.warehouse).filter(Boolean))) as string[],
    [mergedOrders],
  );
  const filtered = filterShippingOrders(mergedOrders, filters, readyPickupOrderIds);
  const selectedOrder = drawer.selectedId
    ? (mergedOrders.find((order) => order.id === drawer.selectedId) ?? null)
    : null;
  const selectedProduct = useMemo(
    () => (selectedOrder ? orderVisualProduct(selectedOrder, products) : null),
    [selectedOrder, products],
  );

  const openDetail = (id: string) =>
    setDrawer((prev) => ({ selectedId: id, mode: "detail", editorKey: prev.editorKey + 1 }));
  const openShip = (id: string) =>
    setDrawer((prev) => ({ selectedId: id, mode: "ship", editorKey: prev.editorKey + 1 }));

  const syncUpdatedOrder = useCallback(
    (updated: Order) => {
      setData((prev) => {
        const exists = prev.pagedOrders.some((item) => item.id === updated.id);
        return {
          ...prev,
          pagedOrders: exists
            ? prev.pagedOrders.map((item) => (item.id === updated.id ? updated : item))
            : [updated, ...prev.pagedOrders],
        };
      });
      onOrderChange(updated);
    },
    [onOrderChange],
  );

  const {
    station,
    stationRef,
    handleCodeChange,
    handleResetPreview,
    handleStationLookup,
    handleStationConfirmHandover,
  } = usePickupVerificationStation({
    effectiveMerchantId,
    canVerifyPickup,
    shipments: data.shipments,
    mergedOrders,
    manualTabEpochRef,
    getGate,
    setData,
    setQuick,
    onClearDrawerSelection: clearDrawerSelection,
    onApplyAutoTab: applyAutoTab,
    syncUpdatedOrder,
    onNotify,
  });

  const quickReadyPickup = async (order: Order) => {
    if (!canShip) {
      onNotify("当前岗位无发货备货权限", "warning");
      return;
    }
    const active = Object.fromEntries(
      warehouseLines(order)
        .map((line) => [line.id, availableToShip(line)])
        .filter(([, qty]) => Number(qty) > 0),
    );
    if (Object.keys(active).length === 0) {
      onNotify("该订单商品已全部备妥", "info");
      return;
    }
    const guard = getGate().beginQuickShip(effectiveMerchantId);
    if (!guard) return;
    const fallbackLoc = resolveQuickPickupFallbackLocation(order);
    const expiresIso = new Date(Date.now() + 7 * 86400_000).toISOString();
    const tabEpochAtAction = manualTabEpochRef.current;
    setQuick((prev) => ({ ...prev, busyOrderId: order.id }));
    try {
      const updated = await shipMerchantOrder(order, {
        quantities: active,
        carrier: "",
        carrierCode: "",
        trackingNo: "",
        pickupLocation: fallbackLoc,
        pickupExpiresAt: expiresIso,
      });
      if (!guard.isCurrent()) return;
      syncUpdatedOrder(updated);
      if (api.isLive()) {
        await reloadFulfillment();
        if (!guard.isCurrent()) return;
      } else {
        const mockShipment = buildMockQuickPickupShipment(order, effectiveMerchantId, active, fallbackLoc, expiresIso);
        setData((prev) => ({ ...prev, shipments: [mockShipment, ...prev.shipments] }));
      }
      if (shouldApplyAutoTabAfterRefresh(tabEpochAtAction, manualTabEpochRef.current)) {
        applyAutoTab("PICKUP_WAIT");
      }
      onNotify("已备妥并通知买家到店自提（7天内有效）", "success");
    } catch (cause) {
      if (!guard.isCurrent()) return;
      onNotify(formatMerchantError(cause, "自提备货提交失败"), "warning");
    } finally {
      guard.finish(() => setQuick((prev) => ({ ...prev, busyOrderId: null })));
    }
  };

  const hasMoreCursor = Boolean(data.ordersNextCursor || data.shipmentsNextCursor);

  return (
    <div className="supplier-list-page shipping-page">
      <ShippingHeaderAndKpis
        loading={loading}
        filteredCount={filtered.length}
        loadError={data.loadError}
        counts={counts}
        tab={filters.tab}
        onExportCsv={() => {
          exportOrders(filtered);
          onNotify("订单发货明细 CSV 已导出", "success");
        }}
        onRetry={() => void reloadFulfillment()}
        onSelectTab={selectTabManually}
      />

      <PickupVerificationStation
        stationRef={stationRef}
        readyPickupCount={readyPickupShipments.length}
        canVerifyPickup={canVerifyPickup}
        station={station}
        onCodeChange={handleCodeChange}
        onLookup={() => void handleStationLookup()}
        onResetPreview={handleResetPreview}
        handleStationConfirmHandover={handleStationConfirmHandover}
      />

      <div className="shipping-workspace">
        <section className="supplier-table-card shipping-table-card">
          <ShippingTabsAndFilters
            filters={filters}
            counts={counts}
            warehouses={warehouses}
            onSelectTab={selectTabManually}
            onPatchFilters={patchFilters}
            onRefresh={() => {
              void reloadFulfillment();
              onNotify("已同步最新发货与自提状态", "info");
            }}
          />
          <ShippingOrderTable
            loading={loading}
            filtered={filtered}
            products={products}
            shipmentsByOrder={shipmentsByOrder}
            selected={selected}
            selectedOrderId={selectedOrder?.id ?? null}
            canShip={canShip}
            canVerifyPickup={canVerifyPickup}
            quickBusyOrderId={quick.busyOrderId}
            rowPickupCodes={quick.rowPickupCodes}
            stationBusy={station.lookupBusy || station.verifyBusy}
            hasMoreCursor={hasMoreCursor}
            loadingMore={data.loadingMore}
            onToggleSelectAll={(checked) =>
              setSelected(checked ? new Set(filtered.map((o) => o.id)) : new Set())
            }
            onToggleSelectOrder={(orderId) =>
              setSelected((prev) => {
                const next = new Set(prev);
                if (next.has(orderId)) next.delete(orderId);
                else next.add(orderId);
                return next;
              })
            }
            onOpenDetail={openDetail}
            onOpenShip={openShip}
            onQuickReadyPickup={(order) => void quickReadyPickup(order)}
            onRowPickupCodeChange={(shipmentId, code) =>
              setQuick((prev) => ({
                ...prev,
                rowPickupCodes: { ...prev.rowPickupCodes, [shipmentId]: code },
              }))
            }
            onInlinePickupLookup={(code, shipment) => void handleStationLookup(code, shipment)}
            onExportSelected={() => {
              exportOrders(mergedOrders.filter((o) => selected.has(o.id)));
              onNotify("已选订单 CSV 已导出", "success");
            }}
            onLoadMore={() => void handleLoadMore()}
          />
        </section>

        {selectedOrder && selectedProduct && (
          <OrderDrawer
            key={`${selectedOrder.id}-${drawer.mode}-${drawer.editorKey}`}
            order={selectedOrder}
            product={selectedProduct}
            orderShipments={shipmentsByOrder.get(selectedOrder.id) ?? []}
            mode={drawer.mode}
            canShip={canShip}
            canVerifyPickup={canVerifyPickup}
            health={health}
            onModeChange={(nextMode) => setDrawer((prev) => ({ ...prev, mode: nextMode }))}
            onShipmentCreated={async (updated, createdMockPickup) => {
              const capturedMerchant = effectiveMerchantId;
              const tabEpochAtAction = manualTabEpochRef.current;
              if (!getGate().isCurrentMerchant(capturedMerchant)) return;
              syncUpdatedOrder(updated);
              if (api.isLive()) {
                await reloadFulfillment();
                if (!getGate().isCurrentMerchant(capturedMerchant)) return;
              } else if (createdMockPickup) {
                setData((prev) => ({ ...prev, shipments: [createdMockPickup, ...prev.shipments] }));
              }
              if (shouldApplyAutoTabAfterRefresh(tabEpochAtAction, manualTabEpochRef.current)) {
                applyAutoTab(
                  updated.delivery === "自提" ? "PICKUP_WAIT" : tabForOrder(updated),
                );
              }
              setDrawer((prev) => ({ ...prev, mode: "detail" }));
            }}
            onShipmentUpdated={async (corrected) => {
              const capturedMerchant = effectiveMerchantId;
              if (!getGate().isCurrentMerchant(capturedMerchant)) return;
              if (api.isLive()) {
                await reloadFulfillment();
              } else {
                setData((prev) => ({
                  ...prev,
                  shipments: prev.shipments.map((s) => (s.id === corrected.id ? corrected : s)),
                }));
              }
            }}
            onPickupLookup={(shipment, code) => handleStationLookup(code, shipment)}
            onNotify={onNotify}
            onClose={clearDrawerSelection}
          />
        )}
      </div>
    </div>
  );
}
