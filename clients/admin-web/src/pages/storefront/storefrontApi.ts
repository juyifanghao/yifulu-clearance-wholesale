import { api } from "../../services/api";
import type { CategoryOption, HealthStatus } from "../../types";
import type { CommandName, CommandPayloads } from "../../generated/contracts";
import type {
  BuyerAfterSales,
  BuyerOrder,
  BuyerPayment,
  BuyerQuote,
  BuyerShipment,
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
const tokenKey = "yifulu.market.console.token";

const BUYER_ERROR_MESSAGES: Record<string, string> = {
  UNAUTHORIZED: "请先登录账号后再继续操作",
  FORBIDDEN: "当前账号暂无执行该操作的权限",
  INVALID_CREDENTIALS: "账号或密码不正确，请核对后重试",
  LOGIN_ALREADY_EXISTS: "该账号已被注册，请直接登录或更换用户名",
  INVALID_LOGIN: "用户名需为 3~80 位字母、数字或下划线",
  PASSWORD_TOO_SHORT: "为了账号安全，密码长度至少需要 12 位",
  RATE_LIMITED: "操作过于频繁，请稍候几秒再试",
  BELOW_MINIMUM: "采购数量未达到最低起批量，请增加数量后再试",
  INVALID_PURCHASE_STEP: "采购数量需按加购倍数的整数倍增减",
  MIXED_THRESHOLD_NOT_MET: "尚未达到该店铺同店混批门槛，请继续凑单",
  OUT_OF_STOCK: "当前商品可售现货不足，请调低数量或刷新库存",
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
  CHECKOUT_QUOTE_EXPIRED: "结算锁价已超时，系统已为您自动刷新最新价格，请重新提交",
  CHECKOUT_CHANGED_REPREVIEW: "商品库存或价格刚刚更新，请确认最新金额后重新提交",
  LISTING_EXPIRED: "该清仓批次已超过截止时间，暂不可下单",
  MERCHANT_NOT_ACTIVE: "该店铺当前暂停接单，请选购其他店铺好货",
  CONTENT_VERSION_CONFLICT: "商品信息已更新，请刷新页面后重试",
  ORDER_NOT_PAYABLE: "该订单当前状态无需重复付款",
  ORDER_ALREADY_PAID: "该订单已完成支付，无需重复付款",
  ORDER_NOT_PAID: "订单尚未完成支付，暂不可执行此操作",
  ORDER_NOT_CANCELLABLE: "当前订单状态已不可取消",
  PAYMENT_ALREADY_CONFIRMED: "该笔款项已确认到账",
  WECHAT_PAY_NOT_CONFIGURED: "当前环境尚未开启微信支付收款通道",
  BANK_CHANNEL_DISABLED: "当前环境尚未开启对公转账通道",
  PICKUP_CODE_UNAVAILABLE: "门店备货完成后将自动生成自提核销码",
  PICKUP_HAS_NO_TRACKING: "门店自提订单凭自提码当面交接，无需快递运单",
  LOGISTICS_TRACKING_NOT_CONFIGURED: "包裹已由快递承运发出，请凭运单号核查配送进度",
  INVOICE_SELF_OPERATED_ONLY: "仅易富路自营订单支持在线申请电子发票，商家订单请联系店铺开具",
  INVOICE_AMOUNT_INVALID: "当前订单无可开票金额",
  REFUND_IN_PROGRESS_BLOCKS_INVOICE: "订单存在处理中的退款单，待退款完结后即可申请开票",
  INVALID_INVOICE_TYPE: "请选择发票类型（普通发票或增值税专用发票）",
  INVALID_INVOICE_BUYER_KIND: "请选择抬头类型（企业单位或个人）",
  SPECIAL_INVOICE_REQUIRES_ENTERPRISE: "增值税专用发票仅支持企业单位抬头",
  SPECIAL_INVOICE_FIELDS_REQUIRED: "申请专用发票需完整填写开户行、银行账号、注册地址及注册电话",
  INVALID_INVOICE_TITLE: "请填写有效的发票抬头名称",
  INVALID_TAX_ID: "请填写 15~20 位纳税人识别号（统一社会信用代码）",
  INVALID_INVOICE_EMAIL: "请填写格式正确的收票电子邮箱",
  AFTERSALES_BLOCKS_NEW_SHIPMENT: "订单正在处理售后服务中",
  INVALID_AFTERSALES_STATE: "当前售后单状态不支持该操作",
  UNIQUE_CLAIM_CONFLICT: "您已提交过相关申请，请勿重复提交",
  NOT_FOUND: "未找到对应商品或单据，可能已下架或变更",
};

const listingImageCache = new Map<string, string>();
const catalogTitleCache = new Map<string, { title: string; merchantName: string; sellerType?: string }>();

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

export function translateStorefrontError(cause: unknown, fallback = "操作未能完成，请稍后重试"): string {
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
  const currentToken = sessionStorage.getItem(tokenKey) ?? "";
  if (currentToken) {
    headers.set("Authorization", `Bearer ${currentToken}`);
  }
  const response = await fetch(`${configuredBase}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && currentToken) {
      api.clearSession();
      window.dispatchEvent(new CustomEvent("market-auth-expired"));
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

async function runBuyerCommand<N extends CommandName, T = unknown>(
  name: N,
  payload: CommandPayloads[N],
): Promise<T> {
  try {
    return await api.runCommand<N, T>(name, payload);
  } catch (cause) {
    const wrapped = new Error(translateStorefrontError(cause)) as Error & {
      code?: string;
      status?: number;
    };
    wrapped.code = (cause as { code?: string })?.code;
    wrapped.status = (cause as { status?: number })?.status;
    throw wrapped;
  }
}

export const storefrontApi = {
  hasSession: () => api.hasSession(),
  login: (login: string, password: string) => api.login(login, password),
  register: (login: string, password: string) => api.register(login, password),
  logout: () => api.logout(),
  me: () => api.me(),
  health: (): Promise<HealthStatus> => api.health(),
  loadCategories: (scene?: string): Promise<CategoryOption[]> =>
    api.loadCategories(scene),

  async loadCatalog(params: {
    scene?: string;
    category?: string;
    q?: string;
    merchantId?: string;
    saleMode?: string;
  } = {}): Promise<CatalogItem[]> {
    const items: CatalogItem[] = [];
    let cursor = "";
    for (let pageIdx = 0; pageIdx < 5; pageIdx += 1) {
      const qs = new URLSearchParams();
      if (params.scene && params.scene !== "ALL") qs.set("scene", params.scene);
      if (params.category && params.category !== "ALL") qs.set("category", params.category);
      if (params.q && params.q.trim()) qs.set("q", params.q.trim());
      if (params.merchantId) qs.set("merchantId", params.merchantId);
      if (params.saleMode) qs.set("saleMode", params.saleMode);
      if (cursor) qs.set("cursor", cursor);
      const queryStr = qs.toString();
      const page = await rawRequest<{ items: CatalogItem[]; nextCursor?: string | null }>(
        `/api/catalog${queryStr ? `?${queryStr}` : ""}`,
      );
      const batch = Array.isArray(page?.items) ? page.items : [];
      items.push(...batch);
      if (!page?.nextCursor) break;
      cursor = page.nextCursor;
    }
    rememberCatalogItems(items);
    return items;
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
      await Promise.allSettled(
        missing.map((id) => this.loadCatalogDetail(id)),
      );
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

  async changeCart(payload: CommandPayloads["cart.change"]): Promise<CartView> {
    await runBuyerCommand("cart.change", payload);
    return this.loadCart();
  },

  async previewCheckout(
    payload: CommandPayloads["checkout.preview"],
  ): Promise<CheckoutQuoteView> {
    return runBuyerCommand<"checkout.preview", CheckoutQuoteView>(
      "checkout.preview",
      payload,
    );
  },

  async placeOrder(checkoutQuoteId: string): Promise<BuyerOrder> {
    return runBuyerCommand<"order.place", BuyerOrder>("order.place", {
      checkoutQuoteId,
    });
  },

  async createPayment(orderId: string, channel: "WECHAT" | "BANK"): Promise<BuyerPayment> {
    return runBuyerCommand<"payment.create", BuyerPayment>("payment.create", {
      orderId,
      channel,
    });
  },

  async payBySimulatedWechat(orderId: string, existingPayment?: BuyerPayment | null): Promise<void> {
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
    await runBuyerCommand("payment.voucher", {
      paymentId: payment.id,
      evidenceIds: [uploaded.id],
      payerNote: payerNote.trim() || "采购方已汇款并提交回单凭证",
    });
  },

  async cancelOrder(orderId: string): Promise<BuyerOrder> {
    return runBuyerCommand<"order.cancel", BuyerOrder>("order.cancel", { orderId });
  },

  async receiveShipment(
    shipmentId: string,
    cumulative: Record<string, number>,
  ): Promise<BuyerShipment> {
    return runBuyerCommand<"shipment.receive", BuyerShipment>("shipment.receive", {
      shipmentId,
      cumulative,
    });
  },

  async requestQuotation(
    lotId: string,
    quantity: number,
    message: string,
  ): Promise<BuyerQuote> {
    return runBuyerCommand<"quotation.request", BuyerQuote>("quotation.request", {
      lotId,
      quantity,
      message,
    });
  },

  async acceptQuotation(quotationId: string): Promise<BuyerQuote> {
    return runBuyerCommand<"quotation.accept", BuyerQuote>("quotation.accept", {
      quotationId,
    });
  },

  async requestAppointment(
    lotId: string,
    requestedAt: string,
    message: string,
  ): Promise<unknown> {
    return runBuyerCommand("appointment.request", {
      lotId,
      requestedAt,
      message,
    });
  },

  async openAfterSales(payload: CommandPayloads["aftersales.open"]): Promise<BuyerAfterSales> {
    return runBuyerCommand<"aftersales.open", BuyerAfterSales>("aftersales.open", payload);
  },

  async returnAfterSales(
    afterSalesId: string,
    carrier: string,
    trackingNo: string,
  ): Promise<BuyerAfterSales> {
    return runBuyerCommand<"aftersales.return", BuyerAfterSales>("aftersales.return", {
      afterSalesId,
      carrier,
      trackingNo,
    });
  },

  async disputeAfterSales(
    afterSalesId: string,
    reason: string,
  ): Promise<BuyerAfterSales> {
    return runBuyerCommand<"aftersales.dispute", BuyerAfterSales>("aftersales.dispute", {
      afterSalesId,
      reason,
    });
  },

  async withdrawAfterSales(afterSalesId: string): Promise<BuyerAfterSales> {
    return runBuyerCommand<"aftersales.withdraw", BuyerAfterSales>("aftersales.withdraw", {
      afterSalesId,
    });
  },

  async saveInvoiceProfile(
    payload: CommandPayloads["invoice.profileSave"],
  ): Promise<InvoiceProfileItem> {
    return runBuyerCommand<"invoice.profileSave", InvoiceProfileItem>(
      "invoice.profileSave",
      payload,
    );
  },

  async deleteInvoiceProfile(profileId: string): Promise<InvoiceProfileItem> {
    return runBuyerCommand<"invoice.profileDelete", InvoiceProfileItem>(
      "invoice.profileDelete",
      { profileId },
    );
  },

  async requestInvoice(
    payload: CommandPayloads["invoice.request"],
  ): Promise<InvoiceRequestItem> {
    return runBuyerCommand<"invoice.request", InvoiceRequestItem>(
      "invoice.request",
      payload,
    );
  },

  async uploadBuyerEvidence(file: File, purpose: string): Promise<{ id: string }> {
    return api.uploadEvidence(file, purpose);
  },

  async loadBuyerView<T>(view: string, state?: string): Promise<T[]> {
    const items: T[] = [];
    let cursor = "";
    for (let pageIdx = 0; pageIdx < 5; pageIdx += 1) {
      const qs = new URLSearchParams({ view, scope: "buyer" });
      if (state) qs.set("state", state);
      if (cursor) qs.set("cursor", cursor);
      const page = await rawRequest<{ items: T[]; nextCursor?: string | null }>(
        `/api/query?${qs.toString()}`,
      );
      const batch = Array.isArray(page?.items) ? page.items : [];
      items.push(...batch);
      if (!page?.nextCursor) break;
      cursor = page.nextCursor;
    }
    return items;
  },

  async loadBuyerOrders(state?: string): Promise<BuyerOrder[]> {
    return this.loadBuyerView<BuyerOrder>("orders", state);
  },

  async loadOrderDetail(orderId: string): Promise<BuyerOrder> {
    return rawRequest<BuyerOrder>(`/api/resources/orders/${encodeURIComponent(orderId)}`);
  },

  async loadBuyerShipments(): Promise<BuyerShipment[]> {
    return this.loadBuyerView<BuyerShipment>("shipments");
  },

  async loadBuyerPayments(): Promise<BuyerPayment[]> {
    return this.loadBuyerView<BuyerPayment>("payments");
  },

  async loadBuyerQuotes(): Promise<BuyerQuote[]> {
    return this.loadBuyerView<BuyerQuote>("quotes");
  },

  async loadBuyerAfterSales(): Promise<BuyerAfterSales[]> {
    return this.loadBuyerView<BuyerAfterSales>("aftersales");
  },

  async loadInvoiceProfiles(): Promise<InvoiceProfileItem[]> {
    const all = await this.loadBuyerView<InvoiceProfileItem>("invoiceProfiles");
    return all.filter((item) => item.state === "ACTIVE");
  },

  async loadBuyerInvoices(): Promise<InvoiceRequestItem[]> {
    return this.loadBuyerView<InvoiceRequestItem>("invoices");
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

  async fetchOrderMediaObjectUrl(orderId: string, imageId: string): Promise<string> {
    const currentToken = sessionStorage.getItem(tokenKey) ?? "";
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

  async downloadEvidenceFile(evidenceId: string, filename: string): Promise<void> {
    const url = await api.fetchEvidenceObjectUrl(evidenceId);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  },
};
