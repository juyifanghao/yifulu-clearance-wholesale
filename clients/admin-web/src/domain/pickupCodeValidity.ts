import { parseIsoTimestampMs } from "./clearanceValidity";
import {
  orderHeldRefundCents,
  type BuyerOrderRefundBudgetLike,
} from "./buyerOrderView";
import {
  receiptQuantities,
  type ReceiptOrderLike,
  type ReceiptShipmentLike,
} from "./receiptQuantities";

export interface PickupCodeShipmentInput {
  method?: string | null;
  state?: string | null;
  pickupExpiresAt?: string | null;
}

export interface PrefetchablePickupShipment
  extends PickupCodeShipmentInput,
    ReceiptShipmentLike {
  orderId: string;
}

export interface PrefetchablePickupOrder extends ReceiptOrderLike {
  id: string;
  state?: string | null;
  refundBudget?: BuyerOrderRefundBudgetLike & ReceiptOrderLike["refundBudget"];
}

/**
 * Returns true when a READY PICKUP shipment has a parseable `pickupExpiresAt`
 * at or before `nowMs` (`expiresAtMs <= nowMs`).
 * Mirrors backend `PickupHandoverFlow.pickupCode`:
 * `shipment.isReadyForPickup() && runtime.now().isBefore(shipment.pickupExpiresAt())`.
 */
export function isPickupShipmentExpired(
  shipment: PickupCodeShipmentInput | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!shipment || shipment.method !== "PICKUP" || shipment.state !== "READY") {
    return false;
  }
  const expiresAtMs = parseIsoTimestampMs(shipment.pickupExpiresAt);
  return expiresAtMs !== null && expiresAtMs <= nowMs;
}

/**
 * Returns true when a shipment is an unexpired READY PICKUP candidate eligible for
 * `/api/pickup-code/{shipmentId}` prefetch.
 *
 * Backend `FulfillmentCases` always requires a non-null `pickupExpiresAt`, and
 * `PickupHandoverFlow.pickupCode` requires `runtime.now().isBefore(pickupExpiresAt)`.
 * Missing/null or unparseable timestamps return `false` safely without throwing.
 */
export function isActivePickupCodeCandidate(
  shipment: PickupCodeShipmentInput | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!shipment || shipment.method !== "PICKUP" || shipment.state !== "READY") {
    return false;
  }
  const expiresAtMs = parseIsoTimestampMs(shipment.pickupExpiresAt);
  return expiresAtMs !== null && expiresAtMs > nowMs;
}

/**
 * Filters shipments that can cleanly prefetch `/api/pickup-code/{shipmentId}` without
 * triggering avoidable HTTP 422 `PICKUP_CODE_UNAVAILABLE` / `AFTERSALES_BLOCKS_HANDOVER`
 * / `ORDER_NOT_ACTIVE` errors on Buyer Center load.
 */
export function selectPrefetchablePickupShipments<
  TShipment extends PrefetchablePickupShipment,
  TOrder extends PrefetchablePickupOrder = PrefetchablePickupOrder,
>(
  shipments: ReadonlyArray<TShipment>,
  orders: ReadonlyArray<TOrder> = [],
  nowMs: number = Date.now(),
): TShipment[] {
  const orderById = new Map<string, TOrder>();
  for (const order of orders) {
    orderById.set(order.id, order);
  }
  const shipmentsByOrderId = new Map<string, TShipment[]>();
  for (const shipment of shipments) {
    const list = shipmentsByOrderId.get(shipment.orderId) ?? [];
    list.push(shipment);
    shipmentsByOrderId.set(shipment.orderId, list);
  }

  return shipments.filter((shipment) => {
    if (!isActivePickupCodeCandidate(shipment, nowMs)) {
      return false;
    }
    const order = orderById.get(shipment.orderId);
    if (!order) {
      return true;
    }
    if (order.state && order.state !== "ACTIVE") {
      return false;
    }
    if (orderHeldRefundCents(order) > 0) {
      return false;
    }
    if (shipment.quantities && Object.keys(shipment.quantities).length > 0) {
      const orderShipments = shipmentsByOrderId.get(order.id) ?? [shipment];
      const receipt = receiptQuantities(order, orderShipments, shipment);
      const pickupQty = Object.entries(receipt.cumulative).reduce(
        (sum, [line, qty]) => sum + qty - (shipment.received?.[line] ?? 0),
        0,
      );
      if (pickupQty <= 0) {
        return false;
      }
    }
    return true;
  });
}
