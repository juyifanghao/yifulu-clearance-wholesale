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
    "mode" | "stock" | "sold" | "stockRestricted"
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
  const lowStockWarnings = readableProducts.filter(
    (product) => product.stock <= warningLine,
  ).length;
  const isPartial = Boolean(hasMoreProducts);
  const loadedTotalCount = products.length;
  const scopedCount = scopedProducts.length;
  const readableCount = readableProducts.length;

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
        ? `≤ ${warningLine} 件 · 仅统计已加载分页`
        : `≤ ${warningLine} 件`,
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
