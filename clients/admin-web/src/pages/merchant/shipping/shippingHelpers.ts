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
  if (code === "AFTER_SALES" || isOrderAfterSalesBlocked(order)) {
    return "AFTER_SALES";
  }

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
        wRemainingBeforeFreeze > 0 &&
        wFrozenUnshipped >= wRemainingBeforeFreeze
      ) {
        return "AFTER_SALES";
      }
      return wShipped === 0 ? "WAIT" : "PARTIAL";
    }
    if (wTotal > 0 && wShipped >= wTotal) {
      return "SHIPPED";
    }
  }

  const bucket = getShippingBucket(order);
  return bucket === "OTHER" ? "SHIPPED" : bucket;
};

export type ShippingStatusTagColor =
  | "warning"
  | "processing"
  | "success"
  | "error"
  | "default";

export interface ShippingOrderStatusDisplay {
  label: string;
  color: ShippingStatusTagColor;
  afterSalesBlocked: boolean;
}

const ORDER_TONE_TAG_COLOR: Readonly<Record<string, ShippingStatusTagColor>> = {
  orange: "warning",
  blue: "processing",
  green: "success",
  red: "error",
  gray: "default",
};

export const orderStatusTone = (order: Order, hasReadyPickup = false) => {
  const code = resolveOrderStatusCode(order);
  if (code === "AFTER_SALES" || isOrderAfterSalesBlocked(order)) return "red";
  if (hasReadyPickup) return "orange";
  if (code === "COMPLETED") return "gray";
  if (code === "SHIPPED" || code === "IN_TRANSIT" || code === "PENDING_RECEIPT") {
    return "green";
  }
  return getOrderStatusTone(order);
};

/** 统一 M05 订单展示状态纯函数（全序：售后冻结 > 待自提 > 底层订单态），由表格列、详情抽屉与 CSV 导出共同消费。 */
export const resolveShippingOrderStatusDisplay = (
  order: Order,
  hasReadyPickup: boolean,
): ShippingOrderStatusDisplay => {
  const afterSalesBlocked =
    resolveOrderStatusCode(order) === "AFTER_SALES" ||
    isOrderAfterSalesBlocked(order);
  if (afterSalesBlocked) {
    return {
      label: "售后冻结",
      color: "error",
      afterSalesBlocked: true,
    };
  }
  if (hasReadyPickup) {
    return {
      label: "待自提",
      color: "warning",
      afterSalesBlocked: false,
    };
  }
  const tone = orderStatusTone(order, false);
  return {
    label: order.status,
    color: ORDER_TONE_TAG_COLOR[tone] ?? "default",
    afterSalesBlocked: false,
  };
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

export const exportOrders = (
  orders: Order[],
  readyPickupOrderIds?: ReadonlySet<string>,
) => {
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
  const rows = orders.map((order) => {
    const statusDisplay = resolveShippingOrderStatusDisplay(
      order,
      Boolean(readyPickupOrderIds?.has(order.id)),
    );
    return [
      order.id,
      order.buyer,
      order.item,
      order.amount,
      warehouseLines(order).reduce((sum, line) => sum + line.shipped, 0),
      statusDisplay.label,
      order.createdAt,
      deliveryDisplayLabel(order.delivery),
    ];
  });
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
