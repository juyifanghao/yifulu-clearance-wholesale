import { useInfiniteQuery } from "@tanstack/react-query";
import type {
  CommandResponsesClearanceLot,
  CommandResponsesShipment,
  EnrichedQUOTESStaff,
  FinanceOrderResponseDTO,
} from "../../generated/contracts";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import {
  buildMerchantNameMap,
  mapOrder,
  mapQuote,
  text,
} from "../../services/apiMappers";
import { httpClient, type PagedResponse } from "../../services/httpClient";
import type { Merchant, Order, Product, Quote } from "../../types";
import { platformQueryKeys } from "./platformDashboardQueries";
import { fetchShopSafe } from "./platformMerchantsQueries";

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
