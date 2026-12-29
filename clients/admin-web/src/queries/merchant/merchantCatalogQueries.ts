import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import { formatShanghaiDateTime } from "../../domain/dateTime";
import { normalizeSellerType } from "../../domain/merchantEntry";
import { centsToYuan } from "../../domain/money";
import type {
  AssetLineRequestDTO,
  CategoryResponseDTO,
  ClearanceLotResponseDTO,
  CommandPayloads,
  DeliveryMethod,
  EnrichedLISTINGSStaff,
  FulfillmentMode,
  InventoryItemResponseDTO,
  MixedBatchPolicyResponseDTO,
  WholesaleOfferResponseDTO,
} from "../../generated/contracts";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import { api } from "../../services/api";
import { isRecord } from "../../services/apiBoundary";
import { normalizeListingStatus } from "../../services/apiProductMapper";
import { httpClient, type PagedResponse } from "../../services/httpClient";
import type { CategoryOption, Product } from "../../types";
import { useCommandMutation } from "../useCommandMutation";
import { merchantQueryKeys } from "./merchantQueryKeys";
import {
  formatMerchantClientError,
  isAbortSignalError,
  normalizeMerchantInventorySnapshot,
  normalizeMerchantMixedPolicy,
  normalizeMerchantWholesaleDetail,
} from "./merchantQueryNormalizers";
import type {
  BatchMerchantListingFailure,
  BatchMerchantListingResult,
  MerchantClearanceLotRecord,
  MerchantInventorySnapshot,
  MerchantMixedPolicy,
  MerchantWholesaleCatalogPage,
  MerchantWholesaleDetail,
} from "./merchantQueryTypes";

const mapListingStatus = normalizeListingStatus;
const WHOLESALE_ACCENTS = ["mint", "dark", "orange", "purple"] as const;

/* ==========================================================================
   Catalog, Clearance, Inventory & Category Fetchers
   ========================================================================== */

export async function fetchMerchantWholesaleCatalogPage(options: {
  merchantId: string;
  canReadInventory?: boolean;
  fallbackMerchantName?: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<MerchantWholesaleCatalogPage> {
  if (!options.merchantId) {
    return {
      items: [],
      details: {},
      inventoryKnownIds: [],
      nextCursor: null,
    };
  }
  const canReadInv = options.canReadInventory !== false;
  const page = await httpClient.queryPage<EnrichedLISTINGSStaff>({
    view: "listings",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    enrich: true,
    cursor: options.cursor ?? null,
    signal: options.signal,
    extraParams: { scene: "WHOLESALE" },
  });

  const details: Record<string, MerchantWholesaleDetail> = {};
  const knownSet = new Set<string>();
  const items: Product[] = [];

  page.items.forEach((listing, index) => {
    if (String(listing?.scene ?? "").toUpperCase() !== "WHOLESALE") return;
    const rawDetail = listing?._detail;
    if (!rawDetail) return;
    const detail = normalizeMerchantWholesaleDetail(
      rawDetail as WholesaleOfferResponseDTO,
    );
    const offerId = detail.id || String(listing.targetId ?? listing.id ?? "");
    if (offerId) details[offerId] = detail;

    const rawInv = canReadInv ? (listing?._inventory ?? null) : null;
    const hasInv = rawInv != null;
    const onHand = hasInv ? Number(rawInv.onHand ?? 0) : 0;
    const reserved = hasInv ? Number(rawInv.reserved ?? 0) : 0;
    const sold = hasInv ? Number(rawInv.sold ?? 0) : 0;
    const availableStock = hasInv ? Math.max(0, onHand - reserved) : 0;
    const targetId = String(listing.targetId ?? offerId);
    if (hasInv) {
      knownSet.add(targetId);
      if (offerId) knownSet.add(offerId);
    }

    const tiers = detail.tiers.map((t) => ({
      threshold: t.threshold,
      unitPrice: centsToYuan(t.unitPriceCents),
    }));
    const priceYuan =
      tiers[tiers.length - 1]?.unitPrice ?? tiers[0]?.unitPrice ?? 0;
    const specsText = Object.entries(detail.specs)
      .map(([k, v]) => `${k}：${v}`)
      .join(" · ");
    const listingId = String(listing.id ?? targetId);
    const listingState = mapListingStatus(listing.state);
    const merchantActive = listing?._merchantActive !== false;
    const firstImage = detail.images[0] ?? "";
    const imageUrl =
      firstImage && listingId && listingState === "PUBLISHED" && merchantActive
        ? api.publicMediaUrl(listingId, firstImage)
        : firstImage
          ? api.getCachedEvidenceUrl(firstImage)
          : undefined;
    const detailUpdatedAt = isRecord(rawDetail)
      ? rawDetail.updatedAt
      : undefined;
    const rawUpdated = String(listing.publishedAt ?? detailUpdatedAt ?? "");
    const sellerType = normalizeSellerType(listing?._sellerType);

    items.push({
      id: targetId,
      listingId,
      stockId: String(listing.stockId ?? targetId),
      offerId,
      offerVersion: detail.version,
      listingVersion: Number(listing.version ?? 0),
      contentVersion: detail.version,
      inventoryVersion: hasInv ? Number(rawInv.version ?? 0) : 0,
      title: detail.title || "待补充商品标题",
      mode: "wholesale",
      status: listingState,
      merchantId: String(listing.merchantId ?? options.merchantId),
      merchantName:
        String(listing?._merchantName || "") ||
        options.fallbackMerchantName ||
        "当前商家",
      sellerType,
      category: detail.category || "GENERAL",
      price: priceYuan,
      stock: availableStock,
      sold,
      updatedAt: formatShanghaiDateTime(rawUpdated) || "刚刚更新",
      cover: (detail.title || "品").trim().slice(0, 1) || "品",
      accent: WHOLESALE_ACCENTS[index % WHOLESALE_ACCENTS.length],
      imageUrl,
      evidenceId: firstImage || undefined,
      minOrderQty: detail.minOrderQty,
      purchaseStep: detail.purchaseStep,
      skuCount: 1,
      skuCode: detail.skuCode,
      specs: specsText,
      unit: detail.unit,
      tiers,
      quoteStatus:
        listingState === "REJECTED"
          ? "ABNORMAL"
          : listingState === "PENDING_REVIEW"
            ? "PENDING"
            : "NORMAL",
      stockSource:
        detail.fulfillmentMode === "SUPPLIER_DROPSHIP" ? "DROPSHIP" : "SELF",
      fulfillmentMode: detail.fulfillmentMode,
      supplierId: detail.supplierId || undefined,
      supplierSkuCode: detail.supplierSkuCode || undefined,
      supplierCostCents: detail.supplierCostCents ?? undefined,
      deliveryMethods: detail.deliveryMethods,
      deliveryFeeCents: detail.deliveryFeeCents,
      description: detail.description || undefined,
      images: detail.images,
      reason: String(listing.reviewReason ?? "") || undefined,
    });
  });

  return {
    items,
    details,
    inventoryKnownIds: Array.from(knownSet),
    nextCursor: page.nextCursor ?? null,
  };
}

export function flattenMerchantWholesalePages(
  pages: ReadonlyArray<MerchantWholesaleCatalogPage> | undefined,
): {
  items: Product[];
  details: Map<string, MerchantWholesaleDetail>;
  inventoryKnownIds: Set<string>;
} {
  const items: Product[] = [];
  const seenIds = new Set<string>();
  const details = new Map<string, MerchantWholesaleDetail>();
  const inventoryKnownIds = new Set<string>();

  if (!pages) {
    return { items, details, inventoryKnownIds };
  }
  for (const page of pages) {
    for (const item of page.items) {
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        items.push(item);
      }
    }
    for (const [k, v] of Object.entries(page.details)) {
      details.set(k, v);
    }
    for (const id of page.inventoryKnownIds) {
      inventoryKnownIds.add(id);
    }
  }
  return { items, details, inventoryKnownIds };
}

export async function fetchMerchantOfferDetail(
  offerId: string,
  signal?: AbortSignal,
): Promise<MerchantWholesaleDetail | null> {
  if (!offerId) return null;
  const raw = await httpClient.request<WholesaleOfferResponseDTO>(
    `/api/resources/offers/${encodeURIComponent(offerId)}`,
    { signal },
    { surface: "merchant" },
  );
  return raw ? normalizeMerchantWholesaleDetail(raw) : null;
}

export async function fetchMerchantMixedPolicies(
  merchantId: string,
  signal?: AbortSignal,
): Promise<MerchantMixedPolicy[]> {
  if (!merchantId) return [];
  const page = await httpClient.queryPage<MixedBatchPolicyResponseDTO>({
    view: "mixed",
    scope: "merchant",
    surface: "merchant",
    merchantId,
    signal,
  });
  return page.items.map((raw) => normalizeMerchantMixedPolicy(raw, merchantId));
}

export async function fetchMerchantClearanceLotsPage(options: {
  merchantId: string;
  canReadInventory?: boolean;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<MerchantClearanceLotRecord>> {
  if (!options.merchantId) {
    return { items: [], nextCursor: null };
  }
  const canReadInventory = options.canReadInventory !== false;
  const page = await httpClient.queryPage<EnrichedLISTINGSStaff>({
    view: "listings",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    enrich: true,
    extraParams: { scene: "CLEARANCE" },
    cursor: options.cursor ?? null,
    signal: options.signal,
  });

  const items: MerchantClearanceLotRecord[] = [];
  for (const listing of page.items) {
    if (String(listing?.scene ?? "").toUpperCase() !== "CLEARANCE") continue;
    const lot = listing?._detail as
      | ClearanceLotResponseDTO
      | null
      | undefined;
    if (!lot) continue;
    const targetId = String(listing.targetId ?? listing.id ?? "");
    const stockId = String(listing.stockId ?? targetId);
    const inventory = canReadInventory ? (listing?._inventory ?? null) : null;
    const hasInventory = canReadInventory && inventory != null;
    const saleMode: "PIECE" | "TAKE_ALL" =
      lot.saleMode === "TAKE_ALL" ? "TAKE_ALL" : "PIECE";
    const hasReserved =
      listing._hasReserved === true ||
      (hasInventory && Number(inventory.reserved ?? 0) > 0);
    const soldTakeAll =
      listing._soldTakeAll === true ||
      (hasInventory && saleMode === "TAKE_ALL" && Number(inventory.sold ?? 0) > 0);
    const assets: AssetLineRequestDTO[] = Array.isArray(lot.assets)
      ? lot.assets.map((asset) => ({
          assetRef: String(asset.assetRef ?? ""),
          name: String(asset.name ?? ""),
          quantity: Number(asset.quantity ?? 1),
          unit: String(asset.unit ?? "件"),
        }))
      : [];
    const fulfillmentMode: FulfillmentMode =
      lot.fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? "SUPPLIER_DROPSHIP"
        : "COMPANY_WAREHOUSE";
    const merchantActive = listing?._merchantActive !== false;
    const imgs = Array.isArray(lot.disclosure?.images)
      ? lot.disclosure.images.map(String)
      : [];
    const firstImg = imgs[0] ?? "";
    const lid = String(listing.id ?? "");
    const notExp =
      !lot.expiresAt || new Date(String(lot.expiresAt)).getTime() > Date.now();
    const imageUrl = !firstImg
      ? undefined
      : lid && String(listing.state) === "PUBLISHED" && merchantActive && notExp
        ? api.publicMediaUrl(lid, firstImg)
        : api.getCachedEvidenceUrl(firstImg);

    items.push({
      lotId: String(lot.id ?? targetId),
      listingId: String(listing.id ?? targetId),
      stockId,
      merchantId: String(lot.merchantId ?? options.merchantId),
      title: String(lot.title ?? ""),
      category: String(lot.category ?? ""),
      saleMode,
      assets,
      unitOrLotPriceCents: Number(lot.unitOrLotPriceCents ?? 0),
      negotiable: Boolean(lot.negotiable),
      disclosure: {
        condition: String(lot.disclosure?.condition ?? "OTHER"),
        defects: String(lot.disclosure?.defects ?? ""),
        manufactureYear:
          lot.disclosure?.manufactureYear == null
            ? null
            : Number(lot.disclosure.manufactureYear),
        publicLocation: String(lot.disclosure?.publicLocation ?? ""),
        images: imgs,
        handoverTerms: String(lot.disclosure?.handoverTerms ?? ""),
        afterSalesTerms: String(lot.disclosure?.afterSalesTerms ?? ""),
        policyVersion: String(lot.disclosure?.policyVersion ?? "vNext-D"),
        ownershipDeclaration:
          lot.disclosure?.ownershipDeclaration == null
            ? null
            : String(lot.disclosure.ownershipDeclaration),
      },
      deliveryMethods: Array.isArray(lot.deliveryMethods)
        ? lot.deliveryMethods.filter(
            (m: unknown): m is DeliveryMethod => m === "SHIP" || m === "PICKUP",
          )
        : [],
      deliveryFeeCents: Number(lot.deliveryFeeCents ?? 0),
      expiresAt: String(lot.expiresAt ?? ""),
      fulfillmentMode,
      supplierId: String(lot.supplierId ?? ""),
      supplierSkuCode: String(lot.supplierSkuCode ?? ""),
      supplierCostCents:
        lot.supplierCostCents == null ? null : Number(lot.supplierCostCents),
      baseUnit: lot.baseUnit ? String(lot.baseUnit) : undefined,
      unitsPerPackage:
        lot.unitsPerPackage != null ? Number(lot.unitsPerPackage) : 1,
      lotVersion: Number(lot.version ?? 0),
      listingState: mapListingStatus(listing.state),
      effectiveState:
        listing._effectiveState === "EXPIRED"
          ? "EXPIRED"
          : mapListingStatus(listing._effectiveState ?? listing.state),
      expired: listing._expired === true,
      listingVersion: Number(listing.version ?? 0),
      reviewReason: String(listing.reviewReason ?? ""),
      publishedAt: listing.publishedAt ? String(listing.publishedAt) : null,
      hasInventory,
      hasReserved,
      soldTakeAll,
      onHand: hasInventory ? Number(inventory.onHand ?? 0) : 0,
      reserved: hasInventory ? Number(inventory.reserved ?? 0) : 0,
      sold: hasInventory ? Number(inventory.sold ?? 0) : 0,
      refundRestockQuota: hasInventory
        ? Number(inventory.refundRestockQuota ?? 0)
        : undefined,
      inventoryVersion: hasInventory ? Number(inventory.version ?? 0) : 0,
      imageUrl,
    });
  }
  return { items, nextCursor: page.nextCursor ?? null };
}

export function flattenMerchantClearancePages(
  pages?: ReadonlyArray<PagedResponse<MerchantClearanceLotRecord>>,
): MerchantClearanceLotRecord[] {
  if (!pages?.length) return [];
  const seen = new Set<string>();
  const merged: MerchantClearanceLotRecord[] = [];
  for (const page of pages) {
    for (const item of page.items) {
      const key = item.listingId || item.lotId;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(item);
      }
    }
  }
  return merged;
}

export async function fetchMerchantClearanceDetail(
  lotId: string,
  signal?: AbortSignal,
): Promise<ClearanceLotResponseDTO | null> {
  if (!lotId) return null;
  try {
    return await httpClient.request<ClearanceLotResponseDTO>(
      `/api/resources/lots/${encodeURIComponent(lotId)}`,
      { signal },
      { surface: "merchant" },
    );
  } catch (cause) {
    if (isAbortSignalError(cause)) throw cause;
    return null;
  }
}

export async function fetchMerchantInventoryItem(
  stockId: string,
  signal?: AbortSignal,
): Promise<MerchantInventorySnapshot> {
  const raw = await httpClient.request<InventoryItemResponseDTO>(
    `/api/resources/inventory/${encodeURIComponent(stockId)}`,
    { signal },
    { surface: "merchant" },
  );
  return normalizeMerchantInventorySnapshot(raw, stockId);
}

export async function fetchMerchantSceneCategories(
  scene: "WHOLESALE" | "CLEARANCE",
  signal?: AbortSignal,
): Promise<CategoryOption[]> {
  try {
    const items = await httpClient.request<
      Array<CategoryResponseDTO & Pick<CategoryOption, "scenes">>
    >(
      `/api/categories?scene=${encodeURIComponent(scene)}`,
      { signal },
      { surface: "merchant" },
    );
    return items.filter((item) => item.enabled !== false);
  } catch (cause) {
    if (isAbortSignalError(cause)) throw cause;
    return [];
  }
}

export async function fetchAllEnabledCategories(
  signal?: AbortSignal,
): Promise<CategoryOption[]> {
  try {
    const items = await httpClient.request<
      Array<CategoryResponseDTO & Pick<CategoryOption, "scenes">>
    >("/api/categories", { signal }, { surface: "merchant" });
    return items.filter((item) => item.enabled !== false);
  } catch (cause) {
    if (isAbortSignalError(cause)) throw cause;
    return [];
  }
}

/* ==========================================================================
   Catalog Query Options & Hooks
   ========================================================================== */

export function merchantWholesaleCatalogInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: {
    enabled?: boolean;
    canReadInventory?: boolean;
    fallbackMerchantName?: string;
  } = {},
) {
  const mid = merchantId ?? "";
  const canReadInventory = options.canReadInventory ?? true;
  return infiniteQueryOptions<MerchantWholesaleCatalogPage>({
    queryKey: merchantQueryKeys.wholesaleCatalog(userId, mid, canReadInventory),
    enabled: (options.enabled ?? true) && Boolean(mid),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantWholesaleCatalogPage({
        merchantId: mid,
        canReadInventory,
        fallbackMerchantName: options.fallbackMerchantName,
        cursor: typeof pageParam === "string" ? pageParam : null,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function merchantOfferDetailQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  offerId: string,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<MerchantWholesaleDetail | null>({
    queryKey: merchantQueryKeys.wholesaleDetail(userId, mid, offerId),
    enabled: enabled && Boolean(mid) && Boolean(offerId),
    queryFn: ({ signal }) => fetchMerchantOfferDetail(offerId, signal),
  });
}

export function merchantMixedPoliciesQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<MerchantMixedPolicy[]>({
    queryKey: merchantQueryKeys.mixedPolicies(userId, mid),
    enabled: enabled && Boolean(mid),
    queryFn: ({ signal }) => fetchMerchantMixedPolicies(mid, signal),
  });
}

export function merchantClearanceLotsInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: {
    enabled?: boolean;
    canReadInventory?: boolean;
  } = {},
) {
  const mid = merchantId ?? "";
  const canReadInventory = options.canReadInventory ?? true;
  return infiniteQueryOptions<PagedResponse<MerchantClearanceLotRecord>>({
    queryKey: merchantQueryKeys.clearanceLots(userId, mid, canReadInventory),
    enabled: (options.enabled ?? true) && Boolean(mid),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantClearanceLotsPage({
        merchantId: mid,
        canReadInventory,
        cursor: typeof pageParam === "string" ? pageParam : null,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function merchantClearanceDetailQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  lotId: string,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<ClearanceLotResponseDTO | null>({
    queryKey: merchantQueryKeys.clearanceDetail(userId, mid, lotId),
    enabled: enabled && Boolean(mid) && Boolean(lotId),
    queryFn: ({ signal }) => fetchMerchantClearanceDetail(lotId, signal),
  });
}

export function merchantInventoryItemQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  stockId: string,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<MerchantInventorySnapshot>({
    queryKey: merchantQueryKeys.inventoryItem(userId, mid, stockId),
    enabled: enabled && Boolean(stockId),
    queryFn: ({ signal }) => fetchMerchantInventoryItem(stockId, signal),
  });
}

export function merchantSceneCategoriesQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  scene: "WHOLESALE" | "CLEARANCE",
  enabled = true,
) {
  return queryOptions<CategoryOption[]>({
    queryKey: merchantQueryKeys.sceneCategories(userId, merchantId, scene),
    enabled,
    staleTime: 60_000,
    queryFn: ({ signal }) => fetchMerchantSceneCategories(scene, signal),
  });
}

export function merchantAllCategoriesQueryOptions(
  userId?: string | null,
  enabled = true,
) {
  return queryOptions<CategoryOption[]>({
    queryKey: merchantQueryKeys.allCategories(userId),
    enabled,
    staleTime: 60_000,
    queryFn: ({ signal }) => fetchAllEnabledCategories(signal),
  });
}

export function useMerchantWholesaleCatalogQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: {
    enabled?: boolean;
    canReadInventory?: boolean;
    fallbackMerchantName?: string;
  } = {},
) {
  return useInfiniteQuery(
    merchantWholesaleCatalogInfiniteQueryOptions(userId, merchantId, options),
    useAppQueryClient(),
  );
}

export function useMerchantOfferDetailQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  offerId: string,
  enabled = true,
) {
  return useQuery(
    merchantOfferDetailQueryOptions(userId, merchantId, offerId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantMixedPoliciesQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useQuery(
    merchantMixedPoliciesQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantClearanceLotsQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: { enabled?: boolean; canReadInventory?: boolean } = {},
) {
  return useInfiniteQuery(
    merchantClearanceLotsInfiniteQueryOptions(userId, merchantId, options),
    useAppQueryClient(),
  );
}

export function useMerchantInventoryItemQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  stockId: string,
  enabled = true,
) {
  return useQuery(
    merchantInventoryItemQueryOptions(userId, merchantId, stockId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantSceneCategoriesQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  scene: "WHOLESALE" | "CLEARANCE",
  enabled = true,
) {
  return useQuery(
    merchantSceneCategoriesQueryOptions(userId, merchantId, scene, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantAllCategoriesQuery(
  userId?: string | null,
  enabled = true,
) {
  return useQuery(
    merchantAllCategoriesQueryOptions(userId, enabled),
    useAppQueryClient(),
  );
}

/* ==========================================================================
   Catalog, Clearance & Inventory Mutations
   ========================================================================== */

export function useCreateWholesaleOfferMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    {
      payload: CommandPayloads["wholesale.create"];
      idempotencyKey?: string;
    },
    WholesaleOfferResponseDTO
  >({
    mutationFn: ({ payload, idempotencyKey }) =>
      httpClient.command("wholesale.create", payload, {
        surface: "merchant",
        idempotencyKey,
      }),
    invalidateKeys: [
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useRepriceWholesaleOfferMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "wholesale.reprice",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.wholesaleDetailPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useReviseWholesaleOfferMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    {
      /**
       * 已由后端 `wholesale.revise` 单事务原子处理在售自动下架，保留可选字段仅用于调用签名向后兼容。
       */
      autoSuspendListingId?: string;
      payload: CommandPayloads["wholesale.revise"];
    },
    MerchantWholesaleDetail
  >({
    mutationFn: async ({ payload }) => {
      const raw = await httpClient.command("wholesale.revise", payload, {
        surface: "merchant",
      });
      return normalizeMerchantWholesaleDetail(raw);
    },
    invalidateKeys: [
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.wholesaleDetailPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useCreateMixedBatchPolicyMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    CommandPayloads["wholesale.mixed"],
    MerchantMixedPolicy
  >({
    mutationFn: async (payload) => {
      const raw = await httpClient.command("wholesale.mixed", payload, {
        surface: "merchant",
      });
      return normalizeMerchantMixedPolicy(raw, payload.merchantId);
    },
    invalidateKeys: [
      merchantQueryKeys.mixedPoliciesPrefix(userId, merchantId),
    ],
  });
}

export function useCreateClearanceLotMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "clearance.create",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useReviseClearanceLotMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "clearance.revise",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
      merchantQueryKeys.clearanceDetailPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useAdjustMerchantInventoryMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    CommandPayloads["inventory.adjust"],
    MerchantInventorySnapshot
  >({
    mutationFn: async (payload) => {
      const raw = await httpClient.command("inventory.adjust", payload, {
        surface: "merchant",
      });
      return normalizeMerchantInventorySnapshot(raw, payload.stockId);
    },
    invalidateKeys: [
      merchantQueryKeys.inventoryPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useSuspendMerchantListingMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "listing.suspend",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useResubmitMerchantListingMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "listing.resubmit",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useArchiveMerchantListingMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "listing.archive",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useBatchMerchantListingMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    {
      action: "suspend" | "resubmit";
      listingIds: readonly string[];
      reason?: string;
    },
    BatchMerchantListingResult
  >({
    mutationFn: async ({ action, listingIds, reason }) => {
      const succeededListingIds: string[] = [];
      const failedItems: BatchMerchantListingFailure[] = [];
      for (const listingId of listingIds) {
        try {
          if (action === "suspend") {
            await httpClient.command(
              "listing.suspend",
              { listingId, reason: reason ?? "工作台下架" },
              { surface: "merchant" },
            );
          } else {
            await httpClient.command(
              "listing.resubmit",
              { listingId },
              { surface: "merchant" },
            );
          }
          succeededListingIds.push(listingId);
        } catch (cause) {
          failedItems.push({
            listingId,
            reason: formatMerchantClientError(
              cause,
              action === "suspend" ? "下架商品失败" : "重新提审失败",
            ),
          });
        }
      }
      return {
        succeededCount: succeededListingIds.length,
        failedCount: failedItems.length,
        succeededListingIds,
        failedItems,
      };
    },
    invalidateKeys: (result) =>
      result.succeededCount > 0
        ? [
            merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
            merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
            merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
            merchantQueryKeys.dashboardPrefix(userId, merchantId),
          ]
        : [],
  });
}
