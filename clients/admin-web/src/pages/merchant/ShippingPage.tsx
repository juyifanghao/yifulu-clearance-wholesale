import { useCallback, useEffect, useMemo, useState } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import {
  CopyId,
  EmptyState,
  Icon,
  QueryErrorBanner,
  shortCode,
} from "../../components/ui";
import { api } from "../../services/api";
import type {
  HealthStatus,
  Order,
  OrderLineItem,
  Product,
  ToastMessage,
  WaybillIssueResult,
} from "../../types";
import { downloadCsvFile } from "../../utils/csv";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../utils/useRequestEpoch";
import {
  EXPRESS_CARRIER_OPTIONS,
  correctMerchantShipmentTracking,
  formatMerchantError,
  isAbortError,
  loadMerchantOrderById,
  loadMerchantOrdersPage,
  loadMerchantShipmentsPage,
  lookupPickupCode,
  resolveCarrierCode,
  shipMerchantOrder,
  verifyMerchantPickupCode,
  type MerchantShipment,
  type PickupCodeLookupPreview,
} from "./merchantApi";
import {
  SupplierDrawer,
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTableSkeleton,
  SupplierTabs,
  WaybillPreviewCard,
  copyTextToClipboard,
  formatDateTimeInput,
  price,
} from "./shared";

type ShippingTab = "WAIT" | "PARTIAL" | "PICKUP_WAIT" | "SHIPPED" | "DONE";
type DrawerMode = "detail" | "ship";

const warehouseLines = (order: Order) =>
  (order.lines ?? []).filter((line) => line.fulfillmentMode !== "SUPPLIER_DROPSHIP");

const quantityToShip = (line: OrderLineItem) => line.quantity - (line.unshippedRefundedQty ?? 0);

const availableToShip = (line: OrderLineItem) => Math.max(0, quantityToShip(line) - line.shipped - (line.frozenUnshippedQty ?? 0));

const tabForOrder = (order: Order): ShippingTab => {
  if (order.status === "待发货") return "WAIT";
  if (order.status === "部分发货") return "PARTIAL";
  if (order.status === "已完成") return "DONE";
  return "SHIPPED";
};

const orderStatusTone = (status: Order["status"], hasReadyPickup = false) => {
  if (hasReadyPickup) return "orange";
  if (status === "待发货") return "orange";
  if (status === "部分发货") return "blue";
  if (status === "已完成") return "gray";
  return "green";
};

const CARRIER_PILLS = EXPRESS_CARRIER_OPTIONS.map((item) => item.name);

const deliveryDisplayLabel = (delivery: Order["delivery"]) =>
  delivery === "自提" ? "到店自提" : "快递发货";

const formatReceiverCopyText = (order: Order): string => {
  const rec = order.deliveryInfo?.receiver || order.buyer;
  const phone =
    order.deliveryInfo?.phone && order.deliveryInfo.phone !== "—"
      ? order.deliveryInfo.phone
      : "";
  const addr = order.deliveryInfo?.pickupPointName
    ? `${order.deliveryInfo.pickupPointName} · ${order.deliveryInfo.address}`
    : (order.deliveryInfo?.address ?? "");
  return [rec, phone, addr].filter(Boolean).join(" ");
};

const orderVisualProduct = (order: Order, products: Product[]): Product => {
  const firstLine = order.lines?.[0];
  const matched = products.find(
    (product) =>
      product.id === firstLine?.stockId ||
      product.id === firstLine?.listingId ||
      product.listingId === firstLine?.listingId ||
      (firstLine && product.title.includes(firstLine.title.split(" · ")[0])),
  );
  if (matched) {
    return {
      ...matched,
      imageUrl: order.imageUrl ?? firstLine?.imageUrl ?? matched.imageUrl,
    };
  }
  return {
    id: order.id,
    title: firstLine?.title ?? order.item,
    mode: order.mode,
    status: "PUBLISHED",
    merchantId: order.merchantId ?? "m-001",
    merchantName: order.merchant,
    category: order.mode === "wholesale" ? "工程材料" : "清仓商品",
    price: order.amount,
    stock: firstLine?.quantity ?? 1,
    sold: 0,
    updatedAt: order.createdAt,
    cover: "品",
    accent: order.mode === "wholesale" ? "steel" : "wood",
    imageUrl: order.imageUrl ?? firstLine?.imageUrl,
  };
};

const exportOrders = (orders: Order[]) => {
  const headers = [
    "订单编号",
    "采购客户",
    "商品明细",
    "订单金额",
    "已发数量",
    "状态",
    "下单时间",
    "交付方式",
  ];
  const rows = orders.map((order) => [
    order.id,
    order.buyer,
    order.item,
    order.amount,
    order.lines?.reduce((sum, line) => sum + line.shipped, 0) ?? 0,
    order.status,
    order.createdAt,
    deliveryDisplayLabel(order.delivery),
  ]);
  downloadCsvFile(
    `订单发货-${new Date().toISOString().slice(0, 10)}.csv`,
    headers,
    rows,
  );
};

const applyMockPickupDelta = (
  order: Order,
  verified: MerchantShipment,
): Order => {
  const lines = (order.lines ?? []).map((line) => {
    const delta = Number(verified.quantities[line.id] ?? 0);
    const nextReceived = Math.min(line.quantity, line.received + delta);
    return {
      ...line,
      received: nextReceived,
    };
  });
  const totalQty = lines.reduce((sum, l) => sum + l.quantity, 0);
  const shippedQty = lines.reduce((sum, l) => sum + l.shipped, 0);
  const receivedQty = lines.reduce((sum, l) => sum + l.received, 0);
  const completed = totalQty > 0 && receivedQty >= totalQty;
  return {
    ...order,
    lines,
    state: completed ? "COMPLETED" : "ACTIVE",
    status: completed
      ? "已完成"
      : shippedQty < totalQty
        ? "部分发货"
        : "已发货",
    version: (order.version ?? 0) + 1,
  };
};

export function ShippingPage({
  orders,
  products,
  merchantId,
  permissions,
  loading = false,
  onOrderChange,
  onNotify,
}: {
  orders: Order[];
  products: Product[];
  merchantId?: string;
  permissions?: string[];
  loading?: boolean;
  onOrderChange: (order: Order) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState<ShippingTab>("WAIT");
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
  const [rowVerifyBusyId, setRowVerifyBusyId] = useState<string | null>(null);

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
    !permissions || permissions.includes("merchant.order.ship");
  const canVerifyPickup =
    !permissions || permissions.includes("merchant.pickup.verify");

  const { nextEpoch, isCurrent } = useRequestEpoch(effectiveMerchantId);

  useEffect(() => {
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
      byId.set(ord.id, ord);
    }
    for (const extra of pagedOrders) {
      if (!byId.has(extra.id)) {
        if (extra.status !== "待付款" && extra.status !== "已关闭") {
          byId.set(extra.id, extra);
        }
      } else {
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
      setShipments(shipPage.items);
      setShipmentsNextCursor(shipPage.nextCursor);
      setPagedOrders(
        ordPage.items.filter(
          (o) => o.status !== "待付款" && o.status !== "已关闭",
        ),
      );
      setOrdersNextCursor(ordPage.nextCursor);
      setLoadError(null);
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      setLoadError(
        classifyQueryError(cause, "读取订单包裹与自提核销状态失败，请重试"),
      );
    }
  }, [effectiveMerchantId, orders, nextEpoch, isCurrent]);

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

  const handleLoadMore = async () => {
    if (loadingMore || !effectiveMerchantId) return;
    if (!ordersNextCursor && !shipmentsNextCursor) return;
    const activeMerchant = effectiveMerchantId;
    setLoadingMore(true);
    try {
      const existingById = new Map(mergedOrders.map((o) => [o.id, o]));
      const [moreOrders, moreShips] = await Promise.all([
        ordersNextCursor
          ? loadMerchantOrdersPage(activeMerchant, {
              cursor: ordersNextCursor,
              existingById,
              fallbackMerchantName: mergedOrders[0]?.merchant,
            })
          : Promise.resolve(null),
        shipmentsNextCursor
          ? loadMerchantShipmentsPage(activeMerchant, {
              cursor: shipmentsNextCursor,
            })
          : Promise.resolve(null),
      ]);
      if (activeMerchant !== effectiveMerchantId) return;
      if (moreOrders) {
        setPagedOrders((prev) => {
          const map = new Map(prev.map((o) => [o.id, o]));
          for (const item of moreOrders.items) {
            if (item.status !== "待付款" && item.status !== "已关闭") {
              map.set(item.id, item);
            }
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
    } catch (cause) {
      onNotify(formatMerchantError(cause, "加载更多订单记录失败"), "warning");
    } finally {
      setLoadingMore(false);
    }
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
    WAIT: mergedOrders.filter((order) => order.status === "待发货").length,
    PARTIAL: mergedOrders.filter((order) => order.status === "部分发货").length,
    PICKUP_WAIT: readyPickupShipments.length,
    SHIPPED: mergedOrders.filter(
      (order) => order.status === "已发货" || order.status === "配送中",
    ).length,
    DONE: mergedOrders.filter((order) => order.status === "已完成").length,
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
      fallbackOrder?: Order,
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
          authoritativeOrder.status === "已完成";
        setTab(completedWhole ? "DONE" : tabForOrder(authoritativeOrder));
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
        const nextOrder = applyMockPickupDelta(fallbackOrder, verifiedShipment);
        syncUpdatedOrder(nextOrder);
        const completedWhole = nextOrder.state === "COMPLETED";
        setTab(completedWhole ? "DONE" : tabForOrder(nextOrder));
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
      setTab("PICKUP_WAIT");
      onNotify("已备妥并通知买家到店自提（7天内有效）", "success");
    } catch (cause) {
      onNotify(formatMerchantError(cause, "自提备货提交失败"), "warning");
    } finally {
      setQuickBusyOrderId(null);
    }
  };

  const quickVerifyRowPickup = async (
    order: Order,
    shipment: MerchantShipment,
  ) => {
    if (!canVerifyPickup) {
      onNotify("当前岗位无提货码核销权限", "warning");
      return;
    }
    const code = (rowPickupCodes[shipment.id] ?? "").trim();
    if (!code) {
      onNotify("请输入买家出示的提货码", "warning");
      return;
    }
    setRowVerifyBusyId(shipment.id);
    try {
      const verified = api.isLive()
        ? await verifyMerchantPickupCode(shipment.id, code)
        : {
            ...shipment,
            received: { ...shipment.quantities },
            state: "RECEIVED" as const,
            version: shipment.version + 1,
          };
      setRowPickupCodes((prev) => ({ ...prev, [shipment.id]: "" }));
      await syncVerifiedPickupAuthoritative(order.id, verified, order);
    } catch (cause) {
      onNotify(formatMerchantError(cause, "提货码核销未通过"), "warning");
    } finally {
      setRowVerifyBusyId(null);
    }
  };

  const handleStationLookup = async () => {
    if (!canVerifyPickup) {
      setStationError("当前岗位无提货码核销权限");
      return;
    }
    const cleanCode = stationCode.replace(/\s+/g, "");
    if (!/^\d{8}$/.test(cleanCode)) {
      setStationError("请输入买家出示的 8 位数字自提核销码");
      return;
    }
    if (!effectiveMerchantId) {
      setStationError("未识别当前店铺身份，请刷新后重试");
      return;
    }
    setStationError("");
    setStationLookupBusy(true);
    try {
      const preview = await lookupPickupCode(effectiveMerchantId, cleanCode, {
        shipments,
        orders: mergedOrders,
      });
      setStationPreview(preview);
      setStationVerifiedCode(cleanCode);
    } catch (cause) {
      setStationPreview(null);
      setStationVerifiedCode("");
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
    try {
      const existingShipment = shipments.find(
        (s) => s.id === stationPreview.shipmentId,
      );
      const fallbackOrder = mergedOrders.find(
        (o) => o.id === stationPreview.orderId,
      );
      const verified = api.isLive()
        ? await verifyMerchantPickupCode(
            stationPreview.shipmentId,
            stationVerifiedCode,
          )
        : {
            ...(existingShipment ?? {
              id: stationPreview.shipmentId,
              version: 0,
              ownerId: "",
              merchantId: stationPreview.merchantId,
              orderId: stationPreview.orderId,
              method: "PICKUP" as const,
              quantities: Object.fromEntries(
                stationPreview.lines.map((l) => [l.lineId, l.shipmentQty]),
              ),
              received: {},
              carrier: "",
              carrierCode: "",
              trackingNo: "",
              trackingCorrectionCount: 0,
              previousCarrier: "",
              previousTrackingNo: "",
              fulfillmentMode: "COMPANY_WAREHOUSE" as const,
              supplierId: "",
              pickupLocation: stationPreview.pickupLocation,
              pickupExpiresAt: stationPreview.pickupExpiresAt,
              state: "READY" as const,
            }),
            state: "RECEIVED" as const,
          };
      setStationPreview(null);
      setStationVerifiedCode("");
      setStationCode("");
      await syncVerifiedPickupAuthoritative(
        stationPreview.orderId,
        verified,
        fallbackOrder,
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
            onClick: () => setTab("WAIT"),
          },
          {
            label: "部分发货",
            value: counts.PARTIAL,
            dot: "blue",
            active: tab === "PARTIAL",
            onClick: () => setTab("PARTIAL"),
          },
          {
            label: "待自提核销",
            value: loadError ? "—" : counts.PICKUP_WAIT,
            dot: counts.PICKUP_WAIT > 0 ? "orange" : "gray",
            active: tab === "PICKUP_WAIT",
            onClick: () => setTab("PICKUP_WAIT"),
          },
          {
            label: "已发 / 运输中",
            value: counts.SHIPPED,
            dot: "green",
            active: tab === "SHIPPED",
            onClick: () => setTab("SHIPPED"),
          },
          {
            label: "已完成",
            value: counts.DONE,
            dot: "gray",
            active: tab === "DONE",
            onClick: () => setTab("DONE"),
          },
        ]}
      />

      <section className="pickup-station-banner" aria-label="到店自提核销台">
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
                    ? ` · 有效期至 ${stationPreview.pickupExpiresAt
                        .replace("T", " ")
                        .slice(0, 16)}`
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
                  : "分批提货 · 核销后仍有待备货明细"}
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
            onChange={setTab}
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
                          order.status,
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
                      {(order.status === "待发货" || order.status === "部分发货") && lines.some(line => availableToShip(line) > 0) ? (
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
                            {order.status === "部分发货" ? "继续发货" : "去发货"}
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
                                void quickVerifyRowPickup(
                                  order,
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
                              rowVerifyBusyId === readyPickupShipment.id
                            }
                            onClick={() =>
                              void quickVerifyRowPickup(
                                order,
                                readyPickupShipment,
                              )
                            }
                          >
                            {rowVerifyBusyId === readyPickupShipment.id
                              ? "核销…"
                              : "立即核销"}
                          </button>
                        </div>
                      ) : (
                        order.status !== "待发货" &&
                        order.status !== "部分发货" && (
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
              syncUpdatedOrder(updated);
              if (api.isLive()) {
                await reloadFulfillment();
              } else if (createdMockPickup) {
                setShipments((prev) => [createdMockPickup, ...prev]);
              }
              setTab(
                updated.delivery === "自提"
                  ? "PICKUP_WAIT"
                  : tabForOrder(updated),
              );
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
            onPickupVerified={async (updatedShipment) => {
              await syncVerifiedPickupAuthoritative(
                selectedOrder.id,
                updatedShipment,
                selectedOrder,
              );
            }}
            onNotify={onNotify}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>
    </div>
  );
}

function OrderDrawer({
  order,
  product,
  orderShipments,
  mode,
  canShip,
  canVerifyPickup,
  health,
  onModeChange,
  onShipmentCreated,
  onShipmentUpdated,
  onPickupVerified,
  onNotify,
  onClose,
}: {
  order: Order;
  product: Product;
  orderShipments: MerchantShipment[];
  mode: DrawerMode;
  canShip: boolean;
  canVerifyPickup: boolean;
  health?: HealthStatus | null;
  onModeChange: (mode: DrawerMode) => void;
  onShipmentCreated: (
    order: Order,
    mockPickupShipment?: MerchantShipment,
  ) => Promise<void> | void;
  onShipmentUpdated: (shipment: MerchantShipment) => Promise<void> | void;
  onPickupVerified: (shipment: MerchantShipment) => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}) {
  const lines = warehouseLines(order);
  const [extension, setExtension] = useState({ shipmentId: "", expiresAt: "", reason: "" });
  const [splitShipping, setSplitShipping] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, number>>(
    Object.fromEntries(
      lines.map((line) => [line.id, availableToShip(line)]),
    ),
  );
  const [carrier, setCarrier] = useState("顺丰速运");
  const [trackingNo, setTrackingNo] = useState("");
  const [pickupLocation, setPickupLocation] = useState(() => {
    const snappedName = order.deliveryInfo?.pickupPointName;
    const addr = order.deliveryInfo?.address;
    if (snappedName && addr && addr !== "—") return `${snappedName} · ${addr}`;
    if (addr && addr !== "—") return addr;
    return `${order.warehouse ?? "默认门店"} · 自提处`;
  });
  const [pickupExpiresAt, setPickupExpiresAt] = useState(
    formatDateTimeInput(new Date(Date.now() + 7 * 86400_000)),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copiedAddr, setCopiedAddr] = useState(false);

  const [pickupCodes, setPickupCodes] = useState<Record<string, string>>({});
  const [verifyingShipmentId, setVerifyingShipmentId] = useState<string | null>(
    null,
  );
  const [pickupError, setPickupError] = useState("");

  // Inline tracking correction inside OrderDrawer
  const [correctingShipmentId, setCorrectingShipmentId] = useState<
    string | null
  >(null);
  const [correctCarrier, setCorrectCarrier] = useState("顺丰速运");
  const [correctTrackingNo, setCorrectTrackingNo] = useState("");
  const [correctReason, setCorrectReason] = useState("");
  const [correctBusy, setCorrectBusy] = useState(false);
  const [correctError, setCorrectError] = useState("");

  // Sandbox / online electronic waybill issuance & inline shipment tracking
  const [waybillBusy, setWaybillBusy] = useState(false);
  const [issuedWaybill, setIssuedWaybill] = useState<WaybillIssueResult | null>(
    null,
  );
  const [trackingMap, setTrackingMap] = useState<
    Record<
      string,
      {
        loading: boolean;
        error: string;
        provider?: string;
        state?: string;
        events?: Array<{
          time?: string;
          description?: string;
          location?: string;
        }>;
      }
    >
  >({});

  const handleIssueWaybill = async () => {
    if (!canShip || !api.isLive() || !order.merchantId) return;
    const resolvedCode = resolveCarrierCode(carrier.trim()) || "SF";
    setError("");
    setWaybillBusy(true);
    try {
      const res = await api.issueWaybill({
        merchantId: order.merchantId,
        orderId: order.id,
        carrierCode: resolvedCode,
      }, lines.reduce((total, line) => total + line.shipped, 0));
      setTrackingNo(res.trackingNo);
      setIssuedWaybill(res);
      onNotify(
        res.provider === "SIMULATOR"
          ? `已生成模拟电子面单 ${res.trackingNo}`
          : `已获取电子面单 ${res.trackingNo}`,
        "success",
      );
    } catch (cause) {
      setError(formatMerchantError(cause, "获取电子面单失败，请手动输入运单号"));
    } finally {
      setWaybillBusy(false);
    }
  };

  const handleLoadShipmentTracking = async (shipmentId: string) => {
    if (!api.isLive()) return;
    setTrackingMap((prev) => ({
      ...prev,
      [shipmentId]: { loading: true, error: "" },
    }));
    try {
      const res = (await api.loadShipmentTracking(shipmentId)) as {
        provider?: string;
        state?: string;
        events?: Array<{
          time?: string;
          description?: string;
          location?: string;
        }>;
      };
      setTrackingMap((prev) => ({
        ...prev,
        [shipmentId]: {
          loading: false,
          error: "",
          provider: res?.provider,
          state: res?.state,
          events: Array.isArray(res?.events) ? res.events : [],
        },
      }));
    } catch (cause) {
      setTrackingMap((prev) => ({
        ...prev,
        [shipmentId]: {
          loading: false,
          error: formatMerchantError(cause, "当前环境暂未开通实时物流轨迹查询"),
        },
      }));
    }
  };

  const total = lines.reduce((sum, line) => sum + quantityToShip(line), 0);
  const shipped = lines.reduce((sum, line) => sum + line.shipped, 0);
  const remaining = lines.reduce((sum, line) => sum + availableToShip(line), 0);

  const dirty =
    (mode === "ship" && Boolean(trackingNo.trim())) ||
    Boolean(correctingShipmentId && correctReason.trim());

  const handleCopyReceiver = async () => {
    const ok = await copyTextToClipboard(formatReceiverCopyText(order));
    if (ok) {
      setCopiedAddr(true);
      window.setTimeout(() => setCopiedAddr(false), 1500);
      onNotify("收件人联系信息已复制", "success");
    } else {
      onNotify("当前环境不支持自动复制，请手动复制", "warning");
    }
  };

  const confirmShipment = async () => {
    if (!canShip) {
      setError("当前账号没有发货权限");
      return;
    }
    const active = Object.fromEntries(
      Object.entries(quantities).filter(([, value]) => value > 0),
    );
    if (Object.keys(active).length === 0) {
      setError("请至少填写一个商品本次发货数量");
      return;
    }
    for (const line of lines) {
      const value = Number(quantities[line.id] ?? 0);
      const max = availableToShip(line);
      if (!Number.isInteger(value) || value < 0 || value > max) {
        setError(`“${line.title}”本次发货数量超出可发范围`);
        return;
      }
    }
    if (order.delivery === "物流") {
      if (!carrier.trim()) {
        setError("请选择或填写承运物流公司");
        return;
      }
      if (!trackingNo.trim()) {
        setError("请填写真实物流单号");
        return;
      }
    } else {
      if (!pickupLocation.trim()) {
        setError("请填写自提地点");
        return;
      }
      if (new Date(pickupExpiresAt).getTime() <= Date.now()) {
        setError("自提有效期必须晚于当前时间");
        return;
      }
    }
    setError("");
    setBusy(true);
    try {
      const expiresIso = new Date(pickupExpiresAt).toISOString();
      const resolvedCarrier = carrier.trim();
      const resolvedCode = resolveCarrierCode(resolvedCarrier);
      const updated = await shipMerchantOrder(order, {
        quantities: active,
        carrier: resolvedCarrier,
        carrierCode: resolvedCode,
        trackingNo: trackingNo.trim(),
        pickupLocation: pickupLocation.trim(),
        pickupExpiresAt: expiresIso,
      });
      const mockPickup: MerchantShipment | undefined =
        !api.isLive() && order.delivery === "自提"
          ? {
              id: `ship_pk_${Date.now()}`,
              version: 0,
              ownerId: order.buyerId ?? "",
              merchantId: order.merchantId ?? "",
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
              pickupLocation: pickupLocation.trim(),
              pickupExpiresAt: expiresIso,
              state: "READY",
            }
          : undefined;
      await onShipmentCreated(updated, mockPickup);
      onNotify(
        order.delivery === "自提"
          ? "已通知买家到店凭码自提"
          : "物流单号已录入并完成发货",
        "success",
      );
    } catch (cause) {
      setError(formatMerchantError(cause, "发货提交失败，请重试"));
    } finally {
      setBusy(false);
    }
  };

  const submitTrackingCorrection = async (shipment: MerchantShipment) => {
    if (!canShip) {
      setCorrectError("当前岗位无修改物流单号权限");
      return;
    }
    if (
      !correctCarrier.trim() ||
      !correctTrackingNo.trim() ||
      !correctReason.trim()
    ) {
      setCorrectError("请完整填写快递公司、新运单号及更正原因");
      return;
    }
    setCorrectError("");
    setCorrectBusy(true);
    try {
      const resolvedCarrier = correctCarrier.trim();
      const resolvedCode = resolveCarrierCode(resolvedCarrier);
      const updatedShipment = api.isLive()
        ? await correctMerchantShipmentTracking({
            shipmentId: shipment.id,
            carrier: resolvedCarrier,
            carrierCode: resolvedCode,
            trackingNo: correctTrackingNo.trim(),
            reason: correctReason.trim(),
          })
        : {
            ...shipment,
            version: shipment.version + 1,
            previousCarrier: shipment.carrier,
            previousTrackingNo: shipment.trackingNo,
            carrier: resolvedCarrier,
            carrierCode: resolvedCode,
            trackingNo: correctTrackingNo.trim(),
            trackingCorrectionCount: (shipment.trackingCorrectionCount ?? 0) + 1,
          };
      await onShipmentUpdated(updatedShipment);
      setCorrectingShipmentId(null);
      onNotify("物流运单号已更正", "success");
    } catch (cause) {
      setCorrectError(formatMerchantError(cause, "更正物流单号失败"));
    } finally {
      setCorrectBusy(false);
    }
  };

  const handleVerifyPickup = async (shipment: MerchantShipment) => {
    if (!canVerifyPickup) {
      setPickupError("当前岗位无核销提货码权限");
      return;
    }
    const code = (pickupCodes[shipment.id] ?? "").trim();
    if (!code) {
      setPickupError("请输入买家出示的自提核销码");
      return;
    }
    setPickupError("");
    setVerifyingShipmentId(shipment.id);
    try {
      const verified = api.isLive()
        ? await verifyMerchantPickupCode(shipment.id, code)
        : {
            ...shipment,
            received: { ...shipment.quantities },
            state: "RECEIVED" as const,
            version: shipment.version + 1,
          };
      setPickupCodes((prev) => ({ ...prev, [shipment.id]: "" }));
      await onPickupVerified(verified);
    } catch (cause) {
      setPickupError(formatMerchantError(cause, "提货码核销未通过"));
    } finally {
      setVerifyingShipmentId(null);
    }
  };

  return (
    <SupplierDrawer
      title={mode === "detail" ? "订单详情" : "录单发货"}
      subtitle={`订单 #${shortCode(order.id)} · ${order.status}`}
      dirty={dirty}
      busy={busy || correctBusy || verifyingShipmentId !== null}
      onClose={onClose}
      className="order-drawer"
    >
      <div className="order-drawer-scroll">
        <div className="order-drawer-product">
          <MerchantProductVisual product={product} />
          <div>
            <b>{lines[0]?.title ?? order.item}</b>
            <span>
              {order.deliveryInfo?.pickupPointName
                ? `${order.deliveryInfo.pickupPointName} · ${order.deliveryInfo.address}`
                : (order.deliveryInfo?.address ?? "—")}
            </span>
            <small>
              应发 {total.toLocaleString()} · 已发 {shipped.toLocaleString()}
            </small>
          </div>
        </div>

        <div className="order-section-head">
          <span className="order-section-title">收件与交付信息</span>
          <button
            type="button"
            className="copy-action-btn"
            onClick={() => void handleCopyReceiver()}
          >
            {copiedAddr ? "已复制收件信息" : "复制收件信息"}
          </button>
        </div>

        {mode === "detail" ? (
          <dl className="order-info-list">
            <div>
              <dt>订单编号</dt>
              <dd>
                <CopyId id={order.id} />
              </dd>
            </div>
            <div>
              <dt>收货联系人</dt>
              <dd>
                {order.deliveryInfo?.receiver || order.buyer}
                {order.deliveryInfo?.phone && order.deliveryInfo.phone !== "—"
                  ? ` · ${order.deliveryInfo.phone}`
                  : ""}
              </dd>
            </div>
            <div>
              <dt>收货 / 自提地址</dt>
              <dd>
                {order.deliveryInfo?.pickupPointName
                  ? `${order.deliveryInfo.pickupPointName} · ${order.deliveryInfo.address}`
                  : (order.deliveryInfo?.address ?? "—")}
              </dd>
            </div>
            <div>
              <dt>交付方式</dt>
              <dd>{deliveryDisplayLabel(order.delivery)}</dd>
            </div>
            <div>
              <dt>订单总额</dt>
              <dd className="is-price">{price(order.amount)}</dd>
            </div>
          </dl>
        ) : (
          <div className="shipment-compact-info">
            <div>
              <span>收货联系人</span>
              <b>
                {order.deliveryInfo?.receiver || order.buyer}
                {order.deliveryInfo?.phone && order.deliveryInfo.phone !== "—"
                  ? ` · ${order.deliveryInfo.phone}`
                  : ""}
              </b>
            </div>
            <div>
              <span>详细地址</span>
              <b>{order.deliveryInfo?.address ?? "—"}</b>
            </div>
          </div>
        )}

        <div className="fulfillment-progress">
          <div>
            <span>商品发货进度</span>
            <b>
              {shipped.toLocaleString()} / {total.toLocaleString()} 件
            </b>
          </div>
          <svg
            className="fulfillment-progress-svg"
            viewBox="0 0 100 6"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <rect x="0" y="0" width="100" height="6" rx="3" fill="#ebeff5" />
            <rect
              x="0"
              y="0"
              width={total ? Math.min(100, (shipped / total) * 100) : 0}
              height="6"
              rx="3"
              fill="#ff5b0a"
            />
          </svg>
        </div>

        {mode === "detail" ? (
          <>
            <div className="order-section-title">商品明细</div>
            <div className="order-line-list">
              {lines.map((line) => (
                <div key={line.id}>
                  <span>
                    <b>{line.title}</b>
                    <small>
                      应发 {quantityToShip(line).toLocaleString()} · 已发{" "}
                      {line.shipped.toLocaleString()}
                      {(line.frozenUnshippedQty ?? 0) > 0 && ` · 待核实暂缓发货 ${line.frozenUnshippedQty} 件`}
                      {line.received > 0
                        ? ` · 已签收 ${line.received.toLocaleString()}`
                        : ""}
                    </small>
                  </span>
                  <b>{price(line.amount)}</b>
                </div>
              ))}
            </div>

            {orderShipments.length > 0 && (
              <>
                <div className="order-section-title">包裹与自提记录</div>
                <div className="merchant-shipment-list">
                  {orderShipments.map((shipment) => {
                    const isReadyPickup =
                      shipment.method === "PICKUP" &&
                      shipment.state === "READY";
                    const canCorrectExpress =
                      shipment.method === "SHIP" &&
                      shipment.state === "SHIPPED" &&
                      (shipment.trackingCorrectionCount ?? 0) < 1 &&
                      canShip;
                    const isEditingCorrect =
                      correctingShipmentId === shipment.id;
                    return (
                      <div
                        className="merchant-shipment-card"
                        key={shipment.id}
                      >
                        <div className="merchant-shipment-head">
                          <b>
                            {shipment.method === "PICKUP"
                              ? `门店自提单 #${shortCode(shipment.id)}`
                              : `${shipment.carrier} · ${shipment.trackingNo}`}
                          </b>
                          <div className="merchant-shipment-badges">
                            {shipment.method === "SHIP" && api.isLive() && (
                              <button
                                type="button"
                                className="copy-action-btn"
                                disabled={Boolean(
                                  trackingMap[shipment.id]?.loading,
                                )}
                                onClick={() =>
                                  void handleLoadShipmentTracking(shipment.id)
                                }
                              >
                                {trackingMap[shipment.id]?.loading
                                  ? "查询中…"
                                  : trackingMap[shipment.id]
                                    ? "刷新轨迹"
                                    : "查看物流轨迹"}
                              </button>
                            )}
                            {canCorrectExpress && !isEditingCorrect && (
                              <button
                                type="button"
                                className="copy-action-btn"
                                onClick={() => {
                                  setCorrectError("");
                                  setCorrectCarrier(shipment.carrier);
                                  setCorrectTrackingNo(shipment.trackingNo);
                                  setCorrectReason("");
                                  setCorrectingShipmentId(shipment.id);
                                }}
                              >
                                更正单号
                              </button>
                            )}
                            <i
                              className={`supplier-status-pill ${
                                shipment.state === "RECEIVED"
                                  ? "tone-green"
                                  : isReadyPickup
                                    ? "tone-orange"
                                    : "tone-blue"
                              }`}
                            >
                              {shipment.state === "READY"
                                ? "待自提"
                                : shipment.state === "RECEIVED"
                                  ? "已交接"
                                  : "运输中"}
                            </i>
                          </div>
                        </div>
                        {shipment.previousTrackingNo && (
                          <small>
                            更正前原单号：{shipment.previousCarrier}{" "}
                            {shipment.previousTrackingNo}
                          </small>
                        )}
                        {shipment.method === "SHIP" &&
                          trackingMap[shipment.id] && (
                            <div className="merchant-tracking-box">
                              {trackingMap[shipment.id].loading ? (
                                <small>正在查询物流轨迹节点…</small>
                              ) : trackingMap[shipment.id].error ? (
                                <small>{trackingMap[shipment.id].error}</small>
                              ) : (
                                <>
                                  {trackingMap[shipment.id].provider ===
                                    "SIMULATOR" && (
                                    <div className="merchant-tracking-sandbox">
                                      模拟物流沙箱轨迹（SIMULATOR）· 非真实快递数据
                                    </div>
                                  )}
                                  <ul className="merchant-tracking-list">
                                    {(
                                      trackingMap[shipment.id].events ?? []
                                    ).map((ev, idx) => (
                                      <li key={idx}>
                                        {ev.description || "轨迹更新"}
                                        <small>
                                          {(ev.time || "")
                                            .replace("T", " ")
                                            .slice(0, 16)}
                                          {ev.location
                                            ? ` · ${ev.location}`
                                            : ""}
                                        </small>
                                      </li>
                                    ))}
                                  </ul>
                                </>
                              )}
                            </div>
                          )}
                        {shipment.method === "PICKUP" && (
                          <small>
                            自提门店：{shipment.pickupLocation || "门店自提处"} ·
                            有效期至{" "}
                            {shipment.pickupExpiresAt
                              .replace("T", " ")
                              .slice(0, 16)}
                          </small>
                        )}

                        {api.isLive() && canShip && shipment.method === "PICKUP" && shipment.state === "READY" && (
                          extension.shipmentId !== shipment.id
                            ? <button type="button" onClick={() => setExtension({shipmentId: shipment.id, expiresAt: "", reason: ""})}>延长自提期限</button>
                            : <div className="merchant-pickup-verify-box">
                                <label>新截止时间<input type="datetime-local" value={extension.expiresAt}
                                  onChange={e => setExtension({...extension, expiresAt: e.target.value})} /></label>
                                <label>延期原因<input value={extension.reason}
                                  onChange={e => setExtension({...extension, reason: e.target.value})} /></label>
                                <button type="button" disabled={busy || !extension.reason.trim() || !extension.expiresAt}
                                  onClick={async () => {
                                    setBusy(true);
                                    try {
                                      const expiresAt = new Date(extension.expiresAt).toISOString();
                                      await api.runCommand("shipment.extendPickup", {shipmentId: shipment.id, pickupExpiresAt: expiresAt, reason: extension.reason.trim()});
                                      await onShipmentUpdated({...shipment, pickupExpiresAt: expiresAt});
                                      setExtension({shipmentId: "", expiresAt: "", reason: ""});
                                      onNotify("自提期限已更新，原提货码继续有效", "success");
                                    } catch (cause) { onNotify(formatMerchantError(cause, "自提延期失败"), "warning"); }
                                    finally { setBusy(false); }
                                  }}>确认延期</button>
                              </div>
                        )}

                        {isEditingCorrect && (
                          <div className="merchant-pickup-verify-box">
                            <div className="quick-pill-bar">
                              {CARRIER_PILLS.map((pill) => (
                                <button
                                  type="button"
                                  key={pill}
                                  className={`quick-pill ${
                                    correctCarrier === pill ? "is-active" : ""
                                  }`}
                                  onClick={() => setCorrectCarrier(pill)}
                                >
                                  {pill}
                                </button>
                              ))}
                            </div>
                            <div className="quote-field-grid">
                              <label className="supplier-form-field">
                                <span>快递公司 *</span>
                                <input
                                  value={correctCarrier}
                                  onChange={(e) =>
                                    setCorrectCarrier(e.target.value)
                                  }
                                />
                              </label>
                              <label className="supplier-form-field">
                                <span>新物流单号 *</span>
                                <input
                                  value={correctTrackingNo}
                                  onChange={(e) =>
                                    setCorrectTrackingNo(e.target.value)
                                  }
                                />
                              </label>
                              <label className="supplier-form-field supplier-field-span-2">
                                <span>更正原因 *</span>
                                <input
                                  value={correctReason}
                                  onChange={(e) =>
                                    setCorrectReason(e.target.value)
                                  }
                                  placeholder="例如：重打面单更换运单号"
                                />
                              </label>
                            </div>
                            {correctError && (
                              <div className="supplier-inline-error">
                                <Icon name="alert" size={15} />
                                {correctError}
                              </div>
                            )}
                            <div className="merchant-action-pair">
                              <button
                                type="button"
                                className="supplier-outline-button supplier-btn-xs"
                                disabled={correctBusy}
                                onClick={() => setCorrectingShipmentId(null)}
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                className="supplier-primary-button supplier-btn-xs"
                                disabled={correctBusy}
                                onClick={() =>
                                  void submitTrackingCorrection(shipment)
                                }
                              >
                                {correctBusy ? "保存中…" : "确认更正"}
                              </button>
                            </div>
                          </div>
                        )}

                        {isReadyPickup && (
                          <div className="merchant-pickup-verify-box">
                            <label className="supplier-form-field">
                              <span>8位提货码核销</span>
                              <div className="merchant-pickup-verify-row">
                                <input
                                  value={pickupCodes[shipment.id] ?? ""}
                                  onChange={(e) => {
                                    setPickupError("");
                                    setPickupCodes((prev) => ({
                                      ...prev,
                                      [shipment.id]: e.target.value,
                                    }));
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      void handleVerifyPickup(shipment);
                                    }
                                  }}
                                  placeholder="输入提货码"
                                  aria-label="核销提货码输入框"
                                />
                                <button
                                  type="button"
                                  className="supplier-primary-button"
                                  disabled={
                                    !canVerifyPickup ||
                                    verifyingShipmentId === shipment.id
                                  }
                                  title={
                                    canVerifyPickup
                                      ? undefined
                                      : "当前岗位无自提核销权限"
                                  }
                                  onClick={() =>
                                    void handleVerifyPickup(shipment)
                                  }
                                >
                                  {verifyingShipmentId === shipment.id
                                    ? "核销中…"
                                    : "立即核销"}
                                </button>
                              </div>
                            </label>
                            {pickupError && (
                              <div className="supplier-inline-error pickup-verify-error">
                                <Icon name="alert" size={15} />
                                {pickupError}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </>
        ) : (
          <>
            {order.delivery === "物流" ? (
              <>
                <div className="shipment-carrier-section">
                  <div className="order-section-title">物流公司</div>
                  <div className="quick-pill-bar mb-10">
                    {CARRIER_PILLS.map((pill) => (
                      <button
                        type="button"
                        key={pill}
                        className={`quick-pill ${
                          carrier === pill ? "is-active" : ""
                        }`}
                        onClick={() => setCarrier(pill)}
                      >
                        {pill}
                      </button>
                    ))}
                  </div>
                  <label className="supplier-form-field">
                    <span>
                      快递物流公司 <em>*</em>
                    </span>
                    <input
                      value={carrier}
                      onChange={(event) => setCarrier(event.target.value)}
                      placeholder="输入快递或快运公司名称"
                    />
                  </label>
                </div>

                <div className="shipment-logistics">
                  <label className="supplier-form-field">
                    <span>
                      物流运单号 <em>*</em>
                    </span>
                    <input
                      value={trackingNo}
                      data-autofocus="true"
                      onChange={(event) => setTrackingNo(event.target.value)}
                      placeholder="请填写真实物流单号"
                    />
                  </label>
                  {api.isLive() && health?.waybillConfigured && canShip && (
                    <div className="waybill-action-row">
                      <span>
                        {health.waybillProvider === "SIMULATOR"
                          ? "模拟电子面单沙箱"
                          : "在线电子面单"}
                      </span>
                      <button
                        type="button"
                        className="supplier-outline-button supplier-btn-xs"
                        disabled={waybillBusy || busy}
                        onClick={() => void handleIssueWaybill()}
                      >
                        {waybillBusy
                          ? "取号中…"
                          : health.waybillProvider === "SIMULATOR"
                            ? "一键获取模拟电子面单"
                            : "一键获取电子面单"}
                      </button>
                    </div>
                  )}
                  {issuedWaybill && (
                    <WaybillPreviewCard waybill={issuedWaybill} />
                  )}
                </div>
              </>
            ) : (
              <div className="supplier-form-grid-2 mt-12">
                <label className="supplier-form-field">
                  <span>自提门店地点</span>
                  <input
                    value={pickupLocation}
                    onChange={(event) => setPickupLocation(event.target.value)}
                  />
                </label>
                <label className="supplier-form-field">
                  <span>自提有效期（默认7天）</span>
                  <input
                    type="datetime-local"
                    value={pickupExpiresAt}
                    onChange={(event) => setPickupExpiresAt(event.target.value)}
                  />
                </label>
              </div>
            )}

            <div className="split-ship-box">
              <div className="split-ship-summary">
                <span>
                  本次可发：共 <b>{remaining.toLocaleString()}</b> 件
                </span>
                <button
                  type="button"
                  className="copy-action-btn"
                  onClick={() => setSplitShipping((prev) => !prev)}
                >
                  {splitShipping ? "收起分批设置" : "拆单分批发货"}
                </button>
              </div>
              {splitShipping && (
                <div className="shipment-quantity-list mt-10">
                  {lines.map((line) => {
                    const max = availableToShip(line);
                    return (
                      <label key={line.id}>
                        <span>
                          <b>{line.title}</b>
                          <small>待发 {max.toLocaleString()} 件</small>
                        </span>
                        <div className="supplier-suffix-input">
                          <input
                            value={quantities[line.id] ?? 0}
                            inputMode="numeric"
                            aria-label={`${line.title}本次发货数量`}
                            onChange={(event) =>
                              setQuantities((previous) => ({
                                ...previous,
                                [line.id]: Number(event.target.value),
                              }))
                            }
                          />
                          <i>件</i>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {error && (
              <div className="supplier-inline-error">
                <Icon name="alert" size={15} />
                {error}
              </div>
            )}
          </>
        )}
      </div>
      <div className="supplier-drawer-footer order-drawer-footer">
        {mode === "detail" ? (
          <>
            <button
              type="button"
              className="supplier-outline-button"
              onClick={onClose}
            >
              关闭
            </button>
            {(order.status === "待发货" || order.status === "部分发货") &&
              (order.delivery === "自提" ? (
                <button
                  type="button"
                  className="supplier-primary-button wide"
                  disabled={!canShip || busy}
                  onClick={() => void confirmShipment()}
                >
                  {busy
                    ? "通知中…"
                    : canShip
                      ? "备妥通知自提"
                      : "无发货权限"}
                </button>
              ) : (
                <button
                  type="button"
                  className="supplier-primary-button wide"
                  disabled={!canShip}
                  onClick={() => onModeChange("ship")}
                >
                  {canShip
                    ? order.status === "部分发货"
                      ? "继续发货"
                      : "去发货"
                    : "无发货权限"}
                </button>
              ))}
          </>
        ) : (
          <>
            <button
              type="button"
              className="supplier-outline-button"
              disabled={busy}
              onClick={() => onModeChange("detail")}
            >
              返回详情
            </button>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={!canShip || busy}
              onClick={() => void confirmShipment()}
            >
              {busy ? "提交中…" : "确认发货"}
            </button>
          </>
        )}
      </div>
    </SupplierDrawer>
  );
}
