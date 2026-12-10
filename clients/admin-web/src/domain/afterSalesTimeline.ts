import type {
  AfterSalesCaseResponseDTO,
  AllocationResponseDTO,
  EnrichedAFTER_SALESStaff,
  FinanceOrderResponseDTO,
  TradeOrderResponseDTO,
} from "../generated/contracts";
import type { AfterSalesItem } from "../types";
import { formatBuyerContact, shortCode } from "../utils/format";
import { formatShanghaiDateTime } from "./dateTime";
import { centsToYuan } from "./money";

export type TimelineSurface = "buyer" | "merchant" | "platform";

export type AfterSalesTimelineAction =
  | "OPENED"
  | "MERCHANT_APPROVED"
  | "MERCHANT_REJECTED"
  | "BUYER_DISPUTED"
  | "PLATFORM_ARBITRATED_APPROVE"
  | "PLATFORM_ARBITRATED_REJECT"
  | "PLATFORM_ACCEPTED_RETURN"
  | "PLATFORM_REQUIRED_RESHIP"
  | "RETURN_SHIPPED"
  | "RETURN_INSPECTED"
  | "RETURN_INSPECT_REJECTED"
  | "REFUND_REQUESTED"
  | "REFUND_CONFIRMED"
  | "REFUND_CANCELLED"
  | "REFUND_SOURCE_ATTRIBUTED"
  | "BUYER_WITHDREW"
  | "APPEAL_TIMEOUT_CLOSED"
  | "RETURN_TIMEOUT_CLOSED";

export const BASE_TIMELINE_ACTION_LABELS: Readonly<Record<AfterSalesTimelineAction, string>> = Object.freeze({
  OPENED: "提交售后申请",
  MERCHANT_APPROVED: "商家审核同意",
  MERCHANT_REJECTED: "商家驳回申请",
  BUYER_DISPUTED: "申请平台客服介入",
  PLATFORM_ARBITRATED_APPROVE: "平台仲裁支持退款",
  PLATFORM_ARBITRATED_REJECT: "平台仲裁维持原判",
  PLATFORM_ACCEPTED_RETURN: "平台认定原退货有效",
  PLATFORM_REQUIRED_RESHIP: "平台要求重新寄回",
  RETURN_SHIPPED: "寄出退货包裹",
  RETURN_INSPECTED: "商家签收验货通过",
  RETURN_INSPECT_REJECTED: "商家验货拒收",
  REFUND_REQUESTED: "发起原路退款",
  REFUND_CONFIRMED: "退款到账完结",
  REFUND_CANCELLED: "退款单已取消",
  REFUND_SOURCE_ATTRIBUTED: "平台核实退款归属",
  BUYER_WITHDREW: "主动撤回申请",
  APPEAL_TIMEOUT_CLOSED: "申诉超期自动关闭",
  RETURN_TIMEOUT_CLOSED: "退货超期自动关闭",
});

export const SURFACE_TIMELINE_ACTION_OVERRIDES: Readonly<
  Record<TimelineSurface, Readonly<Partial<Record<AfterSalesTimelineAction, string>>>>
> = Object.freeze({
  buyer: Object.freeze({}),
  merchant: Object.freeze({
    MERCHANT_APPROVED: "初审同意处理",
    MERCHANT_REJECTED: "驳回售后申请",
    BUYER_DISPUTED: "申请平台介入",
    PLATFORM_ARBITRATED_APPROVE: "平台裁决支持买家",
    PLATFORM_ARBITRATED_REJECT: "平台裁决维持驳回",
    PLATFORM_REQUIRED_RESHIP: "平台要求买家重寄",
    RETURN_INSPECTED: "确认退货验货通过",
    RETURN_INSPECT_REJECTED: "验货拒收退货",
    REFUND_REQUESTED: "生成正式退款单",
    REFUND_CONFIRMED: "确认退款到账",
    APPEAL_TIMEOUT_CLOSED: "买家申诉超期关闭",
    RETURN_TIMEOUT_CLOSED: "买家退货超期关闭",
  }),
  platform: Object.freeze({
    MERCHANT_APPROVED: "商家初审同意",
    MERCHANT_REJECTED: "商家初审驳回",
    BUYER_DISPUTED: "买家申请平台介入",
    PLATFORM_ARBITRATED_APPROVE: "平台仲裁支持买家",
    PLATFORM_ARBITRATED_REJECT: "平台仲裁驳回申诉",
    PLATFORM_REQUIRED_RESHIP: "平台要求买家重寄",
    RETURN_SHIPPED: "买家寄出退货包裹",
    RETURN_INSPECTED: "商家验货通过",
    REFUND_REQUESTED: "发起退款单",
    REFUND_CONFIRMED: "确认退款到账",
    REFUND_CANCELLED: "财务取消退款单",
    REFUND_SOURCE_ATTRIBUTED: "核实历史退款归属",
    BUYER_WITHDREW: "买家撤回申请",
  }),
});

export const TIMELINE_ACTOR_LABELS: Readonly<Record<TimelineSurface, Readonly<Record<string, string>>>> = Object.freeze({
  buyer: Object.freeze({
    BUYER: "采购方",
    MERCHANT: "卖家店铺",
    PLATFORM: "平台客服",
    FINANCE: "平台财务",
    SYSTEM: "平台系统",
  }),
  merchant: Object.freeze({
    BUYER: "采购买家",
    MERCHANT: "本店客服",
    PLATFORM: "平台仲裁",
    FINANCE: "平台财务",
    SYSTEM: "系统",
  }),
  platform: Object.freeze({
    BUYER: "采购买家",
    MERCHANT: "商家客服",
    PLATFORM: "平台仲裁",
    FINANCE: "平台财务",
    SYSTEM: "系统",
  }),
});

export function resolveAfterSalesActionLabel(
  action: string | undefined | null,
  surface: TimelineSurface = "buyer",
  fallback = "进度更新",
): string {
  const key = typeof action === "string" ? action.trim() : "";
  if (!key || !Object.hasOwn(BASE_TIMELINE_ACTION_LABELS, key)) {
    return fallback;
  }
  const typedKey = key as AfterSalesTimelineAction;
  return SURFACE_TIMELINE_ACTION_OVERRIDES[surface][typedKey] ?? BASE_TIMELINE_ACTION_LABELS[typedKey];
}

export function resolveAfterSalesActorLabel(
  actorRole: string | undefined | null,
  surface: TimelineSurface = "buyer",
): string {
  const key = typeof actorRole === "string" ? actorRole.trim() : "";
  const table = TIMELINE_ACTOR_LABELS[surface];
  if (key && Object.hasOwn(table, key)) {
    return table[key];
  }
  return surface === "buyer" ? "参与方" : key || "系统";
}

export function resolveAfterSalesTimelineLabel(
  actorRole: string | undefined | null,
  action: string | undefined | null,
  surface: TimelineSurface = "buyer",
  fallbackAction = "进度更新",
): { actorLabel: string; actionLabel: string } {
  return {
    actorLabel: resolveAfterSalesActorLabel(actorRole, surface),
    actionLabel: resolveAfterSalesActionLabel(action, surface, fallbackAction),
  };
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Mirrors AfterSalesCase.returnShipmentOverdue(now): when state is RETURN_REQUIRED,
 * the buyer has 7 full days from the latest timeline entry that transitioned into RETURN_REQUIRED.
 */
export function deriveReturnShipmentDeadlineIso(
  state: string | undefined | null,
  timeline: ReadonlyArray<{ occurredAt?: string; targetState?: string }> | undefined | null,
): string | null {
  if (state !== "RETURN_REQUIRED" || !Array.isArray(timeline) || timeline.length === 0) {
    return null;
  }
  const latest = timeline[timeline.length - 1];
  if (!latest || latest.targetState !== "RETURN_REQUIRED" || !latest.occurredAt) {
    return null;
  }
  const parsedMs = Date.parse(latest.occurredAt);
  if (!Number.isFinite(parsedMs)) {
    return null;
  }
  return new Date(parsedMs + SEVEN_DAYS_MS).toISOString();
}

function sumAllocationTotalCents(
  allocation: AllocationResponseDTO | null | undefined,
): number {
  if (!allocation) return 0;
  const lineSum = allocation.cents
    ? Object.values(allocation.cents).reduce<number>(
        (sum, val) => sum + (val ?? 0),
        0,
      )
    : 0;
  return lineSum + (allocation.freightCents ?? 0);
}

export function formatAfterSalesSummary(
  raw: EnrichedAFTER_SALESStaff | AfterSalesCaseResponseDTO,
  order?: FinanceOrderResponseDTO | TradeOrderResponseDTO | null,
): AfterSalesItem {
  const resolvedOrder = order ?? ("_order" in raw ? raw._order : undefined);
  const state = raw.state ?? "";
  const status: AfterSalesItem["status"] =
    state === "APPLIED"
      ? "待处理"
      : state === "DISPUTED"
        ? "平台介入"
        : state === "REFUNDED" || state === "CLOSED"
          ? "已处理"
          : "处理中";
  const lines = Array.isArray(resolvedOrder?.lines) ? resolvedOrder.lines : [];
  const totalCents = sumAllocationTotalCents(raw.allocation);
  const timeline = Array.isArray(raw.timeline)
    ? raw.timeline.map((entry) => ({
        occurredAt: formatShanghaiDateTime(entry.occurredAt ?? "", true),
        actorId: entry.actorId ?? "",
        actorRole: entry.actorRole ?? "",
        action: entry.action ?? "",
        targetState: entry.targetState ?? "",
        note: entry.note ?? "",
      }))
    : [];
  const ownerId = raw.ownerId ?? "";
  const fallbackBuyer = ownerId ? `采购商 #${shortCode(ownerId, 6)}` : "采购客户";
  const buyerLabel = resolvedOrder?.delivery
    ? formatBuyerContact(
        resolvedOrder.delivery.receiver ?? "",
        resolvedOrder.delivery.phone ?? "",
        fallbackBuyer,
      )
    : fallbackBuyer;
  return {
    id: raw.id ?? "",
    order: raw.orderId ?? "",
    buyer: buyerLabel,
    item:
      lines
        .map((line) => `${line.title ?? "订单商品"} × ${line.quantity ?? 0}`)
        .join("、") || "订单商品",
    reason: raw.reason ?? "售后申请",
    status,
    time: raw.createdAt ? formatShanghaiDateTime(raw.createdAt) : "—",
    rawState: state,
    type: raw.type ?? "",
    merchantId: raw.merchantId ?? "",
    ownerId,
    amount: totalCents > 0 ? centsToYuan(totalCents) : undefined,
    decisionReason: raw.decisionReason ?? "",
    returnCarrier: raw.returnCarrier ?? "",
    returnTracking: raw.returnTracking ?? "",
    evidenceIds: Array.isArray(raw.evidenceIds) ? [...raw.evidenceIds] : [],
    timeline,
  };
}
