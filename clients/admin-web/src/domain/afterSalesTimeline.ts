import type {
  AfterSalesCaseResponseDTO,
  AllocationResponseDTO,
  EnrichedAFTER_SALESStaff,
  FinanceOrderResponseDTO,
  TradeOrderResponseDTO,
} from "../generated/contracts";
import type { AfterSalesItem } from "../types";
import { formatBuyerContact, shortCode, shortId } from "../utils/format";
import { formatShanghaiDateTime } from "./dateTime";
import { centsToYuan, formatMoneyFromCents } from "./money";

export type TimelineSurface = "buyer" | "merchant" | "platform";

export type AfterSalesTimelineAction =
  | "OPENED"
  | "MERCHANT_APPROVED"
  | "MERCHANT_REJECTED"
  | "MERCHANT_COUNTER_OFFERED"
  | "BUYER_ACCEPTED_COUNTER"
  | "BUYER_REJECTED_COUNTER"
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
  MERCHANT_COUNTER_OFFERED: "商家提出协商还价",
  BUYER_ACCEPTED_COUNTER: "买家接受协商金额",
  BUYER_REJECTED_COUNTER: "买家拒绝协商金额",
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
  buyer: Object.freeze({
    BUYER_ACCEPTED_COUNTER: "确认接受协商金额",
    BUYER_REJECTED_COUNTER: "拒绝协商金额",
  }),
  merchant: Object.freeze({
    MERCHANT_APPROVED: "初审同意处理",
    MERCHANT_REJECTED: "驳回售后申请",
    MERCHANT_COUNTER_OFFERED: "发起协商还价",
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

export interface AfterSalesOrderLineLike {
  lineId?: string | null;
  id?: string | null;
  title?: string | null;
  quantity?: number | null;
}

/**
 * 单一真源：依据售后分配件数 `allocation.quantities` 或定额赔付金额 `allocation.cents` 汇总「涉及商品」文本。
 * - 当 `allocationQuantities` 存在且含正数件数时，仅展示申请件数 > 0 的商品及实际申请件数；
 * - 否则当 `allocationCents` 存在且含正数金额（定额折价赔偿/部分子资产退回模式）时，仅展示涉及赔付的商品及定额金额；
 * - 仅当历史数据同时缺失正数件数与正数金额时，才回退展示原订单明细。
 */
export function summarizeAfterSalesLines(
  orderLines: ReadonlyArray<AfterSalesOrderLineLike> | null | undefined,
  allocationQuantities:
    | Readonly<Record<string, number | null | undefined>>
    | null
    | undefined,
  fallbackLabel = "订单商品",
  allocationCents?:
    | Readonly<Record<string, number | null | undefined>>
    | null
    | undefined,
): string {
  const lines = Array.isArray(orderLines) ? orderLines : [];
  if (lines.length === 0) return fallbackLabel;

  const hasQuantities =
    allocationQuantities != null &&
    typeof allocationQuantities === "object" &&
    Object.keys(allocationQuantities).length > 0;

  if (hasQuantities) {
    const selected: string[] = [];
    for (const line of lines) {
      const key = String(line?.lineId ?? line?.id ?? "");
      const requestedQty = key ? Number(allocationQuantities[key] ?? 0) : 0;
      if (Number.isFinite(requestedQty) && requestedQty > 0) {
        selected.push(`${String(line?.title ?? fallbackLabel)} × ${requestedQty}`);
      }
    }
    if (selected.length > 0) {
      return selected.join("、");
    }
    const totalPositive = Object.values(allocationQuantities).reduce<number>(
      (sum, val) => {
        const qty = Number(val ?? 0);
        return Number.isFinite(qty) && qty > 0 ? sum + qty : sum;
      },
      0,
    );
    if (totalPositive > 0) {
      return `${fallbackLabel} × ${totalPositive}`;
    }
  }

  const hasCents =
    allocationCents != null &&
    typeof allocationCents === "object" &&
    Object.keys(allocationCents).length > 0;

  if (hasCents) {
    const selectedByAmount: string[] = [];
    for (const line of lines) {
      const key = String(line?.lineId ?? line?.id ?? "");
      const requestedCents = key ? Number(allocationCents[key] ?? 0) : 0;
      if (Number.isFinite(requestedCents) && requestedCents > 0) {
        selectedByAmount.push(
          `${String(line?.title ?? fallbackLabel)}（定额赔付 ${formatMoneyFromCents(requestedCents)}）`,
        );
      }
    }
    if (selectedByAmount.length > 0) {
      return selectedByAmount.join("、");
    }
    const totalPositiveCents = Object.values(allocationCents).reduce<number>(
      (sum, val) => {
        const cents = Number(val ?? 0);
        return Number.isFinite(cents) && cents > 0 ? sum + cents : sum;
      },
      0,
    );
    if (totalPositiveCents > 0) {
      return `${fallbackLabel}（定额赔付 ${formatMoneyFromCents(totalPositiveCents)}）`;
    }
  }

  return (
    lines
      .map(
        (line) =>
          `${String(line?.title ?? fallbackLabel)} × ${Number(line?.quantity ?? 0)}`,
      )
      .join("、") || fallbackLabel
  );
}

const INTERNAL_ID_TOKEN_RE =
  /\b(?:refund_as_|refund_ord_|refund_|late_ord_|pay_ord_|inv_ord_|ord_|ship_|as_|pay_|usr_|mer_)[a-zA-Z0-9_-]{8,}\b/g;

/**
 * 统一脱敏售后时间线备注：
 * - 退款单原始内部 ID（如 `refund_as_*`）转为 `关联退款单 #短码`；
 * - 备注中嵌入的其他原始内部 ID（`ord_*` / `ship_*` / `as_*` 等）统一替换为 `#短码`；
 * - `RETURN_SHIPPED` 冒号格式（如 `顺丰速运:SF123`）转为易读空格格式。
 */
export function formatAfterSalesTimelineNote(
  note: string | undefined | null,
  action?: string | null,
): string {
  const trimmed = typeof note === "string" ? note.trim() : "";
  if (!trimmed) return "";
  if (/^refund_/i.test(trimmed)) {
    return `关联退款单 ${shortId(trimmed, 8)}`;
  }
  if (
    action === "RETURN_SHIPPED" &&
    trimmed.includes(":") &&
    !trimmed.includes(" ")
  ) {
    return `退货物流：${trimmed.replace(":", " ")}`;
  }
  return trimmed.replace(INTERNAL_ID_TOKEN_RE, (token) => shortId(token, 8));
}

/** 规范化商/平售后搜索关键词：去除首尾空白及展示短码前缀 `#`（如 `#85A3F937` -> `85a3f937`）。 */
export function normalizeAfterSalesSearchQuery(query: string): string {
  return query.trim().replace(/^#+/, "").trim().toLowerCase();
}

const TERMINAL_BUYER_AFTERSALES_STATES = new Set([
  "REFUNDED",
  "CLOSED",
  "WITHDRAWN",
]);

/** 统计买家端待处理/进行中的售后单数量（排除已退款、已关闭、已撤回终态）。 */
export function countPendingBuyerAfterSales(
  afterSales: ReadonlyArray<{ state?: string | null }> | null | undefined,
): number {
  if (!Array.isArray(afterSales) || afterSales.length === 0) return 0;
  return afterSales.filter((item) => {
    const st = typeof item?.state === "string" ? item.state.trim() : "";
    return Boolean(st) && !TERMINAL_BUYER_AFTERSALES_STATES.has(st);
  }).length;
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
  const lineTitles: Record<string, string> = {};
  for (const line of lines) {
    const key = String(line?.lineId ?? "");
    const title = typeof line?.title === "string" ? line.title.trim() : "";
    if (key && title) {
      lineTitles[key] = title;
    }
  }
  return {
    id: raw.id ?? "",
    order: raw.orderId ?? "",
    buyer: buyerLabel,
    item: summarizeAfterSalesLines(
      lines,
      raw.allocation?.quantities,
      "订单商品",
      raw.allocation?.cents,
    ),
    reason: raw.reason ?? "售后申请",
    status,
    time: raw.createdAt ? formatShanghaiDateTime(raw.createdAt) : "—",
    rawState: state,
    type: raw.type ?? "",
    resolutionMode: raw.resolutionMode ?? "QUANTITY_REFUND",
    lineCents:
      raw.allocation?.cents && typeof raw.allocation.cents === "object"
        ? { ...raw.allocation.cents }
        : undefined,
    lineTitles: Object.keys(lineTitles).length > 0 ? lineTitles : undefined,
    counterLineAmountsCents:
      state === "COUNTER_OFFERED" &&
      raw.counterLineAmountsCents &&
      typeof raw.counterLineAmountsCents === "object" &&
      Object.keys(raw.counterLineAmountsCents).length > 0
        ? { ...raw.counterLineAmountsCents }
        : undefined,
    assetClaims: Array.isArray(raw.assetClaims) ? [...raw.assetClaims] : undefined,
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
