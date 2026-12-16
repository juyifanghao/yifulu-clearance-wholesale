import type {
  AfterSalesOpenRequestDTO,
  DamagedAssetClaimDTO,
} from "../../../generated/contracts";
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
  | "NEGOTIATED_COMPENSATION"
  | "PARTIAL_ASSET_RETURN";

export interface ClearanceAssetOption {
  lineId: string;
  lineTitle: string;
  assetRef: string;
  name: string;
  quantity: number;
  unit: string;
}

export interface PartialAssetClaimDraft {
  id: string;
  lineId: string;
  assetRef: string;
  damagedQty: string;
  issueNote: string;
  amountYuan: string;
}

export interface ClearanceTakeAllContext {
  isTakeAllClearance: boolean;
  canPartialAssetReturn: boolean;
  eligibleLineIds: string[];
  assets: ClearanceAssetOption[];
  totalRemainingCents: number;
}

function parseDisclosureSnapshotObject(
  raw: string | undefined,
): Record<string, unknown> | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

export function extractClearanceTakeAllContext(
  order: BuyerOrder | null,
): ClearanceTakeAllContext {
  if (!order || order.scene !== "CLEARANCE") {
    return {
      isTakeAllClearance: false,
      canPartialAssetReturn: false,
      eligibleLineIds: [],
      assets: [],
      totalRemainingCents: 0,
    };
  }

  let isTakeAllClearance = false;
  const eligibleLineIds: string[] = [];
  const assets: ClearanceAssetOption[] = [];
  let totalRemainingCents = 0;

  for (const line of order.lines) {
    const snapshot = parseDisclosureSnapshotObject(line.disclosureSnapshot);
    if (!snapshot || snapshot.saleMode !== "TAKE_ALL") {
      continue;
    }
    isTakeAllClearance = true;
    const receivedQty = Number(order.received?.[line.lineId] ?? 0);
    const remQty = lineBudgetRemainingQty(order, line.lineId, line.quantity);
    const remCents = lineBudgetRemainingCents(
      order,
      line.lineId,
      line.goodsCents,
    );
    if (receivedQty <= 0 || remQty <= 0 || remCents <= 0) {
      continue;
    }
    eligibleLineIds.push(line.lineId);
    totalRemainingCents += remCents;
    const rawAssets = snapshot.assets;
    if (Array.isArray(rawAssets)) {
      for (const entry of rawAssets) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          continue;
        }
        const record = entry as Record<string, unknown>;
        const assetRef =
          typeof record.assetRef === "string" ? record.assetRef.trim() : "";
        const qty = Number(record.quantity ?? 0);
        if (!assetRef || !Number.isFinite(qty) || qty <= 0) {
          continue;
        }
        const name =
          typeof record.name === "string" && record.name.trim()
            ? record.name.trim()
            : assetRef;
        const unit =
          typeof record.unit === "string" && record.unit.trim()
            ? record.unit.trim()
            : "件";
        assets.push({
          lineId: line.lineId,
          lineTitle: line.title,
          assetRef,
          name,
          quantity: Math.floor(qty),
          unit,
        });
      }
    }
  }

  return {
    isTakeAllClearance,
    canPartialAssetReturn: eligibleLineIds.length > 0,
    eligibleLineIds,
    assets,
    totalRemainingCents,
  };
}

export function createDefaultPartialAssetClaim(
  context: ClearanceTakeAllContext,
  seq: number,
): PartialAssetClaimDraft {
  const firstAsset = context.assets[0];
  return {
    id: `claim_${seq}`,
    lineId: firstAsset?.lineId ?? context.eligibleLineIds[0] ?? "",
    assetRef: firstAsset?.assetRef ?? "",
    damagedQty: "1",
    issueNote: "",
    amountYuan: "",
  };
}

export function buildPartialAssetReturnReason(
  baseReason: string,
  claims: readonly PartialAssetClaimDraft[],
): string {
  const trimmed = baseReason.trim();
  const details = claims
    .map((claim) => ({
      ref: claim.assetRef.trim(),
      note: claim.issueNote.trim(),
    }))
    .filter((entry) => entry.ref.length > 0 && entry.note.length > 0);
  if (details.length === 0) return trimmed;
  const summary = details
    .map((entry) => `${entry.ref}: ${entry.note}`)
    .join("；");
  return `${trimmed}\n【受损子资产说明】${summary}`;
}

export function validatePartialAssetReturnClaims(
  order: BuyerOrder,
  claims: readonly PartialAssetClaimDraft[],
  baseReason: string,
):
  | {
      ok: true;
      requestedLineAmountsCents: Record<string, number>;
      assetClaims: DamagedAssetClaimDTO[];
      effectiveReason: string;
    }
  | { ok: false; error: string } {
  if (order.scene !== "CLEARANCE") {
    return { ok: false, error: "仅整批清仓订单支持部分子资产退赔" };
  }
  const context = extractClearanceTakeAllContext(order);
  if (!context.isTakeAllClearance) {
    return {
      ok: false,
      error: "仅整批（TAKE_ALL）清仓订单支持部分子资产退赔",
    };
  }
  if (!context.canPartialAssetReturn) {
    return {
      ok: false,
      error: "整批清仓商品签收后且存在剩余可赔额度时方可发起部分子资产退赔",
    };
  }
  if (claims.length === 0) {
    return { ok: false, error: "请至少添加 1 条受损子资产退赔明细" };
  }
  if (claims.length > 50) {
    return { ok: false, error: "单次最多提交 50 条受损子资产退赔明细" };
  }

  const allowedQtyByRef = new Map<string, number>();
  const lineIdByRef = new Map<string, string>();
  for (const asset of context.assets) {
    allowedQtyByRef.set(
      asset.assetRef,
      (allowedQtyByRef.get(asset.assetRef) ?? 0) + asset.quantity,
    );
    if (!lineIdByRef.has(asset.assetRef)) {
      lineIdByRef.set(asset.assetRef, asset.lineId);
    }
  }
  const hasKnownAssets = allowedQtyByRef.size > 0;

  const claimedQtyByRef = new Map<string, number>();
  const requestedLineAmountsCents: Record<string, number> = {};
  const assetClaims: DamagedAssetClaimDTO[] = [];

  for (let idx = 0; idx < claims.length; idx += 1) {
    const claim = claims[idx];
    const rowLabel = `第 ${idx + 1} 条子资产明细`;
    const assetRef = claim.assetRef.trim();
    if (!assetRef) {
      return { ok: false, error: `${rowLabel}请填写或选择受损子资产编号` };
    }
    if (assetRef.length > 80) {
      return { ok: false, error: `${rowLabel}子资产编号最多 80 个字符` };
    }
    if (hasKnownAssets && !allowedQtyByRef.has(assetRef)) {
      return {
        ok: false,
        error: `${rowLabel}子资产编号「${assetRef}」不在当前清仓批次资产清单中`,
      };
    }

    const qtyRaw = claim.damagedQty.trim();
    if (!/^[1-9]\d*$/.test(qtyRaw)) {
      return { ok: false, error: `${rowLabel}请输入大于 0 的整数受损数量` };
    }
    const damagedQty = Number(qtyRaw);
    if (!Number.isSafeInteger(damagedQty) || damagedQty <= 0) {
      return { ok: false, error: `${rowLabel}请输入大于 0 的整数受损数量` };
    }
    const nextRefQty = (claimedQtyByRef.get(assetRef) ?? 0) + damagedQty;
    if (hasKnownAssets) {
      const maxAssetQty = allowedQtyByRef.get(assetRef) ?? 0;
      if (nextRefQty > maxAssetQty) {
        return {
          ok: false,
          error: `子资产「${assetRef}」累计受损数量（${nextRefQty}）超出批次清单上限（最多 ${maxAssetQty}）`,
        };
      }
    }
    claimedQtyByRef.set(assetRef, nextRefQty);

    const amountRaw = claim.amountYuan.trim();
    if (!amountRaw) {
      return { ok: false, error: `${rowLabel}请填写大于 0 的申请赔付金额` };
    }
    const agreedAmountCents = parseYuanInputToCents(amountRaw);
    if (agreedAmountCents === null || agreedAmountCents <= 0) {
      return {
        ok: false,
        error: `${rowLabel}请输入大于 0 的有效赔付金额（最多保留两位小数）`,
      };
    }

    const mappedLineId = lineIdByRef.get(assetRef);
    const resolvedLineId =
      mappedLineId ??
      (claim.lineId && context.eligibleLineIds.includes(claim.lineId)
        ? claim.lineId
        : (context.eligibleLineIds[0] ?? ""));
    const targetLine = order.lines.find(
      (line) => line.lineId === resolvedLineId,
    );
    if (!targetLine) {
      return { ok: false, error: `${rowLabel}未匹配到已签收的清仓订单行` };
    }
    const receivedQty = Number(order.received?.[targetLine.lineId] ?? 0);
    if (receivedQty <= 0) {
      return {
        ok: false,
        error: `商品「${targetLine.title}」尚未签收，暂不支持部分子资产退赔`,
      };
    }
    if (lineBudgetRemainingQty(order, targetLine.lineId, targetLine.quantity) <= 0) {
      return {
        ok: false,
        error: `商品「${targetLine.title}」已无剩余可退数量，不可再发起退赔`,
      };
    }

    requestedLineAmountsCents[targetLine.lineId] =
      (requestedLineAmountsCents[targetLine.lineId] ?? 0) + agreedAmountCents;
    assetClaims.push({
      assetRef,
      damagedQty,
      agreedAmountCents,
    });
  }

  for (const [lineId, totalCents] of Object.entries(requestedLineAmountsCents)) {
    const targetLine = order.lines.find((line) => line.lineId === lineId);
    const maxCents = targetLine
      ? lineBudgetRemainingCents(order, targetLine.lineId, targetLine.goodsCents)
      : 0;
    if (totalCents > maxCents) {
      return {
        ok: false,
        error: `商品「${targetLine?.title ?? lineId}」部分子资产退赔合计超出剩余可赔额度（最多 ${formatMoneyFromCents(maxCents)}）`,
      };
    }
  }

  if (!baseReason.trim()) {
    return { ok: false, error: "请简要填写申请退款或售后的具体原因" };
  }
  const effectiveReason = buildPartialAssetReturnReason(baseReason, claims);
  if (effectiveReason.length > 1000) {
    return {
      ok: false,
      error: "售后原因与受损子资产说明合并后超过 1000 个字符，请精简后再提交",
    };
  }

  return {
    ok: true,
    requestedLineAmountsCents,
    assetClaims,
    effectiveReason,
  };
}

export function buildPartialAssetReturnOpenPayload(params: {
  order: BuyerOrder;
  claims: readonly PartialAssetClaimDraft[];
  reason: string;
  evidenceIds: readonly string[];
}): { ok: true; payload: AfterSalesOpenRequestDTO } | { ok: false; error: string } {
  if (params.evidenceIds.length === 0) {
    return {
      ok: false,
      error: "请至少上传 1 张现场问题实拍照片（最多 8 张）",
    };
  }
  const validated = validatePartialAssetReturnClaims(
    params.order,
    params.claims,
    params.reason,
  );
  if (!validated.ok) return validated;
  return {
    ok: true,
    payload: {
      orderId: params.order.id,
      type: "RETURN_REFUND",
      resolutionMode: "PARTIAL_ASSET_RETURN",
      requestedLineAmountsCents: validated.requestedLineAmountsCents,
      assetClaims: validated.assetClaims,
      includeFreight: false,
      reason: validated.effectiveReason,
      evidenceIds: [...params.evidenceIds],
    },
  };
}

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
  assetClaims: PartialAssetClaimDraft[];
  claimSeq: number;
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
  assetClaims: [],
  claimSeq: 1,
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
      type: "SET_RESOLUTION_MODE";
      mode: AfterSalesResolutionModeOption;
      order?: BuyerOrder;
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
  | { type: "SET_LINE_AMOUNT_YUAN"; lineId: string; value: string }
  | { type: "ADD_ASSET_CLAIM"; order: BuyerOrder }
  | { type: "REMOVE_ASSET_CLAIM"; claimId: string }
  | {
      type: "UPDATE_ASSET_CLAIM";
      claimId: string;
      patch: Partial<Omit<PartialAssetClaimDraft, "id">>;
    }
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
      const clearanceCtx = extractClearanceTakeAllContext(action.order);
      return {
        ...state,
        resolutionMode: "QUANTITY_REFUND",
        afType: "REFUND_ONLY",
        afReason: "",
        refundTarget: "",
        afFiles: [],
        afQtys: defaults,
        afAmountsYuan: amountDefaults,
        assetClaims: clearanceCtx.canPartialAssetReturn
          ? [createDefaultPartialAssetClaim(clearanceCtx, 1)]
          : [],
        claimSeq: 2,
      };
    }
    case "SET_RESOLUTION_MODE": {
      const nextClaims =
        action.mode === "PARTIAL_ASSET_RETURN" &&
        state.assetClaims.length === 0 &&
        action.order
          ? [
              createDefaultPartialAssetClaim(
                extractClearanceTakeAllContext(action.order),
                state.claimSeq,
              ),
            ]
          : state.assetClaims;
      const nextSeq =
        nextClaims !== state.assetClaims ? state.claimSeq + 1 : state.claimSeq;
      return {
        ...state,
        resolutionMode: action.mode,
        afType:
          action.mode === "NEGOTIATED_COMPENSATION"
            ? "REFUND_ONLY"
            : action.mode === "PARTIAL_ASSET_RETURN"
              ? "RETURN_REFUND"
              : state.afType,
        afIncludeFreight:
          action.mode === "QUANTITY_REFUND" ? state.afIncludeFreight : false,
        assetClaims: nextClaims,
        claimSeq: nextSeq,
      };
    }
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
    case "ADD_ASSET_CLAIM": {
      if (state.assetClaims.length >= 50) return state;
      const clearanceCtx = extractClearanceTakeAllContext(action.order);
      return {
        ...state,
        assetClaims: [
          ...state.assetClaims,
          createDefaultPartialAssetClaim(clearanceCtx, state.claimSeq),
        ],
        claimSeq: state.claimSeq + 1,
      };
    }
    case "REMOVE_ASSET_CLAIM":
      return {
        ...state,
        assetClaims: state.assetClaims.filter(
          (item) => item.id !== action.claimId,
        ),
      };
    case "UPDATE_ASSET_CLAIM":
      return {
        ...state,
        assetClaims: state.assetClaims.map((item) =>
          item.id === action.claimId ? { ...item, ...action.patch } : item,
        ),
      };
    case "SET_REASON":
      return { ...state, afReason: action.value };
    case "SET_FILES":
      return { ...state, afFiles: action.files };
    case "SET_INCLUDE_FREIGHT":
      return { ...state, afIncludeFreight: action.value };
  }
}
