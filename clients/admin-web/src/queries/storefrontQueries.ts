import { useMemo } from "react";
import {
  useInfiniteQuery,
  useQuery,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import type { AfterSalesPoolsSnapshot } from "../domain/afterSalesPoolCap";
import {
  resolveBuyerAppointmentValidity,
  resolveBuyerQuoteValidity,
  summarizeBuyerInquiryStats,
} from "../domain/buyerInquiryValidity";
import { summarizeBuyerOrderStats } from "../domain/buyerOrderView";
import { selectPrefetchablePickupShipments } from "../domain/pickupCodeValidity";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  resolveStorefrontCapabilities,
  type BuyerAfterSales,
  type BuyerAppointment,
  type BuyerLiveStats,
  type BuyerOrder,
  type BuyerPayment,
  type BuyerQuote,
  type BuyerShipment,
  type BuyerVoucher,
  type CartView,
  type CatalogDetail,
  type CatalogItem,
  type InvoiceProfileItem,
  type InvoiceRequestItem,
  type ShopDetail,
  type StorefrontCapabilities,
} from "../domain/storefrontTypes";
import { RUNTIME_HEALTH_QUERY_KEY, useAppQueryClient } from "../hooks/useAppQueryClient";
import { buyerClient, type CatalogQueryParams } from "../services/buyerClient";
import { httpClient, type PagedResponse } from "../services/httpClient";
import type { CategoryOption, HealthStatus, LiveUser } from "../types";
import { classifyQueryError, type QueryErrorInfo } from "../utils/queryError";
import { queryKeys } from "./queryKeys";
import { useCommandMutation } from "./useCommandMutation";

export interface CachedListingSnapshot {
  title: string;
  merchantName: string;
  sellerType?: string;
  firstImage: string;
}

export interface BuyerCenterQuerySnapshot {
  orders: BuyerOrder[];
  shipments: BuyerShipment[];
  payments: BuyerPayment[];
  vouchers: BuyerVoucher[];
  quotes: BuyerQuote[];
  appointments: BuyerAppointment[];
  afterSales: BuyerAfterSales[];
  profiles: InvoiceProfileItem[];
  invoices: InvoiceRequestItem[];
  shopsById: Record<string, ShopDetail>;
  pickupCodes: Record<string, string>;
  listingImages: Record<string, string>;
  listingMeta: Record<string, CachedListingSnapshot>;
  errors: {
    orders: QueryErrorInfo | null;
    shipments: QueryErrorInfo | null;
    payments: QueryErrorInfo | null;
    vouchers: QueryErrorInfo | null;
    quotes: QueryErrorInfo | null;
    appointments: QueryErrorInfo | null;
    afterSales: QueryErrorInfo | null;
    profiles: QueryErrorInfo | null;
    invoices: QueryErrorInfo | null;
  };
}

export const EMPTY_BUYER_STATS: BuyerLiveStats = {
  pendingPay: 0,
  pendingReceive: 0,
  pendingPickup: 0,
  activeInquiries: 0,
  invoiceCount: 0,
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

export function flattenCatalogPages(
  data: InfiniteData<PagedResponse<CatalogItem>> | undefined,
): CatalogItem[] {
  if (!data?.pages?.length) return [];
  const seen = new Set<string>();
  const merged: CatalogItem[] = [];
  for (const page of data.pages) {
    for (const item of page.items) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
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
      getNextPageParam: (lastPage, allPages) => {
        const next = lastPage.nextCursor ? lastPage.nextCursor.trim() : "";
        if (!next) return undefined;
        for (let i = 0; i < allPages.length - 1; i += 1) {
          if ((allPages[i]?.nextCursor ?? "").trim() === next) {
            return undefined;
          }
        }
        return next;
      },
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
        if (!clearanceEnabled) {
          const [ordRes, invRes] = await Promise.allSettled([
            buyerClient.loadBuyerOrders(undefined, signal),
            buyerClient.loadBuyerInvoices(signal),
          ]);
          if (ordRes.status === "rejected" && invRes.status === "rejected") {
            throw ordRes.reason;
          }
          const orderSummary =
            ordRes.status === "fulfilled"
              ? summarizeBuyerOrderStats(ordRes.value)
              : null;
          const invoiceCount =
            invRes.status === "fulfilled" ? invRes.value.length : null;
          return {
            pendingPay: orderSummary ? orderSummary.pendingPay : null,
            pendingReceive: orderSummary ? orderSummary.pendingReceive : null,
            pendingPickup: orderSummary ? orderSummary.pendingPickup : null,
            activeInquiries: 0,
            invoiceCount,
            pendingQuoteCount: 0,
            pendingAppointmentCount: 0,
            ordersError: ordRes.status === "rejected",
            inquiriesError: false,
            invoicesError: invRes.status === "rejected",
          };
        }

        const [ordRes, quoRes, aptRes] = await Promise.allSettled([
          buyerClient.loadBuyerOrders(undefined, signal),
          buyerClient.loadBuyerQuotes(signal),
          buyerClient.loadBuyerAppointments(signal),
        ]);
        if (
          ordRes.status === "rejected" &&
          quoRes.status === "rejected" &&
          aptRes.status === "rejected"
        ) {
          throw ordRes.reason;
        }
        const orderSummary =
          ordRes.status === "fulfilled"
            ? summarizeBuyerOrderStats(ordRes.value)
            : null;
        const nowMs = Date.now();
        const inquiriesError =
          quoRes.status === "rejected" || aptRes.status === "rejected";
        let pendingQuoteCount: number | null = null;
        let pendingAppointmentCount: number | null = null;
        let activeInquiries: number | null = null;
        if (quoRes.status === "fulfilled" && aptRes.status === "fulfilled") {
          const inquirySummary = summarizeBuyerInquiryStats(
            quoRes.value,
            aptRes.value,
            nowMs,
          );
          pendingQuoteCount = inquirySummary.pendingQuoteCount;
          pendingAppointmentCount = inquirySummary.pendingAppointmentCount;
          activeInquiries = inquirySummary.activeInquiries;
        } else {
          pendingQuoteCount =
            quoRes.status === "fulfilled"
              ? quoRes.value.filter(
                  (q) =>
                    resolveBuyerQuoteValidity(q, nowMs).countsAsPendingInquiry,
                ).length
              : null;
          pendingAppointmentCount =
            aptRes.status === "fulfilled"
              ? aptRes.value.filter(
                  (a) =>
                    resolveBuyerAppointmentValidity(a, nowMs)
                      .countsAsPendingAppointment,
                ).length
              : null;
        }
        return {
          pendingPay: orderSummary ? orderSummary.pendingPay : null,
          pendingReceive: orderSummary ? orderSummary.pendingReceive : null,
          pendingPickup: orderSummary ? orderSummary.pendingPickup : null,
          activeInquiries,
          invoiceCount: null,
          pendingQuoteCount,
          pendingAppointmentCount,
          ordersError: ordRes.status === "rejected",
          inquiriesError,
          invoicesError: false,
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

export function useStorefrontBuyerCenterQuery(
  userId: string | null | undefined,
) {
  const queryClient = useAppQueryClient();
  const activeUserId = (userId ?? "").trim();
  return useQuery<BuyerCenterQuerySnapshot>(
    {
      queryKey: queryKeys.buyer.resource(activeUserId || null, "buyer-center"),
      enabled: Boolean(activeUserId),
      queryFn: async ({ signal }) => {
        const [
          ordRes,
          shipRes,
          payRes,
          vouRes,
          quoRes,
          aptRes,
          afRes,
          profRes,
          invRes,
        ] = await Promise.allSettled([
          buyerClient.loadBuyerOrders(undefined, signal),
          buyerClient.loadBuyerShipments(signal),
          buyerClient.loadBuyerPayments(signal),
          buyerClient.loadBuyerVouchers(signal),
          buyerClient.loadBuyerQuotes(signal),
          buyerClient.loadBuyerAppointments(signal),
          buyerClient.loadBuyerAfterSales(signal),
          buyerClient.loadInvoiceProfiles(signal),
          buyerClient.loadBuyerInvoices(signal),
        ]);

        const orders = ordRes.status === "fulfilled" ? ordRes.value : [];
        const shipments = shipRes.status === "fulfilled" ? shipRes.value : [];
        const payments = payRes.status === "fulfilled" ? payRes.value : [];
        const vouchers = vouRes.status === "fulfilled" ? vouRes.value : [];
        const quotes = quoRes.status === "fulfilled" ? quoRes.value : [];
        const appointments = aptRes.status === "fulfilled" ? aptRes.value : [];
        const afterSales = afRes.status === "fulfilled" ? afRes.value : [];
        const profiles = profRes.status === "fulfilled" ? profRes.value : [];
        const invoices = invRes.status === "fulfilled" ? invRes.value : [];

        const merchantIds = Array.from(
          new Set([
            ...orders.map((o) => o.merchantId),
            ...quotes.map((q) => q.merchantId),
            ...appointments.map((a) => a.merchantId),
            ...afterSales.map((a) => a.merchantId),
          ]),
        ).filter(Boolean);

        const shopsById: Record<string, ShopDetail> = {};
        if (merchantIds.length > 0) {
          const shopEntries = await Promise.allSettled(
            merchantIds.map(
              async (id) => [id, await buyerClient.loadShop(id, signal)] as const,
            ),
          );
          for (const entry of shopEntries) {
            if (entry.status === "fulfilled") {
              shopsById[entry.value[0]] = entry.value[1];
            }
          }
        }

        const lotIds = Array.from(
          new Set([
            ...quotes.map((q) => q.lotId),
            ...appointments.map((a) => a.lotId),
          ]),
        ).filter(Boolean);
        const missingLotIds = lotIds.filter(
          (id) => !readListingSnapshotFromCache(queryClient, id)?.firstImage,
        );
        if (missingLotIds.length > 0) {
          const settledDetails = await Promise.allSettled(
            missingLotIds.map((id) =>
              buyerClient.loadCatalogDetail(id, signal),
            ),
          );
          seedListingSnapshotsInCache(
            queryClient,
            settledDetails.flatMap((entry) =>
              entry.status === "fulfilled" ? [entry.value] : [],
            ),
          );
        }

        const listingImages: Record<string, string> = {};
        const listingMeta: Record<string, CachedListingSnapshot> = {};
        for (const id of lotIds) {
          const snap = readListingSnapshotFromCache(queryClient, id);
          if (snap) {
            listingMeta[id] = snap;
            if (snap.firstImage) listingImages[id] = snap.firstImage;
          }
        }

        const pickupCodes: Record<string, string> = {};
        const readyPickupShipments = selectPrefetchablePickupShipments(
          shipments,
          orders,
          Date.now(),
        );
        if (readyPickupShipments.length > 0) {
          const codeEntries = await Promise.allSettled(
            readyPickupShipments.map(
              async (s) =>
                [s.id, await buyerClient.loadPickupCode(s.id)] as const,
            ),
          );
          for (const entry of codeEntries) {
            if (entry.status === "fulfilled" && entry.value[1]) {
              pickupCodes[entry.value[0]] = entry.value[1];
            }
          }
        }

        return {
          orders,
          shipments,
          payments,
          vouchers,
          quotes,
          appointments,
          afterSales,
          profiles,
          invoices,
          shopsById,
          pickupCodes,
          listingImages,
          listingMeta,
          errors: {
            orders:
              ordRes.status === "fulfilled"
                ? null
                : classifyQueryError(
                    ordRes.reason,
                    "采购订单加载失败，请稍后重试",
                  ),
            shipments:
              shipRes.status === "fulfilled"
                ? null
                : classifyQueryError(
                    shipRes.reason,
                    "物流与履约信息加载失败，请稍后重试",
                  ),
            payments:
              payRes.status === "fulfilled"
                ? null
                : classifyQueryError(
                    payRes.reason,
                    "支付记录加载失败，请稍后重试",
                  ),
            vouchers:
              vouRes.status === "fulfilled"
                ? null
                : classifyQueryError(
                    vouRes.reason,
                    "对公转账水单加载失败，请稍后重试",
                  ),
            quotes:
              quoRes.status === "fulfilled"
                ? null
                : classifyQueryError(
                    quoRes.reason,
                    "清仓议价单加载失败，请稍后重试",
                  ),
            appointments:
              aptRes.status === "fulfilled"
                ? null
                : classifyQueryError(
                    aptRes.reason,
                    "预约看货记录加载失败，请稍后重试",
                  ),
            afterSales:
              afRes.status === "fulfilled"
                ? null
                : classifyQueryError(
                    afRes.reason,
                    "售后与退款单加载失败，请稍后重试",
                  ),
            profiles:
              profRes.status === "fulfilled"
                ? null
                : classifyQueryError(
                    profRes.reason,
                    "开票抬头加载失败，请稍后重试",
                  ),
            invoices:
              invRes.status === "fulfilled"
                ? null
                : classifyQueryError(
                    invRes.reason,
                    "开票记录加载失败，请稍后重试",
                  ),
          },
        };
      },
    },
    queryClient,
  );
}
