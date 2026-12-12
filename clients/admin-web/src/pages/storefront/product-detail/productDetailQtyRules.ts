import { formatShanghaiDate } from "../../../domain/dateTime";
import type {
  CatalogDetail,
  CatalogItem,
  MixedPolicyView,
  SiblingSkuItem,
} from "../storefrontTypes";
import { snapQuantity, validateQuantity } from "../storefrontFormat";

export function defaultVisitDate(): string {
  return formatShanghaiDate(Date.now() + 24 * 3600 * 1000);
}

function isSingleSkuMixedWaivedItem(
  item: Pick<CatalogItem, "scene"> &
    Partial<
      Pick<
        CatalogDetail,
        "unit" | "mixedGroupId" | "mixedPolicy" | "siblingSkus"
      >
    >,
): boolean {
  if (item.scene !== "WHOLESALE") return false;
  if (Array.isArray(item.siblingSkus) && item.siblingSkus.length >= 2) {
    return false;
  }
  const policy = item.mixedPolicy;
  if (!policy?.enabled || !policy.waiveSkuMinimum) return false;
  const inPolicy =
    !policy.id ||
    item.mixedGroupId === undefined ||
    item.mixedGroupId === policy.id;
  if (!inPolicy) return false;
  if (
    policy.thresholdType === "QUANTITY" &&
    policy.quantityUnit?.trim() &&
    item.unit?.trim() &&
    policy.quantityUnit.trim() !== item.unit.trim()
  ) {
    return false;
  }
  return true;
}

export function defaultInitialQty(
  item: Pick<CatalogItem, "scene" | "saleMode" | "minOrderQty"> &
    Partial<
      Pick<
        CatalogDetail,
        | "purchaseStep"
        | "available"
        | "unit"
        | "mixedGroupId"
        | "mixedPolicy"
        | "siblingSkus"
      >
    >,
): number {
  if (item.scene === "CLEARANCE" && item.saleMode === "TAKE_ALL") {
    return 1;
  }
  const minQty = Math.max(1, item.minOrderQty || 1);
  const stepQty = Math.max(1, item.purchaseStep || 1);
  const available = Number(item.available ?? 0);
  if (
    isSingleSkuMixedWaivedItem(item) &&
    available >= stepQty &&
    available < minQty
  ) {
    return stepQty;
  }
  return minQty;
}

export function skuLabelOf(sku: SiblingSkuItem): string {
  const specStr = Object.values(sku.specs ?? {}).filter(Boolean).join(" · ");
  return specStr || sku.title || sku.skuCode;
}

export function isSkuMixedWaivedForCart(
  sku: Pick<CatalogItem, "mixedGroupId"> & Partial<Pick<CatalogItem, "unit">>,
  mixedPolicy?: MixedPolicyView,
): boolean {
  if (!mixedPolicy?.enabled || !mixedPolicy.waiveSkuMinimum) return false;
  const inPolicy =
    !mixedPolicy.id ||
    sku.mixedGroupId === undefined ||
    sku.mixedGroupId === mixedPolicy.id;
  if (!inPolicy) return false;
  const expectedUnit = mixedPolicy.quantityUnit?.trim() ?? "";
  const skuUnit = sku.unit?.trim() ?? "";
  if (
    mixedPolicy.thresholdType === "QUANTITY" &&
    expectedUnit.length > 0 &&
    skuUnit.length > 0 &&
    expectedUnit !== skuUnit
  ) {
    return false;
  }
  return true;
}

export function resolveSkuEffectiveMinQty(
  sku: Pick<CatalogItem, "minOrderQty" | "purchaseStep" | "mixedGroupId"> &
    Partial<Pick<CatalogItem, "unit">>,
  mixedPolicy?: MixedPolicyView,
): number {
  const waiveMinimum = isSkuMixedWaivedForCart(sku, mixedPolicy);
  return waiveMinimum
    ? Math.max(1, sku.purchaseStep || 1)
    : Math.max(1, sku.minOrderQty || 1);
}

export function isWholesaleSkuPurchasable(
  sku: Pick<
    CatalogItem,
    "available" | "availability" | "minOrderQty" | "purchaseStep" | "mixedGroupId"
  > & { listingId?: string; id?: string },
  mixedPolicy?: MixedPolicyView,
  delistedIds?: ReadonlySet<string>,
): boolean {
  const id = sku.listingId ?? sku.id;
  if (id && delistedIds?.has(id)) return false;
  if (sku.available <= 0 || sku.availability !== "AVAILABLE") return false;
  return sku.available >= resolveSkuEffectiveMinQty(sku, mixedPolicy);
}

export function initialSkuDraftsForItem(
  item: Pick<
    CatalogItem,
    | "id"
    | "available"
    | "availability"
    | "minOrderQty"
    | "purchaseStep"
    | "mixedGroupId"
    | "mixedPolicy"
  >,
): Record<string, string> {
  if (!isWholesaleSkuPurchasable(item, item.mixedPolicy)) {
    return { [item.id]: "0" };
  }
  const defaultQty = Math.max(1, item.minOrderQty || 1);
  if (item.available >= defaultQty) {
    return { [item.id]: String(defaultQty) };
  }
  const effectiveMin = resolveSkuEffectiveMinQty(item, item.mixedPolicy);
  const step = Math.max(1, item.purchaseStep || 1);
  return {
    [item.id]: String(snapQuantity(item.available, effectiveMin, step, item.available)),
  };
}

export function sanitizeSkuDrafts(
  prev: Record<string, string>,
  detail: Pick<
    CatalogItem,
    | "id"
    | "available"
    | "availability"
    | "minOrderQty"
    | "purchaseStep"
    | "mixedGroupId"
    | "mixedPolicy"
  >,
  siblings: SiblingSkuItem[],
  delistedIds?: ReadonlySet<string>,
): Record<string, string> {
  if (Object.keys(prev).length === 0) return initialSkuDraftsForItem(detail);
  let changed = false;
  const next: Record<string, string> = { ...prev };
  for (const sku of siblings) {
    if (!isWholesaleSkuPurchasable(sku, detail.mixedPolicy, delistedIds)) {
      const currentNum = Number(next[sku.listingId] ?? "0");
      if (Number.isFinite(currentNum) && currentNum > 0) {
        next[sku.listingId] = "0";
        changed = true;
      }
    }
  }
  if (
    siblings.length === 0 &&
    !isWholesaleSkuPurchasable(detail, detail.mixedPolicy, delistedIds)
  ) {
    const currentNum = Number(next[detail.id] ?? "0");
    if (Number.isFinite(currentNum) && currentNum > 0) {
      next[detail.id] = "0";
      changed = true;
    }
  }
  return changed ? next : prev;
}

export interface SingleSkuQtyEvaluation {
  cartMinQty: number;
  buyNowMinQty: number;
  singleWaiveMin: boolean;
  addCartError: string;
  buyNowError: string;
  waiveCartHint: string;
  canAddCart: boolean;
  canBuyNow: boolean;
}

export function resolveClearanceUnavailableMessage(
  availability: string | undefined,
  isTakeAll: boolean,
): string {
  if (availability === "RESERVED") {
    return "该批次已被其他买家预订，待支付完成或超时释放";
  }
  return isTakeAll ? "该整批货源已售罄" : "该清仓货源已售罄";
}

function buildBlockedEval(
  cartMinQty: number,
  buyNowMinQty: number,
  singleWaiveMin: boolean,
  err: string,
): SingleSkuQtyEvaluation {
  return {
    cartMinQty,
    buyNowMinQty,
    singleWaiveMin,
    addCartError: err,
    buyNowError: err,
    waiveCartHint: "",
    canAddCart: false,
    canBuyNow: false,
  };
}

export function evaluateSingleSkuQty({
  detail,
  isClearance,
  isTakeAll,
  parsedQty,
  minQty,
  stepQty,
  unit,
}: {
  detail: Pick<
    CatalogDetail,
    "available" | "availability" | "mixedPolicy" | "mixedGroupId"
  >;
  isClearance: boolean;
  isTakeAll: boolean;
  parsedQty: number;
  minQty: number;
  stepQty: number;
  unit: string;
}): SingleSkuQtyEvaluation {
  const buyNowMinQty = Math.max(1, minQty);
  const step = Math.max(1, stepQty);
  if (isClearance) {
    if (detail.available <= 0) {
      const msg = resolveClearanceUnavailableMessage(detail.availability, isTakeAll);
      return buildBlockedEval(buyNowMinQty, buyNowMinQty, false, msg);
    }
    const err = isTakeAll
      ? ""
      : validateQuantity(parsedQty, buyNowMinQty, step, detail.available, unit);
    return {
      cartMinQty: buyNowMinQty,
      buyNowMinQty,
      singleWaiveMin: false,
      addCartError: err,
      buyNowError: err,
      waiveCartHint: "",
      canAddCart: false,
      canBuyNow: !err,
    };
  }

  const inPolicy =
    !detail.mixedPolicy?.id ||
    detail.mixedGroupId === undefined ||
    detail.mixedGroupId === detail.mixedPolicy.id;
  const expectedUnit = detail.mixedPolicy?.quantityUnit?.trim() ?? "";
  const unitMismatch =
    detail.mixedPolicy?.thresholdType === "QUANTITY" &&
    expectedUnit.length > 0 &&
    unit.trim().length > 0 &&
    expectedUnit !== unit.trim();
  const singleWaiveMin = Boolean(
    detail.mixedPolicy?.enabled &&
      detail.mixedPolicy.waiveSkuMinimum &&
      inPolicy &&
      !unitMismatch,
  );
  const cartMinQty = singleWaiveMin ? step : buyNowMinQty;

  if (!singleWaiveMin) {
    const err = validateQuantity(parsedQty, buyNowMinQty, step, detail.available, unit);
    const ok = !err && detail.available > 0;
    return {
      cartMinQty,
      buyNowMinQty,
      singleWaiveMin: false,
      addCartError: err,
      buyNowError: err,
      waiveCartHint: "",
      canAddCart: ok,
      canBuyNow: ok,
    };
  }

  if (!Number.isInteger(parsedQty) || parsedQty <= 0) {
    return buildBlockedEval(cartMinQty, buyNowMinQty, true, "请输入有效的正整数采购数量");
  }
  if (detail.available <= 0) {
    return buildBlockedEval(cartMinQty, buyNowMinQty, true, "当前规格暂时缺货");
  }
  if (parsedQty > detail.available) {
    return buildBlockedEval(
      cartMinQty,
      buyNowMinQty,
      true,
      `当前现货最多可订 ${detail.available}${unit}`,
    );
  }
  if (parsedQty < cartMinQty) {
    return buildBlockedEval(
      cartMinQty,
      buyNowMinQty,
      true,
      `最低加购数量为 ${cartMinQty}${unit}`,
    );
  }
  if (parsedQty < buyNowMinQty) {
    if (parsedQty % step !== 0) {
      return buildBlockedEval(
        cartMinQty,
        buyNowMinQty,
        true,
        `数量需按 ${step}${unit} 的整数倍增减`,
      );
    }
    const hint = `当前低于单款起批量（${buyNowMinQty}${unit}），可先加入进货单与同店其他商品凑满混批门槛后结算`;
    return {
      cartMinQty,
      buyNowMinQty,
      singleWaiveMin: true,
      addCartError: "",
      buyNowError: hint,
      waiveCartHint: hint,
      canAddCart: true,
      canBuyNow: false,
    };
  }

  const err = validateQuantity(parsedQty, buyNowMinQty, step, detail.available, unit);
  const ok = !err;
  return {
    cartMinQty,
    buyNowMinQty,
    singleWaiveMin: true,
    addCartError: err,
    buyNowError: err,
    waiveCartHint: "",
    canAddCart: ok,
    canBuyNow: ok,
  };
}

export function snapSingleSkuQty(
  rawQty: number,
  cartMinQty: number,
  buyNowMinQty: number,
  stepQty: number,
  available: number,
  singleWaiveMin: boolean,
): number {
  if (!singleWaiveMin) {
    return snapQuantity(rawQty || buyNowMinQty, buyNowMinQty, stepQty, available);
  }
  const effectiveRaw = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : cartMinQty;
  if (effectiveRaw >= buyNowMinQty && available >= buyNowMinQty) {
    return snapQuantity(effectiveRaw, buyNowMinQty, stepQty, available);
  }
  return snapQuantity(effectiveRaw, cartMinQty, stepQty, available, true);
}
