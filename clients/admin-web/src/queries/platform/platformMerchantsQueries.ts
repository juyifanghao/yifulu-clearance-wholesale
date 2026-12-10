import { useInfiniteQuery } from "@tanstack/react-query";
import { isOrderPaidActive } from "../../domain/orderModel";
import type {
  CommandPayloads,
  CommandResponsesMerchant,
  EnrichedMERCHANTSStaff,
} from "../../generated/contracts";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import type {
  Merchant,
  Order,
  Product,
  SellerType,
  ShopInfo,
} from "../../types";
import { firstChar, mapMerchant, normalizeSellerType } from "../../services/apiMappers";
import {
  httpClient,
  type ClientSurface,
  type PagedResponse,
} from "../../services/httpClient";
import { useCommandMutation } from "../useCommandMutation";
import {
  platformQueryKeys,
  type PlatformMutationCallbacks,
} from "./platformDashboardQueries";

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

export async function fetchShopSafe(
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

export async function resolveMerchantLookupMaps(options: {
  merchants: readonly Merchant[];
  unlabeledMerchantIds: readonly string[];
  surface: ClientSurface;
  signal?: AbortSignal;
}) {
  const { merchants, unlabeledMerchantIds, surface, signal } = options;
  const names = new Map(merchants.map((m) => [m.id, m.name]));
  const activeFlags = new Map(merchants.map((m) => [m.id, m.status === "ACTIVE"]));
  const sellerTypes = new Map<string, SellerType | undefined>(
    merchants.map((m) => [m.id, m.sellerType]),
  );
  const missingIds = [...new Set(unlabeledMerchantIds.filter((id) => id && !names.has(id)))];
  if (missingIds.length > 0) {
    await Promise.all(
      missingIds.map(async (id) => {
        const shop = await fetchShopSafe(id, surface, signal);
        if (!shop) return;
        if (shop.shopName) names.set(id, shop.shopName);
        activeFlags.set(id, true);
        if (shop.sellerType) sellerTypes.set(id, normalizeSellerType(shop.sellerType));
      }),
    );
  }
  return { names, activeFlags, sellerTypes };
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
