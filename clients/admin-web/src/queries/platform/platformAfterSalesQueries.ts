import { useInfiniteQuery } from "@tanstack/react-query";
import type {
  CommandResponsesAfterSalesCase,
  EnrichedAFTER_SALESStaff,
  FinanceOrderResponseDTO,
} from "../../generated/contracts";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import { mapAfterSales, text } from "../../services/apiMappers";
import { httpClient, type PagedResponse } from "../../services/httpClient";
import type { AfterSalesItem } from "../../types";
import { financeQueryKeys } from "../financeQueries";
import { useCommandMutation } from "../useCommandMutation";
import {
  platformQueryKeys,
  type PlatformMutationCallbacks,
} from "./platformDashboardQueries";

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
