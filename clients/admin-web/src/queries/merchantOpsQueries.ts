import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  EXPRESS_CARRIER_OPTIONS,
  dispatchQuantity,
  resolveCarrierCode,
} from "../constants/trackingSources";
import { summarizeAfterSalesLines } from "../domain/afterSalesTimeline";
import { validateQuoteUnitPrice } from "../domain/clearanceValidity";
import {
  formatShanghaiDate,
  formatShanghaiDateTime,
} from "../domain/dateTime";
import { buildSurfaceErrorDictionary } from "../domain/errorCatalog";
import { centsToYuan } from "../domain/money";
import { mapTradeOrder, type RawTradeOrder } from "../domain/orderModel";
import type {
  AfterSalesCaseResponseDTO,
  AppointmentResponseDTO,
  ClearanceLotResponseDTO,
  CommandPayloads,
  EnrichedAFTER_SALESStaff,
  EnrichedAPPOINTMENTSStaff,
  FinanceOrderResponseDTO,
  FulfillmentMode,
  RefundOrderResponseDTO,
  ShipmentResponseDTO,
  SupplierResponseDTO,
  TimelineEntryResponseDTO,
  TrackingResultResponseDTO,
} from "../generated/contracts";
import { useAppQueryClient } from "../hooks/useAppQueryClient";
import { api } from "../services/api";
import { isRecord } from "../services/apiBoundary";
import { configuredBase, getAuthToken } from "../services/apiCore";
import {
  formatClientError,
  httpClient,
  type PagedResponse,
} from "../services/httpClient";
import { captureSessionSnapshot } from "../services/sessionGuard";
import type {
  FulfillmentDispatchItem,
  Order,
  Quote,
  SupplierReconciliationReport,
  WaybillIssueResult,
  WechatShippingSyncItem,
} from "../types";
import {
  extractMainlandMobile,
  formatBuyerContact,
  shortCode,
} from "../utils/format";
import { queryKeys } from "./queryKeys";
import { useCommandMutation } from "./useCommandMutation";

export { EXPRESS_CARRIER_OPTIONS, dispatchQuantity, resolveCarrierCode };

export const MERCHANT_ERROR_MESSAGES = buildSurfaceErrorDictionary("merchant");

/* ==========================================================================
   Ops Domain View Types (Shipping, Appointments, After-Sales, Suppliers)
   ========================================================================== */

export interface MerchantShipment {
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  orderId: string;
  method: "SHIP" | "PICKUP";
  quantities: Record<string, number>;
  received: Record<string, number>;
  carrier: string;
  carrierCode: string;
  trackingNo: string;
  trackingCorrectionCount: number;
  previousCarrier: string;
  previousTrackingNo: string;
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  pickupLocation: string;
  pickupExpiresAt: string;
  state:
    | "READY"
    | "SHIPPED"
    | "PARTIALLY_RECEIVED"
    | "RECEIVED"
    | "CANCELLED"
    | "REFUNDED";
}

export interface PickupCodeLookupLine {
  lineId: string;
  title: string;
  shipmentQty: number;
  orderedQty: number;
  receivedQty: number;
}

export interface PickupCodeLookupPreview {
  shipmentId: string;
  orderId: string;
  merchantId: string;
  receiver: string;
  phone: string;
  pickupLocation: string;
  pickupExpiresAt: string;
  lines: PickupCodeLookupLine[];
  willCompleteOrder: boolean;
}

export interface MerchantAppointmentItem {
  id: string;
  version: number;
  ownerId: string;
  buyerDisplay: string;
  contactPhone?: string;
  merchantId: string;
  lotId: string;
  lotTitle: string;
  requestedAt: string;
  message: string;
  state: string;
  reply: string;
}

export type AfterSalesTimelineEntry = TimelineEntryResponseDTO;

export interface MerchantAfterSalesDetail {
  id: string;
  version: number;
  ownerId: string;
  buyerDisplay?: string;
  merchantId: string;
  orderId: string;
  type: "REFUND_ONLY" | "RETURN_REFUND";
  resolutionMode?: string;
  quantities: Record<string, number>;
  lineCents: Record<string, number>;
  lineTitles?: Record<string, string>;
  counterLineAmountsCents?: Record<string, number>;
  assetClaims?: Array<{
    assetRef: string;
    damagedQty: number;
    agreedAmountCents: number;
  }>;
  freightCents: number;
  totalRefundCents: number;
  reason: string;
  evidenceIds: string[];
  state: string;
  decisionReason: string;
  returnCarrier: string;
  returnTracking: string;
  createdAt: string;
  reviewDeadline: string;
  timeline: AfterSalesTimelineEntry[];
  orderLinesSummary: string;
  orderTotalCents: number;
  refundId?: string;
  refundState?: string;
}

/* ==========================================================================
   Multi-Tenant Ops Query Keys
   ========================================================================== */

export const merchantOpsQueryKeys = {
  shipmentsPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "shipments"),
  shipments: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "shipments"),
  readyPickupShipments: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "shipments", {
      state: "READY",
    }),
  wechatShippingPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "wechatShipping"),
  wechatShipping: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "wechatShipping"),
  appointmentsPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "appointments"),
  appointments: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "appointments"),
  afterSalesCasesPrefix: (
    userId?: string | null,
    merchantId?: string | null,
  ) => queryKeys.merchant.resourcePrefix(userId, merchantId, "afterSalesCases"),
  afterSalesCases: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "afterSalesCases"),
  suppliersPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "suppliers"),
  dispatchesPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "dispatches"),
  dispatches: (
    userId?: string | null,
    merchantId?: string | null,
    supplierId?: string | null,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "dispatches", {
      supplierId: supplierId ?? "",
    }),
  reconciliationPrefix: (
    userId?: string | null,
    merchantId?: string | null,
  ) => queryKeys.merchant.resourcePrefix(userId, merchantId, "reconciliation"),
  reconciliation: (
    userId?: string | null,
    merchantId?: string | null,
    supplierId?: string | null,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "reconciliation", {
      supplierId: supplierId ?? "",
    }),
  runtimeHealth: (userId?: string | null) =>
    queryKeys.merchant.resource(userId, "global", "runtimeHealth"),
} as const;

function isAbortLike(cause: unknown): boolean {
  if (!cause || typeof cause !== "object") return false;
  const candidate = cause as { name?: unknown; code?: unknown };
  return (
    candidate.name === "AbortError" ||
    candidate.code === "ERR_CANCELED" ||
    candidate.code === 20
  );
}

/* ==========================================================================
   Pure Mappers & Read Fetchers
   ========================================================================== */

export function mapMerchantShipment(
  raw: ShipmentResponseDTO,
  fallbackMerchantId = "",
): MerchantShipment {
  return {
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    ownerId: String(raw?.ownerId ?? ""),
    merchantId: String(raw?.merchantId ?? fallbackMerchantId),
    orderId: String(raw?.orderId ?? ""),
    method: raw?.method === "PICKUP" ? "PICKUP" : "SHIP",
    quantities:
      raw?.quantities && typeof raw.quantities === "object"
        ? raw.quantities
        : {},
    received:
      raw?.received && typeof raw.received === "object" ? raw.received : {},
    carrier: String(raw?.carrier ?? ""),
    carrierCode: String(raw?.carrierCode ?? ""),
    trackingNo: String(raw?.trackingNo ?? ""),
    trackingCorrectionCount: Number(raw?.trackingCorrectionCount ?? 0),
    previousCarrier: String(raw?.previousCarrier ?? ""),
    previousTrackingNo: String(raw?.previousTrackingNo ?? ""),
    fulfillmentMode:
      raw?.fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? "SUPPLIER_DROPSHIP"
        : "COMPANY_WAREHOUSE",
    supplierId: String(raw?.supplierId ?? ""),
    pickupLocation: String(raw?.pickupLocation ?? ""),
    pickupExpiresAt: String(raw?.pickupExpiresAt ?? ""),
    state: ((typeof raw?.state === "string" && raw.state.trim()) ||
      "SHIPPED") as MerchantShipment["state"],
  };
}

export function mapTradeOrderToOrder(
  raw: RawTradeOrder,
  existingOrder?: Order,
  fallbackMerchantName = "当前商家",
): Order {
  return mapTradeOrder(raw, {
    existingOrder,
    merchantName: existingOrder?.merchant || fallbackMerchantName,
  });
}

export async function fetchMerchantOrderById(options: {
  orderId: string;
  existingOrder?: Order;
  fallbackMerchantName?: string;
  signal?: AbortSignal;
}): Promise<Order> {
  const raw = await httpClient.request<FinanceOrderResponseDTO>(
    `/api/resources/orders/${encodeURIComponent(options.orderId)}`,
    { signal: options.signal },
    { surface: "merchant" },
  );
  return mapTradeOrderToOrder(
    raw,
    options.existingOrder,
    options.fallbackMerchantName,
  );
}

export async function fetchMerchantShipmentsPage(options: {
  merchantId: string;
  state?: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<MerchantShipment>> {
  if (!options.merchantId) {
    return { items: [], nextCursor: null };
  }
  const page = await httpClient.queryPage<ShipmentResponseDTO>({
    view: "shipments",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    state: options.state,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
  return {
    items: page.items.map((raw) =>
      mapMerchantShipment(raw, options.merchantId),
    ),
    nextCursor: page.nextCursor ?? null,
  };
}

export async function fetchMerchantWechatShippingPage(options: {
  merchantId: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<WechatShippingSyncItem>> {
  if (!options.merchantId) {
    return { items: [], nextCursor: null };
  }
  return httpClient.queryPage<WechatShippingSyncItem>({
    view: "wechatShipping",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
}

export async function fetchMerchantShipmentTracking(
  shipmentId: string,
  signal?: AbortSignal,
): Promise<TrackingResultResponseDTO> {
  return httpClient.request(
    `/api/shipments/${encodeURIComponent(shipmentId)}/tracking`,
    { signal },
    { surface: "merchant" },
  );
}

type RawPickupCodeLookupResponse = Partial<
  Omit<PickupCodeLookupPreview, "lines">
> & {
  lines?: Partial<PickupCodeLookupLine>[];
};

export async function lookupPickupCode(
  merchantId: string,
  code: string,
): Promise<PickupCodeLookupPreview> {
  const trimmed = code.trim();
  if (!/^\d{8}$/.test(trimmed)) {
    const err = new Error(
      MERCHANT_ERROR_MESSAGES.INVALID_PICKUP_CODE,
    ) as Error & { code?: string };
    err.code = "INVALID_PICKUP_CODE";
    throw err;
  }
  const raw = await httpClient.request<RawPickupCodeLookupResponse>(
    "/api/pickup-code/lookup",
    {
      method: "POST",
      body: JSON.stringify({ merchantId, code: trimmed }),
    },
    { surface: "merchant" },
  );
  return {
    shipmentId: String(raw?.shipmentId ?? ""),
    orderId: String(raw?.orderId ?? ""),
    merchantId: String(raw?.merchantId ?? merchantId),
    receiver: String(raw?.receiver ?? ""),
    phone: String(raw?.phone ?? ""),
    pickupLocation: String(raw?.pickupLocation ?? ""),
    pickupExpiresAt: String(raw?.pickupExpiresAt ?? ""),
    lines: Array.isArray(raw?.lines)
      ? raw.lines.map((line) => ({
          lineId: String(line?.lineId ?? ""),
          title: String(line?.title ?? "自提商品"),
          shipmentQty: Number(line?.shipmentQty ?? 0),
          orderedQty: Number(line?.orderedQty ?? 0),
          receivedQty: Number(line?.receivedQty ?? 0),
        }))
      : [],
    willCompleteOrder: Boolean(raw?.willCompleteOrder),
  };
}

export async function shipMerchantOrder(
  order: Order,
  payload: {
    quantities: Record<string, number>;
    carrier: string;
    carrierCode?: string;
    trackingNo: string;
    pickupLocation: string;
    pickupExpiresAt?: string | null;
  },
): Promise<Order> {
  const resolvedCode =
    order.delivery === "物流"
      ? (payload.carrierCode ?? resolveCarrierCode(payload.carrier))
      : "";
  await httpClient.command(
    "shipment.create",
    {
      orderId: order.id,
      quantities: payload.quantities,
      carrier: payload.carrier,
      carrierCode: resolvedCode || null,
      trackingNo: payload.trackingNo,
      pickupLocation: payload.pickupLocation,
      // Express shipments must send null (not "") so backend Instant.parse accepts the payload.
      pickupExpiresAt: (payload.pickupExpiresAt?.trim() ||
        null) as unknown as string,
    },
    { surface: "merchant" },
  );
  return fetchMerchantOrderById({
    orderId: order.id,
    existingOrder: order,
    fallbackMerchantName: order.merchant,
  });
}

function mapAppointmentRecord(
  raw: AppointmentResponseDTO | EnrichedAPPOINTMENTSStaff,
  fallbackMerchantId: string,
  lotTitleMap?: ReadonlyMap<string, string>,
  fallbackLotTitle?: string,
): MerchantAppointmentItem {
  const ownerId = String(raw?.ownerId ?? "");
  const lotId = String(raw?.lotId ?? "");
  const msg = String(raw?.message ?? "");
  const contactPhone = String(
    (raw as { contactPhone?: string | null })?.contactPhone ?? "",
  ).trim();
  const extractedPhone = contactPhone || extractMainlandMobile(msg);
  const fallbackBuyer = ownerId
    ? `采购商 #${shortCode(ownerId, 6)}`
    : "采购客户";
  const buyerDisplay = extractedPhone
    ? formatBuyerContact("", extractedPhone, fallbackBuyer)
    : fallbackBuyer;
  const enrichedLotTitle = String(
    (raw as EnrichedAPPOINTMENTSStaff)?._lotTitle ?? "",
  ).trim();
  return {
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    ownerId,
    buyerDisplay,
    contactPhone: extractedPhone || undefined,
    merchantId: String(raw?.merchantId ?? fallbackMerchantId),
    lotId,
    lotTitle:
      enrichedLotTitle ||
      lotTitleMap?.get(lotId) ||
      fallbackLotTitle?.trim() ||
      (lotId ? `清仓批次 #${shortCode(lotId, 6)}` : "清仓物资批次"),
    requestedAt: String(raw?.requestedAt ?? ""),
    message: msg,
    state: String(raw?.state ?? "REQUESTED"),
    reply: String(raw?.reply ?? ""),
  };
}

export async function fetchMerchantAppointmentsPage(options: {
  merchantId: string;
  cursor?: string | null;
  lotTitleMap?: ReadonlyMap<string, string>;
  canFetchLotDetail?: boolean;
  signal?: AbortSignal;
}): Promise<PagedResponse<MerchantAppointmentItem>> {
  if (!options.merchantId) {
    return { items: [], nextCursor: null };
  }
  const page = await httpClient.queryPage<EnrichedAPPOINTMENTSStaff>({
    view: "appointments",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    enrich: true,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });

  const resolvedTitles = new Map<string, string>(options.lotTitleMap ?? []);
  const missingLotIds =
    options.canFetchLotDetail === false
      ? []
      : Array.from(
          new Set(
            page.items
              .filter((r) => !String(r?._lotTitle ?? "").trim())
              .map((r) => String(r?.lotId ?? ""))
              .filter((id) => id && !resolvedTitles.has(id)),
          ),
        );
  if (missingLotIds.length > 0) {
    await Promise.all(
      missingLotIds.map(async (lotId) => {
        const lot = await httpClient
          .request<ClearanceLotResponseDTO>(
            `/api/resources/lots/${encodeURIComponent(lotId)}`,
            { signal: options.signal },
            { surface: "merchant" },
          )
          .catch((err: unknown) => {
            if (isAbortLike(err)) throw err;
            return null;
          });
        if (lot?.title) {
          resolvedTitles.set(lotId, String(lot.title));
        }
      }),
    );
  }

  return {
    items: page.items.map((raw) =>
      mapAppointmentRecord(raw, options.merchantId, resolvedTitles),
    ),
    nextCursor: page.nextCursor ?? null,
  };
}

export async function loadMerchantAppointments(
  merchantId: string,
  options?: {
    cursor?: string | null;
    lotTitleMap?: ReadonlyMap<string, string>;
    signal?: AbortSignal;
  },
): Promise<PagedResponse<MerchantAppointmentItem>> {
  return fetchMerchantAppointmentsPage({
    merchantId,
    cursor: options?.cursor,
    lotTitleMap: options?.lotTitleMap,
    signal: options?.signal,
  });
}

function mapEnrichedAfterSales(
  raw: EnrichedAFTER_SALESStaff,
  fallbackMerchantId: string,
): MerchantAfterSalesDetail {
  const order = raw?._order ?? null;
  const refund = raw?._refund ?? null;
  const orderId = String(raw?.orderId ?? "");
  const quantities: Record<string, number> = {};
  if (
    raw?.allocation?.quantities &&
    typeof raw.allocation.quantities === "object"
  ) {
    for (const [k, v] of Object.entries(raw.allocation.quantities)) {
      quantities[k] = Number(v ?? 0);
    }
  }
  const lineCents: Record<string, number> = {};
  let goodsSum = 0;
  if (raw?.allocation?.cents && typeof raw.allocation.cents === "object") {
    for (const [k, v] of Object.entries(raw.allocation.cents)) {
      const num = Number(v ?? 0);
      lineCents[k] = num;
      goodsSum += num;
    }
  }
  const state = String(raw?.state ?? "APPLIED");
  const counterLineAmountsCents: Record<string, number> = {};
  if (
    state === "COUNTER_OFFERED" &&
    raw?.counterLineAmountsCents &&
    typeof raw.counterLineAmountsCents === "object"
  ) {
    for (const [k, v] of Object.entries(raw.counterLineAmountsCents)) {
      const num = Number(v ?? 0);
      if (num > 0) counterLineAmountsCents[k] = num;
    }
  }
  const assetClaims = Array.isArray(raw?.assetClaims)
    ? raw.assetClaims.map((claim) => ({
        assetRef: String(claim?.assetRef ?? ""),
        damagedQty: Number(claim?.damagedQty ?? 0),
        agreedAmountCents: Number(claim?.agreedAmountCents ?? 0),
      }))
    : [];
  const freightCents = Number(raw?.allocation?.freightCents ?? 0);
  const totalRefundCents = goodsSum + freightCents;
  const orderLines = Array.isArray(order?.lines) ? order.lines : [];
  const lineTitles: Record<string, string> = {};
  for (const line of orderLines) {
    const key = String(
      line?.lineId ?? (isRecord(line) ? line.id : undefined) ?? "",
    );
    const title = typeof line?.title === "string" ? line.title.trim() : "";
    if (key && title) {
      lineTitles[key] = title;
    }
  }
  const orderLinesSummary = summarizeAfterSalesLines(
    orderLines.map((line) => ({
      lineId: String(
        line?.lineId ?? (isRecord(line) ? line.id : undefined) ?? "",
      ),
      title: String(line?.title ?? "商品"),
      quantity: Number(line?.quantity ?? 1),
    })),
    raw?.allocation?.quantities,
    "订单商品",
    raw?.allocation?.cents,
  );
  const ownerIdStr = String(raw?.ownerId ?? "");
  const fallbackBuyer = ownerIdStr
    ? `采购商 #${shortCode(ownerIdStr, 6)}`
    : "采购客户";
  const buyerDisplay = order?.delivery
    ? formatBuyerContact(
        String(order.delivery.receiver ?? ""),
        String(order.delivery.phone ?? ""),
        fallbackBuyer,
      )
    : fallbackBuyer;
  return {
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    ownerId: ownerIdStr,
    buyerDisplay,
    merchantId: String(raw?.merchantId ?? fallbackMerchantId),
    orderId,
    type: raw?.type === "RETURN_REFUND" ? "RETURN_REFUND" : "REFUND_ONLY",
    resolutionMode: String(raw?.resolutionMode ?? "QUANTITY_REFUND"),
    quantities,
    lineCents,
    lineTitles: Object.keys(lineTitles).length > 0 ? lineTitles : undefined,
    counterLineAmountsCents,
    assetClaims,
    freightCents,
    totalRefundCents,
    reason: String(raw?.reason ?? ""),
    evidenceIds: Array.isArray(raw?.evidenceIds)
      ? raw.evidenceIds.map(String)
      : [],
    state: String(raw?.state ?? "APPLIED"),
    decisionReason: String(raw?.decisionReason ?? ""),
    returnCarrier: String(raw?.returnCarrier ?? ""),
    returnTracking: String(raw?.returnTracking ?? ""),
    createdAt: String(raw?.createdAt ?? ""),
    reviewDeadline: String(raw?.reviewDeadline ?? ""),
    timeline: Array.isArray(raw?.timeline)
      ? raw.timeline.map((entry) => ({
          occurredAt: String(entry.occurredAt ?? ""),
          actorId: String(entry.actorId ?? ""),
          actorRole: String(entry.actorRole ?? ""),
          action: String(entry.action ?? ""),
          targetState: String(entry.targetState ?? ""),
          note: String(entry.note ?? ""),
        }))
      : [],
    orderLinesSummary,
    orderTotalCents: Number(order?.totalCents ?? totalRefundCents),
    refundId: refund?.id ? String(refund.id) : undefined,
    refundState: refund?.state ? String(refund.state) : undefined,
  };
}

export async function fetchMerchantAfterSalesCasesPage(options: {
  merchantId: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<MerchantAfterSalesDetail>> {
  if (!options.merchantId) {
    return { items: [], nextCursor: null };
  }
  const page = await httpClient.queryPage<EnrichedAFTER_SALESStaff>({
    view: "aftersales",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    cursor: options.cursor ?? null,
    enrich: true,
    signal: options.signal,
  });
  return {
    items: page.items.map((raw) =>
      mapEnrichedAfterSales(raw, options.merchantId),
    ),
    nextCursor: page.nextCursor ?? null,
  };
}

export async function loadMerchantAfterSales(
  merchantId: string,
  options?: {
    cursor?: string | null;
    signal?: AbortSignal;
  },
): Promise<PagedResponse<MerchantAfterSalesDetail>> {
  return fetchMerchantAfterSalesCasesPage({
    merchantId,
    cursor: options?.cursor,
    signal: options?.signal,
  });
}

export async function fetchMerchantDispatchesPage(options: {
  merchantId: string;
  supplierId?: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<FulfillmentDispatchItem>> {
  if (!options.merchantId) {
    return { items: [], nextCursor: null };
  }
  return httpClient.queryPage<FulfillmentDispatchItem>({
    view: "dispatches",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    supplierId: options.supplierId || undefined,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
}

export async function fetchMerchantSupplierReconciliation(options: {
  merchantId: string;
  supplierId?: string;
  signal?: AbortSignal;
}): Promise<SupplierReconciliationReport | null> {
  if (!options.merchantId) return null;
  const params = new URLSearchParams({
    format: "json",
    merchantId: options.merchantId,
  });
  if (options.supplierId) {
    params.set("supplierId", options.supplierId);
  }
  return httpClient.request<SupplierReconciliationReport>(
    `/api/reports/supplier-reconciliation?${params.toString()}`,
    { signal: options.signal },
    { surface: "merchant" },
  );
}

export async function downloadMerchantSupplierReconciliationCsv(
  merchantId: string,
  supplierId?: string,
): Promise<void> {
  const params = new URLSearchParams({ format: "csv" });
  if (merchantId) params.set("merchantId", merchantId);
  if (supplierId) params.set("supplierId", supplierId);
  const headers = new Headers();
  const activeToken = getAuthToken() || captureSessionSnapshot().token;
  if (activeToken) headers.set("Authorization", `Bearer ${activeToken}`);
  const response = await fetch(
    `${configuredBase}/api/reports/supplier-reconciliation?${params.toString()}`,
    { headers, credentials: "include" },
  );
  if (!response.ok) {
    throw new Error(`对账 CSV 导出失败（${response.status}）`);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `supplier-reconciliation-${formatShanghaiDate()}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ==========================================================================
   TanStack Query Options & React Hooks
   ========================================================================== */

export function merchantShipmentsInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return infiniteQueryOptions({
    queryKey: merchantOpsQueryKeys.shipments(userId, merchantId),
    enabled: Boolean(enabled && merchantId),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantShipmentsPage({
        merchantId: merchantId ?? "",
        cursor: pageParam,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function useMerchantShipmentsQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useInfiniteQuery(
    merchantShipmentsInfiniteQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function merchantReadyPickupShipmentsInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return infiniteQueryOptions({
    queryKey: merchantOpsQueryKeys.readyPickupShipments(userId, merchantId),
    enabled: Boolean(enabled && merchantId),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantShipmentsPage({
        merchantId: merchantId ?? "",
        state: "READY",
        cursor: pageParam,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function useMerchantReadyPickupShipmentsQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useInfiniteQuery(
    merchantReadyPickupShipmentsInfiniteQueryOptions(
      userId,
      merchantId,
      enabled,
    ),
    useAppQueryClient(),
  );
}

export function merchantWechatShippingInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return infiniteQueryOptions({
    queryKey: merchantOpsQueryKeys.wechatShipping(userId, merchantId),
    enabled: Boolean(enabled && merchantId),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantWechatShippingPage({
        merchantId: merchantId ?? "",
        cursor: pageParam,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function useMerchantWechatShippingQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useInfiniteQuery(
    merchantWechatShippingInfiniteQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function merchantRuntimeHealthQueryOptions(
  userId: string | null | undefined,
  enabled = true,
) {
  return queryOptions({
    queryKey: merchantOpsQueryKeys.runtimeHealth(userId),
    enabled,
    staleTime: 60_000,
    queryFn: () => api.health(),
  });
}

export function useMerchantRuntimeHealthQuery(
  userId: string | null | undefined,
  enabled = true,
) {
  return useQuery(
    merchantRuntimeHealthQueryOptions(userId, enabled),
    useAppQueryClient(),
  );
}

export function merchantAppointmentsInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  lotTitleMap?: ReadonlyMap<string, string>,
  enabled = true,
) {
  return infiniteQueryOptions({
    queryKey: merchantOpsQueryKeys.appointments(userId, merchantId),
    enabled: Boolean(enabled && merchantId),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantAppointmentsPage({
        merchantId: merchantId ?? "",
        cursor: pageParam,
        lotTitleMap,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function useMerchantAppointmentsQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  lotTitleMap?: ReadonlyMap<string, string>,
  enabled = true,
) {
  return useInfiniteQuery(
    merchantAppointmentsInfiniteQueryOptions(
      userId,
      merchantId,
      lotTitleMap,
      enabled,
    ),
    useAppQueryClient(),
  );
}

export function merchantAfterSalesCasesInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return infiniteQueryOptions({
    queryKey: merchantOpsQueryKeys.afterSalesCases(userId, merchantId),
    enabled: Boolean(enabled && merchantId),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantAfterSalesCasesPage({
        merchantId: merchantId ?? "",
        cursor: pageParam,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function useMerchantAfterSalesCasesQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useInfiniteQuery(
    merchantAfterSalesCasesInfiniteQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function merchantDispatchesInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  supplierId?: string,
  enabled = true,
) {
  return infiniteQueryOptions({
    queryKey: merchantOpsQueryKeys.dispatches(userId, merchantId, supplierId),
    enabled: Boolean(enabled && merchantId),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantDispatchesPage({
        merchantId: merchantId ?? "",
        supplierId,
        cursor: pageParam,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function useMerchantDispatchesQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  supplierId?: string,
  enabled = true,
) {
  return useInfiniteQuery(
    merchantDispatchesInfiniteQueryOptions(
      userId,
      merchantId,
      supplierId,
      enabled,
    ),
    useAppQueryClient(),
  );
}

export function merchantSupplierReconciliationQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  supplierId?: string,
  enabled = true,
) {
  return queryOptions({
    queryKey: merchantOpsQueryKeys.reconciliation(
      userId,
      merchantId,
      supplierId,
    ),
    enabled: Boolean(enabled && merchantId),
    queryFn: ({ signal }) =>
      fetchMerchantSupplierReconciliation({
        merchantId: merchantId ?? "",
        supplierId,
        signal,
      }),
  });
}

export function useMerchantSupplierReconciliationQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  supplierId?: string,
  enabled = true,
) {
  return useQuery(
    merchantSupplierReconciliationQueryOptions(
      userId,
      merchantId,
      supplierId,
      enabled,
    ),
    useAppQueryClient(),
  );
}

/* ==========================================================================
   Ops Command Mutations (with synchronous mutex + multi-tenant invalidation)
   ========================================================================== */

export function useShipMerchantOrderMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    {
      order: Order;
      quantities: Record<string, number>;
      carrier: string;
      carrierCode?: string;
      trackingNo: string;
      pickupLocation: string;
      pickupExpiresAt?: string | null;
    },
    Order
  >({
    mutationFn: ({ order, ...payload }) => shipMerchantOrder(order, payload),
    invalidateKeys: [
      queryKeys.merchant.resourcePrefix(userId, merchantId, "orders"),
      merchantOpsQueryKeys.shipmentsPrefix(userId, merchantId),
      merchantOpsQueryKeys.wechatShippingPrefix(userId, merchantId),
      queryKeys.merchant.resourcePrefix(userId, merchantId, "dashboard"),
    ],
  });
}

export function useQuoteOrderFreightMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    {
      order: Order;
      freightCents: number;
      handlingTerms?: string;
      note?: string;
    },
    Order
  >({
    mutationFn: async ({ order, freightCents, handlingTerms, note }) => {
      const raw = await httpClient.command(
        "order.quoteFreight",
        {
          orderId: order.id,
          freightCents,
          handlingTerms: handlingTerms ?? "",
          note: note ?? "",
        },
        { surface: "merchant" },
      );
      return mapTradeOrderToOrder(raw, order, order.merchant);
    },
    invalidateKeys: [
      queryKeys.merchant.resourcePrefix(userId, merchantId, "orders"),
      queryKeys.merchant.resourcePrefix(userId, merchantId, "dashboard"),
    ],
  });
}

export function useIssueMerchantWaybillMutation() {
  return useCommandMutation<
    {
      merchantId: string;
      orderId: string;
      carrierCode: string;
      shippedQuantity: number;
    },
    WaybillIssueResult
  >({
    mutationFn: ({ merchantId, orderId, carrierCode, shippedQuantity }) =>
      httpClient.request<WaybillIssueResult>(
        "/api/waybills/issue",
        {
          method: "POST",
          headers: {
            "Idempotency-Key": `waybill-${orderId}-${shippedQuantity}-${carrierCode}`,
          },
          body: JSON.stringify({ merchantId, orderId, carrierCode }),
        },
        { surface: "merchant" },
      ),
  });
}

export function useCorrectMerchantTrackingMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    {
      shipmentId: string;
      carrier: string;
      carrierCode?: string;
      trackingNo: string;
      reason: string;
    },
    MerchantShipment
  >({
    mutationFn: async (payload) => {
      const resolvedCode =
        payload.carrierCode ?? resolveCarrierCode(payload.carrier);
      const raw = await httpClient.command(
        "shipment.correctTracking",
        {
          shipmentId: payload.shipmentId,
          carrier: payload.carrier.trim(),
          carrierCode: resolvedCode || null,
          trackingNo: payload.trackingNo.trim(),
          reason: payload.reason.trim(),
        },
        { surface: "merchant" },
      );
      return mapMerchantShipment(raw, merchantId ?? "");
    },
    invalidateKeys: [
      merchantOpsQueryKeys.shipmentsPrefix(userId, merchantId),
      queryKeys.merchant.resourcePrefix(userId, merchantId, "orders"),
      merchantOpsQueryKeys.wechatShippingPrefix(userId, merchantId),
    ],
  });
}

export function useExtendMerchantPickupMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "shipment.extendPickup",
    surface: "merchant",
    invalidateKeys: [
      merchantOpsQueryKeys.shipmentsPrefix(userId, merchantId),
      queryKeys.merchant.resourcePrefix(userId, merchantId, "orders"),
    ],
  });
}

export function useVerifyMerchantPickupMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    {
      shipmentId: string;
      code: string;
      orderId?: string;
      fallbackOrder?: Order;
    },
    { shipment: MerchantShipment; order: Order | null }
  >({
    mutationFn: async ({ shipmentId, code, orderId, fallbackOrder }) => {
      const raw = await httpClient.command(
        "shipment.pickup",
        {
          shipmentId,
          code: code.trim(),
        },
        { surface: "merchant" },
      );
      const shipment: MerchantShipment = {
        ...mapMerchantShipment(raw, merchantId ?? ""),
        id: String(raw?.id ?? shipmentId),
        method: "PICKUP",
      };
      const targetOrderId = orderId || shipment.orderId;
      const order = targetOrderId
        ? await fetchMerchantOrderById({
            orderId: targetOrderId,
            existingOrder: fallbackOrder,
            fallbackMerchantName: fallbackOrder?.merchant,
          })
        : null;
      return { shipment, order };
    },
    invalidateKeys: [
      merchantOpsQueryKeys.shipmentsPrefix(userId, merchantId),
      queryKeys.merchant.resourcePrefix(userId, merchantId, "orders"),
      merchantOpsQueryKeys.wechatShippingPrefix(userId, merchantId),
      queryKeys.merchant.resourcePrefix(userId, merchantId, "dashboard"),
    ],
  });
}

export function useIssueMerchantQuoteMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    {
      quote: Quote;
      unitPrice: number | string;
      expiresAt: string;
    },
    Quote
  >({
    mutationFn: async ({ quote, unitPrice, expiresAt }) => {
      const checked = validateQuoteUnitPrice(unitPrice, quote.quantity);
      if (!checked.ok) {
        throw new Error(checked.error);
      }
      if (!quote.lotId) {
        throw new Error("询价单缺少清仓批次标识");
      }
      const raw = await httpClient.command(
        "quotation.issue",
        {
          quotationId: quote.id,
          goodsCents: checked.goodsCents,
          expiresAt,
        },
        { surface: "merchant" },
      );
      const persistedGoodsCents =
        typeof raw?.goodsTotalCents === "number" && raw.goodsTotalCents > 0
          ? raw.goodsTotalCents
          : checked.goodsCents;
      const persistedExpiresAt = raw?.expiresAt ?? expiresAt;
      const syncedUnitPrice =
        quote.quantity > 0
          ? centsToYuan(persistedGoodsCents) / quote.quantity
          : centsToYuan(checked.unitPriceCents);
      return {
        ...quote,
        target: syncedUnitPrice,
        goodsTotalCents: persistedGoodsCents,
        expires: formatShanghaiDateTime(persistedExpiresAt),
        expiresAtIso: persistedExpiresAt,
        rawState: raw?.state ?? "ISSUED",
        effectiveState: "ISSUED",
        invalidReason: null,
        expired: false,
        actionable: true,
        status: "已报价",
        version:
          typeof raw?.version === "number"
            ? raw.version
            : (quote.version ?? 0) + 1,
      };
    },
    invalidateKeys: [
      queryKeys.merchant.resourcePrefix(userId, merchantId, "quotes"),
      queryKeys.merchant.resourcePrefix(userId, merchantId, "dashboard"),
    ],
  });
}

export function useWithdrawMerchantQuoteMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<{ quote: Quote }, Quote>({
    mutationFn: async ({ quote }) => {
      const raw = await httpClient.command(
        "quotation.withdraw",
        { quotationId: quote.id },
        { surface: "merchant" },
      );
      return {
        ...quote,
        rawState: raw?.state ?? "WITHDRAWN",
        effectiveState: "WITHDRAWN",
        invalidReason: null,
        expired: false,
        actionable: false,
        status: "已撤回",
        version:
          typeof raw?.version === "number"
            ? raw.version
            : (quote.version ?? 0) + 1,
      };
    },
    invalidateKeys: [
      queryKeys.merchant.resourcePrefix(userId, merchantId, "quotes"),
      queryKeys.merchant.resourcePrefix(userId, merchantId, "dashboard"),
    ],
  });
}

export function useReplyMerchantAppointmentMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    {
      payload: CommandPayloads["appointment.reply"];
      lotTitleMap?: ReadonlyMap<string, string>;
      fallbackLotTitle?: string;
    },
    MerchantAppointmentItem
  >({
    mutationFn: async ({ payload, lotTitleMap, fallbackLotTitle }) => {
      const raw = await httpClient.command("appointment.reply", payload, {
        surface: "merchant",
      });
      return mapAppointmentRecord(
        raw,
        String(raw?.merchantId ?? merchantId ?? ""),
        lotTitleMap,
        fallbackLotTitle,
      );
    },
    invalidateKeys: [
      merchantOpsQueryKeys.appointmentsPrefix(userId, merchantId),
      queryKeys.merchant.resourcePrefix(userId, merchantId, "dashboard"),
    ],
  });
}

export function useCancelMerchantAppointmentMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    {
      appointmentId: string;
      lotTitleMap?: ReadonlyMap<string, string>;
      fallbackLotTitle?: string;
    },
    MerchantAppointmentItem
  >({
    mutationFn: async ({ appointmentId, lotTitleMap, fallbackLotTitle }) => {
      const raw = await httpClient.command(
        "appointment.cancel",
        { appointmentId },
        { surface: "merchant" },
      );
      return mapAppointmentRecord(
        raw,
        String(raw?.merchantId ?? merchantId ?? ""),
        lotTitleMap,
        fallbackLotTitle,
      );
    },
    invalidateKeys: [
      merchantOpsQueryKeys.appointmentsPrefix(userId, merchantId),
      queryKeys.merchant.resourcePrefix(userId, merchantId, "dashboard"),
    ],
  });
}

export interface PartialRefundRequestError extends Error {
  partialRefundRequestFailed: true;
  afterSalesId: string;
  step1Action: "review" | "inspect";
  originalError: unknown;
}

export function isPartialRefundRequestError(
  cause: unknown,
): cause is PartialRefundRequestError {
  return (
    cause instanceof Error &&
    (cause as Partial<PartialRefundRequestError>).partialRefundRequestFailed ===
      true
  );
}

const pendingPartialRefundAlertByCaseId = new Map<string, string>();

export function getPendingPartialRefundAlert(afterSalesId: string): string {
  return pendingPartialRefundAlertByCaseId.get(afterSalesId) ?? "";
}

export function clearPendingPartialRefundAlert(afterSalesId: string): void {
  pendingPartialRefundAlertByCaseId.delete(afterSalesId);
}

function createPartialRefundRequestError(
  step1Action: "review" | "inspect",
  afterSalesId: string,
  originalError: unknown,
): PartialRefundRequestError {
  const detail = formatClientError(
    originalError,
    "merchant",
    "发起退款失败",
  );
  const prefix =
    step1Action === "review"
      ? "审核已通过，但发起退款失败，请点击下方「立即发起退款」重试"
      : "验货已通过，但发起退款失败，请点击下方「立即发起退款」重试";
  const wrapped = new Error(
    `${prefix}（原始错误：${detail}）`,
  ) as PartialRefundRequestError;
  wrapped.name = "PartialRefundRequestError";
  wrapped.partialRefundRequestFailed = true;
  wrapped.afterSalesId = afterSalesId;
  wrapped.step1Action = step1Action;
  wrapped.originalError = originalError;
  return wrapped;
}

export function useReviewMerchantAfterSalesMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  const queryClient = useAppQueryClient();
  const invalidateKeys = [
    merchantOpsQueryKeys.afterSalesCasesPrefix(userId, merchantId),
    queryKeys.merchant.resourcePrefix(userId, merchantId, "afterSales"),
    queryKeys.merchant.resourcePrefix(userId, merchantId, "orders"),
    queryKeys.merchant.resourcePrefix(userId, merchantId, "dashboard"),
  ];

  return useCommandMutation<
    {
      afterSalesId: string;
      approve: boolean;
      reason: string;
      counterOffer?: boolean;
      approvedOrCounterLineAmountsCents?: Record<string, number>;
      alsoRequestRefund?: boolean;
    },
    AfterSalesCaseResponseDTO
  >({
    mutationFn: async ({
      afterSalesId,
      approve,
      reason,
      counterOffer,
      approvedOrCounterLineAmountsCents,
      alsoRequestRefund,
    }) => {
      const reviewed = await httpClient.command(
        "aftersales.review",
        {
          afterSalesId,
          approve,
          reason,
          ...(counterOffer ? { counterOffer: true } : {}),
          ...(approvedOrCounterLineAmountsCents
            ? { approvedOrCounterLineAmountsCents }
            : {}),
        },
        { surface: "merchant" },
      );
      if (approve && !counterOffer && alsoRequestRefund) {
        try {
          await httpClient.command(
            "refund.request",
            { afterSalesId },
            { surface: "merchant" },
          );
        } catch (refundError) {
          const partialError = createPartialRefundRequestError(
            "review",
            afterSalesId,
            refundError,
          );
          pendingPartialRefundAlertByCaseId.set(
            afterSalesId,
            partialError.message,
          );
          await Promise.all(
            invalidateKeys.map((queryKey) =>
              queryClient.invalidateQueries({ queryKey }),
            ),
          );
          throw partialError;
        }
      }
      return reviewed;
    },
    invalidateKeys,
  });
}

export function useInspectMerchantReturnMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  const queryClient = useAppQueryClient();
  const invalidateKeys = [
    merchantOpsQueryKeys.afterSalesCasesPrefix(userId, merchantId),
    queryKeys.merchant.resourcePrefix(userId, merchantId, "afterSales"),
    queryKeys.merchant.resourcePrefix(userId, merchantId, "orders"),
    queryKeys.merchant.resourcePrefix(userId, merchantId, "dashboard"),
  ];

  return useCommandMutation<
    {
      afterSalesId: string;
      approved: boolean;
      note: string;
      alsoRequestRefund?: boolean;
    },
    AfterSalesCaseResponseDTO
  >({
    mutationFn: async ({
      afterSalesId,
      approved,
      note,
      alsoRequestRefund,
    }) => {
      const inspected = await httpClient.command(
        "aftersales.inspect",
        { afterSalesId, approved, note },
        { surface: "merchant" },
      );
      if (approved && alsoRequestRefund) {
        try {
          await httpClient.command(
            "refund.request",
            { afterSalesId },
            { surface: "merchant" },
          );
        } catch (refundError) {
          const partialError = createPartialRefundRequestError(
            "inspect",
            afterSalesId,
            refundError,
          );
          pendingPartialRefundAlertByCaseId.set(
            afterSalesId,
            partialError.message,
          );
          await Promise.all(
            invalidateKeys.map((queryKey) =>
              queryClient.invalidateQueries({ queryKey }),
            ),
          );
          throw partialError;
        }
      }
      return inspected;
    },
    invalidateKeys,
  });
}

export function useRequestMerchantRefundMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<"refund.request", RefundOrderResponseDTO>({
    command: "refund.request",
    surface: "merchant",
    invalidateKeys: [
      merchantOpsQueryKeys.afterSalesCasesPrefix(userId, merchantId),
      queryKeys.merchant.resourcePrefix(userId, merchantId, "afterSales"),
      queryKeys.merchant.resourcePrefix(userId, merchantId, "orders"),
      queryKeys.merchant.resourcePrefix(userId, merchantId, "dashboard"),
    ],
  });
}

export function useSaveMerchantSupplierMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    | {
        mode: "create";
        payload: CommandPayloads["supplier.create"];
      }
    | {
        mode: "edit";
        payload: CommandPayloads["supplier.update"];
      },
    SupplierResponseDTO
  >({
    mutationFn: (input) =>
      input.mode === "create"
        ? httpClient.command("supplier.create", input.payload, {
            surface: "merchant",
          })
        : httpClient.command("supplier.update", input.payload, {
            surface: "merchant",
          }),
    invalidateKeys: [
      merchantOpsQueryKeys.suppliersPrefix(userId, merchantId),
      merchantOpsQueryKeys.reconciliationPrefix(userId, merchantId),
    ],
  });
}

export function useSetMerchantSupplierMembersMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "supplier.setMembers",
    surface: "merchant",
    invalidateKeys: [merchantOpsQueryKeys.suppliersPrefix(userId, merchantId)],
  });
}

export function useSetMerchantSupplierStateMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "supplier.setState",
    surface: "merchant",
    invalidateKeys: [
      merchantOpsQueryKeys.suppliersPrefix(userId, merchantId),
      merchantOpsQueryKeys.reconciliationPrefix(userId, merchantId),
    ],
  });
}

export function useRotateMerchantSupplierApiKeyMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    { supplierId: string },
    { supplierId: string; apiKey: string; apiKeyPrefix: string }
  >({
    mutationFn: ({ supplierId }) =>
      httpClient.request(
        `/api/suppliers/${encodeURIComponent(supplierId)}/api-key`,
        { method: "POST" },
        { surface: "merchant" },
      ),
    invalidateKeys: [merchantOpsQueryKeys.suppliersPrefix(userId, merchantId)],
  });
}

export function useRevokeMerchantSupplierApiKeyMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "supplier.revokeApiKey",
    surface: "merchant",
    invalidateKeys: [merchantOpsQueryKeys.suppliersPrefix(userId, merchantId)],
  });
}
