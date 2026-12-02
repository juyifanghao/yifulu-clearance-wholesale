import { formatShanghaiDate } from "../../../domain/dateTime";
import {
  getOrderStatusTone,
  getShippingBucket,
  orderStatusLabel,
  resolveOrderStatusCode,
} from "../../../domain/orderModel";
import type { Order, OrderLineItem, Product } from "../../../types";
import { downloadCsvFile } from "../../../utils/csv";

export type ShippingTab = "WAIT" | "PARTIAL" | "PICKUP_WAIT" | "SHIPPED" | "DONE";
export type DrawerMode = "detail" | "ship";

export const warehouseLines = (order: Order) =>
  (order.lines ?? []).filter((line) => line.fulfillmentMode !== "SUPPLIER_DROPSHIP");

export const quantityToShip = (line: OrderLineItem) => line.quantity - (line.unshippedRefundedQty ?? 0);

export const availableToShip = (line: OrderLineItem) => Math.max(0, quantityToShip(line) - line.shipped - (line.frozenUnshippedQty ?? 0));

export const tabForOrder = (order: Order): ShippingTab => {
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
    order.lines?.reduce((sum, line) => sum + line.shipped, 0) ?? 0,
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

export const applyMockPickupDelta = (
  order: Order,
  deltaByLine: Record<string, number>,
): Order => {
  const lines = (order.lines ?? []).map((line) => {
    const delta = deltaByLine[line.id] ?? 0;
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
  const statusCode = completed ? "COMPLETED" : shippedQty < totalQty ? "PARTIALLY_SHIPPED" : "SHIPPED";
  return {
    ...order,
    lines,
    state: completed ? "COMPLETED" : "ACTIVE",
    statusCode,
    status: orderStatusLabel(statusCode),
    version: (order.version ?? 0) + 1,
  };
};

export const shouldApplyAutoTabAfterRefresh = (
  capturedManualTabEpoch: number,
  currentManualTabEpoch: number,
): boolean => currentManualTabEpoch === capturedManualTabEpoch;
