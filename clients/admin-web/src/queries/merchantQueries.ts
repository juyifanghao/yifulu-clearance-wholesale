import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import { formatAfterSalesSummary } from "../domain/afterSalesTimeline";
import { formatQuoteSummary } from "../domain/clearanceValidity";
import { mapTradeOrder } from "../domain/orderModel";
import type {
  ClearanceLotResponseDTO,
  EnrichedAFTER_SALESStaff,
  EnrichedQUOTESStaff,
  FinanceOrderResponseDTO,
} from "../generated/contracts";
import { useAppQueryClient } from "../hooks/useAppQueryClient";
import { api } from "../services/api";
import { getCachedOrderMediaUrl } from "../services/apiCore";
import { httpClient, type PagedResponse } from "../services/httpClient";
import type {
  AfterSalesItem,
  DashboardSummary,
  Order,
  Quote,
} from "../types";
import { isForbiddenQueryError } from "./financeQueries";
import { merchantQueryKeys } from "./merchant/merchantQueryKeys";
import { normalizeQueryUserId, normalizeTenantScopeId } from "./queryKeys";
import { flattenInfinitePages } from "./supplierQueries";

export * from "./merchantOpsQueries";
export { flattenInfinitePages, isForbiddenQueryError, merchantQueryKeys };
export type {
  BatchMerchantListingFailure,
  BatchMerchantListingResult,
  MerchantClearanceLotRecord,
  MerchantInventorySnapshot,
  MerchantMixedPolicy,
  MerchantPickupPointItem,
  MerchantQualificationView,
  MerchantSellerTypeMeta,
  MerchantStorefrontView,
  MerchantWholesaleCatalogPage,
  MerchantWholesaleDetail,
  SubmitMerchantOnboardingInput,
} from "./merchant/merchantQueryTypes";
export {
  MERCHANT_SELLER_TYPE_META,
  formatMerchantClientError,
  normalizeMerchantInventorySnapshot,
  normalizeMerchantMixedPolicy,
  normalizeMerchantPickupPoint,
  normalizeMerchantSellerType,
  normalizeMerchantWholesaleDetail,
} from "./merchant/merchantQueryNormalizers";
export {
  fetchAllEnabledCategories,
  fetchMerchantClearanceDetail,
  fetchMerchantClearanceLotsPage,
  fetchMerchantInventoryItem,
  fetchMerchantMixedPolicies,
  fetchMerchantOfferDetail,
  fetchMerchantSceneCategories,
  fetchMerchantWholesaleCatalogPage,
  flattenMerchantClearancePages,
  flattenMerchantWholesalePages,
  merchantAllCategoriesQueryOptions,
  merchantClearanceDetailQueryOptions,
  merchantClearanceLotsInfiniteQueryOptions,
  merchantInventoryItemQueryOptions,
  merchantMixedPoliciesQueryOptions,
  merchantOfferDetailQueryOptions,
  merchantSceneCategoriesQueryOptions,
  merchantWholesaleCatalogInfiniteQueryOptions,
  useAdjustMerchantInventoryMutation,
  useArchiveMerchantListingMutation,
  useBatchMerchantListingMutation,
  useCreateClearanceLotMutation,
  useCreateMixedBatchPolicyMutation,
  useCreateWholesaleOfferMutation,
  useMerchantAllCategoriesQuery,
  useMerchantClearanceLotsQuery,
  useMerchantInventoryItemQuery,
  useMerchantMixedPoliciesQuery,
  useMerchantOfferDetailQuery,
  useMerchantSceneCategoriesQuery,
  useMerchantWholesaleCatalogQuery,
  useRepriceWholesaleOfferMutation,
  useResubmitMerchantListingMutation,
  useReviseClearanceLotMutation,
  useReviseWholesaleOfferMutation,
  useSuspendMerchantListingMutation,
} from "./merchant/merchantCatalogQueries";
export {
  fetchMerchantInvoices,
  fetchMerchantPickupPoints,
  fetchMerchantQualification,
  fetchMerchantStorefront,
  fetchMerchantSuppliers,
  merchantPickupPointsQueryOptions,
  merchantQualificationQueryOptions,
  merchantStorefrontQueryOptions,
  merchantSuppliersQueryOptions,
  useCreateMerchantPickupPointMutation,
  useMerchantInvoicesQuery,
  useMerchantIssueInvoiceMutation,
  useMerchantMarkRedFlushedMutation,
  useMerchantPickupPointsQuery,
  useMerchantQualificationQuery,
  useMerchantRejectInvoiceMutation,
  useMerchantStorefrontQuery,
  useMerchantSuppliersQuery,
  useSaveMerchantStorefrontMutation,
  useSaveMerchantTaxPolicyMutation,
  useSaveStorefrontFreightPolicyMutation,
  useSubmitMerchantOnboardingMutation,
  useUpdateMerchantPickupPointMutation,
} from "./merchant/merchantStoreAndInvoiceQueries";

/* ==========================================================================
   Evidence Upload & Authorized Media Helpers
   ========================================================================== */

export async function uploadMerchantProductEvidence(file: File): Promise<string> {
  const uploaded = await api.uploadEvidence(file, "PRODUCT");
  return String(uploaded.id);
}

const authorizedEvidenceInflight = new Map<string, Promise<string | null>>();

export async function fetchAuthorizedMerchantEvidenceUrl(
  evidenceId: string,
): Promise<string | null> {
  const normalizedId = evidenceId.trim();
  if (!normalizedId) return null;
  const cached = api.getCachedEvidenceUrl(normalizedId);
  if (cached) return cached;
  const pending = authorizedEvidenceInflight.get(normalizedId);
  if (pending) return pending;
  let settled = false;
  let task: Promise<string | null> | undefined;
  task = (async () => {
    try {
      const objectUrl = await api.fetchEvidenceObjectUrl(normalizedId);
      api.cacheEvidenceUrl(normalizedId, objectUrl);
      return api.getCachedEvidenceUrl(normalizedId) ?? objectUrl;
    } catch {
      return null;
    } finally {
      settled = true;
      if (task && authorizedEvidenceInflight.get(normalizedId) === task) {
        authorizedEvidenceInflight.delete(normalizedId);
      }
    }
  })();
  if (!settled) {
    authorizedEvidenceInflight.set(normalizedId, task);
  }
  return task;
}

/* ==========================================================================
   Top-Level Merchant Dashboard, Order, Quote & After-Sales Queries
   ========================================================================== */

export async function fetchMerchantDashboardSummary(options: {
  merchantId: string;
  windowValue: "7d" | "30d";
  signal?: AbortSignal;
}): Promise<DashboardSummary | null> {
  if (!options.merchantId) return null;
  try {
    return await httpClient.request<DashboardSummary>(
      `/api/dashboard?scope=merchant&merchantId=${encodeURIComponent(options.merchantId)}&window=${encodeURIComponent(options.windowValue)}`,
      { signal: options.signal },
      { surface: "merchant" },
    );
  } catch (cause) {
    if (isForbiddenQueryError(cause)) return null;
    throw cause;
  }
}

export async function fetchMerchantOrdersPage(options: {
  merchantId: string;
  merchantName?: string;
  phone?: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<Order>> {
  if (!options.merchantId) return { items: [], nextCursor: null };
  const trimmedPhone = options.phone?.trim();
  const page = await httpClient.queryPage<FinanceOrderResponseDTO>({
    view: "orders",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    extraParams: trimmedPhone ? { phone: trimmedPhone } : undefined,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
  const nameMap = new Map<string, string>();
  if (options.merchantName) {
    nameMap.set(options.merchantId, options.merchantName);
  }
  return {
    items: page.items.map((row) =>
      mapTradeOrder(row, {
        merchantName: nameMap.get(row.merchantId ?? "") ?? "入驻商家",
        resolveCachedThumb: (orderId, evidenceId) =>
          getCachedOrderMediaUrl(orderId, evidenceId),
      }),
    ),
    nextCursor: page.nextCursor ?? null,
  };
}

export async function fetchMerchantQuotesPage(options: {
  merchantId: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<Quote>> {
  if (!options.merchantId) return { items: [], nextCursor: null };
  const page = await httpClient.queryPage<EnrichedQUOTESStaff>({
    view: "quotes",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    enrich: true,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
  const items = await Promise.all(
    page.items.map(async (row) => {
      if ("_lot" in row || "_lotTitle" in row) {
        return formatQuoteSummary(row, row._lot);
      }
      const lot = await httpClient
        .request<ClearanceLotResponseDTO>(
          `/api/resources/lots/${encodeURIComponent(row.lotId ?? "")}`,
          { signal: options.signal },
          { surface: "merchant" },
        )
        .catch(() => undefined);
      return formatQuoteSummary(row, lot);
    }),
  );
  return { items, nextCursor: page.nextCursor ?? null };
}

export async function fetchMerchantAfterSalesSummaryPage(options: {
  merchantId: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<AfterSalesItem>> {
  if (!options.merchantId) return { items: [], nextCursor: null };
  const page = await httpClient.queryPage<EnrichedAFTER_SALESStaff>({
    view: "aftersales",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    enrich: true,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
  const items = await Promise.all(
    page.items.map(async (row) => {
      if ("_order" in row) {
        return formatAfterSalesSummary(row, row._order);
      }
      const order = await httpClient
        .request<FinanceOrderResponseDTO>(
          `/api/resources/orders/${encodeURIComponent(row.orderId ?? "")}`,
          { signal: options.signal },
          { surface: "merchant" },
        )
        .catch(() => undefined);
      return formatAfterSalesSummary(row, order);
    }),
  );
  return { items, nextCursor: page.nextCursor ?? null };
}

export function merchantDashboardSummaryQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  windowValue: "7d" | "30d",
  enabled = true,
) {
  const mid = merchantId ?? "";
  const normalizedUserId = normalizeQueryUserId(userId);
  const normalizedMerchantId = normalizeTenantScopeId(mid);
  return queryOptions<DashboardSummary | null>({
    queryKey: merchantQueryKeys.dashboard(userId, mid, windowValue),
    enabled: enabled && Boolean(mid),
    placeholderData: (previousData, previousQuery) => {
      if (!previousData || !previousQuery) return undefined;
      const prevKey = previousQuery.queryKey;
      if (
        prevKey[0] === "merchant" &&
        prevKey[1] === normalizedUserId &&
        prevKey[2] === normalizedMerchantId &&
        prevKey[3] === "dashboard" &&
        previousData.scope === "merchant" &&
        (!previousData.merchantId || previousData.merchantId === mid)
      ) {
        return previousData;
      }
      return undefined;
    },
    queryFn: ({ signal }) =>
      fetchMerchantDashboardSummary({
        merchantId: mid,
        windowValue,
        signal,
      }),
  });
}

export function merchantOrdersInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: { enabled?: boolean; merchantName?: string; phone?: string } = {},
) {
  const mid = merchantId ?? "";
  const trimmedPhone = options.phone?.trim() || "";
  return infiniteQueryOptions<PagedResponse<Order>>({
    queryKey: trimmedPhone
      ? [...merchantQueryKeys.orders(userId, mid), { phone: trimmedPhone }]
      : merchantQueryKeys.orders(userId, mid),
    enabled: (options.enabled ?? true) && Boolean(mid),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantOrdersPage({
        merchantId: mid,
        merchantName: options.merchantName,
        phone: trimmedPhone || undefined,
        cursor: typeof pageParam === "string" ? pageParam : null,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function merchantQuotesInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return infiniteQueryOptions<PagedResponse<Quote>>({
    queryKey: merchantQueryKeys.quotes(userId, mid),
    enabled: enabled && Boolean(mid),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantQuotesPage({
        merchantId: mid,
        cursor: typeof pageParam === "string" ? pageParam : null,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function merchantAfterSalesInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return infiniteQueryOptions<PagedResponse<AfterSalesItem>>({
    queryKey: merchantQueryKeys.afterSales(userId, mid),
    enabled: enabled && Boolean(mid),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantAfterSalesSummaryPage({
        merchantId: mid,
        cursor: typeof pageParam === "string" ? pageParam : null,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function useMerchantDashboardSummaryQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  windowValue: "7d" | "30d",
  enabled = true,
) {
  return useQuery(
    merchantDashboardSummaryQueryOptions(
      userId,
      merchantId,
      windowValue,
      enabled,
    ),
    useAppQueryClient(),
  );
}

export function useMerchantOrdersQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: { enabled?: boolean; merchantName?: string; phone?: string } = {},
) {
  return useInfiniteQuery(
    merchantOrdersInfiniteQueryOptions(userId, merchantId, options),
    useAppQueryClient(),
  );
}

export function useMerchantQuotesQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useInfiniteQuery(
    merchantQuotesInfiniteQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantAfterSalesSummaryQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useInfiniteQuery(
    merchantAfterSalesInfiniteQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}
