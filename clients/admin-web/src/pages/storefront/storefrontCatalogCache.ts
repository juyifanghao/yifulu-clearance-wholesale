import type { CatalogItem } from "./storefrontTypes";
import { catalogImageIds } from "./storefrontFormat";

export const MAX_CATALOG_CACHE_ENTRIES = 500;

export interface CachedListingMeta {
  title: string;
  merchantName: string;
  sellerType?: string;
}

const listingImageCache = new Map<string, string>();
const catalogTitleCache = new Map<string, CachedListingMeta>();

function putBoundedCache<V>(
  cache: Map<string, V>,
  key: string,
  value: V,
  maxEntries = MAX_CATALOG_CACHE_ENTRIES,
): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

export function rememberCatalogItems(items: CatalogItem[]): void {
  for (const item of items) {
    const imgs = catalogImageIds(item);
    if (imgs[0]) {
      putBoundedCache(listingImageCache, item.id, imgs[0]);
    }
    putBoundedCache(catalogTitleCache, item.id, {
      title: item.title,
      merchantName: item.merchantName,
      sellerType: item.sellerType,
    });
  }
}

export function hasCachedListingImage(listingId: string): boolean {
  return listingImageCache.has(listingId);
}

export function getCachedListingImage(listingId: string): string {
  return listingImageCache.get(listingId) ?? "";
}

export function getCachedListingMeta(
  listingId: string,
): CachedListingMeta | undefined {
  return catalogTitleCache.get(listingId);
}
