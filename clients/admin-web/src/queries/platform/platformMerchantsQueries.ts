import { useInfiniteQuery } from "@tanstack/react-query";
import { formatShanghaiDate } from "../../domain/dateTime";
import { normalizeSellerType } from "../../domain/merchantEntry";
import { isOrderPaidActive } from "../../domain/orderModel";
import type {
  CommandPayloads,
  EnrichedMERCHANTSStaff,
  MerchantResponseDTO,
} from "../../generated/contracts";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import type {
  Merchant,
  Order,
  Product,
  SellerType,
  ShopInfo,
} from "../../types";
import {
  httpClient,
  type ClientSurface,
  type PagedResponse,
} from "../../services/httpClient";
import { formatCategories, shortId } from "../../utils/format";
import { useCommandMutation } from "../useCommandMutation";
import {
  platformQueryKeys,
  type PlatformMutationCallbacks,
} from "./platformDashboardQueries";

const firstGlyph = (value: string) => value.trim().slice(0, 1) || "货";

type RawPlatformMerchantRecord = (
  | EnrichedMERCHANTSStaff
  | MerchantResponseDTO
) & {
  servicePhone?: string;
  pickupPointCount?: number;
  products?: number;
  paidAmount?: number;
  createdAt?: string;
};

function formatMerchantSummary(raw: RawPlatformMerchantRecord): Merchant {
  const rawState = raw.state ?? "APPLIED";
  const status: Merchant["status"] =
    rawState === "ACTIVE"
      ? "ACTIVE"
      : rawState === "SUSPENDED"
        ? "SUSPENDED"
        : rawState === "REJECTED"
          ? "REJECTED"
          : "PENDING";
  const ownerId = raw.ownerId ?? "";
  const rawCats = Array.isArray(raw.categories)
    ? raw.categories.filter((c): c is string => Boolean(c))
    : [];
  const enrichedShopName =
    "_shopName" in raw ? (raw._shopName ?? "").trim() : "";
  const displayName = enrichedShopName || (raw.legalName ?? "未命名商家");
  const enrichedPhone = (
    ("_servicePhone" in raw ? raw._servicePhone : undefined) ||
    raw.servicePhone ||
    ""
  ).trim();
  const pickupCount =
    "_pickupPointCount" in raw && raw._pickupPointCount != null
      ? raw._pickupPointCount
      : raw.pickupPointCount != null
        ? raw.pickupPointCount
        : undefined;
  const rawOwnerStatus =
    "_ownerStatus" in raw ? raw._ownerStatus : undefined;
  const ownerStatus: Merchant["ownerStatus"] =
    rawOwnerStatus === "ACTIVE" ||
    rawOwnerStatus === "DISABLED" ||
    rawOwnerStatus === "DELETED"
      ? rawOwnerStatus
      : null;
  const rawOwnerLogin =
    "_ownerLogin" in raw && typeof raw._ownerLogin === "string"
      ? raw._ownerLogin.trim()
      : "";
  const ownerLogin =
    rawOwnerLogin && ownerStatus !== "DELETED" && !rawOwnerLogin.startsWith("deleted_")
      ? rawOwnerLogin
      : null;
  return {
    id: raw.id ?? "",
    name: displayName,
    owner: ownerLogin || (ownerId ? `账号 ${shortId(ownerId, 6)}` : "主账号"),
    ownerId,
    ownerLogin,
    ownerStatus,
    categories: rawCats,
    category: rawCats.length > 0 ? formatCategories(rawCats) : "综合百货",
    status,
    rawState,
    sellerType: normalizeSellerType(raw.sellerType, raw.selfOperated),
    payeeRef: raw.payeeRef ?? "",
    qualificationRef: raw.qualificationRef ?? "",
    reason: raw.reason ?? "",
    products: raw.products ?? 0,
    paidAmount: raw.paidAmount ?? 0,
    servicePhone: enrichedPhone || undefined,
    pickupPointCount: pickupCount,
    joinedAt: raw.createdAt
      ? formatShanghaiDate(raw.createdAt) || "已核准"
      : "已核准",
    logo: firstGlyph(displayName || "商"),
  };
}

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
  const items = page.items.map(formatMerchantSummary);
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
          m.logo = firstGlyph(shop.shopName);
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
      const raw = await httpClient.command("merchant.review", payload, {
        surface: "platform",
      });
      return formatMerchantSummary(raw);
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
      const raw = await httpClient.command("merchant.sellerType", payload, {
        surface: "platform",
      });
      return formatMerchantSummary(raw);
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

export function useSuspendMerchantMutation(
  userId: string | null | undefined,
  options?: PlatformMutationCallbacks<
    Merchant,
    CommandPayloads["merchant.suspend"]
  >,
) {
  return useCommandMutation<CommandPayloads["merchant.suspend"], Merchant>({
    mutationFn: async (payload) => {
      const raw = await httpClient.command("merchant.suspend", payload, {
        surface: "platform",
      });
      return formatMerchantSummary(raw);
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
      const raw = await httpClient.command("merchant.restore", payload, {
        surface: "platform",
      });
      return formatMerchantSummary(raw);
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
