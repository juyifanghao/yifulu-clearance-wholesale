import { api, registerSessionResetListener } from "../../services/api";
import {
  expireSessionIfCurrent,
  readActiveSessionToken,
  snapshotSession,
} from "../../services/sessionGuard";
import type { CategoryOption, HealthStatus } from "../../types";
import type { CommandName, CommandPayloads } from "../../generated/contracts";
import type {
  BuyerAfterSales,
  BuyerAppointment,
  BuyerOrder,
  BuyerPayment,
  BuyerQuote,
  BuyerShipment,
  BuyerVoucher,
  CartView,
  CatalogDetail,
  CatalogItem,
  CheckoutQuoteView,
  InvoiceProfileItem,
  InvoiceRequestItem,
  ShopDetail,
  TrackingResultView,
} from "./storefrontTypes";
import { catalogImageIds } from "./storefrontFormat";

const configuredBase = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? ""
).replace(/\/$/, "");

function readStoredSessionToken(): string {
  return readActiveSessionToken();
}

const BUYER_ERROR_MESSAGES: Record<string, string> = {
  UNAUTHORIZED: "请先登录账号后再继续操作",
  FORBIDDEN: "当前账号暂无执行该操作的权限",
  INVALID_CREDENTIALS: "账号或密码不正确，请核对后重试",
  LOGIN_ALREADY_EXISTS: "该账号已被注册，请直接登录或更换用户名",
  RESERVED_LOGIN: "该账号名为系统保留名称，请更换其他用户名注册",
  INVALID_LOGIN: "用户名需为 3~80 位字母、数字或下划线",
  PASSWORD_TOO_SHORT: "为了账号安全，密码长度至少需要 12 位",
  INVALID_CONFIRMATION: "请在确认框中输入大写 DELETE 后再确认注销账号",
  ACCOUNT_HAS_ACTIVE_OBLIGATIONS: "当前账号存在未完结的订单、售后退款或开票申请，请全部完结后再申请注销",
  MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE: "当前账号关联了经营中的店铺或代发供应商，请先由管理员解绑后再注销",
  LAST_ADMIN_CANNOT_BE_REMOVED: "平台至少须保留一名有效管理员账号，无法直接注销",
  SCENE_NOT_ENABLED: "当前板块暂未开放交易",
  SELLER_TYPE_NOT_ENABLED: "当前卖家类型暂未开放交易",
  RATE_LIMITED: "操作过于频繁，请稍候几秒再试",
  DUPLICATE_KEY: "请求正在处理或已提交，请勿重复操作",
  HISTORICAL_SHIPMENT_REVIEW_REQUIRED: "该商品的历史退款包裹待运营核实",
  HISTORICAL_REFUND_SOURCE_REQUIRED: "本次数量涉及待核实的历史退款，请刷新后按可签收数量办理。",
  HISTORICAL_REFUND_TARGET_UNRESOLVED: "原售后的履约归属仍待核实，请联系运营。",
  REFUND_SHIPMENT_REQUIRED: "请选择本次退款对应的在途包裹",
  AFTERSALES_POOL_REQUIRED: "请选择退款对应的已签收或未签收商品",
  IDEMPOTENCY_CONFLICT: "操作提交冲突，请刷新后重试",
  VERSION_CONFLICT: "数据刚刚更新，已自动同步最新状态，请重试",
  INVALID_CART_BATCH: "批量加购商品明细有误或超出单次 100 款上限，请分批操作",
  INVALID_CART_MUTATION: "进货单商品数量变更指令无效，请刷新页面后重试",
  BELOW_MINIMUM: "采购数量未达到最低起批量，请增加数量后再试",
  INVALID_PURCHASE_STEP: "采购数量需按加购倍数的整数倍增减",
  MIXED_THRESHOLD_NOT_MET: "尚未达到该店铺同店混批门槛，请继续凑单",
  OUT_OF_STOCK: "当前商品可售现货不足，请调低数量或刷新库存",
  CLEARANCE_DIRECT_BUY_ONLY: "清仓商品仅支持立即订购，不可加入批发进货单",
  ONE_MERCHANT_PER_ORDER: "单笔订单仅限结算同一家店铺的商品，请分店铺提交",
  ONE_SCENE_PER_ORDER: "批发商品与清仓商品需分开提交订单",
  ONE_CLEARANCE_LOT_PER_ORDER: "清仓批次需按单批独立下单结算",
  DELIVERY_NOT_SUPPORTED: "该商品暂不支持所选交付方式，请切换配送或自提",
  PICKUP_POINT_REQUIRED: "请选择一家到店自提直营门店",
  PICKUP_POINT_NOT_FOUND: "所选自提门店不存在或已下线，请重新选择",
  PICKUP_POINT_DISABLED: "所选自提门店暂停服务，请切换其他自提门店",
  PICKUP_POINT_MERCHANT_MISMATCH: "自提门店与商品所属店铺不匹配",
  INVALID_RECEIVER: "请填写收货人或提货人姓名",
  INVALID_PHONE: "请填写有效的联系手机或固话号码",
  INVALID_ADDRESS: "请填写详细的收货地址",
  INVALID_DELIVERY: "请完善收货或门店自提信息",
  CHECKOUT_QUOTE_EXPIRED: "结算锁价已超时，系统已自动刷新最新价格，请重新提交",
  CHECKOUT_CHANGED_REPREVIEW: "商品库存或价格刚刚更新，请确认最新金额后重新提交",
  LISTING_EXPIRED: "该清仓批次已超过截止时间，暂不可下单",
  INVALID_APPOINTMENT_TIME: "预约看货时间需晚于当前时间且在清仓截止日期之前",
  APPOINTMENT_ALREADY_REPLIED: "商家已回复该看货预约，可在预约记录查看",
  MERCHANT_NOT_ACTIVE: "该店铺当前暂停接单，请选购其他店铺好货",
  CATEGORY_NOT_ALLOWED: "该商品类目当前暂未开放交易",
  SUPPLIER_DISABLED: "该商品供货渠道暂停服务，暂不可购买",
  QUOTE_BELOW_MIN_UNIT_PRICE: "议价总金额折算单价不能低于 0.01 元",
  CONTENT_VERSION_CONFLICT: "商品信息已更新，请刷新页面后重试",
  ORDER_NOT_PAYABLE: "该订单当前状态无需重复付款",
  ORDER_ALREADY_PAID: "该订单已完成支付，无需重复付款",
  ORDER_NOT_PAID: "订单尚未完成支付，暂不可执行此操作",
  ORDER_NOT_CANCELLABLE: "当前订单状态已不可取消",
  PAYMENT_ALREADY_CONFIRMED: "该笔款项已确认到账",
  WECHAT_PAY_NOT_CONFIGURED: "当前环境尚未开启微信支付收款通道",
  BANK_CHANNEL_DISABLED: "当前环境尚未开启对公转账通道",
  BANK_SELF_OPERATED_ONLY: "对公银行转账仅限易富路自营订单使用，第三方商家订单请使用在线支付",
  REFUND_CANCEL_STATE_CONFLICT: "当前退款单状态不支持取消（仅待执行或微信已确认关闭的零出金退款可取消）",
  PICKUP_CODE_UNAVAILABLE: "此包裹当前无法取码，请刷新提货状态",
  LEGACY_FULFILLMENT_REVIEW_REQUIRED: "此清仓订单正在人工核实库存，暂不能交付",
  LEGACY_STOCK_REVIEW_REQUIRED: "此清仓批次正在盘点，暂停售卖",
  AFTERSALES_BLOCKS_HANDOVER: "订单售后处理中，暂不能提货",
  PICKUP_HAS_NO_TRACKING: "门店自提订单凭自提码当面交接，无需快递运单",
  LOGISTICS_TRACKING_NOT_CONFIGURED: "包裹已由快递承运发出，请凭运单号核查配送进度",
  INVOICE_SELF_OPERATED_ONLY: "仅易富路自营订单支持在线申请电子发票，商家订单请联系店铺开具",
  INVOICE_ALREADY_EXISTS: "该订单已存在有效开票记录，请刷新查看最新状态",
  INVOICE_AMOUNT_INVALID: "当前订单无可开票金额",
  RED_FLUSH_INVOICE_NO_DUPLICATE: "红冲发票号码不能与原蓝字发票号码重复",
  INVALID_QUOTE_STATE: "当前议价单状态不支持此操作",
  REFUND_IN_PROGRESS_BLOCKS_INVOICE: "订单存在处理中的退款单，待退款完结后即可申请开票",
  INVALID_INVOICE_TYPE: "请选择发票类型（普通发票或增值税专用发票）",
  INVALID_INVOICE_BUYER_KIND: "请选择抬头类型（企业单位或个人）",
  SPECIAL_INVOICE_REQUIRES_ENTERPRISE: "增值税专用发票仅支持企业单位抬头",
  SPECIAL_INVOICE_FIELDS_REQUIRED: "申请专用发票需完整填写开户行、银行账号、注册地址及注册电话",
  INVALID_INVOICE_TITLE: "请填写有效的发票抬头名称",
  INVALID_TAX_ID: "请填写 15~20 位纳税人识别号（统一社会信用代码）",
  INVALID_INVOICE_EMAIL: "请填写格式正确的收票电子邮箱",
  EVIDENCE_REQUIRED: "请上传清晰的现场问题实拍照片（最多 8 张）",
  WRONG_EVIDENCE_PURPOSE: "上传凭证用途不匹配，请重新选择图片上传",
  RETURN_QUANTITY_EXCEEDS_RECEIPT: "申请退货数量不能超过已签收的商品数量",
  REFUND_QUANTITY_EXCEEDED: "申请数量超出当前订单剩余可退数量",
  REFUND_AMOUNT_EXCEEDED: "申请退款金额超出订单剩余可退额度",
  NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS:
    "该议价商品存在进行中的售后单，请待当前售后办结或撤回后再发起新申请",
  EMPTY_REFUND: "请至少选择一项需要退款的商品并填写数量",
  FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER: "仅整单未发货且全量退款时可退还运费",
  FREIGHT_ALREADY_REFUNDED: "该订单无待退运费或运费已退还",
  MISSING_AFTERSALES_REASON: "请填写申请退款或售后的具体原因",
  INVALID_AFTERSALES_REASON: "请填写有效的售后原因说明",
  MISSING_DISPUTE_REASON: "请填写申请平台客服介入的补充说明",
  INVALID_DISPUTE_REASON: "请填写有效的申诉说明",
  DISPUTE_WINDOW_EXPIRED: "已超过售后申诉有效期",
  MISSING_CARRIER: "请填写退货快递承运公司",
  MISSING_TRACKING: "请填写退货快递运单号",
  INVALID_TRACKING: "请填写有效的退货运单号",
  AFTERSALES_CANNOT_WITHDRAW: "当前售后单进度已不可撤回",
  AFTERSALES_BLOCKS_NEW_SHIPMENT: "订单正在处理售后服务中",
  INVALID_AFTERSALES_STATE: "当前售后单状态不支持该操作",
  UNIQUE_CLAIM_CONFLICT: "您已提交过相关申请，请勿重复提交",
  NOT_FOUND: "未找到对应商品或单据，可能已下架或变更",
};

const listingImageCache = new Map<string, string>();
const catalogTitleCache = new Map<
  string,
  { title: string; merchantName: string; sellerType?: string }
>();

export function rememberCatalogItems(items: CatalogItem[]): void {
  for (const item of items) {
    const imgs = catalogImageIds(item);
    if (imgs[0]) {
      listingImageCache.set(item.id, imgs[0]);
    }
    catalogTitleCache.set(item.id, {
      title: item.title,
      merchantName: item.merchantName,
      sellerType: item.sellerType,
    });
  }
}

export function getCachedListingImage(listingId: string): string {
  return listingImageCache.get(listingId) ?? "";
}

export function getCachedListingMeta(
  listingId: string,
): { title: string; merchantName: string; sellerType?: string } | undefined {
  return catalogTitleCache.get(listingId);
}

export function mediaUrlOf(listingId: string, imageId: string): string {
  return `${configuredBase}/api/media/${encodeURIComponent(listingId)}/${encodeURIComponent(imageId)}`;
}

export function translateStorefrontError(
  cause: unknown,
  fallback = "操作未能完成，请稍后重试",
): string {
  if (!cause) return fallback;
  const err = cause as { code?: string; message?: string };
  if (err.code && BUYER_ERROR_MESSAGES[err.code]) {
    return BUYER_ERROR_MESSAGES[err.code];
  }
  if (typeof err.message === "string" && err.message.trim().length > 0) {
    const trimmed = err.message.trim();
    if (BUYER_ERROR_MESSAGES[trimmed]) {
      return BUYER_ERROR_MESSAGES[trimmed];
    }
    if (/^[A-Z0-9_]{3,}$/.test(trimmed)) {
      return fallback;
    }
    return trimmed;
  }
  return fallback;
}

async function rawRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const sessionSnap = snapshotSession();
  if (sessionSnap.token) {
    headers.set("Authorization", `Bearer ${sessionSnap.token}`);
  }
  const response = await fetch(`${configuredBase}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) {
      expireSessionIfCurrent(sessionSnap);
    }
    const code = typeof body?.code === "string" ? body.code : "";
    const message =
      (code && BUYER_ERROR_MESSAGES[code]) ||
      (typeof body?.message === "string" && !/^[A-Z0-9_]+$/.test(body.message)
        ? body.message
        : "") ||
      `请求未能完成（状态 ${response.status}）`;
    const error = new Error(message) as Error & { code?: string; status?: number };
    error.code = code;
    error.status = response.status;
    throw error;
  }
  return (body?.data ?? body) as T;
}

const pendingStorefrontCommandKeys = new Map<string, string>();
registerSessionResetListener(() => {
  pendingStorefrontCommandKeys.clear();
});

function generateIdemKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

async function runCommand<N extends CommandName, T = unknown>(
  name: N,
  payload: CommandPayloads[N],
  idempotencyKey?: string,
): Promise<T> {
  const serialized = JSON.stringify(payload);
  const fingerprint = `${name}:${serialized}`;
  const explicitKey = idempotencyKey?.trim();
  const key =
    explicitKey ||
    pendingStorefrontCommandKeys.get(fingerprint) ||
    generateIdemKey();
  if (!explicitKey) {
    if (pendingStorefrontCommandKeys.size > 200) {
      pendingStorefrontCommandKeys.clear();
    }
    pendingStorefrontCommandKeys.set(fingerprint, key);
  }
  try {
    const result = await rawRequest<T>(`/api/commands/${name}`, {
      method: "POST",
      headers: { "Idempotency-Key": key },
      body: serialized,
    });
    if (!explicitKey) {
      pendingStorefrontCommandKeys.delete(fingerprint);
    }
    return result;
  } catch (cause) {
    const status = (cause as { status?: number })?.status;
    if (!explicitKey && typeof status === "number" && status >= 400 && status < 500) {
      pendingStorefrontCommandKeys.delete(fingerprint);
    }
    const wrapped = new Error(translateStorefrontError(cause)) as Error & {
      code?: string;
      status?: number;
    };
    wrapped.code = (cause as { code?: string })?.code;
    wrapped.status = status;
    throw wrapped;
  }
}

export const storefrontApi = {
  hasSession: () => api.hasSession(),
  hasSessionToken: (): boolean =>
    Boolean(api.hasSession() || readStoredSessionToken()),
  runCommand,
  login: (login: string, password: string) => api.login(login, password),
  register: (login: string, password: string) => api.register(login, password),
  logout: () => api.logout(),
  me: () => api.me(),
  health: (): Promise<HealthStatus> => api.health(),
  loadCategories: (scene?: string): Promise<CategoryOption[]> =>
    api.loadCategories(scene),

  async loadCatalogPage(
    params: {
      scene?: string;
      category?: string;
      q?: string;
      merchantId?: string;
      saleMode?: string;
      cursor?: string | null;
      signal?: AbortSignal;
    } = {},
  ): Promise<{ items: CatalogItem[]; nextCursor: string | null }> {
    const qs = new URLSearchParams();
    if (params.scene && params.scene !== "ALL") qs.set("scene", params.scene);
    if (params.category && params.category !== "ALL") {
      qs.set("category", params.category);
    }
    if (params.q && params.q.trim()) qs.set("q", params.q.trim());
    if (params.merchantId) qs.set("merchantId", params.merchantId);
    if (params.saleMode) qs.set("saleMode", params.saleMode);
    if (params.cursor) qs.set("cursor", params.cursor);
    const queryStr = qs.toString();
    const page = await rawRequest<{
      items: CatalogItem[];
      nextCursor?: string | null;
    }>(`/api/catalog${queryStr ? `?${queryStr}` : ""}`, {
      signal: params.signal,
    });
    const items = Array.isArray(page?.items) ? page.items : [];
    rememberCatalogItems(items);
    return {
      items,
      nextCursor: page?.nextCursor ? String(page.nextCursor) : null,
    };
  },

  async loadCatalog(
    params: {
      scene?: string;
      category?: string;
      q?: string;
      merchantId?: string;
      saleMode?: string;
      signal?: AbortSignal;
    } = {},
  ): Promise<CatalogItem[]> {
    const page = await this.loadCatalogPage(params);
    return page.items;
  },

  async loadCatalogDetail(listingId: string): Promise<CatalogDetail> {
    const detail = await rawRequest<CatalogDetail>(
      `/api/catalog/${encodeURIComponent(listingId)}`,
    );
    rememberCatalogItems([detail]);
    return detail;
  },

  async ensureListingImages(listingIds: string[]): Promise<Record<string, string>> {
    const missing = Array.from(new Set(listingIds)).filter(
      (id) => id && !listingImageCache.has(id),
    );
    if (missing.length > 0) {
      await Promise.allSettled(missing.map((id) => this.loadCatalogDetail(id)));
    }
    const map: Record<string, string> = {};
    for (const id of listingIds) {
      const cached = listingImageCache.get(id);
      if (cached) map[id] = cached;
    }
    return map;
  },

  async loadShop(merchantId: string): Promise<ShopDetail> {
    return rawRequest<ShopDetail>(`/api/shops/${encodeURIComponent(merchantId)}`);
  },

  async loadCart(): Promise<CartView> {
    return rawRequest<CartView>("/api/cart");
  },

  async changeCart(
    payload: CommandPayloads["cart.change"],
    idempotencyKey?: string,
  ): Promise<CartView> {
    await runCommand("cart.change", payload, idempotencyKey);
    return this.loadCart();
  },

  async changeCartBatch(
    mutations: Array<{
      listingId: string;
      quantity?: number | null;
      delta?: number | null;
      selected?: boolean | null;
    }>,
    expectedVersion?: number | null,
    idempotencyKey?: string,
  ): Promise<CartView> {
    if (mutations.length === 0) {
      return this.loadCart();
    }
    await runCommand(
      "cart.batchChange",
      {
        expectedVersion:
          typeof expectedVersion === "number" ? expectedVersion : null,
        items: mutations.map((m) => ({
          listingId: m.listingId,
          ...(typeof m.delta === "number"
            ? { delta: m.delta }
            : { quantity: m.quantity ?? 0 }),
          ...(m.selected !== undefined ? { selected: m.selected } : {}),
        })),
      },
      idempotencyKey,
    );
    return this.loadCart();
  },

  async addItemsToCart(
    entries: Array<{ listingId: string; quantity: number }>,
    idempotencyKey?: string,
  ): Promise<CartView> {
    const validEntries = entries.filter((entry) => entry.quantity > 0);
    if (validEntries.length === 0) {
      return this.loadCart();
    }
    await runCommand(
      "cart.batchChange",
      {
        items: validEntries.map((entry) => ({
          listingId: entry.listingId,
          delta: entry.quantity,
          selected: true,
        })),
      },
      idempotencyKey,
    );
    return this.loadCart();
  },

  async previewCheckout(
    payload: CommandPayloads["checkout.preview"],
    idempotencyKey?: string,
  ): Promise<CheckoutQuoteView> {
    return runCommand<"checkout.preview", CheckoutQuoteView>(
      "checkout.preview",
      payload,
      idempotencyKey,
    );
  },

  async placeOrder(
    checkoutQuoteId: string,
    idempotencyKey?: string,
  ): Promise<BuyerOrder> {
    return runCommand<"order.place", BuyerOrder>(
      "order.place",
      {
        checkoutQuoteId,
      },
      idempotencyKey,
    );
  },

  async createPayment(
    orderId: string,
    channel: "WECHAT" | "BANK",
    idempotencyKey?: string,
  ): Promise<BuyerPayment> {
    return runCommand<"payment.create", BuyerPayment>(
      "payment.create",
      {
        orderId,
        channel,
      },
      idempotencyKey,
    );
  },

  async queryWechatPayment(paymentId: string): Promise<void> {
    await rawRequest("/api/wechat/query", {
      method: "POST",
      body: JSON.stringify({ paymentId }),
    });
  },

  async payBySimulatedWechat(
    orderId: string,
    existingPayment?: BuyerPayment | null,
  ): Promise<void> {
    const payment =
      existingPayment && existingPayment.channel === "WECHAT"
        ? existingPayment
        : await this.createPayment(orderId, "WECHAT");
    if (payment.state !== "SUCCEEDED") {
      await rawRequest("/api/wechat/prepay", {
        method: "POST",
        body: JSON.stringify({ paymentId: payment.id }),
      });
    }
    await rawRequest("/api/wechat/simulator/pay", {
      method: "POST",
      body: JSON.stringify({ paymentId: payment.id, outcome: "SUCCESS" }),
    });
  },

  async submitBankVoucher(
    orderId: string,
    file: File,
    payerNote: string,
    existingPayment?: BuyerPayment | null,
  ): Promise<void> {
    const payment =
      existingPayment && existingPayment.channel === "BANK"
        ? existingPayment
        : await this.createPayment(orderId, "BANK");
    const uploaded = await api.uploadEvidence(file, "PAYMENT");
    await runCommand("payment.voucher", {
      paymentId: payment.id,
      evidenceIds: [uploaded.id],
      payerNote: payerNote.trim() || "采购方已汇款并提交回单凭证",
    });
  },

  async cancelOrder(orderId: string): Promise<BuyerOrder> {
    return runCommand<"order.cancel", BuyerOrder>("order.cancel", {
      orderId,
    });
  },

  async receiveShipment(
    shipmentId: string,
    cumulative: Record<string, number>,
  ): Promise<BuyerShipment> {
    return runCommand<"shipment.receive", BuyerShipment>(
      "shipment.receive",
      {
        shipmentId,
        cumulative,
      },
    );
  },

  async requestQuotation(
    lotId: string,
    quantity: number,
    message: string,
  ): Promise<BuyerQuote> {
    return runCommand<"quotation.request", BuyerQuote>(
      "quotation.request",
      {
        lotId,
        quantity,
        message,
      },
    );
  },

  async acceptQuotation(quotationId: string): Promise<BuyerQuote> {
    return runCommand<"quotation.accept", BuyerQuote>("quotation.accept", {
      quotationId,
    });
  },

  async withdrawQuote(
    quotationId: string,
    idempotencyKey?: string,
  ): Promise<BuyerQuote> {
    return runCommand<"quotation.withdraw", BuyerQuote>(
      "quotation.withdraw",
      { quotationId },
      idempotencyKey,
    );
  },

  async requestAppointment(
    lotId: string,
    requestedAt: string,
    message: string,
  ): Promise<BuyerAppointment> {
    return runCommand<"appointment.request", BuyerAppointment>(
      "appointment.request",
      {
        lotId,
        requestedAt,
        message,
      },
    );
  },

  async cancelAppointment(
    appointmentId: string,
    idempotencyKey?: string,
  ): Promise<BuyerAppointment> {
    return runCommand<"appointment.cancel", BuyerAppointment>(
      "appointment.cancel",
      { appointmentId },
      idempotencyKey,
    );
  },

  async openAfterSales(
    payload: CommandPayloads["aftersales.open"],
  ): Promise<BuyerAfterSales> {
    return runCommand<"aftersales.open", BuyerAfterSales>(
      "aftersales.open",
      payload,
    );
  },

  async returnAfterSales(
    afterSalesId: string,
    carrier: string,
    trackingNo: string,
  ): Promise<BuyerAfterSales> {
    return runCommand<"aftersales.return", BuyerAfterSales>(
      "aftersales.return",
      {
        afterSalesId,
        carrier,
        trackingNo,
      },
    );
  },

  async disputeAfterSales(
    afterSalesId: string,
    reason: string,
  ): Promise<BuyerAfterSales> {
    return runCommand<"aftersales.dispute", BuyerAfterSales>(
      "aftersales.dispute",
      {
        afterSalesId,
        reason,
      },
    );
  },

  async withdrawAfterSales(afterSalesId: string): Promise<BuyerAfterSales> {
    return runCommand<"aftersales.withdraw", BuyerAfterSales>(
      "aftersales.withdraw",
      {
        afterSalesId,
      },
    );
  },

  async saveInvoiceProfile(
    payload: CommandPayloads["invoice.profileSave"],
  ): Promise<InvoiceProfileItem> {
    return runCommand<"invoice.profileSave", InvoiceProfileItem>(
      "invoice.profileSave",
      payload,
    );
  },

  async deleteInvoiceProfile(profileId: string): Promise<InvoiceProfileItem> {
    return runCommand<"invoice.profileDelete", InvoiceProfileItem>(
      "invoice.profileDelete",
      { profileId },
    );
  },

  async requestInvoice(
    payload: CommandPayloads["invoice.request"],
  ): Promise<InvoiceRequestItem> {
    return runCommand<"invoice.request", InvoiceRequestItem>(
      "invoice.request",
      payload,
    );
  },

  async uploadBuyerEvidence(
    file: File,
    purpose: string,
  ): Promise<{ id: string }> {
    return api.uploadEvidence(file, purpose);
  },

  async loadBuyerViewPage<T>(
    view: string,
    options?: {
      state?: string;
      cursor?: string | null;
      orderId?: string;
      signal?: AbortSignal;
    },
  ): Promise<{ items: T[]; nextCursor: string | null }> {
    const qs = new URLSearchParams({ view, scope: "buyer" });
    if (options?.state) qs.set("state", options.state);
    if (options?.cursor) qs.set("cursor", options.cursor);
    if (options?.orderId) qs.set("orderId", options.orderId);
    const page = await rawRequest<{ items: T[]; nextCursor?: string | null }>(
      `/api/query?${qs.toString()}`,
      { signal: options?.signal },
    );
    return {
      items: Array.isArray(page?.items) ? page.items : [],
      nextCursor: page?.nextCursor ? String(page.nextCursor) : null,
    };
  },

  async loadBuyerOrdersPage(options?: {
    state?: string;
    cursor?: string | null;
    signal?: AbortSignal;
  }): Promise<{ items: BuyerOrder[]; nextCursor: string | null }> {
    return this.loadBuyerViewPage<BuyerOrder>("orders", options);
  },

  async loadBuyerOrders(state?: string): Promise<BuyerOrder[]> {
    return (await this.loadBuyerOrdersPage({ state })).items;
  },

  async loadOrderDetail(orderId: string): Promise<BuyerOrder> {
    return rawRequest<BuyerOrder>(
      `/api/resources/orders/${encodeURIComponent(orderId)}`,
    );
  },

  async loadBuyerShipmentsPage(options?: {
    cursor?: string | null;
    orderId?: string;
    signal?: AbortSignal;
  }): Promise<{ items: BuyerShipment[]; nextCursor: string | null }> {
    return this.loadBuyerViewPage<BuyerShipment>("shipments", options);
  },

  async loadBuyerShipments(): Promise<BuyerShipment[]> {
    return (await this.loadBuyerShipmentsPage()).items;
  },

  async loadBuyerPaymentsPage(options?: {
    cursor?: string | null;
    orderId?: string;
    signal?: AbortSignal;
  }): Promise<{ items: BuyerPayment[]; nextCursor: string | null }> {
    return this.loadBuyerViewPage<BuyerPayment>("payments", options);
  },

  async loadBuyerPayments(): Promise<BuyerPayment[]> {
    return (await this.loadBuyerPaymentsPage()).items;
  },

  async loadBuyerVouchersPage(options?: {
    cursor?: string | null;
    signal?: AbortSignal;
  }): Promise<{ items: BuyerVoucher[]; nextCursor: string | null }> {
    return this.loadBuyerViewPage<BuyerVoucher>("vouchers", options);
  },

  async loadBuyerVouchers(): Promise<BuyerVoucher[]> {
    return (await this.loadBuyerVouchersPage()).items;
  },

  async loadBuyerQuotesPage(options?: {
    cursor?: string | null;
    signal?: AbortSignal;
  }): Promise<{ items: BuyerQuote[]; nextCursor: string | null }> {
    return this.loadBuyerViewPage<BuyerQuote>("quotes", options);
  },

  async loadBuyerQuotes(): Promise<BuyerQuote[]> {
    return (await this.loadBuyerQuotesPage()).items;
  },

  async loadBuyerAppointmentsPage(options?: {
    cursor?: string | null;
    signal?: AbortSignal;
  }): Promise<{ items: BuyerAppointment[]; nextCursor: string | null }> {
    return this.loadBuyerViewPage<BuyerAppointment>("appointments", options);
  },

  async loadBuyerAppointments(): Promise<BuyerAppointment[]> {
    return (await this.loadBuyerAppointmentsPage()).items;
  },

  async loadBuyerAfterSalesPage(options?: {
    cursor?: string | null;
    orderId?: string;
    signal?: AbortSignal;
  }): Promise<{ items: BuyerAfterSales[]; nextCursor: string | null }> {
    return this.loadBuyerViewPage<BuyerAfterSales>("aftersales", options);
  },

  async loadBuyerAfterSales(): Promise<BuyerAfterSales[]> {
    return (await this.loadBuyerAfterSalesPage()).items;
  },

  async loadInvoiceProfilesPage(options?: {
    cursor?: string | null;
    signal?: AbortSignal;
  }): Promise<{ items: InvoiceProfileItem[]; nextCursor: string | null }> {
    const page = await this.loadBuyerViewPage<InvoiceProfileItem>(
      "invoiceProfiles",
      options,
    );
    return {
      items: page.items.filter((item) => item.state === "ACTIVE"),
      nextCursor: page.nextCursor,
    };
  },

  async loadInvoiceProfiles(): Promise<InvoiceProfileItem[]> {
    return (await this.loadInvoiceProfilesPage()).items;
  },

  async loadInvoiceDetail(id: string): Promise<InvoiceRequestItem> {
    return rawRequest<InvoiceRequestItem>(`/api/resources/invoices/${encodeURIComponent(id)}`);
  },

  async loadBuyerInvoicesPage(options?: {
    cursor?: string | null;
    orderId?: string;
    signal?: AbortSignal;
  }): Promise<{ items: InvoiceRequestItem[]; nextCursor: string | null }> {
    return this.loadBuyerViewPage<InvoiceRequestItem>("invoices", options);
  },

  async loadBuyerInvoices(): Promise<InvoiceRequestItem[]> {
    return (await this.loadBuyerInvoicesPage()).items;
  },

  async loadPickupCode(shipmentId: string): Promise<string> {
    const res = await rawRequest<{ code?: string }>(
      `/api/pickup-code/${encodeURIComponent(shipmentId)}`,
    );
    return res?.code ?? "";
  },

  async loadTracking(shipmentId: string): Promise<TrackingResultView> {
    return rawRequest<TrackingResultView>(
      `/api/shipments/${encodeURIComponent(shipmentId)}/tracking`,
    );
  },

  async fetchOrderMediaObjectUrl(
    orderId: string,
    imageId: string,
  ): Promise<string> {
    const currentToken = readStoredSessionToken();
    const headers = new Headers();
    if (currentToken) headers.set("Authorization", `Bearer ${currentToken}`);
    const response = await fetch(
      `${configuredBase}/api/order-media/${encodeURIComponent(orderId)}/${encodeURIComponent(imageId)}`,
      { headers, credentials: "include" },
    );
    if (!response.ok) {
      throw new Error("订单快照图片读取失败");
    }
    const blob = await response.blob();
    return URL.createObjectURL(blob);
  },

  async downloadEvidenceFile(
    evidenceId: string,
    filename: string,
  ): Promise<void> {
    const url = await api.fetchEvidenceObjectUrl(evidenceId);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  },

  async deleteAccount(confirmation: string): Promise<void> {
    await runCommand("identity.deleteAccount", { confirmation });
    api.clearSession();
  },
};
