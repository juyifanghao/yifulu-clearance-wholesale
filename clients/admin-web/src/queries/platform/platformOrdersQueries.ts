import { useInfiniteQuery } from "@tanstack/react-query";
import { formatQuoteSummary } from "../../domain/clearanceValidity";
import { mapTradeOrder, type RawTradeOrder } from "../../domain/orderModel";
import type {
  ClearanceLotResponseDTO,
  EnrichedQUOTESStaff,
  FinanceOrderResponseDTO,
  ShipmentResponseDTO,
} from "../../generated/contracts";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import { getCachedOrderMediaUrl } from "../../services/apiCore";
import { httpClient, type PagedResponse } from "../../services/httpClient";
import type { Merchant, Order, Product, Quote } from "../../types";
import { platformQueryKeys } from "./platformDashboardQueries";
import { fetchShopSafe } from "./platformMerchantsQueries";

function formatPlatformOrder(
  raw: RawTradeOrder,
  merchantNames: ReadonlyMap<string, string>,
): Order {
  return mapTradeOrder(raw, {
    merchantName: merchantNames.get(raw.merchantId ?? "") ?? "入驻商家",
    resolveCachedThumb: (orderId, evidenceId) =>
      getCachedOrderMediaUrl(orderId, evidenceId),
  });
}

function buildMerchantNameMap(
  items?: ReadonlyArray<Merchant | Product>,
): Map<string, string> {
  const map = new Map<string, string>();
  if (!items) return map;
  for (const item of items) {
    if ("merchantName" in item) {
      if (item.merchantId && item.merchantName) {
        map.set(item.merchantId, item.merchantName);
      }
    } else if (item.id && item.name) {
      map.set(item.id, item.name);
    }
  }
  return map;
}

export async function fetchPlatformOrdersPage(options: {
  merchants?: readonly Merchant[];
  phone?: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<Order>> {
  const { merchants = [], phone, cursor, signal } = options;
  const trimmedPhone = phone?.trim();
  const page = await httpClient.queryPage<FinanceOrderResponseDTO>({
    view: "orders",
    scope: "platform",
    surface: "platform",
    extraParams: trimmedPhone ? { phone: trimmedPhone } : undefined,
    cursor: cursor ?? null,
    signal,
  });
  const nameMap = new Map(merchants.map((m) => [m.id, m.name]));
  const missingIds = Array.from(
    new Set(
      page.items
        .map((row) => row.merchantId ?? "")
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
    items: page.items.map((row) => formatPlatformOrder(row, nameMap)),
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
  const mId = raw?.merchantId ?? "";
  if (mId && !nameMap.has(mId)) {
    const shop = await fetchShopSafe(mId, "platform", signal);
    if (shop?.shopName) nameMap.set(mId, shop.shopName);
  }
  return formatPlatformOrder(raw, nameMap);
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
        return formatQuoteSummary(row, row._lot);
      }
      const lot = await httpClient
        .request<ClearanceLotResponseDTO>(
          `/api/resources/lots/${encodeURIComponent(row.lotId ?? "")}`,
          { signal: options.signal },
          { surface: "platform" },
        )
        .catch(() => undefined);
      return formatQuoteSummary(row, lot);
    }),
  );
  return { items, nextCursor: page.nextCursor ?? null };
}

export async function fetchPlatformOrderShipmentsPage(options: {
  orderId: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<ShipmentResponseDTO>> {
  return httpClient.queryPage<ShipmentResponseDTO>({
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
): Promise<ShipmentResponseDTO> {
  return httpClient.request<ShipmentResponseDTO>(
    `/api/resources/shipments/${encodeURIComponent(shipmentId)}`,
    { signal },
    { surface: "platform" },
  );
}

export function usePlatformOrdersQuery(
  userId: string | null | undefined,
  options: {
    enabled?: boolean;
    merchants?: readonly Merchant[];
    phone?: string;
  } = {},
) {
  const { enabled = true, merchants = [], phone } = options;
  const trimmedPhone = phone?.trim() || "";
  return useInfiniteQuery<PagedResponse<Order>>(
    {
      queryKey: trimmedPhone
        ? [...platformQueryKeys.orders(userId), { phone: trimmedPhone }]
        : platformQueryKeys.orders(userId),
      enabled,
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        fetchPlatformOrdersPage({
          merchants,
          phone: trimmedPhone || undefined,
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
