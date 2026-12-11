import {
  isOrderAfterSalesBlocked,
  isOrderAwaitingShipment,
  isOrderCompleted,
  isOrderPaidActive,
  isOrderPartiallyShipped,
  isOrderShippedOrInTransit,
  isOrderToShip,
  resolveOrderStatusCode,
} from "../../../domain/orderModel";
import type {
  MerchantShipment,
  PickupCodeLookupPreview,
} from "../../../queries/merchantQueries";
import type { Order, WechatShippingSyncItem } from "../../../types";
import {
  tabForOrder,
  warehouseLines,
  type DrawerMode,
  type ShippingTab,
} from "./shippingHelpers";

export interface ShippingFilterState {
  tab: ShippingTab;
  query: string;
  warehouse: string;
  delivery: string;
}

export interface ShippingDrawerState {
  selectedId: string | null;
  mode: DrawerMode;
  editorKey: number;
}

export interface PickupStationState {
  code: string;
  lookupBusy: boolean;
  verifyBusy: boolean;
  preview: PickupCodeLookupPreview | null;
  verifiedCode: string;
  error: string;
}

export interface ShippingQuickState {
  busyOrderId: string | null;
  rowPickupCodes: Record<string, string>;
}

export interface ShippingCounts {
  WAIT: number;
  PARTIAL: number;
  PICKUP_WAIT: number;
  SHIPPED: number;
  AFTER_SALES: number;
  DONE: number;
}

export const INITIAL_FILTER_STATE: ShippingFilterState = {
  tab: "WAIT",
  query: "",
  warehouse: "全部仓库",
  delivery: "全部方式",
};

export const INITIAL_DRAWER_STATE: ShippingDrawerState = {
  selectedId: null,
  mode: "detail",
  editorKey: 0,
};

export const INITIAL_STATION_STATE: PickupStationState = {
  code: "",
  lookupBusy: false,
  verifyBusy: false,
  preview: null,
  verifiedCode: "",
  error: "",
};

export const INITIAL_QUICK_STATE: ShippingQuickState = {
  busyOrderId: null,
  rowPickupCodes: {},
};

export function mergeActiveWarehouseOrders(
  orders: ReadonlyArray<Order>,
  pagedOrders: ReadonlyArray<Order>,
): Order[] {
  const byId = new Map<string, Order>();
  for (const ord of orders) {
    if (isOrderPaidActive(ord)) byId.set(ord.id, ord);
  }
  for (const extra of pagedOrders) {
    if (isOrderPaidActive(extra)) byId.set(extra.id, extra);
  }
  return Array.from(byId.values()).filter(
    (order) => !order.lines?.length || warehouseLines(order).length > 0,
  );
}

export function buildShipmentsByOrderMap(
  shipments: ReadonlyArray<MerchantShipment>,
): Map<string, MerchantShipment[]> {
  const map = new Map<string, MerchantShipment[]>();
  for (const s of shipments) {
    const arr = map.get(s.orderId) ?? [];
    arr.push(s);
    map.set(s.orderId, arr);
  }
  return map;
}

export function buildWechatSyncMaps(
  items: ReadonlyArray<WechatShippingSyncItem>,
): {
  byOrder: Map<string, WechatShippingSyncItem[]>;
  byShipment: Map<string, WechatShippingSyncItem>;
} {
  const byOrder = new Map<string, WechatShippingSyncItem[]>();
  const byShipment = new Map<string, WechatShippingSyncItem>();
  for (const item of items) {
    if (item.shipmentId) {
      byShipment.set(item.shipmentId, item);
    }
    if (item.orderId) {
      const list = byOrder.get(item.orderId) ?? [];
      list.push(item);
      byOrder.set(item.orderId, list);
    }
  }
  return { byOrder, byShipment };
}

export function computeShippingCounts(
  mergedOrders: ReadonlyArray<Order>,
  readyPickupOrOrderIds: number | Set<string>,
): ShippingCounts {
  const pickupWaitCount =
    typeof readyPickupOrOrderIds === "number"
      ? readyPickupOrOrderIds
      : mergedOrders.filter((order) => readyPickupOrOrderIds.has(order.id))
          .length;
  return {
    WAIT: mergedOrders.filter(
      (order) => isOrderToShip(order) && !isOrderAfterSalesBlocked(order),
    ).length,
    PARTIAL: mergedOrders.filter(
      (order) =>
        isOrderPartiallyShipped(order) && !isOrderAfterSalesBlocked(order),
    ).length,
    PICKUP_WAIT: pickupWaitCount,
    SHIPPED: mergedOrders.filter(isOrderShippedOrInTransit).length,
    AFTER_SALES: mergedOrders.filter(
      (order) =>
        resolveOrderStatusCode(order) === "AFTER_SALES" ||
        (isOrderAwaitingShipment(order) && isOrderAfterSalesBlocked(order)),
    ).length,
    DONE: mergedOrders.filter(isOrderCompleted).length,
  };
}

export function filterShippingOrders(
  mergedOrders: ReadonlyArray<Order>,
  filters: ShippingFilterState,
  readyPickupOrderIds: Set<string>,
): Order[] {
  return mergedOrders.filter((order) => {
    if (filters.tab === "PICKUP_WAIT") {
      if (!readyPickupOrderIds.has(order.id)) return false;
    } else if (tabForOrder(order) !== filters.tab) {
      return false;
    }
    if (
      filters.query &&
      !`${order.id}${order.buyer}${order.item}`
        .toLowerCase()
        .includes(filters.query.trim().toLowerCase())
    ) {
      return false;
    }
    if (
      filters.warehouse !== "全部仓库" &&
      order.warehouse !== filters.warehouse
    ) {
      return false;
    }
    if (filters.delivery !== "全部方式" && order.delivery !== filters.delivery) {
      return false;
    }
    return true;
  });
}

export function resolveQuickPickupFallbackLocation(order: Order): string {
  if (order.deliveryInfo?.pickupPointId) return "";
  return order.deliveryInfo?.address && order.deliveryInfo.address !== "—"
    ? order.deliveryInfo.address
    : "门店自提处";
}
