import type {
  CatalogDetail,
  CheckoutSelection,
  MixedPolicyView,
  SiblingSkuItem,
} from "../storefrontTypes";
import {
  formatYuan,
  matchWholesaleTier,
  snapQuantity,
  validateQuantity,
} from "../storefrontFormat";

export interface ProductDetailMatrixEntry {
  sku: SiblingSkuItem;
  qty: number;
  unitCents: number;
  subtotalCents: number;
}

export interface ProductDetailMatrixSummary {
  entries: ProductDetailMatrixEntry[];
  selectedSkuCount: number;
  totalQty: number;
  totalCents: number;
  inPolicyCount: number;
  inPolicyQty: number;
  inPolicyCents: number;
  unitConflict: boolean;
  mixSatisfied: boolean;
  waiveMin: boolean;
  waivedListingIds: string[];
  buyNowError: string;
  addCartError: string;
}

function skuMatchesMixedPolicy(
  sku: Pick<SiblingSkuItem, "mixedGroupId">,
  mixedPolicy?: MixedPolicyView,
): boolean {
  return Boolean(
    mixedPolicy?.enabled &&
      mixedPolicy.id &&
      sku.mixedGroupId === mixedPolicy.id,
  );
}

function skuHasQuantityUnitMismatch(
  sku: Pick<SiblingSkuItem, "unit">,
  mixedPolicy?: MixedPolicyView,
): boolean {
  if (!mixedPolicy?.enabled || mixedPolicy.thresholdType !== "QUANTITY") {
    return false;
  }
  const expectedUnit = (mixedPolicy.quantityUnit || "").trim();
  return Boolean(expectedUnit && sku.unit !== expectedUnit);
}

export function isSkuMinWaived(
  sku: Pick<SiblingSkuItem, "mixedGroupId" | "unit">,
  summary: Pick<ProductDetailMatrixSummary, "waiveMin" | "unitConflict">,
  mixedPolicy?: MixedPolicyView,
): boolean {
  return (
    summary.waiveMin &&
    !summary.unitConflict &&
    skuMatchesMixedPolicy(sku, mixedPolicy) &&
    !skuHasQuantityUnitMismatch(sku, mixedPolicy)
  );
}

export {
  defaultInitialQty,
  defaultVisitDate,
  evaluateSingleSkuQty,
  initialSkuDraftsForItem,
  isSkuMixedWaivedForCart,
  isWholesaleSkuPurchasable,
  resolveClearanceUnavailableMessage,
  resolveSkuEffectiveMinQty,
  sanitizeSkuDrafts,
  skuLabelOf,
  snapSingleSkuQty,
  type SingleSkuQtyEvaluation,
} from "./productDetailQtyRules";
import {
  isWholesaleSkuPurchasable,
  resolveClearanceUnavailableMessage,
  skuLabelOf,
  snapSingleSkuQty,
} from "./productDetailQtyRules";

export function computeProductDetailMatrix({
  isMultiSku,
  siblings,
  skuDrafts,
  mixedPolicy,
  unit,
  delistedSiblingIds,
}: {
  isMultiSku: boolean;
  siblings: SiblingSkuItem[];
  skuDrafts: Record<string, string>;
  mixedPolicy?: MixedPolicyView;
  unit: string;
  delistedSiblingIds?: ReadonlySet<string>;
}): ProductDetailMatrixSummary {
  if (!isMultiSku) {
    return {
      entries: [],
      selectedSkuCount: 0,
      totalQty: 0,
      totalCents: 0,
      inPolicyCount: 0,
      inPolicyQty: 0,
      inPolicyCents: 0,
      unitConflict: false,
      mixSatisfied: false,
      waiveMin: false,
      waivedListingIds: [],
      buyNowError: "",
      addCartError: "",
    };
  }

  const entries: ProductDetailMatrixEntry[] = [];
  for (const sku of siblings) {
    if (!isWholesaleSkuPurchasable(sku, mixedPolicy, delistedSiblingIds)) {
      continue;
    }
    const raw = Number(skuDrafts[sku.listingId] ?? "0");
    const qty = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
    if (qty > 0) {
      const hit = matchWholesaleTier(sku.tiers, qty);
      const unitCents = hit ? hit.unitPriceCents : sku.priceCents;
      entries.push({
        sku,
        qty,
        unitCents,
        subtotalCents: unitCents * qty,
      });
    }
  }

  const totalQty = entries.reduce((sum, entry) => sum + entry.qty, 0);
  const totalCents = entries.reduce(
    (sum, entry) => sum + entry.subtotalCents,
    0,
  );

  const inPolicyEntries = entries.filter((entry) =>
    skuMatchesMixedPolicy(entry.sku, mixedPolicy),
  );
  const inPolicyQty = inPolicyEntries.reduce((sum, entry) => sum + entry.qty, 0);
  const inPolicyCents = inPolicyEntries.reduce(
    (sum, entry) => sum + entry.subtotalCents,
    0,
  );
  const unitMismatchEntry = inPolicyEntries.find((entry) =>
    skuHasQuantityUnitMismatch(entry.sku, mixedPolicy),
  );
  const unitConflict = Boolean(unitMismatchEntry);

  let mixSatisfied = false;
  let waiveMin = false;
  if (mixedPolicy?.enabled && inPolicyEntries.length > 0 && !unitConflict) {
    const metric =
      mixedPolicy.thresholdType === "QUANTITY" ? inPolicyQty : inPolicyCents;
    mixSatisfied = metric >= mixedPolicy.minimum;
    waiveMin =
      mixSatisfied &&
      mixedPolicy.waiveSkuMinimum &&
      inPolicyEntries.length >= 2;
  }
  const waivedListingIds = waiveMin
    ? inPolicyEntries.map((entry) => entry.sku.listingId)
    : [];
  const waivedSet = new Set(waivedListingIds);

  let addCartError = "";
  let buyNowError = "";
  if (entries.length === 0) {
    addCartError = "请在规格表中至少选择 1 款规格的采购数量";
    buyNowError = addCartError;
  } else {
    if (unitMismatchEntry && mixedPolicy) {
      const expectedUnit = (mixedPolicy.quantityUnit || unit).trim();
      buyNowError = `规格「${skuLabelOf(unitMismatchEntry.sku)}」计量单位（${unitMismatchEntry.sku.unit}）与混批规则要求（${expectedUnit}）不一致，无法混批立即订购`;
    }
    for (const entry of entries) {
      if (entry.qty > entry.sku.available) {
        const msg = `规格「${skuLabelOf(entry.sku)}」库存仅剩 ${entry.sku.available}${entry.sku.unit}`;
        addCartError = addCartError || msg;
        buyNowError = buyNowError || msg;
      }
      const step = Math.max(1, entry.sku.purchaseStep || 1);
      const min = Math.max(1, entry.sku.minOrderQty || 1);
      const skuInPolicy = skuMatchesMixedPolicy(entry.sku, mixedPolicy);
      const skuUnitMismatch =
        skuInPolicy && skuHasQuantityUnitMismatch(entry.sku, mixedPolicy);
      if (waivedSet.has(entry.sku.listingId)) {
        if (entry.qty % step !== 0) {
          const msg = `规格「${skuLabelOf(entry.sku)}」需按 ${step}${entry.sku.unit} 的整数倍采购`;
          addCartError = addCartError || msg;
          buyNowError = buyNowError || msg;
        }
      } else {
        if (entry.qty < min) {
          const msg = `规格「${skuLabelOf(entry.sku)}」最低 ${min}${entry.sku.unit} 起批`;
          buyNowError = buyNowError || msg;
          if (!skuInPolicy || !mixedPolicy?.waiveSkuMinimum || skuUnitMismatch) {
            addCartError = addCartError || msg;
          } else if (entry.qty % step !== 0) {
            addCartError =
              addCartError ||
              `规格「${skuLabelOf(entry.sku)}」加入进货单需按 ${step}${entry.sku.unit} 的整数倍采购`;
          }
        } else if ((entry.qty - min) % step !== 0) {
          const msg = `规格「${skuLabelOf(entry.sku)}」需从 ${min}${entry.sku.unit} 起按 ${step}${entry.sku.unit} 递增`;
          addCartError = addCartError || msg;
          buyNowError = buyNowError || msg;
        }
      }
    }
    if (
      !buyNowError &&
      mixedPolicy?.enabled &&
      inPolicyEntries.length > 0 &&
      !mixSatisfied
    ) {
      if (mixedPolicy.thresholdType === "QUANTITY") {
        const u = mixedPolicy.quantityUnit || unit;
        buyNowError = `立即订购需满同店混批门槛 ${mixedPolicy.minimum}${u}（当前共 ${inPolicyQty}${u}，或先加入进货单与其他商品凑单）`;
      } else {
        buyNowError = `立即订购需满混批金额 ¥${formatYuan(mixedPolicy.minimum)}（或先加入进货单凑单）`;
      }
    }
  }

  return {
    entries,
    selectedSkuCount: entries.length,
    totalQty,
    totalCents,
    inPolicyCount: inPolicyEntries.length,
    inPolicyQty,
    inPolicyCents,
    unitConflict,
    mixSatisfied,
    waiveMin,
    waivedListingIds,
    buyNowError,
    addCartError,
  };
}

export function computeSteppedMatrixQty(
  sku: SiblingSkuItem,
  currentDraft: string | undefined,
  delta: number,
  waiveMin: boolean,
): number | null {
  if (sku.available <= 0 || sku.availability !== "AVAILABLE") return null;
  const step = Math.max(1, sku.purchaseStep || 1);
  const min = waiveMin ? step : Math.max(1, sku.minOrderQty || 1);
  const current = Math.max(0, Math.floor(Number(currentDraft ?? "0") || 0));
  if (delta > 0) {
    const target = current === 0 ? min : current + step;
    return snapQuantity(target, min, step, sku.available, waiveMin);
  }
  return current - step < min ? 0 : current - step;
}

export function computeSnappedMatrixQty(
  sku: SiblingSkuItem,
  currentDraft: string | undefined,
  waiveMin: boolean,
): number {
  const raw = Number(currentDraft ?? "0");
  if (
    !Number.isFinite(raw) ||
    raw <= 0 ||
    sku.available <= 0 ||
    sku.availability !== "AVAILABLE"
  ) {
    return 0;
  }
  const step = Math.max(1, sku.purchaseStep || 1);
  const min = waiveMin ? step : Math.max(1, sku.minOrderQty || 1);
  return snapQuantity(raw, min, step, sku.available, waiveMin);
}

export function resolveBuyNowSelections({
  isMultiSku,
  isTakeAll,
  detail,
  parsedQty,
  minQty,
  stepQty,
  unit,
  matrixSummary,
  singleWaiveMin = false,
}: {
  isMultiSku: boolean;
  isTakeAll: boolean;
  detail: Pick<CatalogDetail, "id" | "available" | "availability">;
  parsedQty: number;
  minQty: number;
  stepQty: number;
  unit: string;
  matrixSummary: ProductDetailMatrixSummary;
  singleWaiveMin?: boolean;
}):
  | { ok: true; selections: CheckoutSelection[] }
  | { ok: false; error: string } {
  if (isMultiSku) {
    if (matrixSummary.buyNowError) {
      return { ok: false, error: matrixSummary.buyNowError };
    }
    return {
      ok: true,
      selections: matrixSummary.entries.map((e) => ({
        listingId: e.sku.listingId,
        quantity: e.qty,
        quotationId: "",
      })),
    };
  }

  if (singleWaiveMin && Number.isInteger(parsedQty) && parsedQty > 0 && parsedQty < minQty) {
    return {
      ok: false,
      error: `当前低于单款起批量（${minQty}${unit}），可先加入进货单与同店其他商品凑满混批门槛后结算`,
    };
  }

  const finalQty = isTakeAll
    ? 1
    : snapQuantity(parsedQty || minQty, minQty, stepQty, detail.available);
  const err = isTakeAll
    ? detail.available > 0
      ? ""
      : resolveClearanceUnavailableMessage(detail.availability, true)
    : validateQuantity(finalQty, minQty, stepQty, detail.available, unit);
  if (err) {
    return { ok: false, error: err };
  }
  return {
    ok: true,
    selections: [{ listingId: detail.id, quantity: finalQty, quotationId: "" }],
  };
}

export function resolveAddCartEntries({
  isMultiSku,
  detail,
  parsedQty,
  minQty,
  stepQty,
  unit,
  matrixSummary,
  singleWaiveMin = false,
  cartMinQty,
}: {
  isMultiSku: boolean;
  detail: Pick<CatalogDetail, "id" | "available">;
  parsedQty: number;
  minQty: number;
  stepQty: number;
  unit: string;
  matrixSummary: ProductDetailMatrixSummary;
  singleWaiveMin?: boolean;
  cartMinQty?: number;
}):
  | {
      ok: true;
      entries: Array<{ listingId: string; quantity: number }>;
      signature: string;
    }
  | { ok: false; error: string } {
  let entries: Array<{ listingId: string; quantity: number }>;
  if (isMultiSku) {
    if (matrixSummary.addCartError) {
      return { ok: false, error: matrixSummary.addCartError };
    }
    entries = matrixSummary.entries.map((e) => ({
      listingId: e.sku.listingId,
      quantity: e.qty,
    }));
  } else {
    const effectiveCartMin = singleWaiveMin
      ? Math.max(1, cartMinQty ?? stepQty ?? 1)
      : minQty;
    const finalQty = snapSingleSkuQty(
      parsedQty,
      effectiveCartMin,
      minQty,
      stepQty,
      detail.available,
      singleWaiveMin,
    );
    const err =
      singleWaiveMin && finalQty < minQty
        ? validateQuantity(
            finalQty,
            effectiveCartMin,
            stepQty,
            detail.available,
            unit,
          )
        : validateQuantity(finalQty, minQty, stepQty, detail.available, unit);
    if (err) {
      return { ok: false, error: err };
    }
    entries = [{ listingId: detail.id, quantity: finalQty }];
  }

  return {
    ok: true,
    entries,
    signature: entries.map((e) => `${e.listingId}:${e.quantity}`).join(","),
  };
}

export function resolveBatchIdemKey(
  current: { signature: string; key: string } | null,
  signature: string,
): { signature: string; key: string } {
  if (current?.signature === signature) {
    return current;
  }
  const nextKey =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return { signature, key: nextKey };
}
