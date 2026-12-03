import {
  classifyCommandOutcome,
  isRecord,
  normalizePageResponse,
  unwrapJsonResponse,
} from "./apiBoundary";
import {
  captureSessionSnapshot,
  handleUnauthorizedForSnapshot,
  notifySessionChanged,
  readActiveSessionToken,
  type SessionSnapshot,
} from "./sessionGuard";
import { formatShanghaiDate, formatShanghaiDateTime } from "../domain/dateTime";
import { centsToYuan, parseYuanToCents, multiplyYuanQtyToCents } from "../domain/money";
import { type RawTradeOrder, mapTradeOrder, shipmentStatusFields } from "../domain/orderModel";
import {
  resolveClearanceLotState,
  resolveQuoteValidity,
} from "../domain/clearanceValidity";
import type {
  AfterSalesItem,
  AuditLogItem,
  CategoryOption,
  DashboardSummary,
  DeliveryMethod,
  FulfillmentMode,
  HealthStatus,
  LiveSession,
  LiveUser,
  Merchant,
  Order,
  PiiEncryptionStatusInfo,
  PiiReencryptResult,
  PlatformPaymentItem,
  PlatformVoucherItem,
  PlatformRefundItem,
  PlatformReconciliationItem,
  PlatformInvoiceItem,
  WechatShippingSyncItem,
  Product,
  SupplierReconciliationReport,
  SystemJobsResult,
  ProductMode,
  ProductStatus,
  Quote,
  SellerType,
  ShopInfo,
} from "../types";
import type {
  CommandResponsesAllocation,
  CommandResponsesCategory,
  CommandResponsesClearanceLot,
  CommandResponsesInventoryItem,
  CommandResponsesMerchant,
  CommandResponsesWholesaleOffer,
  EnrichedAFTER_SALESStaff,
  EnrichedLISTINGSStaff,
  EnrichedMERCHANTSStaff,
  EnrichedQUOTESStaff,
  FinanceOrderResponseDTO,
  ReadResponsesAuditEntry,
  ReadResponsesTrackingResult,
  TradeOrderResponseDTO,
  CommandName,
  CommandPayloads,
} from "../generated/contracts";
import {
  formatBuyerContact,
  formatCategories,
  shortCode,
  shortId,
} from "../utils/format";

export type Page<T> = { items: T[]; nextCursor?: string | null };

interface FinanceViewRowMap {
  payments: PlatformPaymentItem;
  vouchers: PlatformVoucherItem;
  refunds: PlatformRefundItem;
  reconciliation: PlatformReconciliationItem;
  invoices: PlatformInvoiceItem;
  wechatShipping: WechatShippingSyncItem;
}
type FinanceViewKey = keyof FinanceViewRowMap;
const FINANCE_ENRICHED_VIEWS: ReadonlySet<FinanceViewKey> = new Set([
  "payments",
  "vouchers",
  "refunds",
  "reconciliation",
  "invoices",
]);

export interface QueryOptions {
  cursor?: string;
  orderId?: string;
  enrich?: boolean;
}

const MAX_BLOB_CACHE_ENTRIES = 160;
const evidenceUrlCache = new Map<string, string>();
const orderMediaCache = new Map<string, string>();
const orderMediaInflight = new Map<string, Promise<string | undefined>>();
const pendingCommandKeys = new Map<string, string>();

const putBoundedBlobCache = (
  cache: Map<string, string>,
  key: string,
  objectUrl: string,
) => {
  const existing = cache.get(key);
  if (existing && existing !== objectUrl) {
    URL.revokeObjectURL(existing);
  }
  cache.delete(key);
  cache.set(key, objectUrl);
  while (cache.size > MAX_BLOB_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldestUrl = cache.get(oldestKey);
    cache.delete(oldestKey);
    if (oldestUrl) URL.revokeObjectURL(oldestUrl);
  }
};

const MAX_PENDING_COMMAND_KEYS = 200;
const sessionResetListeners = new Set<() => void>();
let sessionEpoch = 0;

export const getSessionEpoch = (): number => sessionEpoch;

export const registerSessionResetListener = (listener: () => void): void => {
  sessionResetListeners.add(listener);
};

const clearSessionCaches = () => {
  sessionEpoch += 1;
  pendingCommandKeys.clear();
  for (const listener of sessionResetListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors during session reset
    }
  }
  orderMediaInflight.clear();
  for (const url of evidenceUrlCache.values()) {
    URL.revokeObjectURL(url);
  }
  evidenceUrlCache.clear();
  for (const url of orderMediaCache.values()) {
    URL.revokeObjectURL(url);
  }
  orderMediaCache.clear();
};

const configuredBase = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? ""
).replace(/\/$/, "");
const liveMode =
  String(import.meta.env.VITE_LIVE_MODE ?? "false") === "true" ||
  configuredBase.length > 0;
const tokenKey = "yifulu.market.console.token";
const altTokenKey = "market.console.token";
const withStorage = <T>(fn: (s: Storage) => T): T | undefined => {
  try {
    return typeof sessionStorage === "undefined" ? undefined : fn(sessionStorage);
  } catch {
    return undefined;
  }
};
let token = (
  withStorage((s) => s.getItem?.(tokenKey) || s.getItem?.(altTokenKey)) ?? ""
).trim();

const clearSession = () => {
  token = "";
  withStorage((s) => {
    s.removeItem?.(tokenKey);
    s.removeItem?.(altTokenKey);
  });
  notifySessionChanged();
  clearSessionCaches();
};

const applySession = (result: LiveSession): LiveSession => {
  clearSessionCaches();
  token = result.token;
  withStorage((s) => {
    s.setItem?.(tokenKey, token);
    s.removeItem?.(altTokenKey);
  });
  notifySessionChanged();
  return result;
};

const unwrap = async <T>(
  response: Response,
  reqEpoch = sessionEpoch,
  snapshot: SessionSnapshot = captureSessionSnapshot(),
  strictCommandEnvelope = false,
): Promise<T> => {
  return unwrapJsonResponse<T>(response, {
    surface: "platform",
    strictCommandEnvelope,
    onUnauthorized: () => {
      if (sessionEpoch !== reqEpoch) return;
      if (snapshot.token) {
        handleUnauthorizedForSnapshot(snapshot, () => {
          token = "";
          clearSessionCaches();
        });
      } else {
        clearSession();
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("market-auth-expired"));
        }
      }
    },
  });
};

const request = async <T>(
  path: string,
  init: RequestInit = {},
  strictCommandEnvelope = false,
): Promise<T> => {
  const snapshot = captureSessionSnapshot();
  const activeToken = token || snapshot.token || readActiveSessionToken();
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");
  if (activeToken) headers.set("Authorization", `Bearer ${activeToken}`);
  const reqEpoch = sessionEpoch;
  const response = await fetch(`${configuredBase}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });
  return unwrap<T>(response, reqEpoch, snapshot, strictCommandEnvelope);
};

const generateIdemKey = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
};

const rememberPendingCommandKey = (fingerprint: string, key: string) => {
  while (
    !pendingCommandKeys.has(fingerprint) &&
    pendingCommandKeys.size >= MAX_PENDING_COMMAND_KEYS
  ) {
    const oldestKey = pendingCommandKeys.keys().next().value;
    if (oldestKey === undefined) break;
    pendingCommandKeys.delete(oldestKey);
  }
  pendingCommandKeys.set(fingerprint, key);
};

const dropPendingCommandKey = (fingerprint: string, key: string) => {
  if (pendingCommandKeys.get(fingerprint) === key) {
    pendingCommandKeys.delete(fingerprint);
  }
};

const postIdempotent = async <T>(
  path: string,
  fingerprint: string,
  serialized: string,
  explicitKey?: string,
  strictCommandEnvelope = true,
): Promise<T> => {
  const trimmedExplicit = explicitKey?.trim();
  const idempotencyKey =
    trimmedExplicit || pendingCommandKeys.get(fingerprint) || generateIdemKey();
  if (!trimmedExplicit) {
    rememberPendingCommandKey(fingerprint, idempotencyKey);
  }
  try {
    const result = await request<T>(
      path,
      {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: serialized,
      },
      strictCommandEnvelope,
    );
    if (!trimmedExplicit) {
      dropPendingCommandKey(fingerprint, idempotencyKey);
    }
    return result;
  } catch (err) {
    if (!trimmedExplicit && classifyCommandOutcome(err) === "REJECTED") {
      dropPendingCommandKey(fingerprint, idempotencyKey);
    }
    throw err;
  }
};

const command = <N extends CommandName, T = unknown>(
  name: N,
  payload: CommandPayloads[N],
  explicitKey?: string,
): Promise<T> => {
  const serialized = JSON.stringify(payload);
  return postIdempotent<T>(
    `/api/commands/${name}`,
    `${name}:${serialized}`,
    serialized,
    explicitKey,
    true,
  );
};

const text = (value: unknown, fallback = "") =>
  value == null ? fallback : String(value);
const firstChar = (value: string) => value.trim().slice(0, 1) || "货";
const accentFor = (scene: string, index: number) =>
  scene === "CLEARANCE"
    ? ["ice", "steel", "blue", "wood"][index % 4]
    : ["mint", "dark", "orange", "purple"][index % 4];
const statusOf = (state: string): ProductStatus =>
  state === "PUBLISHED"
    ? "PUBLISHED"
    : state === "REJECTED"
      ? "REJECTED"
      : state === "SUSPENDED"
        ? "SUSPENDED"
        : "PENDING_REVIEW";

const normalizeSellerType = (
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

type MerchantResponse = EnrichedMERCHANTSStaff & {
  servicePhone?: string;
  pickupPointCount?: number;
  products?: number;
  paidAmount?: number;
  createdAt?: string;
};

const mapMerchant = (raw: MerchantResponse): Merchant => {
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
  const displayName =
    enrichedShopName || text(raw.legalName, "未命名商家");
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

type ListingDetail = EnrichedLISTINGSStaff["_detail"];
function isWholesaleDetail(detail: ListingDetail, mode: ProductMode): detail is CommandResponsesWholesaleOffer {
  return detail != null && mode === "wholesale";
}

function isClearanceDetail(detail: ListingDetail, mode: ProductMode): detail is CommandResponsesClearanceLot {
  return detail != null && mode === "clearance";
}

const mapProduct = (
  listing: EnrichedLISTINGSStaff,
  detail: (CommandResponsesWholesaleOffer | CommandResponsesClearanceLot) & { updatedAt?: string } | null | undefined,
  inventory: CommandResponsesInventoryItem | null | undefined,
  merchantName: string,
  index: number,
  sellerType?: SellerType,
  merchantActive = true,
  stockRestricted = false,
): Product => {
  const scene = text(listing.scene, "CLEARANCE").toUpperCase();
  const mode: ProductMode = scene === "WHOLESALE" ? "wholesale" : "clearance";
  const offer = isWholesaleDetail(detail, mode) ? detail : undefined;
  const lot = isClearanceDetail(detail, mode) ? detail : undefined;
  const rawTiers = Array.isArray(offer?.tiers) ? offer.tiers : [];
  const tiers = rawTiers.map((tier) => ({
    threshold: Number(tier.threshold ?? 1),
    unitPrice: centsToYuan(tier.unitPriceCents),
  }));
  const priceCents =
    mode === "wholesale"
      ? (rawTiers[rawTiers.length - 1]?.unitPriceCents ??
        rawTiers[0]?.unitPriceCents)
      : lot?.unitOrLotPriceCents;
  const saleMode =
    mode === "clearance"
      ? (text(lot?.saleMode, "PIECE") as "PIECE" | "TAKE_ALL")
      : undefined;
  const fallbackOnHand =
    saleMode === "TAKE_ALL"
      ? 1
      : Number(lot?.assets?.[0]?.quantity ?? 0);
  const onHand = stockRestricted
    ? 0
    : inventory != null
      ? Number(inventory.onHand ?? 0)
      : fallbackOnHand;
  const reserved = stockRestricted ? 0 : Number(inventory?.reserved ?? 0);
  const specs = offer?.specs && typeof offer.specs === "object"
    ? Object.entries(offer.specs)
        .map(([key, value]) => `${key}：${text(value)}`)
        .join(" · ")
    : "";
  const rawImages =
    mode === "wholesale" ? offer?.images : lot?.disclosure?.images;
  const firstImage =
    Array.isArray(rawImages) && rawImages.length > 0 ? text(rawImages[0]) : "";
  const listingId = text(listing.id);
  const isPublished = text(listing.state) === "PUBLISHED" && merchantActive;
  const notExpired =
    mode === "wholesale" ||
    !lot?.expiresAt ||
    new Date(String(lot.expiresAt)).getTime() > Date.now();
  const imageUrl =
    liveMode && firstImage && listingId && isPublished && notExpired
      ? `${configuredBase}/api/media/${encodeURIComponent(listingId)}/${encodeURIComponent(firstImage)}`
      : firstImage && evidenceUrlCache.has(firstImage)
        ? evidenceUrlCache.get(firstImage)
        : undefined;
  const rawUpdated = text(listing.publishedAt ?? detail?.updatedAt, "");
  return {
    id: text(listing.targetId, listing.id),
    listingId,
    stockId: text(listing.stockId, text(listing.targetId, listing.id)),
    offerId: mode === "wholesale" ? text(detail?.id, listing.targetId) : undefined,
    offerVersion: mode === "wholesale" ? Number(detail?.version ?? 0) : undefined,
    listingVersion: Number(listing.version ?? 0),
    contentVersion: Number(detail?.version ?? listing.contentVersion ?? 0),
    inventoryVersion: Number(inventory?.version ?? 0),
    title: text(detail?.title, "待补充商品标题"),
    mode,
    status: statusOf(text(listing.state)),
    merchantId: text(listing.merchantId),
    merchantName,
    sellerType,
    category: text(detail?.category, "GENERAL"),
    price: centsToYuan(priceCents),
    stock: stockRestricted ? 0 : Math.max(0, onHand - reserved),
    stockRestricted: stockRestricted || undefined,
    frozenLegacyRestockQuota: stockRestricted ? undefined : Number(inventory?.frozenLegacyRestockQuota ?? 0),
    refundRestockQuota: stockRestricted ? undefined : Number(inventory?.refundRestockQuota ?? 0),
    sold: Number(inventory?.sold ?? 0),
    updatedAt: rawUpdated
      ? formatShanghaiDateTime(rawUpdated)
      : "刚刚更新",
    cover: firstChar(text(detail?.title, "品")),
    accent: accentFor(scene, index),
    imageUrl,
    evidenceId: firstImage || undefined,
    condition:
      mode === "clearance"
        ? text(lot?.disclosure?.condition, "待补充成色")
        : undefined,
    saleMode,
    minOrderQty:
      mode === "wholesale" ? Number(offer?.minOrderQty ?? 0) : undefined,
    purchaseStep:
      mode === "wholesale" ? Number(offer?.purchaseStep ?? 0) : undefined,
    skuCount: mode === "wholesale" ? 1 : undefined,
    skuCode: mode === "wholesale" ? text(offer?.skuCode, "") : undefined,
    specs: mode === "wholesale" ? specs : undefined,
    unit: mode === "wholesale" ? text(offer?.unit, "件") : undefined,
    tiers: mode === "wholesale" ? tiers : undefined,
    quoteStatus:
      text(listing.state) === "REJECTED"
        ? "ABNORMAL"
        : text(listing.state) === "PENDING_REVIEW"
          ? "PENDING"
          : "NORMAL",
    stockSource:
      detail?.fulfillmentMode === "SUPPLIER_DROPSHIP" ? "DROPSHIP" : "SELF",
    fulfillmentMode: (detail?.fulfillmentMode === "SUPPLIER_DROPSHIP"
      ? "SUPPLIER_DROPSHIP"
      : "COMPANY_WAREHOUSE") as FulfillmentMode,
    supplierId: text(detail?.supplierId) || undefined,
    supplierSkuCode: text(detail?.supplierSkuCode) || undefined,
    supplierCostCents:
      detail?.supplierCostCents != null
        ? Number(detail.supplierCostCents)
        : undefined,
    deliveryMethods: Array.isArray(detail?.deliveryMethods)
      ? (detail.deliveryMethods.filter(
          (m: unknown) => m === "SHIP" || m === "PICKUP",
        ) as DeliveryMethod[])
      : undefined,
    deliveryFeeCents:
      detail?.deliveryFeeCents != null
        ? Number(detail.deliveryFeeCents)
        : undefined,
    description:
      mode === "wholesale" ? text(offer?.description) || undefined : undefined,
    images: Array.isArray(rawImages)
      ? rawImages.map((img: unknown) => text(img)).filter(Boolean)
      : undefined,
    assets:
      mode === "clearance" && Array.isArray(lot?.assets)
        ? lot.assets.map((asset) => ({
            assetRef: text(asset?.assetRef) || undefined,
            name: text(asset?.name, "清仓物资"),
            quantity: Number(asset?.quantity ?? 0),
            unit: text(asset?.unit, "件"),
          }))
        : undefined,
    defects:
      mode === "clearance"
        ? text(lot?.disclosure?.defects) || undefined
        : undefined,
    publicLocation:
      mode === "clearance"
        ? text(lot?.disclosure?.publicLocation) || undefined
        : undefined,
    handoverTerms:
      mode === "clearance"
        ? text(lot?.disclosure?.handoverTerms) || undefined
        : undefined,
    expiresAt:
      mode === "clearance" && lot?.expiresAt
        ? formatShanghaiDateTime(text(lot.expiresAt))
        : undefined,
    expiresAtIso:
      mode === "clearance" && lot?.expiresAt ? text(lot.expiresAt) : undefined,
    expired:
      mode === "clearance"
        ? resolveClearanceLotState({
            listingState: statusOf(text(listing.state)),
            effectiveState: listing._effectiveState,
            expired: listing._expired,
            expiresAt: lot?.expiresAt,
          }).expired
        : false,
    effectiveState:
      mode === "clearance"
        ? resolveClearanceLotState({
            listingState: statusOf(text(listing.state)),
            effectiveState: listing._effectiveState,
            expired: listing._expired,
            expiresAt: lot?.expiresAt,
          }).effectiveState
        : statusOf(text(listing.state)),
    reason: text(listing.reviewReason, "") || undefined,
    conditionReviewRequired: listing._conditionReviewRequired === true,
  };
};

const mapOrder = (raw: RawTradeOrder, merchantNames: Map<string, string>): Order =>
  mapTradeOrder(raw, {
    merchantName: merchantNames.get(text(raw.merchantId)) ?? "入驻商家",
    resolveCachedThumb: (orderId, evidenceId) => orderMediaCache.get(`${orderId}:${evidenceId}`),
  });

const mapQuote = (raw: EnrichedQUOTESStaff & { createdAt?: string }, lot?: CommandResponsesClearanceLot | null): Quote => {
  const resolvedLot: (CommandResponsesClearanceLot & { publicLocation?: string }) | undefined | null = lot ?? raw?._lot;
  const quantity = Number(raw.quantity ?? 0);
  const ownerId = text(raw.ownerId);
  const enrichedTitle = text(raw?._lotTitle).trim();
  const enrichedUnit = text(raw?._lotUnit).trim();
  const rawState = text(raw.state);
  const expiresAtIso = raw.expiresAt ? text(raw.expiresAt) : undefined;
  const lotVersion = typeof raw.lotVersion === "number" ? raw.lotVersion : undefined;
  const currentLotVersion =
    typeof resolvedLot?.version === "number" ? resolvedLot.version : undefined;
  const lotExpiresAtIso = resolvedLot?.expiresAt
    ? text(resolvedLot.expiresAt)
    : undefined;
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
    product:
      enrichedTitle || text(resolvedLot?.title, "清仓商品批次"),
    quantity,
    target:
      quantity > 0 ? centsToYuan(raw.goodsTotalCents) / quantity : 0,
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
      ? Object.values(allocation.cents).reduce<number>(
          (sum, val) => sum + Number(val ?? 0),
          0,
        )
      : 0;
  return lineSum + Number(allocation.freightCents ?? 0);
};

const mapAfterSales = (raw: EnrichedAFTER_SALESStaff, order?: FinanceOrderResponseDTO | TradeOrderResponseDTO | null): AfterSalesItem => {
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
      lines
        .map(
          (line) =>
            `${text(line.title, "订单商品")} × ${Number(line.quantity ?? 0)}`,
        )
        .join("、") || "订单商品",
    reason: text(raw.reason, "售后申请"),
    status,
    time: raw.createdAt ? formatShanghaiDateTime(text(raw.createdAt)) : "—",
    rawState: state,
    legacyRestockLines: raw.legacyRestockSource === true && resolvedOrder?.scene === "CLEARANCE"
      ? lines.filter((line) => Number(raw.allocation?.quantities?.[line.lineId]) > 0)
          .map((line) => ({ id: text(line.lineId), title: text(line.title),
            quantity: Number(raw.allocation?.quantities?.[line.lineId]) }))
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

const mapAuditLogItem = (item: ReadResponsesAuditEntry): AuditLogItem => ({
  id: text(item.id),
  version: Number(item.version ?? 0),
  ownerId: text(item.ownerId),
  merchantId: text(item.merchantId),
  command: text(item.command),
  targetType: text(item.targetType),
  targetId: text(item.targetId),
  requestKey: text(item.requestKey),
  occurredAt: item.occurredAt
    ? formatShanghaiDateTime(text(item.occurredAt), true)
    : "—",
});

const buildMerchantNameMap = (
  items?: Array<Merchant | Product>,
): Map<string, string> => {
  const map = new Map<string, string>();
  if (!items) return map;
  for (const item of items) {
    if ("merchantName" in item) {
      if (item.merchantId && item.merchantName) {
        map.set(item.merchantId, item.merchantName);
      }
    } else if (item.id && item.name) {
      map.set(item.id, item.name);
    }
  }
  return map;
};

export const api = {
  isLive: () => liveMode,
  hasSession: () => Boolean(token),
  clearSession,
  async login(login: string, password: string): Promise<LiveSession> {
    return applySession(
      await request<LiveSession>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ login, password }),
      }),
    );
  },
  async register(login: string, password: string): Promise<LiveSession> {
    return applySession(
      await request<LiveSession>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ login, password }),
      }),
    );
  },
  async logout() {
    if (token)
      await request("/api/auth/logout", { method: "POST", body: "{}" }).catch(
        () => undefined,
      );
    this.clearSession();
  },
  async deleteAccount(confirmation: string): Promise<void> {
    await command("identity.deleteAccount", { confirmation });
    this.clearSession();
  },
  async me(): Promise<LiveUser> {
    return request<LiveUser>("/api/me");
  },
  async health(): Promise<HealthStatus> {
    const headers = new Headers({ Accept: "application/json" });
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const reqEpoch = sessionEpoch;
    const response = await fetch(`${configuredBase}/api/health`, { headers });
    if (response.status === 503) {
      const body: unknown = await response.clone().json().catch(() => null);
      if (isRecord(body) && isRecord(body.data) && typeof body.data.status === "string") {
        return body.data as HealthStatus & Record<string, unknown>;
      }
    }
    return unwrap<HealthStatus>(response, reqEpoch);
  },
  async query<T = unknown>(
    view: string,
    scope: "platform" | "merchant" | "supplier" | "buyer" = "buyer",
    merchantId?: string,
    state?: string,
    supplierId?: string,
    options?: QueryOptions,
  ): Promise<Page<T>> {
    const params = new URLSearchParams({ view, scope });
    if (merchantId) params.set("merchantId", merchantId);
    if (supplierId) params.set("supplierId", supplierId);
    if (state) params.set("state", state);
    if (options?.cursor) params.set("cursor", options.cursor);
    if (options?.orderId) params.set("orderId", options.orderId);
    if (options?.enrich) params.set("enrich", "true");
    return normalizePageResponse<T>(await request<unknown>(`/api/query?${params.toString()}`));
  },
  async loadDashboard(
    scope: "platform" | "merchant",
    merchantId?: string,
    window = "7d",
  ): Promise<DashboardSummary> {
    const params = new URLSearchParams({ scope, window });
    if (merchantId) params.set("merchantId", merchantId);
    return request<DashboardSummary>(`/api/dashboard?${params.toString()}`);
  },
  async resource<T = unknown>(kind: string, id: string): Promise<T> {
    return request<T>(`/api/resources/${kind}/${encodeURIComponent(id)}`);
  },
  async loadShop(merchantId: string): Promise<ShopInfo | null> {
    return request<ShopInfo | null>(
      `/api/shops/${encodeURIComponent(merchantId)}`,
    ).catch(() => null);
  },
  async loadCategories(scene?: string): Promise<CategoryOption[]> {
    const query = scene ? `?scene=${encodeURIComponent(scene)}` : "";
    return request<Array<CommandResponsesCategory & Pick<CategoryOption, "scenes">>>(`/api/categories${query}`);
  },
  publicMediaUrl(listingId: string, evidenceId: string): string {
    return `${configuredBase}/api/media/${encodeURIComponent(listingId)}/${encodeURIComponent(evidenceId)}`;
  },
  getCachedEvidenceUrl(evidenceId?: string | null): string | undefined {
    return evidenceId ? evidenceUrlCache.get(evidenceId) : undefined;
  },
  cacheEvidenceUrl(
    evidenceId: string,
    objectUrl: string,
    expectedEpoch?: number,
  ) {
    if (!objectUrl) return;
    if (expectedEpoch !== undefined && expectedEpoch !== sessionEpoch) {
      URL.revokeObjectURL(objectUrl);
      return;
    }
    if (evidenceId) {
      putBoundedBlobCache(evidenceUrlCache, evidenceId, objectUrl);
    }
  },
  getCachedOrderMediaUrl(
    orderId?: string | null,
    evidenceId?: string | null,
  ): string | undefined {
    if (!orderId || !evidenceId) return undefined;
    return orderMediaCache.get(`${orderId}:${evidenceId}`);
  },
  async fetchOrderMediaObjectUrl(
    orderId: string,
    evidenceId: string,
  ): Promise<string | undefined> {
    if (!liveMode || !orderId || !evidenceId) return undefined;
    const cacheKey = `${orderId}:${evidenceId}`;
    const hit = orderMediaCache.get(cacheKey);
    if (hit) return hit;
    const pending = orderMediaInflight.get(cacheKey);
    if (pending) return pending;
    const reqToken = token;
    const reqEpoch = sessionEpoch;
    let settled = false;
    let task: Promise<string | undefined> | undefined;
    task = (async () => {
      try {
        const headers = reqToken
          ? new Headers({ Authorization: `Bearer ${reqToken}` })
          : undefined;
        const response = await fetch(
          `${configuredBase}/api/order-media/${encodeURIComponent(orderId)}/${encodeURIComponent(evidenceId)}`,
          { headers, credentials: "include" },
        );
        if (!response.ok) return undefined;
        const blob = await response.blob();
        if (sessionEpoch !== reqEpoch || token !== reqToken) return undefined;
        const url = URL.createObjectURL(blob);
        putBoundedBlobCache(orderMediaCache, cacheKey, url);
        return url;
      } catch {
        return undefined;
      } finally {
        settled = true;
        if (task && orderMediaInflight.get(cacheKey) === task) {
          orderMediaInflight.delete(cacheKey);
        }
      }
    })();
    if (!settled) orderMediaInflight.set(cacheKey, task);
    return task;
  },
  async loadMerchantsPage(
    scope: "platform" | "merchant" = "platform",
    merchantId?: string,
    options?: { cursor?: string },
  ): Promise<Page<Merchant>> {
    const page = await this.query<EnrichedMERCHANTSStaff>(
      "merchants",
      scope,
      merchantId,
      undefined,
      undefined,
      { enrich: true, cursor: options?.cursor },
    );
    const items = page.items.map(mapMerchant);
    const needsFallbackShop =
      liveMode &&
      scope === "platform" &&
      page.items.some((raw) => !("_shopName" in raw) && !("_storefront" in raw));
    if (needsFallbackShop) {
      await Promise.all(
        items.map(async (m) => {
          if (m.status !== "ACTIVE") return;
          const shop = await this.loadShop(m.id);
          if (!shop) return;
          if (shop.shopName) {
            m.name = shop.shopName;
            m.logo = firstChar(shop.shopName);
          }
          if (shop.servicePhone) m.servicePhone = shop.servicePhone;
          const pts = (shop as ShopInfo & { pickupPoints?: unknown[] })
            .pickupPoints;
          if (Array.isArray(pts)) m.pickupPointCount = pts.length;
        }),
      );
    }
    return { items, nextCursor: page.nextCursor ?? null };
  },
  async loadMerchants(
    scope: "platform" | "merchant" = "platform",
    merchantId?: string,
    options?: { cursor?: string },
  ): Promise<Merchant[]> {
    const page = await this.loadMerchantsPage(scope, merchantId, options);
    return page.items;
  },
  async loadProductsPage(
    scope: "platform" | "merchant",
    merchantId: string | undefined,
    merchants: Merchant[],
    canReadInventory = true,
    options?: { cursor?: string },
  ): Promise<Page<Product>> {
    const page = await this.query<EnrichedLISTINGSStaff>(
      "listings",
      scope,
      merchantId,
      undefined,
      undefined,
      { enrich: true, cursor: options?.cursor },
    );
    const names = new Map(merchants.map((m) => [m.id, m.name]));
    const activeFlags = new Map(
      merchants.map((m) => [m.id, m.status === "ACTIVE"]),
    );
    const sellerTypes = new Map<string, SellerType | undefined>(
      merchants.map((m) => [m.id, m.sellerType]),
    );
    const missingMerchantIds = Array.from(
      new Set(
        page.items
          .filter((item) => !("_merchantName" in item) || !text(item._merchantName))
          .map((item) => text(item.merchantId))
          .filter((id) => id && !names.has(id)),
      ),
    );
    if (liveMode && missingMerchantIds.length > 0) {
      await Promise.all(
        missingMerchantIds.map(async (id) => {
          const shop = await this.loadShop(id);
          if (shop) {
            if (shop.shopName) names.set(id, shop.shopName);
            activeFlags.set(id, true);
            if (shop.sellerType) {
              sellerTypes.set(id, normalizeSellerType(shop.sellerType));
            }
          }
        }),
      );
    }
    const mapped = await Promise.all(
      page.items.map(async (listing, index) => {
        const hasEnriched = "_detail" in listing;
        const mId = text(listing.merchantId);
        if (hasEnriched) {
          const detail = listing._detail;
          if (!detail) return null;
          const inventory = canReadInventory ? listing._inventory : null;
          const stockRestricted =
            !canReadInventory || listing._inventory == null;
          const resolvedName =
            text(listing._merchantName).trim() ||
            names.get(mId) ||
            "入驻商家";
          const resolvedSellerType =
            normalizeSellerType(listing._sellerType) ?? sellerTypes.get(mId);
          const resolvedActive =
            typeof listing._merchantActive === "boolean"
              ? listing._merchantActive
              : (activeFlags.get(mId) ?? true);
          return mapProduct(
            listing,
            detail,
            inventory,
            resolvedName,
            index,
            resolvedSellerType,
            resolvedActive,
            stockRestricted,
          );
        }
        const kind = text(listing.scene) === "WHOLESALE" ? "offers" : "lots";
        const targetId = text(listing.targetId);
        const stockId = text(listing.stockId, targetId);
        const [detail, inventory] = await Promise.all([
          this.resource<CommandResponsesClearanceLot | CommandResponsesWholesaleOffer>(kind, targetId).catch(() => undefined),
          canReadInventory
            ? this.resource<CommandResponsesInventoryItem>("inventory", stockId).catch(() => undefined)
            : Promise.resolve(undefined),
        ]);
        if (!detail) return null;
        return mapProduct(
          listing,
          detail,
          inventory,
          names.get(mId) ?? "入驻商家",
          index,
          sellerTypes.get(mId),
          activeFlags.get(mId) ?? true,
          !canReadInventory || inventory == null,
        );
      }),
    );
    return {
      items: mapped.filter((item): item is Product => item !== null),
      nextCursor: page.nextCursor ?? null,
    };
  },
  async loadProducts(
    scope: "platform" | "merchant",
    merchantId: string | undefined,
    merchants: Merchant[],
    canReadInventory = true,
    options?: { cursor?: string },
  ): Promise<Product[]> {
    const page = await this.loadProductsPage(
      scope,
      merchantId,
      merchants,
      canReadInventory,
      options,
    );
    return page.items;
  },
  async loadOrdersPage(
    scope: "platform" | "merchant",
    merchantId: string | undefined,
    merchants: Merchant[],
    options?: { cursor?: string; state?: string },
  ): Promise<Page<Order>> {
    const page = await this.query<FinanceOrderResponseDTO>(
      "orders",
      scope,
      merchantId,
      options?.state,
      undefined,
      { cursor: options?.cursor },
    );
    const nameMap = new Map(merchants.map((m) => [m.id, m.name]));
    const missingIds = Array.from(
      new Set(
        page.items
          .map((row) => text(row.merchantId))
          .filter((id) => id && !nameMap.has(id)),
      ),
    );
    if (liveMode && missingIds.length > 0) {
      await Promise.all(
        missingIds.map(async (id) => {
          const shop = await this.loadShop(id);
          if (shop?.shopName) nameMap.set(id, shop.shopName);
        }),
      );
    }
    const items = page.items.map((row) => mapOrder(row, nameMap));
    return { items, nextCursor: page.nextCursor ?? null };
  },
  async loadOrders(
    scope: "platform" | "merchant",
    merchantId: string | undefined,
    merchants: Merchant[],
    options?: { cursor?: string; state?: string },
  ): Promise<Order[]> {
    const page = await this.loadOrdersPage(scope, merchantId, merchants, options);
    return page.items;
  },
  async loadOrder(
    orderId: string,
    contextItems?: Array<Merchant | Product>,
  ): Promise<Order> {
    const raw = await this.resource<FinanceOrderResponseDTO>("orders", orderId);
    const nameMap = buildMerchantNameMap(contextItems);
    const mId = text(raw?.merchantId);
    if (liveMode && mId && !nameMap.has(mId)) {
      const shop = await this.loadShop(mId);
      if (shop?.shopName) nameMap.set(mId, shop.shopName);
    }
    return mapOrder(raw, nameMap);
  },
  async loadQuotesPage(
    scope: "platform" | "merchant",
    merchantId?: string,
    options?: { cursor?: string },
  ): Promise<Page<Quote>> {
    const page = await this.query<EnrichedQUOTESStaff>(
      "quotes",
      scope,
      merchantId,
      undefined,
      undefined,
      { enrich: true, cursor: options?.cursor },
    );
    const items = await Promise.all(
      page.items.map(async (row) => {
        if ("_lot" in row || "_lotTitle" in row) {
          return mapQuote(row, row._lot);
        }
        const lot = await this.resource<CommandResponsesClearanceLot>("lots", text(row.lotId)).catch(
          () => undefined,
        );
        return mapQuote(row, lot);
      }),
    );
    return { items, nextCursor: page.nextCursor ?? null };
  },
  async loadQuotes(
    scope: "platform" | "merchant",
    merchantId?: string,
    options?: { cursor?: string },
  ): Promise<Quote[]> {
    const page = await this.loadQuotesPage(scope, merchantId, options);
    return page.items;
  },
  async loadAfterSalesPage(
    scope: "platform" | "merchant",
    merchantId?: string,
    options?: { cursor?: string },
  ): Promise<Page<AfterSalesItem>> {
    const page = await this.query<EnrichedAFTER_SALESStaff>(
      "aftersales",
      scope,
      merchantId,
      undefined,
      undefined,
      { enrich: true, cursor: options?.cursor },
    );
    const items = await Promise.all(
      page.items.map(async (row) => {
        if ("_order" in row) {
          return mapAfterSales(row, row._order);
        }
        const order = await this.resource<FinanceOrderResponseDTO>(
          "orders",
          text(row.orderId),
        ).catch(() => undefined);
        return mapAfterSales(row, order);
      }),
    );
    return { items, nextCursor: page.nextCursor ?? null };
  },
  async loadAfterSales(
    scope: "platform" | "merchant",
    merchantId?: string,
    options?: { cursor?: string },
  ): Promise<AfterSalesItem[]> {
    const page = await this.loadAfterSalesPage(scope, merchantId, options);
    return page.items;
  },
  async uploadEvidence(
    file: File,
    purpose = "PRODUCT",
  ): Promise<{ id: string }> {
    if (file.size > 2 * 1024 * 1024) {
      throw new Error("文件大小超过 2MB 限制，请压缩后重新上传");
    }
    const reqEpoch = sessionEpoch;
    const reqToken = token;
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const mediaType =
      file.type ||
      (["INVOICE", "WAREHOUSE_RECEIPT"].includes(purpose) && file.name.toLowerCase().endsWith(".pdf")
        ? "application/pdf"
        : file.type);
    const uploaded = await command<"evidence.upload", { id: string }>(
      "evidence.upload",
      {
        mediaType,
        base64: btoa(binary),
        purpose,
      },
    );
    if (
      purpose === "PRODUCT" &&
      mediaType.startsWith("image/") &&
      uploaded?.id &&
      sessionEpoch === reqEpoch &&
      token === reqToken
    ) {
      putBoundedBlobCache(evidenceUrlCache, uploaded.id, URL.createObjectURL(file));
    }
    return uploaded;
  },
  async createClearance(payload: CommandPayloads["clearance.create"]) {
    return command<"clearance.create", CommandResponsesClearanceLot>("clearance.create", payload);
  },
  async createWholesale(payload: CommandPayloads["wholesale.create"]) {
    return command<"wholesale.create", CommandResponsesWholesaleOffer>("wholesale.create", payload);
  },
  async updateProductStatus(product: Product, status: ProductStatus) {
    const nextQuoteStatus: Product["quoteStatus"] =
      status === "REJECTED"
        ? "ABNORMAL"
        : status === "PENDING_REVIEW"
          ? "PENDING"
          : "NORMAL";
    const nextReason =
      status === "PUBLISHED"
        ? product.conditionReviewRequired
          ? "已核实本批次找回件的实物成色和披露"
          : "工作台审核通过"
        : status === "SUSPENDED"
          ? "工作台下架"
          : product.reason;
    if (!liveMode) {
      return {
        ...product,
        status,
        quoteStatus: nextQuoteStatus,
        reason: nextReason,
      };
    }
    if (!product.listingId) throw new Error("商品缺少审核标识，请刷新后重试");
    if (status === "PUBLISHED")
      await command("listing.review", {
        listingId: product.listingId,
        approve: true,
        expectedContentVersion: product.contentVersion ?? 0,
        reason: nextReason ?? "工作台审核通过",
      });
    else if (status === "SUSPENDED")
      await command("listing.suspend", {
        listingId: product.listingId,
        reason: nextReason ?? "工作台下架",
      });
    else throw new Error("当前页面只允许审核通过或下架");
    const nextImageUrl =
      status === "PUBLISHED" && product.evidenceId && product.listingId
        ? `${configuredBase}/api/media/${encodeURIComponent(product.listingId)}/${encodeURIComponent(product.evidenceId)}`
        : product.imageUrl;
    return {
      ...product,
      status,
      quoteStatus: nextQuoteStatus,
      reason: nextReason,
      imageUrl: nextImageUrl,
    };
  },
  async repriceWholesale(
    product: Product,
    payload: {
      minOrderQty: number;
      purchaseStep: number;
      tiers: Array<{ threshold: number; unitPrice: number | string }>;
    },
  ): Promise<Product> {
    const tiers = payload.tiers.map((tier) => {
      const unitPriceCents = parseYuanToCents(tier.unitPrice);
      if (unitPriceCents === null || unitPriceCents <= 0) {
        throw new Error("请填写大于 0 的有效单价");
      }
      return { threshold: tier.threshold, unitPriceCents };
    });
    const displayTiers = tiers.map(({ threshold, unitPriceCents }) => ({ threshold, unitPrice: centsToYuan(unitPriceCents) }));
    const price = displayTiers.at(-1)?.unitPrice ?? product.price;
    if (!liveMode) {
      return {
        ...product,
        minOrderQty: payload.minOrderQty,
        purchaseStep: payload.purchaseStep,
        tiers: displayTiers,
        price,
        status: "PENDING_REVIEW",
        updatedAt: "刚刚",
      };
    }
    const offerId = product.offerId ?? product.id;
    const result = await command<"wholesale.reprice", CommandResponsesWholesaleOffer>("wholesale.reprice", {
      offerId,
      expectedVersion: product.offerVersion ?? product.contentVersion ?? 0,
      minOrderQty: payload.minOrderQty,
      purchaseStep: payload.purchaseStep,
      tiers,
    });
    return {
      ...product,
      offerVersion: Number(result?.version ?? (product.offerVersion ?? 0) + 1),
      contentVersion: Number(result?.version ?? (product.contentVersion ?? 0) + 1),
      minOrderQty: payload.minOrderQty,
      purchaseStep: payload.purchaseStep,
      tiers: displayTiers,
      price,
      status: "PENDING_REVIEW",
      updatedAt: "刚刚",
      reason: "价规变更重新审核",
    };
  },
  async issueQuote(
    quote: Quote,
    payload: { unitPrice: number | string; expiresAt: string },
  ): Promise<Quote> {
    const goodsCents = multiplyYuanQtyToCents(payload.unitPrice, quote.quantity);
    if (goodsCents === null) throw new Error("请填写有效的含税单价");
    if (!liveMode) {
      return {
        ...quote,
        target: Number(payload.unitPrice),
        expires: formatShanghaiDateTime(payload.expiresAt),
        expiresAtIso: payload.expiresAt,
        rawState: "ISSUED",
        effectiveState: "ISSUED",
        invalidReason: null,
        expired: false,
        actionable: true,
        status: "已报价",
        version: (quote.version ?? 0) + 1,
      };
    }
    if (!quote.lotId) throw new Error("询价单缺少清仓批次标识");
    await command("quotation.issue", {
      quotationId: quote.id,
      goodsCents,
      expiresAt: payload.expiresAt,
    });
    return {
      ...quote,
      target: Number(payload.unitPrice),
      expires: formatShanghaiDateTime(payload.expiresAt),
      expiresAtIso: payload.expiresAt,
      rawState: "ISSUED",
      effectiveState: "ISSUED",
      invalidReason: null,
      expired: false,
      actionable: true,
      status: "已报价",
      version: (quote.version ?? 0) + 1,
    };
  },
  async shipOrder(
    order: Order,
    payload: {
      quantities: Record<string, number>;
      carrier: string;
      trackingNo: string;
      pickupLocation: string;
      pickupExpiresAt: string;
    },
  ): Promise<Order> {
    if (!liveMode) {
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
    await command("shipment.create", {
      orderId: order.id,
      quantities: payload.quantities,
      carrier: payload.carrier,
      trackingNo: payload.trackingNo,
      pickupLocation: payload.pickupLocation,
      pickupExpiresAt: payload.pickupExpiresAt,
    });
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
  },
  async runCommand<N extends CommandName, T = unknown>(
    name: N,
    payload: CommandPayloads[N],
  ): Promise<T> {
    return command<N, T>(name, payload);
  },
  async reviewMerchant(
    payload: CommandPayloads["merchant.review"],
  ): Promise<Merchant> {
    const raw = await command<"merchant.review", CommandResponsesMerchant>(
      "merchant.review",
      payload,
    );
    return mapMerchant(raw);
  },
  async changeMerchantSellerType(
    payload: CommandPayloads["merchant.sellerType"],
  ): Promise<Merchant> {
    const raw = await command<"merchant.sellerType", CommandResponsesMerchant>(
      "merchant.sellerType",
      payload,
    );
    return mapMerchant(raw);
  },
  async suspendMerchant(
    payload: CommandPayloads["merchant.suspend"],
  ): Promise<Merchant> {
    const raw = await command<"merchant.suspend", CommandResponsesMerchant>(
      "merchant.suspend",
      payload,
    );
    return mapMerchant(raw);
  },
  async restoreMerchant(
    payload: CommandPayloads["merchant.restore"],
  ): Promise<Merchant> {
    const raw = await command<"merchant.restore", CommandResponsesMerchant>(
      "merchant.restore",
      payload,
    );
    return mapMerchant(raw);
  },
  async rejectListing(product: Product, reason: string): Promise<Product> {
    const trimmed = reason.trim();
    if (!trimmed) throw new Error("请填写商品审核驳回原因");
    if (!liveMode) {
      return { ...product, status: "REJECTED", reason: trimmed };
    }
    if (!product.listingId) throw new Error("商品缺少审核标识，请刷新后重试");
    await command("listing.review", {
      listingId: product.listingId,
      approve: false,
      expectedContentVersion: product.contentVersion ?? 0,
      reason: trimmed,
    });
    return { ...product, status: "REJECTED", reason: trimmed };
  },
  async suspendListingWithReason(
    product: Product,
    reason: string,
  ): Promise<Product> {
    const trimmed = reason.trim();
    if (!trimmed) throw new Error("请填写下架原因");
    if (!liveMode) {
      return { ...product, status: "SUSPENDED", reason: trimmed };
    }
    if (!product.listingId) throw new Error("商品缺少审核标识，请刷新后重试");
    await command("listing.suspend", {
      listingId: product.listingId,
      reason: trimmed,
    });
    return { ...product, status: "SUSPENDED", reason: trimmed };
  },
  async loadAllPlatformCategories(): Promise<CategoryOption[]> {
    const [publicItems, persistedPage] = await Promise.all([
      this.loadCategories().catch(() => [] as CategoryOption[]),
      this.query<CommandResponsesCategory>("categories", "platform").catch(() => ({
        items: [],
      })),
    ]);
    const byCode = new Map<string, CategoryOption>();
    for (const item of publicItems) {
      byCode.set(item.code, {
        code: item.code,
        name: item.name,
        parentCode: item.parentCode ?? "",
        scenes: Array.isArray(item.scenes) ? item.scenes : ["CLEARANCE", "WHOLESALE"],
        sortOrder: Number(item.sortOrder ?? 10),
        enabled: item.enabled !== false,
        version: Number(item.version ?? 0),
      });
    }
    for (const raw of persistedPage.items) {
      const code = text(raw.code);
      if (!code) continue;
      byCode.set(code, {
        code,
        name: text(raw.name, code),
        parentCode: text(raw.parentCode, ""),
        scenes: Array.isArray(raw.scenes) ? raw.scenes as CategoryOption["scenes"] : [],
        sortOrder: Number(raw.sortOrder ?? 10),
        enabled: Boolean(raw.enabled),
        version: Number(raw.version ?? 0),
      });
    }
    return Array.from(byCode.values()).sort(
      (a, b) =>
        (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
        a.code.localeCompare(b.code),
    );
  },
  async saveCategory(
    payload: CommandPayloads["category.save"],
  ): Promise<CategoryOption> {
    const raw = await command<"category.save", CommandResponsesCategory>("category.save", payload);
    return {
      code: text(raw.code, payload.code),
      name: text(raw.name, payload.name),
      parentCode: text(raw.parentCode, payload.parentCode),
      scenes: Array.isArray(raw.scenes) ? raw.scenes as CategoryOption["scenes"] : payload.scenes,
      sortOrder: Number(raw.sortOrder ?? payload.sortOrder),
      enabled: raw.enabled != null ? Boolean(raw.enabled) : payload.enabled,
      version: Number(raw.version ?? 0),
    };
  },
  async wechatRefund(refundId: string): Promise<PlatformRefundItem> {
    return request<PlatformRefundItem>("/api/wechat/refund", {
      method: "POST",
      body: JSON.stringify({ refundId }),
    });
  },
  async resolveWechatAbnormalRefund(payload: {
    refundId: string;
    offlineReference: string;
    amountCents: number;
    refundedAt: string | null;
  }): Promise<PlatformRefundItem> {
    const serialized = JSON.stringify(payload);
    return postIdempotent<PlatformRefundItem>(
      "/api/wechat/refund-abnormal-resolve",
      `wechat.refundAbnormalResolve:${serialized}`,
      serialized,
      undefined,
      true,
    );
  },
  async loadPiiEncryptionStatus(): Promise<PiiEncryptionStatusInfo> {
    return request<PiiEncryptionStatusInfo>("/api/admin/pii-encryption-status");
  },
  async reencryptPii(batchLimit = 200): Promise<PiiReencryptResult> {
    return request<PiiReencryptResult>("/api/admin/reencrypt-pii", {
      method: "POST",
      body: JSON.stringify({ batchLimit }),
    });
  },
  async fetchEvidenceObjectUrl(evidenceId: string): Promise<string> {
    const reqEpoch = sessionEpoch;
    const reqToken = token;
    const headers = reqToken
      ? new Headers({ Authorization: `Bearer ${reqToken}` })
      : undefined;
    const response = await fetch(
      `${configuredBase}/api/evidence/${encodeURIComponent(evidenceId)}`,
      { headers, credentials: "include" },
    );
    if (!response.ok) {
      throw new Error(`凭证文件加载失败（${response.status}）`);
    }
    const blob = await response.blob();
    if (sessionEpoch !== reqEpoch || token !== reqToken) {
      throw Object.assign(new Error("Session changed"), { name: "AbortError" });
    }
    return URL.createObjectURL(blob);
  },
  async rotateSupplierApiKey(
    supplierId: string,
  ): Promise<{ supplierId: string; apiKey: string; apiKeyPrefix: string }> {
    return request<{ supplierId: string; apiKey: string; apiKeyPrefix: string }>(
      `/api/suppliers/${encodeURIComponent(supplierId)}/api-key`,
      { method: "POST" },
    );
  },
  async loadSupplierReconciliation(
    merchantId?: string,
    supplierId?: string,
  ): Promise<SupplierReconciliationReport> {
    const params = new URLSearchParams({ format: "json" });
    if (merchantId) params.set("merchantId", merchantId);
    if (supplierId) params.set("supplierId", supplierId);
    return request<SupplierReconciliationReport>(
      `/api/reports/supplier-reconciliation?${params.toString()}`,
    );
  },
  async downloadSupplierReconciliationCsv(
    merchantId?: string,
    supplierId?: string,
  ): Promise<void> {
    const params = new URLSearchParams({ format: "csv" });
    if (merchantId) params.set("merchantId", merchantId);
    if (supplierId) params.set("supplierId", supplierId);
    const headers = new Headers();
    if (token) headers.set("Authorization", `Bearer ${token}`);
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
  },
  async loadShipmentTracking(shipmentId: string): Promise<ReadResponsesTrackingResult> {
    return request<ReadResponsesTrackingResult>(
      `/api/shipments/${encodeURIComponent(shipmentId)}/tracking`,
    );
  },
  async issueWaybill(payload: {
    merchantId?: string;
    orderId?: string;
    supplierId?: string;
    dispatchId?: string;
    carrierCode: string;
  }, shippedQuantity: number): Promise<{
    provider: string;
    waybillId: string;
    carrierCode: string;
    trackingNo: string;
    printPayload: string;
  }> {
    return request("/api/waybills/issue", {
      method: "POST",
      headers: { "Idempotency-Key": `waybill-${payload.dispatchId ?? payload.orderId}-${shippedQuantity}-${payload.carrierCode}` },
      body: JSON.stringify(payload),
    });
  },
  async adjustInventory(
    product: Product,
    delta: number,
    reason: string,
  ): Promise<Product> {
    const trimmed = reason.trim();
    if (!trimmed) throw new Error("请填写库存盘点或调整原因");
    if (!Number.isInteger(delta) || delta === 0) {
      throw new Error("调整数量需为非零整数");
    }
    if (!liveMode) {
      const nextStock = Math.max(0, product.stock + delta);
      return {
        ...product,
        stock: nextStock,
        inventoryVersion: (product.inventoryVersion ?? 0) + 1,
        updatedAt: "刚刚",
      };
    }
    const stockId = product.stockId ?? product.id;
    const raw = await command<"inventory.adjust", CommandResponsesInventoryItem>("inventory.adjust", {
      stockId,
      delta,
      expectedVersion: product.inventoryVersion ?? 0,
      reason: trimmed,
    });
    const onHand = Number(raw?.onHand ?? product.stock + delta);
    const reserved = Number(raw?.reserved ?? 0);
    return {
      ...product,
      stock: Math.max(0, onHand - reserved),
      sold: Number(raw?.sold ?? product.sold),
      frozenLegacyRestockQuota: Number(raw?.frozenLegacyRestockQuota ?? 0),
      refundRestockQuota: Number(raw?.refundRestockQuota ?? 0),
      inventoryVersion: Number(raw?.version ?? (product.inventoryVersion ?? 0) + 1),
      updatedAt: "刚刚",
    };
  },
  async loadFinanceViewPage<V extends FinanceViewKey>(
    view: V,
    options?: { cursor?: string; state?: string; orderId?: string },
  ): Promise<Page<FinanceViewRowMap[V]>> {
    const page = await this.query<FinanceViewRowMap[V]>(
      view,
      "platform",
      undefined,
      options?.state,
      undefined,
      {
        cursor: options?.cursor,
        orderId: options?.orderId,
        enrich: FINANCE_ENRICHED_VIEWS.has(view),
      },
    );
    return { items: page.items, nextCursor: page.nextCursor ?? null };
  },
  async loadAuditLogsPage(cursor?: string): Promise<Page<AuditLogItem>> {
    const page = await this.query<ReadResponsesAuditEntry>(
      "audit",
      "platform",
      undefined,
      undefined,
      undefined,
      { cursor },
    );
    return {
      items: page.items.map(mapAuditLogItem),
      nextCursor: page.nextCursor ?? null,
    };
  },
  async loadAuditLogs(cursor?: string): Promise<AuditLogItem[]> {
    const page = await this.loadAuditLogsPage(cursor);
    return page.items;
  },
  async runSystemJobs(): Promise<SystemJobsResult> {
    return request<SystemJobsResult>("/api/admin/run-jobs", {
      method: "POST",
      body: "{}",
    });
  },
  mapAfterSalesRecord: mapAfterSales,
};
