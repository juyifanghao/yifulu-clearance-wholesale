import {
  isOrderCompleted,
  isOrderPaidActive,
  isOrderPartiallyShipped,
  isOrderShippedOrInTransit,
  isOrderToShip,
} from "../../../domain/orderModel";
import type { Order } from "../../../types";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import type {
  MerchantShipment,
  PickupCodeLookupPreview,
} from "../api/merchantShippingApi";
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

export interface ShippingDataState {
  shipments: MerchantShipment[];
  shipmentsNextCursor: string | null;
  pagedOrders: Order[];
  ordersNextCursor: string | null;
  loadingMore: boolean;
  loadError: QueryErrorInfo | null;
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

export const INITIAL_DATA_STATE: ShippingDataState = {
  shipments: [],
  shipmentsNextCursor: null,
  pagedOrders: [],
  ordersNextCursor: null,
  loadingMore: false,
  loadError: null,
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
  orders: Order[],
  pagedOrders: Order[],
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
  shipments: MerchantShipment[],
): Map<string, MerchantShipment[]> {
  const map = new Map<string, MerchantShipment[]>();
  for (const s of shipments) {
    const arr = map.get(s.orderId) ?? [];
    arr.push(s);
    map.set(s.orderId, arr);
  }
  return map;
}

export function computeShippingCounts(
  mergedOrders: Order[],
  readyPickupOrOrderIds: number | Set<string>,
): ShippingCounts {
  const pickupWaitCount =
    typeof readyPickupOrOrderIds === "number"
      ? readyPickupOrOrderIds
      : mergedOrders.filter((order) => readyPickupOrOrderIds.has(order.id)).length;
  return {
    WAIT: mergedOrders.filter(isOrderToShip).length,
    PARTIAL: mergedOrders.filter(isOrderPartiallyShipped).length,
    PICKUP_WAIT: pickupWaitCount,
    SHIPPED: mergedOrders.filter(isOrderShippedOrInTransit).length,
    DONE: mergedOrders.filter(isOrderCompleted).length,
  };
}

export function filterShippingOrders(
  mergedOrders: Order[],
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

export function mergeOrdersPage(prev: Order[], incoming: Order[]): Order[] {
  const map = new Map(prev.map((o) => [o.id, o]));
  for (const item of incoming) {
    if (isOrderPaidActive(item)) map.set(item.id, item);
  }
  return Array.from(map.values());
}

export function mergeShipmentsPage(
  prev: MerchantShipment[],
  incoming: MerchantShipment[],
): MerchantShipment[] {
  const seen = new Set(prev.map((s) => s.id));
  return [...prev, ...incoming.filter((s) => !seen.has(s.id))];
}

export function resolveQuickPickupFallbackLocation(order: Order): string {
  if (order.deliveryInfo?.pickupPointId) return "";
  return order.deliveryInfo?.address && order.deliveryInfo.address !== "—"
    ? order.deliveryInfo.address
    : "门店自提处";
}

export function buildMockQuickPickupShipment(
  order: Order,
  merchantId: string,
  active: Record<string, number>,
  fallbackLoc: string,
  expiresIso: string,
): MerchantShipment {
  return {
    id: `ship_pk_${Date.now()}`,
    version: 0,
    ownerId: order.buyerId ?? "",
    merchantId,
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
}

export function applyMockStationHandover(
  existingShipment: MerchantShipment,
  delta: Record<string, number>,
): MerchantShipment {
  const received = { ...existingShipment.received };
  for (const [line, qty] of Object.entries(delta)) {
    received[line] = (received[line] ?? 0) + qty;
  }
  const done = Object.entries(existingShipment.quantities).every(
    ([line, qty]) => received[line] === qty,
  );
  return {
    ...existingShipment,
    received,
    version: existingShipment.version + 1,
    state: done ? "RECEIVED" : "READY",
  };
}

export interface ShippingOpGuard {
  isCurrent: () => boolean;
  finish: (onClear: () => void) => void;
}

export interface ShippingWriteGate {
  activate: () => void;
  dispose: () => void;
  resetMerchant: (merchantId: string) => void;
  isCurrentMerchant: (merchantId: string) => boolean;
  beginQuickShip: (merchantId: string) => ShippingOpGuard | null;
  beginStationOp: (merchantId: string) => ShippingOpGuard | null;
}

export function createShippingWriteGate(): ShippingWriteGate {
  let mounted = true;
  let activeMerchantId = "";
  let quickGen = 0;
  let quickBusy = false;
  let stationGen = 0;
  let stationBusy = false;

  return {
    activate: () => { mounted = true; },
    dispose: () => { mounted = false; },
    resetMerchant: (merchantId) => {
      activeMerchantId = merchantId;
      quickGen += 1;
      quickBusy = false;
      stationGen += 1;
      stationBusy = false;
    },
    isCurrentMerchant: (merchantId) => mounted && activeMerchantId === merchantId,
    beginQuickShip: (merchantId) => {
      if (quickBusy) return null;
      const gen = ++quickGen;
      quickBusy = true;
      return {
        isCurrent: () => mounted && quickGen === gen && activeMerchantId === merchantId,
        finish: (onClear) => {
          if (quickGen !== gen) return;
          quickBusy = false;
          if (mounted) onClear();
        },
      };
    },
    beginStationOp: (merchantId) => {
      if (stationBusy) return null;
      const gen = ++stationGen;
      stationBusy = true;
      return {
        isCurrent: () => mounted && stationGen === gen && activeMerchantId === merchantId,
        finish: (onClear) => {
          if (stationGen !== gen) return;
          stationBusy = false;
          if (mounted) onClear();
        },
      };
    },
  };
}
