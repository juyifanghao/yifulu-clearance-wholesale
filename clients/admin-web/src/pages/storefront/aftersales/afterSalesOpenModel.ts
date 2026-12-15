import type { BuyerOrder, BuyerShipment } from "../storefrontTypes";
import { translateStorefrontError } from "../storefrontApi";
import { formatMoneyFromCents, parseYuanToCents } from "../../../domain/money";
import {
  clampAfterSalesQuantities,
  listSelectableInTransitShipments,
  resolveAfterSalesLineCap,
  shipmentPhysicalInTransitQty,
  type AfterSalesPoolsSnapshot,
  type AfterSalesType,
  type ResolvedLineCap,
} from "../../../domain/afterSalesPoolCap";

export type AfterSalesResolutionModeOption =
  | "QUANTITY_REFUND"
  | "NEGOTIATED_COMPENSATION";

export function lineBudgetRemainingQty(
  order: BuyerOrder,
  lineId: string,
  lineQty: number,
): number {
  const held = Number(order.refundBudget?.heldQty?.[lineId] ?? 0);
  const paid = Number(order.refundBudget?.paidQty?.[lineId] ?? 0);
  return Math.max(0, lineQty - held - paid);
}

export function lineBudgetRemainingCents(
  order: BuyerOrder,
  lineId: string,
  lineGoodsCents: number,
): number {
  const held = Number(order.refundBudget?.heldCents?.[lineId] ?? 0);
  const paid = Number(order.refundBudget?.paidCents?.[lineId] ?? 0);
  return Math.max(0, lineGoodsCents - held - paid);
}

export function parseYuanInputToCents(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null;
  return parseYuanToCents(trimmed);
}

export function validateCompensationLineAmounts(
  order: BuyerOrder,
  afAmountsYuan: Record<string, string>,
):
  | { ok: true; requestedLineAmountsCents: Record<string, number> }
  | { ok: false; error: string } {
  const requestedLineAmountsCents: Record<string, number> = {};
  for (const line of order.lines) {
    const raw = (afAmountsYuan[line.lineId] ?? "").trim();
    if (!raw) continue;
    const cents = parseYuanInputToCents(raw);
    if (cents === null || cents < 0) {
      return {
        ok: false,
        error: `商品「${line.title}」请输入有效的索赔金额（最多保留两位小数）`,
      };
    }
    if (cents === 0) continue;
    const shippedQty = Number(order.shipped?.[line.lineId] ?? 0);
    if (shippedQty <= 0) {
      return {
        ok: false,
        error: `商品「${line.title}」尚未发货，暂不支持定额折价赔偿`,
      };
    }
    const remQty = lineBudgetRemainingQty(order, line.lineId, line.quantity);
    if (remQty <= 0) {
      return {
        ok: false,
        error: `商品「${line.title}」已无剩余可退数量，不可再发起定额赔偿`,
      };
    }
    const maxCents = lineBudgetRemainingCents(
      order,
      line.lineId,
      line.goodsCents,
    );
    if (cents > maxCents) {
      return {
        ok: false,
        error: `商品「${line.title}」索赔金额超出剩余可退额度（最多 ${formatMoneyFromCents(maxCents)}）`,
      };
    }
    requestedLineAmountsCents[line.lineId] = cents;
  }
  if (Object.keys(requestedLineAmountsCents).length === 0) {
    return { ok: false, error: "请至少为一项已发货商品填写大于 0 的协商赔偿金额" };
  }
  return { ok: true, requestedLineAmountsCents };
}

function buildMoneyExhaustedCap(received: number): ResolvedLineCap {
  return {
    maxQty: 0,
    received,
    postReceiptAvailable: 0,
    postReceiptOccupied: received,
    shipmentPhysicalInTransit: null,
    shipmentOccupied: 0,
    needsPoolSelection: false,
    needsShipmentSelection: false,
    blockedCode: "",
    caption: "已全额赔付（剩余可退 ¥0.00）· 最多可退 0",
  };
}

function buildFallbackCap(
  order: BuyerOrder,
  lineId: string,
  lineQty: number,
  lineGoodsCents: number,
  afType: AfterSalesType,
): ResolvedLineCap {
  const rec = Number(order.received?.[lineId] ?? 0);
  if (lineBudgetRemainingCents(order, lineId, lineGoodsCents) <= 0) {
    return buildMoneyExhaustedCap(rec);
  }
  const rem = lineBudgetRemainingQty(order, lineId, lineQty);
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
    if (
      lineBudgetRemainingCents(targetOrder, line.lineId, line.goodsCents) <= 0
    ) {
      result[line.lineId] = buildMoneyExhaustedCap(
        Number(targetOrder.received?.[line.lineId] ?? 0),
      );
      continue;
    }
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
        line.goodsCents,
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
  resolutionMode: AfterSalesResolutionModeOption;
  afType: AfterSalesType;
  afReason: string;
  refundTarget: string;
  afQtys: Record<string, string>;
  afAmountsYuan: Record<string, string>;
  afFiles: File[];
  afIncludeFreight: boolean;
}

export const INITIAL_AFTERSALES_DRAFT: AfterSalesDraftState = {
  resolutionMode: "QUANTITY_REFUND",
  afType: "REFUND_ONLY",
  afReason: "",
  refundTarget: "",
  afQtys: {},
  afAmountsYuan: {},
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
  | { type: "SET_RESOLUTION_MODE"; mode: AfterSalesResolutionModeOption }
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
  | { type: "SET_LINE_AMOUNT_YUAN"; lineId: string; value: string }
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
      const amountDefaults: Record<string, string> = {};
      for (const line of action.order.lines) {
        const remCents = lineBudgetRemainingCents(
          action.order,
          line.lineId,
          line.goodsCents,
        );
        defaults[line.lineId] = String(
          remCents <= 0
            ? 0
            : lineBudgetRemainingQty(action.order, line.lineId, line.quantity),
        );
        amountDefaults[line.lineId] = "";
      }
      return {
        ...state,
        resolutionMode: "QUANTITY_REFUND",
        afType: "REFUND_ONLY",
        afReason: "",
        refundTarget: "",
        afFiles: [],
        afQtys: defaults,
        afAmountsYuan: amountDefaults,
      };
    }
    case "SET_RESOLUTION_MODE":
      return {
        ...state,
        resolutionMode: action.mode,
        afType: action.mode === "NEGOTIATED_COMPENSATION" ? "REFUND_ONLY" : state.afType,
        afIncludeFreight:
          action.mode === "NEGOTIATED_COMPENSATION"
            ? false
            : state.afIncludeFreight,
      };
    case "APPLY_INITIAL_POOLS": {
      const nextQtys: Record<string, string> = {};
      for (const line of action.order.lines) {
        const remCents = lineBudgetRemainingCents(
          action.order,
          line.lineId,
          line.goodsCents,
        );
        if (remCents <= 0) {
          nextQtys[line.lineId] = "0";
          continue;
        }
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
    case "SET_LINE_AMOUNT_YUAN":
      return {
        ...state,
        afAmountsYuan: { ...state.afAmountsYuan, [action.lineId]: action.value },
      };
    case "SET_REASON":
      return { ...state, afReason: action.value };
    case "SET_FILES":
      return { ...state, afFiles: action.files };
    case "SET_INCLUDE_FREIGHT":
      return { ...state, afIncludeFreight: action.value };
  }
}
