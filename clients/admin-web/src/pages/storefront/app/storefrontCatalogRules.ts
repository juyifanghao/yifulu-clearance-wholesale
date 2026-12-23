import { BRAND } from "../../../generated/brand";
import type { SellerType } from "../../../types";
import {
  DEFAULT_ALLOWED_SELLER_TYPES,
  DEFAULT_ENABLED_SCENES,
  DEFAULT_STOREFRONT_CAPABILITIES,
  resolveStorefrontCapabilities,
  type CatalogItem,
  type StorefrontCapabilities,
  type StorefrontScene,
  type StorefrontSort,
} from "../storefrontTypes";

export {
  DEFAULT_ALLOWED_SELLER_TYPES,
  DEFAULT_ENABLED_SCENES,
  DEFAULT_STOREFRONT_CAPABILITIES,
  resolveStorefrontCapabilities,
  type StorefrontCapabilities,
};
import {
  itemUnitLabel,
  moqUnitPriceCentsOf,
  supportsPickup,
} from "../storefrontFormat";

export const SEARCH_KEYWORD_MAX_LENGTH = 80;
const SEARCH_HISTORY_KEY_PREFIX = "yifulu.search.history.v1";
const SEARCH_HISTORY_MAX_ITEMS = 8;

export interface CatalogItemSellability {
  waiveMinimum: boolean;
  effectiveMinQty: number;
  insufficientForMoq: boolean;
  soldOut: boolean;
  unpurchasable: boolean;
  badgeLabel: string;
}

export function resolveCatalogItemSellability(
  item: Pick<
    CatalogItem,
    | "scene"
    | "available"
    | "availability"
    | "minOrderQty"
    | "purchaseStep"
    | "mixedPolicy"
    | "unit"
    | "saleMode"
  >,
): CatalogItemSellability {
  const isWholesale = item.scene === "WHOLESALE";
  const waiveMinimum = Boolean(
    isWholesale &&
      item.mixedPolicy?.enabled &&
      item.mixedPolicy?.waiveSkuMinimum,
  );
  const effectiveMinQty = isWholesale
    ? waiveMinimum
      ? Math.max(1, item.purchaseStep ?? 1)
      : Math.max(1, item.minOrderQty ?? 1)
    : 1;
  const soldOut = item.availability !== "AVAILABLE" || item.available <= 0;
  const insufficientForMoq =
    isWholesale && item.available > 0 && item.available < effectiveMinQty;
  const unpurchasable = soldOut || insufficientForMoq;
  const unit = itemUnitLabel(item as CatalogItem);
  const badgeLabel = insufficientForMoq
    ? `库存不足起批（仅剩 ${item.available}${unit}）`
    : soldOut
      ? "已抢光"
      : "";
  return {
    waiveMinimum,
    effectiveMinQty,
    insufficientForMoq,
    soldOut,
    unpurchasable,
    badgeLabel,
  };
}

export function isSceneEnabled(
  scene: StorefrontScene,
  capabilities: StorefrontCapabilities,
): boolean {
  if (scene === "WHOLESALE") return capabilities.wholesaleEnabled;
  if (scene === "CLEARANCE") return capabilities.clearanceEnabled;
  return true;
}

export const ALL_SELLER_FILTER_OPTIONS = [
  ["SELF_OPERATED", `${BRAND.brandName}自营`],
  ["FACTORY", "源头工厂"],
  ["MERCHANT", "实力商家"],
] as const;

export function resolveVisibleSellerFilterOptions(
  capabilities: StorefrontCapabilities,
): ReadonlyArray<readonly [SellerType, string]> {
  const allowed = new Set<string>(capabilities.allowedSellerTypes);
  return ALL_SELLER_FILTER_OPTIONS.filter(([code]) => allowed.has(code));
}

const B2B_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["胶带", "封箱胶带", "透明胶带", "胶纸", "封箱胶", "胶布"],
  ["纸杯", "奶茶杯", "注塑杯", "塑料杯", "饮料杯", "一次性杯", "pp杯", "pet杯", "冷饮杯"],
  ["餐盒", "打包盒", "快餐盒", "外卖盒", "塑料餐盒", "饭盒"],
  ["垃圾袋", "塑料袋", "手提袋", "打包袋", "背心袋", "外卖袋", "环保袋"],
  ["货架", "仓储货架", "展示架", "重型货架", "货柜", "货架子"],
  ["冷柜", "冰柜", "展示柜", "风幕柜", "冷藏柜", "冷冻柜", "冰箱"],
  ["收银机", "收银台", "点餐机", "pos机", "扫码枪"],
  ["纸箱", "快递箱", "瓦楞箱", "包装箱", "周转箱", "收纳箱"],
  ["手套", "劳保手套", "丁腈手套", "一次性手套", "帆布手套"],
  ["安全帽", "头盔", "劳保鞋", "反光衣", "工装", "工作服"],
  ["打印纸", "a4纸", "复印纸", "热敏纸", "收银纸", "标签纸"],
  ["不锈钢", "工作台", "操作台", "水槽", "厨具", "商用厨具"],
  ["拖把", "扫把", "清洁", "洗涤剂", "洗洁精", "消毒液"],
  ["叉车", "液压车", "地牛", "推车", "手推车", "托盘", "栈板"],
  ["注塑机", "空压机", "发电机", "焊机", "切割机", "电动工具"],
];

const CJK_PRODUCT_SUFFIXES = [
  "杯", "袋", "盒", "箱", "架", "柜", "机", "纸", "带", "套", "鞋", "衣", "车", "台", "具", "管", "阀", "灯", "泵",
];

function expandCatalogToken(token: string): string[] {
  const variants = new Set<string>([token]);
  for (const group of B2B_SYNONYM_GROUPS) {
    if (group.some((term) => term === token || token.includes(term) || term.includes(token))) {
      for (const term of group) variants.add(term);
    }
  }
  if (/^[\u4e00-\u9fa5]{3,6}$/.test(token)) {
    for (const suffix of CJK_PRODUCT_SUFFIXES) {
      if (token.endsWith(suffix) && token.length >= suffix.length + 2) {
        variants.add(token.slice(0, -suffix.length));
        variants.add(suffix);
        break;
      }
    }
  }
  return Array.from(variants);
}

export function matchesCatalogKeyword(
  item: Pick<
    CatalogItem,
    "title" | "skuCode" | "description" | "merchantName" | "category"
  >,
  keyword: string,
): boolean {
  const q = keyword.trim().toLowerCase();
  if (!q) return true;
  const hay =
    `${item.title} ${item.skuCode ?? ""} ${item.description ?? ""} ${item.merchantName} ${item.category ?? ""}`.toLowerCase();
  if (hay.includes(q)) return true;
  const tokens = q
    .split(/[\s,，、/+|;；]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const matchesToken = (tok: string) =>
    expandCatalogToken(tok).some((v) => hay.includes(v));
  if (tokens.every(matchesToken)) return true;
  return tokens.length >= 2 && tokens.some(matchesToken);
}

export interface NonSceneCatalogFilter {
  selectedCategory?: string;
  sellerFilter?: string;
  appliedKeyword?: string;
  pickupOnly?: boolean;
  singleUnitOnly?: boolean;
  sampleOnly?: boolean;
  mixedBatchOnly?: boolean;
  inspectionOnly?: boolean;
}

export function itemSupportsSingleUnit(
  item: Pick<CatalogItem, "scene" | "saleMode" | "minOrderQty" | "supportsSingleUnit">,
): boolean {
  if (typeof item.supportsSingleUnit === "boolean") {
    return item.supportsSingleUnit;
  }
  if (item.scene === "CLEARANCE") {
    return item.saleMode === "PIECE";
  }
  return (item.minOrderQty ?? 1) === 1;
}

export function itemSupportsSampleBuy(
  item: Pick<CatalogItem, "scene" | "supportsSampleBuy" | "sampleUnitPriceCents" | "maxSampleQty">,
): boolean {
  if (typeof item.supportsSampleBuy === "boolean") {
    return item.supportsSampleBuy;
  }
  return (
    item.scene === "WHOLESALE" &&
    (item.sampleUnitPriceCents ?? 0) > 0 &&
    (item.maxSampleQty ?? 0) > 0
  );
}

export function itemSupportsMixedBatch(
  item: Pick<CatalogItem, "scene" | "supportsMixedBatch" | "mixedPolicy">,
): boolean {
  if (typeof item.supportsMixedBatch === "boolean") {
    return item.supportsMixedBatch;
  }
  return item.scene === "WHOLESALE" && Boolean(item.mixedPolicy?.enabled);
}

export function itemSupportsInspection(
  item: Pick<CatalogItem, "scene" | "supportsInspection">,
): boolean {
  if (typeof item.supportsInspection === "boolean") {
    return item.supportsInspection;
  }
  return item.scene === "CLEARANCE";
}

export function filterCatalogItemsExcludingScene(
  items: CatalogItem[],
  filter: NonSceneCatalogFilter,
): CatalogItem[] {
  return items.filter((item) => {
    if (
      filter.selectedCategory &&
      filter.selectedCategory !== "ALL" &&
      item.category !== filter.selectedCategory
    ) {
      return false;
    }
    if (
      filter.sellerFilter &&
      filter.sellerFilter !== "ALL" &&
      item.sellerType !== filter.sellerFilter
    ) {
      return false;
    }
    if (filter.pickupOnly && !supportsPickup(item)) {
      return false;
    }
    if (filter.singleUnitOnly && !itemSupportsSingleUnit(item)) {
      return false;
    }
    if (filter.sampleOnly && !itemSupportsSampleBuy(item)) {
      return false;
    }
    if (filter.mixedBatchOnly && !itemSupportsMixedBatch(item)) {
      return false;
    }
    if (filter.inspectionOnly && !itemSupportsInspection(item)) {
      return false;
    }
    if (filter.appliedKeyword && !matchesCatalogKeyword(item, filter.appliedKeyword)) {
      return false;
    }
    return true;
  });
}

export interface SceneCounts {
  all: number;
  wholesale: number;
  clearance: number;
}

export function computeSceneCounts(
  items: CatalogItem[],
  filter: NonSceneCatalogFilter = {},
): SceneCounts {
  const scoped = filterCatalogItemsExcludingScene(items, filter);
  let wholesale = 0;
  let clearance = 0;
  for (const item of scoped) {
    if (item.scene === "WHOLESALE") wholesale += 1;
    else if (item.scene === "CLEARANCE") clearance += 1;
  }
  return { all: scoped.length, wholesale, clearance };
}

export function isTakeAllClearance(
  item: Pick<CatalogItem, "scene" | "saleMode">,
): boolean {
  return item.scene === "CLEARANCE" && item.saleMode === "TAKE_ALL";
}

export function effectiveMoqSortRank(
  item: Pick<CatalogItem, "scene" | "saleMode" | "minOrderQty">,
): number {
  return isTakeAllClearance(item)
    ? Number.POSITIVE_INFINITY
    : Math.max(1, item.minOrderQty ?? 1);
}

export function compareCatalogByMoqAsc(a: CatalogItem, b: CatalogItem): number {
  const rankA = effectiveMoqSortRank(a);
  const rankB = effectiveMoqSortRank(b);
  if (rankA !== rankB) {
    return rankA - rankB;
  }
  return moqUnitPriceCentsOf(a) - moqUnitPriceCentsOf(b);
}

export function sortCatalogItems(
  items: CatalogItem[],
  sortBy: StorefrontSort,
): CatalogItem[] {
  if (sortBy === "PRICE_ASC") {
    return [...items].sort(
      (a, b) => moqUnitPriceCentsOf(a) - moqUnitPriceCentsOf(b),
    );
  }
  if (sortBy === "PRICE_DESC") {
    return [...items].sort(
      (a, b) => moqUnitPriceCentsOf(b) - moqUnitPriceCentsOf(a),
    );
  }
  if (sortBy === "MOQ_ASC") {
    return [...items].sort(compareCatalogByMoqAsc);
  }
  return items;
}

export function searchHistoryStorageKey(userId?: string | null): string {
  const normalized = typeof userId === "string" ? userId.trim() : "";
  return `${SEARCH_HISTORY_KEY_PREFIX}.${normalized || "guest"}`;
}

export function loadSearchHistory(userId?: string | null): string[] {
  try {
    const raw = localStorage.getItem(searchHistoryStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      .map((x) => x.trim().slice(0, SEARCH_KEYWORD_MAX_LENGTH))
      .slice(0, SEARCH_HISTORY_MAX_ITEMS);
  } catch {
    return [];
  }
}

export function saveSearchHistoryTerm(
  term: string,
  userId?: string | null,
): string[] {
  const clean = term.trim().slice(0, SEARCH_KEYWORD_MAX_LENGTH);
  if (!clean) return loadSearchHistory(userId);
  const prev = loadSearchHistory(userId).filter((item) => item !== clean);
  const next = [clean, ...prev].slice(0, SEARCH_HISTORY_MAX_ITEMS);
  try {
    localStorage.setItem(searchHistoryStorageKey(userId), JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function removeSearchHistoryTerm(
  term: string,
  userId?: string | null,
): string[] {
  const next = loadSearchHistory(userId).filter((item) => item !== term);
  try {
    localStorage.setItem(searchHistoryStorageKey(userId), JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function clearSearchHistoryAll(userId?: string | null): void {
  try {
    localStorage.removeItem(searchHistoryStorageKey(userId));
  } catch {
    // Ignore storage errors
  }
}
