import type {
  CartLineView,
  CartMerchantGroup,
  CartView,
  CatalogDetail,
  CatalogItem,
} from "../storefrontTypes";
import type { CatalogItemSellability } from "../app/storefrontCatalogRules";
import {
  isLineWaiveEligibleInGroup,
  isValidCartLineQty,
  snapCartLineQty,
} from "./cartDrawerModel";

export interface ExistingCartLineMatch {
  currentQty: number;
  line?: CartLineView;
  group?: CartMerchantGroup;
}

export interface CartAddRuleMeta {
  minOrderQty?: number;
  purchaseStep?: number;
  available?: number;
  waiveAllowed?: boolean;
}

export interface CartAddMutation {
  listingId: string;
  quantity?: number;
  delta?: number;
  selected: boolean;
}

export interface AlignedAddQuantityResult {
  targetQty: number;
  aligned: boolean;
  cappedAtStock: boolean;
}

export type QuickAddPlan =
  | {
      mode: "at_max_stock";
      currentQty: number;
      available: number;
    }
  | {
      mode: "add";
      mutation: CartAddMutation;
      addedQty: number;
      nextQty: number;
      useBatchChange: boolean;
    };

export interface BatchCartAddPlan {
  mutations: CartAddMutation[];
  needsExplicitQuantity: boolean;
  cappedCount: number;
  totalAdded: number;
}

/**
 * 在当前进货单视图中查找指定 listingId 的已有数量与所属商家分组。
 */
export function findExistingCartLine(
  cart: CartView | null | undefined,
  listingId: string,
): ExistingCartLineMatch {
  if (!cart) return { currentQty: 0 };
  for (const group of cart.merchantGroups ?? []) {
    const line = group.lines.find((l) => l.listingId === listingId);
    if (line) {
      return { currentQty: line.quantity, line, group };
    }
  }
  const raw = (cart.items ?? []).find((item) => item.listingId === listingId);
  return raw ? { currentQty: raw.quantity } : { currentQty: 0 };
}

/**
 * 计算奇步长/混批商品重复加购后的合法目标数量（优先就近对齐步长并遵守现货上限）。
 */
export function alignAdditiveCartQuantity({
  currentQty,
  addQty,
  minOrderQty,
  purchaseStep,
  available,
  waiveAllowed,
}: {
  currentQty: number;
  addQty: number;
  minOrderQty: number;
  purchaseStep: number;
  available?: number;
  waiveAllowed: boolean;
}): AlignedAddQuantityResult {
  if (currentQty <= 0) {
    return { targetQty: addQty, aligned: false, cappedAtStock: false };
  }
  const min = Math.max(1, Math.floor(minOrderQty || 1));
  const step = Math.max(1, Math.floor(purchaseStep || 1));
  const floor = waiveAllowed ? step : min;
  const hasAvail = typeof available === "number" && Number.isFinite(available);
  const maxAvail = hasAvail
    ? Math.max(0, Math.floor(available))
    : Number.POSITIVE_INFINITY;
  const rawTotal = currentQty + addQty;

  if (hasAvail && maxAvail < floor) {
    return { targetQty: currentQty, aligned: false, cappedAtStock: true };
  }

  if (
    rawTotal <= maxAvail &&
    isValidCartLineQty(rawTotal, min, step, waiveAllowed)
  ) {
    return { targetQty: rawTotal, aligned: false, cappedAtStock: false };
  }

  if (hasAvail && rawTotal > maxAvail) {
    const maxValid = snapCartLineQty(maxAvail, min, step, maxAvail, waiveAllowed);
    if (maxValid <= currentQty) {
      return { targetQty: currentQty, aligned: false, cappedAtStock: true };
    }
    return { targetQty: maxValid, aligned: true, cappedAtStock: true };
  }

  const down = snapCartLineQty(
    rawTotal,
    min,
    step,
    hasAvail ? maxAvail : rawTotal,
    waiveAllowed,
  );
  const upByMin =
    rawTotal <= min ? min : min + Math.ceil((rawTotal - min) / step) * step;
  const up = waiveAllowed
    ? Math.min(upByMin, Math.ceil(rawTotal / step) * step)
    : upByMin;

  const canUseUp = !hasAvail || up <= maxAvail;
  const canUseDown =
    down > currentQty && isValidCartLineQty(down, min, step, waiveAllowed);

  if (canUseUp && canUseDown) {
    const target = rawTotal - down <= up - rawTotal ? down : up;
    return { targetQty: target, aligned: true, cappedAtStock: false };
  }
  if (canUseUp) {
    return { targetQty: up, aligned: true, cappedAtStock: false };
  }
  if (canUseDown) {
    return { targetQty: down, aligned: true, cappedAtStock: false };
  }
  if (hasAvail && isValidCartLineQty(currentQty, min, step, waiveAllowed)) {
    return { targetQty: currentQty, aligned: false, cappedAtStock: true };
  }
  return {
    targetQty: down,
    aligned: true,
    cappedAtStock: hasAvail && up > maxAvail,
  };
}

/**
 * 为商品卡片“+ 进货单”快捷加购计算本次提交载荷：首次加起批量，已在车内则按步长递增。
 */
export function planQuickAddToCart(
  cart: CartView | null | undefined,
  item: CatalogItem,
  sellability: CatalogItemSellability,
): QuickAddPlan {
  const existing = findExistingCartLine(cart, item.id);
  const step = Math.max(1, item.purchaseStep || 1);
  const minQty = Math.max(1, item.minOrderQty || 1);
  const available = existing.line?.available ?? item.available;

  if (existing.currentQty <= 0) {
    const qty = sellability.effectiveMinQty;
    return {
      mode: "add",
      mutation: { listingId: item.id, delta: qty, selected: true },
      addedQty: qty,
      nextQty: qty,
      useBatchChange: false,
    };
  }

  const waiveAllowed =
    sellability.waiveMinimum ||
    (existing.line
      ? isLineWaiveEligibleInGroup(existing.group, existing.line)
      : false);
  const aligned = alignAdditiveCartQuantity({
    currentQty: existing.currentQty,
    addQty: step,
    minOrderQty: minQty,
    purchaseStep: step,
    available,
    waiveAllowed,
  });

  if (aligned.targetQty <= existing.currentQty) {
    return {
      mode: "at_max_stock",
      currentQty: existing.currentQty,
      available,
    };
  }

  if (aligned.aligned) {
    return {
      mode: "add",
      mutation: {
        listingId: item.id,
        quantity: aligned.targetQty,
        selected: true,
      },
      addedQty: aligned.targetQty - existing.currentQty,
      nextQty: aligned.targetQty,
      useBatchChange: true,
    };
  }

  return {
    mode: "add",
    mutation: { listingId: item.id, delta: step, selected: true },
    addedQty: step,
    nextQty: aligned.targetQty,
    useBatchChange: false,
  };
}

/**
 * 为详情加购或再次购买批量计算步长对齐后的进货单变更载荷。
 */
export function planBatchCartAddMutations(
  cart: CartView | null | undefined,
  entries: Array<{ listingId: string; quantity: number }>,
  metadataLookup?: (listingId: string) => CartAddRuleMeta | undefined,
): BatchCartAddPlan {
  const mutations: CartAddMutation[] = [];
  let needsExplicitQuantity = false;
  let cappedCount = 0;
  let totalAdded = 0;

  for (const entry of entries) {
    if (entry.quantity <= 0) continue;
    const existing = findExistingCartLine(cart, entry.listingId);
    if (existing.currentQty <= 0) {
      mutations.push({
        listingId: entry.listingId,
        delta: entry.quantity,
        selected: true,
      });
      totalAdded += entry.quantity;
      continue;
    }

    const meta = metadataLookup?.(entry.listingId);
    const minOrderQty = Math.max(
      1,
      existing.line?.minOrderQty ?? meta?.minOrderQty ?? 1,
    );
    const purchaseStep = Math.max(
      1,
      existing.line?.purchaseStep ?? meta?.purchaseStep ?? 1,
    );
    const available = existing.line?.available ?? meta?.available;
    const waiveAllowed =
      (existing.line
        ? isLineWaiveEligibleInGroup(existing.group, existing.line)
        : false) || Boolean(meta?.waiveAllowed);

    const aligned = alignAdditiveCartQuantity({
      currentQty: existing.currentQty,
      addQty: entry.quantity,
      minOrderQty,
      purchaseStep,
      available,
      waiveAllowed,
    });

    if (aligned.cappedAtStock && aligned.targetQty <= existing.currentQty) {
      cappedCount += 1;
      if (existing.line && !existing.line.selected) {
        mutations.push({
          listingId: entry.listingId,
          quantity: existing.currentQty,
          selected: true,
        });
        needsExplicitQuantity = true;
      }
      continue;
    }

    if (aligned.aligned) {
      mutations.push({
        listingId: entry.listingId,
        quantity: aligned.targetQty,
        selected: true,
      });
      needsExplicitQuantity = true;
      totalAdded += Math.max(0, aligned.targetQty - existing.currentQty);
    } else {
      mutations.push({
        listingId: entry.listingId,
        delta: entry.quantity,
        selected: true,
      });
      totalAdded += entry.quantity;
    }
  }

  return { mutations, needsExplicitQuantity, cappedCount, totalAdded };
}

/**
 * 详情页加购前若已有进货单快照，先按当前车内数量对齐奇步长与库存上限。
 */
export function alignDetailEntriesAgainstCart(
  cart: CartView | null | undefined,
  entries: Array<{ listingId: string; quantity: number }>,
  detail: Pick<
    CatalogDetail,
    "id" | "minOrderQty" | "purchaseStep" | "available" | "mixedPolicy" | "siblingSkus"
  >,
  isMultiSku: boolean,
  singleWaiveMin: boolean,
): { entries: Array<{ listingId: string; quantity: number }>; cappedCount: number } {
  if (!cart) {
    return { entries, cappedCount: 0 };
  }
  const siblingsById = new Map(
    (detail.siblingSkus ?? []).map((sku) => [sku.listingId, sku]),
  );
  const alignedEntries: Array<{ listingId: string; quantity: number }> = [];
  let cappedCount = 0;

  for (const entry of entries) {
    if (entry.quantity <= 0) continue;
    const existing = findExistingCartLine(cart, entry.listingId);
    if (existing.currentQty <= 0) {
      alignedEntries.push(entry);
      continue;
    }
    const sibling = isMultiSku ? siblingsById.get(entry.listingId) : undefined;
    const minOrderQty = Math.max(
      1,
      existing.line?.minOrderQty ?? sibling?.minOrderQty ?? detail.minOrderQty ?? 1,
    );
    const purchaseStep = Math.max(
      1,
      existing.line?.purchaseStep ?? sibling?.purchaseStep ?? detail.purchaseStep ?? 1,
    );
    const available =
      existing.line?.available ?? sibling?.available ?? detail.available;
    const waiveAllowed =
      (existing.line
        ? isLineWaiveEligibleInGroup(existing.group, existing.line)
        : false) ||
      (!isMultiSku && singleWaiveMin) ||
      Boolean(detail.mixedPolicy?.enabled && detail.mixedPolicy?.waiveSkuMinimum);

    const aligned = alignAdditiveCartQuantity({
      currentQty: existing.currentQty,
      addQty: entry.quantity,
      minOrderQty,
      purchaseStep,
      available,
      waiveAllowed,
    });
    const delta = aligned.targetQty - existing.currentQty;
    if (delta <= 0) {
      cappedCount += 1;
      continue;
    }
    alignedEntries.push({ listingId: entry.listingId, quantity: delta });
  }

  return { entries: alignedEntries, cappedCount };
}
