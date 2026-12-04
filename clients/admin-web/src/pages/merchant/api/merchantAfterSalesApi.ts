import { isRecord } from "../../../services/apiBoundary";
import type {
  CommandPayloads,
  CommandResponsesAfterSalesCase,
  CommandResponsesRefundOrder,
  CommandResponsesTimelineEntry,
  EnrichedAFTER_SALESStaff,
} from "../../../generated/contracts";
import { api } from "../../../services/api";
import { formatBuyerContact, shortCode } from "../../../utils/format";
import {
  merchantQueryPage,
  withMerchantError,
  type PagedResult,
} from "../merchantApi";

export type AfterSalesTimelineEntry = CommandResponsesTimelineEntry;

export interface MerchantAfterSalesDetail {
  id: string;
  version: number;
  ownerId: string;
  buyerDisplay?: string;
  merchantId: string;
  orderId: string;
  type: "REFUND_ONLY" | "RETURN_REFUND";
  quantities: Record<string, number>;
  lineCents: Record<string, number>;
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

const mapEnrichedAfterSales = (
  raw: EnrichedAFTER_SALESStaff,
  fallbackMerchantId: string,
): MerchantAfterSalesDetail => {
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
  const freightCents = Number(raw?.allocation?.freightCents ?? 0);
  const totalRefundCents = goodsSum + freightCents;
  const orderLines = Array.isArray(order?.lines) ? order.lines : [];
  const orderLinesSummary =
    orderLines
      .map((line) => {
        const lineId = String(
          line?.lineId ?? (isRecord(line) ? line.id : undefined) ?? "",
        );
        const requestedQty = quantities[lineId];
        return requestedQty
          ? `${String(line?.title ?? "商品")} × ${requestedQty}`
          : `${String(line?.title ?? "商品")} × ${Number(line?.quantity ?? 1)}`;
      })
      .join("、") || "订单商品";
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
    quantities,
    lineCents,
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
};

export async function loadMerchantAfterSales(
  merchantId: string,
  options?: {
    cursor?: string | null;
    signal?: AbortSignal;
  },
): Promise<PagedResult<MerchantAfterSalesDetail>> {
  if (!api.isLive() || !merchantId) {
    return { items: [], nextCursor: null };
  }
  const page = await merchantQueryPage<EnrichedAFTER_SALESStaff>({
    view: "aftersales",
    scope: "merchant",
    merchantId,
    cursor: options?.cursor,
    enrich: true,
    signal: options?.signal,
  });
  return {
    items: page.items.map((raw) => mapEnrichedAfterSales(raw, merchantId)),
    nextCursor: page.nextCursor,
  };
}

export async function reviewMerchantAfterSales(
  payload: CommandPayloads["aftersales.review"],
) {
  return withMerchantError(() =>
    api.runCommand<"aftersales.review", CommandResponsesAfterSalesCase>(
      "aftersales.review",
      payload,
    ),
  );
}

export async function inspectMerchantReturn(
  payload: CommandPayloads["aftersales.inspect"],
) {
  return withMerchantError(() =>
    api.runCommand<"aftersales.inspect", CommandResponsesAfterSalesCase>(
      "aftersales.inspect",
      payload,
    ),
  );
}

export async function requestMerchantRefund(afterSalesId: string) {
  return withMerchantError(() =>
    api.runCommand<"refund.request", CommandResponsesRefundOrder>(
      "refund.request",
      { afterSalesId },
    ),
  );
}
