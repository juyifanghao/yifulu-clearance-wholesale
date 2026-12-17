import {
  centsToCompactYuanInput,
  centsToYuanInput,
} from "../../../domain/money";
import type { Product, ProductStatus } from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import type { MerchantWholesaleDetail } from "../../../queries/merchantQueries";
import {
  type EditorTab,
  type PublishMode,
  type QuoteTab,
  type WholesaleCloneSeed,
  deriveOfferQuoteStatus,
  matchesOfferStatusTab,
  parseSpecsText,
} from "./offerHelpers";

export const OFFERS_PAGE_SIZE = 8;
export const ALL_CATEGORIES_FILTER = "全部商品分类";
export const ALL_STOCK_SOURCES_FILTER = "全部库存来源";
export const STOCK_FILTER_OWN = "自有库存";
export const STOCK_FILTER_DROPSHIP = "厂家代发";

export interface OffersFilterState {
  tab: QuoteTab;
  query: string;
  categoryFilter: string;
  stockFilter: string;
  page: number;
}

export const INITIAL_OFFERS_FILTERS: OffersFilterState = {
  tab: "all",
  query: "",
  categoryFilter: ALL_CATEGORIES_FILTER,
  stockFilter: ALL_STOCK_SOURCES_FILTER,
  page: 1,
};

export type OffersOverlayState =
  | { kind: "none" }
  | { kind: "editor"; product: Product; initialTab: EditorTab }
  | {
      kind: "creating";
      seed?: WholesaleCloneSeed;
      initialMode?: PublishMode;
      defaultMixedGroupId?: string;
    }
  | { kind: "mixed" }
  | { kind: "stock"; product: Product };

export const CLOSED_OFFERS_OVERLAY: OffersOverlayState = { kind: "none" };

/** 合并实时批发目录与父级传入商品的主图回退信息。 */
export function mergeWholesaleCatalogItems(
  propProducts: ReadonlyArray<Product>,
  liveItems: ReadonlyArray<Product>,
  options: { catalogLoaded: boolean },
): Product[] {
  if (!options.catalogLoaded) {
    return [];
  }
  const propById = new Map(
    propProducts
      .filter((product) => product.mode === "wholesale")
      .map((item) => [item.id, item]),
  );
  return liveItems
    .filter((item) => item.status !== "ARCHIVED")
    .map((item) => {
      const fromProp = propById.get(item.id);
      if (fromProp && fromProp.imageUrl && !item.imageUrl) {
        return { ...item, imageUrl: fromProp.imageUrl };
      }
      return item;
    });
}

/** 按 offerId 优先、id 回退查找批发商品详情。 */
export function resolveOfferDetail(
  offerDetails: ReadonlyMap<string, MerchantWholesaleDetail>,
  product: Pick<Product, "id" | "offerId">,
): MerchantWholesaleDetail | undefined {
  return (
    offerDetails.get(product.offerId || product.id) ??
    offerDetails.get(product.id)
  );
}

/** 判断商品是否属于厂家代发履约模式。 */
export function isDropshipOffer(
  product: Pick<Product, "stockSource">,
  detail?: Pick<MerchantWholesaleDetail, "fulfillmentMode">,
): boolean {
  if (detail) return detail.fulfillmentMode === "SUPPLIER_DROPSHIP";
  return product.stockSource === "DROPSHIP";
}

/** 判断当前账号及数据快照是否允许展示该商品的库存数值。 */
export function hasOfferInventoryAccess(
  product: Pick<Product, "id" | "offerId">,
  options: {
    canReadInventory: boolean;
    inventoryKnownIds: ReadonlySet<string>;
  },
): boolean {
  if (!options.canReadInventory) return false;
  return (
    options.inventoryKnownIds.has(product.id) ||
    Boolean(product.offerId && options.inventoryKnownIds.has(product.offerId))
  );
}

/** 提取当前批发列表中去重且非空的类目编码列表。 */
export function extractOfferCategories(
  wholesale: ReadonlyArray<Pick<Product, "category">>,
): string[] {
  return Array.from(
    new Set(wholesale.map((item) => item.category).filter(Boolean)),
  );
}

/** 按状态页签、类目、货源模式与关键词过滤批发商品列表。 */
export function filterWholesaleOffers(
  wholesale: ReadonlyArray<Product>,
  criteria: Pick<
    OffersFilterState,
    "tab" | "categoryFilter" | "stockFilter" | "query"
  >,
  lookups: {
    offerDetails: ReadonlyMap<string, MerchantWholesaleDetail>;
    categoryLabelMap: ReadonlyMap<string, string>;
    supplierNameMap: ReadonlyMap<string, string>;
  },
): Product[] {
  const normalizedQuery = criteria.query.trim().toLowerCase();
  return wholesale.filter((product) => {
    if (!matchesOfferStatusTab(product, criteria.tab)) return false;
    if (
      criteria.categoryFilter !== ALL_CATEGORIES_FILTER &&
      product.category !== criteria.categoryFilter
    ) {
      return false;
    }
    const detail = resolveOfferDetail(lookups.offerDetails, product);
    const supplierName = detail?.supplierId
      ? (lookups.supplierNameMap.get(detail.supplierId) ?? "")
      : "";
    if (
      criteria.query &&
      !`${product.title}${product.skuCode ?? ""}${product.specs ?? ""}${
        product.category
      }${lookups.categoryLabelMap.get(product.category) ?? ""}${supplierName}`
        .toLowerCase()
        .includes(normalizedQuery)
    ) {
      return false;
    }
    const dropship = isDropshipOffer(product, detail);
    if (criteria.stockFilter === STOCK_FILTER_OWN && dropship) return false;
    if (criteria.stockFilter === STOCK_FILTER_DROPSHIP && !dropship) {
      return false;
    }
    return true;
  });
}

export type SlidingPageToken = number | "ellipsis-left" | "ellipsis-right";

/**
 * 基于当前页与总页数生成滑动窗口页码序列（包含首尾页直达与省略号），
 * 解决页数大于 5 页时硬编码截断导致后续页码无法直达与高亮丢失的问题。
 */
export function buildSlidingPageWindow(
  currentPage: number,
  totalPages: number,
  siblingCount = 1,
): SlidingPageToken[] {
  const safeTotal = Math.max(1, Math.floor(totalPages));
  const safeCurrent = Math.min(Math.max(1, Math.floor(currentPage)), safeTotal);
  const safeSibling = Math.max(1, Math.floor(siblingCount));
  const maxVisibleWithoutEllipsis = safeSibling * 2 + 5;
  if (safeTotal <= maxVisibleWithoutEllipsis) {
    return Array.from({ length: safeTotal }, (_, i) => i + 1);
  }

  const leftSibling = Math.max(safeCurrent - safeSibling, 2);
  const rightSibling = Math.min(safeCurrent + safeSibling, safeTotal - 1);
  const showLeftEllipsis = leftSibling > 2;
  const showRightEllipsis = rightSibling < safeTotal - 1;

  const tokens: SlidingPageToken[] = [1];
  if (!showLeftEllipsis && showRightEllipsis) {
    const leftRangeEnd = Math.min(safeTotal - 1, safeSibling * 2 + 3);
    for (let p = 2; p <= leftRangeEnd; p += 1) tokens.push(p);
    tokens.push("ellipsis-right");
  } else if (showLeftEllipsis && !showRightEllipsis) {
    tokens.push("ellipsis-left");
    const rightRangeStart = Math.max(2, safeTotal - (safeSibling * 2 + 2));
    for (let p = rightRangeStart; p <= safeTotal - 1; p += 1) tokens.push(p);
  } else {
    tokens.push("ellipsis-left");
    for (let p = leftSibling; p <= rightSibling; p += 1) tokens.push(p);
    tokens.push("ellipsis-right");
  }
  tokens.push(safeTotal);
  return tokens;
}

/** 计算当前分页元信息及当前页切片行。 */
export function paginateOffers<T extends { id: string }>(
  filtered: ReadonlyArray<T>,
  page: number,
  pageSize: number = OFFERS_PAGE_SIZE,
): {
  pages: number;
  currentPage: number;
  pageRows: T[];
  visibleIds: string[];
  pageWindow: SlidingPageToken[];
} {
  const safeSize = Math.max(1, pageSize);
  const pages = Math.max(1, Math.ceil(filtered.length / safeSize));
  const currentPage = Math.min(Math.max(1, page), pages);
  const pageRows = filtered.slice(
    (currentPage - 1) * safeSize,
    currentPage * safeSize,
  );
  return {
    pages,
    currentPage,
    pageRows,
    visibleIds: pageRows.map((item) => item.id),
    pageWindow: buildSlidingPageWindow(currentPage, pages),
  };
}

/** 根据现有批发商品与详情构造“发同款新规格”克隆种子。 */
export function buildWholesaleCloneSeed(
  product: Product,
  detail?: MerchantWholesaleDetail,
): WholesaleCloneSeed {
  const images: GalleryImageItem[] = detail?.images?.length
    ? detail.images.map((id, index) => ({
        id,
        name: `主图 ${index + 1}`,
        previewUrl: index === 0 ? product.imageUrl : undefined,
      }))
    : product.evidenceId
      ? [
          {
            id: product.evidenceId,
            name: product.title,
            previewUrl: product.imageUrl,
          },
        ]
      : [];
  const parentSpecKeys =
    detail && Object.keys(detail.specs).length > 0
      ? Object.keys(detail.specs)
      : parseSpecsText(product.specs)
          .map((pair) => pair.key.trim())
          .filter(Boolean);
  return {
    spuId: detail?.spuId || product.offerId || product.id,
    title: product.title,
    category: product.category,
    unit: product.unit ?? detail?.unit ?? "件",
    minOrderQty: product.minOrderQty ?? detail?.minOrderQty ?? 1,
    purchaseStep: product.purchaseStep ?? detail?.purchaseStep ?? 1,
    tiers: product.tiers?.length
      ? product.tiers
      : [{ threshold: 1, unitPrice: product.price }],
    specKeys: parentSpecKeys,
    mixedGroupId: detail?.mixedGroupId ?? "",
    deliveryMethods: detail?.deliveryMethods ?? ["SHIP", "PICKUP"],
    deliveryFeeYuan:
      detail != null ? centsToCompactYuanInput(detail.deliveryFeeCents) : "0",
    description: detail?.description ?? "",
    images,
    fulfillmentMode: detail?.fulfillmentMode ?? "COMPANY_WAREHOUSE",
    supplierId: detail?.supplierId ?? "",
    supplierSkuCode: detail?.supplierSkuCode ?? "",
    supplierCostYuan:
      detail?.supplierCostCents != null
        ? centsToYuanInput(detail.supplierCostCents)
        : "",
  };
}

/** 构造状态变更后的前端乐观更新商品对象。 */
export function applyOfferStatusPatch(
  item: Product,
  nextStatus: ProductStatus,
): Product {
  return {
    ...item,
    status: nextStatus,
    quoteStatus: deriveOfferQuoteStatus(nextStatus),
    reason:
      nextStatus === "SUSPENDED"
        ? "工作台下架"
        : nextStatus === "PENDING_REVIEW"
          ? undefined
          : item.reason,
    updatedAt: "刚刚",
  };
}

/** 构造重新提审后的商品状态补丁。 */
export function applyOfferResubmitPatch(item: Product): Product {
  return {
    ...item,
    status: "PENDING_REVIEW",
    quoteStatus: "PENDING",
    reason: undefined,
    updatedAt: "刚刚",
  };
}

/** 筛选勾选集合中允许批量下架的在售商品。 */
export function selectBatchSuspendTargets(
  wholesale: ReadonlyArray<Product>,
  selected: ReadonlySet<string>,
): Product[] {
  return wholesale.filter(
    (product) => selected.has(product.id) && product.status === "PUBLISHED",
  );
}

/** 筛选勾选集合中允许批量重新提审的已下架或已驳回商品。 */
export function selectBatchResubmitTargets(
  wholesale: ReadonlyArray<Product>,
  selected: ReadonlySet<string>,
): Product[] {
  return wholesale.filter(
    (product) =>
      selected.has(product.id) &&
      (product.status === "SUSPENDED" || product.status === "REJECTED"),
  );
}

/** 批量操作部分成功后，从已勾选集合中移出成功项，保留失败项与未处理项便于重试。 */
export function retainUnresolvedSelectionKeys(
  selectedKeys: ReadonlyArray<string>,
  targets: ReadonlyArray<Pick<Product, "id" | "listingId">>,
  succeededListingIds: ReadonlyArray<string>,
): string[] {
  if (succeededListingIds.length === 0) return [...selectedKeys];
  const succeededListingSet = new Set(succeededListingIds);
  const succeededProductIds = new Set(
    targets
      .filter((item) => succeededListingSet.has(item.listingId || item.id))
      .map((item) => item.id),
  );
  return selectedKeys.filter((key) => !succeededProductIds.has(key));
}

/** 将批发商品状态映射为列表展示文案。 */
export function resolveOfferStatusLabel(status: ProductStatus): string {
  if (status === "PUBLISHED") return "在售";
  if (status === "SUSPENDED") return "已下架";
  if (status === "PENDING_REVIEW") return "待审核";
  if (status === "ARCHIVED") return "已归档";
  return "已驳回";
}

/** 尾部追加去重商品（用于游标加载更多）。 */
export function appendUniqueOffers(
  existing: ReadonlyArray<Product>,
  incoming: ReadonlyArray<Product>,
): Product[] {
  const seen = new Set(existing.map((item) => item.id));
  return [...existing, ...incoming.filter((item) => !seen.has(item.id))];
}

/** 头部前置去重商品（用于新建商品即时回显）。 */
export function prependUniqueOffers(
  existing: ReadonlyArray<Product>,
  incoming: ReadonlyArray<Product>,
): Product[] {
  const seen = new Set(existing.map((item) => item.id));
  const uniqueNew = incoming.filter((item) => !seen.has(item.id));
  return uniqueNew.length > 0 ? [...uniqueNew, ...existing] : [...existing];
}
