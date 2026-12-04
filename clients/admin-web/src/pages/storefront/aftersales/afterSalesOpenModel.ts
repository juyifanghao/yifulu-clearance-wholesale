import type { BuyerOrder, BuyerShipment } from "../storefrontTypes";
import { translateStorefrontError } from "../storefrontApi";
import {
  clampAfterSalesQuantities,
  listSelectableInTransitShipments,
  resolveAfterSalesLineCap,
  shipmentPhysicalInTransitQty,
  type AfterSalesPoolsSnapshot,
  type AfterSalesType,
  type ResolvedLineCap,
} from "../../../domain/afterSalesPoolCap";

export function lineBudgetRemainingQty(
  order: BuyerOrder,
  lineId: string,
  lineQty: number,
): number {
  const held = Number(order.refundBudget?.heldQty?.[lineId] ?? 0);
  const paid = Number(order.refundBudget?.paidQty?.[lineId] ?? 0);
  return Math.max(0, lineQty - held - paid);
}

function buildFallbackCap(
  order: BuyerOrder,
  lineId: string,
  lineQty: number,
  afType: AfterSalesType,
): ResolvedLineCap {
  const rem = lineBudgetRemainingQty(order, lineId, lineQty);
  const rec = Number(order.received?.[lineId] ?? 0);
  const maxQty = afType === "RETURN_REFUND" ? Math.min(rem, rec) : rem;
  return {
    maxQty,
    received: rec,
    postReceiptAvailable: Math.min(rem, rec),
    postReceiptOccupied: 0,
    shipmentPhysicalInTransit: null,
    shipmentOccupied: 0,
    needsPoolSelection: false,
    needsShipmentSelection: false,
    blockedCode: "",
    caption:
      afType === "RETURN_REFUND"
        ? `已签收 ${rec} · 最多可退 ${maxQty}`
        : `最多可退 ${maxQty}`,
  };
}

export function computeOrderLineCaps(
  targetOrder: BuyerOrder,
  shipments: BuyerShipment[],
  snapshot: AfterSalesPoolsSnapshot | null,
  targetType: AfterSalesType,
  targetValue: string,
): Record<string, ResolvedLineCap> {
  const effectiveTarget = targetType === "RETURN_REFUND" ? "" : targetValue;
  const selectedShipment =
    effectiveTarget &&
    effectiveTarget !== "PRE_RECEIPT" &&
    effectiveTarget !== "POST_RECEIPT"
      ? shipments.find(
          (s) => s.id === effectiveTarget && s.orderId === targetOrder.id,
        )
      : undefined;
  const result: Record<string, ResolvedLineCap> = {};
  for (const line of targetOrder.lines) {
    const linePool = snapshot?.lines?.[line.lineId];
    if (linePool) {
      const physical = selectedShipment
        ? shipmentPhysicalInTransitQty(selectedShipment, line.lineId)
        : null;
      result[line.lineId] = resolveAfterSalesLineCap(
        linePool,
        targetType,
        effectiveTarget,
        physical,
      );
    } else {
      result[line.lineId] = buildFallbackCap(
        targetOrder,
        line.lineId,
        line.quantity,
        targetType,
      );
    }
  }
  return result;
}

export function computeSelectableParcels(
  order: BuyerOrder | null,
  shipments: BuyerShipment[],
  pools: AfterSalesPoolsSnapshot | null,
) {
  if (!order) return [];
  if (pools) {
    return listSelectableInTransitShipments(order.id, shipments, pools);
  }
  return shipments
    .filter(
      (parcel) =>
        parcel.orderId === order.id &&
        parcel.method === "SHIP" &&
        Object.entries(parcel.quantities).some(
          ([line, qty]) =>
            qty >
            (parcel.received?.[line] ?? 0) +
              (parcel.inTransitRefunded?.[line] ?? 0),
        ),
    )
    .map((shipment) => ({
      shipment,
      remainingQty: Object.keys(shipment.quantities).reduce(
        (sum, line) => sum + shipmentPhysicalInTransitQty(shipment, line),
        0,
      ),
    }));
}

export function computeCanIncludeFreight(
  order: BuyerOrder | null,
  afQtys: Record<string, string>,
  refundableFreightCents: number,
  totalShippedQty: number,
): boolean {
  if (!order || refundableFreightCents <= 0 || totalShippedQty > 0) {
    return false;
  }
  return order.lines.every((line) => {
    const rem = lineBudgetRemainingQty(order, line.lineId, line.quantity);
    const val = Math.floor(Number(afQtys[line.lineId] ?? "0") || 0);
    return (
      val === rem &&
      rem ===
        line.quantity - Number(order.refundBudget?.paidQty?.[line.lineId] ?? 0)
    );
  });
}

export function validateAfterSalesLines(
  order: BuyerOrder,
  lineCaps: Record<string, ResolvedLineCap>,
  afQtys: Record<string, string>,
  afType: AfterSalesType,
  refundTarget: string,
): { ok: true; quantities: Record<string, number> } | { ok: false; error: string } {
  const quantities: Record<string, number> = {};
  for (const line of order.lines) {
    const cap = lineCaps[line.lineId];
    const maxAllowed = cap?.maxQty ?? 0;
    const raw = Math.floor(Number(afQtys[line.lineId] ?? "0") || 0);
    if (raw > 0 && cap?.blockedCode) {
      return {
        ok: false,
        error: translateStorefrontError(
          { code: cap.blockedCode },
          "当前商品暂不可发起售后",
        ),
      };
    }
    if (
      raw > 0 &&
      afType === "REFUND_ONLY" &&
      !refundTarget &&
      cap?.needsPoolSelection
    ) {
      return { ok: false, error: "请选择本次退款对应已签收还是未签收商品" };
    }
    if (raw > maxAllowed) {
      return {
        ok: false,
        error: `商品「${line.title}」最多可退 ${maxAllowed} 件，请调整数量`,
      };
    }
    if (raw > 0) quantities[line.lineId] = raw;
  }
  if (Object.keys(quantities).length === 0) {
    return { ok: false, error: "请至少为一项商品填写大于 0 的售后数量" };
  }
  return { ok: true, quantities };
}

export interface AfterSalesDraftState {
  afType: AfterSalesType;
  afReason: string;
  refundTarget: string;
  afQtys: Record<string, string>;
  afFiles: File[];
  afIncludeFreight: boolean;
}

export const INITIAL_AFTERSALES_DRAFT: AfterSalesDraftState = {
  afType: "REFUND_ONLY",
  afReason: "",
  refundTarget: "",
  afQtys: {},
  afFiles: [],
  afIncludeFreight: false,
};

export type AfterSalesDraftAction =
  | { type: "RESET_ORDER"; order: BuyerOrder }
  | {
      type: "APPLY_INITIAL_POOLS";
      order: BuyerOrder;
      snapshot: AfterSalesPoolsSnapshot;
    }
  | {
      type: "SET_TYPE";
      afType: AfterSalesType;
      lineIds: string[];
      numericCaps: Record<string, number>;
    }
  | {
      type: "SET_TARGET";
      refundTarget: string;
      lineIds: string[];
      numericCaps: Record<string, number>;
    }
  | {
      type: "CLAMP_AFTER_REFRESH";
      afType: AfterSalesType;
      refundTarget: string;
      lineIds: string[];
      numericCaps: Record<string, number>;
    }
  | { type: "SET_LINE_QTY"; lineId: string; value: string }
  | { type: "SET_REASON"; value: string }
  | { type: "SET_FILES"; files: File[] }
  | { type: "SET_INCLUDE_FREIGHT"; value: boolean };

export function afterSalesDraftReducer(
  state: AfterSalesDraftState,
  action: AfterSalesDraftAction,
): AfterSalesDraftState {
  switch (action.type) {
    case "RESET_ORDER": {
      const defaults: Record<string, string> = {};
      for (const line of action.order.lines) {
        defaults[line.lineId] = String(
          lineBudgetRemainingQty(action.order, line.lineId, line.quantity),
        );
      }
      return {
        ...state,
        afType: "REFUND_ONLY",
        afReason: "",
        refundTarget: "",
        afFiles: [],
        afQtys: defaults,
      };
    }
    case "APPLY_INITIAL_POOLS": {
      const nextQtys: Record<string, string> = {};
      for (const line of action.order.lines) {
        const linePool = action.snapshot.lines?.[line.lineId];
        const maxQty = linePool
          ? resolveAfterSalesLineCap(linePool, "REFUND_ONLY", "").maxQty
          : lineBudgetRemainingQty(action.order, line.lineId, line.quantity);
        nextQtys[line.lineId] = String(maxQty);
      }
      return { ...state, afQtys: nextQtys };
    }
    case "SET_TYPE":
      return {
        ...state,
        afType: action.afType,
        afQtys: clampAfterSalesQuantities(
          action.lineIds,
          state.afQtys,
          action.numericCaps,
        ),
      };
    case "SET_TARGET":
      return {
        ...state,
        refundTarget: action.refundTarget,
        afQtys: clampAfterSalesQuantities(
          action.lineIds,
          state.afQtys,
          action.numericCaps,
        ),
      };
    case "CLAMP_AFTER_REFRESH":
      return {
        ...state,
        afType: action.afType,
        refundTarget: action.refundTarget,
        afQtys: clampAfterSalesQuantities(
          action.lineIds,
          state.afQtys,
          action.numericCaps,
        ),
      };
    case "SET_LINE_QTY":
      return {
        ...state,
        afQtys: { ...state.afQtys, [action.lineId]: action.value },
      };
    case "SET_REASON":
      return { ...state, afReason: action.value };
    case "SET_FILES":
      return { ...state, afFiles: action.files };
    case "SET_INCLUDE_FREIGHT":
      return { ...state, afIncludeFreight: action.value };
  }
}
