import { parseIsoTimestampMs } from "./clearanceValidity";

export interface PickupCodeShipmentInput {
  method?: string | null;
  state?: string | null;
  pickupExpiresAt?: string | null;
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
