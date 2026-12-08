import type { HealthStatus, MarketScene, SellerType } from "../../../types";
import type {
  CatalogItem,
  StorefrontScene,
  StorefrontSort,
} from "../storefrontTypes";
import {
  itemUnitLabel,
  lowestUnitPriceCents,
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

export interface StorefrontCapabilities {
  enabledScenes: MarketScene[];
  allowedSellerTypes: SellerType[];
  wholesaleEnabled: boolean;
  clearanceEnabled: boolean;
  externalMerchantEntryEnabled: boolean;
}

export const DEFAULT_ENABLED_SCENES: MarketScene[] = ["WHOLESALE", "CLEARANCE"];
export const DEFAULT_ALLOWED_SELLER_TYPES: SellerType[] = [
  "SELF_OPERATED",
  "FACTORY",
  "MERCHANT",
];

export const DEFAULT_STOREFRONT_CAPABILITIES: StorefrontCapabilities = {
  enabledScenes: DEFAULT_ENABLED_SCENES,
  allowedSellerTypes: DEFAULT_ALLOWED_SELLER_TYPES,
  wholesaleEnabled: true,
  clearanceEnabled: true,
  externalMerchantEntryEnabled: true,
};

export function resolveStorefrontCapabilities(
  health?: Pick<HealthStatus, "enabledScenes" | "allowedSellerTypes"> | null,
): StorefrontCapabilities {
  const rawScenes =
    Array.isArray(health?.enabledScenes) && health.enabledScenes.length > 0
      ? health.enabledScenes
      : DEFAULT_ENABLED_SCENES;
  const enabledScenes = Array.from(new Set(rawScenes));

  const rawSellerTypes =
    Array.isArray(health?.allowedSellerTypes) &&
    health.allowedSellerTypes.length > 0
      ? health.allowedSellerTypes
      : DEFAULT_ALLOWED_SELLER_TYPES;
  const allowedSellerTypes = Array.from(new Set(rawSellerTypes));

  return {
    enabledScenes,
    allowedSellerTypes,
    wholesaleEnabled: enabledScenes.includes("WHOLESALE"),
    clearanceEnabled: enabledScenes.includes("CLEARANCE"),
    externalMerchantEntryEnabled: allowedSellerTypes.some(
      (type) => type !== "SELF_OPERATED",
    ),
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
  ["SELF_OPERATED", "易富路自营"],
  ["FACTORY", "源头工厂"],
  ["MERCHANT", "实力商家"],
] as const;

export function resolveVisibleSellerFilterOptions(
  capabilities: StorefrontCapabilities,
): ReadonlyArray<readonly [SellerType, string]> {
  const allowed = new Set<string>(capabilities.allowedSellerTypes);
  return ALL_SELLER_FILTER_OPTIONS.filter(([code]) => allowed.has(code));
}

export function matchesCatalogKeyword(
  item: Pick<
    CatalogItem,
    "title" | "skuCode" | "description" | "merchantName"
  >,
  keyword: string,
): boolean {
  const q = keyword.trim().toLowerCase();
  if (!q) return true;
  const hay =
    `${item.title} ${item.skuCode ?? ""} ${item.description ?? ""} ${item.merchantName}`.toLowerCase();
  return hay.includes(q);
}

export interface NonSceneCatalogFilter {
  selectedCategory?: string;
  sellerFilter?: string;
  appliedKeyword?: string;
  pickupOnly?: boolean;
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
  return lowestUnitPriceCents(a) - lowestUnitPriceCents(b);
}

export function sortCatalogItems(
  items: CatalogItem[],
  sortBy: StorefrontSort,
): CatalogItem[] {
  if (sortBy === "PRICE_ASC") {
    return [...items].sort(
      (a, b) => lowestUnitPriceCents(a) - lowestUnitPriceCents(b),
    );
  }
  if (sortBy === "PRICE_DESC") {
    return [...items].sort(
      (a, b) => lowestUnitPriceCents(b) - lowestUnitPriceCents(a),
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
