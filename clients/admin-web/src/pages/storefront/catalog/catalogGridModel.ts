import type {
  PortalHomeResponseDTO,
  PortalHomeResponseDTOKingkongCategoryDTO,
} from "../../../generated/contracts";
import type { CategoryOption, SellerType } from "../../../types";
import { BRAND } from "../../../generated/brand";
import { isDirectPublicMediaUrl } from "../../../services/buyerClient";
import {
  computeSceneCounts,
  resolveVisibleSellerFilterOptions,
  type SceneCounts,
} from "../app/storefrontCatalogRules";
import type { StorefrontSellerFilter } from "../app/storefrontFilterReducer";
import {
  conditionLabelOf,
  itemUnitLabel,
  lowestUnitPriceCents,
  supportsPickup,
} from "../storefrontFormat";
import {
  isFactorySellerEnabled,
  type CatalogItem,
  type StorefrontCapabilities,
  type StorefrontScene,
} from "../storefrontTypes";

export type CatalogSellerFilter = StorefrontSellerFilter;

export type HeroCategoryIconKey =
  | "OFFICE"
  | "CLEAN"
  | "GENERAL"
  | "APPLIANCE"
  | "APPAREL"
  | "PACKAGING"
  | "LOGISTICS"
  | "FURNITURE"
  | "HARDWARE"
  | "SAFETY"
  | "DISPLAY"
  | "EQUIPMENT"
  | "ALL"
  | "CUSTOM";

export interface HeroCategoryShortcut {
  id: string;
  label: string;
  categoryCode: string;
  iconKey: HeroCategoryIconKey;
}

const MAX_HERO_CATEGORY_CELLS = 16;
const MAX_HERO_CORE_CATEGORIES = MAX_HERO_CATEGORY_CELLS - 1;

const ALL_CATEGORIES_SHORTCUT: HeroCategoryShortcut = {
  id: "all",
  label: "全部货源",
  categoryCode: "ALL",
  iconKey: "ALL",
};

const ICON_KEY_MAP: Readonly<Record<string, HeroCategoryIconKey>> = {
  OFFICE: "OFFICE",
  CLEAN: "CLEAN",
  CLEANING: "CLEAN",
  GENERAL: "GENERAL",
  APPLIANCE: "APPLIANCE",
  DIGITAL_OFFICE: "APPLIANCE",
  APPAREL: "APPAREL",
  PACKAGING: "PACKAGING",
  LOGISTICS: "LOGISTICS",
  CRATE: "LOGISTICS",
  FURNITURE: "FURNITURE",
  RACK: "FURNITURE",
  HARDWARE: "HARDWARE",
  SAFETY: "SAFETY",
  WORKWEAR: "SAFETY",
  DISPLAY: "DISPLAY",
  EQUIPMENT: "EQUIPMENT",
  KITCHEN: "EQUIPMENT",
  ALL: "ALL",
};

function resolveCategoryIconKey(
  code: string,
  kingkongIconKey?: string | null,
): HeroCategoryIconKey {
  const byCode = ICON_KEY_MAP[code.toUpperCase()];
  if (byCode) return byCode;
  if (kingkongIconKey) {
    const byKingkong = ICON_KEY_MAP[kingkongIconKey.toUpperCase()];
    if (byKingkong) return byKingkong;
  }
  return "CUSTOM";
}

/** 首页左侧双列紧凑分类导航默认 12 类目 + 「全部货源」（严格不超过 8 行 × 2 列 = 16 格，永不触发内部滚动条） */
export const HERO_CATEGORY_SHORTCUTS: readonly HeroCategoryShortcut[] = [
  { id: "office", label: "办公文具", categoryCode: "OFFICE", iconKey: "OFFICE" },
  { id: "clean", label: "个护家清", categoryCode: "CLEAN", iconKey: "CLEAN" },
  { id: "general", label: "日用百货", categoryCode: "GENERAL", iconKey: "GENERAL" },
  { id: "appliance", label: "家电数码", categoryCode: "APPLIANCE", iconKey: "APPLIANCE" },
  { id: "apparel", label: "服装鞋帽", categoryCode: "APPAREL", iconKey: "APPAREL" },
  { id: "packaging", label: "包装耗材", categoryCode: "PACKAGING", iconKey: "PACKAGING" },
  { id: "logistics", label: "物流仓储", categoryCode: "LOGISTICS", iconKey: "LOGISTICS" },
  { id: "furniture", label: "办公家具", categoryCode: "FURNITURE", iconKey: "FURNITURE" },
  { id: "hardware", label: "五金工具", categoryCode: "HARDWARE", iconKey: "HARDWARE" },
  { id: "safety", label: "劳保防护", categoryCode: "SAFETY", iconKey: "SAFETY" },
  { id: "display", label: "展示陈列", categoryCode: "DISPLAY", iconKey: "DISPLAY" },
  { id: "equipment", label: "商用设备", categoryCode: "EQUIPMENT", iconKey: "EQUIPMENT" },
  ALL_CATEGORIES_SHORTCUT,
];

/**
 * 动态解析首页左栏快捷分类导航：
 * - 类目字典未加载完成时展示 12 大标准类目 + 「全部货源」；
 * - 加载完成后严格按 cat.code 去重展示已启用类目（最多 15 个核心类目 + 1 个「全部货源」，上限 16 格零滚动条），
 *   并可选利用 /api/portal/home 的 kingkongCategories 补充图标映射而不丢弃第 11/12 类目。
 */
export function resolveHeroCategoryShortcuts(
  visibleCategories: ReadonlyArray<CategoryOption>,
  categoriesLoaded: boolean,
  kingkongCategories?: ReadonlyArray<PortalHomeResponseDTOKingkongCategoryDTO> | null,
): HeroCategoryShortcut[] {
  if (!categoriesLoaded) {
    return Array.from(HERO_CATEGORY_SHORTCUTS);
  }
  const kingkongIconMap = new Map<string, string>();
  if (Array.isArray(kingkongCategories)) {
    for (const entry of kingkongCategories) {
      if (entry?.code && entry?.iconKey) {
        kingkongIconMap.set(entry.code, entry.iconKey);
      }
    }
  }
  const seenCodes = new Set<string>();
  const coreEntries: HeroCategoryShortcut[] = [];
  for (const cat of visibleCategories) {
    if (cat.enabled === false) continue;
    const code = (cat.code ?? "").trim();
    if (!code || code === "ALL" || seenCodes.has(code)) continue;
    seenCodes.add(code);
    coreEntries.push({
      id: code.toLowerCase(),
      label: cat.name || code,
      categoryCode: code,
      iconKey: resolveCategoryIconKey(code, kingkongIconMap.get(code)),
    });
    if (coreEntries.length >= MAX_HERO_CORE_CATEGORIES) {
      break;
    }
  }
  return [...coreEntries, ALL_CATEGORIES_SHORTCUT];
}

export function resolvePortalHotWholesaleItems(
  portalHome: PortalHomeResponseDTO | null | undefined,
  allItems: ReadonlyArray<CatalogItem>,
  fallbackItems: ReadonlyArray<CatalogItem>,
  wholesaleEnabled = true,
): CatalogItem[] {
  if (!Array.isArray(portalHome?.hotRankings) || portalHome.hotRankings.length === 0) {
    return Array.from(fallbackItems);
  }
  const byId = new Map<string, CatalogItem>();
  for (const item of allItems) {
    byId.set(item.id, item);
  }
  const candidateRankings = wholesaleEnabled
    ? portalHome.hotRankings.filter((ranking) => ranking?.scene !== "CLEARANCE")
    : portalHome.hotRankings;

  const resolved: CatalogItem[] = [];
  const seen = new Set<string>();
  for (const ranking of candidateRankings) {
    if (resolved.length >= 3) break;
    const listingId = (ranking?.listingId ?? "").trim();
    if (!listingId || seen.has(listingId)) continue;
    seen.add(listingId);
    const existing = byId.get(listingId);
    if (existing) {
      if (wholesaleEnabled && existing.scene === "CLEARANCE") continue;
      resolved.push(existing);
      continue;
    }
    const imageRef = (ranking.image ?? "").trim();
    const directUrl = isDirectPublicMediaUrl(imageRef) ? imageRef : undefined;
    const scene = ranking.scene === "CLEARANCE" ? "CLEARANCE" : "WHOLESALE";
    const priceCents =
      typeof ranking.unitPriceCents === "number" ? ranking.unitPriceCents : 0;
    resolved.push({
      id: listingId,
      scene,
      merchantId: "",
      merchantName: ranking.merchantName || BRAND.brandName,
      available: 1,
      availability: "AVAILABLE",
      title: ranking.title || "热销货源",
      category: "GENERAL",
      priceCents,
      moqUnitPriceCents: priceCents,
      lowestUnitPriceCents: priceCents,
      unit: ranking.unit || "件",
      minOrderQty: Math.max(1, Number(ranking.minOrderQty || 1)),
      publicUrl: directUrl,
      images: scene === "WHOLESALE" && imageRef && !directUrl ? [imageRef] : [],
      ...(scene === "CLEARANCE" && imageRef && !directUrl
        ? { disclosure: { images: [imageRef] } }
        : {}),
    });
  }
  for (const item of fallbackItems) {
    if (resolved.length >= 3) break;
    if (wholesaleEnabled && item.scene === "CLEARANCE") continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    resolved.push(item);
  }
  return resolved;
}

export interface HeroSceneCardData {
  id: "factory" | "equipment" | "clearance" | "pickup" | "consumable";
  label: string;
  item: CatalogItem | null;
}

export interface CatalogSummary {
  totalCount: number;
  wholesaleCount: number;
  clearanceCount: number;
  lowestWholesalePriceCents: number;
  sceneCounts: SceneCounts;
  categoryCounts: Map<string, number>;
  multiSkuKeys: Set<string>;
  hasAnyFilter: boolean;
  heroCollapsed: boolean;
  wholesaleHighlights: CatalogItem[];
  clearanceHighlights: CatalogItem[];
  heroSceneCards: HeroSceneCardData[];
  hotWholesaleItems: CatalogItem[];
  clearanceBentoItems: CatalogItem[];
  fastConsumableItems: CatalogItem[];
  visibleCategories: CategoryOption[];
  sellerFilterOptions: ReadonlyArray<readonly [SellerType, string]>;
}

export function buildMultiSkuSpuSet(items: CatalogItem[]): Set<string> {
  const spuCounts = new Map<string, number>();
  for (const item of items) {
    if (item.scene === "WHOLESALE" && item.spuId) {
      const key = `${item.merchantId}:${item.spuId}`;
      spuCounts.set(key, (spuCounts.get(key) ?? 0) + 1);
    }
  }
  const multiSkuKeys = new Set<string>();
  for (const [key, count] of spuCounts.entries()) {
    if (count > 1) multiSkuKeys.add(key);
  }
  return multiSkuKeys;
}

function pickUnique(
  candidates: CatalogItem[],
  usedIds: Set<string>,
  predicate?: (item: CatalogItem) => boolean,
): CatalogItem | null {
  const matched = candidates.find(
    (item) => !usedIds.has(item.id) && (!predicate || predicate(item)),
  );
  if (matched) {
    usedIds.add(matched.id);
    return matched;
  }
  return null;
}

function collectUpTo(
  primary: CatalogItem[],
  fallback: CatalogItem[],
  count: number,
  excludeIds?: Set<string>,
): CatalogItem[] {
  const result: CatalogItem[] = [];
  const seen = new Set<string>(excludeIds ? Array.from(excludeIds) : []);
  const pushFrom = (pool: CatalogItem[]) => {
    for (const item of pool) {
      if (result.length >= count) break;
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      result.push(item);
    }
  };
  pushFrom(primary);
  if (result.length < count) {
    pushFrom(fallback);
  }
  return result;
}

export function isCatalogHeroCollapsed(params: {
  scene: StorefrontScene;
  selectedCategory: string;
  sellerFilter: StorefrontSellerFilter;
  appliedKeyword: string;
  pickupOnly: boolean;
  singleUnitOnly?: boolean;
  sampleOnly?: boolean;
  mixedBatchOnly?: boolean;
  inspectionOnly?: boolean;
}): boolean {
  return (
    params.scene !== "ALL" ||
    params.selectedCategory !== "ALL" ||
    params.sellerFilter !== "ALL" ||
    Boolean(params.appliedKeyword) ||
    params.pickupOnly ||
    Boolean(params.singleUnitOnly) ||
    Boolean(params.sampleOnly) ||
    Boolean(params.mixedBatchOnly) ||
    Boolean(params.inspectionOnly)
  );
}

export function buildCatalogSummary({
  allItems,
  categories,
  categoriesLoaded = false,
  capabilities,
  portalHome = null,
  scene,
  selectedCategory,
  sellerFilter,
  appliedKeyword,
  pickupOnly,
  singleUnitOnly = false,
  sampleOnly = false,
  mixedBatchOnly = false,
  inspectionOnly = false,
}: {
  allItems: CatalogItem[];
  categories: CategoryOption[];
  categoriesLoaded?: boolean;
  capabilities: StorefrontCapabilities;
  portalHome?: PortalHomeResponseDTO | null;
  scene: StorefrontScene;
  selectedCategory: string;
  sellerFilter: StorefrontSellerFilter;
  appliedKeyword: string;
  pickupOnly: boolean;
  singleUnitOnly?: boolean;
  sampleOnly?: boolean;
  mixedBatchOnly?: boolean;
  inspectionOnly?: boolean;
}): CatalogSummary {
  const totalCount = allItems.length;
  let wholesaleCount = 0;
  let clearanceCount = 0;
  const categoryCounts = new Map<string, number>();

  for (const item of allItems) {
    if (item.scene === "WHOLESALE") wholesaleCount += 1;
    else if (item.scene === "CLEARANCE") clearanceCount += 1;
    if (item.category) {
      categoryCounts.set(
        item.category,
        (categoryCounts.get(item.category) ?? 0) + 1,
      );
    }
  }

  const multiSkuKeys = buildMultiSkuSpuSet(allItems);

  const hasAnyFilter = isCatalogHeroCollapsed({
    scene,
    selectedCategory,
    sellerFilter,
    appliedKeyword,
    pickupOnly,
    singleUnitOnly,
    sampleOnly,
    mixedBatchOnly,
    inspectionOnly,
  });
  const heroCollapsed = hasAnyFilter;

  const sceneCounts = computeSceneCounts(allItems, {
    selectedCategory,
    sellerFilter,
    appliedKeyword,
    pickupOnly,
    singleUnitOnly,
    sampleOnly,
    mixedBatchOnly,
    inspectionOnly,
  });

  const availableFirst = [
    ...allItems.filter(
      (item) => item.availability === "AVAILABLE" && item.available > 0,
    ),
    ...allItems.filter(
      (item) => item.availability !== "AVAILABLE" || item.available <= 0,
    ),
  ];
  const wholesalePool = availableFirst.filter((item) => item.scene === "WHOLESALE");
  const clearancePool = availableFirst.filter((item) => item.scene === "CLEARANCE");

  const wholesaleHighlights = wholesalePool.slice(0, 4);
  const clearanceHighlights = clearancePool.slice(0, 4);

  const sceneCardUsed = new Set<string>();
  const factoryCardItem =
    pickUnique(
      wholesalePool,
      sceneCardUsed,
      (it) => it.sellerType === "FACTORY" || it.category === "HARDWARE",
    ) ??
    pickUnique(wholesalePool, sceneCardUsed) ??
    pickUnique(availableFirst, sceneCardUsed);

  const equipmentCardItem =
    pickUnique(
      clearancePool,
      sceneCardUsed,
      (it) => it.category === "EQUIPMENT",
    ) ??
    pickUnique(availableFirst, sceneCardUsed, (it) => it.category === "EQUIPMENT") ??
    pickUnique(clearancePool, sceneCardUsed) ??
    pickUnique(availableFirst, sceneCardUsed);

  const clearanceCardItem =
    pickUnique(
      clearancePool,
      sceneCardUsed,
      (it) => it.category === "APPAREL" || Boolean(it.negotiable),
    ) ??
    pickUnique(clearancePool, sceneCardUsed) ??
    pickUnique(wholesalePool, sceneCardUsed, (it) => it.category === "APPAREL") ??
    pickUnique(availableFirst, sceneCardUsed);

  const pickupCardItem =
    pickUnique(
      availableFirst,
      sceneCardUsed,
      (it) =>
        supportsPickup(it) &&
        (it.category === "DISPLAY" || it.category === "PACKAGING"),
    ) ??
    pickUnique(availableFirst, sceneCardUsed, (it) => supportsPickup(it)) ??
    pickUnique(availableFirst, sceneCardUsed);

  const consumableCardItem =
    pickUnique(
      wholesalePool,
      sceneCardUsed,
      (it) =>
        it.category === "PACKAGING" ||
        it.category === "OFFICE" ||
        it.category === "GENERAL",
    ) ??
    pickUnique(wholesalePool, sceneCardUsed) ??
    pickUnique(availableFirst, sceneCardUsed);

  const visibleCategories = categories.filter((cat) => cat.enabled !== false);
  const enabledCategoryCodes = new Set(visibleCategories.map((cat) => cat.code));
  const factoryEnabled = isFactorySellerEnabled(capabilities);

  const heroSceneCards: HeroSceneCardData[] = [
    {
      id: "factory",
      label: factoryEnabled ? "源头厂货" : "自营严选",
      item: factoryCardItem,
    },
    ...(!categoriesLoaded || enabledCategoryCodes.has("EQUIPMENT")
      ? [
          {
            id: "equipment" as const,
            label: capabilities.clearanceEnabled ? "撤场设备" : "商用设备",
            item: equipmentCardItem,
          },
        ]
      : []),
    {
      id: "clearance",
      label: capabilities.clearanceEnabled ? "尾货特卖" : "特惠热批",
      item: clearanceCardItem,
    },
    { id: "pickup", label: "同城自提", item: pickupCardItem },
    ...(!categoriesLoaded || enabledCategoryCodes.has("PACKAGING")
      ? [
          {
            id: "consumable" as const,
            label: "爆款耗材",
            item: consumableCardItem,
          },
        ]
      : []),
  ];

  const fallbackHotWholesaleItems = capabilities.wholesaleEnabled
    ? collectUpTo(
        wholesalePool.filter(
          (it) => (it.tiers?.length ?? 0) > 1 || it.sellerType === "FACTORY",
        ),
        capabilities.clearanceEnabled ? wholesalePool : availableFirst,
        3,
      )
    : collectUpTo(availableFirst, [], 3);
  const hotWholesaleItems = resolvePortalHotWholesaleItems(
    portalHome,
    allItems,
    fallbackHotWholesaleItems,
    capabilities.wholesaleEnabled,
  );

  const wholesalePositivePrices = wholesalePool
    .map((item) => lowestUnitPriceCents(item))
    .filter((cents) => Number.isFinite(cents) && cents > 0);
  const lowestWholesalePriceCents =
    wholesalePositivePrices.length > 0 ? Math.min(...wholesalePositivePrices) : 0;

  const hotIds = new Set(hotWholesaleItems.map((it) => it.id));

  const clearanceBentoItems = capabilities.clearanceEnabled
    ? collectUpTo(
        clearancePool.filter((it) => !hotIds.has(it.id)),
        [
          ...wholesalePool.filter((it) => !hotIds.has(it.id)),
          ...clearancePool,
        ],
        4,
      )
    : collectUpTo(
        wholesalePool.filter(
          (it) => !hotIds.has(it.id) && (it.tiers?.length ?? 0) > 1,
        ),
        wholesalePool,
        4,
      );

  const usedInFirstTwo = new Set<string>([
    ...hotWholesaleItems.map((it) => it.id),
    ...clearanceBentoItems.map((it) => it.id),
  ]);

  const consumablePreferred = wholesalePool.filter(
    (it) =>
      it.category === "PACKAGING" ||
      it.category === "GENERAL" ||
      it.category === "OFFICE",
  );
  const fastConsumableItems = collectUpTo(
    [
      ...consumablePreferred.filter((it) => !usedInFirstTwo.has(it.id)),
      ...wholesalePool.filter((it) => !usedInFirstTwo.has(it.id)),
    ],
    [...consumablePreferred, ...wholesalePool, ...availableFirst],
    4,
  );

  const sellerFilterOptions = resolveVisibleSellerFilterOptions(capabilities);

  return {
    totalCount,
    wholesaleCount,
    clearanceCount,
    lowestWholesalePriceCents,
    sceneCounts,
    categoryCounts,
    multiSkuKeys,
    hasAnyFilter,
    heroCollapsed,
    wholesaleHighlights,
    clearanceHighlights,
    heroSceneCards,
    hotWholesaleItems,
    clearanceBentoItems,
    fastConsumableItems,
    visibleCategories,
    sellerFilterOptions,
  };
}

export function resolveClearanceTrustTag(item: CatalogItem): string {
  if (item.scene === "CLEARANCE") {
    const cond = item.disclosure?.condition
      ? conditionLabelOf(item.disclosure.condition)
      : "";
    if (cond) return cond.length <= 3 ? `${cond}实拍` : cond;
    if (item.negotiable) return "可议价看货";
    if (item.saleMode === "TAKE_ALL") return "整批特惠";
    return "企业清仓";
  }
  if (supportsPickup(item)) return "自提免邮";
  return "源头直供";
}

export function resolveConsumableTag(item: CatalogItem): string {
  if (item.scene === "WHOLESALE") {
    const unit = itemUnitLabel(item);
    if (item.minOrderQty && item.minOrderQty > 1) {
      return `起批${item.minOrderQty}${unit}`;
    }
    if ((item.tiers?.length ?? 0) > 1) return "多档阶梯价";
    if (item.mixedPolicy?.enabled) return "支持混批";
  }
  if (supportsPickup(item)) return "自提免运费";
  return "源头直发";
}

export function resolveHotWholesaleTag(item: CatalogItem): string {
  if (item.scene === "CLEARANCE") return resolveClearanceTrustTag(item);
  if ((item.tiers?.length ?? 0) > 1) return "阶梯批价";
  if (item.sellerType === "FACTORY") return "源头厂价";
  if (item.sellerType === "SELF_OPERATED") return "自营直发";
  if (lowestUnitPriceCents(item) > 0) return "批发特惠";
  return "热销推荐";
}
