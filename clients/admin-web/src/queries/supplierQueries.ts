import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
  ShipmentResponseDTO,
  TrackingResultResponseDTO,
} from "../generated/contracts";
import { RUNTIME_HEALTH_QUERY_KEY, useAppQueryClient } from "../hooks/useAppQueryClient";
import { api } from "../services/api";
import { httpClient, type PagedResponse } from "../services/httpClient";
import type {
  FulfillmentDispatchItem,
  HealthStatus,
  SupplierShipmentItem,
  WaybillIssueResult,
} from "../types";
import { queryKeys } from "./queryKeys";
import { useCommandMutation } from "./useCommandMutation";

export function normalizeSupplierShipment(
  raw: Partial<ShipmentResponseDTO>,
): SupplierShipmentItem {
  return {
    id: raw.id ?? "",
    version: typeof raw.version === "number" ? raw.version : 0,
    orderId: raw.orderId ?? "",
    merchantId: raw.merchantId ?? "",
    supplierId: raw.supplierId ?? null,
    dispatchId: raw.dispatchId ?? null,
    fulfillmentMode: raw.fulfillmentMode ?? null,
    trackingSource: raw.trackingSource ?? null,
    carrier: raw.carrier ?? "",
    carrierCode: raw.carrierCode ?? null,
    trackingNo: raw.trackingNo ?? "",
    trackingCorrectionCount:
      typeof raw.trackingCorrectionCount === "number"
        ? raw.trackingCorrectionCount
        : 0,
    previousTrackingNo: raw.previousTrackingNo ?? null,
    quantities: raw.quantities,
    received: raw.received,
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
    {
      queryKey: RUNTIME_HEALTH_QUERY_KEY,
      queryFn: ({ signal }) => api.health(signal),
      staleTime: 60_000,
    },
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
        const page = await httpClient.queryPage<ShipmentResponseDTO>({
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
  return useQuery<TrackingResultResponseDTO>(
    {
      queryKey: queryKeys.supplier.resource(userId, supplierId, "tracking", {
        shipmentId: shipmentId ?? "",
      }),
      enabled: Boolean(supplierId && shipmentId),
      queryFn: ({ signal }) =>
        httpClient.request(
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
      httpClient.request(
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
