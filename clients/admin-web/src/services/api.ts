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
  PlatformRefundItem,
  Product,
  SupplierReconciliationReport,
  SystemJobsResult,
  ProductMode,
  ProductStatus,
  Quote,
  SellerType,
  ShopInfo,
} from "../types";
import type { CommandName, CommandPayloads } from "../generated/contracts";
import {
  formatBuyerContact,
  formatCategories,
  shortCode,
  shortId,
} from "../components/ui";
import { formatShanghaiDateTime } from "../constants/domainLabels";
import {
  clearActiveSessionToken,
  expireSessionIfCurrent,
  readActiveSessionToken,
  registerSessionGuardResetListener,
  setActiveSessionToken,
  snapshotSession,
  type SessionSnapshot,
} from "./sessionGuard";

export type Page<T> = { items: T[]; nextCursor?: string | null };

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

export const registerSessionResetListener = (listener: () => void): void => {
  registerSessionGuardResetListener(listener);
};

const clearSessionCaches = () => {
  pendingCommandKeys.clear();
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

registerSessionGuardResetListener(clearSessionCaches);

const extractSnapshotFirstImage = (
  scene: string,
  snapshotRaw: unknown,
): string => {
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

const configuredBase = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? ""
).replace(/\/$/, "");
const liveMode =
  String(import.meta.env.VITE_LIVE_MODE ?? "false") === "true" ||
  configuredBase.length > 0;

const errorMessages: Record<string, string> = {
  INVALID_CREDENTIALS: "账号或密码不正确，请核对后重试",
  LOGIN_ALREADY_EXISTS: "该登录名已被注册，请直接登录或更换登录名",
  INVALID_LOGIN: "登录名需为 3-80 位字母、数字或 _.-，且不能以 wx_ 开头",
  PASSWORD_TOO_SHORT: "密码长度至少需要 12 位字符",
  ACCOUNT_DISABLED: "当前账号已被停用，请联系平台管理员",
  RATE_LIMITED: "请求过于频繁，请稍后再试",
  FORBIDDEN: "当前账号没有执行该操作的权限",
  SELF_APPROVAL_FORBIDDEN:
    "不能审核或操作本人及所属商家，请由其他审核员处理",
  SELF_ARBITRATION_FORBIDDEN:
    "不能裁决本人或所属商家的售后纠纷，请由其他客服处理",
  MAKER_CHECKER_REQUIRED:
    "不能核验本人、所属商家或本人发起的收付款与退款单据，须由另一位独立财务复核处理",
  UNIQUE_CLAIM_CONFLICT: "当前账号已提交过商家入驻申请，不可重复申请",
  CATEGORY_NOT_ALLOWED: "所选经营类目未启用或不在允许范围内",
  SELLER_TYPE_UNCHANGED: "所选卖家类型与当前类型一致，无需重复变更",
  INVALID_SELLER_TYPE: "无效的卖家身份类型，请选择自营、源头工厂或认证商家",
  INVALID_MERCHANT_STATE: "当前商家状态不允许执行该操作，请刷新后核实最新状态",
  SUPPLIER_DISABLED: "该代发供应商已停用，无法执行当前操作",
  DROPSHIP_PICKUP_NOT_SUPPORTED: "供应商代发商品不支持到店自提",
  MIXED_FULFILLMENT_OWNER_IN_SHIPMENT: "同一包裹不能混装不同履约主体（公司仓与代发供应商）的商品",
  TRACKING_CORRECTION_LIMIT_REACHED: "该包裹已更正过一次物流单号，不可再次修改",
  SHIPMENT_ALREADY_RECEIVED: "买家已确认收货，不能再修改物流单号",
  INVOICE_SELF_OPERATED_ONLY: "仅平台自营订单支持在系统内申请开票",
  INVOICE_NOT_REQUESTED: "当前开票记录不处于待开票状态，请刷新核实",
  INVOICE_AMOUNT_STALE: "订单可开票金额已因退款发生变化，请驳回后由买家重新发起申请",
  INVOICE_AMOUNT_INVALID: "订单当前可开票金额无效（可能已全额退款）",
  REFUND_IN_PROGRESS_BLOCKS_INVOICE: "订单存在处理中的退款，完成后方可开具发票",
  INVOICE_PROFILE_DELETED: "所选开票抬头已删除",
  WRONG_EVIDENCE_PURPOSE: "上传的凭证用途不匹配，请重新上传电子发票 PDF",
  UNSUPPORTED_FILE_TYPE: "不支持的文件格式，发票请上传标准 PDF 文件",
  FILE_SIZE_LIMIT: "文件大小超过 2MB 限制，请压缩后重新上传",
  WECHAT_SHIPPING_NOT_CONFIGURED: "当前环境尚未配置微信发货信息上传通道，暂无法执行同步重试",
  WECHAT_SHIPPING_NOT_RETRYABLE: "当前同步记录状态不支持重试",
  LOGISTICS_TRACKING_NOT_CONFIGURED: "当前环境尚未配置外部物流轨迹查询服务",
  MERCHANT_NOT_ACTIVE: "所属商家当前未处于正常经营状态",
  CONTENT_VERSION_CONFLICT:
    "商品信息刚刚已更新，请刷新列表重新核对后再审核",
  INVALID_LISTING_STATE: "当前商品审核状态已变更，请刷新后重试",
  INVALID_CATEGORY_CODE:
    "类目编码须为大写字母开头，仅含大写字母、数字或下划线（2-40 位）",
  INVALID_PARENT_CATEGORY: "上级类目编码格式无效且不能指向自身",
  PARENT_CATEGORY_NOT_FOUND: "所填上级类目不存在或尚未启用",
  INVALID_CATEGORY_SCENE: "请至少选择一个适用板块（企业清仓或批发市场）",
  INVALID_SORT_ORDER: "排序值需在 0 到 100000 之间",
  PAYMENT_FACT_MISMATCH: "付款金额或收款账户引用与原支付单不一致",
  PAYMENT_ALREADY_CONFIRMED: "该收款单已确认到账，不可再驳回凭证或重复确认",
  TEST_CHANNEL_DISABLED: "当前环境未启用 TEST 演示支付通道",
  BANK_CHANNEL_DISABLED: "当前环境未启用银行转账核验通道",
  NOT_BANK_PAYMENT: "该收款单不是银行对公转账渠道，无法按银行转账入账核验",
  ORDER_NOT_PAYABLE: "当前订单状态不支持发起或登记该收款操作",
  SECOND_PAYMENT_NEEDS_RECONCILIATION:
    "该订单已存在不同流水号的入账记录，请通过渠道对账与异常冲正流程核实",
  VOUCHER_ALREADY_REVIEWED: "该银行转账凭证已核验，请刷新查看最新状态",
  VOUCHER_REVIEW_REQUIRED:
    "买家已提交银行转账水单凭证，请直接点击「核验水单」审核处理",
  INVALID_BANK_RECEIVED_TIME:
    "银行到账时间无效（不能早于订单创建时间，且不能晚于当前服务器时间）",
  INVALID_BANK_REFERENCE: "请填写有效的企业网银到账回单流水号（1-160 位字符）",
  INVALID_ORDER_ID: "请填写有效的关联订单编号",
  INVALID_REFUND_TIME:
    "退款成功时间无效（正式环境银行退款必填，不能早于原收款时间且不能晚于当前服务器时间）",
  WECHAT_PAY_NOT_CONFIGURED: "当前环境或商家未配置微信支付/模拟退款通道",
  WECHAT_REFUND_AMOUNT_EXCEEDED: "退款金额超出原支付单可退余额",
  NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS:
    "该议价商品存在进行中的售后单，请待当前售后办结或撤回后再发起新申请",
  REFUND_FACT_MISMATCH: "退款核验金额与退款申请单金额不一致",
  REFUND_ALREADY_CONFIRMED: "该退款单已完成确认",
  REFUND_APPROVAL_REQUIRED: "微信退款须经独立财务审批授权后方可执行",
  REFUND_NOT_REQUESTED: "当前退款单已提交执行或已完结，无需重复发起",
  REFUND_CHANNEL_ADAPTER_REQUIRED:
    "微信支付退款请通过微信/模拟退款通道执行，不可手工确认",
  WECHAT_REFUND_ABNORMAL:
    "微信原路退款返回终态异常，请点击「登记线下退款收口」提交线下打款凭证",
  REFUND_NOT_ABNORMAL: "当前退款单未处于微信异常状态，无需执行线下退款收口",
  NOT_WECHAT_PAYMENT: "原收款单不是已入账的微信支付订单",
  INVALID_OFFLINE_REFUND_REF:
    "请填写有效的线下打款银行流水或转账凭证编号（1-160 位字符）",
  INVALID_AFTERSALES_STATE:
    "当前售后单状态不支持此操作，仅买家申诉后可由平台裁决",
  AFTERSALES_NOT_APPROVED: "售后单尚未审核通过，暂不可生成退款单",
  INVALID_PLATFORM_ROLES: "仅支持授予审核员、财务核验员或客服专员角色",
  ADMIN_CANNOT_BE_CHANGED_HERE: "系统管理员角色受保护，不可在此处变更",
  PRESET_ROLE_IMMUTABLE: "系统预设角色受保护，不可修改权限或停用",
  LAST_ADMIN_CANNOT_BE_REMOVED: "平台必须至少保留一名有效系统管理员，不可解绑最后一名管理员",
  PRIVILEGE_ESCALATION_FORBIDDEN: "不可授予、修改或撤销超出本人权限范围的角色权限",
  SELF_ROLE_BINDING_FORBIDDEN: "非店主不可变更自身角色绑定",
  SELF_DISABLE_FORBIDDEN: "不能停用当前正在登录的管理员账号",
  ROLE_CODE_CONFLICT: "该角色编码在当前作用域下已存在",
  ROLE_SCOPE_MISMATCH: "角色作用域与绑定目标不匹配",
  ROLE_DISABLED: "目标角色已停用，无法新增启用绑定",
  ORDER_NOT_CLOSING: "当前订单未处于待核实关单状态，请刷新查看最新状态",
  CHANNEL_CLOSE_ADAPTER_REQUIRED:
    "微信支付订单由渠道自动关单核对，无需人工确认未付",
  PAYMENT_ORDER_MISMATCH: "收款单与关联订单不匹配，请刷新后重试",
  WAYBILL_OUTCOME_UNKNOWN: "本次面单可能已签发，请联系物流运营核对原申请。",
  HISTORICAL_REFUND_CASE_REQUIRED: "请先选择要核实的原退款售后。",
  HISTORICAL_REFUND_EVIDENCE_REQUIRED: "请同时上传原退款回单和该包裹的承运凭证。",
  HISTORICAL_REFUND_QUANTITY_EXCEEDED: "本次数量超过剩余可核实件数，请刷新订单和包裹。",
  NO_FROZEN_CLEARANCE_ALLOWANCE: "该库存已没有待核实的旧返仓额度。",
  RESERVATION_NOT_ACTIVE: "订单库存锁定已释放或已变更，请刷新后核实",
  ORDER_NOT_PAYMENT_EXCEPTION: "当前订单未处于异常收款状态，请刷新后核实",
  PAYMENT_NOT_CONFIRMED: "关联收款单尚未确认入账，无法登记异常退款",
  INVOICE_NOT_RED_FLUSH_REQUIRED: "当前发票记录无需红冲或已完成红冲登记",
  RED_FLUSH_INVOICE_NO_DUPLICATE: "红字发票号码不能与原蓝字发票号码相同",
  INVOICE_ALREADY_EXISTS: "该订单已存在有效开票记录，不可重复提交",
  INVALID_RECONCILIATION_WINDOW:
    "对账账期范围无效：请同时填写账期开始与结束时间，结束时间须晚于开始时间且跨度不超过 35 天",
  STATEMENT_ROW_OUT_OF_WINDOW: "对账单明细的发生时间超出所选账期窗口范围",
  STATEMENT_ROW_LIMIT: "单次导入对账明细不能超过 5,000 行，请按日或分渠道拆批核对",
  STATEMENT_AMOUNT_INVALID:
    "对账单明细金额有误：收款行请填写大于 0 的实收金额，退款行请填写大于 0 的已退金额",
  DUPLICATE_STATEMENT_ROW: "对账单中存在重复或范围重叠的渠道交易/退款流水号",
  INVALID_PAYMENT_CHANNEL: "对账渠道无效，仅支持微信支付、银行转账或测试通道",
  INVALID_STATEMENT_ENTRY_TYPE: "对账明细流水类型无效，请选择收款、退款或汇总",
  STATEMENT_CHANNEL_MISMATCH: "对账单明细行的渠道与当前批次筛选渠道不一致",
  STATEMENT_PAYEE_MISMATCH: "对账单明细行的收款账户与当前批次筛选账户不一致",
  INVALID_REFUND_NO: "请填写有效的渠道退款单号（1-160 位字符）",
  INVALID_TRADE_NO: "请填写有效的渠道交易流水号（1-160 位字符）",
  INVALID_CONFIRMATION: "请在确认框中输入大写 DELETE 后再执行账号注销",
  ACCOUNT_HAS_ACTIVE_OBLIGATIONS: "当前账号存在未完结的订单、售后退款或开票申请，完结后方可注销账号",
  MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE: "当前账号关联了经营中的店铺或代发供应商，请先由管理员解绑后再注销",
  SCENE_NOT_ENABLED: "当前板块暂未开放交易",
  SELLER_TYPE_NOT_ENABLED: "当前卖家类型暂未开放交易",
};

const unwrap = async <T>(
  response: Response,
  sessionSnap: SessionSnapshot,
): Promise<T> => {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) {
      expireSessionIfCurrent(sessionSnap);
    }
    const code = typeof body?.code === "string" ? body.code : "";
    const friendly = code ? errorMessages[code] : undefined;
    const rawMessage =
      typeof body?.message === "string" && body.message !== code
        ? body.message
        : "";
    const error = new Error(
      friendly || rawMessage || code || `请求失败（${response.status}）`,
    ) as Error & { code?: string; status?: number };
    error.code = code;
    error.status = response.status;
    throw error;
  }
  return (body?.data ?? body) as T;
};

const request = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");
  const sessionSnap = snapshotSession();
  if (sessionSnap.token) headers.set("Authorization", `Bearer ${sessionSnap.token}`);
  const response = await fetch(`${configuredBase}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });
  return unwrap<T>(response, sessionSnap);
};

const generateIdemKey = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
};

const command = async <N extends CommandName, T = unknown>(
  name: N,
  payload: CommandPayloads[N],
  explicitKey?: string,
): Promise<T> => {
  const serialized = JSON.stringify(payload);
  const fingerprint = `${name}:${serialized}`;
  const idempotencyKey =
    explicitKey ?? pendingCommandKeys.get(fingerprint) ?? generateIdemKey();
  if (!explicitKey) {
    pendingCommandKeys.set(fingerprint, idempotencyKey);
  }
  try {
    const result = await request<T>(`/api/commands/${name}`, {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: serialized,
    });
    if (!explicitKey) {
      pendingCommandKeys.delete(fingerprint);
    }
    return result;
  } catch (err) {
    if (!explicitKey) {
      const status = (err as { status?: number } | undefined)?.status;
      if (typeof status === "number" && status >= 400 && status < 500) {
        pendingCommandKeys.delete(fingerprint);
      }
    }
    throw err;
  }
};

const text = (value: unknown, fallback = "") =>
  value == null ? fallback : String(value);
const centsToYuan = (value: unknown) => Number(value ?? 0) / 100;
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

const mapMerchant = (raw: any): Merchant => {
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
    joinedAt: raw.createdAt ? text(raw.createdAt).slice(0, 10) : "已核准",
    logo: firstChar(displayName || "商"),
  };
};

const mapProduct = (
  listing: any,
  detail: any,
  inventory: any,
  merchantName: string,
  index: number,
  sellerType?: SellerType,
  merchantActive = true,
  stockRestricted = false,
): Product => {
  const scene = text(listing.scene, "CLEARANCE").toUpperCase();
  const mode: ProductMode = scene === "WHOLESALE" ? "wholesale" : "clearance";
  const rawTiers = Array.isArray(detail?.tiers) ? detail.tiers : [];
  const tiers = rawTiers.map((tier: any) => ({
    threshold: Number(tier.threshold ?? 1),
    unitPrice: centsToYuan(tier.unitPriceCents),
  }));
  const priceCents =
    mode === "wholesale"
      ? (rawTiers[rawTiers.length - 1]?.unitPriceCents ??
        rawTiers[0]?.unitPriceCents)
      : detail?.unitOrLotPriceCents;
  const saleMode =
    mode === "clearance"
      ? (text(detail?.saleMode, "PIECE") as "PIECE" | "TAKE_ALL")
      : undefined;
  const fallbackOnHand =
    saleMode === "TAKE_ALL"
      ? 1
      : Number(detail?.assets?.[0]?.quantity ?? 0);
  const onHand = stockRestricted
    ? 0
    : inventory != null
      ? Number(inventory.onHand ?? 0)
      : fallbackOnHand;
  const reserved = stockRestricted ? 0 : Number(inventory?.reserved ?? 0);
  const specs = detail?.specs && typeof detail.specs === "object"
    ? Object.entries(detail.specs)
        .map(([key, value]) => `${key}：${text(value)}`)
        .join(" · ")
    : "";
  const rawImages =
    mode === "wholesale" ? detail?.images : detail?.disclosure?.images;
  const firstImage =
    Array.isArray(rawImages) && rawImages.length > 0 ? text(rawImages[0]) : "";
  const listingId = text(listing.id);
  const isPublished = text(listing.state) === "PUBLISHED" && merchantActive;
  const notExpired =
    mode === "wholesale" ||
    !detail?.expiresAt ||
    new Date(String(detail.expiresAt)).getTime() > Date.now();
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
        ? text(detail?.disclosure?.condition, "待补充成色")
        : undefined,
    saleMode,
    minOrderQty:
      mode === "wholesale" ? Number(detail?.minOrderQty ?? 0) : undefined,
    purchaseStep:
      mode === "wholesale" ? Number(detail?.purchaseStep ?? 0) : undefined,
    skuCount: mode === "wholesale" ? 1 : undefined,
    skuCode: mode === "wholesale" ? text(detail?.skuCode, "") : undefined,
    specs: mode === "wholesale" ? specs : undefined,
    unit: mode === "wholesale" ? text(detail?.unit, "件") : undefined,
    tiers: mode === "wholesale" ? tiers : undefined,
    quoteStatus:
      text(listing.state) === "SUSPENDED" ||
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
      mode === "wholesale" ? text(detail?.description) || undefined : undefined,
    images: Array.isArray(rawImages)
      ? rawImages.map((img: unknown) => text(img)).filter(Boolean)
      : undefined,
    assets:
      mode === "clearance" && Array.isArray(detail?.assets)
        ? detail.assets.map((asset: any) => ({
            assetRef: text(asset?.assetRef) || undefined,
            name: text(asset?.name, "清仓物资"),
            quantity: Number(asset?.quantity ?? 0),
            unit: text(asset?.unit, "件"),
          }))
        : undefined,
    defects:
      mode === "clearance"
        ? text(detail?.disclosure?.defects) || undefined
        : undefined,
    publicLocation:
      mode === "clearance"
        ? text(detail?.disclosure?.publicLocation) || undefined
        : undefined,
    handoverTerms:
      mode === "clearance"
        ? text(detail?.disclosure?.handoverTerms) || undefined
        : undefined,
    expiresAt:
      mode === "clearance" && detail?.expiresAt
        ? formatShanghaiDateTime(text(detail.expiresAt))
        : undefined,
    reason: text(listing.reviewReason, "") || undefined,
    conditionReviewRequired: listing._conditionReviewRequired === true,
  };
};

const mapOrder = (raw: any, merchantNames: Map<string, string>): Order => {
  const state = text(raw.state);
  const scene = text(raw.scene, "WHOLESALE");
  const lines = Array.isArray(raw.lines) ? raw.lines : [];
  const shipped = raw.shipped && typeof raw.shipped === "object" ? raw.shipped : {};
  const received =
    raw.received && typeof raw.received === "object" ? raw.received : {};
  const orderLines = lines.map((line: any) => {
    const lineImg = extractSnapshotFirstImage(scene, line.disclosureSnapshot);
    return {
      id: text(line.lineId, line.id),
      listingId: text(line.listingId),
      stockId: text(line.stockId),
      title: text(line.title, "订单商品"),
      quantity: Number(line.quantity ?? 0),
      fulfillmentMode: line.fulfillmentMode,
      unshippedRefundedQty: Number(raw.refundBudget?.unshippedRefundedQty?.[text(line.lineId)] ?? 0),
      frozenUnshippedQty: Number(raw.refundBudget?.frozenUnshippedQty?.[text(line.lineId)] ?? 0),
      shipped: Number(shipped[text(line.lineId)] ?? 0),
      received: Number(received[text(line.lineId)] ?? 0),
      amount: centsToYuan(line.goodsCents),
      evidenceId: lineImg || undefined,
    };
  });
  const totalQuantity = orderLines.reduce(
    (sum: number, line: { quantity: number; unshippedRefundedQty: number }) => sum + line.quantity - line.unshippedRefundedQty,
    0,
  );
  const shippedQuantity = orderLines.reduce(
    (sum: number, line: { shipped: number }) => sum + line.shipped,
    0,
  );
  const paymentState = text(raw.paymentState);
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
  const receiver = text(raw.delivery?.receiver, "");
  const phone = text(raw.delivery?.phone, "");
  const isPickup = text(raw.delivery?.method) === "PICKUP";
  const pickupPointName = text(raw.delivery?.pickupPointName, "");
  const firstEvidenceId =
    orderLines.find((line: { evidenceId?: string }) => Boolean(line.evidenceId))
      ?.evidenceId ?? "";
  const orderId = text(raw.id);
  const cachedThumb =
    firstEvidenceId && orderId
      ? orderMediaCache.get(`${orderId}:${firstEvidenceId}`)
      : undefined;
  if (cachedThumb && orderLines[0] && !orderLines[0].imageUrl) {
    orderLines[0].imageUrl = cachedThumb;
  }
  return {
    id: orderId,
    buyer: formatBuyerContact(receiver, phone, "采购客户"),
    buyerId: text(raw.ownerId),
    merchant:
      merchantNames.get(text(raw.merchantId)) ?? "入驻商家",
    merchantId: text(raw.merchantId),
    mode: scene === "WHOLESALE" ? "wholesale" : "clearance",
    item:
      orderLines
        .map((line: { title: string; quantity: number }) =>
          `${line.title} × ${line.quantity}`,
        )
        .join("、") || "订单商品",
    amount: centsToYuan(raw.totalCents),
    status,
    createdAt: raw.createdAt ? formatShanghaiDateTime(text(raw.createdAt)) : "—",
    delivery: isPickup ? "自提" : "物流",
    state,
    paymentState,
    version: Number(raw.version ?? 0),
    imageUrl: cachedThumb,
    evidenceId: firstEvidenceId || undefined,
    lines: orderLines,
    deliveryInfo: {
      receiver: receiver || "—",
      phone: phone || "—",
      address: text(raw.delivery?.address, isPickup ? "门店自提" : "—"),
      pickupPointId: text(raw.delivery?.pickupPointId, ""),
      pickupPointName,
      pickupPointPhone: text(raw.delivery?.pickupPointPhone, ""),
      pickupPointHours: text(raw.delivery?.pickupPointHours, ""),
    },
    warehouse: isPickup
      ? pickupPointName || "门店自提"
      : text(raw.warehouse, "中心仓"),
    expiresAt: text(raw.expiresAt, ""),
  };
};

const mapQuote = (raw: any, lot?: any): Quote => {
  const resolvedLot = lot ?? raw?._lot;
  const quantity = Number(raw.quantity ?? 0);
  const ownerId = text(raw.ownerId);
  const enrichedTitle = text(raw?._lotTitle).trim();
  const enrichedUnit = text(raw?._lotUnit).trim();
  return {
    id: text(raw.id),
    buyer: ownerId ? `采购商 #${shortCode(ownerId, 6)}` : "采购客户",
    buyerId: ownerId,
    product:
      enrichedTitle || text(resolvedLot?.title, "清仓商品批次"),
    quantity,
    target:
      quantity > 0 ? centsToYuan(raw.goodsTotalCents) / quantity : 0,
    status:
      raw.state === "REQUESTED"
        ? "待回复"
        : raw.state === "ISSUED"
          ? "已报价"
          : raw.state === "ACCEPTED" || raw.state === "CONSUMED"
            ? "已接受"
            : "已过期",
    expires: raw.expiresAt ? formatShanghaiDateTime(text(raw.expiresAt)) : "—",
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

const allocationTotalCents = (allocation: any): number => {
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

const mapAfterSales = (raw: any, order?: any): AfterSalesItem => {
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
    ? raw.timeline.map((entry: any) => ({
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
          (line: any) =>
            `${text(line.title, "订单商品")} × ${Number(line.quantity ?? 0)}`,
        )
        .join("、") || "订单商品",
    reason: text(raw.reason, "售后申请"),
    status,
    time: raw.createdAt ? formatShanghaiDateTime(text(raw.createdAt)) : "—",
    rawState: state,
    legacyRestockLines: raw.legacyRestockSource === true && resolvedOrder?.scene === "CLEARANCE"
      ? lines.filter((line: any) => Number(raw.allocation?.quantities?.[line.lineId]) > 0)
          .map((line: any) => ({ id: text(line.lineId), title: text(line.title),
            quantity: Number(raw.allocation.quantities[line.lineId]) }))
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

const mapAuditLogItem = (item: any): AuditLogItem => ({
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
  hasSession: () => Boolean(readActiveSessionToken()),
  clearSession: () => {
    clearActiveSessionToken();
  },
  async login(login: string, password: string): Promise<LiveSession> {
    const result = await request<LiveSession>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ login, password }),
    });
    setActiveSessionToken(result.token);
    return result;
  },
  async register(login: string, password: string): Promise<LiveSession> {
    const result = await request<LiveSession>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ login, password }),
    });
    setActiveSessionToken(result.token);
    return result;
  },
  async logout() {
    if (readActiveSessionToken())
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
    const sessionSnap = snapshotSession();
    if (sessionSnap.token) headers.set("Authorization", `Bearer ${sessionSnap.token}`);
    const response = await fetch(`${configuredBase}/api/health`, { headers });
    if (response.status === 503) {
      const body = await response.clone().json().catch(() => null);
      if (body?.data && typeof body.data.status === "string") {
        return body.data as HealthStatus;
      }
    }
    return unwrap<HealthStatus>(response, sessionSnap);
  },
  async query<T = any>(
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
    return request<Page<T>>(`/api/query?${params.toString()}`);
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
  async resource<T = any>(kind: string, id: string): Promise<T> {
    return request<T>(`/api/resources/${kind}/${encodeURIComponent(id)}`);
  },
  async loadShop(merchantId: string): Promise<ShopInfo | null> {
    return request<ShopInfo>(
      `/api/shops/${encodeURIComponent(merchantId)}`,
    ).catch(() => null);
  },
  async loadCategories(scene?: string): Promise<CategoryOption[]> {
    const query = scene ? `?scene=${encodeURIComponent(scene)}` : "";
    return request<CategoryOption[]>(`/api/categories${query}`);
  },
  publicMediaUrl(listingId: string, evidenceId: string): string {
    return `${configuredBase}/api/media/${encodeURIComponent(listingId)}/${encodeURIComponent(evidenceId)}`;
  },
  getCachedEvidenceUrl(evidenceId?: string | null): string | undefined {
    return evidenceId ? evidenceUrlCache.get(evidenceId) : undefined;
  },
  cacheEvidenceUrl(evidenceId: string, objectUrl: string) {
    if (evidenceId && objectUrl) {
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
    const reqToken = readActiveSessionToken();
    const task = (async () => {
      const headers = new Headers();
      if (reqToken) headers.set("Authorization", `Bearer ${reqToken}`);
      try {
        const response = await fetch(
          `${configuredBase}/api/order-media/${encodeURIComponent(orderId)}/${encodeURIComponent(evidenceId)}`,
          { headers, credentials: "include" },
        );
        if (!response.ok) return undefined;
        const blob = await response.blob();
        if (readActiveSessionToken() !== reqToken) return undefined;
        const url = URL.createObjectURL(blob);
        putBoundedBlobCache(orderMediaCache, cacheKey, url);
        return url;
      } catch {
        return undefined;
      } finally {
        orderMediaInflight.delete(cacheKey);
      }
    })();
    orderMediaInflight.set(cacheKey, task);
    return task;
  },
  async loadMerchantsPage(
    scope: "platform" | "merchant" = "platform",
    merchantId?: string,
    options?: { cursor?: string },
  ): Promise<Page<Merchant>> {
    const page = await this.query<any>(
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
    const page = await this.query<any>(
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
          this.resource(kind, targetId).catch(() => undefined),
          canReadInventory
            ? this.resource("inventory", stockId).catch(() => undefined)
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
    const page = await this.query<any>(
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
    const raw = await this.resource<any>("orders", orderId);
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
    const page = await this.query<any>(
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
        const lot = await this.resource<any>("lots", text(row.lotId)).catch(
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
    const page = await this.query<any>(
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
        const order = await this.resource<any>(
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
    if (purpose === "PRODUCT" && mediaType.startsWith("image/") && uploaded?.id) {
      putBoundedBlobCache(evidenceUrlCache, uploaded.id, URL.createObjectURL(file));
    }
    return uploaded;
  },
  async createClearance(payload: CommandPayloads["clearance.create"]) {
    return command("clearance.create", payload);
  },
  async createWholesale(payload: CommandPayloads["wholesale.create"]) {
    return command("wholesale.create", payload);
  },
  async updateProductStatus(product: Product, status: ProductStatus) {
    if (!liveMode) return { ...product, status };
    if (!product.listingId) throw new Error("商品缺少审核标识，请刷新后重试");
    if (status === "PUBLISHED")
      await command("listing.review", {
        listingId: product.listingId,
        approve: true,
        expectedContentVersion: product.contentVersion ?? 0,
        reason: product.conditionReviewRequired ? "已核实本批次找回件的实物成色和披露" : "工作台审核通过",
      });
    else if (status === "SUSPENDED")
      await command("listing.suspend", {
        listingId: product.listingId,
        reason: "工作台下架",
      });
    else throw new Error("当前页面只允许审核通过或下架");
    const nextImageUrl =
      status === "PUBLISHED" && product.evidenceId && product.listingId
        ? `${configuredBase}/api/media/${encodeURIComponent(product.listingId)}/${encodeURIComponent(product.evidenceId)}`
        : product.imageUrl;
    return { ...product, status, imageUrl: nextImageUrl };
  },
  async repriceWholesale(
    product: Product,
    payload: {
      minOrderQty: number;
      purchaseStep: number;
      tiers: Array<{ threshold: number; unitPrice: number }>;
    },
  ): Promise<Product> {
    if (!liveMode) {
      return {
        ...product,
        minOrderQty: payload.minOrderQty,
        purchaseStep: payload.purchaseStep,
        tiers: payload.tiers,
        price: payload.tiers[payload.tiers.length - 1]?.unitPrice ?? product.price,
        status: "PENDING_REVIEW",
        updatedAt: "刚刚",
      };
    }
    const offerId = product.offerId ?? product.id;
    const tiers = payload.tiers.map((tier) => ({
      threshold: tier.threshold,
      unitPriceCents: Math.round(tier.unitPrice * 100),
    }));
    const result = await command<"wholesale.reprice", any>("wholesale.reprice", {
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
      tiers: payload.tiers,
      price: payload.tiers[payload.tiers.length - 1]?.unitPrice ?? product.price,
      status: "PENDING_REVIEW",
      updatedAt: "刚刚",
      reason: "价规变更重新审核",
    };
  },
  async issueQuote(
    quote: Quote,
    payload: { unitPrice: number; expiresAt: string },
  ): Promise<Quote> {
    if (!liveMode) {
      return {
        ...quote,
        target: payload.unitPrice,
        expires: formatShanghaiDateTime(payload.expiresAt),
        status: "已报价",
        version: (quote.version ?? 0) + 1,
      };
    }
    if (!quote.lotId) throw new Error("询价单缺少清仓批次标识");
    await command("quotation.issue", {
      quotationId: quote.id,
      goodsCents: Math.round(payload.unitPrice * quote.quantity * 100),
      expiresAt: payload.expiresAt,
    });
    return {
      ...quote,
      target: payload.unitPrice,
      expires: formatShanghaiDateTime(payload.expiresAt),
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
        status:
          shipped >= total
            ? "已发货"
            : shipped > 0
              ? "部分发货"
              : order.status,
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
      status:
        shipped >= total
          ? "已发货"
          : shipped > 0
            ? "部分发货"
            : order.status,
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
    const raw = await command<"merchant.review", any>(
      "merchant.review",
      payload,
    );
    return mapMerchant(raw);
  },
  async changeMerchantSellerType(
    payload: CommandPayloads["merchant.sellerType"],
  ): Promise<Merchant> {
    const raw = await command<"merchant.sellerType", any>(
      "merchant.sellerType",
      payload,
    );
    return mapMerchant(raw);
  },
  async suspendMerchant(
    payload: CommandPayloads["merchant.suspend"],
  ): Promise<Merchant> {
    const raw = await command<"merchant.suspend", any>(
      "merchant.suspend",
      payload,
    );
    return mapMerchant(raw);
  },
  async restoreMerchant(
    payload: CommandPayloads["merchant.restore"],
  ): Promise<Merchant> {
    const raw = await command<"merchant.restore", any>(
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
      this.query<any>("categories", "platform").catch(() => ({
        items: [] as any[],
      })),
    ]);
    const byCode = new Map<string, CategoryOption>();
    for (const item of publicItems) {
      byCode.set(item.code, {
        code: item.code,
        name: item.name,
        parentCode: item.parentCode ?? "",
        scenes: Array.isArray(item.scenes) ? item.scenes : ["CLEARANCE", "WHOLESALE"],
        sortOrder: Number((item as any).sortOrder ?? 10),
        enabled: item.enabled !== false,
        version: Number((item as any).version ?? 0),
      });
    }
    for (const raw of persistedPage.items) {
      const code = text(raw.code);
      if (!code) continue;
      byCode.set(code, {
        code,
        name: text(raw.name, code),
        parentCode: text(raw.parentCode, ""),
        scenes: Array.isArray(raw.scenes) ? raw.scenes : [],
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
    const raw = await command<"category.save", any>("category.save", payload);
    return {
      code: text(raw.code, payload.code),
      name: text(raw.name, payload.name),
      parentCode: text(raw.parentCode, payload.parentCode),
      scenes: Array.isArray(raw.scenes) ? raw.scenes : payload.scenes,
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
    const fingerprint = `wechat.refundAbnormalResolve:${serialized}`;
    const idempotencyKey =
      pendingCommandKeys.get(fingerprint) ?? generateIdemKey();
    pendingCommandKeys.set(fingerprint, idempotencyKey);
    try {
      const result = await request<PlatformRefundItem>(
        "/api/wechat/refund-abnormal-resolve",
        {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
          body: serialized,
        },
      );
      pendingCommandKeys.delete(fingerprint);
      return result;
    } catch (err) {
      const status = (err as { status?: number } | undefined)?.status;
      if (typeof status === "number" && status >= 400 && status < 500) {
        pendingCommandKeys.delete(fingerprint);
      }
      throw err;
    }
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
    const headers = new Headers();
    const activeToken = readActiveSessionToken();
    if (activeToken) headers.set("Authorization", `Bearer ${activeToken}`);
    const response = await fetch(
      `${configuredBase}/api/evidence/${encodeURIComponent(evidenceId)}`,
      { headers, credentials: "include" },
    );
    if (!response.ok) {
      throw new Error(`凭证文件加载失败（${response.status}）`);
    }
    const blob = await response.blob();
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
    const activeToken = readActiveSessionToken();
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
    link.download = `supplier-reconciliation-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  async loadShipmentTracking(shipmentId: string): Promise<any> {
    return request<any>(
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
    const raw = await command<"inventory.adjust", any>("inventory.adjust", {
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
  async loadFinanceViewPage<T = any>(
    view:
      | "payments"
      | "vouchers"
      | "refunds"
      | "reconciliation"
      | "invoices"
      | "wechatShipping",
    options?: { cursor?: string; state?: string; orderId?: string },
  ): Promise<Page<T>> {
    const page = await this.query<T>(
      view,
      "platform",
      undefined,
      options?.state,
      undefined,
      { cursor: options?.cursor, orderId: options?.orderId },
    );
    return { items: page.items, nextCursor: page.nextCursor ?? null };
  },
  async loadAuditLogsPage(cursor?: string): Promise<Page<AuditLogItem>> {
    const page = await this.query<any>(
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
