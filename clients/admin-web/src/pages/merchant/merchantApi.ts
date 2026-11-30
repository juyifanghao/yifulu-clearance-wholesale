import type {
  ClearanceLotAssetLine,
  CommandName,
  CommandPayloads,
  DeliveryMethod,
  Disclosure,
  FulfillmentMode,
  SellerType,
} from "../../generated/contracts";
import { formatBuyerContact, shortCode } from "../../components/ui";
import { api } from "../../services/api";
import type {
  CategoryOption,
  FulfillmentDispatchItem,
  LiveUser,
  Order,
  OrderLineItem,
  Product,
  ProductStatus,
  ShopInfo,
  SupplierItem,
  SupplierShipmentItem,
} from "../../types";

export type { DeliveryMethod, FulfillmentMode, SellerType };

export interface PagedResult<T> {
  items: T[];
  nextCursor: string | null;
}

export const SELLER_TYPE_META: Record<
  SellerType,
  { label: string; tone: "orange" | "blue" | "green"; desc: string }
> = {
  SELF_OPERATED: {
    label: "自营",
    tone: "orange",
    desc: "平台自营直管主体",
  },
  FACTORY: {
    label: "工厂",
    tone: "blue",
    desc: "源头生产工厂主体",
  },
  MERCHANT: {
    label: "商家",
    tone: "green",
    desc: "认证经营商家主体",
  },
};

export function normalizeSellerType(value: unknown): SellerType {
  if (value === "SELF_OPERATED" || value === "FACTORY" || value === "MERCHANT") {
    return value;
  }
  return "MERCHANT";
}

export const EXPRESS_CARRIER_OPTIONS: Array<{ name: string; code: string }> = [
  { name: "顺丰速运", code: "SF" },
  { name: "中通快递", code: "ZTO" },
  { name: "圆通速递", code: "YTO" },
  { name: "申通快递", code: "STO" },
  { name: "韵达快递", code: "YD" },
  { name: "极兔速递", code: "JTSD" },
  { name: "京东物流", code: "JD" },
  { name: "德邦快递", code: "DBL" },
  { name: "EMS", code: "EMS" },
  { name: "跨越速运", code: "KYE" },
  { name: "安能物流", code: "ANE" },
];

export function resolveCarrierCode(carrierName?: string | null): string {
  if (!carrierName) return "";
  const trimmed = carrierName.trim();
  if (!trimmed) return "";
  const upper = trimmed.toUpperCase();
  const exact = EXPRESS_CARRIER_OPTIONS.find(
    (opt) => opt.name === trimmed || opt.code === upper,
  );
  if (exact) return exact.code;
  if (trimmed.includes("顺丰")) return "SF";
  if (trimmed.includes("中通")) return "ZTO";
  if (trimmed.includes("圆通")) return "YTO";
  if (trimmed.includes("申通")) return "STO";
  if (trimmed.includes("韵达")) return "YD";
  if (trimmed.includes("极兔")) return "JTSD";
  if (trimmed.includes("京东")) return "JD";
  if (trimmed.includes("德邦")) return "DBL";
  if (trimmed.includes("邮政") || upper.includes("EMS")) return "EMS";
  if (trimmed.includes("跨越")) return "KYE";
  if (trimmed.includes("安能")) return "ANE";
  return "";
}

export const MERCHANT_ERROR_MESSAGES: Record<string, string> = {
  FORBIDDEN: "当前岗位没有执行该操作的权限",
  UNAUTHORIZED: "登录会话已失效，请重新登录后继续操作",
  RATE_LIMITED: "核销尝试过于频繁，请 5 分钟后再试",
  SELF_APPROVAL_FORBIDDEN: "不能审核本人或所属店铺记录，请由平台审核员处理",
  MAKER_CHECKER_REQUIRED: "需由独立平台财务人员核验确认",
  MERCHANT_NOT_ACTIVE: "当前店铺未处于营业状态，暂不可执行该操作",
  CATEGORY_NOT_ALLOWED: "所选分类不在当前店铺已核准的经营范围内",
  UNIQUE_CLAIM_CONFLICT: "店内规格货号已被占用，请更换货号后重试",
  WAYBILL_OUTCOME_UNKNOWN: "渠道取号结果待核实，请联系物流运营查询本次申请后再处理",
  IDEMPOTENCY_CONFLICT: "检测到重复请求且内容不一致，请核对后重新提交",
  VERSION_CONFLICT: "商品或单据刚刚已更新，请刷新列表后重新提交",
  SUSPEND_BEFORE_REVISION: "在售商品请先下架后再保存资料修改",
  RESERVED_LOT_CANNOT_CHANGE: "当前清仓批次存在买家待发锁定库存，暂不可修改",
  LOT_ALREADY_SOLD: "整批打包清仓批次已售出，不可再次修改",
  LISTING_EXPIRED: "截止有效期必须晚于当前时间",
  IMAGES_REQUIRED: "请至少上传 1 张（最多 8 张）清晰商品实拍图",
  EVIDENCE_REQUIRED: "请至少上传 1 张（最多 8 张）本人上传的商品实拍图",
  TOO_MANY_SPECS: "规格参数最多支持添加 10 项",
  UNSUPPORTED_FILE_TYPE: "仅支持 PNG 或 JPG 格式图片文件",
  FILE_SIZE_LIMIT: "单张图片大小需在 2MB 以内且文件不能为空",
  INVALID_FILE_ENCODING: "图片文件无法解析，请重新选择本地 PNG/JPG 图片",
  FIRST_TIER_MUST_START_AT_ONE: "基准批发价起订数量必须从 1 开始",
  TIERS_NOT_STRICTLY_INCREASING: "阶梯起订数量必须严格递增",
  TIER_PRICE_INCREASE: "阶梯单价不能高于前一档",
  PRICE_MUST_BE_POSITIVE: "商品价格必须大于 0",
  INVALID_DELIVERY: "请至少选择一种交付方式（快递发货 / 到店自提）",
  DROPSHIP_PICKUP_NOT_SUPPORTED: "厂家一件代发商品仅支持快递发货，不支持到店自提",
  WAREHOUSE_SUPPLIER_NOT_ALLOWED: "自有仓现货模式无需绑定代发供应商",
  SUPPLIER_NOT_FOUND: "所选代发供应商不存在，请刷新后重新选择",
  SUPPLIER_MERCHANT_MISMATCH: "所选代发供应商不属于当前店铺",
  SUPPLIER_NOT_ACTIVE: "所选代发供应商已停用，请先启用或更换其他供应商",
  SUPPLIER_DISABLED: "该代发供应商已停用，无法执行当前操作",
  DISPATCH_NOT_SHIPPABLE: "该代发派单当前状态不支持继续录单发货",
  SHIP_EXCEEDS_DISPATCH: "本次发货数量超出待发剩余数量",
  TRACKING_CORRECTION_LIMIT_REACHED: "每个包裹最多仅可更正一次物流单号",
  SHIPMENT_ALREADY_RECEIVED: "买家已确认收货，不能再修改物流单号",
  SHIPMENT_TRACKING_LOCKED: "当前包裹已签收或状态锁定，不可修改物流单号",
  TRACKING_UNCHANGED: "新物流单号或快递公司与原记录一致，无需重复修改",
  PICKUP_NO_TRACKING: "到店自提单不支持填写快递物流单号",
  PIECE_REQUIRES_HOMOGENEOUS_ASSET: "按件销售仅支持单品，多件组合请选择整批打包",
  DUPLICATE_ASSET: "同一批次内的物品明细不能重复",
  ZERO_ADJUSTMENT: "库存调整数量不能为 0",
  CLEARANCE_CANNOT_REPLENISH: "清仓批次不支持补货增加库存",
  CANNOT_REMOVE_RESERVED_STOCK: "核减后实物在库不能低于买家已锁定的待发数量",
  STOCK_LIMIT: "库存总量不能超过 1,000,000",
  INVALID_PICKUP_CODE: "提货码核验未通过，请核对买家出示的 8 位提货码",
  PICKUP_CODE_EXPIRED: "自提有效期已过，当前提货码已失效",
  PICKUP_ALREADY_USED_OR_UNAVAILABLE: "该自提单已核销完成或当前不可核销",
  AFTERSALES_BLOCKS_HANDOVER: "当前订单存在处理中的售后申请，暂不可核销提货",
  LEGACY_FULFILLMENT_REVIEW_REQUIRED: "此清仓订单需人工核实库存，暂不能交付",
  LEGACY_STOCK_REVIEW_REQUIRED: "此清仓批次正在盘点，暂停售卖",
  INVALID_AFTERSALES_STATE: "售后单状态已更新，请刷新后查看最新进度",
  AFTERSALES_NOT_APPROVED: "售后单审核通过或验货完成后方可发起退款",
  PAYMENT_NOT_CONFIRMED: "关联订单尚未确认付款到账，无法发起退款",
  INVALID_LISTING_STATE: "当前商品状态已变更，请刷新列表后重试",
  APPOINTMENT_ALREADY_REPLIED: "该看货预约已回复处理，请刷新查看最新状态",
  INVALID_APPOINTMENT_TIME: "预约看货时间无效或已过清仓截止期",
  INVALID_MIXED_THRESHOLD: "请选择有效的混批门槛类型（按件数或按金额）",
  INVALID_MIXED_MINIMUM: "混批最低门槛必须大于 0",
  MIXED_UNIT_MISMATCH: "按件数混批的商品计价单位必须一致",
  MIXED_GROUP_MISMATCH: "所选混批规则组不属于当前店铺",
  PRIVILEGE_ESCALATION_FORBIDDEN: "不可授予、修改或撤销超出本人权限范围的店铺权限",
  SELF_ROLE_BINDING_FORBIDDEN: "非店主不可自行变更本人的角色绑定",
  PRESET_ROLE_IMMUTABLE: "店铺预设角色受保护，不可修改权限或停用",
};

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return (
    candidate.name === "AbortError" ||
    candidate.code === "ERR_CANCELED" ||
    candidate.code === 20
  );
}

export function formatMerchantError(
  error: unknown,
  fallback = "提交未成功，请核对信息后重试",
): string {
  const typed = error as (Error & { code?: string; status?: number }) | undefined;
  if (typed?.code && MERCHANT_ERROR_MESSAGES[typed.code]) {
    return MERCHANT_ERROR_MESSAGES[typed.code];
  }
  if (typed?.status === 429) {
    return MERCHANT_ERROR_MESSAGES.RATE_LIMITED;
  }
  if (typed instanceof Error && typed.message) {
    if (MERCHANT_ERROR_MESSAGES[typed.message]) {
      return MERCHANT_ERROR_MESSAGES[typed.message];
    }
    return typed.message;
  }
  return fallback;
}

const configuredBase = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? ""
).replace(/\/$/, "");

function readConsoleToken(): string {
  if (typeof sessionStorage === "undefined") return "";
  return (
    sessionStorage.getItem("yifulu.market.console.token") ||
    sessionStorage.getItem("market.console.token") ||
    ""
  );
}

function clearExpiredSession(): void {
  if (typeof sessionStorage !== "undefined") {
    sessionStorage.removeItem("yifulu.market.console.token");
    sessionStorage.removeItem("market.console.token");
  }
  api.clearSession();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("market-auth-expired"));
  }
}

export async function merchantRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const tok = readConsoleToken();
  if (tok && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${tok}`);
  }
  const response = await fetch(`${configuredBase}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) {
      clearExpiredSession();
    }
    const code = typeof body?.code === "string" ? body.code : "";
    const friendly = code ? MERCHANT_ERROR_MESSAGES[code] : undefined;
    const rawMessage =
      typeof body?.message === "string" && body.message !== code
        ? body.message
        : "";
    const error = new Error(
      friendly ||
        (response.status === 429 ? MERCHANT_ERROR_MESSAGES.RATE_LIMITED : "") ||
        rawMessage ||
        code ||
        `请求失败（${response.status}）`,
    ) as Error & { code?: string; status?: number };
    error.code = code || (response.status === 429 ? "RATE_LIMITED" : "");
    error.status = response.status;
    throw error;
  }
  return (body?.data ?? body) as T;
}

export async function merchantCommandWithKey<
  N extends CommandName,
  T = unknown,
>(name: N, payload: CommandPayloads[N], idempotencyKey: string): Promise<T> {
  return merchantRequest<T>(`/api/commands/${name}`, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(payload),
  });
}

export async function merchantQueryPage<T = any>(params: {
  view: string;
  scope?: "platform" | "merchant" | "supplier" | "buyer";
  merchantId?: string;
  supplierId?: string;
  state?: string;
  orderId?: string;
  cursor?: string | null;
  enrich?: boolean;
  signal?: AbortSignal;
}): Promise<PagedResult<T>> {
  const qs = new URLSearchParams({
    view: params.view,
    scope: params.scope ?? "merchant",
  });
  if (params.merchantId) qs.set("merchantId", params.merchantId);
  if (params.supplierId) qs.set("supplierId", params.supplierId);
  if (params.state) qs.set("state", params.state);
  if (params.orderId) qs.set("orderId", params.orderId);
  if (params.cursor) qs.set("cursor", params.cursor);
  if (params.enrich) qs.set("enrich", "true");
  const raw = await merchantRequest<{
    items?: T[];
    nextCursor?: string | null;
  }>(`/api/query?${qs.toString()}`, {
    signal: params.signal,
  });
  return {
    items: Array.isArray(raw?.items) ? raw.items : [],
    nextCursor: raw?.nextCursor ? String(raw.nextCursor) : null,
  };
}

let cachedResolvedMerchantId = "";
let cachedResolvedToken = "";

export async function resolveCurrentMerchantId(
  signal?: AbortSignal,
): Promise<string> {
  if (!api.isLive()) return "m-001";
  const tok = readConsoleToken();
  if (!tok) return "";
  if (cachedResolvedMerchantId && cachedResolvedToken === tok) {
    return cachedResolvedMerchantId;
  }
  const user = await merchantRequest<LiveUser>("/api/me", { signal });
  const firstId = user?.merchants?.[0]?.id ? String(user.merchants[0].id) : "";
  if (firstId) {
    cachedResolvedMerchantId = firstId;
    cachedResolvedToken = tok;
  }
  return firstId;
}

async function withMerchantError<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isAbortError(error)) throw error;
    const wrapped = new Error(formatMerchantError(error)) as Error & {
      code?: string;
      status?: number;
    };
    wrapped.code = (error as { code?: string } | undefined)?.code;
    wrapped.status = (error as { status?: number } | undefined)?.status;
    throw wrapped;
  }
}

export async function uploadProductImage(file: File): Promise<string> {
  if (!file || file.size <= 8) {
    throw new Error("图片文件为空或已损坏，请选择有效 PNG/JPG 图片");
  }
  if (file.size > 2 * 1024 * 1024) {
    throw new Error("单张图片不能超过 2MB，请压缩后上传");
  }
  const lower = file.name.toLowerCase();
  let mediaType = file.type;
  if (mediaType === "image/jpg" || (!mediaType && /\.jpe?g$/.test(lower))) {
    mediaType = "image/jpeg";
  } else if (!mediaType && lower.endsWith(".png")) {
    mediaType = "image/png";
  }
  if (mediaType !== "image/png" && mediaType !== "image/jpeg") {
    throw new Error("仅支持 PNG 或 JPG 格式图片（单张最大 2MB）");
  }
  const normalizedFile =
    file.type === mediaType
      ? file
      : new File([file], file.name, { type: mediaType });
  try {
    const uploaded = await api.uploadEvidence(normalizedFile, "PRODUCT");
    return uploaded.id;
  } catch (error) {
    throw new Error(formatMerchantError(error, "图片上传失败，请检查文件格式"));
  }
}

const unavailableEvidenceIds = new Set<string>();

export async function fetchAuthorizedEvidenceUrl(
  evidenceId: string,
): Promise<string | null> {
  if (!evidenceId) return null;
  const cached = api.getCachedEvidenceUrl(evidenceId);
  if (cached) return cached;
  if (!api.isLive() || unavailableEvidenceIds.has(evidenceId)) return null;
  if (!api.hasSession()) return null;
  try {
    const objectUrl = await api.fetchEvidenceObjectUrl(evidenceId);
    api.cacheEvidenceUrl(evidenceId, objectUrl);
    return objectUrl;
  } catch {
    unavailableEvidenceIds.add(evidenceId);
    return null;
  }
}

export interface InventorySnapshot {
  id: string;
  version: number;
  merchantId: string;
  onHand: number;
  reserved: number;
  sold: number;
  refundRestockQuota: number;
  replenishable: boolean;
}

export interface MerchantWholesaleDetail {
  id: string;
  version: number;
  merchantId: string;
  spuId: string;
  skuCode: string;
  title: string;
  category: string;
  unit: string;
  minOrderQty: number;
  purchaseStep: number;
  tiers: Array<{ threshold: number; unitPriceCents: number }>;
  mixedGroupId: string;
  deliveryMethods: DeliveryMethod[];
  deliveryFeeCents: number;
  description: string;
  images: string[];
  specs: Record<string, string>;
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostCents: number | null;
}

export interface MerchantWholesaleCatalogPage {
  items: Product[];
  details: Map<string, MerchantWholesaleDetail>;
  inventoryKnownIds: Set<string>;
  nextCursor: string | null;
}

export interface MerchantMixedPolicy {
  id: string;
  version: number;
  merchantId: string;
  thresholdType: "QUANTITY" | "AMOUNT";
  minimum: number;
  waiveSkuMinimum: boolean;
  quantityUnit: string;
  enabled: boolean;
}

export interface ClearanceLotRecord {
  lotId: string;
  listingId: string;
  stockId: string;
  merchantId: string;
  title: string;
  category: string;
  saleMode: "PIECE" | "TAKE_ALL";
  assets: ClearanceLotAssetLine[];
  unitOrLotPriceCents: number;
  negotiable: boolean;
  disclosure: Disclosure;
  deliveryMethods: DeliveryMethod[];
  deliveryFeeCents: number;
  expiresAt: string;
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostCents: number | null;
  lotVersion: number;
  listingState: ProductStatus;
  listingVersion: number;
  reviewReason: string;
  publishedAt?: string | null;
  hasInventory: boolean;
  onHand: number;
  reserved: number;
  sold: number;
  refundRestockQuota?: number;
  frozenLegacyRestockQuota?: number;
  inventoryVersion: number;
  imageUrl?: string;
}

export interface MerchantStorefrontView {
  merchantId: string;
  sellerType: SellerType;
  shopName: string;
  logoRef: string;
  intro: string;
  servicePhone: string;
  pickupAddress: string;
  categories: string[];
}

export interface PickupPointItem {
  id: string;
  version: number;
  merchantId: string;
  name: string;
  address: string;
  contactPhone: string;
  businessHours: string;
  enabled: boolean;
  updatedAt: string;
}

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

export interface AfterSalesTimelineEntry {
  occurredAt: string;
  actorId: string;
  actorRole: string;
  action: string;
  targetState: string;
  note: string;
}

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

export interface MerchantAppointmentItem {
  id: string;
  version: number;
  ownerId: string;
  buyerDisplay: string;
  merchantId: string;
  lotId: string;
  lotTitle: string;
  requestedAt: string;
  message: string;
  state: string;
  reply: string;
}

const mapListingStatus = (rawState: unknown): ProductStatus => {
  const value = String(rawState ?? "");
  if (value === "PUBLISHED") return "PUBLISHED";
  if (value === "REJECTED") return "REJECTED";
  if (value === "SUSPENDED") return "SUSPENDED";
  return "PENDING_REVIEW";
};

const normalizeWholesaleDetail = (raw: any): MerchantWholesaleDetail => {
  const specs: Record<string, string> = {};
  if (raw?.specs && typeof raw.specs === "object") {
    for (const [key, val] of Object.entries(raw.specs)) {
      if (key) specs[String(key)] = String(val ?? "");
    }
  }
  const deliveryMethods: DeliveryMethod[] = Array.isArray(raw?.deliveryMethods)
    ? raw.deliveryMethods.filter(
        (m: unknown): m is DeliveryMethod => m === "SHIP" || m === "PICKUP",
      )
    : ["SHIP"];
  const fulfillmentMode: FulfillmentMode =
    raw?.fulfillmentMode === "SUPPLIER_DROPSHIP"
      ? "SUPPLIER_DROPSHIP"
      : "COMPANY_WAREHOUSE";
  return {
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? ""),
    spuId: String(raw?.spuId ?? ""),
    skuCode: String(raw?.skuCode ?? ""),
    title: String(raw?.title ?? ""),
    category: String(raw?.category ?? "GENERAL"),
    unit: String(raw?.unit ?? "件"),
    minOrderQty: Number(raw?.minOrderQty ?? 1),
    purchaseStep: Number(raw?.purchaseStep ?? 1),
    tiers: Array.isArray(raw?.tiers)
      ? raw.tiers.map((tier: any) => ({
          threshold: Number(tier.threshold ?? 1),
          unitPriceCents: Number(tier.unitPriceCents ?? 0),
        }))
      : [],
    mixedGroupId: String(raw?.mixedGroupId ?? ""),
    deliveryMethods: deliveryMethods.length > 0 ? deliveryMethods : ["SHIP"],
    deliveryFeeCents: Number(raw?.deliveryFeeCents ?? 0),
    description: String(raw?.description ?? ""),
    images: Array.isArray(raw?.images) ? raw.images.map(String) : [],
    specs,
    fulfillmentMode,
    supplierId: String(raw?.supplierId ?? ""),
    supplierSkuCode: String(raw?.supplierSkuCode ?? ""),
    supplierCostCents:
      raw?.supplierCostCents == null ? null : Number(raw.supplierCostCents),
  };
};

const WHOLESALE_ACCENTS = ["mint", "dark", "orange", "purple"] as const;

export async function loadMerchantWholesaleCatalog(
  merchantId: string,
  options?: {
    canReadInventory?: boolean;
    cursor?: string | null;
    fallbackMerchantName?: string;
    signal?: AbortSignal;
  },
): Promise<MerchantWholesaleCatalogPage> {
  const details = new Map<string, MerchantWholesaleDetail>();
  const inventoryKnownIds = new Set<string>();
  if (!api.isLive() || !merchantId) {
    return { items: [], details, inventoryKnownIds, nextCursor: null };
  }
  const canReadInv = options?.canReadInventory !== false;
  const page = await merchantQueryPage<any>({
    view: "listings",
    scope: "merchant",
    merchantId,
    cursor: options?.cursor,
    enrich: true,
    signal: options?.signal,
  });
  const items: Product[] = [];
  page.items.forEach((listing, index) => {
    if (String(listing?.scene ?? "").toUpperCase() !== "WHOLESALE") return;
    const rawDetail = listing?._detail;
    if (!rawDetail) return;
    const detail = normalizeWholesaleDetail(rawDetail);
    const offerId = detail.id || String(listing.targetId ?? listing.id ?? "");
    if (offerId) details.set(offerId, detail);

    const rawInv = canReadInv ? (listing?._inventory ?? null) : null;
    const hasInv = rawInv != null;
    const onHand = hasInv ? Number(rawInv.onHand ?? 0) : 0;
    const reserved = hasInv ? Number(rawInv.reserved ?? 0) : 0;
    const sold = hasInv ? Number(rawInv.sold ?? 0) : 0;
    const availableStock = hasInv ? Math.max(0, onHand - reserved) : 0;
    const targetId = String(listing.targetId ?? offerId);
    if (hasInv) {
      inventoryKnownIds.add(targetId);
      if (offerId) inventoryKnownIds.add(offerId);
    }

    const tiers = detail.tiers.map((t) => ({
      threshold: t.threshold,
      unitPrice: t.unitPriceCents / 100,
    }));
    const priceYuan =
      tiers[tiers.length - 1]?.unitPrice ?? tiers[0]?.unitPrice ?? 0;
    const specsText = Object.entries(detail.specs)
      .map(([k, v]) => `${k}：${v}`)
      .join(" · ");
    const listingId = String(listing.id ?? targetId);
    const listingState = mapListingStatus(listing.state);
    const merchantActive = listing?._merchantActive !== false;
    const firstImage = detail.images[0] ?? "";
    const imageUrl =
      firstImage && listingId && listingState === "PUBLISHED" && merchantActive
        ? api.publicMediaUrl(listingId, firstImage)
        : firstImage
          ? api.getCachedEvidenceUrl(firstImage)
          : undefined;
    const rawUpdated = String(listing.publishedAt ?? rawDetail?.updatedAt ?? "");
    const sellerTypeRaw = listing?._sellerType;
    const sellerType =
      sellerTypeRaw === "SELF_OPERATED" ||
      sellerTypeRaw === "FACTORY" ||
      sellerTypeRaw === "MERCHANT"
        ? sellerTypeRaw
        : undefined;

    items.push({
      id: targetId,
      listingId,
      stockId: String(listing.stockId ?? targetId),
      offerId,
      offerVersion: detail.version,
      listingVersion: Number(listing.version ?? 0),
      contentVersion: detail.version,
      inventoryVersion: hasInv ? Number(rawInv.version ?? 0) : 0,
      title: detail.title || "待补充商品标题",
      mode: "wholesale",
      status: listingState,
      merchantId: String(listing.merchantId ?? merchantId),
      merchantName:
        String(listing?._merchantName || "") ||
        options?.fallbackMerchantName ||
        "当前商家",
      sellerType,
      category: detail.category || "GENERAL",
      price: priceYuan,
      stock: availableStock,
      sold,
      updatedAt: rawUpdated
        ? rawUpdated.replace("T", " ").slice(0, 16)
        : "刚刚更新",
      cover: (detail.title || "品").trim().slice(0, 1) || "品",
      accent: WHOLESALE_ACCENTS[index % WHOLESALE_ACCENTS.length],
      imageUrl,
      evidenceId: firstImage || undefined,
      minOrderQty: detail.minOrderQty,
      purchaseStep: detail.purchaseStep,
      skuCount: 1,
      skuCode: detail.skuCode,
      specs: specsText,
      unit: detail.unit,
      tiers,
      quoteStatus:
        listingState === "SUSPENDED" || listingState === "REJECTED"
          ? "ABNORMAL"
          : listingState === "PENDING_REVIEW"
            ? "PENDING"
            : "NORMAL",
      stockSource:
        detail.fulfillmentMode === "SUPPLIER_DROPSHIP" ? "DROPSHIP" : "SELF",
      fulfillmentMode: detail.fulfillmentMode,
      supplierId: detail.supplierId || undefined,
      supplierSkuCode: detail.supplierSkuCode || undefined,
      supplierCostCents: detail.supplierCostCents ?? undefined,
      deliveryMethods: detail.deliveryMethods,
      deliveryFeeCents: detail.deliveryFeeCents,
      description: detail.description || undefined,
      images: detail.images,
      reason: String(listing.reviewReason ?? "") || undefined,
    });
  });

  return {
    items,
    details,
    inventoryKnownIds,
    nextCursor: page.nextCursor,
  };
}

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

export async function loadMerchantOfferDetail(
  offerId: string,
  signal?: AbortSignal,
): Promise<MerchantWholesaleDetail | null> {
  if (!api.isLive() || !offerId) return null;
  const raw = await merchantRequest<any>(
    `/api/resources/offers/${encodeURIComponent(offerId)}`,
    { signal },
  ).catch((err) => {
    if (isAbortError(err)) throw err;
    return null;
  });
  return raw ? normalizeWholesaleDetail(raw) : null;
}

export async function loadMerchantOffersMap(
  merchantId: string,
): Promise<Map<string, MerchantWholesaleDetail>> {
  const catalog = await loadMerchantWholesaleCatalog(merchantId);
  return catalog.details;
}

export async function loadMerchantMixedPolicies(
  merchantId: string,
  signal?: AbortSignal,
): Promise<MerchantMixedPolicy[]> {
  if (!api.isLive()) {
    return [
      {
        id: "mix_demo_qty",
        version: 0,
        merchantId,
        thresholdType: "QUANTITY",
        minimum: 20,
        waiveSkuMinimum: true,
        quantityUnit: "箱",
        enabled: true,
      },
    ];
  }
  if (!merchantId) return [];
  const page = await merchantQueryPage<any>({
    view: "mixed",
    scope: "merchant",
    merchantId,
    signal,
  });
  return page.items.map((raw) => ({
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? merchantId),
    thresholdType:
      String(raw?.thresholdType ?? "QUANTITY") === "AMOUNT"
        ? "AMOUNT"
        : "QUANTITY",
    minimum: Number(raw?.minimum ?? 1),
    waiveSkuMinimum: Boolean(raw?.waiveSkuMinimum),
    quantityUnit: String(raw?.quantityUnit ?? ""),
    enabled: raw?.enabled !== false,
  }));
}

export async function createMerchantMixedPolicy(
  payload: CommandPayloads["wholesale.mixed"],
): Promise<MerchantMixedPolicy> {
  const raw = await withMerchantError(() =>
    api.runCommand<"wholesale.mixed", any>("wholesale.mixed", payload),
  );
  return {
    id: String(raw?.id ?? `mix_${Date.now()}`),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? payload.merchantId),
    thresholdType:
      String(raw?.thresholdType ?? payload.thresholdType) === "AMOUNT"
        ? "AMOUNT"
        : "QUANTITY",
    minimum: Number(raw?.minimum ?? payload.minimum),
    waiveSkuMinimum: Boolean(raw?.waiveSkuMinimum ?? payload.waiveSkuMinimum),
    quantityUnit: String(raw?.quantityUnit ?? payload.quantityUnit),
    enabled: raw?.enabled !== false,
  };
}

export async function reviseMerchantWholesale(
  payload: CommandPayloads["wholesale.revise"],
): Promise<MerchantWholesaleDetail> {
  const raw = await withMerchantError(() =>
    api.runCommand<"wholesale.revise", any>("wholesale.revise", payload),
  );
  return normalizeWholesaleDetail(raw);
}

export async function loadSceneCategories(
  scene: "WHOLESALE" | "CLEARANCE",
  signal?: AbortSignal,
): Promise<CategoryOption[]> {
  if (!api.isLive()) {
    return scene === "WHOLESALE"
      ? [
          { code: "GENERAL", name: "日用百货", scenes: ["WHOLESALE", "CLEARANCE"] },
          { code: "PACKAGING", name: "包装耗材", scenes: ["WHOLESALE"] },
          { code: "HARDWARE", name: "五金工具", scenes: ["WHOLESALE", "CLEARANCE"] },
          { code: "OFFICE", name: "办公文具", scenes: ["WHOLESALE"] },
        ]
      : [
          { code: "EQUIPMENT", name: "商用设备", scenes: ["CLEARANCE"] },
          { code: "GENERAL", name: "日用百货", scenes: ["WHOLESALE", "CLEARANCE"] },
          { code: "DISPLAY", name: "展示陈列", scenes: ["CLEARANCE"] },
        ];
  }
  const items = await merchantRequest<CategoryOption[]>(
    `/api/categories?scene=${encodeURIComponent(scene)}`,
    { signal },
  );
  return items.filter((item) => item.enabled !== false);
}

export async function loadInventoryItem(
  stockId: string,
): Promise<InventorySnapshot> {
  const raw = await api.resource<any>("inventory", stockId);
  return {
    id: String(raw.id ?? stockId),
    version: Number(raw.version ?? 0),
    merchantId: String(raw.merchantId ?? ""),
    onHand: Number(raw.onHand ?? 0),
    reserved: Number(raw.reserved ?? 0),
    sold: Number(raw.sold ?? 0),
    refundRestockQuota: Number(raw.refundRestockQuota ?? 0),
    replenishable: Boolean(raw.replenishable),
  };
}

export async function createWholesaleOffer(
  payload: CommandPayloads["wholesale.create"],
) {
  return withMerchantError(() => api.runCommand("wholesale.create", payload));
}

export async function createWholesaleOfferWithKey(
  payload: CommandPayloads["wholesale.create"],
  idempotencyKey: string,
) {
  return withMerchantError(() =>
    merchantCommandWithKey("wholesale.create", payload, idempotencyKey),
  );
}

export async function adjustMerchantStock(
  payload: CommandPayloads["inventory.adjust"],
): Promise<InventorySnapshot> {
  const raw = await withMerchantError(() =>
    api.runCommand<"inventory.adjust", any>("inventory.adjust", payload),
  );
  return {
    id: String(raw?.id ?? payload.stockId),
    version: Number(raw?.version ?? payload.expectedVersion + 1),
    merchantId: String(raw?.merchantId ?? ""),
    onHand: Number(raw?.onHand ?? 0),
    reserved: Number(raw?.reserved ?? 0),
    sold: Number(raw?.sold ?? 0),
    refundRestockQuota: Number(raw?.refundRestockQuota ?? 0),
    replenishable: Boolean(raw?.replenishable ?? true),
  };
}

export async function resubmitMerchantListing(listingId: string) {
  return withMerchantError(() =>
    api.runCommand("listing.resubmit", { listingId }),
  );
}

export async function suspendMerchantListing(
  listingId: string,
  reason: string,
) {
  return withMerchantError(() =>
    api.runCommand("listing.suspend", { listingId, reason }),
  );
}

export async function loadMerchantClearanceLotsPage(
  merchantId: string,
  options?: {
    canReadInventory?: boolean;
    cursor?: string | null;
    signal?: AbortSignal;
  },
): Promise<PagedResult<ClearanceLotRecord>> {
  if (!api.isLive() || !merchantId) {
    return { items: [], nextCursor: null };
  }
  const canReadInventory = options?.canReadInventory !== false;
  const page = await merchantQueryPage<any>({
    view: "listings",
    scope: "merchant",
    merchantId,
    cursor: options?.cursor,
    enrich: true,
    signal: options?.signal,
  });
  const items: ClearanceLotRecord[] = [];
  for (const listing of page.items) {
    if (String(listing?.scene ?? "").toUpperCase() !== "CLEARANCE") continue;
    const lot = listing?._detail;
    if (!lot) continue;
    const targetId = String(listing.targetId ?? listing.id ?? "");
    const stockId = String(listing.stockId ?? targetId);
    const inventory = canReadInventory ? (listing?._inventory ?? null) : null;
    const hasInventory = Boolean(canReadInventory && inventory != null);
    const saleMode: "PIECE" | "TAKE_ALL" =
      lot.saleMode === "TAKE_ALL" ? "TAKE_ALL" : "PIECE";
    const assets: ClearanceLotAssetLine[] = Array.isArray(lot.assets)
      ? lot.assets.map((asset: any) => ({
          assetRef: String(asset.assetRef ?? ""),
          name: String(asset.name ?? ""),
          quantity: Number(asset.quantity ?? 1),
          unit: String(asset.unit ?? "件"),
        }))
      : [];
    const fulfillmentMode: FulfillmentMode =
      lot.fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? "SUPPLIER_DROPSHIP"
        : "COMPANY_WAREHOUSE";
    const merchantActive = listing?._merchantActive !== false;
    items.push({
      lotId: String(lot.id ?? targetId),
      listingId: String(listing.id ?? targetId),
      stockId,
      merchantId: String(lot.merchantId ?? merchantId),
      title: String(lot.title ?? ""),
      category: String(lot.category ?? ""),
      saleMode,
      assets,
      unitOrLotPriceCents: Number(lot.unitOrLotPriceCents ?? 0),
      negotiable: Boolean(lot.negotiable),
      disclosure: {
        condition: String(lot.disclosure?.condition ?? "OTHER"),
        defects: String(lot.disclosure?.defects ?? ""),
        manufactureYear:
          lot.disclosure?.manufactureYear == null
            ? null
            : Number(lot.disclosure.manufactureYear),
        publicLocation: String(lot.disclosure?.publicLocation ?? ""),
        images: Array.isArray(lot.disclosure?.images)
          ? lot.disclosure.images.map(String)
          : [],
        handoverTerms: String(lot.disclosure?.handoverTerms ?? ""),
        afterSalesTerms: String(lot.disclosure?.afterSalesTerms ?? ""),
        policyVersion: String(lot.disclosure?.policyVersion ?? "vNext-D"),
        ownershipDeclaration:
          lot.disclosure?.ownershipDeclaration == null
            ? null
            : String(lot.disclosure.ownershipDeclaration),
      },
      deliveryMethods: Array.isArray(lot.deliveryMethods)
        ? lot.deliveryMethods.filter(
            (m: unknown): m is DeliveryMethod => m === "SHIP" || m === "PICKUP",
          )
        : [],
      deliveryFeeCents: Number(lot.deliveryFeeCents ?? 0),
      expiresAt: String(lot.expiresAt ?? ""),
      fulfillmentMode,
      supplierId: String(lot.supplierId ?? ""),
      supplierSkuCode: String(lot.supplierSkuCode ?? ""),
      supplierCostCents:
        lot.supplierCostCents == null ? null : Number(lot.supplierCostCents),
      lotVersion: Number(lot.version ?? 0),
      listingState: mapListingStatus(listing.state),
      listingVersion: Number(listing.version ?? 0),
      reviewReason: String(listing.reviewReason ?? ""),
      publishedAt: listing.publishedAt ? String(listing.publishedAt) : null,
      hasInventory,
      onHand: hasInventory ? Number(inventory.onHand ?? 0) : 0,
      reserved: hasInventory ? Number(inventory.reserved ?? 0) : 0,
      sold: hasInventory ? Number(inventory.sold ?? 0) : 0,
      frozenLegacyRestockQuota: hasInventory ? Number(inventory.frozenLegacyRestockQuota ?? 0) : undefined,
      refundRestockQuota: hasInventory ? Number(inventory.refundRestockQuota ?? 0) : undefined,
      inventoryVersion: hasInventory ? Number(inventory.version ?? 0) : 0,
      imageUrl: (() => {
        const imgs = Array.isArray(lot.disclosure?.images)
          ? lot.disclosure.images.map(String)
          : [];
        const first = imgs[0] ?? "";
        if (!first) return undefined;
        const lid = String(listing.id ?? "");
        const notExp =
          !lot.expiresAt ||
          new Date(String(lot.expiresAt)).getTime() > Date.now();
        if (
          api.isLive() &&
          lid &&
          String(listing.state) === "PUBLISHED" &&
          merchantActive &&
          notExp
        ) {
          return api.publicMediaUrl(lid, first);
        }
        return api.getCachedEvidenceUrl(first);
      })(),
    });
  }
  return { items, nextCursor: page.nextCursor };
}

export async function loadMerchantClearanceLots(
  merchantId: string,
  canReadInventory = true,
): Promise<ClearanceLotRecord[]> {
  const page = await loadMerchantClearanceLotsPage(merchantId, {
    canReadInventory,
  });
  return page.items;
}

export async function createClearanceLot(
  payload: CommandPayloads["clearance.create"],
) {
  return withMerchantError(() => api.runCommand("clearance.create", payload));
}

export async function reviseClearanceLot(
  payload: CommandPayloads["clearance.revise"],
) {
  return withMerchantError(() => api.runCommand("clearance.revise", payload));
}

export async function loadMerchantStorefront(
  merchantId: string,
  fallbackSellerType?: unknown,
  fallbackName = "未命名店铺",
  options?: {
    merchantState?: string;
    signal?: AbortSignal;
  },
): Promise<MerchantStorefrontView> {
  if (!api.isLive()) {
    return {
      merchantId,
      sellerType: normalizeSellerType(fallbackSellerType),
      shopName: fallbackName,
      logoRef: "",
      intro: "源头现货直发，支持整批采购与多门店自提。",
      servicePhone: "400-800-0001",
      pickupAddress: "深圳市龙岗区一号中心仓自提区",
      categories: ["GENERAL", "PACKAGING", "EQUIPMENT"],
    };
  }
  try {
    const publicShop = await merchantRequest<
      ShopInfo & { sellerType?: string }
    >(`/api/shops/${encodeURIComponent(merchantId)}`, {
      signal: options?.signal,
    });
    return {
      merchantId: String(publicShop.merchantId || merchantId),
      sellerType: normalizeSellerType(
        publicShop.sellerType ?? fallbackSellerType,
      ),
      shopName: String(publicShop.shopName || fallbackName),
      logoRef: String(publicShop.logoRef ?? ""),
      intro: String(publicShop.intro ?? ""),
      servicePhone: String(publicShop.servicePhone ?? ""),
      pickupAddress: String(publicShop.pickupAddress ?? ""),
      categories: Array.isArray(publicShop.categories)
        ? publicShop.categories.map(String)
        : [],
    };
  } catch (error) {
    if (isAbortError(error)) throw error;
    const status = (error as { status?: number } | undefined)?.status;
    const code = (error as { code?: string } | undefined)?.code;
    if (status !== 404 && code !== "NOT_FOUND") {
      throw error;
    }
    if (
      options?.merchantState === "APPLIED" ||
      options?.merchantState === "REJECTED"
    ) {
      return {
        merchantId,
        sellerType: normalizeSellerType(fallbackSellerType),
        shopName: fallbackName,
        logoRef: "",
        intro: "",
        servicePhone: "",
        pickupAddress: "",
        categories: [],
      };
    }
    const sf = await merchantRequest<any>(
      `/api/resources/storefronts/${encodeURIComponent(merchantId)}`,
      { signal: options?.signal },
    );
    return {
      merchantId,
      sellerType: normalizeSellerType(fallbackSellerType),
      shopName: String(sf?.shopName || fallbackName),
      logoRef: String(sf?.logoRef ?? ""),
      intro: String(sf?.intro ?? ""),
      servicePhone: String(sf?.servicePhone ?? ""),
      pickupAddress: String(sf?.pickupAddress ?? ""),
      categories: [],
    };
  }
}

export async function saveMerchantStorefront(
  payload: CommandPayloads["merchant.storefront"],
) {
  return withMerchantError(() =>
    api.runCommand("merchant.storefront", payload),
  );
}

export async function loadMerchantPickupPoints(
  merchantId: string,
  signal?: AbortSignal,
): Promise<PickupPointItem[]> {
  if (!api.isLive()) {
    return [
      {
        id: "pp-demo-1",
        version: 0,
        merchantId,
        name: "中心直营一店",
        address: "深圳市福田区华强北路 101 号",
        contactPhone: "0755-88880001",
        businessHours: "09:00-21:00",
        enabled: true,
        updatedAt: new Date().toISOString(),
      },
      {
        id: "pp-demo-2",
        version: 0,
        merchantId,
        name: "龙岗平湖仓储二店",
        address: "深圳市龙岗区平湖华南城二号仓",
        contactPhone: "0755-88880002",
        businessHours: "08:30-18:00",
        enabled: true,
        updatedAt: new Date().toISOString(),
      },
    ];
  }
  const page = await merchantQueryPage<any>({
    view: "pickupPoints",
    scope: "merchant",
    merchantId,
    signal,
  });
  return page.items.map((raw) => ({
    id: String(raw.id ?? ""),
    version: Number(raw.version ?? 0),
    merchantId: String(raw.merchantId ?? merchantId),
    name: String(raw.name ?? ""),
    address: String(raw.address ?? ""),
    contactPhone: String(raw.contactPhone ?? ""),
    businessHours: String(raw.businessHours ?? ""),
    enabled: Boolean(raw.enabled),
    updatedAt: String(raw.updatedAt ?? ""),
  }));
}

export async function createMerchantPickupPoint(
  payload: CommandPayloads["merchant.pickupPointCreate"],
): Promise<PickupPointItem> {
  const raw = await withMerchantError(() =>
    api.runCommand<"merchant.pickupPointCreate", any>(
      "merchant.pickupPointCreate",
      payload,
    ),
  );
  return {
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? payload.merchantId),
    name: String(raw?.name ?? payload.name),
    address: String(raw?.address ?? payload.address),
    contactPhone: String(raw?.contactPhone ?? payload.contactPhone),
    businessHours: String(raw?.businessHours ?? payload.businessHours ?? ""),
    enabled: Boolean(raw?.enabled ?? true),
    updatedAt: String(raw?.updatedAt ?? new Date().toISOString()),
  };
}

export async function updateMerchantPickupPoint(
  payload: CommandPayloads["merchant.pickupPointUpdate"],
): Promise<PickupPointItem> {
  const raw = await withMerchantError(() =>
    api.runCommand<"merchant.pickupPointUpdate", any>(
      "merchant.pickupPointUpdate",
      payload,
    ),
  );
  return {
    id: String(raw?.id ?? payload.pickupPointId),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? ""),
    name: String(raw?.name ?? payload.name),
    address: String(raw?.address ?? payload.address),
    contactPhone: String(raw?.contactPhone ?? payload.contactPhone),
    businessHours: String(raw?.businessHours ?? payload.businessHours ?? ""),
    enabled: Boolean(raw?.enabled ?? payload.enabled ?? true),
    updatedAt: String(raw?.updatedAt ?? new Date().toISOString()),
  };
}

const mapMerchantShipment = (
  raw: any,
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
  const page = await merchantQueryPage<any>({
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

export async function loadMerchantShipments(
  merchantId: string,
): Promise<MerchantShipment[]> {
  const page = await loadMerchantShipmentsPage(merchantId);
  return page.items;
}

const extractSnapshotImage = (scene: string, snapshotRaw: unknown): string => {
  if (typeof snapshotRaw !== "string" || !snapshotRaw) return "";
  try {
    const parsed = JSON.parse(snapshotRaw) as Record<string, any>;
    const rawImages =
      scene.toUpperCase() === "CLEARANCE" &&
      parsed?.disclosure &&
      typeof parsed.disclosure === "object"
        ? parsed.disclosure.images
        : parsed?.images;
    if (Array.isArray(rawImages) && typeof rawImages[0] === "string") {
      return rawImages[0];
    }
  } catch {
    // Ignore malformed snapshot JSON
  }
  return "";
};

export function mapTradeOrderToOrder(
  raw: any,
  existingOrder?: Order,
  fallbackMerchantName = "当前商家",
): Order {
  const state = String(raw?.state ?? "");
  const scene = String(raw?.scene ?? "WHOLESALE");
  const linesRaw = Array.isArray(raw?.lines) ? raw.lines : [];
  const shippedMap =
    raw?.shipped && typeof raw.shipped === "object" ? raw.shipped : {};
  const receivedMap =
    raw?.received && typeof raw.received === "object" ? raw.received : {};
  const existingLineById = new Map<string, OrderLineItem>(
    (existingOrder?.lines ?? []).map((l) => [l.id, l]),
  );

  const orderLines: OrderLineItem[] = linesRaw.map((line: any) => {
    const lineId = String(line?.lineId ?? line?.id ?? "");
    const prior = existingLineById.get(lineId);
    const snapImg = extractSnapshotImage(scene, line?.disclosureSnapshot);
    return {
      id: lineId,
      listingId: String(line?.listingId ?? prior?.listingId ?? ""),
      stockId: String(line?.stockId ?? prior?.stockId ?? ""),
      title: String(line?.title ?? prior?.title ?? "订单商品"),
      quantity: Number(line?.quantity ?? 0),
      fulfillmentMode: line.fulfillmentMode,
      unshippedRefundedQty: Number(raw.refundBudget?.unshippedRefundedQty?.[lineId] ?? 0),
      frozenUnshippedQty: Number(raw.refundBudget?.frozenUnshippedQty?.[lineId] ?? 0),
      shipped: Number(shippedMap[lineId] ?? 0),
      received: Number(receivedMap[lineId] ?? 0),
      amount: Number(line?.goodsCents ?? 0) / 100,
      imageUrl: prior?.imageUrl,
      evidenceId: snapImg || prior?.evidenceId || undefined,
    };
  });

  const totalQuantity = orderLines.reduce((sum, l) => sum + l.quantity - (l.unshippedRefundedQty ?? 0), 0);
  const shippedQuantity = orderLines.reduce((sum, l) => sum + l.shipped, 0);
  const paymentState = String(raw?.paymentState ?? "");
  const status: Order["status"] =
    state === "CANCELLED" || (state === "CLOSED" && paymentState !== "PAID")
      ? "已关闭"
      : state === "COMPLETED" || (state === "CLOSED" && paymentState === "PAID")
        ? "已完成"
        : state === "PAYMENT_EXCEPTION"
          ? "发货异常"
          : paymentState !== "PAID"
            ? "待付款"
            : shippedQuantity === 0
              ? "待发货"
              : shippedQuantity >= totalQuantity
                ? "已发货"
                : "部分发货";

  const receiver = String(raw?.delivery?.receiver ?? "");
  const phone = String(raw?.delivery?.phone ?? "");
  const isPickup = String(raw?.delivery?.method ?? "") === "PICKUP";
  const pickupPointName = String(raw?.delivery?.pickupPointName ?? "");
  const firstEvidenceId =
    orderLines.find((l) => Boolean(l.evidenceId))?.evidenceId ??
    existingOrder?.evidenceId;

  return {
    id: String(raw?.id ?? existingOrder?.id ?? ""),
    buyer: formatBuyerContact(receiver, phone, "采购客户"),
    buyerId: String(raw?.ownerId ?? existingOrder?.buyerId ?? ""),
    merchant: existingOrder?.merchant || fallbackMerchantName,
    merchantId: String(raw?.merchantId ?? existingOrder?.merchantId ?? ""),
    mode: scene === "WHOLESALE" ? "wholesale" : "clearance",
    item:
      orderLines.map((l) => `${l.title} × ${l.quantity}`).join("、") ||
      existingOrder?.item ||
      "订单商品",
    amount: Number(raw?.totalCents ?? 0) / 100,
    status,
    createdAt:
      String(raw?.createdAt ?? "")
        .replace("T", " ")
        .slice(0, 16) ||
      existingOrder?.createdAt ||
      "—",
    delivery: isPickup ? "自提" : "物流",
    state,
    paymentState,
    version: Number(raw?.version ?? 0),
    imageUrl: existingOrder?.imageUrl,
    evidenceId: firstEvidenceId || undefined,
    lines: orderLines,
    deliveryInfo: {
      receiver: receiver || "—",
      phone: phone || "—",
      address: String(
        raw?.delivery?.address ?? (isPickup ? "门店自提" : "—"),
      ),
      pickupPointId: String(raw?.delivery?.pickupPointId ?? ""),
      pickupPointName,
      pickupPointPhone: String(raw?.delivery?.pickupPointPhone ?? ""),
      pickupPointHours: String(raw?.delivery?.pickupPointHours ?? ""),
    },
    warehouse: isPickup
      ? pickupPointName || "门店自提"
      : String(raw?.warehouse ?? existingOrder?.warehouse ?? "中心仓"),
    expiresAt: String(raw?.expiresAt ?? ""),
  };
}

export async function loadMerchantOrderById(
  orderId: string,
  existingOrder?: Order,
  fallbackMerchantName?: string,
  signal?: AbortSignal,
): Promise<Order> {
  const raw = await merchantRequest<any>(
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
  const page = await merchantQueryPage<any>({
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
    pickupExpiresAt: string;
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
      status:
        shipped >= total
          ? "已发货"
          : shipped > 0
            ? "部分发货"
            : order.status,
      version: (order.version ?? 0) + 1,
    };
  }
  await withMerchantError(() =>
    api.runCommand("shipment.create", {
      orderId: order.id,
      quantities: payload.quantities,
      carrier: payload.carrier,
      carrierCode: resolvedCode || null,
      trackingNo: payload.trackingNo,
      pickupLocation: payload.pickupLocation,
      pickupExpiresAt: payload.pickupExpiresAt,
    }),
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
    api.runCommand<"shipment.correctTracking", any>(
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
    const err = new Error(MERCHANT_ERROR_MESSAGES.INVALID_PICKUP_CODE) as Error & {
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
        shipmentQty: (ready.quantities[l.id] ?? 0) - (ready.received[l.id] ?? 0),
        orderedQty: l.quantity,
        receivedQty: l.received,
      }));
    const willComplete = (ord?.lines ?? []).every(
      (l) => l.received + (ready.quantities[l.id] ?? 0) - (ready.received[l.id] ?? 0) >= l.quantity,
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
  const raw = await merchantRequest<any>("/api/pickup-code/lookup", {
    method: "POST",
    body: JSON.stringify({ merchantId, code: trimmed }),
  });
  return {
    shipmentId: String(raw?.shipmentId ?? ""),
    orderId: String(raw?.orderId ?? ""),
    merchantId: String(raw?.merchantId ?? merchantId),
    receiver: String(raw?.receiver ?? ""),
    phone: String(raw?.phone ?? ""),
    pickupLocation: String(raw?.pickupLocation ?? ""),
    pickupExpiresAt: String(raw?.pickupExpiresAt ?? ""),
    lines: Array.isArray(raw?.lines)
      ? raw.lines.map((line: any) => ({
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
    api.runCommand<"shipment.pickup", any>("shipment.pickup", {
      shipmentId,
      code: code.trim(),
    }),
  );
  return {
    ...mapMerchantShipment(raw),
    id: String(raw?.id ?? shipmentId),
    method: "PICKUP",
  };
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
  return merchantQueryPage<SupplierShipmentItem>({
    view: "shipments",
    scope: "supplier",
    supplierId,
    state: options?.state,
    cursor: options?.cursor,
    signal: options?.signal,
  });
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

const mapEnrichedAfterSales = (
  raw: any,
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
      .map((line: any) => {
        const lineId = String(line.lineId ?? line.id ?? "");
        const requestedQty = quantities[lineId];
        return requestedQty
          ? `${String(line.title ?? "商品")} × ${requestedQty}`
          : `${String(line.title ?? "商品")} × ${Number(line.quantity ?? 1)}`;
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
      ? raw.timeline.map((entry: any) => ({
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
  const page = await merchantQueryPage<any>({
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

export async function loadMerchantAfterSalesDetails(
  merchantId: string,
): Promise<MerchantAfterSalesDetail[]> {
  const page = await loadMerchantAfterSales(merchantId);
  return page.items;
}

export async function reviewMerchantAfterSales(
  payload: CommandPayloads["aftersales.review"],
) {
  return withMerchantError(() => api.runCommand("aftersales.review", payload));
}

export async function inspectMerchantReturn(
  payload: CommandPayloads["aftersales.inspect"],
) {
  return withMerchantError(() => api.runCommand("aftersales.inspect", payload));
}

export async function requestMerchantRefund(afterSalesId: string) {
  return withMerchantError(() =>
    api.runCommand("refund.request", { afterSalesId }),
  );
}

const mapAppointmentRecord = (
  raw: any,
  fallbackMerchantId: string,
  lotTitleMap?: Map<string, string>,
): MerchantAppointmentItem => {
  const ownerId = String(raw?.ownerId ?? "");
  const lotId = String(raw?.lotId ?? "");
  const msg = String(raw?.message ?? "");
  const phoneMatch = msg.match(/1\d{10}/);
  const extractedPhone = phoneMatch ? phoneMatch[0] : "";
  const fallbackBuyer = ownerId
    ? `采购商 #${shortCode(ownerId, 6)}`
    : "采购客户";
  const buyerDisplay = extractedPhone
    ? formatBuyerContact("", extractedPhone, fallbackBuyer)
    : fallbackBuyer;
  return {
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    ownerId,
    buyerDisplay,
    merchantId: String(raw?.merchantId ?? fallbackMerchantId),
    lotId,
    lotTitle:
      lotTitleMap?.get(lotId) ||
      (lotId ? `清仓批次 #${shortCode(lotId, 6)}` : "清仓物资批次"),
    requestedAt: String(raw?.requestedAt ?? ""),
    message: msg,
    state: String(raw?.state ?? "REQUESTED"),
    reply: String(raw?.reply ?? ""),
  };
};

export async function loadMerchantAppointments(
  merchantId: string,
  options?: {
    cursor?: string | null;
    lotTitleMap?: Map<string, string>;
    signal?: AbortSignal;
  },
): Promise<PagedResult<MerchantAppointmentItem>> {
  if (!api.isLive()) {
    return {
      items: [
        {
          id: "apt_demo_01",
          version: 0,
          ownerId: "buyer_demo_01",
          buyerDisplay: "采购商 #DEMO01 · 138****8810",
          merchantId,
          lotId: "lot_demo_01",
          lotTitle: "门店撤场立式双门商用冷柜整批清仓",
          requestedAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
          message: "林主管 13800138810，希望现场通电测试压缩机并核对台数",
          state: "REQUESTED",
          reply: "",
        },
        {
          id: "apt_demo_02",
          version: 1,
          ownerId: "buyer_demo_02",
          buyerDisplay: "采购商 #DEMO02 · 139****6620",
          merchantId,
          lotId: "lot_demo_02",
          lotTitle: "重型仓储货架 2米加厚层板尾货批次",
          requestedAt: new Date(Date.now() + 48 * 3600_000).toISOString(),
          message: "自带货车现场看货，合适当场拍下自提",
          state: "ACCEPTED",
          reply: "已安排仓管接待，请携带身份证件准时到场",
        },
      ],
      nextCursor: null,
    };
  }
  if (!merchantId) return { items: [], nextCursor: null };
  const page = await merchantQueryPage<any>({
    view: "appointments",
    scope: "merchant",
    merchantId,
    cursor: options?.cursor,
    signal: options?.signal,
  });

  const resolvedTitles = new Map<string, string>(options?.lotTitleMap ?? []);
  const missingLotIds = Array.from(
    new Set(
      page.items
        .map((r) => String(r?.lotId ?? ""))
        .filter((id) => id && !resolvedTitles.has(id)),
    ),
  );
  if (missingLotIds.length > 0) {
    await Promise.all(
      missingLotIds.map(async (lotId) => {
        const lot = await merchantRequest<any>(
          `/api/resources/lots/${encodeURIComponent(lotId)}`,
          { signal: options?.signal },
        ).catch((err) => {
          if (isAbortError(err)) throw err;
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
      mapAppointmentRecord(raw, merchantId, resolvedTitles),
    ),
    nextCursor: page.nextCursor,
  };
}

export async function replyMerchantAppointment(
  payload: CommandPayloads["appointment.reply"],
  lotTitleMap?: Map<string, string>,
): Promise<MerchantAppointmentItem> {
  const raw = await withMerchantError(() =>
    api.runCommand<"appointment.reply", any>("appointment.reply", payload),
  );
  return mapAppointmentRecord(raw, String(raw?.merchantId ?? ""), lotTitleMap);
}
