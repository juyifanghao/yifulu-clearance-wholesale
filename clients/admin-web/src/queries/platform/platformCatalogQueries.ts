import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
  CatalogItemResponseDTO,
  CategoryResponseDTO,
  ClearanceLotResponseDTO,
  CommandPayloads,
  EnrichedLISTINGSStaff,
  InventoryItemResponseDTO,
  WholesaleOfferResponseDTO,
} from "../../generated/contracts";
import { centsToYuan } from "../../domain/money";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import {
  applyAdjustedInventoryToProduct,
  applyListingStatusToProduct,
  mapCategoryOption,
  mapResolvedListingProduct,
} from "../../services/apiProductMapper";
import { httpClient, type ClientSurface, type PagedResponse } from "../../services/httpClient";
import type { CategoryOption, MarketScene, Merchant, Product, ProductStatus } from "../../types";
import { registerCategoryLabels } from "../../utils/format";
import { isForbiddenQueryError } from "../financeQueries";
import { queryKeys } from "../queryKeys";
import { useCommandMutation } from "../useCommandMutation";
import { platformQueryKeys, type PlatformMutationCallbacks } from "./platformDashboardQueries";
import { resolveMerchantLookupMaps } from "./platformMerchantsQueries";

export interface ScopedProductsFetchOptions {
  scope: "platform" | "merchant";
  merchantId?: string;
  scene?: MarketScene;
  fallbackMerchantName?: string;
  merchants?: readonly Merchant[];
  canReadInventory?: boolean;
  cursor?: string | null;
  signal?: AbortSignal;
}

export async function fetchScopedProductsPage(
  options: ScopedProductsFetchOptions,
): Promise<PagedResponse<Product>> {
  const {
    scope,
    merchantId,
    scene,
    fallbackMerchantName,
    merchants = [],
    canReadInventory = true,
    cursor,
    signal,
  } = options;
  const page = await httpClient.queryPage<EnrichedLISTINGSStaff>({
    view: "listings",
    scope,
    surface: scope,
    merchantId,
    enrich: true,
    cursor: cursor ?? null,
    extraParams: scene ? { scene } : undefined,
    signal,
  });

  const seededMerchants: readonly Merchant[] =
    merchantId &&
    fallbackMerchantName &&
    !merchants.some((item) => item.id === merchantId)
      ? [
          ...merchants,
          {
            id: merchantId,
            name: fallbackMerchantName,
            owner: "",
            category: "",
            status: "ACTIVE",
            products: 0,
            paidAmount: 0,
            joinedAt: "",
            logo: fallbackMerchantName.slice(0, 1) || "商",
          },
        ]
      : merchants;

  const unlabeledMerchantIds = page.items
    .filter((it) => !("_merchantName" in it) || !it._merchantName)
    .map((it) => it.merchantId ?? "");
  const { names, activeFlags, sellerTypes } = await resolveMerchantLookupMaps({
    merchants: seededMerchants, unlabeledMerchantIds, surface: scope, signal,
  });

  const mapped = await Promise.all(
    page.items.map(async (listing, index) => {
      let detail: ClearanceLotResponseDTO | WholesaleOfferResponseDTO | null | undefined;
      let inventory: InventoryItemResponseDTO | null | undefined;
      if ("_detail" in listing) {
        detail = listing._detail;
        inventory = canReadInventory ? listing._inventory : null;
      } else {
        const kind = listing.scene === "WHOLESALE" ? "offers" : "lots";
        const targetId = listing.targetId ?? "";
        const stockId = listing.stockId ?? targetId;
        const detailUrl = `/api/resources/${kind}/${encodeURIComponent(targetId)}`;
        const stockUrl = `/api/resources/inventory/${encodeURIComponent(stockId)}`;
        [detail, inventory] = await Promise.all([
          httpClient
            .request<ClearanceLotResponseDTO | WholesaleOfferResponseDTO>(
              detailUrl, { signal }, { surface: scope },
            )
            .catch(() => undefined),
          canReadInventory
            ? httpClient
                .request<InventoryItemResponseDTO>(stockUrl, { signal }, { surface: scope })
                .catch(() => undefined)
            : Promise.resolve(undefined),
        ]);
      }
      if (!detail) return null;
      return mapResolvedListingProduct({
        listing, detail, inventory, index, canReadInventory, names, activeFlags, sellerTypes,
      });
    }),
  );

  return {
    items: mapped.filter((item): item is Product => item !== null),
    nextCursor: page.nextCursor ?? null,
  };
}

export async function fetchAllPlatformCategories(signal?: AbortSignal): Promise<CategoryOption[]> {
  const [publicItems, persistedPage] = await Promise.all([
    httpClient.request<Array<CategoryResponseDTO & Pick<CategoryOption, "scenes">>>(
      "/api/categories", { signal }, { surface: "platform" },
    ),
    httpClient
      .queryPage<CategoryResponseDTO>({
        view: "categories", scope: "platform", surface: "platform", signal,
      })
      .catch((cause) => {
        if (isForbiddenQueryError(cause)) {
          return { items: [] as CategoryResponseDTO[], nextCursor: null };
        }
        throw cause;
      }),
  ]);

  const byCode = new Map<string, CategoryOption>();
  for (const item of publicItems) {
    const fallback = {
      name: item.name,
      scenes: ["CLEARANCE", "WHOLESALE"] as CategoryOption["scenes"],
      enabled: true,
    };
    byCode.set(item.code, mapCategoryOption(item.code, item, fallback));
  }
  for (const raw of persistedPage.items) {
    const code = raw.code ?? "";
    if (!code) continue;
    byCode.set(code, mapCategoryOption(code, raw, { scenes: [], enabled: false }));
  }
  const sorted = Array.from(byCode.values()).sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.code.localeCompare(b.code),
  );
  registerCategoryLabels(sorted);
  return sorted;
}

export interface QuickSearchCatalogHit {
  id: string;
  mode: "clearance" | "wholesale";
  title: string;
  category: string;
  merchantName: string;
  price: number;
}

/** 通过后端 `/api/catalog` 全文索引检索跨分页在售商品，供顶栏快捷搜索补全首屏外结果。 */
export async function searchPublishedCatalogQuickHits(options: {
  keyword: string;
  surface: ClientSurface;
  merchantId?: string;
  scene?: MarketScene;
  signal?: AbortSignal;
}): Promise<QuickSearchCatalogHit[]> {
  const keyword = options.keyword.trim();
  if (!keyword) return [];
  const params = new URLSearchParams({ q: keyword });
  if (options.merchantId) params.set("merchantId", options.merchantId);
  if (options.scene) params.set("scene", options.scene);
  const page = await httpClient.request<PagedResponse<CatalogItemResponseDTO>>(
    `/api/catalog?${params.toString()}`,
    { signal: options.signal },
    { surface: options.surface },
  );
  const items = Array.isArray(page?.items) ? page.items : [];
  return items.slice(0, 8).map((item) => ({
    id: item.id,
    mode: item.scene === "CLEARANCE" ? "clearance" : "wholesale",
    title: item.title,
    category: item.category ?? "GENERAL",
    merchantName: item.merchantName || "在售商家",
    price: centsToYuan(item.priceCents ?? item.lowestUnitPriceCents ?? 0),
  }));
}

function useScopedProductsInfiniteQuery(
  queryKey: readonly unknown[],
  enabled: boolean,
  fetchOptions: Omit<ScopedProductsFetchOptions, "cursor" | "signal">,
) {
  return useInfiniteQuery<PagedResponse<Product>>(
    {
      queryKey,
      enabled,
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        fetchScopedProductsPage({
          ...fetchOptions,
          cursor: typeof pageParam === "string" ? pageParam : null,
          signal,
        }),
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    },
    useAppQueryClient(),
  );
}

export function usePlatformProductsQuery(
  userId: string | null | undefined,
  options: {
    enabled?: boolean;
    canReadInventory?: boolean;
    scene?: MarketScene;
    merchants?: readonly Merchant[];
  } = {},
) {
  const { enabled = true, canReadInventory = true, scene, merchants = [] } = options;
  return useScopedProductsInfiniteQuery(
    platformQueryKeys.products(userId, canReadInventory, scene),
    enabled,
    { scope: "platform", scene, merchants, canReadInventory },
  );
}

export interface PlatformInventoryQueryOptions {
  enabled?: boolean;
  scope?: "platform" | "merchant";
  merchantId?: string;
  fallbackMerchantName?: string;
  canReadInventory?: boolean;
  merchants?: readonly Merchant[];
}

export function usePlatformInventoryQuery(
  userId: string | null | undefined,
  options: PlatformInventoryQueryOptions = {},
) {
  const {
    enabled = true,
    scope = "platform",
    merchantId,
    fallbackMerchantName,
    canReadInventory = true,
    merchants = [],
  } = options;
  return useScopedProductsInfiniteQuery(
    platformQueryKeys.inventory(userId, { scope, merchantId, canReadInventory }),
    enabled && (scope === "platform" || Boolean(merchantId)),
    {
      scope,
      merchantId: scope === "merchant" ? merchantId : undefined,
      fallbackMerchantName,
      merchants,
      canReadInventory,
    },
  );
}

export function usePlatformCategoriesQuery(userId: string | null | undefined, enabled = true) {
  return useQuery<CategoryOption[]>(
    {
      queryKey: platformQueryKeys.categories(userId),
      enabled,
      staleTime: 60_000,
      queryFn: ({ signal }) => fetchAllPlatformCategories(signal),
    },
    useAppQueryClient(),
  );
}

const listingModerationInvalidateKeys = (userId?: string | null) => [
  platformQueryKeys.productsPrefix(userId),
  platformQueryKeys.inventoryPrefix(userId),
  platformQueryKeys.dashboardPrefix(userId),
  platformQueryKeys.auditLogsPrefix(userId),
];

async function executeListingStatusUpdate(
  product: Product,
  status: Extract<ProductStatus, "PUBLISHED" | "REJECTED" | "SUSPENDED">,
  reason?: string,
  surface: ClientSurface = "platform",
): Promise<Product> {
  if (!product.listingId) throw new Error("商品缺少审核标识，请刷新后重试");
  const trimmedReason = reason?.trim() ?? "";
  if (status === "REJECTED" && !trimmedReason) throw new Error("请填写商品审核驳回原因");
  if (status === "SUSPENDED") {
    const suspendReason = trimmedReason || "工作台下架";
    await httpClient.command("listing.suspend", { listingId: product.listingId, reason: suspendReason }, { surface });
    return applyListingStatusToProduct(product, "SUSPENDED", suspendReason);
  }
  const approve = status === "PUBLISHED";
  const resolvedReason = approve ? trimmedReason || "工作台审核通过" : trimmedReason;
  const payload = {
    listingId: product.listingId,
    approve,
    expectedContentVersion: product.contentVersion ?? 0,
    reason: resolvedReason,
  };
  await httpClient.command("listing.review", payload, { surface });
  return applyListingStatusToProduct(product, status, resolvedReason);
}

export interface ModerateListingVariables {
  product: Product;
  status: Extract<ProductStatus, "PUBLISHED" | "REJECTED" | "SUSPENDED">;
  reason?: string;
  surface?: ClientSurface;
}

export function useModerateListingMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<Product, ModerateListingVariables>,
) {
  return useCommandMutation<ModerateListingVariables, Product>({
    mutationFn: ({ product, status, reason, surface = "platform" }) =>
      executeListingStatusUpdate(product, status, reason, surface),
    invalidateKeys: listingModerationInvalidateKeys(userId),
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

export interface BatchModerateListingsVariables {
  products: readonly Product[];
  status: Extract<ProductStatus, "PUBLISHED" | "SUSPENDED">;
  reason?: string;
  surface?: ClientSurface;
}

export interface BatchModerateListingsResult {
  ok: number;
  failed: number;
  updatedProducts: Product[];
}

export function useBatchModerateListingsMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<BatchModerateListingsResult, BatchModerateListingsVariables>,
) {
  return useCommandMutation<BatchModerateListingsVariables, BatchModerateListingsResult>({
    mutationFn: async ({ products, status, reason, surface = "platform" }) => {
      let ok = 0;
      let failed = 0;
      const updatedProducts: Product[] = [];
      for (const item of products) {
        try {
          updatedProducts.push(await executeListingStatusUpdate(item, status, reason, surface));
          ok += 1;
        } catch {
          failed += 1;
        }
      }
      return { ok, failed, updatedProducts };
    },
    invalidateKeys: listingModerationInvalidateKeys(userId),
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

export function useSaveCategoryMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<CategoryOption, CommandPayloads["category.save"]>,
) {
  return useCommandMutation<CommandPayloads["category.save"], CategoryOption>({
    mutationFn: async (payload) => {
      const raw = await httpClient.command(
        "category.save", payload, { surface: "platform" },
      );
      const saved = mapCategoryOption(raw.code || payload.code, raw, payload);
      registerCategoryLabels([saved]);
      return saved;
    },
    invalidateKeys: [
      platformQueryKeys.categoriesPrefix(userId),
      platformQueryKeys.productsPrefix(userId),
      platformQueryKeys.auditLogsPrefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

export interface AdjustInventoryVariables {
  product: Product;
  signedDelta: number;
  reason: string;
  scope?: "platform" | "merchant";
  merchantId?: string;
}

export function useAdjustInventoryMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<Product, AdjustInventoryVariables>,
) {
  return useCommandMutation<AdjustInventoryVariables, Product>({
    mutationFn: async ({ product, signedDelta, reason, scope = "platform" }) => {
      const trimmed = reason.trim();
      if (!trimmed) throw new Error("请填写库存盘点或调整原因");
      if (!Number.isInteger(signedDelta) || signedDelta === 0) {
        throw new Error("调整数量需为非零整数");
      }
      const payload = {
        stockId: product.stockId ?? product.id,
        delta: signedDelta,
        expectedVersion: product.inventoryVersion ?? 0,
        reason: trimmed,
      };
      const raw = await httpClient.command(
        "inventory.adjust", payload, { surface: scope },
      );
      return applyAdjustedInventoryToProduct(product, signedDelta, raw);
    },
    invalidateKeys: (_res, vars) => {
      const targetScope = vars.scope ?? "platform";
      const targetMerchantId = vars.merchantId ?? vars.product.merchantId;
      const keys = [
        platformQueryKeys.inventoryPrefix(userId, targetScope, targetMerchantId),
        platformQueryKeys.productsPrefix(userId),
        platformQueryKeys.dashboardPrefix(userId),
        platformQueryKeys.auditLogsPrefix(userId),
      ];
      if (targetScope === "merchant" && targetMerchantId) {
        keys.push(
          queryKeys.merchant.resourcePrefix(userId, targetMerchantId, "dashboard"),
          queryKeys.merchant.resourcePrefix(userId, targetMerchantId, "wholesaleCatalog"),
          queryKeys.merchant.resourcePrefix(userId, targetMerchantId, "clearanceLots"),
          queryKeys.merchant.resourcePrefix(userId, targetMerchantId, "inventoryItem"),
        );
      } else {
        keys.push(
          queryKeys.merchant.resourcePrefix(userId, targetMerchantId ?? "", "inventoryItem"),
        );
      }
      return keys;
    },
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}
