import { formatDateTimeInput } from "../../../domain/dateTime";
import { EXPRESS_CARRIER_OPTIONS } from "../../../queries/merchantQueries";
import type { Order, OrderLineItem, WaybillIssueResult } from "../../../types";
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
  errors: Record<string, string>;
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
  errors: {},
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

export function sanitizeSplitQuantity(val: unknown, max: number): number {
  const safeMax = Number.isFinite(max) && max > 0 ? Math.trunc(max) : 0;
  if (typeof val === "number") {
    return Number.isFinite(val)
      ? Math.max(0, Math.min(safeMax, Math.trunc(val)))
      : 0;
  }
  const raw = String(val ?? "").trim();
  if (!raw) return 0;
  const direct = Number(raw);
  if (Number.isFinite(direct)) {
    return Math.max(0, Math.min(safeMax, Math.trunc(direct)));
  }
  const digits = raw.replace(/\D+/g, "");
  const parsed = digits ? Number(digits) : 0;
  return Number.isFinite(parsed)
    ? Math.max(0, Math.min(safeMax, Math.trunc(parsed)))
    : 0;
}

export interface OrderDrawerDirtyInput {
  mode: "detail" | "ship";
  shipForm: Pick<
    OrderShipFormState,
    | "carrier"
    | "trackingNo"
    | "pickupLocation"
    | "pickupExpiresAt"
    | "splitShipping"
    | "quantities"
  >;
  initialShipForm: Pick<
    OrderShipFormState,
    | "carrier"
    | "trackingNo"
    | "pickupLocation"
    | "pickupExpiresAt"
    | "quantities"
  >;
  extension: PickupExtensionState;
  correction: TrackingCorrectionState;
  correctionBaseline?: { carrier: string; trackingNo: string } | null;
  pickupVerify: Pick<PickupVerifyState, "codes">;
}

export function isOrderDrawerDirty({
  mode,
  shipForm,
  initialShipForm,
  extension,
  correction,
  correctionBaseline,
  pickupVerify,
}: OrderDrawerDirtyInput): boolean {
  if (mode === "ship") {
    const trackingDirty =
      shipForm.trackingNo.trim() !== initialShipForm.trackingNo.trim();
    const carrierDirty =
      shipForm.carrier.trim() !== initialShipForm.carrier.trim();
    const pickupLocationDirty =
      shipForm.pickupLocation.trim() !== initialShipForm.pickupLocation.trim();
    const pickupExpiresDirty =
      shipForm.pickupExpiresAt.trim() !==
      initialShipForm.pickupExpiresAt.trim();
    const allLineIds = new Set([
      ...Object.keys(initialShipForm.quantities),
      ...Object.keys(shipForm.quantities),
    ]);
    let quantitiesDirty = false;
    for (const id of allLineIds) {
      if (
        (shipForm.quantities[id] ?? 0) !== (initialShipForm.quantities[id] ?? 0)
      ) {
        quantitiesDirty = true;
        break;
      }
    }
    if (
      trackingDirty ||
      carrierDirty ||
      pickupLocationDirty ||
      pickupExpiresDirty ||
      quantitiesDirty
    ) {
      return true;
    }
  }

  const extensionDirty = Boolean(
    extension.shipmentId &&
      (extension.expiresAt.trim() || extension.reason.trim()),
  );
  if (extensionDirty) return true;

  const correctionDirty = Boolean(
    correction.shipmentId &&
      (correction.reason.trim() ||
        (correctionBaseline
          ? correction.trackingNo.trim() !==
              correctionBaseline.trackingNo.trim() ||
            correction.carrier.trim() !== correctionBaseline.carrier.trim()
          : Boolean(correction.trackingNo.trim()) ||
            correction.carrier.trim() !== INITIAL_CORRECTION.carrier)),
  );
  if (correctionDirty) return true;

  return Object.values(pickupVerify.codes).some(
    (value) => value.trim().length > 0,
  );
}
