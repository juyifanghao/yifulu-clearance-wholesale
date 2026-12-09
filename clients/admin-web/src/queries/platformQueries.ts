import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { isOrderPaidActive } from "../domain/orderModel";
import {
  normalizeRoleBindingItem,
  type RoleBindingMemberItem,
} from "../domain/permissionMembers";
import type {
  CommandName,
  CommandPayloads,
  CommandResponsesAfterSalesCase,
  CommandResponsesCategory,
  CommandResponsesClearanceLot,
  CommandResponsesInventoryItem,
  CommandResponsesMerchant,
  CommandResponsesRoleDefinition,
  CommandResponsesShipment,
  CommandResponsesWholesaleOffer,
  EnrichedAFTER_SALESStaff,
  EnrichedLISTINGSStaff,
  EnrichedMERCHANTSStaff,
  EnrichedQUOTESStaff,
  EnrichedROLE_BINDINGSStaff,
  FinanceOrderResponseDTO,
  ReadResponsesAuditEntry,
} from "../generated/contracts";
import {
  RUNTIME_HEALTH_QUERY_KEY,
  useAppQueryClient,
} from "../hooks/useAppQueryClient";
import { api } from "../services/api";
import { configuredBase } from "../services/apiCore";
import {
  buildMerchantNameMap,
  firstChar,
  mapAfterSales,
  mapAuditLogItem,
  mapMerchant,
  mapOrder,
  mapQuote,
  normalizeSellerType,
  text,
} from "../services/apiMappers";
import { mapProduct } from "../services/apiProductMapper";
import {
  httpClient,
  type ClientSurface,
  type PagedResponse,
} from "../services/httpClient";
import type {
  AfterSalesItem,
  AuditLogItem,
  CategoryOption,
  DashboardSummary,
  HealthStatus,
  Merchant,
  Order,
  PiiEncryptionStatusInfo,
  PiiReencryptResult,
  Product,
  ProductStatus,
  Quote,
  SellerType,
  ShopInfo,
  SystemJobsResult,
} from "../types";
import { financeQueryKeys, isForbiddenQueryError } from "./financeQueries";
import { queryKeys } from "./queryKeys";
import { flattenInfinitePages } from "./supplierQueries";
import { useCommandMutation } from "./useCommandMutation";

export { flattenInfinitePages, isForbiddenQueryError };

export interface RemoteRoleRecord {
  id: string;
  code: string;
  name: string;
  scopeType: string;
  scopeId: string;
  permissions: string[];
  enabled: boolean;
}

export interface GovernanceRolesSnapshot {
  roles: RemoteRoleRecord[];
  bindings: RoleBindingMemberItem[];
}

export const platformQueryKeys = {
  scope: (userId?: string | null) => queryKeys.platform.scope(userId),
  dashboardPrefix: (userId?: string | null) =>
    queryKeys.platform.resourcePrefix(userId, "dashboard"),
  dashboard: (userId: string | null | undefined, windowValue: "7d" | "30d") =>
    queryKeys.platform.resource(userId, "dashboard", { window: windowValue }),
  merchantsPrefix: (userId?: string | null) =>
    queryKeys.platform.resourcePrefix(userId, "merchants"),
  merchants: (userId?: string | null) =>
    queryKeys.platform.resource(userId, "merchants"),
  productsPrefix: (userId?: string | null) =>
    queryKeys.platform.resourcePrefix(userId, "products"),
  products: (userId: string | null | undefined, canReadInventory = true) =>
    queryKeys.platform.resource(userId, "products", { canReadInventory }),
  inventoryPrefix: (
    userId: string | null | undefined,
    scope: "platform" | "merchant" = "platform",
    merchantId?: string | null,
  ) =>
    scope === "merchant"
      ? queryKeys.merchant.resourcePrefix(userId, merchantId, "inventory")
      : queryKeys.platform.resourcePrefix(userId, "inventory"),
  inventory: (
    userId: string | null | undefined,
    options: {
      scope?: "platform" | "merchant";
      merchantId?: string | null;
      canReadInventory?: boolean;
    } = {},
  ) => {
    const scope = options.scope ?? "platform";
    const canReadInventory = options.canReadInventory ?? true;
    return scope === "merchant"
      ? queryKeys.merchant.resource(userId, options.merchantId, "inventory", {
          canReadInventory,
        })
      : queryKeys.platform.resource(userId, "inventory", { canReadInventory });
  },
  ordersPrefix: (userId?: string | null) =>
    queryKeys.platform.resourcePrefix(userId, "orders"),
  orders: (userId?: string | null) =>
    queryKeys.platform.resource(userId, "orders"),
  orderShipments: (userId: string | null | undefined, orderId: string) =>
    queryKeys.platform.resource(userId, "orderShipments", { orderId }),
  quotesPrefix: (userId?: string | null) =>
    queryKeys.platform.resourcePrefix(userId, "quotes"),
  quotes: (userId?: string | null) =>
    queryKeys.platform.resource(userId, "quotes"),
  afterSalesPrefix: (userId?: string | null) =>
    queryKeys.platform.resourcePrefix(userId, "afterSales"),
  afterSales: (userId?: string | null) =>
    queryKeys.platform.resource(userId, "afterSales"),
  rolesPrefix: (
    userId: string | null | undefined,
    isPlatform = true,
    merchantId?: string | null,
  ) =>
    isPlatform
      ? queryKeys.platform.resourcePrefix(userId, "roles")
      : queryKeys.merchant.resourcePrefix(userId, merchantId, "roles"),
  roles: (
    userId: string | null | undefined,
    isPlatform = true,
    merchantId?: string | null,
  ) =>
    isPlatform
      ? queryKeys.platform.resource(userId, "roles")
      : queryKeys.merchant.resource(userId, merchantId, "roles"),
  auditLogsPrefix: (userId?: string | null) =>
    queryKeys.platform.resourcePrefix(userId, "auditLogs"),
  auditLogs: (userId?: string | null) =>
    queryKeys.platform.resource(userId, "auditLogs"),
  categoriesPrefix: (userId?: string | null) =>
    queryKeys.platform.resourcePrefix(userId, "categories"),
  categories: (userId?: string | null) =>
    queryKeys.platform.resource(userId, "categories"),
  piiStatusPrefix: (userId?: string | null) =>
    queryKeys.platform.resourcePrefix(userId, "piiStatus"),
  piiStatus: (userId?: string | null) =>
    queryKeys.platform.resource(userId, "piiStatus"),
} as const;

export function enrichPlatformMerchants(
  merchants: readonly Merchant[],
  products: readonly Product[],
  orders: readonly Order[],
): Merchant[] {
  if (products.length === 0 && orders.length === 0) {
    return [...merchants];
  }
  return merchants.map((merchant) => {
    const mProducts = products.filter((item) => item.merchantId === merchant.id);
    const publishedCount = mProducts.filter(
      (item) => item.status === "PUBLISHED",
    ).length;
    const mPaidOrders = orders.filter(
      (order) =>
        order.merchantId === merchant.id &&
        (order.paymentState
          ? order.paymentState === "PAID"
          : isOrderPaidActive(order)),
    );
    return {
      ...merchant,
      products: mProducts.length > 0 ? mProducts.length : merchant.products,
      publishedProducts:
        mProducts.length > 0
          ? publishedCount
          : (merchant.publishedProducts ?? merchant.products),
      paidAmount:
        mPaidOrders.length > 0
          ? mPaidOrders.reduce((sum, order) => sum + order.amount, 0)
          : merchant.paidAmount,
      paidOrderCount:
        mPaidOrders.length > 0
          ? mPaidOrders.length
          : (merchant.paidOrderCount ?? 0),
    };
  });
}

async function fetchShopSafe(
  merchantId: string,
  surface: ClientSurface,
  signal?: AbortSignal,
): Promise<ShopInfo | null> {
  if (!merchantId) return null;
  return httpClient
    .request<ShopInfo | null>(
      `/api/shops/${encodeURIComponent(merchantId)}`,
      { signal },
      { surface },
    )
    .catch(() => null);
}

export async function fetchPlatformMerchantsPage(options: {
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<Merchant>> {
  const page = await httpClient.queryPage<EnrichedMERCHANTSStaff>({
    view: "merchants",
    scope: "platform",
    surface: "platform",
    enrich: true,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
  const items = page.items.map(mapMerchant);
  const needsFallbackShop = page.items.some(
    (raw) => !("_shopName" in raw) && !("_storefront" in raw),
  );
  if (needsFallbackShop) {
    await Promise.all(
      items.map(async (m) => {
        if (m.status !== "ACTIVE") return;
        const shop = await fetchShopSafe(m.id, "platform", options.signal);
        if (!shop) return;
        if (shop.shopName) {
          m.name = shop.shopName;
          m.logo = firstChar(shop.shopName);
        }
        if (shop.servicePhone) m.servicePhone = shop.servicePhone;
        const pts = (shop as ShopInfo & { pickupPoints?: unknown[] })
          .pickupPoints;
        if (Array.isArray(pts)) m.pickupPointCount = pts.length;
      }),
    );
  }
  return { items, nextCursor: page.nextCursor ?? null };
}

export async function fetchScopedProductsPage(options: {
  scope: "platform" | "merchant";
  merchantId?: string;
  merchants?: readonly Merchant[];
  canReadInventory?: boolean;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<Product>> {
  const {
    scope,
    merchantId,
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
    signal,
  });

  const names = new Map(merchants.map((m) => [m.id, m.name]));
  const activeFlags = new Map(
    merchants.map((m) => [m.id, m.status === "ACTIVE"]),
  );
  const sellerTypes = new Map<string, SellerType | undefined>(
    merchants.map((m) => [m.id, m.sellerType]),
  );

  const missingMerchantIds = Array.from(
    new Set(
      page.items
        .filter(
          (item) => !("_merchantName" in item) || !text(item._merchantName),
        )
        .map((item) => text(item.merchantId))
        .filter((id) => id && !names.has(id)),
    ),
  );
  if (missingMerchantIds.length > 0) {
    await Promise.all(
      missingMerchantIds.map(async (id) => {
        const shop = await fetchShopSafe(id, scope, signal);
        if (shop) {
          if (shop.shopName) names.set(id, shop.shopName);
          activeFlags.set(id, true);
          if (shop.sellerType) {
            sellerTypes.set(id, normalizeSellerType(shop.sellerType));
          }
        }
      }),
    );
  }

  const mapped = await Promise.all(
    page.items.map(async (listing, index) => {
      const mId = text(listing.merchantId);
      if ("_detail" in listing) {
        const detail = listing._detail;
        if (!detail) return null;
        const inventory = canReadInventory ? listing._inventory : null;
        const stockRestricted = !canReadInventory || listing._inventory == null;
        const resolvedName =
          text(listing._merchantName).trim() || names.get(mId) || "入驻商家";
        const resolvedSellerType =
          normalizeSellerType(listing._sellerType) ?? sellerTypes.get(mId);
        const resolvedActive =
          typeof listing._merchantActive === "boolean"
            ? listing._merchantActive
            : (activeFlags.get(mId) ?? true);
        return mapProduct(
          listing,
          detail,
          inventory,
          resolvedName,
          index,
          resolvedSellerType,
          resolvedActive,
          stockRestricted,
        );
      }

      const kind = text(listing.scene) === "WHOLESALE" ? "offers" : "lots";
      const targetId = text(listing.targetId);
      const stockId = text(listing.stockId, targetId);
      const [detail, inventory] = await Promise.all([
        httpClient
          .request<
            CommandResponsesClearanceLot | CommandResponsesWholesaleOffer
          >(
            `/api/resources/${kind}/${encodeURIComponent(targetId)}`,
            { signal },
            { surface: scope },
          )
          .catch(() => undefined),
        canReadInventory
          ? httpClient
              .request<CommandResponsesInventoryItem>(
                `/api/resources/inventory/${encodeURIComponent(stockId)}`,
                { signal },
                { surface: scope },
              )
              .catch(() => undefined)
          : Promise.resolve(undefined),
      ]);
      if (!detail) return null;
      return mapProduct(
        listing,
        detail,
        inventory,
        names.get(mId) ?? "入驻商家",
        index,
        sellerTypes.get(mId),
        activeFlags.get(mId) ?? true,
        !canReadInventory || inventory == null,
      );
    }),
  );

  return {
    items: mapped.filter((item): item is Product => item !== null),
    nextCursor: page.nextCursor ?? null,
  };
}

export async function fetchPlatformOrdersPage(options: {
  merchants?: readonly Merchant[];
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<Order>> {
  const { merchants = [], cursor, signal } = options;
  const page = await httpClient.queryPage<FinanceOrderResponseDTO>({
    view: "orders",
    scope: "platform",
    surface: "platform",
    cursor: cursor ?? null,
    signal,
  });
  const nameMap = new Map(merchants.map((m) => [m.id, m.name]));
  const missingIds = Array.from(
    new Set(
      page.items
        .map((row) => text(row.merchantId))
        .filter((id) => id && !nameMap.has(id)),
    ),
  );
  if (missingIds.length > 0) {
    await Promise.all(
      missingIds.map(async (id) => {
        const shop = await fetchShopSafe(id, "platform", signal);
        if (shop?.shopName) nameMap.set(id, shop.shopName);
      }),
    );
  }
  return {
    items: page.items.map((row) => mapOrder(row, nameMap)),
    nextCursor: page.nextCursor ?? null,
  };
}

export async function fetchPlatformOrderDetail(
  orderId: string,
  contextItems?: Array<Merchant | Product>,
  signal?: AbortSignal,
): Promise<Order> {
  const raw = await httpClient.request<FinanceOrderResponseDTO>(
    `/api/resources/orders/${encodeURIComponent(orderId)}`,
    { signal },
    { surface: "platform" },
  );
  const nameMap = buildMerchantNameMap(contextItems);
  const mId = text(raw?.merchantId);
  if (mId && !nameMap.has(mId)) {
    const shop = await fetchShopSafe(mId, "platform", signal);
    if (shop?.shopName) nameMap.set(mId, shop.shopName);
  }
  return mapOrder(raw, nameMap);
}

export async function fetchPlatformQuotesPage(options: {
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<Quote>> {
  const page = await httpClient.queryPage<EnrichedQUOTESStaff>({
    view: "quotes",
    scope: "platform",
    surface: "platform",
    enrich: true,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
  const items = await Promise.all(
    page.items.map(async (row) => {
      if ("_lot" in row || "_lotTitle" in row) {
        return mapQuote(row, row._lot);
      }
      const lot = await httpClient
        .request<CommandResponsesClearanceLot>(
          `/api/resources/lots/${encodeURIComponent(text(row.lotId))}`,
          { signal: options.signal },
          { surface: "platform" },
        )
        .catch(() => undefined);
      return mapQuote(row, lot);
    }),
  );
  return { items, nextCursor: page.nextCursor ?? null };
}

export async function fetchPlatformAfterSalesPage(options: {
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<AfterSalesItem>> {
  const page = await httpClient.queryPage<EnrichedAFTER_SALESStaff>({
    view: "aftersales",
    scope: "platform",
    surface: "platform",
    enrich: true,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
  const items = await Promise.all(
    page.items.map(async (row) => {
      if ("_order" in row) {
        return mapAfterSales(row, row._order);
      }
      const order = await httpClient
        .request<FinanceOrderResponseDTO>(
          `/api/resources/orders/${encodeURIComponent(text(row.orderId))}`,
          { signal: options.signal },
          { surface: "platform" },
        )
        .catch(() => undefined);
      return mapAfterSales(row, order);
    }),
  );
  return { items, nextCursor: page.nextCursor ?? null };
}

export async function fetchPlatformOrderShipmentsPage(options: {
  orderId: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<CommandResponsesShipment>> {
  return httpClient.queryPage<CommandResponsesShipment>({
    view: "shipments",
    scope: "platform",
    surface: "platform",
    orderId: options.orderId,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
}

export async function fetchPlatformShipmentDetail(
  shipmentId: string,
  signal?: AbortSignal,
): Promise<CommandResponsesShipment> {
  return httpClient.request<CommandResponsesShipment>(
    `/api/resources/shipments/${encodeURIComponent(shipmentId)}`,
    { signal },
    { surface: "platform" },
  );
}

export async function fetchGovernanceRolesSnapshot(options: {
  isPlatform: boolean;
  merchantId?: string;
  signal?: AbortSignal;
}): Promise<GovernanceRolesSnapshot> {
  const scope: ClientSurface = options.isPlatform ? "platform" : "merchant";
  const targetMerchant = options.isPlatform ? undefined : options.merchantId;

  const [rolesRes, bindingsRes] = await Promise.allSettled([
    httpClient.queryPage<CommandResponsesRoleDefinition>({
      view: "roles",
      scope,
      surface: scope,
      merchantId: targetMerchant,
      signal: options.signal,
    }),
    httpClient.queryPage<EnrichedROLE_BINDINGSStaff>({
      view: "roleBindings",
      scope,
      surface: scope,
      merchantId: targetMerchant,
      enrich: true,
      signal: options.signal,
    }),
  ]);

  const failure = [rolesRes, bindingsRes].find(
    (res): res is PromiseRejectedResult =>
      res.status === "rejected" && !isForbiddenQueryError(res.reason),
  );
  if (failure) {
    throw failure.reason;
  }

  const roles: RemoteRoleRecord[] =
    rolesRes.status === "fulfilled"
      ? rolesRes.value.items.map((item) => ({
          id: String(item.id ?? ""),
          code: String(item.code ?? item.id ?? ""),
          name: String(item.name ?? item.code ?? "自定义角色"),
          scopeType: String(
            item.scopeType ?? (options.isPlatform ? "PLATFORM" : "MERCHANT"),
          ),
          scopeId: String(item.scopeId ?? ""),
          permissions: Array.isArray(item.permissions) ? item.permissions : [],
          enabled: item.enabled !== false,
        }))
      : [];

  const bindings: RoleBindingMemberItem[] =
    bindingsRes.status === "fulfilled"
      ? bindingsRes.value.items.map(normalizeRoleBindingItem)
      : [];

  return { roles, bindings };
}

export async function fetchPlatformAuditLogsPage(options: {
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<AuditLogItem>> {
  const page = await httpClient.queryPage<ReadResponsesAuditEntry>({
    view: "audit",
    scope: "platform",
    surface: "platform",
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
  return {
    items: page.items.map(mapAuditLogItem),
    nextCursor: page.nextCursor ?? null,
  };
}

export async function fetchAllPlatformCategories(
  signal?: AbortSignal,
): Promise<CategoryOption[]> {
  const [publicItems, persistedPage] = await Promise.all([
    httpClient
      .request<Array<CommandResponsesCategory & Pick<CategoryOption, "scenes">>>(
        "/api/categories",
        { signal },
        { surface: "platform" },
      )
      .catch(() => [] as CategoryOption[]),
    httpClient
      .queryPage<CommandResponsesCategory>({
        view: "categories",
        scope: "platform",
        surface: "platform",
        signal,
      })
      .catch(() => ({ items: [] as CommandResponsesCategory[], nextCursor: null })),
  ]);

  const byCode = new Map<string, CategoryOption>();
  for (const item of publicItems) {
    byCode.set(item.code, {
      code: item.code,
      name: item.name,
      parentCode: item.parentCode ?? "",
      scenes: Array.isArray(item.scenes)
        ? item.scenes
        : ["CLEARANCE", "WHOLESALE"],
      sortOrder: Number(item.sortOrder ?? 10),
      enabled: item.enabled !== false,
      version: Number(item.version ?? 0),
    });
  }
  for (const raw of persistedPage.items) {
    const code = text(raw.code);
    if (!code) continue;
    byCode.set(code, {
      code,
      name: text(raw.name, code),
      parentCode: text(raw.parentCode, ""),
      scenes: Array.isArray(raw.scenes)
        ? (raw.scenes as CategoryOption["scenes"])
        : [],
      sortOrder: Number(raw.sortOrder ?? 10),
      enabled: Boolean(raw.enabled),
      version: Number(raw.version ?? 0),
    });
  }
  return Array.from(byCode.values()).sort(
    (a, b) =>
      (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.code.localeCompare(b.code),
  );
}

export async function uploadImageEvidence(
  file: File,
  surface: ClientSurface = "platform",
  purpose = "PRODUCT",
): Promise<{ id: string }> {
  if (file.size > 2 * 1024 * 1024) {
    throw new Error("图片大小不能超过 2MB，请压缩后重新上传");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return httpClient.command<"evidence.upload", { id: string }>(
    "evidence.upload",
    {
      mediaType: file.type || "image/png",
      base64: btoa(binary),
      purpose,
    },
    { surface },
  );
}

/* ==========================================================================
   Queries (useQuery / useInfiniteQuery)
   ========================================================================== */

export function usePlatformHealthQuery(enabled = true) {
  return useQuery<HealthStatus>(
    {
      queryKey: RUNTIME_HEALTH_QUERY_KEY,
      enabled,
      staleTime: 60_000,
      queryFn: () => api.health(),
    },
    useAppQueryClient(),
  );
}

export function usePlatformDashboardSummaryQuery(
  userId: string | null | undefined,
  windowValue: "7d" | "30d",
  enabled = true,
) {
  return useQuery<DashboardSummary | null>(
    {
      queryKey: platformQueryKeys.dashboard(userId, windowValue),
      enabled,
      queryFn: async ({ signal }) => {
        try {
          return await httpClient.request<DashboardSummary>(
            `/api/dashboard?scope=platform&window=${encodeURIComponent(windowValue)}`,
            { signal },
            { surface: "platform" },
          );
        } catch (cause) {
          if (isForbiddenQueryError(cause)) return null;
          throw cause;
        }
      },
    },
    useAppQueryClient(),
  );
}

export function usePlatformMerchantsQuery(
  userId: string | null | undefined,
  enabled = true,
) {
  return useInfiniteQuery<PagedResponse<Merchant>>(
    {
      queryKey: platformQueryKeys.merchants(userId),
      enabled,
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        fetchPlatformMerchantsPage({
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
    merchants?: readonly Merchant[];
  } = {},
) {
  const { enabled = true, canReadInventory = true, merchants = [] } = options;
  return useInfiniteQuery<PagedResponse<Product>>(
    {
      queryKey: platformQueryKeys.products(userId, canReadInventory),
      enabled,
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        fetchScopedProductsPage({
          scope: "platform",
          merchants,
          canReadInventory,
          cursor: typeof pageParam === "string" ? pageParam : null,
          signal,
        }),
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    },
    useAppQueryClient(),
  );
}

export function usePlatformInventoryQuery(
  userId: string | null | undefined,
  options: {
    enabled?: boolean;
    scope?: "platform" | "merchant";
    merchantId?: string;
    canReadInventory?: boolean;
    merchants?: readonly Merchant[];
  } = {},
) {
  const {
    enabled = true,
    scope = "platform",
    merchantId,
    canReadInventory = true,
    merchants = [],
  } = options;
  return useInfiniteQuery<PagedResponse<Product>>(
    {
      queryKey: platformQueryKeys.inventory(userId, {
        scope,
        merchantId,
        canReadInventory,
      }),
      enabled: enabled && (scope === "platform" || Boolean(merchantId)),
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        fetchScopedProductsPage({
          scope,
          merchantId: scope === "merchant" ? merchantId : undefined,
          merchants,
          canReadInventory,
          cursor: typeof pageParam === "string" ? pageParam : null,
          signal,
        }),
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    },
    useAppQueryClient(),
  );
}

export function usePlatformOrdersQuery(
  userId: string | null | undefined,
  options: {
    enabled?: boolean;
    merchants?: readonly Merchant[];
  } = {},
) {
  const { enabled = true, merchants = [] } = options;
  return useInfiniteQuery<PagedResponse<Order>>(
    {
      queryKey: platformQueryKeys.orders(userId),
      enabled,
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        fetchPlatformOrdersPage({
          merchants,
          cursor: typeof pageParam === "string" ? pageParam : null,
          signal,
        }),
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    },
    useAppQueryClient(),
  );
}

export function usePlatformQuotesQuery(
  userId: string | null | undefined,
  enabled = true,
) {
  return useInfiniteQuery<PagedResponse<Quote>>(
    {
      queryKey: platformQueryKeys.quotes(userId),
      enabled,
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        fetchPlatformQuotesPage({
          cursor: typeof pageParam === "string" ? pageParam : null,
          signal,
        }),
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    },
    useAppQueryClient(),
  );
}

export function usePlatformAfterSalesQuery(
  userId: string | null | undefined,
  enabled = true,
) {
  return useInfiniteQuery<PagedResponse<AfterSalesItem>>(
    {
      queryKey: platformQueryKeys.afterSales(userId),
      enabled,
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        fetchPlatformAfterSalesPage({
          cursor: typeof pageParam === "string" ? pageParam : null,
          signal,
        }),
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    },
    useAppQueryClient(),
  );
}

export function useGovernanceRolesQuery(
  userId: string | null | undefined,
  options: {
    isPlatform: boolean;
    merchantId?: string;
    enabled?: boolean;
  },
) {
  const { isPlatform, merchantId, enabled = true } = options;
  return useQuery<GovernanceRolesSnapshot>(
    {
      queryKey: platformQueryKeys.roles(userId, isPlatform, merchantId),
      enabled: enabled && (isPlatform || Boolean(merchantId)),
      queryFn: ({ signal }) =>
        fetchGovernanceRolesSnapshot({ isPlatform, merchantId, signal }),
    },
    useAppQueryClient(),
  );
}

export function usePlatformAuditLogsQuery(
  userId: string | null | undefined,
  enabled = true,
) {
  return useInfiniteQuery<PagedResponse<AuditLogItem>>(
    {
      queryKey: platformQueryKeys.auditLogs(userId),
      enabled,
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        fetchPlatformAuditLogsPage({
          cursor: typeof pageParam === "string" ? pageParam : null,
          signal,
        }),
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    },
    useAppQueryClient(),
  );
}

export function usePlatformCategoriesQuery(
  userId: string | null | undefined,
  enabled = true,
) {
  return useQuery<CategoryOption[]>(
    {
      queryKey: platformQueryKeys.categories(userId),
      enabled,
      queryFn: ({ signal }) => fetchAllPlatformCategories(signal),
    },
    useAppQueryClient(),
  );
}

export function usePlatformPiiStatusQuery(
  userId: string | null | undefined,
  enabled = true,
) {
  return useQuery<PiiEncryptionStatusInfo>(
    {
      queryKey: platformQueryKeys.piiStatus(userId),
      enabled,
      queryFn: ({ signal }) =>
        httpClient.request<PiiEncryptionStatusInfo>(
          "/api/admin/pii-encryption-status",
          { signal },
          { surface: "platform" },
        ),
    },
    useAppQueryClient(),
  );
}

/* ==========================================================================
   Command Mutations (useCommandMutation + Domain Prefix Invalidation)
   ========================================================================== */

export interface PlatformMutationCallbacks<TData = unknown, TVars = unknown> {
  onSuccess?: (result: TData, variables: TVars) => void | Promise<void>;
  onError?: (error: unknown, variables: TVars) => void;
}

export function useReviewMerchantMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<
    Merchant,
    CommandPayloads["merchant.review"]
  >,
) {
  return useCommandMutation<CommandPayloads["merchant.review"], Merchant>({
    mutationFn: async (payload) => {
      const raw = await httpClient.command<
        "merchant.review",
        CommandResponsesMerchant
      >("merchant.review", payload, { surface: "platform" });
      return mapMerchant(raw);
    },
    invalidateKeys: [
      platformQueryKeys.merchantsPrefix(userId),
      platformQueryKeys.productsPrefix(userId),
      platformQueryKeys.dashboardPrefix(userId),
      platformQueryKeys.auditLogsPrefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

export function useChangeMerchantSellerTypeMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<
    Merchant,
    CommandPayloads["merchant.sellerType"]
  >,
) {
  return useCommandMutation<CommandPayloads["merchant.sellerType"], Merchant>({
    mutationFn: async (payload) => {
      const raw = await httpClient.command<
        "merchant.sellerType",
        CommandResponsesMerchant
      >("merchant.sellerType", payload, { surface: "platform" });
      return mapMerchant(raw);
    },
    invalidateKeys: [
      platformQueryKeys.merchantsPrefix(userId),
      platformQueryKeys.productsPrefix(userId),
      platformQueryKeys.auditLogsPrefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

export function useSuspendMerchantMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<
    Merchant,
    CommandPayloads["merchant.suspend"]
  >,
) {
  return useCommandMutation<CommandPayloads["merchant.suspend"], Merchant>({
    mutationFn: async (payload) => {
      const raw = await httpClient.command<
        "merchant.suspend",
        CommandResponsesMerchant
      >("merchant.suspend", payload, { surface: "platform" });
      return mapMerchant(raw);
    },
    invalidateKeys: [
      platformQueryKeys.merchantsPrefix(userId),
      platformQueryKeys.productsPrefix(userId),
      platformQueryKeys.dashboardPrefix(userId),
      platformQueryKeys.auditLogsPrefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

export function useRestoreMerchantMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<
    Merchant,
    CommandPayloads["merchant.restore"]
  >,
) {
  return useCommandMutation<CommandPayloads["merchant.restore"], Merchant>({
    mutationFn: async (payload) => {
      const raw = await httpClient.command<
        "merchant.restore",
        CommandResponsesMerchant
      >("merchant.restore", payload, { surface: "platform" });
      return mapMerchant(raw);
    },
    invalidateKeys: [
      platformQueryKeys.merchantsPrefix(userId),
      platformQueryKeys.productsPrefix(userId),
      platformQueryKeys.dashboardPrefix(userId),
      platformQueryKeys.auditLogsPrefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

async function executeListingStatusUpdate(
  product: Product,
  status: Extract<ProductStatus, "PUBLISHED" | "REJECTED" | "SUSPENDED">,
  reason?: string,
  surface: ClientSurface = "platform",
): Promise<Product> {
  if (!product.listingId) {
    throw new Error("商品缺少审核标识，请刷新后重试");
  }
  const trimmedReason = reason?.trim() ?? "";

  if (status === "PUBLISHED") {
    const resolvedReason =
      trimmedReason ||
      (product.conditionReviewRequired
        ? "已核实本批次找回件的实物成色和披露"
        : "工作台审核通过");
    await httpClient.command(
      "listing.review",
      {
        listingId: product.listingId,
        approve: true,
        expectedContentVersion: product.contentVersion ?? 0,
        reason: resolvedReason,
      },
      { surface },
    );
    const nextImageUrl =
      product.evidenceId && product.listingId
        ? `${configuredBase}/api/media/${encodeURIComponent(product.listingId)}/${encodeURIComponent(product.evidenceId)}`
        : product.imageUrl;
    return {
      ...product,
      status: "PUBLISHED",
      quoteStatus: "NORMAL",
      reason: resolvedReason,
      imageUrl: nextImageUrl,
    };
  }

  if (status === "REJECTED") {
    if (!trimmedReason) {
      throw new Error("请填写商品审核驳回原因");
    }
    await httpClient.command(
      "listing.review",
      {
        listingId: product.listingId,
        approve: false,
        expectedContentVersion: product.contentVersion ?? 0,
        reason: trimmedReason,
      },
      { surface },
    );
    return {
      ...product,
      status: "REJECTED",
      quoteStatus: "ABNORMAL",
      reason: trimmedReason,
    };
  }

  const suspendReason = trimmedReason || "工作台下架";
  await httpClient.command(
    "listing.suspend",
    {
      listingId: product.listingId,
      reason: suspendReason,
    },
    { surface },
  );
  return {
    ...product,
    status: "SUSPENDED",
    quoteStatus: "NORMAL",
    reason: suspendReason,
  };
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
    invalidateKeys: [
      platformQueryKeys.productsPrefix(userId),
      platformQueryKeys.inventoryPrefix(userId),
      platformQueryKeys.dashboardPrefix(userId),
      platformQueryKeys.auditLogsPrefix(userId),
    ],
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
  options?: PlatformMutationCallbacks<
    BatchModerateListingsResult,
    BatchModerateListingsVariables
  >,
) {
  return useCommandMutation<
    BatchModerateListingsVariables,
    BatchModerateListingsResult
  >({
    mutationFn: async ({
      products,
      status,
      reason,
      surface = "platform",
    }) => {
      let ok = 0;
      let failed = 0;
      const updatedProducts: Product[] = [];
      for (const item of products) {
        try {
          const updated = await executeListingStatusUpdate(
            item,
            status,
            reason,
            surface,
          );
          updatedProducts.push(updated);
          ok += 1;
        } catch {
          failed += 1;
        }
      }
      return { ok, failed, updatedProducts };
    },
    invalidateKeys: [
      platformQueryKeys.productsPrefix(userId),
      platformQueryKeys.inventoryPrefix(userId),
      platformQueryKeys.dashboardPrefix(userId),
      platformQueryKeys.auditLogsPrefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

export function useSaveCategoryMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<
    CategoryOption,
    CommandPayloads["category.save"]
  >,
) {
  return useCommandMutation<CommandPayloads["category.save"], CategoryOption>({
    mutationFn: async (payload) => {
      const raw = await httpClient.command<
        "category.save",
        CommandResponsesCategory
      >("category.save", payload, { surface: "platform" });
      return {
        code: text(raw.code, payload.code),
        name: text(raw.name, payload.name),
        parentCode: text(raw.parentCode, payload.parentCode),
        scenes: Array.isArray(raw.scenes)
          ? (raw.scenes as CategoryOption["scenes"])
          : payload.scenes,
        sortOrder: Number(raw.sortOrder ?? payload.sortOrder),
        enabled: raw.enabled != null ? Boolean(raw.enabled) : payload.enabled,
        version: Number(raw.version ?? 0),
      };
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
    mutationFn: async ({
      product,
      signedDelta,
      reason,
      scope = "platform",
    }) => {
      const trimmed = reason.trim();
      if (!trimmed) throw new Error("请填写库存盘点或调整原因");
      if (!Number.isInteger(signedDelta) || signedDelta === 0) {
        throw new Error("调整数量需为非零整数");
      }
      const stockId = product.stockId ?? product.id;
      const raw = await httpClient.command<
        "inventory.adjust",
        CommandResponsesInventoryItem
      >(
        "inventory.adjust",
        {
          stockId,
          delta: signedDelta,
          expectedVersion: product.inventoryVersion ?? 0,
          reason: trimmed,
        },
        { surface: scope },
      );
      const onHand = Number(raw?.onHand ?? product.stock + signedDelta);
      const reserved = Number(raw?.reserved ?? 0);
      return {
        ...product,
        stock: Math.max(0, onHand - reserved),
        sold: Number(raw?.sold ?? product.sold),
        replenishable:
          typeof raw?.replenishable === "boolean"
            ? raw.replenishable
            : product.replenishable,
        frozenLegacyRestockQuota: Number(raw?.frozenLegacyRestockQuota ?? 0),
        refundRestockQuota: Number(raw?.refundRestockQuota ?? 0),
        inventoryVersion: Number(
          raw?.version ?? (product.inventoryVersion ?? 0) + 1,
        ),
        updatedAt: "刚刚",
      };
    },
    invalidateKeys: (_res, vars) => [
      platformQueryKeys.inventoryPrefix(
        userId,
        vars.scope ?? "platform",
        vars.merchantId,
      ),
      platformQueryKeys.productsPrefix(userId),
      platformQueryKeys.dashboardPrefix(userId),
      platformQueryKeys.auditLogsPrefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

export interface ReviewAfterSalesVariables {
  activeCase: AfterSalesItem;
  approve: boolean;
  returnDisposition?: "ACCEPT_RETURN" | "REQUIRE_RESHIP";
  reason: string;
}

export function useReviewAfterSalesMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<
    AfterSalesItem,
    ReviewAfterSalesVariables
  >,
) {
  return useCommandMutation<ReviewAfterSalesVariables, AfterSalesItem>({
    mutationFn: async ({
      activeCase,
      approve,
      returnDisposition,
      reason,
    }) => {
      const raw = await httpClient.command<
        "aftersales.review",
        CommandResponsesAfterSalesCase
      >(
        "aftersales.review",
        {
          afterSalesId: activeCase.id,
          approve,
          ...(returnDisposition ? { returnDisposition } : {}),
          reason: reason.trim(),
        },
        { surface: "platform" },
      );
      const mapped = mapAfterSales(raw);
      return {
        ...mapped,
        item: activeCase.item,
      };
    },
    invalidateKeys: [
      platformQueryKeys.afterSalesPrefix(userId),
      platformQueryKeys.ordersPrefix(userId),
      platformQueryKeys.dashboardPrefix(userId),
      financeQueryKeys.prefix(userId),
      platformQueryKeys.auditLogsPrefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

export function useRequestAfterSalesRefundMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<AfterSalesItem, AfterSalesItem>,
) {
  return useCommandMutation<AfterSalesItem, AfterSalesItem>({
    mutationFn: async (activeCase) => {
      await httpClient.command(
        "refund.request",
        { afterSalesId: activeCase.id },
        { surface: "platform" },
      );
      const refreshed = await httpClient
        .request<CommandResponsesAfterSalesCase>(
          `/api/resources/aftersales/${encodeURIComponent(activeCase.id)}`,
          {},
          { surface: "platform" },
        )
        .catch(() => null);
      return refreshed
        ? { ...mapAfterSales(refreshed), item: activeCase.item }
        : { ...activeCase, rawState: "REFUNDING", status: "处理中" };
    },
    invalidateKeys: [
      platformQueryKeys.afterSalesPrefix(userId),
      platformQueryKeys.ordersPrefix(userId),
      platformQueryKeys.dashboardPrefix(userId),
      financeQueryKeys.prefix(userId),
      platformQueryKeys.auditLogsPrefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

function useRbacTypedCommand<N extends CommandName, TData = unknown>(
  userId: string | null | undefined,
  command: N,
  scopeOptions: { isPlatform: boolean; merchantId?: string },
  options?: PlatformMutationCallbacks<TData, CommandPayloads[N]>,
) {
  return useCommandMutation<N, TData>({
    command,
    surface: scopeOptions.isPlatform ? "platform" : "merchant",
    invalidateKeys: [
      platformQueryKeys.rolesPrefix(
        userId,
        scopeOptions.isPlatform,
        scopeOptions.merchantId,
      ),
      ...(scopeOptions.isPlatform
        ? [platformQueryKeys.auditLogsPrefix(userId)]
        : []),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

export const useCreateRoleMutation = (
  userId: string | null | undefined,
  scopeOptions: { isPlatform: boolean; merchantId?: string },
  options?: PlatformMutationCallbacks<unknown, CommandPayloads["role.create"]>,
) => useRbacTypedCommand(userId, "role.create", scopeOptions, options);

export const useUpdateRoleMutation = (
  userId: string | null | undefined,
  scopeOptions: { isPlatform: boolean; merchantId?: string },
  options?: PlatformMutationCallbacks<unknown, CommandPayloads["role.update"]>,
) => useRbacTypedCommand(userId, "role.update", scopeOptions, options);

export const useRoleBindingMutation = (
  userId: string | null | undefined,
  scopeOptions: { isPlatform: boolean; merchantId?: string },
  options?: PlatformMutationCallbacks<unknown, CommandPayloads["role.binding"]>,
) => useRbacTypedCommand(userId, "role.binding", scopeOptions, options);

export const useGrantPlatformRolesMutation = (
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<
    unknown,
    CommandPayloads["platform.roles"]
  >,
) =>
  useRbacTypedCommand(
    userId,
    "platform.roles",
    { isPlatform: true },
    options,
  );

export const usePlatformUserStatusMutation = (
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<
    unknown,
    CommandPayloads["platform.userStatus"]
  >,
) =>
  useRbacTypedCommand(
    userId,
    "platform.userStatus",
    { isPlatform: true },
    options,
  );

export function useRunSystemJobsMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<SystemJobsResult, void>,
) {
  return useCommandMutation<void, SystemJobsResult>({
    mutationFn: () =>
      httpClient.request<SystemJobsResult>(
        "/api/admin/run-jobs",
        { method: "POST", body: "{}" },
        { surface: "platform" },
      ),
    invalidateKeys: [
      platformQueryKeys.auditLogsPrefix(userId),
      platformQueryKeys.ordersPrefix(userId),
      platformQueryKeys.dashboardPrefix(userId),
      financeQueryKeys.prefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

export function useReencryptPiiMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<PiiReencryptResult, number | undefined>,
) {
  return useCommandMutation<number | undefined, PiiReencryptResult>({
    mutationFn: (batchLimit = 200) =>
      httpClient.request<PiiReencryptResult>(
        "/api/admin/reencrypt-pii",
        { method: "POST", body: JSON.stringify({ batchLimit }) },
        { surface: "platform" },
      ),
    invalidateKeys: [
      platformQueryKeys.piiStatusPrefix(userId),
      platformQueryKeys.auditLogsPrefix(userId),
    ],
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}
