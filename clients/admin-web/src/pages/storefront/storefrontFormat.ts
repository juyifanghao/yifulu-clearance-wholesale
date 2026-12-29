import { BRAND } from "../../generated/brand";
import {
  deriveReturnShipmentDeadlineIso,
  resolveAfterSalesTimelineLabel,
} from "../../domain/afterSalesTimeline";
import {
  orderHeldRefundCents,
  orderRefundedCents,
  resolveBuyerOrderStatus,
  type BuyerOrderStatusView,
  type BuyerPaymentLike,
} from "../../domain/buyerOrderView";
import { formatShanghaiDateTime, formatShanghaiDate } from "../../domain/dateTime";
import { formatStorefrontYuan as formatYuan } from "../../domain/money";
import { isRecord } from "../../services/apiBoundary";
import type { MerchantTaxPolicyDTO } from "../../generated/contracts";
import type { CategoryOption } from "../../types";
import type {
  BuyerOrder,
  CatalogItem,
  MixedPolicyView,
  PickupPointItem,
  WholesaleTierItem,
} from "./storefrontTypes";

const CN_DIGIT_VALUE: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

function parseChineseNumeral(raw: string): number | null {
  if (!raw) return null;
  if (raw === "十") return 10;
  const tenIdx = raw.indexOf("十");
  if (tenIdx !== -1) {
    const tensRaw = raw.slice(0, tenIdx);
    const onesRaw = raw.slice(tenIdx + 1);
    const tens = tensRaw ? CN_DIGIT_VALUE[tensRaw] : 1;
    const ones = onesRaw ? CN_DIGIT_VALUE[onesRaw] : 0;
    if (tens === undefined || ones === undefined) return null;
    return tens * 10 + ones;
  }
  if (raw.length === 1 && CN_DIGIT_VALUE[raw] !== undefined) {
    return CN_DIGIT_VALUE[raw];
  }
  return null;
}

export function sortPickupPoints(points: PickupPointItem[] | undefined | null): PickupPointItem[] {
  if (!Array.isArray(points) || points.length <= 1) return points ?? [];
  const rank = (name: string): number => {
    const cnMatch = name.match(
      /([一二两三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])号/,
    );
    if (cnMatch) {
      const parsed = parseChineseNumeral(cnMatch[1]);
      if (parsed !== null) return parsed;
    }
    const numMatch = name.match(/(\d+)号/);
    if (numMatch) return Number(numMatch[1]);
    const leadingNumMatch = name.match(/^\s*(\d+)/);
    if (leadingNumMatch) return Number(leadingNumMatch[1]);
    return Number.MAX_SAFE_INTEGER;
  };
  return [...points].sort(
    (a, b) =>
      rank(a.name) - rank(b.name) ||
      a.name.localeCompare(b.name, "zh-CN") ||
      a.id.localeCompare(b.id),
  );
}

const DEFAULT_CATEGORY_NAMES: Record<string, string> = {
  OFFICE: "办公文具",
  CLEAN: "个护家清",
  GENERAL: "日用百货",
  APPLIANCE: "家电数码",
  APPAREL: "服装鞋帽",
  PACKAGING: "包装耗材",
  LOGISTICS: "物流仓储",
  FURNITURE: "办公家具",
  HARDWARE: "五金工具",
  SAFETY: "劳保防护",
  DISPLAY: "展示陈列",
  EQUIPMENT: "商用设备",
};

const SELF_OPERATED_TITLE_PREFIX_RE =
  /^(?:【聚方自营】|\[聚方自营\]|聚方好货自营[\s·・\-—]+|聚方自营[\s·・\-—]+)/u;

export function formatStorefrontDisplayTitle(
  title: string,
  options?: { stripSelfOperatedPrefix?: boolean },
): string {
  const trimmed = (title ?? "").trim();
  if (!trimmed || options?.stripSelfOperatedPrefix === false) {
    return trimmed;
  }
  const stripped = trimmed.replace(SELF_OPERATED_TITLE_PREFIX_RE, "").trim();
  return stripped || trimmed;
}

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

const AFTERSALES_STATE_LABELS: Record<string, string> = {
  APPLIED: "待商家处理",
  COUNTER_OFFERED: "商家已还价 · 待确认",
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

export {
  deriveReturnShipmentDeadlineIso,
  formatYuan,
  orderHeldRefundCents,
  orderRefundedCents,
};
export { splitPricePartsFromCents as splitPriceParts } from "../../domain/money";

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
      dateText: String(expiresAt).trim(),
      remainText: "",
      urgent: false,
    };
  }
  const dateText = formatShanghaiDate(expiresAt) || formatShanghaiDate(endMs);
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
  return /^[A-Za-z0-9_-]+$/.test(code) ? "优选品类" : code;
}

export function sellerBadgeInfo(sellerType: string | undefined | null): {
  label: string;
  shortLabel: string;
  tone: "self" | "factory" | "merchant";
} | null {
  if (sellerType === "SELF_OPERATED") {
    return { label: `${BRAND.brandName}自营`, shortLabel: "自营", tone: "self" };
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
  const cdnList =
    item.scene === "CLEARANCE"
      ? (item.disclosure?.imageUrls ?? item.imageUrls)
      : item.imageUrls;
  const raw = item.scene === "CLEARANCE" ? item.disclosure?.images : item.images;
  const out: string[] = [];
  if (item.publicUrl && item.publicUrl.trim()) {
    out.push(item.publicUrl.trim());
  }
  if (Array.isArray(cdnList)) {
    for (const url of cdnList) {
      if (url && url.trim() && !out.includes(url.trim())) {
        out.push(url.trim());
      }
    }
  }
  if (out.length > 0) return out;
  return Array.isArray(raw) ? raw.filter(Boolean) : [];
}

export function isWholesaleMoqWaivable(item: CatalogItem): boolean {
  if (item.scene !== "WHOLESALE") return false;
  if (typeof item.mixedMoqWaivable === "boolean") {
    return item.mixedMoqWaivable;
  }
  const policy = item.mixedPolicy;
  if (!policy || !policy.enabled || !policy.waiveSkuMinimum) return false;
  if (
    policy.thresholdType === "QUANTITY" &&
    policy.quantityUnit &&
    item.unit &&
    policy.quantityUnit.trim() !== item.unit.trim()
  ) {
    return false;
  }
  return true;
}

export function moqUnitPriceCentsOf(item: CatalogItem): number {
  if (item.scene !== "WHOLESALE") {
    return item.priceCents;
  }
  if (
    typeof item.moqUnitPriceCents === "number" &&
    Number.isFinite(item.moqUnitPriceCents) &&
    item.moqUnitPriceCents > 0
  ) {
    return item.moqUnitPriceCents;
  }
  if (item.tiers && item.tiers.length > 0) {
    const moq = Math.max(1, item.minOrderQty ?? 1);
    const matched = matchWholesaleTier(item.tiers, moq);
    if (matched) return matched.unitPriceCents;
  }
  return item.priceCents;
}

export function minPurchaseTotalCentsOf(item: CatalogItem): number {
  if (
    typeof item.minPurchaseTotalCents === "number" &&
    Number.isFinite(item.minPurchaseTotalCents) &&
    item.minPurchaseTotalCents > 0
  ) {
    return item.minPurchaseTotalCents;
  }
  if (item.scene === "WHOLESALE") {
    const moq = Math.max(1, item.minOrderQty ?? 1);
    return moqUnitPriceCentsOf(item) * moq;
  }
  return item.priceCents;
}

export function lowerWholesaleTierOf(item: CatalogItem): WholesaleTierItem | null {
  if (item.scene !== "WHOLESALE" || !item.tiers || item.tiers.length === 0) {
    return null;
  }
  const sorted = [...item.tiers].sort((a, b) => a.threshold - b.threshold);
  const lowest = sorted[sorted.length - 1];
  const moq = Math.max(1, item.minOrderQty ?? 1);
  const moqUnit = moqUnitPriceCentsOf(item);
  if (lowest && lowest.threshold > moq && lowest.unitPriceCents < moqUnit) {
    return lowest;
  }
  return null;
}

export function lowestUnitPriceCents(item: CatalogItem): number {
  if (
    item.scene === "WHOLESALE" &&
    typeof item.lowestUnitPriceCents === "number" &&
    Number.isFinite(item.lowestUnitPriceCents) &&
    item.lowestUnitPriceCents > 0
  ) {
    return item.lowestUnitPriceCents;
  }
  if (item.scene === "WHOLESALE" && item.tiers && item.tiers.length > 0) {
    return Math.min(...item.tiers.map((tier) => tier.unitPriceCents));
  }
  return item.priceCents;
}

export function resolveClearancePieceUnit(
  assets?: Array<{ unit?: string | null }> | null,
  fallbackUnit?: string | null,
): string {
  const units = (assets ?? [])
    .map((asset) => asset?.unit?.trim() ?? "")
    .filter(Boolean);
  if (units.length > 0) {
    const first = units[0];
    return units.every((u) => u === first) ? first : "件";
  }
  return fallbackUnit?.trim() || "件";
}

export function itemUnitLabel(
  item: Pick<CatalogItem, "scene" | "saleMode" | "unit"> & {
    assets?: Array<{ unit?: string | null }>;
  },
): string {
  if (item.scene === "CLEARANCE") {
    return item.saleMode === "TAKE_ALL"
      ? "批"
      : resolveClearancePieceUnit(item.assets, item.unit);
  }
  return item.unit?.trim() || "件";
}

export interface WholesaleTierColumn { rangeLabel: string; priceCents: number; threshold: number; clickQty: number; }

export function formatTierColumns(
  tiers: WholesaleTierItem[] | undefined,
  minOrderQty: number | undefined,
  unit: string,
  waivable = false,
): WholesaleTierColumn[] {
  const sorted = [...(tiers ?? [])].sort((a, b) => a.threshold - b.threshold);
  if (sorted.length === 0) return [];
  const moq = Math.max(1, minOrderQty || 1);
  const visible = waivable
    ? sorted
    : sorted.filter(
        (_tier, idx) => !(sorted[idx + 1] && sorted[idx + 1].threshold <= moq),
      );
  return visible.map((tier, idx) => {
    const start = idx === 0 && !waivable ? Math.max(moq, tier.threshold) : tier.threshold;
    const next = visible[idx + 1];
    const rangeLabel = !next
      ? visible.length === 1 ? `${start}${unit}起批` : `≥${start}${unit}`
      : next.threshold - 1 <= start ? `${start}${unit}` : `${start}~${next.threshold - 1}${unit}`;
    return { rangeLabel, priceCents: tier.unitPriceCents, threshold: tier.threshold, clickQty: Math.max(moq, tier.threshold) };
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
  waiveSkuMinimum = false,
): number {
  const min = Math.max(1, Math.floor(minOrderQty || 1));
  const step = Math.max(1, Math.floor(purchaseStep || 1));
  const max = Math.max(0, Math.floor(available || 0));
  if (max > 0 && max < min) {
    return waiveSkuMinimum ? Math.floor(max / step) * step : max;
  }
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

export function orderStatusInfo(
  order: BuyerOrder,
  payment?: BuyerPaymentLike | null,
): BuyerOrderStatusView {
  return resolveBuyerOrderStatus(order, payment);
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
    state === "COUNTER_OFFERED" ||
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

export function afterSalesResolutionModeLabelOf(
  mode: string | undefined | null,
): string {
  if (mode === "NEGOTIATED_COMPENSATION") return "协商折价赔偿（不退货）";
  if (mode === "PARTIAL_ASSET_RETURN") return "部分子资产退回赔付";
  return "按数量退货/退款";
}

export function afterSalesTimelineLabel(
  actorRole: string | undefined,
  action: string | undefined,
): { actorLabel: string; actionLabel: string } {
  return resolveAfterSalesTimelineLabel(actorRole, action, "buyer");
}

export function invoiceStateLabelOf(
  state: string | undefined | null,
  issuerMode?: string | null,
): {
  label: string;
  tone: "orange" | "green" | "muted";
} {
  if (!state) return { label: "处理中", tone: "orange" };
  if (state === "REQUESTED" && issuerMode === "MERCHANT_DIRECT") {
    return { label: "待商家开票", tone: "orange" };
  }
  const label = INVOICE_STATE_LABELS[state] ?? "开票处理中";
  if (state === "ISSUED") return { label, tone: "green" };
  if (state === "REJECTED" || state === "RED_FLUSHED") {
    return { label, tone: "muted" };
  }
  return { label, tone: "orange" };
}

export function invoiceIssuerModeLabelOf(
  issuerMode?: string | null,
): { label: string; tone: "blue" | "green" } {
  if (issuerMode === "MERCHANT_DIRECT") {
    return { label: "商家直开", tone: "blue" };
  }
  return { label: "平台自营开票", tone: "green" };
}

/**
 * 与后端 InvoiceCases.computeInvoiceableCents 1:1 对齐的买家端可开票净额核算：
 * 生效税票策略 freightInvoicable=false 时扣除未退运费。
 */
export function computeBuyerOrderInvoiceableCents(
  order: Pick<
    BuyerOrder,
    "totalCents" | "freightCents" | "refundBudget" | "taxPolicySnapshot"
  >,
  shopTaxPolicy?: MerchantTaxPolicyDTO | null,
): {
  invoiceableCents: number;
  freightExcluded: boolean;
  unrefundedFreightCents: number;
} {
  const refundedCents = orderRefundedCents(order);
  const totalNet = Math.max(0, order.totalCents - refundedCents);
  const effectiveFreightInvoicable =
    order.taxPolicySnapshot?.freightInvoicable ??
    shopTaxPolicy?.freightInvoicable ??
    true;
  if (effectiveFreightInvoicable !== false) {
    return {
      invoiceableCents: totalNet,
      freightExcluded: false,
      unrefundedFreightCents: 0,
    };
  }
  const freightCents = Math.max(0, Number(order.freightCents ?? 0));
  const freightPaid = Math.max(
    0,
    Number(order.refundBudget?.freightPaid ?? 0),
  );
  const unrefundedFreightCents = Math.max(0, freightCents - freightPaid);
  return {
    invoiceableCents: Math.max(0, totalNet - unrefundedFreightCents),
    freightExcluded: true,
    unrefundedFreightCents,
  };
}

export function formatTaxPolicyDisclosure(
  taxPolicy?: MerchantTaxPolicyDTO | null,
  sellerType?: string | null,
): {
  supportsOnlineInvoicing: boolean;
  badgeText: string;
  summaryText: string;
  taxBasisText: string;
  typesText: string;
  freightText: string;
  leadDaysText: string;
} | null {
  const effective: MerchantTaxPolicyDTO | null =
    taxPolicy ??
    (sellerType === "SELF_OPERATED"
      ? {
          supportedInvoiceTypes: ["NORMAL", "SPECIAL"],
          priceTaxInclusive: true,
          freightInvoicable: true,
          issueLeadDays: 7,
        }
      : null);
  if (!effective) return null;

  const taxBasisText = effective.priceTaxInclusive ? "报价含税" : "报价不含税";
  const rawTypes = effective.supportedInvoiceTypes ?? [];
  const typeLabels: string[] = [];
  if (rawTypes.includes("NORMAL")) typeLabels.push("增值税普票");
  if (rawTypes.includes("SPECIAL")) typeLabels.push("增值税专票");

  if (typeLabels.length === 0) {
    return {
      supportsOnlineInvoicing: false,
      badgeText: "暂不支持线上电子开票",
      summaryText: `${taxBasisText} · 暂不支持线上电子开票`,
      taxBasisText,
      typesText: "暂不支持线上电子开票",
      freightText: "",
      leadDaysText: "",
    };
  }

  const typesText = typeLabels.join("/");
  const freightText = effective.freightInvoicable
    ? "运费可一并开票"
    : "运费不计入开票";
  const leadDaysText = `承诺 ${effective.issueLeadDays} 个工作日内开具`;
  return {
    supportsOnlineInvoicing: true,
    badgeText: `支持${typesText}`,
    summaryText: `${taxBasisText} · 支持${typesText} · ${freightText} · ${leadDaysText}`,
    taxBasisText,
    typesText,
    freightText,
    leadDaysText,
  };
}

export function extractSnapshotFirstImage(snapshotJson: string | undefined | null): string {
  if (!snapshotJson) return "";
  try {
    const parsed: unknown = JSON.parse(snapshotJson);
    if (!isRecord(parsed)) return "";
    if (typeof parsed.publicUrl === "string" && parsed.publicUrl.trim()) {
      return parsed.publicUrl.trim();
    }
    const disclosure = isRecord(parsed.disclosure) ? parsed.disclosure : null;
    const cdnImgs = Array.isArray(disclosure?.imageUrls)
      ? disclosure.imageUrls
      : Array.isArray(parsed.imageUrls)
        ? parsed.imageUrls
        : [];
    const firstCdn = cdnImgs.find(
      (item): item is string => typeof item === "string" && item.trim().length > 0,
    );
    if (firstCdn) return firstCdn.trim();
    const imgs = Array.isArray(disclosure?.images)
      ? disclosure.images
      : Array.isArray(parsed.images)
        ? parsed.images
        : [];
    const first = imgs.find((item): item is string => typeof item === "string" && item.length > 0);
    return first ?? "";
  } catch {
    return "";
  }
}
