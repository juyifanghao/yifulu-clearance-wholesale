import type {
  CartLineView,
  CartMerchantGroup,
  CartMixedProgress,
  CartView,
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

export interface CartGroupSelectionSummary {
  selectableLines: CartLineView[];
  allGroupSelected: boolean;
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
 * 判断进货单商品行是否处于不可购买/失效状态。
 */
export function isLineUnavailable(line: CartLineView): boolean {
  return (
    line.purchasable === false ||
    line.statusCode === "UNPUBLISHED" ||
    line.statusCode === "MERCHANT_INACTIVE" ||
    line.statusCode === "SCENE_NOT_ENABLED" ||
    line.statusCode === "SELLER_TYPE_NOT_ENABLED" ||
    line.statusCode === "CATEGORY_NOT_ALLOWED" ||
    line.statusCode === "SUPPLIER_DISABLED" ||
    (line.statusCode === "OUT_OF_STOCK" && (line.available ?? 0) <= 0)
  );
}

/**
 * 计算单行商品当前允许的最小采购数量（混批免单款起批量时放宽至采购步长）。
 */
export function minAllowedForLine(
  group: CartMerchantGroup,
  line: CartLineView,
): number {
  const step = Math.max(1, line.purchaseStep || 1);
  const mixedSatisfied = Boolean(
    line.selected &&
      line.mixedGroupId &&
      group.mixedProgress.some(
        (p) =>
          p.mixedGroupId === line.mixedGroupId &&
          (p.skuMinimumWaived ?? (p.satisfied && p.waiveSkuMinimum)),
      ),
  );
  return mixedSatisfied ? step : Math.max(1, line.minOrderQty || 1);
}

/**
 * 汇总进货单中所有不可购买的失效商品行。
 */
export function collectInvalidCartLines(cart: CartView | null): CartLineView[] {
  if (!cart) return [];
  return cart.merchantGroups.flatMap((g) =>
    g.lines.filter((l) => isLineUnavailable(l)),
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
 * 计算步进按钮点击后的下一目标数量（夹紧在最小允许值与可售库存之间）。
 */
export function computeNextSteppedQty(
  group: CartMerchantGroup,
  line: CartLineView,
  rawDraft: string | undefined,
  delta: number,
): number {
  const step = Math.max(1, line.purchaseStep || 1);
  const minAllowed = minAllowedForLine(group, line);
  const maxAllowed = Math.max(minAllowed, line.available ?? 9999);
  const baseQty = Number(rawDraft ?? line.quantity);
  const safeBase = Number.isFinite(baseQty) ? baseQty : line.quantity;
  return Math.min(maxAllowed, Math.max(minAllowed, safeBase + delta * step));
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
  const minAllowed = minAllowedForLine(group, line);
  const step = Math.max(1, line.purchaseStep || 1);
  const maxAllowed = Math.max(minAllowed, line.available ?? 9999);
  return snapQuantity(raw, minAllowed, step, maxAllowed);
}

/**
 * 计算“一键凑够”按钮的目标修复数量（不满足起批量或步长不合法时返回正数）。
 */
export function computeLineFixQty(line: CartLineView): number {
  const minQty = Math.max(1, line.minOrderQty || 1);
  const stepQty = Math.max(1, line.purchaseStep || 1);
  if (line.statusCode === "BELOW_MINIMUM") {
    return minQty;
  }
  if (line.statusCode === "INVALID_PURCHASE_STEP") {
    return snapQuantity(
      Math.max(minQty, line.quantity),
      minQty,
      stepQty,
      line.available ?? 9999,
    );
  }
  return 0;
}

/**
 * 计算单个商家分组的可勾选商品、全选态与禁止结算原因提示。
 */
export function computeGroupSelectionSummary(
  group: CartMerchantGroup,
): CartGroupSelectionSummary {
  const selectableLines = group.lines.filter((l) => !isLineUnavailable(l));
  const allGroupSelected =
    selectableLines.length > 0 &&
    selectableLines.every((l) => Boolean(l.selected));

  const blockedHint =
    group.selectedCount === 0
      ? "请先勾选要结算的商品"
      : group.selectedCount > 50
        ? "单笔订单最多支持结算 50 款商品，请分批勾选结算"
        : group.lines
            .filter((l) => l.selected && l.statusCode !== "OK")
            .map((l) => cartStatusLabelOf(l.statusCode))
            .find(Boolean) || "请调整数量满足起批规则";

  return { selectableLines, allGroupSelected, blockedHint };
}

/**
 * 构造单店结算所需的商品选择明细列表。
 */
export function buildGroupCheckoutSelections(
  group: CartMerchantGroup,
): CheckoutSelection[] {
  if (!group.canCheckout) return [];
  return group.lines
    .filter((line) => line.selected && line.statusCode === "OK")
    .map((line) => ({
      listingId: line.listingId,
      quantity: line.quantity,
      quotationId: "",
    }));
}

/**
 * 构造整店全选/取消全选的批量变更载荷。
 */
export function buildToggleShopAllPatch(
  group: CartMerchantGroup,
  targetSelected: boolean,
): CartBatchItemPatch[] {
  return group.lines
    .filter((l) => !isLineUnavailable(l) && Boolean(l.selected) !== targetSelected)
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
