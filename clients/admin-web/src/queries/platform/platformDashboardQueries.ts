import { useQuery } from "@tanstack/react-query";
import {
  RUNTIME_HEALTH_QUERY_KEY,
  useAppQueryClient,
} from "../../hooks/useAppQueryClient";
import { api } from "../../services/api";
import { httpClient, type ClientSurface } from "../../services/httpClient";
import type { DashboardSummary, HealthStatus, MarketScene } from "../../types";
import { isForbiddenQueryError } from "../financeQueries";
import { normalizeQueryUserId, queryKeys } from "../queryKeys";

export interface PlatformMutationCallbacks<TData = unknown, TVars = unknown> {
  onSuccess?: (result: TData, variables: TVars) => void | Promise<void>;
  onError?: (error: unknown, variables: TVars) => void;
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
  products: (
    userId: string | null | undefined,
    canReadInventory = true,
    scene?: MarketScene,
  ) =>
    queryKeys.platform.resource(
      userId,
      "products",
      scene ? { canReadInventory, scene } : { canReadInventory },
    ),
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

export function usePlatformHealthQuery(enabled = true) {
  return useQuery<HealthStatus>(
    {
      queryKey: RUNTIME_HEALTH_QUERY_KEY,
      enabled,
      staleTime: 60_000,
      queryFn: ({ signal }) => api.health(signal),
    },
    useAppQueryClient(),
  );
}

export function usePlatformDashboardSummaryQuery(
  userId: string | null | undefined,
  windowValue: "7d" | "30d",
  enabled = true,
) {
  const normalizedUserId = normalizeQueryUserId(userId);
  return useQuery<DashboardSummary | null>(
    {
      queryKey: platformQueryKeys.dashboard(userId, windowValue),
      enabled,
      placeholderData: (previousData, previousQuery) => {
        if (!previousData || !previousQuery) return undefined;
        const prevKey = previousQuery.queryKey;
        if (
          prevKey[0] === "platform" &&
          prevKey[1] === normalizedUserId &&
          prevKey[2] === "dashboard" &&
          previousData.scope === "platform"
        ) {
          return previousData;
        }
        return undefined;
      },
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

export async function uploadImageEvidence(
  file: File,
  surface: ClientSurface = "platform",
  purpose = "PRODUCT",
): Promise<{ id: string; publicUrl?: string | null }> {
  if (file.size > 2 * 1024 * 1024) {
    throw new Error("图片大小不能超过 2MB，请压缩后重新上传");
  }
  return httpClient.uploadEvidence(file, purpose, { surface });
}
