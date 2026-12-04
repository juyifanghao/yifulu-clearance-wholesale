import { type AccessContext, ANONYMOUS_ACCESS, hasPermission } from "../../domain/accessControl";
import { formatShanghaiDateTime } from "../../domain/dateTime";
import {
  isOrderAwaitingShipment,
  isOrderCompleted,
  isOrderPaidActive,
  isOrderPartiallyShipped,
  isOrderShippedOrInTransit,
  isOrderToShip,
} from "../../domain/orderModel";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import {
  CopyId,
  EmptyState,
  Icon,
  QueryErrorBanner,
} from "../../components/ui";
import { api } from "../../services/api";
import type {
  HealthStatus,
  Order,
  Product,
  ToastMessage,
} from "../../types";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../utils/useRequestEpoch";
import { formatMerchantError, isAbortError } from "./merchantApi";
import {
  loadMerchantOrderById,
  loadMerchantOrdersPage,
  loadMerchantShipmentsPage,
  lookupPickupCode,
  shipMerchantOrder,
  verifyMerchantPickupCode,
  type MerchantShipment,
  type PickupCodeLookupPreview,
} from "./api/merchantShippingApi";
import {
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTableSkeleton,
  SupplierTabs,
  price,
} from "./shared";
import {
  applyMockPickupDelta,
  availableToShip,
  deliveryDisplayLabel,
  exportOrders,
  orderStatusTone,
  orderVisualProduct,
  quantityToShip,
  shouldApplyAutoTabAfterRefresh,
  tabForOrder,
  warehouseLines,
  type DrawerMode,
  type ShippingTab,
} from "./shipping/shippingHelpers";
import { OrderDrawer } from "./shipping/OrderDrawer";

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
  const [tab, setTab] = useState<ShippingTab>("WAIT");
  const manualTabEpochRef = useRef(0);
  const selectTabManually = useCallback((nextTab: ShippingTab) => {
    manualTabEpochRef.current += 1;
    setTab(nextTab);
  }, []);
  const [query, setQuery] = useState("");
  const [warehouse, setWarehouse] = useState("全部仓库");
  const [delivery, setDelivery] = useState("全部方式");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerMode, setDrawerMode] = useState<DrawerMode>("detail");
  const [editorKey, setEditorKey] = useState(0);

  const [shipments, setShipments] = useState<MerchantShipment[]>([]);
  const [shipmentsNextCursor, setShipmentsNextCursor] = useState<string | null>(
    null,
  );
  const [pagedOrders, setPagedOrders] = useState<Order[]>([]);
  const [ordersNextCursor, setOrdersNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<QueryErrorInfo | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);

  const [quickBusyOrderId, setQuickBusyOrderId] = useState<string | null>(null);
  const [rowPickupCodes, setRowPickupCodes] = useState<Record<string, string>>(
    {},
  );
  const stationRef = useRef<HTMLElement>(null);

  // True 1-Step Pickup Verification Station state (lookup by 8-digit code)
  const [stationCode, setStationCode] = useState("");
  const [stationLookupBusy, setStationLookupBusy] = useState(false);
  const [stationVerifyBusy, setStationVerifyBusy] = useState(false);
  const [stationPreview, setStationPreview] =
    useState<PickupCodeLookupPreview | null>(null);
  const [stationVerifiedCode, setStationVerifiedCode] = useState("");
  const [stationError, setStationError] = useState("");

  const effectiveMerchantId =
    merchantId || orders[0]?.merchantId || products[0]?.merchantId || "";
  const canShip =
    hasPermission(access, "merchant.order.ship");
  const canVerifyPickup =
    hasPermission(access, "merchant.pickup.verify");

  const { nextEpoch, isCurrent, resetLoadMore, runLoadMore } =
    useRequestEpoch(effectiveMerchantId);

  useEffect(() => {
    manualTabEpochRef.current += 1;
    setShipments([]);
    setShipmentsNextCursor(null);
    setPagedOrders([]);
    setOrdersNextCursor(null);
    setLoadError(null);
    setSelectedId(null);
    setSelected(new Set());
    setStationCode("");
    setStationPreview(null);
    setStationVerifiedCode("");
    setStationError("");
  }, [effectiveMerchantId]);

  const mergedOrders = useMemo(() => {
    const byId = new Map<string, Order>();
    for (const ord of orders) {
      if (isOrderPaidActive(ord)) {
        byId.set(ord.id, ord);
      }
    }
    for (const extra of pagedOrders) {
      if (isOrderPaidActive(extra)) {
        byId.set(extra.id, extra);
      }
    }
    return Array.from(byId.values()).filter((order) => !order.lines?.length || warehouseLines(order).length > 0);
  }, [orders, pagedOrders]);

  const reloadFulfillment = useCallback(async () => {
    if (!api.isLive() || !effectiveMerchantId) return;
    const { epoch, signal } = nextEpoch();
    setLoadError(null);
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
      setShipments(shipPage.items);
      setShipmentsNextCursor(shipPage.nextCursor);
      setPagedOrders(
        ordPage.items.filter(isOrderPaidActive),
      );
      setOrdersNextCursor(ordPage.nextCursor);
      setLoadError(null);
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      setLoadError(
        classifyQueryError(cause, "读取订单包裹与自提核销状态失败，请重试"),
      );
    }
  }, [effectiveMerchantId, orders, nextEpoch, isCurrent, resetLoadMore]);

  useEffect(() => {
    void reloadFulfillment();
  }, [reloadFulfillment]);

  useEffect(() => {
    if (!api.isLive()) return;
    let active = true;
    void api
      .health()
      .then((h) => {
        if (active) setHealth(h);
      })
      .catch(() => {
        // ignore non-blocking health probe failure
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLoadMore = () => {
    if (!effectiveMerchantId || (!ordersNextCursor && !shipmentsNextCursor)) return;
    const activeMerchant = effectiveMerchantId;
    const ordCursor = ordersNextCursor;
    const shipCursor = shipmentsNextCursor;
    return runLoadMore(
      setLoadingMore,
      async ({ signal, isCurrent: isLoadMoreCurrent }) => {
        const existingById = new Map(mergedOrders.map((o) => [o.id, o]));
        const [moreOrders, moreShips] = await Promise.all([
          ordCursor
            ? loadMerchantOrdersPage(activeMerchant, {
                cursor: ordCursor,
                existingById,
                fallbackMerchantName: mergedOrders[0]?.merchant,
                signal,
              })
            : Promise.resolve(null),
          shipCursor
            ? loadMerchantShipmentsPage(activeMerchant, { cursor: shipCursor, signal })
            : Promise.resolve(null),
        ]);
        if (!isLoadMoreCurrent()) return;
        if (moreOrders) {
          setPagedOrders((prev) => {
            const map = new Map(prev.map((o) => [o.id, o]));
            for (const item of moreOrders.items) {
              if (isOrderPaidActive(item)) map.set(item.id, item);
            }
            return Array.from(map.values());
          });
          setOrdersNextCursor(moreOrders.nextCursor);
        }
        if (moreShips) {
          setShipments((prev) => {
            const seen = new Set(prev.map((s) => s.id));
            return [...prev, ...moreShips.items.filter((s) => !seen.has(s.id))];
          });
          setShipmentsNextCursor(moreShips.nextCursor);
        }
      },
      (cause) => onNotify(formatMerchantError(cause, "加载更多订单记录失败"), "warning"),
    );
  };

  const shipmentsByOrder = useMemo(() => {
    const map = new Map<string, MerchantShipment[]>();
    for (const s of shipments) {
      const arr = map.get(s.orderId) ?? [];
      arr.push(s);
      map.set(s.orderId, arr);
    }
    return map;
  }, [shipments]);

  const readyPickupShipments = useMemo(
    () =>
      shipments.filter((s) => s.method === "PICKUP" && s.state === "READY"),
    [shipments],
  );

  const readyPickupOrderIds = useMemo(
    () => new Set(readyPickupShipments.map((s) => s.orderId)),
    [readyPickupShipments],
  );

  const counts = {
    WAIT: mergedOrders.filter(isOrderToShip).length,
    PARTIAL: mergedOrders.filter(isOrderPartiallyShipped).length,
    PICKUP_WAIT: readyPickupShipments.length,
    SHIPPED: mergedOrders.filter(isOrderShippedOrInTransit).length,
    DONE: mergedOrders.filter(isOrderCompleted).length,
  };

  const warehouses = useMemo(
    () =>
      Array.from(
        new Set(mergedOrders.map((order) => order.warehouse).filter(Boolean)),
      ) as string[],
    [mergedOrders],
  );

  const filtered = mergedOrders.filter((order) => {
    if (tab === "PICKUP_WAIT") {
      if (!readyPickupOrderIds.has(order.id)) return false;
    } else if (tabForOrder(order) !== tab) {
      return false;
    }
    if (
      query &&
      !`${order.id}${order.buyer}${order.item}`
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    ) {
      return false;
    }
    if (warehouse !== "全部仓库" && order.warehouse !== warehouse) return false;
    if (delivery !== "全部方式" && order.delivery !== delivery) return false;
    return true;
  });

  const selectedOrder = selectedId
    ? (mergedOrders.find((order) => order.id === selectedId) ?? null)
    : null;
  const selectedProduct = useMemo(
    () => (selectedOrder ? orderVisualProduct(selectedOrder, products) : null),
    [selectedOrder, products],
  );

  const openDetail = (id: string) => {
    setSelectedId(id);
    setDrawerMode("detail");
    setEditorKey((value) => value + 1);
  };
  const openShip = (id: string) => {
    setSelectedId(id);
    setDrawerMode("ship");
    setEditorKey((value) => value + 1);
  };

  const syncUpdatedOrder = useCallback(
    (updated: Order) => {
      setPagedOrders((prev) => {
        const exists = prev.some((item) => item.id === updated.id);
        return exists
          ? prev.map((item) => (item.id === updated.id ? updated : item))
          : [updated, ...prev];
      });
      onOrderChange(updated);
    },
    [onOrderChange],
  );

  const syncVerifiedPickupAuthoritative = useCallback(
    async (
      targetOrderId: string,
      verifiedShipment: MerchantShipment,
      deltaByLine: Record<string, number>,
      fallbackOrder?: Order,
      capturedTabEpoch = manualTabEpochRef.current,
    ) => {
      if (api.isLive()) {
        const [authoritativeOrder, freshShipments] = await Promise.all([
          loadMerchantOrderById(
            targetOrderId,
            fallbackOrder,
            fallbackOrder?.merchant,
          ),
          effectiveMerchantId
            ? loadMerchantShipmentsPage(effectiveMerchantId)
            : Promise.resolve(null),
        ]);
        if (freshShipments) {
          setShipments(freshShipments.items);
          setShipmentsNextCursor(freshShipments.nextCursor);
        } else {
          setShipments((prev) =>
            prev.map((s) =>
              s.id === verifiedShipment.id ? verifiedShipment : s,
            ),
          );
        }
        syncUpdatedOrder(authoritativeOrder);
        const completedWhole =
          authoritativeOrder.state === "COMPLETED" ||
          isOrderCompleted(authoritativeOrder);
        if (
          shouldApplyAutoTabAfterRefresh(
            capturedTabEpoch,
            manualTabEpochRef.current,
          )
        ) {
          setTab(completedWhole ? "DONE" : tabForOrder(authoritativeOrder));
        }
        onNotify(
          completedWhole
            ? "核销成功 · 整单已完成"
            : "本批提货核销成功 · 订单仍有剩余明细待交付",
          "success",
        );
        return;
      }

      setShipments((prev) =>
        prev.map((s) => (s.id === verifiedShipment.id ? verifiedShipment : s)),
      );
      if (fallbackOrder) {
        const nextOrder = applyMockPickupDelta(fallbackOrder, deltaByLine);
        syncUpdatedOrder(nextOrder);
        const completedWhole = nextOrder.state === "COMPLETED";
        if (
          shouldApplyAutoTabAfterRefresh(
            capturedTabEpoch,
            manualTabEpochRef.current,
          )
        ) {
          setTab(completedWhole ? "DONE" : tabForOrder(nextOrder));
        }
        onNotify(
          completedWhole
            ? "核销成功 · 整单已完成"
            : "本批提货核销成功 · 订单仍有剩余明细待交付",
          "success",
        );
      } else {
        onNotify("本批提货核销成功", "success");
      }
    },
    [effectiveMerchantId, onNotify, syncUpdatedOrder],
  );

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
    const fallbackLoc = order.deliveryInfo?.pickupPointId
      ? ""
      : order.deliveryInfo?.address && order.deliveryInfo.address !== "—"
        ? order.deliveryInfo.address
        : "门店自提处";
    const expiresIso = new Date(Date.now() + 7 * 86400_000).toISOString();
    const tabEpochAtAction = manualTabEpochRef.current;
    setQuickBusyOrderId(order.id);
    try {
      const updated = await shipMerchantOrder(order, {
        quantities: active,
        carrier: "",
        carrierCode: "",
        trackingNo: "",
        pickupLocation: fallbackLoc,
        pickupExpiresAt: expiresIso,
      });
      syncUpdatedOrder(updated);
      if (api.isLive()) {
        await reloadFulfillment();
      } else {
        const mockShipment: MerchantShipment = {
          id: `ship_pk_${Date.now()}`,
          version: 0,
          ownerId: order.buyerId ?? "",
          merchantId: effectiveMerchantId,
          orderId: order.id,
          method: "PICKUP",
          quantities: active,
          received: {},
          carrier: "",
          carrierCode: "",
          trackingNo: "",
          trackingCorrectionCount: 0,
          previousCarrier: "",
          previousTrackingNo: "",
          fulfillmentMode: "COMPANY_WAREHOUSE",
          supplierId: "",
          pickupLocation:
            order.deliveryInfo?.pickupPointName || fallbackLoc || "门店自提处",
          pickupExpiresAt: expiresIso,
          state: "READY",
        };
        setShipments((prev) => [mockShipment, ...prev]);
      }
      if (
        shouldApplyAutoTabAfterRefresh(
          tabEpochAtAction,
          manualTabEpochRef.current,
        )
      ) {
        setTab("PICKUP_WAIT");
      }
      onNotify("已备妥并通知买家到店自提（7天内有效）", "success");
    } catch (cause) {
      onNotify(formatMerchantError(cause, "自提备货提交失败"), "warning");
    } finally {
      setQuickBusyOrderId(null);
    }
  };

  const handleStationLookup = async (rawCode = stationCode, shipment?: MerchantShipment) => {
    if (stationLookupBusy || stationVerifyBusy) return;
    setStationPreview(null);
    setStationVerifiedCode("");
    const cleanCode = rawCode.replace(/\s+/g, "");
    setStationCode(cleanCode);
    setSelectedId(null);
    stationRef.current?.scrollIntoView({ block: "start" });
    if (!canVerifyPickup || !effectiveMerchantId || !/^\d{8}$/.test(cleanCode)) {
      setStationError(!canVerifyPickup ? "当前岗位无提货码核销权限"
        : !effectiveMerchantId ? "未识别当前店铺身份，请刷新后重试" : "请输入买家出示的 8 位数字自提核销码");
      return;
    }
    setStationError("");
    setStationLookupBusy(true);
    try {
      const preview = await lookupPickupCode(effectiveMerchantId, cleanCode, {
        shipments: shipment ? [shipment] : shipments,
        orders: mergedOrders,
      });
      if (shipment && preview.shipmentId !== shipment.id) {
        setStationError("提货码与所选包裹不符，请重新核对");
        return;
      }
      setStationPreview(preview);
      setStationVerifiedCode(cleanCode);
      if (shipment) setRowPickupCodes((prev) => ({ ...prev, [shipment.id]: "" }));
    } catch (cause) {
      const msg = formatMerchantError(cause, "核查提货码失败");
      setStationError(msg);
      onNotify(msg, "warning");
    } finally {
      setStationLookupBusy(false);
    }
  };

  const handleStationConfirmHandover = async () => {
    if (!stationPreview || !stationVerifiedCode) return;
    if (!canVerifyPickup) {
      setStationError("当前岗位无提货码核销权限");
      return;
    }
    setStationError("");
    setStationVerifyBusy(true);
    const tabEpochAtHandover = manualTabEpochRef.current;
    try {
      const existingShipment = shipments.find(
        (s) => s.id === stationPreview.shipmentId,
      );
      const fallbackOrder = mergedOrders.find(
        (o) => o.id === stationPreview.orderId,
      );
      const delta = Object.fromEntries(stationPreview.lines.map((line) => [line.lineId, line.shipmentQty]));
      let verified: MerchantShipment;
      if (api.isLive()) {
        verified = await verifyMerchantPickupCode(stationPreview.shipmentId, stationVerifiedCode);
      } else {
        if (!existingShipment) throw new Error("包裹已变更，请重新查码");
        const received = { ...existingShipment.received };
        for (const [line, qty] of Object.entries(delta)) received[line] = (received[line] ?? 0) + qty;
        const done = Object.entries(existingShipment.quantities).every(([line, qty]) => received[line] === qty);
        verified = { ...existingShipment, received, version: existingShipment.version + 1, state: done ? "RECEIVED" : "READY" };
      }
      setStationPreview(null);
      setStationVerifiedCode("");
      setStationCode("");
      await syncVerifiedPickupAuthoritative(
        stationPreview.orderId,
        verified,
        delta,
        fallbackOrder,
        tabEpochAtHandover,
      );
    } catch (cause) {
      const msg = formatMerchantError(cause, "确认当面交付核销失败");
      setStationError(msg);
      onNotify(msg, "warning");
    } finally {
      setStationVerifyBusy(false);
    }
  };

  const hasMoreCursor = Boolean(ordersNextCursor || shipmentsNextCursor);

  return (
    <div className="supplier-list-page shipping-page">
      <SupplierPageHeading
        title="订单发货"
        action={
          <button
            type="button"
            className="supplier-outline-button"
            disabled={loading || filtered.length === 0}
            onClick={() => {
              exportOrders(filtered);
              onNotify("订单发货明细 CSV 已导出", "success");
            }}
          >
            <Icon name="download" size={15} />
            导出订单 CSV
          </button>
        }
      />

      {loadError && (
        <QueryErrorBanner
          error={loadError}
          onRetry={() => void reloadFulfillment()}
          title="订单包裹状态同步失败"
        />
      )}

      <SupplierKpiStrip
        className="shipping-kpis"
        items={[
          {
            label: "待发货订单",
            value: counts.WAIT,
            dot: counts.WAIT > 0 ? "orange" : "gray",
            active: tab === "WAIT",
            onClick: () => selectTabManually("WAIT"),
          },
          {
            label: "部分发货",
            value: counts.PARTIAL,
            dot: "blue",
            active: tab === "PARTIAL",
            onClick: () => selectTabManually("PARTIAL"),
          },
          {
            label: "待自提核销",
            value: loadError ? "—" : counts.PICKUP_WAIT,
            dot: counts.PICKUP_WAIT > 0 ? "orange" : "gray",
            active: tab === "PICKUP_WAIT",
            onClick: () => selectTabManually("PICKUP_WAIT"),
          },
          {
            label: "已发 / 运输中",
            value: counts.SHIPPED,
            dot: "green",
            active: tab === "SHIPPED",
            onClick: () => selectTabManually("SHIPPED"),
          },
          {
            label: "已完成",
            value: counts.DONE,
            dot: "gray",
            active: tab === "DONE",
            onClick: () => selectTabManually("DONE"),
          },
        ]}
      />

      <section ref={stationRef} className="pickup-station-banner" aria-label="到店自提核销台">
        <div className="pickup-station-top">
          <div className="pickup-station-info">
            <span className="pickup-station-icon">
              <Icon name="shop" size={20} />
            </span>
            <div>
              <b>到店自提核销台</b>
              <small>
                {readyPickupShipments.length > 0
                  ? `待自提 ${readyPickupShipments.length} 笔`
                  : "扫码或输 8 位提货码"}
              </small>
            </div>
          </div>
          <div className="pickup-station-controls">
            <input
              value={stationCode}
              maxLength={10}
              inputMode="numeric"
              disabled={!canVerifyPickup || stationLookupBusy || stationVerifyBusy}
              onChange={(e) => {
                setStationCode(e.target.value);
                setStationPreview(null);
                setStationVerifiedCode("");
                if (stationError) setStationError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleStationLookup();
                }
              }}
              placeholder="输入或扫码 8 位提货码（回车核查）"
              aria-label="自提核销台提货码"
            />
            <button
              type="button"
              className="supplier-primary-button"
              disabled={
                !canVerifyPickup || stationLookupBusy || stationVerifyBusy
              }
              title={canVerifyPickup ? undefined : "当前岗位无自提核销权限"}
              onClick={() => void handleStationLookup()}
            >
              {stationLookupBusy ? "核查中…" : "核查提货单"}
            </button>
          </div>
        </div>

        {stationError && (
          <div className="supplier-inline-error pickup-station-error" role="alert">
            <Icon name="alert" size={15} />
            <span>{stationError}</span>
          </div>
        )}

        {stationPreview && (
          <div className="pickup-preview-card" role="region" aria-label="待交付商品核对卡片">
            <div className="pickup-preview-head">
              <div className="pickup-preview-meta">
                <span>
                  订单 <CopyId id={stationPreview.orderId} />
                </span>
                <b>
                  提货人：{stationPreview.receiver || "自提客户"}
                  {stationPreview.phone && stationPreview.phone !== "—"
                    ? ` · ${stationPreview.phone}`
                    : ""}
                </b>
                <small>
                  自提点：{stationPreview.pickupLocation || "门店自提处"}
                  {stationPreview.pickupExpiresAt
                    ? ` · 有效期至 ${formatShanghaiDateTime(stationPreview.pickupExpiresAt)}`
                    : ""}
                </small>
              </div>
              <span
                className={`supplier-status-pill ${
                  stationPreview.willCompleteOrder ? "tone-green" : "tone-blue"
                }`}
              >
                {stationPreview.willCompleteOrder
                  ? "核销后整单完结"
                  : "分批提货 · 本次核销后订单仍有未结明细"}
              </span>
            </div>

            <div className="pickup-preview-lines">
              {stationPreview.lines.map((line) => (
                <div className="pickup-preview-line" key={line.lineId}>
                  <b>{line.title}</b>
                  <span>
                    本次交付 <strong>{line.shipmentQty}</strong> 件 / 订购总件数{" "}
                    {line.orderedQty} 件
                    {line.receivedQty > 0
                      ? `（此前已交接 ${line.receivedQty} 件）`
                      : ""}
                  </span>
                </div>
              ))}
            </div>

            <div className="pickup-preview-actions">
              <button
                type="button"
                className="supplier-outline-button"
                disabled={stationVerifyBusy}
                onClick={() => {
                  setStationPreview(null);
                  setStationVerifiedCode("");
                  setStationError("");
                }}
              >
                重新输入
              </button>
              <button
                type="button"
                className="supplier-primary-button"
                disabled={stationVerifyBusy || !canVerifyPickup}
                onClick={() => void handleStationConfirmHandover()}
              >
                {stationVerifyBusy ? "核销交接中…" : "确认当面交付并核销"}
              </button>
            </div>
          </div>
        )}
      </section>

      <div className="shipping-workspace">
        <section className="supplier-table-card shipping-table-card">
          <SupplierTabs
            value={tab}
            onChange={selectTabManually}
            items={[
              { value: "WAIT", label: "待发货", count: counts.WAIT },
              { value: "PARTIAL", label: "部分发货", count: counts.PARTIAL },
              {
                value: "PICKUP_WAIT",
                label: "待自提",
                count: counts.PICKUP_WAIT,
              },
              { value: "SHIPPED", label: "已发货", count: counts.SHIPPED },
              { value: "DONE", label: "已完成", count: counts.DONE },
            ]}
          />
          <div className="shipping-filter-row">
            <label className="supplier-search">
              <Icon name="search" size={17} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索订单号 / 收货联系人 / 商品名称"
                aria-label="搜索订单"
              />
            </label>
            <select
              value={warehouse}
              onChange={(event) => setWarehouse(event.target.value)}
              aria-label="发货仓库"
            >
              <option>全部仓库</option>
              {warehouses.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
            <select
              value={delivery}
              onChange={(event) => setDelivery(event.target.value)}
              aria-label="发货方式"
            >
              <option value="全部方式">全部方式</option>
              <option value="物流">快递发货</option>
              <option value="自提">到店自提</option>
            </select>
            <button
              type="button"
              className="supplier-outline-button"
              onClick={() => {
                void reloadFulfillment();
                onNotify("已同步最新发货与自提状态", "info");
              }}
            >
              <Icon name="refresh" size={15} />
              刷新
            </button>
          </div>
          {loading ? (
            <SupplierTableSkeleton rows={6} />
          ) : (
            <div className="supplier-table shipping-table">
              <div className="supplier-table-head">
                <label className="supplier-checkbox">
                  <input
                    type="checkbox"
                    aria-label="全选订单"
                    checked={
                      filtered.length > 0 &&
                      filtered.every((o) => selected.has(o.id))
                    }
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? new Set(filtered.map((order) => order.id))
                          : new Set(),
                      )
                    }
                  />
                  <i />
                </label>
                <span>订单与网点</span>
                <span>收货联系人</span>
                <span>商品与发货进度</span>
                <span>订单金额</span>
                <span>状态</span>
                <span>下单时间</span>
                <span>快捷操作</span>
              </div>
              {filtered.map((order) => {
                const lines = warehouseLines(order);
                const total = lines.reduce(
                  (sum, line) => sum + quantityToShip(line),
                  0,
                );
                const shipped = lines.reduce(
                  (sum, line) => sum + line.shipped,
                  0,
                );
                const orderShips = shipmentsByOrder.get(order.id) ?? [];
                const readyPickupShipment = orderShips.find(
                  (s) => s.method === "PICKUP" && s.state === "READY",
                );
                const hasReadyPickup = Boolean(readyPickupShipment);
                return (
                  <div
                    className={`supplier-table-row ${
                      selectedOrder?.id === order.id ? "is-selected" : ""
                    }`}
                    key={order.id}
                    onClick={() => openDetail(order.id)}
                  >
                    <label
                      className="supplier-checkbox"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(order.id)}
                        onChange={() =>
                          setSelected((previous) => {
                            const next = new Set(previous);
                            if (next.has(order.id)) next.delete(order.id);
                            else next.add(order.id);
                            return next;
                          })
                        }
                        aria-label={`选择订单${order.id}`}
                      />
                      <i />
                    </label>
                    <span className="shipping-order-id">
                      <CopyId id={order.id} />
                      <small>
                        {deliveryDisplayLabel(order.delivery)}
                        {order.deliveryInfo?.pickupPointName
                          ? ` · ${order.deliveryInfo.pickupPointName}`
                          : order.warehouse
                            ? ` · ${order.warehouse}`
                            : ""}
                      </small>
                    </span>
                    <span className="shipping-buyer">{order.buyer}</span>
                    <span className="shipping-product">
                      <MerchantProductVisual
                        product={orderVisualProduct(order, products)}
                      />
                      <span>
                        <b>{lines[0]?.title ?? order.item}</b>
                        <small>
                          应发 {total.toLocaleString()} · 已发{" "}
                          {shipped.toLocaleString()}
                        </small>
                      </span>
                    </span>
                    <span className="shipping-amount">{price(order.amount)}</span>
                    <span>
                      <i
                        className={`supplier-status-pill tone-${orderStatusTone(
                          order,
                          hasReadyPickup,
                        )}`}
                      >
                        {hasReadyPickup ? "待自提" : order.status}
                      </i>
                    </span>
                    <span>{order.createdAt}</span>
                    <span
                      className="shipping-row-actions"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {isOrderAwaitingShipment(order) && lines.some(line => availableToShip(line) > 0) ? (
                        order.delivery === "自提" && !readyPickupShipment ? (
                          <button
                            type="button"
                            className="is-primary"
                            disabled={
                              !canShip || quickBusyOrderId === order.id
                            }
                            onClick={() => void quickReadyPickup(order)}
                          >
                            {quickBusyOrderId === order.id
                              ? "通知中…"
                              : "备妥通知自提"}
                          </button>
                        ) : order.delivery === "物流" ? (
                          <button
                            type="button"
                            className="is-primary"
                            onClick={() => openShip(order.id)}
                          >
                            {isOrderPartiallyShipped(order) ? "继续发货" : "去发货"}
                          </button>
                        ) : null
                      ) : null}
                      {readyPickupShipment ? (
                        <div className="inline-pickup-verify">
                          <input
                            value={rowPickupCodes[readyPickupShipment.id] ?? ""}
                            onChange={(e) =>
                              setRowPickupCodes((prev) => ({
                                ...prev,
                                [readyPickupShipment.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void handleStationLookup(
                                  rowPickupCodes[readyPickupShipment.id] ?? "",
                                  readyPickupShipment,
                                );
                              }
                            }}
                            placeholder="提货码"
                            aria-label="列表快捷提货码输入"
                          />
                          <button
                            type="button"
                            className="is-primary"
                            disabled={
                              !canVerifyPickup ||
                              stationLookupBusy || stationVerifyBusy
                            }
                            onClick={() =>
                              void handleStationLookup(
                                rowPickupCodes[readyPickupShipment.id] ?? "",
                                readyPickupShipment,
                              )
                            }
                          >
                            核对交付数量
                          </button>
                        </div>
                      ) : (
                        !isOrderAwaitingShipment(order) && (
                          <button
                            type="button"
                            onClick={() => openDetail(order.id)}
                          >
                            查看详情
                          </button>
                        )
                      )}
                    </span>
                  </div>
                );
              })}
              {filtered.length === 0 && (
                <EmptyState
                  title="当前没有匹配订单"
                  desc="切换状态标签或调整筛选条件后再试"
                />
              )}
            </div>
          )}
          <div className="supplier-table-footer shipping-footer">
            <div>
              <span>已选 {selected.size} 单</span>
              {selected.size > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    exportOrders(
                      mergedOrders.filter((o) => selected.has(o.id)),
                    );
                    onNotify("已选订单 CSV 已导出", "success");
                  }}
                >
                  导出已选订单
                </button>
              )}
            </div>
            <div>
              <span>共 {filtered.length} 条</span>
              {hasMoreCursor && (
                <button
                  type="button"
                  className="is-primary"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                >
                  {loadingMore ? "加载中…" : "加载更多"}
                </button>
              )}
            </div>
          </div>
        </section>

        {selectedOrder && selectedProduct && (
          <OrderDrawer
            key={`${selectedOrder.id}-${drawerMode}-${editorKey}`}
            order={selectedOrder}
            product={selectedProduct}
            orderShipments={shipmentsByOrder.get(selectedOrder.id) ?? []}
            mode={drawerMode}
            canShip={canShip}
            canVerifyPickup={canVerifyPickup}
            health={health}
            onModeChange={setDrawerMode}
            onShipmentCreated={async (updated, createdMockPickup) => {
              const tabEpochAtAction = manualTabEpochRef.current;
              syncUpdatedOrder(updated);
              if (api.isLive()) {
                await reloadFulfillment();
              } else if (createdMockPickup) {
                setShipments((prev) => [createdMockPickup, ...prev]);
              }
              if (
                shouldApplyAutoTabAfterRefresh(
                  tabEpochAtAction,
                  manualTabEpochRef.current,
                )
              ) {
                setTab(
                  updated.delivery === "自提"
                    ? "PICKUP_WAIT"
                    : tabForOrder(updated),
                );
              }
              setDrawerMode("detail");
            }}
            onShipmentUpdated={async (corrected) => {
              if (api.isLive()) {
                await reloadFulfillment();
              } else {
                setShipments((prev) =>
                  prev.map((s) => (s.id === corrected.id ? corrected : s)),
                );
              }
            }}
            onPickupLookup={(shipment, code) => handleStationLookup(code, shipment)}
            onNotify={onNotify}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>
    </div>
  );
}
