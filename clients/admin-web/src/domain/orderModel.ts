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
  AWAITING_FREIGHT_QUOTE: "待核定运费",
  AWAITING_FREIGHT_CONFIRM: "待确认运费",
  PENDING_PAYMENT: "待付款",
  CLOSING: "关单核实中",
  TO_SHIP: "待发货",
  PARTIALLY_SHIPPED: "部分发货",
  SHIPPED: "已发货",
  IN_TRANSIT: "配送中",
  PENDING_RECEIPT: "待收货",
  COMPLETED: "已完成",
  CLOSED: "已关闭",
  AFTER_SALES: "售后中",
  PAYMENT_EXCEPTION: "付款异常",
  SHIPPING_EXCEPTION: "发货异常",
};

export const orderStatusLabel = (code: OrderStatusCode) => ORDER_STATUS_LABELS[code];

export type OrderStatusTone = "blue" | "green" | "orange" | "red" | "gray";

const ORDER_STATUS_TONES: Record<OrderStatusCode, OrderStatusTone> = {
  AWAITING_FREIGHT_QUOTE: "orange",
  AWAITING_FREIGHT_CONFIRM: "orange",
  PENDING_PAYMENT: "orange",
  CLOSING: "orange",
  TO_SHIP: "orange",
  PARTIALLY_SHIPPED: "blue",
  SHIPPED: "blue",
  IN_TRANSIT: "blue",
  PENDING_RECEIPT: "blue",
  COMPLETED: "green",
  CLOSED: "gray",
  AFTER_SALES: "red",
  PAYMENT_EXCEPTION: "red",
  SHIPPING_EXCEPTION: "red",
};

export const PLATFORM_ORDER_TABS = [
  "ALL",
  "PENDING_PAYMENT",
  "TO_SHIP",
  "SHIPPED",
  "COMPLETED",
  "EXCEPTION",
  "CLOSED",
] as const;

export type PlatformOrderTab = (typeof PLATFORM_ORDER_TABS)[number];
export type PlatformOrderBucketTab = Exclude<PlatformOrderTab, "ALL">;

export const PLATFORM_ORDER_TAB_LABELS: Record<PlatformOrderTab, string> = {
  ALL: "全部订单",
  PENDING_PAYMENT: "待付款",
  TO_SHIP: "待发货",
  SHIPPED: "已发货",
  COMPLETED: "已完成",
  EXCEPTION: "异常订单",
  CLOSED: "已关闭",
};

export const ORDER_STATUS_TO_PLATFORM_TAB: Record<OrderStatusCode, PlatformOrderBucketTab> = {
  AWAITING_FREIGHT_QUOTE: "PENDING_PAYMENT",
  AWAITING_FREIGHT_CONFIRM: "PENDING_PAYMENT",
  PENDING_PAYMENT: "PENDING_PAYMENT",
  CLOSING: "EXCEPTION",
  TO_SHIP: "TO_SHIP",
  PARTIALLY_SHIPPED: "TO_SHIP",
  SHIPPED: "SHIPPED",
  IN_TRANSIT: "SHIPPED",
  PENDING_RECEIPT: "SHIPPED",
  COMPLETED: "COMPLETED",
  CLOSED: "CLOSED",
  AFTER_SALES: "EXCEPTION",
  PAYMENT_EXCEPTION: "EXCEPTION",
  SHIPPING_EXCEPTION: "EXCEPTION",
};

type StatusInput = Pick<
  Order,
  "statusCode" | "status" | "state" | "paymentState" | "refundHeldCents" | "lines"
>;

export function computeRefundHeldCents(
  refundBudget?: Partial<RefundBudgetResponseDTO> | null,
): number {
  if (!refundBudget) return 0;
  const rawFreight = Number(refundBudget.freightHeld ?? 0);
  let total = Number.isFinite(rawFreight) && rawFreight > 0 ? rawFreight : 0;
  const heldCents = refundBudget.heldCents;
  if (heldCents && typeof heldCents === "object") {
    for (const value of Object.values(heldCents)) {
      const amount = Number(value ?? 0);
      if (Number.isFinite(amount) && amount > 0) {
        total += amount;
      }
    }
  }
  return Math.max(0, Math.trunc(total));
}

export function isOrderAfterSalesBlocked(order: StatusInput): boolean {
  if ((order.refundHeldCents ?? 0) > 0) return true;
  if (order.statusCode === "AFTER_SALES") return true;
  const lines = order.lines;
  if (Array.isArray(lines) && lines.length > 0) {
    const remainingBeforeFreeze = lines.reduce(
      (sum, line) =>
        sum +
        Math.max(
          0,
          line.quantity - (line.unshippedRefundedQty ?? 0) - line.shipped,
        ),
      0,
    );
    const frozenUnshipped = lines.reduce(
      (sum, line) => sum + Math.max(0, line.frozenUnshippedQty ?? 0),
      0,
    );
    if (remainingBeforeFreeze > 0 && frozenUnshipped >= remainingBeforeFreeze) {
      return true;
    }
  }
  return false;
}

export function deriveOrderStatusCode({
  state,
  paymentState,
  totalQuantity,
  shippedQuantity,
  refundHeldCents = 0,
  fullyFrozenUnshipped = false,
}: {
  state?: string;
  paymentState?: string;
  totalQuantity: number;
  shippedQuantity: number;
  refundHeldCents?: number;
  fullyFrozenUnshipped?: boolean;
}): OrderStatusCode {
  if (state === "PAYMENT_EXCEPTION" || paymentState === "CAPTURED_EXCEPTION") return "PAYMENT_EXCEPTION";
  if (state === "CANCELLED" || state === "CLOSED") return "CLOSED";
  if (state === "CLOSING") return "CLOSING";
  if (state === "COMPLETED") return "COMPLETED";
  if (state === "AWAITING_FREIGHT_QUOTE") return "AWAITING_FREIGHT_QUOTE";
  if (state === "AWAITING_FREIGHT_CONFIRM") return "AWAITING_FREIGHT_CONFIRM";
  if (paymentState !== "PAID") return "PENDING_PAYMENT";
  const hasUnshipped =
    shippedQuantity < totalQuantity ||
    (totalQuantity === 0 && shippedQuantity === 0);
  if (
    hasUnshipped &&
    (refundHeldCents > 0 || (shippedQuantity === 0 && fullyFrozenUnshipped))
  ) {
    return "AFTER_SALES";
  }
  if (shippedQuantity === 0) return "TO_SHIP";
  if (shippedQuantity >= totalQuantity) return "SHIPPED";
  return "PARTIALLY_SHIPPED";
}

function statusFromLines(
  state?: string,
  paymentState?: string,
  lines: OrderLineItem[] = [],
  refundHeldCents = 0,
) {
  const totalQuantity = lines.reduce((sum, line) => sum + line.quantity - (line.unshippedRefundedQty ?? 0), 0);
  const shippedQuantity = lines.reduce((sum, line) => sum + line.shipped, 0);
  const frozenUnshipped = lines.reduce((sum, line) => sum + Math.max(0, line.frozenUnshippedQty ?? 0), 0);
  const fullyFrozenUnshipped = totalQuantity > 0 && frozenUnshipped >= totalQuantity;
  return deriveOrderStatusCode({
    state,
    paymentState,
    totalQuantity,
    shippedQuantity,
    refundHeldCents,
    fullyFrozenUnshipped,
  });
}

const codeByLabel = new Map<string, OrderStatusCode>([
  ...(Object.keys(ORDER_STATUS_LABELS) as OrderStatusCode[]).map(
    (code): [string, OrderStatusCode] => [orderStatusLabel(code), code],
  ),
  ["关闭核实中", "CLOSING"],
  ["关闭核对中", "CLOSING"],
]);

export function resolveOrderStatusCode(order: StatusInput): OrderStatusCode {
  if (order.statusCode) return order.statusCode;
  const { state, paymentState, lines } = order;
  const refundHeldCents = order.refundHeldCents ?? 0;
  if (
    state === "PAYMENT_EXCEPTION" ||
    paymentState === "CAPTURED_EXCEPTION" ||
    state === "CLOSING" ||
    state === "CANCELLED" ||
    state === "CLOSED" ||
    state === "COMPLETED" ||
    state === "AWAITING_FREIGHT_QUOTE" ||
    state === "AWAITING_FREIGHT_CONFIRM" ||
    (paymentState && paymentState !== "PAID")
  ) {
    return deriveOrderStatusCode({
      state,
      paymentState,
      totalQuantity: 0,
      shippedQuantity: 0,
      refundHeldCents,
    });
  }
  const legacy = codeByLabel.get(order.status);
  if (legacy === "IN_TRANSIT" || legacy === "PENDING_RECEIPT" || legacy === "AFTER_SALES") return legacy;
  if (paymentState === "PAID" && Array.isArray(lines) && lines.length > 0) {
    return statusFromLines(state, paymentState, lines, refundHeldCents);
  }
  if (paymentState === "PAID" && refundHeldCents > 0) {
    return "AFTER_SALES";
  }
  // Unrecognized legacy data must not make an order eligible for shipment.
  return legacy ?? "PENDING_PAYMENT";
}

const PAID_ACTIVE_STATUS_CODES: ReadonlySet<OrderStatusCode> = new Set([
  "TO_SHIP",
  "PARTIALLY_SHIPPED",
  "SHIPPED",
  "IN_TRANSIT",
  "PENDING_RECEIPT",
  "COMPLETED",
  "AFTER_SALES",
  "SHIPPING_EXCEPTION",
]);

export const isOrderPendingPayment = (order: StatusInput) => resolveOrderStatusCode(order) === "PENDING_PAYMENT";
export const isOrderAwaitingFreight = (order: StatusInput) => {
  const code = resolveOrderStatusCode(order);
  return code === "AWAITING_FREIGHT_QUOTE" || code === "AWAITING_FREIGHT_CONFIRM";
};
export const isOrderClosed = (order: StatusInput) => resolveOrderStatusCode(order) === "CLOSED";
export const isOrderCompleted = (order: StatusInput) => resolveOrderStatusCode(order) === "COMPLETED";
export const isOrderToShip = (order: StatusInput) => resolveOrderStatusCode(order) === "TO_SHIP";
export const isOrderPartiallyShipped = (order: StatusInput) => resolveOrderStatusCode(order) === "PARTIALLY_SHIPPED";
export const isOrderPaidActive = (order: StatusInput) => PAID_ACTIVE_STATUS_CODES.has(resolveOrderStatusCode(order));
export const isOrderAwaitingShipment = (order: StatusInput) => isOrderToShip(order) || isOrderPartiallyShipped(order);
export const isOrderMerchantPendingShipment = (order: StatusInput): boolean => {
  if (!isOrderAwaitingShipment(order) || isOrderAfterSalesBlocked(order)) {
    return false;
  }
  if (!Array.isArray(order.lines) || order.lines.length === 0) {
    return true;
  }
  return order.lines.some(
    (line) =>
      line.fulfillmentMode !== "SUPPLIER_DROPSHIP" &&
      line.quantity -
        (line.unshippedRefundedQty ?? 0) -
        line.shipped -
        (line.frozenUnshippedQty ?? 0) >
        0,
  );
};
export const isOrderShippedOrInTransit = (order: StatusInput) => ["SHIPPED", "IN_TRANSIT"].includes(resolveOrderStatusCode(order));
export const isOrderInFulfillment = (order: StatusInput) =>
  ["TO_SHIP", "PARTIALLY_SHIPPED", "SHIPPED", "IN_TRANSIT", "PENDING_RECEIPT"].includes(resolveOrderStatusCode(order));
export const isOrderClosedOrIssue = (order: StatusInput) => {
  const code = resolveOrderStatusCode(order);
  return code === "CLOSED" || ORDER_STATUS_TO_PLATFORM_TAB[code] === "EXCEPTION";
};

export function getOrderStatusTone(order: StatusInput): OrderStatusTone {
  return ORDER_STATUS_TONES[resolveOrderStatusCode(order)];
}

export function matchesPlatformOrderTab(order: StatusInput, tab: PlatformOrderTab): boolean {
  if (tab === "ALL") return true;
  return ORDER_STATUS_TO_PLATFORM_TAB[resolveOrderStatusCode(order)] === tab;
}

export function countPlatformOrderTabs(orders: readonly StatusInput[]): Record<PlatformOrderTab, number> {
  const counts: Record<PlatformOrderTab, number> = {
    ALL: orders.length,
    PENDING_PAYMENT: 0,
    TO_SHIP: 0,
    SHIPPED: 0,
    COMPLETED: 0,
    EXCEPTION: 0,
    CLOSED: 0,
  };
  for (const order of orders) {
    counts[ORDER_STATUS_TO_PLATFORM_TAB[resolveOrderStatusCode(order)]] += 1;
  }
  return counts;
}

export function orderPaymentStateFallbackLabel(order: StatusInput): string {
  switch (resolveOrderStatusCode(order)) {
    case "PAYMENT_EXCEPTION":
      return "异常待退回";
    case "CLOSING":
      return "关单核实中";
    case "CLOSED":
      return "已关闭";
    case "AWAITING_FREIGHT_QUOTE":
      return "待核定运费";
    case "AWAITING_FREIGHT_CONFIRM":
      return "待确认运费";
    case "PENDING_PAYMENT":
      return "待支付";
    default:
      return "已支付";
  }
}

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
  const refundHeldCents = computeRefundHeldCents(raw?.refundBudget);
  const statusCode = statusFromLines(state, paymentState, orderLines, refundHeldCents);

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
    goodsCents:
      typeof raw?.goodsCents === "number"
        ? raw.goodsCents
        : existingOrder?.goodsCents,
    freightCents:
      typeof raw?.freightCents === "number"
        ? raw.freightCents
        : existingOrder?.freightCents,
    totalCents:
      typeof raw?.totalCents === "number"
        ? raw.totalCents
        : existingOrder?.totalCents,
    freightMode:
      typeof raw?.freightMode === "string" && raw.freightMode
        ? raw.freightMode
        : existingOrder?.freightMode,
    freightSettlement:
      typeof raw?.freightSettlement === "string" && raw.freightSettlement
        ? raw.freightSettlement
        : existingOrder?.freightSettlement,
    freightNote:
      typeof raw?.freightNote === "string"
        ? raw.freightNote
        : existingOrder?.freightNote,
    purchasePurpose:
      typeof raw?.purchasePurpose === "string" && raw.purchasePurpose
        ? raw.purchasePurpose
        : existingOrder?.purchasePurpose,
    disclosureAckDigest:
      typeof raw?.disclosureAckDigest === "string"
        ? raw.disclosureAckDigest
        : existingOrder?.disclosureAckDigest,
    disclosureAckAt:
      typeof raw?.disclosureAckAt === "string"
        ? raw.disclosureAckAt
        : existingOrder?.disclosureAckAt,
    statusCode,
    status: orderStatusLabel(statusCode),
    createdAt:
      formatShanghaiDateTime(raw?.createdAt) ||
      existingOrder?.createdAt ||
      "—",
    delivery: isPickup ? "自提" : "物流",
    state,
    paymentState,
    refundHeldCents,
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
