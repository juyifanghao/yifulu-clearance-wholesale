import type {
  ReadResponsesAfterSalesLinePool,
  ReadResponsesAfterSalesPools,
} from "../generated/contracts";

export type AfterSalesType = "REFUND_ONLY" | "RETURN_REFUND";
export type AfterSalesLinePool = ReadResponsesAfterSalesLinePool;
export type AfterSalesPoolsSnapshot = ReadResponsesAfterSalesPools;

export interface ShipmentCapLike {
  id: string;
  orderId: string;
  method: string;
  quantities: Readonly<Record<string, number>>;
  received?: Readonly<Record<string, number>>;
  inTransitRefunded?: Readonly<Record<string, number>>;
  carrier?: string;
  trackingNo?: string;
}

export interface ResolvedLineCap {
  maxQty: number;
  received: number;
  postReceiptAvailable: number;
  postReceiptOccupied: number;
  shipmentPhysicalInTransit: number | null;
  shipmentOccupied: number;
  needsPoolSelection: boolean;
  needsShipmentSelection: boolean;
  blockedCode: string;
  caption: string;
}

export interface OrderAfterSalesPoolSummary {
  totalPostReceiptAvailable: number;
  totalPreReceiptAvailable: number;
  totalWholeRemaining: number;
  anyRequiresPoolSelection: boolean;
  anyRequiresShipmentSelection: boolean;
}

function nonNegInt(value: unknown): number {
  const n = Math.floor(Number(value ?? 0) || 0);
  return n > 0 ? n : 0;
}

export function shipmentPhysicalInTransitQty(
  shipment: ShipmentCapLike | null | undefined,
  lineId: string,
): number {
  if (!shipment) return 0;
  return Math.max(
    0,
    nonNegInt(shipment.quantities?.[lineId]) -
      nonNegInt(shipment.received?.[lineId]) -
      nonNegInt(shipment.inTransitRefunded?.[lineId]),
  );
}

function postReceiptCaption(received: number, occupied: number, maxQty: number): string {
  return occupied > 0
    ? `已签收 ${received}（已申/已退 ${occupied}）· 最多可退 ${maxQty}`
    : `已签收 ${received} · 最多可退 ${maxQty}`;
}

export function resolveAfterSalesLineCap(
  pool: AfterSalesLinePool | null | undefined,
  afType: AfterSalesType,
  refundTarget: string,
  shipmentPhysicalInTransit?: number | null,
): ResolvedLineCap {
  const physical =
    shipmentPhysicalInTransit === undefined || shipmentPhysicalInTransit === null
      ? null
      : nonNegInt(shipmentPhysicalInTransit);
  const received = nonNegInt(pool?.received);
  const postAvail = nonNegInt(pool?.postReceiptAvailable);
  const postOcc = nonNegInt(pool?.postReceiptOccupied);
  const make = (
    maxQty: number,
    caption: string,
    extra: Partial<ResolvedLineCap> = {},
  ): ResolvedLineCap => ({
    maxQty,
    received,
    postReceiptAvailable: postAvail,
    postReceiptOccupied: postOcc,
    shipmentPhysicalInTransit: null,
    shipmentOccupied: 0,
    needsPoolSelection: false,
    needsShipmentSelection: false,
    blockedCode: "",
    caption,
    ...extra,
  });

  if (!pool) return make(0, "最多可退 0", { shipmentPhysicalInTransit: physical });
  const wholeRem = nonNegInt(pool.wholeRemaining);
  const unshipAvail = nonNegInt(pool.unshippedAvailable);
  const preAuto = nonNegInt(pool.preReceiptAutoAvailable);
  const blockedCode = pool.blockedCode || "";

  if (blockedCode) {
    return make(
      0,
      blockedCode === "NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS"
        ? "存在进行中售后 · 最多可退 0"
        : "历史归属待核实 · 最多可退 0",
      { postReceiptAvailable: 0, shipmentPhysicalInTransit: physical, blockedCode },
    );
  }
  if (afType === "RETURN_REFUND" || refundTarget === "POST_RECEIPT") {
    return make(postAvail, postReceiptCaption(received, postOcc, postAvail));
  }
  if (refundTarget === "PRE_RECEIPT") {
    if (pool.preReceiptHistoricalBlocked) {
      return make(0, "在途包裹待核实 · 最多可退 0", {
        blockedCode: "HISTORICAL_SHIPMENT_REVIEW_REQUIRED",
      });
    }
    return make(
      preAuto,
      pool.requiresShipmentSelection
        ? `未发货可退 ${unshipAvail}（退在途请选具体包裹）· 最多可退 ${preAuto}`
        : `未签收池 · 最多可退 ${preAuto}`,
      { needsShipmentSelection: Boolean(pool.requiresShipmentSelection) },
    );
  }
  if (refundTarget) {
    const maxQty = nonNegInt(pool.inTransitByShipment?.[refundTarget]);
    const shipmentOccupied = physical !== null ? Math.max(0, physical - maxQty) : 0;
    const caption =
      physical !== null
        ? shipmentOccupied > 0
          ? `该包裹在途 ${physical}（已占 ${shipmentOccupied}）· 最多可退 ${maxQty}`
          : `该包裹在途 ${physical} · 最多可退 ${maxQty}`
        : `最多可退 ${maxQty}`;
    return make(maxQty, caption, { shipmentPhysicalInTransit: physical, shipmentOccupied });
  }
  if (pool.requiresPoolSelection) {
    return make(wholeRem, `总剩余 ${wholeRem}（请先选已签收/未签收来源）`, {
      needsPoolSelection: true,
      needsShipmentSelection: Boolean(pool.requiresShipmentSelection),
    });
  }
  const hasInTransit = Object.values(pool.inTransitByShipment ?? {}).some(
    (qty) => nonNegInt(qty) > 0,
  );
  if (postAvail > 0 && unshipAvail === 0 && !hasInTransit) {
    return make(
      postAvail,
      postOcc > 0 ? postReceiptCaption(received, postOcc, postAvail) : `最多可退 ${postAvail}`,
    );
  }
  if (pool.preReceiptHistoricalBlocked) {
    return make(0, "在途包裹待核实 · 最多可退 0", {
      blockedCode: "HISTORICAL_SHIPMENT_REVIEW_REQUIRED",
    });
  }
  const caption = pool.requiresShipmentSelection
    ? preAuto > 0
      ? `未发货 ${preAuto}（退在途请选具体包裹）· 最多可退 ${preAuto}`
      : "含多个在途包裹，请选具体包裹 · 最多可退 0"
    : `最多可退 ${preAuto}`;
  return make(preAuto, caption, {
    needsShipmentSelection: Boolean(pool.requiresShipmentSelection),
  });
}

export function listSelectableInTransitShipments<T extends ShipmentCapLike>(
  orderId: string,
  shipments: readonly T[] | null | undefined,
  pools: AfterSalesPoolsSnapshot | null | undefined,
): Array<{ shipment: T; remainingQty: number }> {
  if (!Array.isArray(shipments) || !pools?.lines) return [];
  const linePools = Object.values(pools.lines);
  const result: Array<{ shipment: T; remainingQty: number }> = [];
  for (const shipment of shipments) {
    if (shipment.orderId !== orderId || shipment.method !== "SHIP") continue;
    let remainingQty = 0;
    for (const linePool of linePools) {
      remainingQty += nonNegInt(linePool.inTransitByShipment?.[shipment.id]);
    }
    if (remainingQty > 0) result.push({ shipment, remainingQty });
  }
  return result;
}

export function clampAfterSalesQuantities(
  lineIds: readonly string[],
  prevQtys: Readonly<Record<string, string | number | undefined>>,
  capsByLine: Readonly<Record<string, number>>,
): Record<string, string> {
  const clamped: Record<string, number> = {};
  let hasPositive = false;
  for (const lineId of lineIds) {
    const val = Math.min(nonNegInt(prevQtys[lineId]), nonNegInt(capsByLine[lineId]));
    clamped[lineId] = val;
    if (val > 0) hasPositive = true;
  }
  const next: Record<string, string> = {};
  for (const lineId of lineIds) {
    next[lineId] = String(hasPositive ? clamped[lineId] : nonNegInt(capsByLine[lineId]));
  }
  return next;
}

export function summarizeOrderAfterSalesPools(
  pools: AfterSalesPoolsSnapshot | null | undefined,
): OrderAfterSalesPoolSummary {
  let totalPostReceiptAvailable = 0;
  let totalPreReceiptAvailable = 0;
  let totalWholeRemaining = 0;
  let anyRequiresPoolSelection = false;
  let anyRequiresShipmentSelection = false;
  for (const line of Object.values(pools?.lines ?? {})) {
    totalPostReceiptAvailable += nonNegInt(line.postReceiptAvailable);
    totalPreReceiptAvailable += nonNegInt(line.preReceiptAutoAvailable);
    totalWholeRemaining += nonNegInt(line.wholeRemaining);
    if (line.requiresPoolSelection) anyRequiresPoolSelection = true;
    if (line.requiresShipmentSelection) anyRequiresShipmentSelection = true;
  }
  return {
    totalPostReceiptAvailable,
    totalPreReceiptAvailable,
    totalWholeRemaining,
    anyRequiresPoolSelection,
    anyRequiresShipmentSelection,
  };
}
