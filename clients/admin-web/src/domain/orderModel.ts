import type {
  BuyerOrderLineResponseDTO, DeliveryResponseDTO, FinanceOrderLineResponseDTO,
  FinanceOrderResponseDTO, RefundBudgetResponseDTO, TradeOrderResponseDTO,
} from "../generated/contracts";

import { centsToYuan } from "./money";
import type { Order, OrderLineItem, OrderStatusCode } from "../types";
import { formatBuyerContact } from "../utils/format";
import { formatShanghaiDateTime } from "./dateTime";

export type { OrderStatusCode } from "../types";

export const ORDER_STATUS_LABELS: Record<OrderStatusCode, Order["status"]> = {
  PENDING_PAYMENT: "待付款",
  TO_SHIP: "待发货",
  PARTIALLY_SHIPPED: "部分发货",
  SHIPPED: "已发货",
  IN_TRANSIT: "配送中",
  PENDING_RECEIPT: "待收货",
  COMPLETED: "已完成",
  CLOSED: "已关闭",
  AFTER_SALES: "售后中",
  SHIPPING_EXCEPTION: "发货异常",
};

export const orderStatusLabel = (code: OrderStatusCode) => ORDER_STATUS_LABELS[code];

type StatusInput = Pick<Order, "statusCode" | "status" | "state" | "paymentState" | "lines">;

export function deriveOrderStatusCode({ state, paymentState, totalQuantity, shippedQuantity }: {
  state?: string;
  paymentState?: string;
  totalQuantity: number;
  shippedQuantity: number;
}): OrderStatusCode {
  if (state === "CANCELLED" || (state === "CLOSED" && paymentState !== "PAID")) return "CLOSED";
  if (state === "COMPLETED" || state === "CLOSED") return "COMPLETED";
  if (state === "PAYMENT_EXCEPTION") return "SHIPPING_EXCEPTION";
  if (paymentState !== "PAID") return "PENDING_PAYMENT";
  if (shippedQuantity === 0) return "TO_SHIP";
  if (shippedQuantity >= totalQuantity) return "SHIPPED";
  return "PARTIALLY_SHIPPED";
}

function statusFromLines(state?: string, paymentState?: string, lines: OrderLineItem[] = []) {
  const totalQuantity = lines.reduce((sum, line) => sum + line.quantity - (line.unshippedRefundedQty ?? 0), 0);
  const shippedQuantity = lines.reduce((sum, line) => sum + line.shipped, 0);
  return deriveOrderStatusCode({ state, paymentState, totalQuantity, shippedQuantity });
}

const codeByLabel = new Map((Object.keys(ORDER_STATUS_LABELS) as OrderStatusCode[])
  .map(code => [orderStatusLabel(code), code]));

export function resolveOrderStatusCode(order: StatusInput): OrderStatusCode {
  if (order.statusCode) return order.statusCode;
  const { state, paymentState, lines } = order;
  if (state === "CANCELLED" || state === "COMPLETED" || state === "PAYMENT_EXCEPTION" ||
      (state === "CLOSED" && paymentState) || (paymentState && paymentState !== "PAID")) {
    return deriveOrderStatusCode({ state, paymentState, totalQuantity: 0, shippedQuantity: 0 });
  }
  const legacy = codeByLabel.get(order.status);
  if (legacy === "IN_TRANSIT" || legacy === "PENDING_RECEIPT" || legacy === "AFTER_SALES") return legacy;
  if (paymentState === "PAID" && Array.isArray(lines) && lines.length > 0) {
    return statusFromLines(state, paymentState, lines);
  }
  // Unrecognized legacy data must not make an order eligible for shipment.
  return legacy ?? "PENDING_PAYMENT";
}

export const isOrderPendingPayment = (order: StatusInput) => resolveOrderStatusCode(order) === "PENDING_PAYMENT";
export const isOrderClosed = (order: StatusInput) => resolveOrderStatusCode(order) === "CLOSED";
export const isOrderCompleted = (order: StatusInput) => resolveOrderStatusCode(order) === "COMPLETED";
export const isOrderToShip = (order: StatusInput) => resolveOrderStatusCode(order) === "TO_SHIP";
export const isOrderPartiallyShipped = (order: StatusInput) => resolveOrderStatusCode(order) === "PARTIALLY_SHIPPED";
export const isOrderPaidActive = (order: StatusInput) => !isOrderPendingPayment(order) && !isOrderClosed(order);
export const isOrderAwaitingShipment = (order: StatusInput) => isOrderToShip(order) || isOrderPartiallyShipped(order);
export const isOrderShippedOrInTransit = (order: StatusInput) => ["SHIPPED", "IN_TRANSIT"].includes(resolveOrderStatusCode(order));
export const isOrderInFulfillment = (order: StatusInput) =>
  ["TO_SHIP", "PARTIALLY_SHIPPED", "SHIPPED", "IN_TRANSIT", "PENDING_RECEIPT"].includes(resolveOrderStatusCode(order));
export const isOrderClosedOrIssue = (order: StatusInput) =>
  ["CLOSED", "SHIPPING_EXCEPTION", "AFTER_SALES"].includes(resolveOrderStatusCode(order));

export function getShippingBucket(order: StatusInput) {
  switch (resolveOrderStatusCode(order)) {
    case "TO_SHIP": return "WAIT";
    case "PARTIALLY_SHIPPED": return "PARTIAL";
    case "COMPLETED": return "DONE";
    default: return "OTHER";
  }
}

export function shipmentStatusFields(order: Order, shipped: number, total: number) {
  const statusCode = shipped > 0 && shipped >= total ? "SHIPPED" : shipped > 0 ? "PARTIALLY_SHIPPED" : resolveOrderStatusCode(order);
  return { statusCode, status: orderStatusLabel(statusCode) };
}

type RawTradeOrderLine = Partial<BuyerOrderLineResponseDTO & FinanceOrderLineResponseDTO> & { id?: string };
export type RawTradeOrder = Partial<Omit<TradeOrderResponseDTO & FinanceOrderResponseDTO, "lines" | "delivery" | "refundBudget">> & {
  lines?: RawTradeOrderLine[];
  delivery?: Partial<DeliveryResponseDTO>;
  refundBudget?: Partial<RefundBudgetResponseDTO>;
  warehouse?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const extractSnapshotFirstImage = (scene: string, snapshotRaw: unknown): string => {
  if (typeof snapshotRaw !== "string" || !snapshotRaw) return "";
  try {
    const parsed: unknown = JSON.parse(snapshotRaw);
    if (!isRecord(parsed)) return "";
    const rawImages =
      scene.toUpperCase() === "CLEARANCE" &&
      isRecord(parsed.disclosure)
        ? parsed.disclosure.images
        : parsed?.images;
    if (Array.isArray(rawImages) && typeof rawImages[0] === "string") {
      return rawImages[0];
    }
  } catch {
    // Ignore malformed snapshot JSON
  }
  return "";
};

export interface MapTradeOrderOptions {
  merchantName?: string;
  existingOrder?: Order;
  resolveCachedThumb?: (orderId: string, evidenceId: string) => string | undefined;
}

export function mapTradeOrder(raw: RawTradeOrder, { merchantName, existingOrder, resolveCachedThumb }: MapTradeOrderOptions = {}): Order {
  const state = String(raw?.state ?? "");
  const scene = String(raw?.scene ?? "WHOLESALE");
  const linesRaw = Array.isArray(raw?.lines) ? raw.lines : [];
  const shippedMap =
    raw?.shipped && typeof raw.shipped === "object" ? raw.shipped : {};
  const receivedMap =
    raw?.received && typeof raw.received === "object" ? raw.received : {};
  const existingLineById = new Map<string, OrderLineItem>(
    (existingOrder?.lines ?? []).map((l) => [l.id, l]),
  );

  const orderLines: OrderLineItem[] = linesRaw.map((line) => {
    const lineId = String(line?.lineId ?? line?.id ?? "");
    const prior = existingLineById.get(lineId);
    const snapImg = extractSnapshotFirstImage(scene, line?.disclosureSnapshot);
    return {
      id: lineId,
      listingId: String(line?.listingId ?? prior?.listingId ?? ""),
      stockId: String(line?.stockId ?? prior?.stockId ?? ""),
      title: String(line?.title ?? prior?.title ?? "订单商品"),
      quantity: Number(line?.quantity ?? 0),
      fulfillmentMode: (line?.fulfillmentMode ?? prior?.fulfillmentMode) as OrderLineItem["fulfillmentMode"],
      unshippedRefundedQty: Number(raw?.refundBudget?.unshippedRefundedQty?.[lineId] ?? 0),
      frozenUnshippedQty: Number(raw?.refundBudget?.frozenUnshippedQty?.[lineId] ?? 0),
      shipped: Number(shippedMap[lineId] ?? 0),
      received: Number(receivedMap[lineId] ?? 0),
      amount: centsToYuan(line?.goodsCents),
      imageUrl: prior?.imageUrl,
      evidenceId: snapImg || prior?.evidenceId || undefined,
    };
  });

  const paymentState = String(raw?.paymentState ?? "");
  const statusCode = statusFromLines(state, paymentState, orderLines);

  const receiver = String(raw?.delivery?.receiver ?? "");
  const phone = String(raw?.delivery?.phone ?? "");
  const isPickup = String(raw?.delivery?.method ?? "") === "PICKUP";
  const pickupPointName = String(raw?.delivery?.pickupPointName ?? "");
  const firstEvidenceId =
    orderLines.find((l) => Boolean(l.evidenceId))?.evidenceId ??
    existingOrder?.evidenceId;

  const id = String(raw?.id ?? existingOrder?.id ?? "");
  const cachedThumb = id && firstEvidenceId ? resolveCachedThumb?.(id, firstEvidenceId) : undefined;
  if (cachedThumb && orderLines[0] && !orderLines[0].imageUrl) {
    orderLines[0].imageUrl = cachedThumb;
  }

  return {
    id,
    buyer: formatBuyerContact(receiver, phone, "采购客户"),
    buyerId: String(raw?.ownerId ?? existingOrder?.buyerId ?? ""),
    merchant: merchantName ?? (existingOrder?.merchant || "入驻商家"),
    merchantId: String(raw?.merchantId ?? existingOrder?.merchantId ?? ""),
    mode: scene === "WHOLESALE" ? "wholesale" : "clearance",
    item:
      orderLines.map((l) => `${l.title} × ${l.quantity}`).join("、") ||
      existingOrder?.item ||
      "订单商品",
    amount: centsToYuan(raw?.totalCents),
    statusCode,
    status: orderStatusLabel(statusCode),
    createdAt:
      formatShanghaiDateTime(raw?.createdAt) ||
      existingOrder?.createdAt ||
      "—",
    delivery: isPickup ? "自提" : "物流",
    state,
    paymentState,
    version: Number(raw?.version ?? 0),
    imageUrl: cachedThumb || existingOrder?.imageUrl,
    evidenceId: firstEvidenceId || undefined,
    lines: orderLines,
    deliveryInfo: {
      receiver: receiver || "—",
      phone: phone || "—",
      address: String(
        raw?.delivery?.address ?? (isPickup ? "门店自提" : "—"),
      ),
      pickupPointId: String(raw?.delivery?.pickupPointId ?? ""),
      pickupPointName,
      pickupPointPhone: String(raw?.delivery?.pickupPointPhone ?? ""),
      pickupPointHours: String(raw?.delivery?.pickupPointHours ?? ""),
    },
    warehouse: isPickup
      ? pickupPointName || "门店自提"
      : String(raw?.warehouse ?? existingOrder?.warehouse ?? "中心仓"),
    expiresAt: String(raw?.expiresAt ?? ""),
  };
}
