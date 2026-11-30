import type { CategoryOption } from "../../types";
import type {
  BuyerOrder,
  BuyerOrderBucket,
  CatalogItem,
  MixedPolicyView,
  PickupPointItem,
  SiblingSkuItem,
  SpecOptionGroup,
  WholesaleTierItem,
} from "./storefrontTypes";

const CN_ORDER_WEIGHT: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

export function sortPickupPoints(points: PickupPointItem[] | undefined | null): PickupPointItem[] {
  if (!Array.isArray(points) || points.length <= 1) return points ?? [];
  const rank = (name: string): number => {
    const match = name.match(/([一二三四五六七八九十])号/);
    if (match && CN_ORDER_WEIGHT[match[1]]) return CN_ORDER_WEIGHT[match[1]];
    const numMatch = name.match(/(\d+)号/);
    if (numMatch) return Number(numMatch[1]);
    return 999;
  };
  return [...points].sort(
    (a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name, "zh-CN"),
  );
}

const DEFAULT_CATEGORY_NAMES: Record<string, string> = {
  GENERAL: "日用百货",
  HARDWARE: "五金工具",
  APPAREL: "服装鞋帽",
  OFFICE: "办公文具",
  PACKAGING: "包装耗材",
  EQUIPMENT: "商用设备",
  DISPLAY: "展示陈列",
};

const CONDITION_LABELS: Record<string, string> = {
  NEW_OVERSTOCK: "全新尾货",
  DISPLAY_SAMPLE: "展示样品",
  USED_EQUIPMENT: "二手设备",
  MIXED_ASSETS: "组合资产包",
  OTHER: "现货实拍",
};

const CART_STATUS_LABELS: Record<string, string> = {
  OK: "",
  UNPUBLISHED: "商品已下架",
  MERCHANT_INACTIVE: "店铺暂停接单",
  SCENE_NOT_ENABLED: "当前板块暂未开放",
  SELLER_TYPE_NOT_ENABLED: "当前卖家类型暂未开放",
  CATEGORY_NOT_ALLOWED: "商品类目已停用",
  SUPPLIER_DISABLED: "供货渠道暂停服务",
  OUT_OF_STOCK: "现货库存不足",
  MIXED_THRESHOLD_NOT_MET: "未满同店混批门槛",
  BELOW_MINIMUM: "未满单款起批量",
  INVALID_PURCHASE_STEP: "数量需符合加购步长",
};

const QUOTE_STATE_LABELS: Record<string, string> = {
  REQUESTED: "待商家报价",
  ISSUED: "商家已报价",
  QUOTED: "商家已报价",
  ACCEPTED: "已确认待下单",
  CONSUMED: "已生成订单",
  WITHDRAWN: "已撤回",
  EXPIRED: "报价已过期",
};

const AFTERSALES_STATE_LABELS: Record<string, string> = {
  APPLIED: "待商家处理",
  APPROVED: "商家已同意 · 待退款",
  SELLER_APPROVED: "商家已同意 · 待退款",
  REJECTED: "商家已驳回",
  DISPUTED: "平台客服介入中",
  RETURN_REQUIRED: "待寄回退货",
  RETURN_IN_TRANSIT: "退货寄回途中",
  REFUNDING: "退款入账中",
  REFUNDED: "已退款完结",
  WITHDRAWN: "已撤回关闭",
  CLOSED: "已关闭",
};

const INVOICE_STATE_LABELS: Record<string, string> = {
  REQUESTED: "待财务开票",
  ISSUED: "已开具电子发票",
  REJECTED: "开票申请已驳回",
  RED_FLUSH_REQUIRED: "退款待红冲",
  RED_FLUSHED: "已完成红冲",
  RED_FLUSH_PENDING_VERIFICATION: "红冲金额待核",
};

const TIMELINE_ACTOR_LABELS: Record<string, string> = {
  BUYER: "采购方",
  MERCHANT: "卖家店铺",
  PLATFORM: "平台客服",
  SYSTEM: "平台系统",
};

const TIMELINE_ACTION_LABELS: Record<string, string> = {
  OPENED: "提交售后申请",
  MERCHANT_APPROVED: "商家审核同意",
  MERCHANT_REJECTED: "商家驳回申请",
  BUYER_DISPUTED: "申请平台客服介入",
  PLATFORM_ARBITRATED_APPROVE: "平台仲裁支持退款",
  PLATFORM_ARBITRATED_REJECT: "平台仲裁维持原判",
  RETURN_SHIPPED: "寄出退货包裹",
  RETURN_INSPECTED: "商家签收验货通过",
  REFUND_REQUESTED: "发起原路退款",
  REFUND_CONFIRMED: "退款到账完结",
  BUYER_WITHDREW: "主动撤回申请",
};

export function formatYuan(cents: number | undefined | null): string {
  const safe = Number(cents ?? 0) / 100;
  return safe.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function splitPriceParts(cents: number | undefined | null): {
  whole: string;
  fraction: string;
} {
  const formatted = formatYuan(cents);
  const [whole = "0", fraction = "00"] = formatted.split(".");
  return { whole, fraction };
}

import { formatShanghaiDateTime } from "../../constants/domainLabels";

export function shortDocNo(rawId: string | undefined | null): string {
  if (!rawId) return "--------";
  const cleaned = rawId.replace(/^[a-zA-Z]+[_-]/, "").replace(/[^a-zA-Z0-9]/g, "");
  const slice = (cleaned || rawId).slice(0, 8).toUpperCase();
  return slice || "--------";
}

export function formatDateTime(iso: string | undefined | null): string {
  if (!iso) return "—";
  return formatShanghaiDateTime(iso) || "—";
}

export function formatClearanceDeadline(expiresAt: string | undefined | null): {
  dateText: string;
  remainText: string;
  urgent: boolean;
} | null {
  if (!expiresAt) return null;
  const endMs = new Date(expiresAt).getTime();
  if (!Number.isFinite(endMs)) {
    return {
      dateText: String(expiresAt).slice(0, 10),
      remainText: "",
      urgent: false,
    };
  }
  const dateText =
    formatShanghaiDateTime(expiresAt).slice(0, 10) ||
    new Date(endMs + 8 * 3600_000).toISOString().slice(0, 10);
  const diffMs = endMs - Date.now();
  if (diffMs <= 0) {
    return { dateText, remainText: "即将截止", urgent: true };
  }
  const diffHours = Math.floor(diffMs / 3600_000);
  if (diffHours < 24) {
    return {
      dateText,
      remainText: `剩余 ${Math.max(1, diffHours)} 小时`,
      urgent: true,
    };
  }
  const diffDays = Math.ceil(diffMs / 86400_000);
  return {
    dateText,
    remainText: `剩余 ${diffDays} 天`,
    urgent: diffDays <= 5,
  };
}

export function formatCountdownText(expiresAt: string | undefined | null, nowMs: number): string {
  if (!expiresAt) return "";
  const endMs = new Date(expiresAt).getTime();
  if (!Number.isFinite(endMs)) return "";
  const remainSec = Math.floor((endMs - nowMs) / 1000);
  if (remainSec <= 0) return "支付时效已截止";
  const hours = Math.floor(remainSec / 3600);
  const mins = Math.floor((remainSec % 3600) / 60);
  const secs = remainSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) {
    return `${hours}小时${pad(mins)}分${pad(secs)}秒`;
  }
  return `${pad(mins)}分${pad(secs)}秒`;
}

export function categoryNameOf(
  code: string | undefined | null,
  categories?: CategoryOption[],
): string {
  if (!code) return "精选货源";
  const hit = categories?.find((item) => item.code === code);
  if (hit?.name) return hit.name;
  if (DEFAULT_CATEGORY_NAMES[code]) return DEFAULT_CATEGORY_NAMES[code];
  return /^[A-Z0-9_]+$/.test(code) ? "优选品类" : code;
}

export function sellerBadgeInfo(sellerType: string | undefined | null): {
  label: string;
  shortLabel: string;
  tone: "self" | "factory" | "merchant";
} | null {
  if (sellerType === "SELF_OPERATED") {
    return { label: "易富路自营", shortLabel: "自营", tone: "self" };
  }
  if (sellerType === "FACTORY") {
    return { label: "源头工厂", shortLabel: "源头工厂", tone: "factory" };
  }
  if (sellerType === "MERCHANT") {
    return { label: "实力商家", shortLabel: "实力商家", tone: "merchant" };
  }
  return null;
}

export function conditionLabelOf(code: string | undefined | null): string {
  if (!code) return "实物成色见说明";
  if (CONDITION_LABELS[code]) return CONDITION_LABELS[code];
  return /^[A-Z0-9_]+$/.test(code) ? "现货清仓" : code;
}

export function saleModeLabelOf(mode: string | undefined | null): string {
  if (mode === "TAKE_ALL") return "整批打包";
  if (mode === "PIECE") return "按件清仓";
  return "清仓特惠";
}

export function availabilityLabelOf(availability: string | undefined | null): string {
  if (availability === "AVAILABLE") return "现货在售";
  if (availability === "PAUSED") return "暂停售卖";
  if (availability === "RESERVED") return "已被预订";
  if (availability === "SOLD_OUT") return "已售罄";
  return "现货在售";
}

export function supportsPickup(item: { deliveryMethods?: string[] } | null | undefined): boolean {
  if (!item?.deliveryMethods || item.deliveryMethods.length === 0) return false;
  return item.deliveryMethods.includes("PICKUP");
}

export function supportsShipping(item: { deliveryMethods?: string[] } | null | undefined): boolean {
  if (!item?.deliveryMethods || item.deliveryMethods.length === 0) return true;
  return item.deliveryMethods.includes("SHIP");
}

export function fulfillmentModeInfo(
  fulfillmentMode?: string | null,
  deliveryMethod?: string | null,
): {
  badge: string;
  detail: string;
  isDropship: boolean;
} {
  if (deliveryMethod === "PICKUP") {
    return {
      badge: "门店自提",
      detail: "买家到店凭 8 位提货码自提",
      isDropship: false,
    };
  }
  if (fulfillmentMode === "SUPPLIER_DROPSHIP") {
    return {
      badge: "厂家直发",
      detail: "源头合作厂家直发",
      isDropship: true,
    };
  }
  return {
    badge: "自有仓现货",
    detail: "商家自有仓现货直发",
    isDropship: false,
  };
}

export function catalogImageIds(item: CatalogItem | null | undefined): string[] {
  if (!item) return [];
  const raw = item.scene === "CLEARANCE" ? item.disclosure?.images : item.images;
  return Array.isArray(raw) ? raw.filter(Boolean) : [];
}

export function lowestUnitPriceCents(item: CatalogItem): number {
  if (item.scene === "WHOLESALE" && item.tiers && item.tiers.length > 0) {
    return Math.min(...item.tiers.map((tier) => tier.unitPriceCents));
  }
  return item.priceCents;
}

export function startingUnitPriceCents(item: CatalogItem): number {
  if (item.scene === "WHOLESALE" && item.tiers && item.tiers.length > 0) {
    return item.tiers[0].unitPriceCents;
  }
  return item.priceCents;
}

export function itemUnitLabel(item: CatalogItem): string {
  if (item.scene === "CLEARANCE") {
    return item.saleMode === "TAKE_ALL" ? "批" : "件";
  }
  return item.unit || "件";
}

export function formatTierColumns(
  tiers: WholesaleTierItem[] | undefined,
  minOrderQty: number | undefined,
  unit: string,
): Array<{ rangeLabel: string; priceCents: number; threshold: number }> {
  const sorted = [...(tiers ?? [])].sort((a, b) => a.threshold - b.threshold);
  if (sorted.length === 0) return [];
  const moq = Math.max(1, minOrderQty || 1);
  return sorted.map((tier, idx) => {
    const start = idx === 0 ? Math.max(moq, tier.threshold) : tier.threshold;
    const next = sorted[idx + 1];
    let rangeLabel: string;
    if (!next) {
      rangeLabel = sorted.length === 1 ? `${start}${unit}起批` : `≥${start}${unit}`;
    } else if (next.threshold - 1 <= start) {
      rangeLabel = `${start}${unit}`;
    } else {
      rangeLabel = `${start}~${next.threshold - 1}${unit}`;
    }
    return {
      rangeLabel,
      priceCents: tier.unitPriceCents,
      threshold: start,
    };
  });
}

export function matchWholesaleTier(
  tiers: WholesaleTierItem[] | undefined,
  quantity: number,
): WholesaleTierItem | null {
  const sorted = [...(tiers ?? [])].sort((a, b) => a.threshold - b.threshold);
  if (sorted.length === 0) return null;
  let hit = sorted[0];
  for (const tier of sorted) {
    if (quantity >= tier.threshold) {
      hit = tier;
    }
  }
  return hit;
}

export function computeNextTierHint(
  tiers: WholesaleTierItem[] | undefined,
  currentQty: number,
  minOrderQty: number,
  purchaseStep: number,
  available: number,
): {
  addQty: number;
  targetQty: number;
  nextUnitCents: number;
  saveTotalCents: number;
} | null {
  const sorted = [...(tiers ?? [])].sort((a, b) => a.threshold - b.threshold);
  if (sorted.length < 2 || available <= 0) return null;
  const currentTier = matchWholesaleTier(sorted, currentQty);
  if (!currentTier) return null;
  const min = Math.max(1, Math.floor(minOrderQty || 1));
  const step = Math.max(1, Math.floor(purchaseStep || 1));

  const nextTier = sorted.find(
    (t) => t.threshold > currentQty && t.unitPriceCents < currentTier.unitPriceCents,
  );
  if (!nextTier) return null;

  const rawTarget = Math.max(min, nextTier.threshold);
  const rem = (rawTarget - min) % step;
  const targetQty = rem === 0 ? rawTarget : rawTarget + (step - rem);
  if (targetQty <= currentQty || targetQty > available) return null;

  const addQty = targetQty - currentQty;
  const saveTotalCents = (currentTier.unitPriceCents - nextTier.unitPriceCents) * targetQty;
  if (saveTotalCents <= 0) return null;

  return {
    addQty,
    targetQty,
    nextUnitCents: nextTier.unitPriceCents,
    saveTotalCents,
  };
}

export function formatMixedPolicyBanner(
  policy: MixedPolicyView | undefined,
  fallbackUnit: string,
): string {
  if (!policy || !policy.enabled) return "";
  if (policy.thresholdType === "QUANTITY") {
    const u = policy.quantityUnit || fallbackUnit || "件";
    return policy.waiveSkuMinimum
      ? `支持同店混批：满 ${policy.minimum}${u} 免单款起批量限制`
      : `支持同店混批：满 ${policy.minimum}${u} 起订`;
  }
  return policy.waiveSkuMinimum
    ? `支持同店混批：满 ¥${formatYuan(policy.minimum)} 免单款起批量限制`
    : `支持同店混批：满 ¥${formatYuan(policy.minimum)} 起订`;
}

export function snapQuantity(
  rawQty: number,
  minOrderQty: number,
  purchaseStep: number,
  available: number,
): number {
  const min = Math.max(1, Math.floor(minOrderQty || 1));
  const step = Math.max(1, Math.floor(purchaseStep || 1));
  const max = Math.max(0, Math.floor(available || 0));
  if (max > 0 && max < min) return max;
  let next = Math.floor(Number.isFinite(rawQty) ? rawQty : min);
  if (next < min) next = min;
  const rem = (next - min) % step;
  if (rem !== 0) {
    next = next - rem;
  }
  if (max >= min && next > max) {
    next = min + Math.floor((max - min) / step) * step;
  }
  return Math.max(min, next);
}

export function stepQuantityByDelta(
  currentQty: number,
  deltaSteps: number,
  minOrderQty: number,
  purchaseStep: number,
  available: number,
): number {
  const min = Math.max(1, Math.floor(minOrderQty || 1));
  const step = Math.max(1, Math.floor(purchaseStep || 1));
  const snapped = snapQuantity(currentQty, min, step, available);
  const candidate = snapped + deltaSteps * step;
  return snapQuantity(candidate, min, step, available);
}

export function validateQuantity(
  qty: number,
  minOrderQty: number,
  purchaseStep: number,
  available: number,
  unit: string,
): string {
  const min = Math.max(1, Math.floor(minOrderQty || 1));
  const step = Math.max(1, Math.floor(purchaseStep || 1));
  if (!Number.isInteger(qty) || qty <= 0) return "请输入有效的正整数采购数量";
  if (available <= 0) return "当前规格暂时缺货";
  if (qty < min) return `最低起批量为 ${min}${unit}`;
  if ((qty - min) % step !== 0) {
    return `数量需从 ${min}${unit} 起，按 ${step}${unit} 的倍数增减`;
  }
  if (qty > available) return `当前现货最多可订 ${available}${unit}`;
  return "";
}

export function buildSpecGroups(
  siblings: SiblingSkuItem[] | undefined,
  current: CatalogItem,
): SpecOptionGroup[] {
  const list = siblings ?? [];
  if (list.length <= 1) return [];
  const names: string[] = [];
  for (const sku of list) {
    for (const key of Object.keys(sku.specs ?? {})) {
      if (!names.includes(key)) names.push(key);
    }
  }
  const currentSpecs = current.specs ?? {};
  return names.map((name) => {
    const values: string[] = [];
    for (const sku of list) {
      const val = sku.specs?.[name];
      if (val && !values.includes(val)) values.push(val);
    }
    return {
      name,
      options: values.map((val) => {
        const target = { ...currentSpecs, [name]: val };
        const exact = list.find((sku) =>
          names.every((dim) => sku.specs?.[dim] === target[dim]),
        );
        const matched = exact ?? list.find((sku) => sku.specs?.[name] === val) ?? list[0];
        return {
          value: val,
          selected: currentSpecs[name] === val,
          listingId: matched.listingId,
          soldOut: !(matched.available > 0),
        };
      }),
    };
  });
}

export function formatSpecSummary(specs: Record<string, string> | undefined | null): string {
  if (!specs) return "";
  return Object.entries(specs)
    .filter(([, v]) => Boolean(v))
    .map(([k, v]) => `${k}：${v}`)
    .join(" · ");
}

export function cartStatusLabelOf(code: string | undefined | null): string {
  if (!code) return "";
  return CART_STATUS_LABELS[code] ?? "请核对商品数量";
}

export function orderStatusInfo(order: BuyerOrder): {
  label: string;
  bucket: BuyerOrderBucket;
  tone: "orange" | "blue" | "teal" | "green" | "muted";
  stepIndex: 0 | 1 | 2 | 3;
} {
  if (order.state === "CANCELLED") {
    return { label: "已取消", bucket: "DONE", tone: "muted", stepIndex: 0 };
  }
  if (order.state === "CLOSED") {
    return { label: "已退款关闭", bucket: "DONE", tone: "muted", stepIndex: 1 };
  }
  if (order.state === "COMPLETED") {
    return { label: "交易完成", bucket: "DONE", tone: "green", stepIndex: 3 };
  }
  if (order.paymentState !== "PAID") {
    return { label: "待付款", bucket: "PENDING_PAY", tone: "orange", stepIndex: 0 };
  }
  const shippedQty = Object.values(order.shipped ?? {}).reduce(
    (s, n) => s + Number(n ?? 0),
    0,
  );
  if (shippedQty === 0) {
    return {
      label: order.delivery?.method === "PICKUP" ? "待门店备货" : "待卖家发货",
      bucket: "PENDING_SHIP",
      tone: "blue",
      stepIndex: 1,
    };
  }
  return {
    label: order.delivery?.method === "PICKUP" ? "已备妥待自提" : "已发货待收货",
    bucket: "PENDING_RECEIVE",
    tone: "teal",
    stepIndex: 2,
  };
}

export function orderRefundedCents(order: BuyerOrder): number {
  if (typeof order.refundBudget?.refunded === "number") {
    return order.refundBudget.refunded;
  }
  const paidLines = Object.values(order.refundBudget?.paidCents ?? {}).reduce(
    (sum, n) => sum + Number(n ?? 0),
    0,
  );
  return paidLines + Number(order.refundBudget?.freightPaid ?? 0);
}

export function orderHeldRefundCents(order: BuyerOrder): number {
  if (typeof order.refundBudget?.held === "number") {
    return order.refundBudget.held;
  }
  const heldLines = Object.values(order.refundBudget?.heldCents ?? {}).reduce(
    (sum, n) => sum + Number(n ?? 0),
    0,
  );
  return heldLines + Number(order.refundBudget?.freightHeld ?? 0);
}

export function shipmentStatusLabelOf(
  method: string | undefined,
  state: string | undefined,
): string {
  const isPickup = method === "PICKUP";
  if (state === "READY") return "待提货";
  if (state === "SHIPPED") return "运输中 · 待签收";
  if (state === "RECEIVED") return isPickup ? "已自提" : "已签收";
  return isPickup ? "待备货" : "待发货";
}

export function quoteStateLabelOf(state: string | undefined | null): {
  label: string;
  tone: "orange" | "blue" | "green" | "muted";
} {
  if (!state) return { label: "处理中", tone: "blue" };
  const label = QUOTE_STATE_LABELS[state] ?? "处理中";
  if (state === "ISSUED" || state === "QUOTED") return { label, tone: "orange" };
  if (state === "ACCEPTED") return { label, tone: "blue" };
  if (state === "CONSUMED") return { label, tone: "green" };
  if (state === "REQUESTED") return { label, tone: "blue" };
  return { label, tone: "muted" };
}

export function appointmentStateInfo(state: string | undefined | null): {
  label: string;
  tone: "orange" | "green" | "muted";
} {
  if (state === "ACCEPTED") return { label: "已确认接待", tone: "green" };
  if (state === "DECLINED") return { label: "已婉拒", tone: "muted" };
  if (state === "CANCELLED") return { label: "已取消", tone: "muted" };
  return { label: "待商家确认", tone: "orange" };
}

export function afterSalesStateLabelOf(state: string | undefined | null): string {
  if (!state) return "处理中";
  return AFTERSALES_STATE_LABELS[state] ?? "售后处理中";
}

export function afterSalesStateInfo(state: string | undefined | null): {
  label: string;
  tone: "orange" | "blue" | "green" | "crimson" | "muted";
} {
  const label = afterSalesStateLabelOf(state);
  if (state === "REFUNDED") return { label, tone: "green" };
  if (state === "DISPUTED" || state === "REJECTED") return { label, tone: "crimson" };
  if (
    state === "APPROVED" ||
    state === "SELLER_APPROVED" ||
    state === "RETURN_IN_TRANSIT" ||
    state === "REFUNDING"
  ) {
    return { label, tone: "blue" };
  }
  if (state === "WITHDRAWN" || state === "CLOSED") return { label, tone: "muted" };
  return { label, tone: "orange" };
}

export function afterSalesTypeLabelOf(type: string | undefined | null): string {
  if (type === "RETURN_REFUND") return "退货退款";
  return "仅退款";
}

export function afterSalesTimelineLabel(
  actorRole: string | undefined,
  action: string | undefined,
): { actorLabel: string; actionLabel: string } {
  const actorLabel = (actorRole && TIMELINE_ACTOR_LABELS[actorRole]) || "参与方";
  const actionLabel = (action && TIMELINE_ACTION_LABELS[action]) || "进度更新";
  return { actorLabel, actionLabel };
}

export function invoiceStateLabelOf(state: string | undefined | null): {
  label: string;
  tone: "orange" | "green" | "muted";
} {
  if (!state) return { label: "处理中", tone: "orange" };
  const label = INVOICE_STATE_LABELS[state] ?? "开票处理中";
  if (state === "ISSUED") return { label, tone: "green" };
  if (state === "REJECTED" || state === "RED_FLUSHED") return { label, tone: "muted" };
  return { label, tone: "orange" };
}

export function extractSnapshotFirstImage(snapshotJson: string | undefined | null): string {
  if (!snapshotJson) return "";
  try {
    const parsed = JSON.parse(snapshotJson) as {
      images?: unknown;
      disclosure?: { images?: unknown };
    };
    const imgs = Array.isArray(parsed?.disclosure?.images)
      ? parsed.disclosure.images
      : Array.isArray(parsed?.images)
        ? parsed.images
        : [];
    const first = imgs.find((item) => typeof item === "string" && item.length > 0);
    return typeof first === "string" ? first : "";
  } catch {
    return "";
  }
}
