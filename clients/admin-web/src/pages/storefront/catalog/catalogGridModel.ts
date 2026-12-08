import { resolveMerchantEntry } from "../../../domain/merchantEntry";
import type { CategoryOption, LiveUser } from "../../../types";
import type {
  CatalogItem,
  StorefrontScene,
  StorefrontSort,
} from "../storefrontTypes";
import {
  catalogImageIds,
  formatTierColumns,
  itemUnitLabel,
  supportsPickup,
} from "../storefrontFormat";
import { resolveCatalogItemSellability } from "../app/storefrontCatalogRules";

/** 商城目录支持的卖家身份筛选维度。 */
export type CatalogSellerFilter = "ALL" | "SELF_OPERATED" | "FACTORY" | "MERCHANT";

/** 卖家类型筛选选项（严格保持展示顺序与文案）。 */
export const SELLER_FILTER_OPTIONS: ReadonlyArray<
  readonly [CatalogSellerFilter, string]
> = [
  ["ALL", "全部"],
  ["SELF_OPERATED", "易富路自营"],
  ["FACTORY", "源头工厂"],
  ["MERCHANT", "实力商家"],
];

/** 商品列表排序选项（严格保持展示顺序与文案）。 */
export const SORT_FILTER_OPTIONS: ReadonlyArray<
  readonly [StorefrontSort, string]
> = [
  ["RECOMMENDED", "综合"],
  ["PRICE_ASC", "低价优先"],
  ["PRICE_DESC", "高价优先"],
  ["MOQ_ASC", "起批量低"],
];

/** 商城目录聚合摘要，供首屏导览与筛选工具栏共用。 */
export interface CatalogSummary {
  enabledCategories: CategoryOption[];
  countByCategory: Map<string, number>;
  multiSkuKeys: Set<string>;
  wholesaleHighlights: CatalogItem[];
  clearanceHighlights: CatalogItem[];
  wholesaleCount: number;
  clearanceCount: number;
}

/** 商城筛选折叠与激活态标记。 */
export interface CatalogFilterFlags {
  heroCollapsed: boolean;
  hasAnyFilter: boolean;
}

/** 单个商品卡片的衍生展示模型。 */
export interface ProductCardDisplayState {
  imageId: string | undefined;
  unit: string;
  isClearance: boolean;
  isTakeAll: boolean;
  displayTiers: Array<{ rangeLabel: string; priceCents: number; threshold: number }>;
  hasPickup: boolean;
  soldOut: boolean;
  insufficientForMoq: boolean;
  badgeLabel: string;
  isMultiSku: boolean;
}

/**
 * 统计同一商家下包含 2 个及以上批发 SKU 的 SPU 集合。
 * 键值格式固定为 `${merchantId}::${spuId}`，供商城目录与店铺页共同复用。
 */
export function buildMultiSkuSpuSet(sourceItems: CatalogItem[]): Set<string> {
  const counts = new Map<string, number>();
  for (const item of sourceItems) {
    if (item.scene === "WHOLESALE" && item.spuId) {
      const key = `${item.merchantId}::${item.spuId}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const result = new Set<string>();
  for (const [key, cnt] of counts.entries()) {
    if (cnt >= 2) result.add(key);
  }
  return result;
}

/** 统计每个类目编码对应的全量在售货源数。 */
export function countItemsByCategory(
  sourceItems: CatalogItem[],
): Map<string, number> {
  const map = new Map<string, number>();
  for (const item of sourceItems) {
    map.set(item.category, (map.get(item.category) ?? 0) + 1);
  }
  return map;
}

/** 计算目录首屏与筛选栏所需的类目计数、频道数量、精选货源及多规格 SPU 集合。 */
export function buildCatalogSummary(
  allItems: CatalogItem[],
  categories: CategoryOption[],
): CatalogSummary {
  const enabledCategories = categories.filter((c) => c.enabled !== false);
  const countByCategory = countItemsByCategory(allItems);
  const multiSkuKeys = buildMultiSkuSpuSet(allItems);
  const wholesaleHighlights: CatalogItem[] = [];
  const clearanceHighlights: CatalogItem[] = [];
  let wholesaleCount = 0;
  let clearanceCount = 0;

  for (const item of allItems) {
    if (item.scene === "WHOLESALE") {
      wholesaleCount += 1;
      if (wholesaleHighlights.length < 2) {
        wholesaleHighlights.push(item);
      }
    } else if (item.scene === "CLEARANCE") {
      clearanceCount += 1;
      if (clearanceHighlights.length < 2) {
        clearanceHighlights.push(item);
      }
    }
  }

  return {
    enabledCategories,
    countByCategory,
    multiSkuKeys,
    wholesaleHighlights,
    clearanceHighlights,
    wholesaleCount,
    clearanceCount,
  };
}

/** 判定首屏导览区是否应折叠以及当前是否存在任何激活筛选条件。 */
export function resolveCatalogFilterFlags({
  keyword,
  selectedCategory,
  scene,
  sellerFilter,
  pickupOnly,
}: {
  keyword: string;
  selectedCategory: string;
  scene: StorefrontScene;
  sellerFilter: CatalogSellerFilter;
  pickupOnly: boolean;
}): CatalogFilterFlags {
  const heroCollapsed =
    keyword.trim() !== "" || selectedCategory !== "ALL" || scene !== "ALL";
  const hasAnyFilter = heroCollapsed || sellerFilter !== "ALL" || pickupOnly;
  return { heroCollapsed, hasAnyFilter };
}

/** 计算单张商品卡片的阶梯价列、自提标识、售罄态与多规格标记。 */
export function buildProductCardDisplayState(
  item: CatalogItem,
  resolvedMultiSet: Set<string>,
): ProductCardDisplayState {
  const imgs = catalogImageIds(item);
  const unit = itemUnitLabel(item);
  const isClearance = item.scene === "CLEARANCE";
  const isTakeAll = isClearance && item.saleMode === "TAKE_ALL";
  const tiers =
    !isClearance && item.tiers
      ? formatTierColumns(item.tiers, item.minOrderQty, unit)
      : [];
  const hasPickup = supportsPickup(item);
  const sellability = resolveCatalogItemSellability(item);
  const soldOut = sellability.unpurchasable;
  const isMultiSku =
    !isClearance &&
    Boolean(
      item.spuId && resolvedMultiSet.has(`${item.merchantId}::${item.spuId}`),
    );
  const displayTiers =
    tiers.length <= 2 ? tiers : [tiers[0], tiers[tiers.length - 1]];

  return {
    imageId: imgs[0],
    unit,
    isClearance,
    isTakeAll,
    displayTiers,
    hasPickup,
    soldOut,
    insufficientForMoq: sellability.insufficientForMoq,
    badgeLabel: sellability.badgeLabel,
    isMultiSku,
  };
}

/** 未开店或主账号入驻申请被驳回的用户可看到免费入驻/整改重提引导横幅 (#347)。 */
export function shouldShowOpenShopBanner(user: LiveUser | null): boolean {
  const { ownerRejectedMerchant } = resolveMerchantEntry(user);
  return Boolean(ownerRejectedMerchant) || !user?.merchants?.length;
}
