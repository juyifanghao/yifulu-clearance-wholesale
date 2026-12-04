import type { Order, OrderLineItem, WaybillIssueResult } from "../../../types";
import { EXPRESS_CARRIER_OPTIONS } from "../merchantApi";
import type { MerchantShipment } from "../api/merchantShippingApi";
import { formatDateTimeInput } from "../shared";
import { availableToShip } from "./shippingHelpers";

export const CARRIER_PILLS = EXPRESS_CARRIER_OPTIONS.map((item) => item.name);

export interface ShipmentTrackingState {
  loading: boolean;
  error: string;
  provider?: string;
  state?: string;
  events?: Array<{
    time?: string;
    description?: string;
    location?: string;
  }>;
}

export interface PickupExtensionState {
  shipmentId: string;
  expiresAt: string;
  reason: string;
}

export interface TrackingCorrectionState {
  shipmentId: string | null;
  carrier: string;
  trackingNo: string;
  reason: string;
  busy: boolean;
  error: string;
}

export interface PickupVerifyState {
  codes: Record<string, string>;
  verifyingShipmentId: string | null;
  error: string;
}

export interface OrderShipFormState {
  splitShipping: boolean;
  quantities: Record<string, number>;
  carrier: string;
  trackingNo: string;
  pickupLocation: string;
  pickupExpiresAt: string;
  waybillBusy: boolean;
  issuedWaybill: WaybillIssueResult | null;
  busy: boolean;
  error: string;
}

export const INITIAL_EXTENSION: PickupExtensionState = {
  shipmentId: "",
  expiresAt: "",
  reason: "",
};

export const INITIAL_CORRECTION: TrackingCorrectionState = {
  shipmentId: null,
  carrier: "顺丰速运",
  trackingNo: "",
  reason: "",
  busy: false,
  error: "",
};

export const INITIAL_PICKUP_VERIFY: PickupVerifyState = {
  codes: {},
  verifyingShipmentId: null,
  error: "",
};

export function resolveInitialPickupLocation(order: Order): string {
  const snappedName = order.deliveryInfo?.pickupPointName;
  const addr = order.deliveryInfo?.address;
  if (snappedName && addr && addr !== "—") return `${snappedName} · ${addr}`;
  if (addr && addr !== "—") return addr;
  return `${order.warehouse ?? "默认门店"} · 自提处`;
}

export function createInitialShipForm(
  order: Order,
  lines: OrderLineItem[],
  nowMs: number = Date.now(),
): OrderShipFormState {
  return {
    splitShipping: false,
    quantities: Object.fromEntries(
      lines.map((line) => [line.id, availableToShip(line)]),
    ),
    carrier: "顺丰速运",
    trackingNo: "",
    pickupLocation: resolveInitialPickupLocation(order),
    pickupExpiresAt: formatDateTimeInput(new Date(nowMs + 7 * 86400_000)),
    waybillBusy: false,
    issuedWaybill: null,
    busy: false,
    error: "",
  };
}

export function validateShipQuantities(
  lines: OrderLineItem[],
  quantities: Record<string, number>,
): { active: Record<string, number>; error: string } {
  const active = Object.fromEntries(
    Object.entries(quantities).filter(([, value]) => value > 0),
  );
  if (Object.keys(active).length === 0) {
    return { active: {}, error: "请至少填写一个商品本次发货数量" };
  }
  for (const line of lines) {
    const value = Number(quantities[line.id] ?? 0);
    const max = availableToShip(line);
    if (!Number.isInteger(value) || value < 0 || value > max) {
      return { active: {}, error: `“${line.title}”本次发货数量超出可发范围` };
    }
  }
  return { active, error: "" };
}

export function buildMockPickupShipment(
  order: Order,
  active: Record<string, number>,
  pickupLocation: string,
  expiresIso: string | null,
  nowMs: number = Date.now(),
): MerchantShipment {
  return {
    id: `ship_pk_${nowMs}`,
    version: 0,
    ownerId: order.buyerId ?? "",
    merchantId: order.merchantId ?? "",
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
    pickupLocation: pickupLocation.trim(),
    pickupExpiresAt: expiresIso ?? "",
    state: "READY",
  };
}

export function buildMockCorrectedShipment(
  shipment: MerchantShipment,
  carrier: string,
  carrierCode: string,
  trackingNo: string,
): MerchantShipment {
  return {
    ...shipment,
    version: shipment.version + 1,
    previousCarrier: shipment.carrier,
    previousTrackingNo: shipment.trackingNo,
    carrier,
    carrierCode,
    trackingNo,
    trackingCorrectionCount: (shipment.trackingCorrectionCount ?? 0) + 1,
  };
}

export function validatePickupExtension(
  expiresAt: string,
  reason: string,
  nowMs: number = Date.now(),
): { error: string; expiresIso: string | null } {
  if (!reason.trim()) {
    return { error: "请填写自提延期原因", expiresIso: null };
  }
  const raw = expiresAt.trim();
  const parsedMs = raw ? new Date(raw).getTime() : Number.NaN;
  if (!Number.isFinite(parsedMs) || parsedMs <= nowMs) {
    return { error: "新的自提截止时间必须晚于当前时间", expiresIso: null };
  }
  return { error: "", expiresIso: new Date(parsedMs).toISOString() };
}
