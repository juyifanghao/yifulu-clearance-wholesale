import { formatShanghaiDate, formatShanghaiDateTime } from "../domain/dateTime";
import { centsToYuan } from "../domain/money";
import { type RawTradeOrder, mapTradeOrder } from "../domain/orderModel";
import { resolveQuoteValidity } from "../domain/clearanceValidity";
import type {
  AfterSalesItem,
  AuditLogItem,
  Merchant,
  Order,
  Product,
  Quote,
  SellerType,
} from "../types";
import type {
  CommandResponsesAllocation,
  CommandResponsesClearanceLot,
  EnrichedAFTER_SALESStaff,
  EnrichedMERCHANTSStaff,
  EnrichedQUOTESStaff,
  FinanceOrderResponseDTO,
  ReadResponsesAuditEntry,
  TradeOrderResponseDTO,
} from "../generated/contracts";
import {
  formatBuyerContact,
  formatCategories,
  shortCode,
  shortId,
} from "../utils/format";
import { getCachedOrderMediaUrl } from "./apiCore";

export const text = (value: unknown, fallback = "") =>
  value == null ? fallback : String(value);

export const firstChar = (value: string) => value.trim().slice(0, 1) || "货";

export const normalizeSellerType = (
  value: unknown,
  selfOperated?: unknown,
): SellerType | undefined => {
  if (
    value === "SELF_OPERATED" ||
    value === "FACTORY" ||
    value === "MERCHANT"
  ) {
    return value;
  }
  if (selfOperated === true) return "SELF_OPERATED";
  return undefined;
};

export type MerchantResponse = EnrichedMERCHANTSStaff & {
  servicePhone?: string;
  pickupPointCount?: number;
  products?: number;
  paidAmount?: number;
  createdAt?: string;
};

export const mapMerchant = (raw: MerchantResponse): Merchant => {
  const rawState = text(raw.state, "APPLIED");
  const status: Merchant["status"] =
    rawState === "ACTIVE"
      ? "ACTIVE"
      : rawState === "SUSPENDED"
        ? "SUSPENDED"
        : rawState === "REJECTED"
          ? "REJECTED"
          : "PENDING";
  const ownerId = text(raw.ownerId);
  const rawCats = Array.isArray(raw.categories)
    ? raw.categories.map((c: unknown) => text(c)).filter(Boolean)
    : [];
  const enrichedShopName = text(raw._shopName).trim();
  const displayName = enrichedShopName || text(raw.legalName, "未命名商家");
  const enrichedPhone = text(raw._servicePhone || raw.servicePhone).trim();
  const pickupCount =
    raw._pickupPointCount != null
      ? Number(raw._pickupPointCount)
      : raw.pickupPointCount != null
        ? Number(raw.pickupPointCount)
        : undefined;
  return {
    id: text(raw.id),
    name: displayName,
    owner: ownerId ? `账号 ${shortId(ownerId, 6)}` : "主账号",
    ownerId,
    categories: rawCats,
    category: rawCats.length > 0 ? formatCategories(rawCats) : "综合百货",
    status,
    rawState,
    sellerType: normalizeSellerType(raw.sellerType, raw.selfOperated),
    payeeRef: text(raw.payeeRef),
    qualificationRef: text(raw.qualificationRef),
    reason: text(raw.reason),
    products: Number(raw.products ?? 0),
    paidAmount: Number(raw.paidAmount ?? 0),
    servicePhone: enrichedPhone || undefined,
    pickupPointCount: pickupCount,
    joinedAt: raw.createdAt
      ? formatShanghaiDate(text(raw.createdAt)) || "已核准"
      : "已核准",
    logo: firstChar(displayName || "商"),
  };
};

export const mapOrder = (raw: RawTradeOrder, merchantNames: Map<string, string>): Order =>
  mapTradeOrder(raw, {
    merchantName: merchantNames.get(text(raw.merchantId)) ?? "入驻商家",
    resolveCachedThumb: (orderId, evidenceId) => getCachedOrderMediaUrl(orderId, evidenceId),
  });

export const mapQuote = (
  raw: EnrichedQUOTESStaff & { createdAt?: string },
  lot?: CommandResponsesClearanceLot | null,
): Quote => {
  const resolvedLot: (CommandResponsesClearanceLot & { publicLocation?: string }) | undefined | null =
    lot ?? raw?._lot;
  const quantity = Number(raw.quantity ?? 0);
  const ownerId = text(raw.ownerId);
  const enrichedTitle = text(raw?._lotTitle).trim();
  const enrichedUnit = text(raw?._lotUnit).trim();
  const rawState = text(raw.state);
  const expiresAtIso = raw.expiresAt ? text(raw.expiresAt) : undefined;
  const lotVersion = typeof raw.lotVersion === "number" ? raw.lotVersion : undefined;
  const currentLotVersion =
    typeof resolvedLot?.version === "number" ? resolvedLot.version : undefined;
  const lotExpiresAtIso = resolvedLot?.expiresAt ? text(resolvedLot.expiresAt) : undefined;
  const validity = resolveQuoteValidity({
    state: rawState,
    expiresAt: expiresAtIso,
    lotVersion,
    currentLotVersion,
    lotExpiresAtIso,
    _effectiveState: raw._effectiveState,
    _expired: raw._expired,
    _invalidReason: raw._invalidReason,
    _actionable: raw._actionable,
  });
  return {
    id: text(raw.id),
    buyer: ownerId ? `采购商 #${shortCode(ownerId, 6)}` : "采购客户",
    buyerId: ownerId,
    product: enrichedTitle || text(resolvedLot?.title, "清仓商品批次"),
    quantity,
    target: quantity > 0 ? centsToYuan(raw.goodsTotalCents) / quantity : 0,
    status: validity.merchantStatus,
    expires: expiresAtIso ? formatShanghaiDateTime(expiresAtIso) : "—",
    expiresAtIso,
    rawState,
    effectiveState: validity.effectiveState,
    invalidReason: validity.invalidReason,
    expired: validity.expired,
    actionable: validity.actionable,
    lotVersion,
    currentLotVersion,
    lotExpiresAtIso,
    lotId: text(raw.lotId),
    merchantId: text(raw.merchantId),
    version: Number(raw.version ?? 0),
    saleMode: text(raw.saleMode),
    message: text(raw.message),
    unit: enrichedUnit || text(resolvedLot?.assets?.[0]?.unit, "件"),
    region: text(
      resolvedLot?.disclosure?.publicLocation ?? resolvedLot?.publicLocation,
      "仓配直发 / 门店自提",
    ),
    createdAt: formatShanghaiDateTime(text(raw.createdAt, "")) || "近期提交",
    expectedDelivery: "报价确认后安排交接",
  };
};

const allocationTotalCents = (allocation: CommandResponsesAllocation | null | undefined): number => {
  if (!allocation || typeof allocation !== "object") return 0;
  const lineSum =
    allocation.cents && typeof allocation.cents === "object"
      ? Object.values(allocation.cents).reduce<number>((sum, val) => sum + Number(val ?? 0), 0)
      : 0;
  return lineSum + Number(allocation.freightCents ?? 0);
};

export const mapAfterSales = (
  raw: EnrichedAFTER_SALESStaff,
  order?: FinanceOrderResponseDTO | TradeOrderResponseDTO | null,
): AfterSalesItem => {
  const resolvedOrder = order ?? raw?._order;
  const state = text(raw.state);
  const status: AfterSalesItem["status"] =
    state === "APPLIED"
      ? "待处理"
      : state === "DISPUTED"
        ? "平台介入"
        : ["REFUNDED", "CLOSED"].includes(state)
          ? "已处理"
          : "处理中";
  const lines = Array.isArray(resolvedOrder?.lines) ? resolvedOrder.lines : [];
  const totalCents = allocationTotalCents(raw.allocation);
  const timeline = Array.isArray(raw.timeline)
    ? raw.timeline.map((entry) => ({
        occurredAt: formatShanghaiDateTime(text(entry.occurredAt, ""), true),
        actorId: text(entry.actorId),
        actorRole: text(entry.actorRole),
        action: text(entry.action),
        targetState: text(entry.targetState),
        note: text(entry.note),
      }))
    : [];
  const ownerId = text(raw.ownerId);
  const fallbackBuyer = ownerId ? `采购商 #${shortCode(ownerId, 6)}` : "采购客户";
  const buyerLabel = resolvedOrder?.delivery
    ? formatBuyerContact(
        text(resolvedOrder.delivery.receiver),
        text(resolvedOrder.delivery.phone),
        fallbackBuyer,
      )
    : fallbackBuyer;
  return {
    id: text(raw.id),
    order: text(raw.orderId),
    buyer: buyerLabel,
    item:
      lines.map((line) => `${text(line.title, "订单商品")} × ${Number(line.quantity ?? 0)}`).join("、") ||
      "订单商品",
    reason: text(raw.reason, "售后申请"),
    status,
    time: raw.createdAt ? formatShanghaiDateTime(text(raw.createdAt)) : "—",
    rawState: state,
    legacyRestockLines:
      raw.legacyRestockSource === true && resolvedOrder?.scene === "CLEARANCE"
        ? lines
            .filter((line) => Number(raw.allocation?.quantities?.[line.lineId]) > 0)
            .map((line) => ({
              id: text(line.lineId),
              title: text(line.title),
              quantity: Number(raw.allocation?.quantities?.[line.lineId]),
            }))
        : undefined,
    type: text(raw.type),
    merchantId: text(raw.merchantId),
    ownerId,
    amount: totalCents > 0 ? centsToYuan(totalCents) : undefined,
    decisionReason: text(raw.decisionReason),
    returnCarrier: text(raw.returnCarrier),
    returnTracking: text(raw.returnTracking),
    evidenceIds: Array.isArray(raw.evidenceIds)
      ? raw.evidenceIds.map((id: unknown) => text(id))
      : [],
    timeline,
  };
};

export const mapAuditLogItem = (item: ReadResponsesAuditEntry): AuditLogItem => ({
  id: text(item.id),
  version: Number(item.version ?? 0),
  ownerId: text(item.ownerId),
  merchantId: text(item.merchantId),
  command: text(item.command),
  targetType: text(item.targetType),
  targetId: text(item.targetId),
  requestKey: text(item.requestKey),
  occurredAt: item.occurredAt ? formatShanghaiDateTime(text(item.occurredAt), true) : "—",
});

export const buildMerchantNameMap = (items?: Array<Merchant | Product>): Map<string, string> => {
  const map = new Map<string, string>();
  if (!items) return map;
  for (const item of items) {
    if ("merchantName" in item) {
      if (item.merchantId && item.merchantName) map.set(item.merchantId, item.merchantName);
    } else if (item.id && item.name) {
      map.set(item.id, item.name);
    }
  }
  return map;
};
