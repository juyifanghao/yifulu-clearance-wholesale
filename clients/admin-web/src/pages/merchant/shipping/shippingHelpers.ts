import { formatShanghaiDate } from "../../../domain/dateTime";
import {
  getOrderStatusTone,
  getShippingBucket,
  isOrderAfterSalesBlocked,
  resolveOrderStatusCode,
} from "../../../domain/orderModel";
import type { Order, OrderLineItem, Product } from "../../../types";
import { downloadCsvFile } from "../../../utils/csv";

export type ShippingTab =
  | "WAIT"
  | "PARTIAL"
  | "PICKUP_WAIT"
  | "SHIPPED"
  | "AFTER_SALES"
  | "DONE";
export type DrawerMode = "detail" | "ship";

export const warehouseLines = (order: Order) =>
  (order.lines ?? []).filter((line) => line.fulfillmentMode !== "SUPPLIER_DROPSHIP");

export const quantityToShip = (line: OrderLineItem) => line.quantity - (line.unshippedRefundedQty ?? 0);

export const availableToShip = (line: OrderLineItem) => Math.max(0, quantityToShip(line) - line.shipped - (line.frozenUnshippedQty ?? 0));

export const tabForOrder = (order: Order): ShippingTab => {
  const code = resolveOrderStatusCode(order);
  if (code === "COMPLETED") return "DONE";
  if (code === "AFTER_SALES") return "AFTER_SALES";

  const wLines = warehouseLines(order);
  if (wLines.length > 0) {
    const wTotal = wLines.reduce(
      (sum, line) => sum + Math.max(0, quantityToShip(line)),
      0,
    );
    const wShipped = wLines.reduce(
      (sum, line) => sum + Math.max(0, line.shipped),
      0,
    );
    const wRemainingBeforeFreeze = wLines.reduce(
      (sum, line) => sum + Math.max(0, quantityToShip(line) - line.shipped),
      0,
    );
    const wFrozenUnshipped = wLines.reduce(
      (sum, line) => sum + Math.max(0, line.frozenUnshippedQty ?? 0),
      0,
    );
    if (wTotal > 0 && wShipped < wTotal) {
      if (
        isOrderAfterSalesBlocked(order) ||
        (wRemainingBeforeFreeze > 0 &&
          wFrozenUnshipped >= wRemainingBeforeFreeze)
      ) {
        return "AFTER_SALES";
      }
      return wShipped === 0 ? "WAIT" : "PARTIAL";
    }
    if (wTotal > 0 && wShipped >= wTotal) {
      return "SHIPPED";
    }
  }

  if (
    (code === "TO_SHIP" || code === "PARTIALLY_SHIPPED") &&
    isOrderAfterSalesBlocked(order)
  ) {
    return "AFTER_SALES";
  }
  const bucket = getShippingBucket(order);
  return bucket === "OTHER" ? "SHIPPED" : bucket;
};

export const orderStatusTone = (order: Order, hasReadyPickup = false) => {
  if (hasReadyPickup) return "orange";
  const code = resolveOrderStatusCode(order);
  if (code === "COMPLETED") return "gray";
  if (code === "SHIPPED" || code === "IN_TRANSIT" || code === "PENDING_RECEIPT") {
    return "green";
  }
  return getOrderStatusTone(order);
};

export const deliveryDisplayLabel = (delivery: Order["delivery"]) =>
  delivery === "自提" ? "到店自提" : "快递发货";

export const formatReceiverCopyText = (order: Order): string => {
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

export const orderVisualProduct = (order: Order, products: Product[]): Product => {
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

export const exportOrders = (orders: Order[]) => {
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
    warehouseLines(order).reduce((sum, line) => sum + line.shipped, 0),
    order.status,
    order.createdAt,
    deliveryDisplayLabel(order.delivery),
  ]);
  downloadCsvFile(
    `订单发货-${formatShanghaiDate()}.csv`,
    headers,
    rows,
  );
};

export const shouldApplyAutoTabAfterRefresh = (
  capturedManualTabEpoch: number,
  currentManualTabEpoch: number,
): boolean => currentManualTabEpoch === capturedManualTabEpoch;

export function resolveOrderShipmentValidation(input: {
  delivery: Order["delivery"];
  carrier: string;
  trackingNo: string;
  pickupLocation: string;
  pickupExpiresAt: string;
  nowMs?: number;
}): { error: string; pickupExpiresIso: string | null } {
  const now = input.nowMs ?? Date.now();
  if (input.delivery === "物流") {
    if (!input.carrier.trim()) {
      return { error: "请选择或填写承运物流公司", pickupExpiresIso: null };
    }
    if (!input.trackingNo.trim()) {
      return { error: "请填写真实物流单号", pickupExpiresIso: null };
    }
    return { error: "", pickupExpiresIso: null };
  }
  if (!input.pickupLocation.trim()) {
    return { error: "请填写自提地点", pickupExpiresIso: null };
  }
  const rawExpiry = input.pickupExpiresAt.trim();
  const parsedMs = rawExpiry ? new Date(rawExpiry).getTime() : Number.NaN;
  if (!Number.isFinite(parsedMs) || parsedMs <= now) {
    return { error: "自提有效期必须晚于当前时间", pickupExpiresIso: null };
  }
  return { error: "", pickupExpiresIso: new Date(parsedMs).toISOString() };
}
