import {
  mapTradeOrder,
  shipmentStatusFields,
  type RawTradeOrder,
} from "../../../domain/orderModel";
import type {
  CommandResponsesShipment,
  FinanceOrderResponseDTO,
  FulfillmentMode,
} from "../../../generated/contracts";
import { api } from "../../../services/api";
import type { Order } from "../../../types";
import {
  MERCHANT_ERROR_MESSAGES,
  merchantQueryPage,
  merchantRequest,
  resolveCarrierCode,
  withMerchantError,
  type PagedResult,
} from "../merchantApi";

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
  state: "READY" | "SHIPPED" | "PARTIALLY_RECEIVED" | "RECEIVED";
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

type RawPickupCodeLookupResponse = Partial<
  Omit<PickupCodeLookupPreview, "lines">
> & {
  lines?: Partial<PickupCodeLookupLine>[];
};

const mapMerchantShipment = (
  raw: CommandResponsesShipment,
  fallbackMerchantId = "",
): MerchantShipment => ({
  id: String(raw?.id ?? ""),
  version: Number(raw?.version ?? 0),
  ownerId: String(raw?.ownerId ?? ""),
  merchantId: String(raw?.merchantId ?? fallbackMerchantId),
  orderId: String(raw?.orderId ?? ""),
  method: raw?.method === "PICKUP" ? "PICKUP" : "SHIP",
  quantities:
    raw?.quantities && typeof raw.quantities === "object" ? raw.quantities : {},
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
  state: (raw?.state ?? "SHIPPED") as MerchantShipment["state"],
});

export async function loadMerchantShipmentsPage(
  merchantId: string,
  options?: {
    cursor?: string | null;
    signal?: AbortSignal;
  },
): Promise<PagedResult<MerchantShipment>> {
  if (!api.isLive() || !merchantId) {
    return { items: [], nextCursor: null };
  }
  const page = await merchantQueryPage<CommandResponsesShipment>({
    view: "shipments",
    scope: "merchant",
    merchantId,
    cursor: options?.cursor,
    signal: options?.signal,
  });
  return {
    items: page.items.map((raw) => mapMerchantShipment(raw, merchantId)),
    nextCursor: page.nextCursor,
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

export async function loadMerchantOrderById(
  orderId: string,
  existingOrder?: Order,
  fallbackMerchantName?: string,
  signal?: AbortSignal,
): Promise<Order> {
  const raw = await merchantRequest<FinanceOrderResponseDTO>(
    `/api/resources/orders/${encodeURIComponent(orderId)}`,
    { signal },
  );
  return mapTradeOrderToOrder(raw, existingOrder, fallbackMerchantName);
}

export async function loadMerchantOrdersPage(
  merchantId: string,
  options?: {
    cursor?: string | null;
    existingById?: Map<string, Order>;
    fallbackMerchantName?: string;
    signal?: AbortSignal;
  },
): Promise<PagedResult<Order>> {
  if (!api.isLive() || !merchantId) {
    return { items: [], nextCursor: null };
  }
  const page = await merchantQueryPage<FinanceOrderResponseDTO>({
    view: "orders",
    scope: "merchant",
    merchantId,
    cursor: options?.cursor,
    signal: options?.signal,
  });
  const items = page.items.map((raw) => {
    const id = String(raw?.id ?? "");
    const existing = options?.existingById?.get(id);
    return mapTradeOrderToOrder(raw, existing, options?.fallbackMerchantName);
  });
  return {
    items,
    nextCursor: page.nextCursor,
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
  if (!api.isLive()) {
    const lines = (order.lines ?? []).map((line) => ({
      ...line,
      shipped: Math.min(
        line.quantity,
        line.shipped + (payload.quantities[line.id] ?? 0),
      ),
    }));
    const total = lines.reduce((sum, line) => sum + line.quantity, 0);
    const shipped = lines.reduce((sum, line) => sum + line.shipped, 0);
    return {
      ...order,
      lines,
      ...shipmentStatusFields(order, shipped, total),
      version: (order.version ?? 0) + 1,
    };
  }
  await withMerchantError(() =>
    api.runCommand<"shipment.create", CommandResponsesShipment>(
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
    ),
  );
  return loadMerchantOrderById(order.id, order, order.merchant);
}

export async function correctMerchantShipmentTracking(payload: {
  shipmentId: string;
  carrier: string;
  carrierCode?: string;
  trackingNo: string;
  reason: string;
}): Promise<MerchantShipment> {
  const resolvedCode =
    payload.carrierCode ?? resolveCarrierCode(payload.carrier);
  const raw = await withMerchantError(() =>
    api.runCommand<"shipment.correctTracking", CommandResponsesShipment>(
      "shipment.correctTracking",
      {
        shipmentId: payload.shipmentId,
        carrier: payload.carrier.trim(),
        carrierCode: resolvedCode || null,
        trackingNo: payload.trackingNo.trim(),
        reason: payload.reason.trim(),
      },
    ),
  );
  return mapMerchantShipment(raw);
}

export async function lookupPickupCode(
  merchantId: string,
  code: string,
  mockContext?: {
    shipments: MerchantShipment[];
    orders: Order[];
  },
): Promise<PickupCodeLookupPreview> {
  const trimmed = code.trim();
  if (!/^\d{8}$/.test(trimmed)) {
    const err = new Error(
      MERCHANT_ERROR_MESSAGES.INVALID_PICKUP_CODE,
    ) as Error & {
      code?: string;
    };
    err.code = "INVALID_PICKUP_CODE";
    throw err;
  }
  if (!api.isLive()) {
    const ready = mockContext?.shipments.find(
      (s) => s.method === "PICKUP" && s.state === "READY",
    );
    if (!ready) {
      const err = new Error(
        MERCHANT_ERROR_MESSAGES.INVALID_PICKUP_CODE,
      ) as Error & { code?: string };
      err.code = "INVALID_PICKUP_CODE";
      throw err;
    }
    const ord = mockContext?.orders.find((o) => o.id === ready.orderId);
    const lines: PickupCodeLookupLine[] = (ord?.lines ?? [])
      .filter((l) => (ready.quantities[l.id] ?? 0) > (ready.received[l.id] ?? 0))
      .map((l) => ({
        lineId: l.id,
        title: l.title,
        shipmentQty:
          (ready.quantities[l.id] ?? 0) - (ready.received[l.id] ?? 0),
        orderedQty: l.quantity,
        receivedQty: l.received,
      }));
    const willComplete = (ord?.lines ?? []).every(
      (l) =>
        l.received +
          (ready.quantities[l.id] ?? 0) -
          (ready.received[l.id] ?? 0) >=
        l.quantity,
    );
    return {
      shipmentId: ready.id,
      orderId: ready.orderId,
      merchantId: ready.merchantId || merchantId,
      receiver: ord?.deliveryInfo?.receiver || ord?.buyer || "自提客户",
      phone: ord?.deliveryInfo?.phone || "—",
      pickupLocation: ready.pickupLocation || "门店自提处",
      pickupExpiresAt: ready.pickupExpiresAt,
      lines,
      willCompleteOrder: willComplete,
    };
  }
  const raw = await merchantRequest<RawPickupCodeLookupResponse>(
    "/api/pickup-code/lookup",
    {
      method: "POST",
      body: JSON.stringify({ merchantId, code: trimmed }),
    },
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

export async function verifyMerchantPickupCode(
  shipmentId: string,
  code: string,
): Promise<MerchantShipment> {
  const raw = await withMerchantError(() =>
    api.runCommand<"shipment.pickup", CommandResponsesShipment>(
      "shipment.pickup",
      {
        shipmentId,
        code: code.trim(),
      },
    ),
  );
  return {
    ...mapMerchantShipment(raw),
    id: String(raw?.id ?? shipmentId),
    method: "PICKUP",
  };
}
