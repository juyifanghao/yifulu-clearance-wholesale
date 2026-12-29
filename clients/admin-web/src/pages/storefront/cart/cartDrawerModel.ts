import type {
  CartLineView,
  CartMerchantGroup,
  CartMixedProgress,
  CartView,
  CatalogItem,
  CheckoutSelection,
} from "../storefrontTypes";
import {
  cartStatusLabelOf,
  formatYuan,
  snapQuantity,
} from "../storefrontFormat";

export interface CartBatchItemPatch {
  listingId: string;
  quantity: number;
  selected?: boolean;
}

export const DELIVERY_CONFLICT_HINT =
  "所选商品配送方式冲突（仅快递与仅自提不可合单），请分批勾选结算";

const STRUCTURALLY_UNAVAILABLE_STATUSES = new Set([
  "UNPUBLISHED",
  "MERCHANT_INACTIVE",
  "SCENE_NOT_ENABLED",
  "SELLER_TYPE_NOT_ENABLED",
  "CATEGORY_NOT_ALLOWED",
  "SUPPLIER_DISABLED",
]);

export interface CartGroupSelectionSummary {
  selectableLines: CartLineView[];
  allGroupSelected: boolean;
  hasDeliveryConflict: boolean;
  canCheckout: boolean;
  blockedHint: string;
}

/**
 * 判断异常是否属于进货单乐观锁版本冲突（VERSION_CONFLICT）。
 */
export function isVersionConflictError(cause: unknown): boolean {
  if (!cause || typeof cause !== "object") return false;
  const candidate = cause as { code?: unknown; message?: unknown };
  if (candidate.code === "VERSION_CONFLICT") return true;
  if (typeof candidate.message === "string") {
    return (
      candidate.message.includes("VERSION_CONFLICT") ||
      candidate.message.includes("数据刚刚更新")
    );
  }
  return false;
}

/**
 * 格式化同店混批凑单进度文案（支持按件数与按金额两种门槛）。
 */
export function formatMixProgressText(progress: CartMixedProgress): string {
  const waived =
    progress.skuMinimumWaived ?? (progress.satisfied && progress.waiveSkuMinimum);
  if (progress.thresholdType === "QUANTITY") {
    const u = progress.quantityUnit || "件";
    if (progress.satisfied) {
      const suffix = waived
        ? "，已免单款起批量"
        : progress.waiveSkuMinimum
          ? "，满 2 款免单款起批量"
          : "";
      return `同店混批已达标（已选 ${progress.current}/${progress.minimum}${u}${suffix}）`;
    }
    return `同店混批凑单中：已选 ${progress.current}/${progress.minimum}${u}，还差 ${progress.shortfall}${u}`;
  }
  if (progress.satisfied) {
    const suffix = waived
      ? "，已免单款起批量"
      : progress.waiveSkuMinimum
        ? "，满 2 款免单款起批量"
        : "";
    return `同店混批金额已达标（满 ¥${formatYuan(progress.minimum)}${suffix}）`;
  }
  return `同店混批凑单：还差 ¥${formatYuan(progress.shortfall)}`;
}

/**
 * 判断单行商品是否属于支持免单款起批量的混批组（混批凑单中即可按步长调整数量）。
 */
export function isLineWaiveEligibleInGroup(
  group: CartMerchantGroup | undefined,
  line: CartLineView,
): boolean {
  if (!line.mixedGroupId) return false;
  if (typeof line.waiveSkuMinimum === "boolean") {
    return line.waiveSkuMinimum;
  }
  if (!group) return false;
  return group.mixedProgress.some(
    (p) =>
      p.mixedGroupId === line.mixedGroupId &&
      p.waiveSkuMinimum === true &&
      !p.unitConflict &&
      (p.thresholdType !== "QUANTITY" ||
        !p.quantityUnit ||
        !line.unit ||
        p.quantityUnit === line.unit),
  );
}

/**
 * 校验数量是否满足批发商品起批量与采购步长规则（免起批量时兼容单款起批起点序列）。
 */
export function isValidCartLineQty(
  qty: number,
  minOrderQty: number,
  step: number,
  waiveAllowed: boolean,
): boolean {
  if (!Number.isInteger(qty) || qty <= 0) return false;
  const min = Math.max(1, Math.floor(minOrderQty || 1));
  const s = Math.max(1, Math.floor(step || 1));
  if (waiveAllowed) {
    return qty % s === 0 || (qty >= min && (qty - min) % s === 0);
  }
  return qty >= min && (qty - min) % s === 0;
}

/**
 * 将数量向下吸附到不超过上限的最近合法批发数量（免起批量时兼顾步长倍数与起批起点序列）。
 */
export function snapCartLineQty(
  rawQty: number,
  minOrderQty: number,
  step: number,
  maxAllowed: number,
  waiveAllowed: boolean,
): number {
  const min = Math.max(1, Math.floor(minOrderQty || 1));
  const s = Math.max(1, Math.floor(step || 1));
  if (!waiveAllowed) {
    return snapQuantity(rawQty, min, s, maxAllowed);
  }
  const max = Math.max(0, Math.floor(maxAllowed || 0));
  if (max > 0 && max < s) return max;
  let target = Math.floor(Number.isFinite(rawQty) ? rawQty : s);
  if (target < s) target = s;
  if (max >= s && target > max) target = max;
  if (isValidCartLineQty(target, min, s, true)) {
    return target;
  }
  const byStep = Math.floor(target / s) * s;
  const byMin =
    target >= min ? min + Math.floor((target - min) / s) * s : 0;
  return Math.max(s, byStep, byMin);
}

/**
 * 判断进货单商品行是否处于不可购买/结构性失效状态（现货不足但仍可下调至合法起批量时不锁死）。
 */
export function isLineUnavailable(
  line: CartLineView,
  group?: CartMerchantGroup,
): boolean {
  if (STRUCTURALLY_UNAVAILABLE_STATUSES.has(line.statusCode)) {
    return true;
  }
  if (line.statusCode === "OUT_OF_STOCK") {
    const minAllowed = group
      ? minAllowedForLine(group, line)
      : Math.max(1, line.minOrderQty || 1);
    const avail = line.available ?? 0;
    return avail <= 0 || avail < minAllowed;
  }
  return line.purchasable === false;
}

/**
 * 计算单行商品当前允许的最小采购数量（属于免单款起批混批组时放宽至采购步长以便凑单）。
 */
export function minAllowedForLine(
  group: CartMerchantGroup,
  line: CartLineView,
): number {
  const step = Math.max(1, line.purchaseStep || 1);
  if (isLineWaiveEligibleInGroup(group, line)) {
    return step;
  }
  return Math.max(1, line.minOrderQty || 1);
}

/**
 * 汇总进货单中所有不可购买的失效商品行。
 */
export function collectInvalidCartLines(cart: CartView | null): CartLineView[] {
  if (!cart) return [];
  return cart.merchantGroups.flatMap((g) =>
    g.lines.filter((l) => isLineUnavailable(l, g)),
  );
}

/**
 * 根据服务端进货单生成各商品行的输入草稿数量映射。
 */
export function buildInitialDraftQtys(
  cart: CartView | null,
): Record<string, string> {
  if (!cart) return {};
  const nextDrafts: Record<string, string> = {};
  for (const g of cart.merchantGroups) {
    for (const l of g.lines) {
      nextDrafts[l.listingId] = String(l.quantity);
    }
  }
  return nextDrafts;
}

/**
 * 计算步进按钮点击后的下一目标数量（夹紧在最小允许值与可售库存之间并吸附至合法步长）。
 */
export function computeNextSteppedQty(
  group: CartMerchantGroup,
  line: CartLineView,
  rawDraft: string | undefined,
  delta: number,
): number {
  const step = Math.max(1, line.purchaseStep || 1);
  const minQty = Math.max(1, line.minOrderQty || 1);
  const waiveAllowed = isLineWaiveEligibleInGroup(group, line);
  const minAllowed = minAllowedForLine(group, line);
  const hasStockCap =
    typeof line.available === "number" && Number.isFinite(line.available);
  const stockCap = hasStockCap
    ? Math.max(0, Math.floor(line.available as number))
    : 9999;
  const baseQty = Number(rawDraft ?? line.quantity);
  const safeBase = Number.isFinite(baseQty) ? baseQty : line.quantity;
  if (stockCap < minAllowed) {
    if (delta > 0) {
      return safeBase;
    }
    return Math.max(1, Math.min(safeBase, Math.max(1, stockCap)));
  }
  const maxAllowed = stockCap;
  const candidate = Math.min(
    maxAllowed,
    Math.max(minAllowed, safeBase + delta * step),
  );
  return snapCartLineQty(candidate, minQty, step, maxAllowed, waiveAllowed);
}

/**
 * 计算输入框失焦或回车提交时按步长吸附后的数量。
 */
export function computeSnappedDraftQty(
  group: CartMerchantGroup,
  line: CartLineView,
  rawDraft: string | undefined,
): number {
  const raw = Number(rawDraft ?? line.quantity);
  const minQty = Math.max(1, line.minOrderQty || 1);
  const step = Math.max(1, line.purchaseStep || 1);
  const waiveAllowed = isLineWaiveEligibleInGroup(group, line);
  const minAllowed = minAllowedForLine(group, line);
  const hasStockCap =
    typeof line.available === "number" && Number.isFinite(line.available);
  const stockCap = hasStockCap
    ? Math.max(0, Math.floor(line.available as number))
    : 9999;
  if (stockCap < minAllowed) {
    if (stockCap <= 0) return line.quantity;
    const safeRaw = Number.isFinite(raw) ? Math.floor(raw) : line.quantity;
    return Math.min(stockCap, Math.max(1, safeRaw));
  }
  return snapCartLineQty(raw, minQty, step, stockCap, waiveAllowed);
}

/**
 * 计算“一键凑够/改为最大”按钮的目标修复数量（避免无变化死循环）。
 */
export function computeLineFixQty(
  line: CartLineView,
  group?: CartMerchantGroup,
): number {
  const minQty = Math.max(1, line.minOrderQty || 1);
  const stepQty = Math.max(1, line.purchaseStep || 1);
  const avail = line.available ?? 9999;
  const waiveAllowed = isLineWaiveEligibleInGroup(group, line);
  const minAllowed = group ? minAllowedForLine(group, line) : minQty;

  let target = 0;
  if (line.statusCode === "BELOW_MINIMUM") {
    target = minQty;
  } else if (line.statusCode === "INVALID_PURCHASE_STEP") {
    target = snapCartLineQty(
      Math.max(minAllowed, line.quantity),
      minQty,
      stepQty,
      avail,
      waiveAllowed,
    );
  } else if (line.statusCode === "OUT_OF_STOCK") {
    if (avail <= 0 || avail < minAllowed) {
      return 0;
    }
    target = snapCartLineQty(avail, minQty, stepQty, avail, waiveAllowed);
  }

  if (target <= 0 || target === line.quantity || target > avail) {
    return 0;
  }
  return target;
}

/**
 * 检查同店已选有效商品是否存在配送方式交集为空的冲突（例如仅快递与仅自提混选）。
 */
export function hasSelectedDeliveryConflict(group: CartMerchantGroup): boolean {
  let intersection: Set<string> | null = null;
  let constrainedCount = 0;
  for (const line of group.lines) {
    if (!line.selected || line.statusCode !== "OK") continue;
    const methods = (line.deliveryMethods ?? []).filter(Boolean);
    if (methods.length === 0) continue;
    constrainedCount += 1;
    if (intersection === null) {
      intersection = new Set(methods);
    } else {
      const next = new Set<string>();
      for (const method of intersection) {
        if (methods.includes(method)) next.add(method);
      }
      intersection = next;
    }
  }
  return (
    constrainedCount >= 2 && intersection !== null && intersection.size === 0
  );
}

/**
 * 计算单个商家分组的可勾选商品、全选态、配送冲突态与禁止结算原因提示。
 */
export function computeGroupSelectionSummary(
  group: CartMerchantGroup,
): CartGroupSelectionSummary {
  const selectableLines = group.lines.filter(
    (l) => !isLineUnavailable(l, group),
  );
  const allGroupSelected =
    selectableLines.length > 0 &&
    selectableLines.every((l) => Boolean(l.selected));
  const deliveryConflict = hasSelectedDeliveryConflict(group);
  const canCheckout = group.canCheckout && !deliveryConflict;

  const blockedHint =
    group.selectedCount === 0
      ? "请先勾选要结算的商品"
      : group.selectedCount > 50
        ? "单笔订单最多支持结算 50 款商品，请分批勾选结算"
        : deliveryConflict
          ? DELIVERY_CONFLICT_HINT
          : group.lines
              .filter(
                (l) =>
                  l.selected &&
                  !isLineUnavailable(l, group) &&
                  l.statusCode !== "OK",
              )
              .map((l) => cartStatusLabelOf(l.statusCode))
              .find(Boolean) || "请调整数量满足起批规则";

  return {
    selectableLines,
    allGroupSelected,
    hasDeliveryConflict: deliveryConflict,
    canCheckout,
    blockedHint,
  };
}

/**
 * 构造单店结算所需的商品选择明细列表。
 */
export function buildGroupCheckoutSelections(
  group: CartMerchantGroup,
): CheckoutSelection[] {
  if (!group.canCheckout || hasSelectedDeliveryConflict(group)) return [];
  return group.lines
    .filter((line) => line.selected && line.statusCode === "OK")
    .map((line) => ({
      listingId: line.listingId,
      quantity: line.quantity,
      quotationId: "",
    }));
}

/**
 * 构造整店全选/取消全选的批量变更载荷（取消全选时同步取消已勾选的失效商品）。
 */
export function buildToggleShopAllPatch(
  group: CartMerchantGroup,
  targetSelected: boolean,
): CartBatchItemPatch[] {
  return group.lines
    .filter((l) =>
      targetSelected
        ? !isLineUnavailable(l, group) && !l.selected
        : Boolean(l.selected),
    )
    .map((l) => ({
      listingId: l.listingId,
      quantity: l.quantity,
      selected: targetSelected,
    }));
}

/**
 * 构造整店批量移除已选商品的载荷。
 */
export function buildRemoveSelectedPatch(
  group: CartMerchantGroup,
): CartBatchItemPatch[] {
  return group.lines
    .filter((l) => Boolean(l.selected))
    .map((l) => ({
      listingId: l.listingId,
      quantity: 0,
    }));
}

/**
 * 构造清理全部失效商品的批量移除载荷。
 */
export function buildClearInvalidPatch(
  invalidLines: CartLineView[],
): CartBatchItemPatch[] {
  return invalidLines.map((l) => ({
    listingId: l.listingId,
    quantity: 0,
  }));
}

/**
 * 从已缓存的商城列表筛选空进货单快捷加购候选商品（仅限在售批发单规格商品，按足迹优先最多 4 款）。
 */
export function selectEmptyCartQuickAddCandidates(
  cachedItems: ReadonlyArray<CatalogItem>,
  footprintIds: ReadonlyArray<string>,
  limit = 4,
): CatalogItem[] {
  if (cachedItems.length === 0 || limit <= 0) return [];
  const spuCounts = new Map<string, number>();
  for (const item of cachedItems) {
    if (item.spuId) {
      const key = `${item.merchantId}:${item.spuId}`;
      spuCounts.set(key, (spuCounts.get(key) ?? 0) + 1);
    }
  }
  const eligible = cachedItems.filter(
    (item) =>
      item.availability === "AVAILABLE" &&
      item.available > 0 &&
      item.scene === "WHOLESALE" &&
      (!item.spuId || spuCounts.get(`${item.merchantId}:${item.spuId}`) === 1),
  );
  if (eligible.length === 0) return [];

  const eligibleById = new Map(eligible.map((item) => [item.id, item]));
  const picked: CatalogItem[] = [];
  const pickedIds = new Set<string>();

  for (const id of footprintIds) {
    if (picked.length >= limit) break;
    const hit = eligibleById.get(id);
    if (hit && !pickedIds.has(hit.id)) {
      pickedIds.add(hit.id);
      picked.push(hit);
    }
  }
  for (const item of eligible) {
    if (picked.length >= limit) break;
    if (!pickedIds.has(item.id)) {
      pickedIds.add(item.id);
      picked.push(item);
    }
  }
  return picked;
}
