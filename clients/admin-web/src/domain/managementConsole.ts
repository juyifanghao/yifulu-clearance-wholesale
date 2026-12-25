import type { Merchant, Product } from "../types";

export type MerchantLifecycleStatus = Merchant["status"] | "APPLIED";

export interface MerchantFulfillmentSummary {
  label: string;
  paused: boolean;
}

export function formatMerchantFulfillmentSummary(merchant: {
  status: MerchantLifecycleStatus;
  pickupPointCount?: number | null;
}): MerchantFulfillmentSummary {
  const rawCount = Number(merchant.pickupPointCount ?? 0);
  const pickupCount =
    Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0;

  if (merchant.status === "ACTIVE") {
    return {
      label: pickupCount > 0 ? `${pickupCount} 家自提门店` : "全国快递直发",
      paused: false,
    };
  }
  if (merchant.status === "SUSPENDED") {
    return {
      label:
        pickupCount > 0
          ? `${pickupCount} 家自提门店（已暂停）`
          : "全国快递直发（已暂停）",
      paused: true,
    };
  }
  if (merchant.status === "REJECTED") {
    return {
      label:
        pickupCount > 0
          ? `${pickupCount} 家自提门店（已驳回）`
          : "未开通（已驳回）",
      paused: false,
    };
  }
  return {
    label:
      pickupCount > 0 ? `${pickupCount} 家自提门店（待准入）` : "待准入开通",
    paused: false,
  };
}

export type InventoryModeTab = "all" | "wholesale" | "clearance";

export function isTakeAllClearance(
  product: Pick<Product, "mode" | "saleMode">,
): boolean {
  return product.mode === "clearance" && product.saleMode === "TAKE_ALL";
}

export function isQuotaOnlyRestock(
  product: Pick<Product, "mode" | "replenishable">,
): boolean {
  return product.replenishable === false || product.mode === "clearance";
}

export function canReduceInventoryStock(
  product: Pick<Product, "mode" | "saleMode">,
): boolean {
  return !isTakeAllClearance(product);
}

export const MAX_INVENTORY_ON_HAND = 1_000_000;
export const INVENTORY_ADJUST_REASON_MAX_LENGTH = 500;

export function getInventoryAdjustDisableReason(
  product: Pick<
    Product,
    "mode" | "saleMode" | "stockRestricted" | "refundRestockQuota"
  > &
    Partial<
      Pick<
        Product,
        "status" | "stock" | "replenishable" | "expired" | "effectiveState" | "expiresAtIso"
      >
    >,
  canAdjust: boolean,
  readOnlyReason?: string | null,
): string | undefined {
  if (product.status === "ARCHIVED") {
    return "该商品已归档清理，暂不可调整库存";
  }
  if (product.stockRestricted) {
    return "当前账号无库存读取与盘点权限";
  }
  if (readOnlyReason) {
    return readOnlyReason;
  }
  if (!canAdjust) {
    return "当前账号无库存盘点调整权限";
  }
  if (isClearanceProductExpired(product)) {
    return "该清仓批次已过期，暂不可调整库存";
  }
  if (isTakeAllClearance(product) && !(product.refundRestockQuota ?? 0)) {
    return "整批买断清仓批次固定为 1 批，不支持增减件数";
  }
  if (
    isQuotaOnlyRestock(product) &&
    typeof product.stock === "number" &&
    product.stock <= 0 &&
    (product.refundRestockQuota ?? 0) <= 0
  ) {
    return product.mode === "clearance"
      ? "当前清仓库存已清零且无退货返仓配额，不支持增减调整"
      : "当前库存已清零且无退货返仓配额，不支持增减调整";
  }
  return undefined;
}

export function validateInventoryAdjustment({
  product,
  direction,
  quantity,
  reason,
}: {
  product: Pick<
    Product,
    "mode" | "saleMode" | "stock" | "replenishable" | "refundRestockQuota"
  > &
    Partial<Pick<Product, "onHand" | "reserved">>;
  direction: "add" | "sub";
  quantity: number;
  reason: string;
}): string | null {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return "请输入大于 0 的整数调整数量";
  }
  if (direction === "sub") {
    if (!canReduceInventoryStock(product)) {
      return "整批买断清仓批次固定为 1 批，不支持出库核减";
    }
    if (quantity > product.stock) {
      return `核减数量不能超过当前可售库存（${product.stock}）`;
    }
  }
  if (direction === "add") {
    const currentOnHand =
      product.onHand ?? product.stock + (product.reserved ?? 0);
    if (
      quantity > MAX_INVENTORY_ON_HAND ||
      currentOnHand + quantity > MAX_INVENTORY_ON_HAND
    ) {
      return "调整后实物在库总量不能超过 1,000,000";
    }
    if (
      isQuotaOnlyRestock(product) &&
      quantity > (product.refundRestockQuota ?? 0)
    ) {
      return "回补数量超过本商品的退款返仓额度";
    }
  }
  const trimmedReason = reason.trim();
  if (!trimmedReason) {
    return "请填写库存盘点或调整原因";
  }
  if (trimmedReason.length > INVENTORY_ADJUST_REASON_MAX_LENGTH) {
    return `调整原因说明不能超过 ${INVENTORY_ADJUST_REASON_MAX_LENGTH} 个字符`;
  }
  return null;
}

export function isClearanceProductExpired(
  product: Pick<Product, "mode"> &
    Partial<Pick<Product, "expired" | "effectiveState" | "expiresAtIso">>,
  nowMs: number = Date.now(),
): boolean {
  if (product.mode !== "clearance") {
    return false;
  }
  if (product.expired === true || product.effectiveState === "EXPIRED") {
    return true;
  }
  if (product.expiresAtIso) {
    const expiresMs = Date.parse(product.expiresAtIso);
    if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
      return true;
    }
  }
  return false;
}

export function isProductEligibleForLowStockAlert(
  product: Pick<Product, "mode" | "saleMode" | "stockRestricted"> &
    Partial<
      Pick<Product, "status" | "expired" | "effectiveState" | "expiresAtIso">
    >,
  nowMs: number = Date.now(),
): boolean {
  if (product.stockRestricted) {
    return false;
  }
  if (product.status != null && product.status !== "PUBLISHED") {
    return false;
  }
  if (product.mode === "clearance") {
    if (isTakeAllClearance(product)) {
      return false;
    }
    if (
      isClearanceProductExpired(product, nowMs) ||
      (product.effectiveState != null && product.effectiveState !== "PUBLISHED")
    ) {
      return false;
    }
  }
  return true;
}

export function resolveProductWarningLine(
  product: Pick<Product, "mode" | "saleMode" | "minOrderQty">,
  baseWarningLine: number,
): number | null {
  if (isTakeAllClearance(product)) {
    return null;
  }
  const safeBase = Number.isFinite(baseWarningLine)
    ? Math.max(0, Math.trunc(baseWarningLine))
    : 0;
  if (product.mode === "wholesale") {
    const rawMinOrder = Number(product.minOrderQty ?? 1);
    const effectiveMinOrder =
      Number.isFinite(rawMinOrder) && rawMinOrder >= 1
        ? Math.trunc(rawMinOrder)
        : 1;
    return Math.max(safeBase, effectiveMinOrder);
  }
  return safeBase;
}

export function isProductLowStock(
  product: Pick<
    Product,
    "mode" | "saleMode" | "minOrderQty" | "stock" | "stockRestricted"
  > &
    Partial<
      Pick<Product, "status" | "expired" | "effectiveState" | "expiresAtIso">
    >,
  baseWarningLine: number,
  nowMs: number = Date.now(),
): boolean {
  if (!isProductEligibleForLowStockAlert(product, nowMs)) {
    return false;
  }
  const threshold = resolveProductWarningLine(product, baseWarningLine);
  return threshold !== null && product.stock <= threshold;
}

export function isProductStockSufficient(
  product: Pick<
    Product,
    "mode" | "saleMode" | "minOrderQty" | "stock" | "stockRestricted"
  > &
    Partial<
      Pick<Product, "status" | "expired" | "effectiveState" | "expiresAtIso">
    >,
  baseWarningLine: number,
  nowMs: number = Date.now(),
): boolean {
  if (product.stockRestricted) {
    return false;
  }
  if (product.status != null && product.status !== "PUBLISHED") {
    return false;
  }
  if (isClearanceProductExpired(product, nowMs)) {
    return false;
  }
  if (isTakeAllClearance(product)) {
    return product.stock > 0;
  }
  return !isProductLowStock(product, baseWarningLine, nowMs);
}

export interface InventoryKpiSummary {
  loadedTotalCount: number;
  scopedCount: number;
  wholesaleCount: number;
  clearanceCount: number;
  readableCount: number;
  allRestricted: boolean;
  availableStock: number;
  totalSold: number;
  lowStockWarnings: number;
  warningLine: number;
  isPartial: boolean;
  managedCountTitle: string;
  managedCountDisplay: string;
  managedCountNote: string;
  availableStockNote: string | null;
  lowStockNote: string;
  totalSoldNote: string | null;
  partialNotice: string | null;
  allTabCountDisplay: string;
}

export function buildInventoryKpiSummary({
  products,
  modeTab,
  warningLine,
  hasMoreProducts,
  nowMs = Date.now(),
  wholesaleEnabled = true,
  clearanceEnabled = true,
}: {
  products: readonly (Pick<
    Product,
    "mode" | "stock" | "sold" | "stockRestricted" | "saleMode" | "minOrderQty"
  > &
    Partial<
      Pick<Product, "status" | "expired" | "effectiveState" | "expiresAtIso">
    >)[];
  modeTab: InventoryModeTab;
  warningLine: number;
  hasMoreProducts: boolean;
  nowMs?: number;
  wholesaleEnabled?: boolean;
  clearanceEnabled?: boolean;
}): InventoryKpiSummary {
  const activeProducts = products.filter((p) => p.status !== "ARCHIVED");
  const wholesaleCount = activeProducts.filter((p) => p.mode === "wholesale").length;
  const clearanceCount = activeProducts.filter((p) => p.mode === "clearance").length;
  const scopedProducts = activeProducts.filter(
    (item) => modeTab === "all" || item.mode === modeTab,
  );
  const readableProducts = scopedProducts.filter((p) => !p.stockRestricted);
  const allRestricted =
    scopedProducts.length > 0 && readableProducts.length === 0;
  const availableStock = readableProducts.reduce(
    (sum, product) => sum + product.stock,
    0,
  );
  const totalSold = readableProducts.reduce(
    (sum, product) => sum + product.sold,
    0,
  );
  const lowStockWarnings = readableProducts.filter((product) =>
    isProductLowStock(product, warningLine, nowMs),
  ).length;
  const isPartial = Boolean(hasMoreProducts);
  const loadedTotalCount = activeProducts.length;
  const scopedCount = scopedProducts.length;
  const readableCount = readableProducts.length;

  const lowStockRuleNote =
    wholesaleEnabled && clearanceEnabled
      ? `仅统计在售 · ≤ ${warningLine} / 起批量 · 不含整批/过期清仓`
      : wholesaleEnabled
        ? `仅统计在售 · ≤ ${warningLine} / 起批量`
        : `仅统计在售 · ≤ ${warningLine} · 不含整批/过期清仓`;

  const breakdownParts: string[] = [];
  if (wholesaleEnabled) {
    breakdownParts.push(`批发 ${wholesaleCount}`);
  }
  if (clearanceEnabled) {
    breakdownParts.push(`清仓 ${clearanceCount}`);
  }
  const breakdownSummary = breakdownParts.join(" · ");

  return {
    loadedTotalCount,
    scopedCount,
    wholesaleCount,
    clearanceCount,
    readableCount,
    allRestricted,
    availableStock,
    totalSold,
    lowStockWarnings,
    warningLine,
    isPartial,
    managedCountTitle: isPartial ? "已加载商品数" : "在管商品数",
    managedCountDisplay: isPartial ? `${scopedCount}+` : String(scopedCount),
    managedCountNote: isPartial
      ? breakdownSummary
        ? `已加载 ${loadedTotalCount} 款（${breakdownSummary} · 还有更多）`
        : `已加载 ${loadedTotalCount} 款（还有更多）`
      : breakdownSummary,
    availableStockNote: allRestricted
      ? "无库存查看权限"
      : isPartial
        ? `仅统计已加载 ${readableCount} 款`
        : null,
    lowStockNote: allRestricted
      ? "无库存查看权限"
      : isPartial
        ? `${lowStockRuleNote} · 仅统计已加载分页`
        : lowStockRuleNote,
    totalSoldNote: allRestricted
      ? "无库存查看权限"
      : isPartial
        ? `仅统计已加载 ${readableCount} 款`
        : null,
    partialNotice: isPartial
      ? `当前仅统计已加载的 ${loadedTotalCount} 款商品（仍有更多商品未加载），顶部汇总与低库存预警不含未加载分页数据。`
      : null,
    allTabCountDisplay: isPartial
      ? `${loadedTotalCount}+`
      : String(loadedTotalCount),
  };
}
