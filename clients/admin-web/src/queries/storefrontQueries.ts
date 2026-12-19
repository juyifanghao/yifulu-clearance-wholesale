import { useMemo } from "react";
import {
  useInfiniteQuery,
  useQuery,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import type { AfterSalesPoolsSnapshot } from "../domain/afterSalesPoolCap";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  resolveStorefrontCapabilities,
  type BuyerAfterSales,
  type BuyerAppointment,
  type BuyerLiveStats,
  type BuyerOrder,
  type BuyerQuote,
  type CartView,
  type CatalogDetail,
  type CatalogItem,
  type InvoiceProfileItem,
  type InvoiceRequestItem,
  type ShopDetail,
  type StorefrontCapabilities,
} from "../domain/storefrontTypes";
import type {
  BuyerAddressResponseDTO,
  BuyerFavoriteListResponseDTO,
} from "../generated/contracts";
import { RUNTIME_HEALTH_QUERY_KEY, useAppQueryClient } from "../hooks/useAppQueryClient";
import { buyerClient, type CatalogQueryParams } from "../services/buyerClient";
import { httpClient, type PagedResponse } from "../services/httpClient";
import type { CategoryOption, HealthStatus, LiveUser } from "../types";
import { queryKeys } from "./queryKeys";
import { useCommandMutation } from "./useCommandMutation";

export interface CachedListingSnapshot {
  title: string;
  merchantName: string;
  sellerType?: string;
  firstImage: string;
}

export const EMPTY_BUYER_STATS: BuyerLiveStats = {
  pendingPay: 0,
  pendingReceive: 0,
  pendingPickup: 0,
  activeInquiries: 0,
  invoiceCount: 0,
  pendingAfterSales: 0,
};

export function extractPrimaryCatalogImage(
  item: Pick<CatalogItem, "scene" | "publicUrl" | "imageUrls" | "images" | "disclosure"> | null | undefined,
): string {
  if (!item) return "";
  if (item.publicUrl && item.publicUrl.trim()) return item.publicUrl.trim();
  const cdnList =
    item.scene === "CLEARANCE"
      ? (item.disclosure?.imageUrls ?? item.imageUrls)
      : item.imageUrls;
  if (Array.isArray(cdnList) && cdnList[0]?.trim()) {
    return cdnList[0].trim();
  }
  const rawList =
    item.scene === "CLEARANCE" ? item.disclosure?.images : item.images;
  if (Array.isArray(rawList) && rawList[0]?.trim()) {
    return rawList[0].trim();
  }
  return "";
}

const LISTING_META_INDEX_KEY = ["buyer", "guest", "listing-meta-index"] as const;

export function seedListingSnapshotsInCache(
  queryClient: QueryClient,
  items: ReadonlyArray<CatalogItem>,
): void {
  if (items.length === 0) return;
  const current =
    queryClient.getQueryData<Record<string, CachedListingSnapshot>>(
      LISTING_META_INDEX_KEY,
    ) ?? {};
  const next: Record<string, CachedListingSnapshot> = { ...current };
  for (const item of items) {
    if (!item?.id) continue;
    next[item.id] = {
      title: item.title,
      merchantName: item.merchantName,
      sellerType: item.sellerType,
      firstImage:
        extractPrimaryCatalogImage(item) ||
        current[item.id]?.firstImage ||
        "",
    };
  }
  queryClient.setQueryData(LISTING_META_INDEX_KEY, next);
}

export function readListingSnapshotFromCache(
  queryClient: QueryClient,
  listingId: string,
): CachedListingSnapshot | undefined {
  if (!listingId) return undefined;
  const map = queryClient.getQueryData<Record<string, CachedListingSnapshot>>(
    LISTING_META_INDEX_KEY,
  );
  return map?.[listingId];
}

export function useStorefrontHealthQuery() {
  const queryClient = useAppQueryClient();
  return useQuery<HealthStatus>(
    {
      queryKey: RUNTIME_HEALTH_QUERY_KEY,
      queryFn: () => buyerClient.health(),
      staleTime: 60_000,
    },
    queryClient,
  );
}

export function useStorefrontCapabilitiesQuery(): {
  capabilities: StorefrontCapabilities;
  health: HealthStatus | null;
  isLoading: boolean;
} {
  const healthQuery = useStorefrontHealthQuery();
  const capabilities = useMemo(
    () =>
      healthQuery.data
        ? resolveStorefrontCapabilities(healthQuery.data)
        : DEFAULT_STOREFRONT_CAPABILITIES,
    [healthQuery.data],
  );
  return {
    capabilities,
    health: healthQuery.data ?? null,
    isLoading: healthQuery.isPending,
  };
}

export function useStorefrontCategoriesQuery(scene?: string) {
  const queryClient = useAppQueryClient();
  return useQuery<CategoryOption[]>(
    {
      queryKey: queryKeys.buyer.resource(null, "categories", { scene }),
      queryFn: () => buyerClient.loadCategories(scene),
      staleTime: 60_000,
    },
    queryClient,
  );
}

function getNextCursorPageParam<T>(
  lastPage: PagedResponse<T>,
  allPages: PagedResponse<T>[],
): string | undefined {
  const next = lastPage.nextCursor ? lastPage.nextCursor.trim() : "";
  if (!next) return undefined;
  for (let i = 0; i < allPages.length - 1; i += 1) {
    if ((allPages[i]?.nextCursor ?? "").trim() === next) {
      return undefined;
    }
  }
  return next;
}

export function flattenPagedItems<T extends { id?: string | null }>(
  data: InfiniteData<PagedResponse<T>> | undefined,
): T[] {
  if (!data?.pages?.length) return [];
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const page of data.pages) {
    for (const item of page.items) {
      const id = item?.id;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      merged.push(item);
    }
  }
  return merged;
}

export function flattenCatalogPages(
  data: InfiniteData<PagedResponse<CatalogItem>> | undefined,
): CatalogItem[] {
  return flattenPagedItems(data);
}

export function buildStorefrontCatalogQueryKey(
  params: CatalogQueryParams = {},
) {
  return queryKeys.buyer.resource(null, "catalog", {
    scene: params.scene,
    category: params.category,
    q: params.q,
    merchantId: params.merchantId,
    saleMode: params.saleMode,
    sortBy: params.sortBy,
    inStockOnly: Boolean(params.inStockOnly),
    singleUnitOnly: Boolean(params.singleUnitOnly),
    sampleOnly: Boolean(params.sampleOnly),
    mixedBatchOnly: Boolean(params.mixedBatchOnly),
    inspectionOnly: Boolean(params.inspectionOnly),
  });
}

export function useStorefrontCatalogQuery(
  params: CatalogQueryParams = {},
  enabled = true,
) {
  const queryClient = useAppQueryClient();
  return useInfiniteQuery<PagedResponse<CatalogItem>>(
    {
      queryKey: buildStorefrontCatalogQueryKey(params),
      enabled,
      initialPageParam: null as string | null,
      queryFn: async ({ pageParam, signal }) => {
        const page = await buyerClient.loadCatalogPage({
          ...params,
          cursor: typeof pageParam === "string" ? pageParam : undefined,
          signal,
        });
        seedListingSnapshotsInCache(queryClient, page.items);
        return page;
      },
      getNextPageParam: getNextCursorPageParam,
    },
    queryClient,
  );
}

export function useStorefrontCatalogDetailQuery(
  listingId: string | null | undefined,
  enabled = true,
) {
  const queryClient = useAppQueryClient();
  const targetId = (listingId ?? "").trim();
  return useQuery<CatalogDetail>(
    {
      queryKey: queryKeys.buyer.resource(null, "catalog-detail", {
        listingId: targetId,
      }),
      enabled: Boolean(enabled && targetId),
      queryFn: async ({ signal }) => {
        const detail = await buyerClient.loadCatalogDetail(targetId, signal);
        seedListingSnapshotsInCache(queryClient, [detail]);
        return detail;
      },
    },
    queryClient,
  );
}

export function useStorefrontShopQuery(
  merchantId: string | null | undefined,
  enabled = true,
) {
  const queryClient = useAppQueryClient();
  const targetId = (merchantId ?? "").trim();
  return useQuery<ShopDetail>(
    {
      queryKey: queryKeys.buyer.resource(null, "shop", {
        merchantId: targetId,
      }),
      enabled: Boolean(enabled && targetId),
      queryFn: ({ signal }) => buyerClient.loadShop(targetId, signal),
      staleTime: 30_000,
    },
    queryClient,
  );
}

export function useStorefrontCartQuery(userId: string | null | undefined) {
  const queryClient = useAppQueryClient();
  const activeUserId = (userId ?? "").trim();
  return useQuery<CartView>(
    {
      queryKey: queryKeys.buyer.resource(activeUserId || null, "cart"),
      enabled: Boolean(activeUserId),
      queryFn: ({ signal }) => buyerClient.loadCart(signal),
    },
    queryClient,
  );
}

export function useStorefrontFavoritesQuery(userId: string | null | undefined) {
  const queryClient = useAppQueryClient();
  const activeUserId = (userId ?? "").trim();
  return useQuery<BuyerFavoriteListResponseDTO>(
    {
      queryKey: queryKeys.buyer.resource(activeUserId || null, "favorites"),
      enabled: Boolean(activeUserId),
      queryFn: ({ signal }) => buyerClient.loadBuyerFavorites(signal),
      retry: false,
    },
    queryClient,
  );
}

export function useStorefrontAddressesQuery(userId: string | null | undefined) {
  const queryClient = useAppQueryClient();
  const activeUserId = (userId ?? "").trim();
  return useQuery<BuyerAddressResponseDTO[]>(
    {
      queryKey: queryKeys.buyer.resource(activeUserId || null, "addresses"),
      enabled: Boolean(activeUserId),
      queryFn: ({ signal }) => buyerClient.loadBuyerAddresses(signal),
      retry: false,
    },
    queryClient,
  );
}

export function useStorefrontBuyerStatsQuery(
  userId: string | null | undefined,
  options?: { clearanceEnabled?: boolean; enabled?: boolean },
) {
  const queryClient = useAppQueryClient();
  const activeUserId = (userId ?? "").trim();
  const clearanceEnabled = options?.clearanceEnabled ?? true;
  const queryEnabled = Boolean(activeUserId) && (options?.enabled ?? true);
  return useQuery<BuyerLiveStats>(
    {
      queryKey: queryKeys.buyer.resource(activeUserId || null, "stats", {
        clearanceEnabled,
      }),
      enabled: queryEnabled,
      queryFn: async ({ signal }) => {
        const dash = await buyerClient.loadBuyerDashboardStats(signal);
        const pendingQuoteCount = clearanceEnabled
          ? (dash.pendingQuotes ?? null)
          : 0;
        const pendingAppointmentCount = clearanceEnabled
          ? (dash.pendingAppointments ?? null)
          : 0;
        const activeInquiries = clearanceEnabled
          ? pendingQuoteCount !== null && pendingAppointmentCount !== null
            ? pendingQuoteCount + pendingAppointmentCount
            : null
          : 0;
        return {
          pendingPay: dash.pendingPay ?? null,
          pendingReceive: dash.pendingReceive ?? null,
          pendingPickup: dash.pendingPickup ?? null,
          activeInquiries,
          invoiceCount: dash.invoiceCount ?? null,
          pendingQuoteCount,
          pendingAppointmentCount,
          pendingAfterSales: dash.pendingAfterSales ?? null,
          ordersError: dash.pendingPay == null,
          inquiriesError: clearanceEnabled && activeInquiries === null,
          invoicesError: dash.invoiceCount == null,
        };
      },
    },
    queryClient,
  );
}

export function useStorefrontListingImagesQuery(
  listingIds: ReadonlyArray<string>,
  enabled = true,
) {
  const queryClient = useAppQueryClient();
  const sortedIds = useMemo(
    () => Array.from(new Set(listingIds.filter(Boolean))).sort(),
    [listingIds],
  );
  return useQuery<Record<string, string>>(
    {
      queryKey: queryKeys.buyer.resource(null, "listing-images", {
        ids: sortedIds.join(","),
      }),
      enabled: Boolean(enabled && sortedIds.length > 0),
      queryFn: async ({ signal }) => {
        const missing = sortedIds.filter(
          (id) => !readListingSnapshotFromCache(queryClient, id)?.firstImage,
        );
        if (missing.length > 0) {
          const settled = await Promise.allSettled(
            missing.map((id) => buyerClient.loadCatalogDetail(id, signal)),
          );
          const loaded = settled.flatMap((entry) =>
            entry.status === "fulfilled" ? [entry.value] : [],
          );
          seedListingSnapshotsInCache(queryClient, loaded);
        }
        const map: Record<string, string> = {};
        for (const id of sortedIds) {
          const img = readListingSnapshotFromCache(queryClient, id)?.firstImage;
          if (img) map[id] = img;
        }
        return map;
      },
      staleTime: 60_000,
    },
    queryClient,
  );
}

export function useStorefrontAfterSalesPoolsQuery(
  userId: string | null | undefined,
  orderId: string | null | undefined,
) {
  const queryClient = useAppQueryClient();
  const targetOrderId = (orderId ?? "").trim();
  return useQuery<AfterSalesPoolsSnapshot>(
    {
      queryKey: queryKeys.buyer.resource(userId, "aftersales-pools", {
        orderId: targetOrderId,
      }),
      enabled: Boolean(targetOrderId),
      queryFn: ({ signal }) =>
        buyerClient.loadAfterSalesPools(targetOrderId, signal),
    },
    queryClient,
  );
}

export interface StorefrontQualificationSnapshot {
  legalName: string;
  categories: string[];
  qualificationRef: string;
  reason: string;
}

export function useStorefrontOnboardingQualificationQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  const queryClient = useAppQueryClient();
  const targetId = (merchantId ?? "").trim();
  return useQuery<StorefrontQualificationSnapshot | null>(
    {
      queryKey: queryKeys.buyer.resource(userId, "onboarding-qualification", {
        merchantId: targetId,
      }),
      enabled: Boolean(enabled && targetId),
      queryFn: async ({ signal }) => {
        const raw = await httpClient.request<{
          legalName?: string;
          categories?: string[];
          qualificationRef?: string;
          reason?: string;
        }>(
          `/api/resources/merchants/${encodeURIComponent(targetId)}`,
          { signal },
          { surface: "buyer" },
        );
        if (!raw) return null;
        return {
          legalName: String(raw.legalName ?? ""),
          categories: Array.isArray(raw.categories)
            ? raw.categories.map(String)
            : [],
          qualificationRef: String(raw.qualificationRef ?? ""),
          reason: typeof raw.reason === "string" ? raw.reason.trim() : "",
        };
      },
      retry: false,
    },
    queryClient,
  );
}

export interface StorefrontOnboardingSubmitInput {
  isResubmit: boolean;
  rejectedMerchantId?: string;
  legalName: string;
  categories: string[];
  existingQualificationRef: string;
  qualificationFile: File | null;
}

export function useStorefrontSubmitOnboardingMutation(userId?: string | null) {
  return useCommandMutation<StorefrontOnboardingSubmitInput, LiveUser>({
    mutationFn: async ({
      isResubmit,
      rejectedMerchantId,
      legalName,
      categories,
      existingQualificationRef,
      qualificationFile,
    }) => {
      let qualificationRef = existingQualificationRef;
      if (qualificationFile) {
        const uploaded = await buyerClient.uploadBuyerEvidence(
          qualificationFile,
          "QUALIFICATION",
        );
        qualificationRef = String(uploaded.id);
      }
      if (isResubmit && rejectedMerchantId) {
        await buyerClient.runCommand("merchant.resubmit", {
          merchantId: rejectedMerchantId,
          qualificationRef,
          categories,
        });
      } else {
        await buyerClient.runCommand("merchant.apply", {
          legalName: legalName.trim(),
          qualificationRef,
          categories,
        });
      }
      return buyerClient.me();
    },
    invalidateKeys: () => [queryKeys.buyer.scope(userId)],
  });
}

function useBuyerEnrichedPageQuery<T>(
  userId: string | null | undefined,
  view: "orders" | "quotes" | "appointments" | "aftersales" | "invoices",
  enabled: boolean,
) {
  const queryClient = useAppQueryClient();
  const activeUserId = (userId ?? "").trim();
  return useInfiniteQuery<PagedResponse<T>>(
    {
      queryKey: queryKeys.buyer.resource(activeUserId || null, view, {
        enrich: true,
      }),
      enabled: Boolean(activeUserId) && enabled,
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        buyerClient.loadBuyerPage<T>(view, {
          enrich: true,
          cursor: typeof pageParam === "string" ? pageParam : undefined,
          signal,
        }),
      getNextPageParam: getNextCursorPageParam,
    },
    queryClient,
  );
}

export function useStorefrontBuyerOrdersQuery(
  userId: string | null | undefined,
  enabled: boolean,
) {
  return useBuyerEnrichedPageQuery<BuyerOrder>(userId, "orders", enabled);
}

export function useStorefrontBuyerQuotesQuery(
  userId: string | null | undefined,
  enabled: boolean,
) {
  return useBuyerEnrichedPageQuery<BuyerQuote>(userId, "quotes", enabled);
}

export function useStorefrontBuyerAppointmentsQuery(
  userId: string | null | undefined,
  enabled: boolean,
) {
  return useBuyerEnrichedPageQuery<BuyerAppointment>(
    userId,
    "appointments",
    enabled,
  );
}

export function useStorefrontBuyerAfterSalesQuery(
  userId: string | null | undefined,
  enabled: boolean,
) {
  return useBuyerEnrichedPageQuery<BuyerAfterSales>(
    userId,
    "aftersales",
    enabled,
  );
}

export function useStorefrontBuyerInvoicesQuery(
  userId: string | null | undefined,
  enabled: boolean,
) {
  return useBuyerEnrichedPageQuery<InvoiceRequestItem>(
    userId,
    "invoices",
    enabled,
  );
}

export function useStorefrontInvoiceProfilesQuery(
  userId: string | null | undefined,
  enabled: boolean,
) {
  const queryClient = useAppQueryClient();
  const activeUserId = (userId ?? "").trim();
  return useQuery<InvoiceProfileItem[]>(
    {
      queryKey: queryKeys.buyer.resource(
        activeUserId || null,
        "invoiceProfiles",
      ),
      enabled: Boolean(activeUserId) && enabled,
      queryFn: ({ signal }) => buyerClient.loadInvoiceProfiles(signal),
    },
    queryClient,
  );
}
