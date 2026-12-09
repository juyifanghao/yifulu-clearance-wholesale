import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { ReadResponsesTrackingResult } from "../generated/contracts";
import { RUNTIME_HEALTH_QUERY_KEY, useAppQueryClient } from "../hooks/useAppQueryClient";
import { api } from "../services/api";
import { isRecord } from "../services/apiBoundary";
import { httpClient, type PagedResponse } from "../services/httpClient";
import type {
  FulfillmentDispatchItem,
  HealthStatus,
  SupplierShipmentItem,
  WaybillIssueResult,
} from "../types";
import { queryKeys } from "./queryKeys";
import { useCommandMutation } from "./useCommandMutation";

export function normalizeSupplierShipment(raw: unknown): SupplierShipmentItem {
  const r = isRecord(raw) ? raw : {};
  const strOrNull = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    id: String(r.id ?? ""),
    version: typeof r.version === "number" ? r.version : 0,
    orderId: String(r.orderId ?? ""),
    merchantId: String(r.merchantId ?? ""),
    supplierId: strOrNull(r.supplierId),
    dispatchId: strOrNull(r.dispatchId),
    fulfillmentMode: strOrNull(r.fulfillmentMode),
    trackingSource: strOrNull(r.trackingSource),
    carrier: typeof r.carrier === "string" ? r.carrier : "",
    carrierCode: strOrNull(r.carrierCode),
    trackingNo: typeof r.trackingNo === "string" ? r.trackingNo : "",
    trackingCorrectionCount:
      typeof r.trackingCorrectionCount === "number" ? r.trackingCorrectionCount : 0,
    previousTrackingNo: strOrNull(r.previousTrackingNo),
    quantities: isRecord(r.quantities) ? (r.quantities as Record<string, number>) : undefined,
    received: isRecord(r.received) ? (r.received as Record<string, number>) : undefined,
  };
}

export function flattenInfinitePages<T extends { id: string }>(
  pages?: ReadonlyArray<PagedResponse<T>>,
): T[] {
  if (!pages?.length) return [];
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const page of pages) {
    for (const item of page.items) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
  }
  return merged;
}

export function useSupplierHealthQuery() {
  return useQuery<HealthStatus>(
    { queryKey: RUNTIME_HEALTH_QUERY_KEY, queryFn: () => api.health(), staleTime: 60_000 },
    useAppQueryClient(),
  );
}

export function useSupplierDispatchesQuery(userId: string | null | undefined, supplierId: string) {
  return useInfiniteQuery<PagedResponse<FulfillmentDispatchItem>>(
    {
      queryKey: queryKeys.supplier.resource(userId, supplierId, "dispatches"),
      enabled: Boolean(supplierId),
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        httpClient.queryPage<FulfillmentDispatchItem>({
          view: "dispatches",
          scope: "supplier",
          surface: "supplier",
          supplierId,
          cursor: typeof pageParam === "string" ? pageParam : null,
          signal,
        }),
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    },
    useAppQueryClient(),
  );
}

export function useSupplierShipmentsQuery(userId: string | null | undefined, supplierId: string) {
  return useInfiniteQuery<PagedResponse<SupplierShipmentItem>>(
    {
      queryKey: queryKeys.supplier.resource(userId, supplierId, "shipments"),
      enabled: Boolean(supplierId),
      initialPageParam: null as string | null,
      queryFn: async ({ pageParam, signal }) => {
        const page = await httpClient.queryPage<unknown>({
          view: "shipments",
          scope: "supplier",
          surface: "supplier",
          supplierId,
          cursor: typeof pageParam === "string" ? pageParam : null,
          signal,
        });
        return { items: page.items.map(normalizeSupplierShipment), nextCursor: page.nextCursor };
      },
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    },
    useAppQueryClient(),
  );
}

export function useSupplierShipmentTrackingQuery(
  userId: string | null | undefined,
  supplierId: string,
  shipmentId: string | null,
) {
  return useQuery<ReadResponsesTrackingResult>(
    {
      queryKey: queryKeys.supplier.resource(userId, supplierId, "tracking", {
        shipmentId: shipmentId ?? "",
      }),
      enabled: Boolean(supplierId && shipmentId),
      queryFn: ({ signal }) =>
        httpClient.request<ReadResponsesTrackingResult>(
          `/api/shipments/${encodeURIComponent(shipmentId ?? "")}/tracking`,
          { signal },
          { surface: "supplier" },
        ),
    },
    useAppQueryClient(),
  );
}

export interface IssueSupplierWaybillVariables {
  supplierId: string;
  dispatchId: string;
  carrierCode: string;
  shippedQuantity: number;
}

export function useIssueSupplierWaybillMutation(options?: {
  onSuccess?: (data: WaybillIssueResult, variables: IssueSupplierWaybillVariables) => void;
  onError?: (error: unknown) => void;
}) {
  return useCommandMutation<IssueSupplierWaybillVariables, WaybillIssueResult>({
    mutationFn: (vars) =>
      httpClient.request<WaybillIssueResult>(
        "/api/waybills/issue",
        {
          method: "POST",
          headers: {
            "Idempotency-Key": `waybill-${vars.dispatchId}-${vars.shippedQuantity}-${vars.carrierCode}`,
          },
          body: JSON.stringify({
            supplierId: vars.supplierId,
            dispatchId: vars.dispatchId,
            carrierCode: vars.carrierCode,
          }),
        },
        { surface: "supplier" },
      ),
    onSuccess: options?.onSuccess,
    onError: (err) => options?.onError?.(err),
  });
}

const supplierDataPrefixes = (userId: string | null | undefined, supplierId: string) => [
  queryKeys.supplier.resourcePrefix(userId, supplierId, "dispatches"),
  queryKeys.supplier.resourcePrefix(userId, supplierId, "shipments"),
];

export function useSupplierShipDispatchMutation(
  userId: string | null | undefined,
  supplierId: string,
  options?: { onSuccess?: () => void | Promise<void>; onError?: (error: unknown) => void },
) {
  return useCommandMutation({
    command: "dispatch.ship",
    surface: "supplier",
    invalidateKeys: supplierDataPrefixes(userId, supplierId),
    onSuccess: () => options?.onSuccess?.(),
    onError: (err) => options?.onError?.(err),
  });
}

export function useSupplierCorrectTrackingMutation(
  userId: string | null | undefined,
  supplierId: string,
  options?: { onSuccess?: () => void | Promise<void>; onError?: (error: unknown) => void },
) {
  return useCommandMutation({
    command: "shipment.correctTracking",
    surface: "supplier",
    invalidateKeys: supplierDataPrefixes(userId, supplierId),
    onSuccess: () => options?.onSuccess?.(),
    onError: (err) => options?.onError?.(err),
  });
}
