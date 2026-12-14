import type { CategoryOption, SellerType } from "../../../types";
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

export interface HeroCategoryShortcut {
  id: string;
  label: string;
  categoryCode: string;
  iconKey:
    | "GENERAL"
    | "CLEANING"
    | "HARDWARE"
    | "SAFETY"
    | "APPAREL"
    | "WORKWEAR"
    | "OFFICE"
    | "STORE_SUPPLY"
    | "PACKAGING"
    | "CRATE"
    | "EQUIPMENT"
    | "KITCHEN"
    | "DISPLAY"
    | "RACK"
    | "SECURITY"
    | "DIGITAL_OFFICE"
    | "CUSTOM";
}

/** 首页左侧双列 8 行紧凑分类导航（16 项、36px 行高、零 SKU 计数，锁定 330px 与右侧榜单严丝合缝等高） */
export const HERO_CATEGORY_SHORTCUTS: readonly HeroCategoryShortcut[] = [
  { id: "general", label: "日用百货", categoryCode: "GENERAL", iconKey: "GENERAL" },
  { id: "cleaning", label: "清洁收纳", categoryCode: "GENERAL", iconKey: "CLEANING" },
  { id: "hardware", label: "五金工具", categoryCode: "HARDWARE", iconKey: "HARDWARE" },
  { id: "safety", label: "劳保安防", categoryCode: "APPAREL", iconKey: "SAFETY" },
  { id: "apparel", label: "服装鞋帽", categoryCode: "APPAREL", iconKey: "APPAREL" },
  { id: "workwear", label: "工装定制", categoryCode: "APPAREL", iconKey: "WORKWEAR" },
  { id: "office", label: "办公文具", categoryCode: "OFFICE", iconKey: "OFFICE" },
  { id: "store_supply", label: "门店耗材", categoryCode: "PACKAGING", iconKey: "STORE_SUPPLY" },
  { id: "packaging", label: "包装耗材", categoryCode: "PACKAGING", iconKey: "PACKAGING" },
  { id: "crate", label: "周转箱袋", categoryCode: "PACKAGING", iconKey: "CRATE" },
  { id: "equipment", label: "商用设备", categoryCode: "EQUIPMENT", iconKey: "EQUIPMENT" },
  { id: "kitchen", label: "餐饮厨具", categoryCode: "EQUIPMENT", iconKey: "KITCHEN" },
  { id: "display", label: "展示陈列", categoryCode: "DISPLAY", iconKey: "DISPLAY" },
  { id: "rack", label: "仓储货架", categoryCode: "DISPLAY", iconKey: "RACK" },
  { id: "security", label: "安防监控", categoryCode: "HARDWARE", iconKey: "SECURITY" },
  { id: "digital_office", label: "数码办公", categoryCode: "OFFICE", iconKey: "DIGITAL_OFFICE" },
];

/**
 * 动态解析首页左栏快捷分类导航：
 * - 类目字典未成功加载时回退内置快捷项避免空栏；
 * - 加载成功后过滤已停用内置类目，并把平台新增的第 8+ 启用类目自动补入快捷导航。
 */
export function resolveHeroCategoryShortcuts(
  visibleCategories: ReadonlyArray<CategoryOption>,
  categoriesLoaded: boolean,
): HeroCategoryShortcut[] {
  if (!categoriesLoaded) {
    return Array.from(HERO_CATEGORY_SHORTCUTS);
  }
  const enabledCodes = new Set(
    visibleCategories
      .filter((cat) => cat.enabled !== false)
      .map((cat) => cat.code),
  );
  const filteredBuiltins = HERO_CATEGORY_SHORTCUTS.filter((entry) =>
    enabledCodes.has(entry.categoryCode),
  );
  const coveredCodes = new Set(
    filteredBuiltins.map((entry) => entry.categoryCode),
  );
  const dynamicExtras: HeroCategoryShortcut[] = visibleCategories
    .filter((cat) => cat.enabled !== false && !coveredCodes.has(cat.code))
    .map((cat) => ({
      id: cat.code.toLowerCase(),
      label: cat.name,
      categoryCode: cat.code,
      iconKey: "CUSTOM" as const,
    }));
  return [...filteredBuiltins, ...dynamicExtras];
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

  const hotWholesaleItems = collectUpTo(
    [
      ...wholesalePool.filter(
        (it) => (it.tiers?.length ?? 0) > 1 || it.sellerType === "FACTORY",
      ),
      ...wholesalePool,
    ],
    availableFirst,
    3,
  );

  const hotIds = new Set(hotWholesaleItems.map((it) => it.id));

  const clearanceBentoItems = capabilities.clearanceEnabled
    ? collectUpTo(
        clearancePool,
        wholesalePool.filter((it) => !hotIds.has(it.id)),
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
    const cond = conditionLabelOf(item.disclosure?.condition);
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
  if ((item.tiers?.length ?? 0) > 1) return "阶梯批价";
  if (item.sellerType === "FACTORY") return "源头厂价";
  if (item.sellerType === "SELF_OPERATED") return "自营直发";
  if (lowestUnitPriceCents(item) > 0) return "批发特惠";
  return "热销推荐";
}
