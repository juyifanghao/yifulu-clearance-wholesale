import { isRecord } from "../../../services/apiBoundary";
import { api } from "../../../services/api";
import type {
  FulfillmentDispatchItem,
  SupplierItem,
  SupplierShipmentItem,
} from "../../../types";
import { merchantQueryPage, type PagedResult } from "../merchantApi";

export async function loadMerchantSuppliers(
  merchantId: string,
  signal?: AbortSignal,
): Promise<SupplierItem[]> {
  if (!api.isLive()) {
    return [
      {
        id: "sup-demo-1",
        version: 0,
        merchantId,
        name: "义乌源头日百直发一厂",
        contactName: "陈厂长",
        contactPhone: "13800138101",
        state: "ACTIVE",
        memberUserIds: [],
        note: "16:00 前截单当日揽收",
      },
      {
        id: "sup-demo-2",
        version: 0,
        merchantId,
        name: "佛山精工五金代发云仓",
        contactName: "周主管",
        contactPhone: "13900139202",
        state: "ACTIVE",
        memberUserIds: [],
        note: "默认发顺丰/中通快运",
      },
    ];
  }
  if (!merchantId) return [];
  const page = await merchantQueryPage<SupplierItem>({
    view: "suppliers",
    scope: "merchant",
    merchantId,
    signal,
  });
  return page.items;
}

export function dispatchQuantity(
  dispatch: FulfillmentDispatchItem,
  line: FulfillmentDispatchItem["lines"][number],
): number {
  return line.quantity - (dispatch.refunded?.[line.lineId] ?? 0);
}

export async function loadSupplierDispatchesPage(
  supplierId: string,
  options?: {
    cursor?: string | null;
    state?: string;
    signal?: AbortSignal;
  },
): Promise<PagedResult<FulfillmentDispatchItem>> {
  if (!api.isLive() || !supplierId) {
    return { items: [], nextCursor: null };
  }
  return merchantQueryPage<FulfillmentDispatchItem>({
    view: "dispatches",
    scope: "supplier",
    supplierId,
    state: options?.state,
    cursor: options?.cursor,
    signal: options?.signal,
  });
}

export function normalizeSupplierShipment(raw: unknown): SupplierShipmentItem {
  const record = isRecord(raw) ? raw : {};
  return {
    id: String(record.id ?? ""),
    version: typeof record.version === "number" ? record.version : 0,
    orderId: String(record.orderId ?? ""),
    merchantId: String(record.merchantId ?? ""),
    supplierId:
      typeof record.supplierId === "string" ? record.supplierId : null,
    dispatchId:
      typeof record.dispatchId === "string" ? record.dispatchId : null,
    fulfillmentMode:
      typeof record.fulfillmentMode === "string"
        ? record.fulfillmentMode
        : null,
    trackingSource:
      typeof record.trackingSource === "string" ? record.trackingSource : null,
    carrier: typeof record.carrier === "string" ? record.carrier : "",
    carrierCode:
      typeof record.carrierCode === "string" ? record.carrierCode : null,
    trackingNo: typeof record.trackingNo === "string" ? record.trackingNo : "",
    trackingCorrectionCount:
      typeof record.trackingCorrectionCount === "number"
        ? record.trackingCorrectionCount
        : 0,
    previousTrackingNo:
      typeof record.previousTrackingNo === "string"
        ? record.previousTrackingNo
        : null,
    quantities: isRecord(record.quantities)
      ? (record.quantities as Record<string, number>)
      : undefined,
    received: isRecord(record.received)
      ? (record.received as Record<string, number>)
      : undefined,
  };
}

export async function loadSupplierShipmentsPage(
  supplierId: string,
  options?: {
    cursor?: string | null;
    state?: string;
    signal?: AbortSignal;
  },
): Promise<PagedResult<SupplierShipmentItem>> {
  if (!api.isLive() || !supplierId) {
    return { items: [], nextCursor: null };
  }
  const page = await merchantQueryPage<unknown>({
    view: "shipments",
    scope: "supplier",
    supplierId,
    state: options?.state,
    cursor: options?.cursor,
    signal: options?.signal,
  });
  return {
    items: page.items.map(normalizeSupplierShipment),
    nextCursor: page.nextCursor,
  };
}

export async function loadMerchantDispatchesPage(
  merchantId: string,
  options?: {
    supplierId?: string;
    cursor?: string | null;
    signal?: AbortSignal;
  },
): Promise<PagedResult<FulfillmentDispatchItem>> {
  if (!api.isLive() || !merchantId) {
    return { items: [], nextCursor: null };
  }
  return merchantQueryPage<FulfillmentDispatchItem>({
    view: "dispatches",
    scope: "merchant",
    merchantId,
    supplierId: options?.supplierId,
    cursor: options?.cursor,
    signal: options?.signal,
  });
}
