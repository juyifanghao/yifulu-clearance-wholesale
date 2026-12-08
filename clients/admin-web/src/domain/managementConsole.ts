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

export function getInventoryAdjustDisableReason(
  product: Pick<
    Product,
    "mode" | "saleMode" | "stockRestricted" | "refundRestockQuota"
  >,
  canAdjust: boolean,
): string | undefined {
  if (product.stockRestricted) {
    return "当前账号无库存读取与盘点权限";
  }
  if (!canAdjust) {
    return "当前账号无库存盘点调整权限";
  }
  if (isTakeAllClearance(product) && !product.refundRestockQuota) {
    return "整批买断清仓批次固定为 1 批，不支持增减件数";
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
  >;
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
  if (
    direction === "add" &&
    isQuotaOnlyRestock(product) &&
    quantity > (product.refundRestockQuota ?? 0)
  ) {
    return "回补数量超过本商品的退款返仓额度";
  }
  if (!reason.trim()) {
    return "请填写库存盘点或调整原因";
  }
  return null;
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
  >,
  baseWarningLine: number,
): boolean {
  if (product.stockRestricted) {
    return false;
  }
  const threshold = resolveProductWarningLine(product, baseWarningLine);
  return threshold !== null && product.stock <= threshold;
}

export function isProductStockSufficient(
  product: Pick<
    Product,
    "mode" | "saleMode" | "minOrderQty" | "stock" | "stockRestricted"
  >,
  baseWarningLine: number,
): boolean {
  if (product.stockRestricted) {
    return false;
  }
  if (isTakeAllClearance(product)) {
    return product.stock > 0;
  }
  return !isProductLowStock(product, baseWarningLine);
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
}: {
  products: readonly Pick<
    Product,
    "mode" | "stock" | "sold" | "stockRestricted" | "saleMode" | "minOrderQty"
  >[];
  modeTab: InventoryModeTab;
  warningLine: number;
  hasMoreProducts: boolean;
}): InventoryKpiSummary {
  const wholesaleCount = products.filter((p) => p.mode === "wholesale").length;
  const clearanceCount = products.filter((p) => p.mode === "clearance").length;
  const scopedProducts = products.filter(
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
    isProductLowStock(product, warningLine),
  ).length;
  const isPartial = Boolean(hasMoreProducts);
  const loadedTotalCount = products.length;
  const scopedCount = scopedProducts.length;
  const readableCount = readableProducts.length;
  const lowStockRuleNote = `≤ ${warningLine} / 起批量 · 不含整批清仓`;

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
    managedCountDisplay:
      isPartial && modeTab === "all"
        ? `${scopedCount}+`
        : String(scopedCount),
    managedCountNote: isPartial
      ? `已加载 ${loadedTotalCount} 款（批发 ${wholesaleCount} · 清仓 ${clearanceCount} · 还有更多）`
      : `批发 ${wholesaleCount} · 清仓 ${clearanceCount}`,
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
