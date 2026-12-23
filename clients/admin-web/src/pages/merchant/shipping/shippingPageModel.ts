import {
  isOrderAfterSalesBlocked,
  isOrderPaidActive,
  resolveOrderStatusCode,
} from "../../../domain/orderModel";
import type {
  MerchantShipment,
  PickupCodeLookupPreview,
} from "../../../queries/merchantQueries";
import type { Order, WechatShippingSyncItem } from "../../../types";
import { shortCode } from "../../../utils/format";
import {
  tabForOrder,
  warehouseLines,
  type DrawerMode,
  type ShippingTab,
} from "./shippingHelpers";

export type PickupLookupScope =
  | { kind: "station" }
  | { kind: "order"; orderId: string }
  | { kind: "shipment"; shipmentId: string; orderId: string };

export function isShippingOrderAfterSalesBlocked(order: Order): boolean {
  return (
    resolveOrderStatusCode(order) === "AFTER_SALES" ||
    isOrderAfterSalesBlocked(order)
  );
}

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
  const readyPickupOrderIds =
    typeof readyPickupOrOrderIds === "number" ? null : readyPickupOrOrderIds;
  const counts: ShippingCounts = {
    WAIT: 0,
    PARTIAL: 0,
    PICKUP_WAIT:
      typeof readyPickupOrOrderIds === "number" ? readyPickupOrOrderIds : 0,
    SHIPPED: 0,
    AFTER_SALES: 0,
    DONE: 0,
  };

  for (const order of mergedOrders) {
    const afterSalesBlocked = isShippingOrderAfterSalesBlocked(order);
    const hasActionableReadyPickup =
      !afterSalesBlocked && Boolean(readyPickupOrderIds?.has(order.id));
    if (hasActionableReadyPickup) {
      counts.PICKUP_WAIT += 1;
    }
    const tab = tabForOrder(order);
    if (tab === "SHIPPED") {
      if (!hasActionableReadyPickup) {
        counts.SHIPPED += 1;
      }
    } else if (tab !== "PICKUP_WAIT") {
      counts[tab] += 1;
    }
  }

  return counts;
}

/** 商家订单与发货列表关键词匹配（统一剥离前导 `#` 并覆盖订单短码、收货人姓名与联系电话）。 */
export function matchesShippingOrderQuery(
  order: Order,
  rawQuery: string,
): boolean {
  const needle = rawQuery.trim().replace(/^#/, "").toLowerCase();
  if (!needle) return true;
  const hay = [
    order.id,
    shortCode(order.id),
    order.buyer,
    order.item,
    order.deliveryInfo?.receiver ?? "",
    order.deliveryInfo?.phone ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(needle);
}

export function filterShippingOrders(
  mergedOrders: ReadonlyArray<Order>,
  filters: ShippingFilterState,
  readyPickupOrderIds: ReadonlySet<string>,
): Order[] {
  return mergedOrders.filter((order) => {
    const afterSalesBlocked = isShippingOrderAfterSalesBlocked(order);
    const hasActionableReadyPickup =
      !afterSalesBlocked && readyPickupOrderIds.has(order.id);
    if (filters.tab === "PICKUP_WAIT") {
      if (!hasActionableReadyPickup) return false;
    } else {
      if (filters.tab === "SHIPPED" && hasActionableReadyPickup) {
        return false;
      }
      if (tabForOrder(order) !== filters.tab) {
        return false;
      }
    }
    if (filters.query && !matchesShippingOrderQuery(order, filters.query)) {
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
