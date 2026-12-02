import {
  classifyCommandOutcome,
  normalizePageResponse,
  unwrapJsonResponse,
  type ApiClientError,
} from "../../services/apiBoundary";
import {
  captureSessionSnapshot,
  handleUnauthorizedForSnapshot,
} from "../../services/sessionGuard";
import type { CommandReceiptResult } from "../../services/txRecoveryStore";
import { formatSurfaceError } from "../../domain/errorCatalog";
import {
  api,
  getSessionEpoch,
  registerSessionResetListener,
} from "../../services/api";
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
const tokenKey = "yifulu.market.console.token";
const altTokenKey = "market.console.token";

function readStoredSessionToken(): string {
  if (typeof sessionStorage === "undefined") return "";
  try {
    return (
      sessionStorage.getItem(tokenKey) ??
      sessionStorage.getItem(altTokenKey) ??
      ""
    ).trim();
  } catch {
    return "";
  }
}

export const MAX_CATALOG_CACHE_ENTRIES = 500;
const listingImageCache = new Map<string, string>();
const catalogTitleCache = new Map<
  string,
  { title: string; merchantName: string; sellerType?: string }
>();

function putBoundedCache<V>(
  cache: Map<string, V>,
  key: string,
  value: V,
  maxEntries = MAX_CATALOG_CACHE_ENTRIES,
): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

export function rememberCatalogItems(items: CatalogItem[]): void {
  for (const item of items) {
    const imgs = catalogImageIds(item);
    if (imgs[0]) {
      putBoundedCache(listingImageCache, item.id, imgs[0]);
    }
    putBoundedCache(catalogTitleCache, item.id, {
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
  return formatSurfaceError(cause, "buyer", fallback);
}

async function rawRequest<T>(
  path: string,
  init: RequestInit = {},
  strictCommandEnvelope = false,
): Promise<T> {
  const snapshot = captureSessionSnapshot();
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const currentToken = readStoredSessionToken();
  if (currentToken) {
    headers.set("Authorization", `Bearer ${currentToken}`);
  }
  const reqEpoch = getSessionEpoch();
  const response = await fetch(`${configuredBase}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });
  return unwrapJsonResponse<T>(response, {
    surface: "buyer",
    strictCommandEnvelope,
    onUnauthorized: () => {
      if (!currentToken || getSessionEpoch() !== reqEpoch) return;
      handleUnauthorizedForSnapshot(snapshot, () => {
        pendingStorefrontCommandKeys.clear();
        api.clearSession();
      });
    },
  });
}

const MAX_PENDING_STOREFRONT_COMMAND_KEYS = 200;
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
    while (
      !pendingStorefrontCommandKeys.has(fingerprint) &&
      pendingStorefrontCommandKeys.size >= MAX_PENDING_STOREFRONT_COMMAND_KEYS
    ) {
      const oldestKey = pendingStorefrontCommandKeys.keys().next().value;
      if (oldestKey === undefined) break;
      pendingStorefrontCommandKeys.delete(oldestKey);
    }
    pendingStorefrontCommandKeys.set(fingerprint, key);
  }
  try {
    const result = await rawRequest<T>(
      `/api/commands/${name}`,
      {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: serialized,
      },
      true,
    );
    if (!explicitKey && pendingStorefrontCommandKeys.get(fingerprint) === key) {
      pendingStorefrontCommandKeys.delete(fingerprint);
    }
    return result;
  } catch (cause) {
    const err = cause as ApiClientError | undefined;
    if (
      !explicitKey &&
      classifyCommandOutcome(err) === "REJECTED" &&
      pendingStorefrontCommandKeys.get(fingerprint) === key
    ) {
      pendingStorefrontCommandKeys.delete(fingerprint);
    }
    const wrapped: ApiClientError = new Error(translateStorefrontError(cause));
    wrapped.code = err?.code;
    wrapped.status = err?.status;
    wrapped.txOutcome = err?.txOutcome ?? "UNKNOWN";
    wrapped.requestId = err?.requestId;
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

  async loadCatalog(
    params: {
      scene?: string;
      category?: string;
      q?: string;
      merchantId?: string;
      saleMode?: string;
    } = {},
  ): Promise<CatalogItem[]> {
    const items: CatalogItem[] = [];
    let cursor = "";
    for (let pageIdx = 0; pageIdx < 5; pageIdx += 1) {
      const qs = new URLSearchParams();
      if (params.scene && params.scene !== "ALL") qs.set("scene", params.scene);
      if (params.category && params.category !== "ALL")
        qs.set("category", params.category);
      if (params.q && params.q.trim()) qs.set("q", params.q.trim());
      if (params.merchantId) qs.set("merchantId", params.merchantId);
      if (params.saleMode) qs.set("saleMode", params.saleMode);
      if (cursor) qs.set("cursor", cursor);
      const queryStr = qs.toString();
      const raw = await rawRequest<unknown>(`/api/catalog${queryStr ? `?${queryStr}` : ""}`);
      const page = normalizePageResponse<CatalogItem>(raw);
      items.push(...page.items);
      if (!page.nextCursor) break;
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

  async queryCommandReceipt(
    command: string,
    key: string,
    quoteId?: string,
  ): Promise<CommandReceiptResult> {
    const qs = new URLSearchParams({ command, key });
    if (quoteId) qs.set("quoteId", quoteId);
    return rawRequest<CommandReceiptResult>(
      `/api/command-receipts?${qs.toString()}`,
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

  async loadBuyerView<T>(
    view: string,
    state?: string,
    options?: { enrich?: boolean },
  ): Promise<T[]> {
    const items: T[] = [];
    let cursor = "";
    for (let pageIdx = 0; pageIdx < 5; pageIdx += 1) {
      const qs = new URLSearchParams({ view, scope: "buyer" });
      if (state) qs.set("state", state);
      if (options?.enrich) qs.set("enrich", "true");
      if (cursor) qs.set("cursor", cursor);
      const raw = await rawRequest<unknown>(`/api/query?${qs.toString()}`);
      const page = normalizePageResponse<T>(raw);
      items.push(...page.items);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return items;
  },

  async loadBuyerOrders(state?: string): Promise<BuyerOrder[]> {
    return this.loadBuyerView<BuyerOrder>("orders", state);
  },

  async loadOrderDetail(orderId: string): Promise<BuyerOrder> {
    return rawRequest<BuyerOrder>(
      `/api/resources/orders/${encodeURIComponent(orderId)}`,
    );
  },

  async loadAfterSalesPools(
    orderId: string,
  ): Promise<import("../../domain/afterSalesPoolCap").AfterSalesPoolsSnapshot> {
    return rawRequest<
      import("../../domain/afterSalesPoolCap").AfterSalesPoolsSnapshot
    >(`/api/orders/${encodeURIComponent(orderId)}/aftersales-pools`);
  },

  async loadBuyerShipments(): Promise<BuyerShipment[]> {
    return this.loadBuyerView<BuyerShipment>("shipments");
  },

  async loadBuyerPayments(): Promise<BuyerPayment[]> {
    return this.loadBuyerView<BuyerPayment>("payments");
  },

  async loadBuyerVouchers(): Promise<BuyerVoucher[]> {
    return this.loadBuyerView<BuyerVoucher>("vouchers");
  },

  async loadBuyerQuotes(): Promise<BuyerQuote[]> {
    return this.loadBuyerView<BuyerQuote>("quotes", undefined, {
      enrich: true,
    });
  },

  async loadBuyerAppointments(): Promise<BuyerAppointment[]> {
    return this.loadBuyerView<BuyerAppointment>("appointments");
  },

  async loadBuyerAfterSales(): Promise<BuyerAfterSales[]> {
    return this.loadBuyerView<BuyerAfterSales>("aftersales");
  },

  async loadInvoiceProfiles(): Promise<InvoiceProfileItem[]> {
    const all = await this.loadBuyerView<InvoiceProfileItem>("invoiceProfiles");
    return all.filter((item) => item.state === "ACTIVE");
  },

  async loadInvoiceDetail(id: string): Promise<InvoiceRequestItem> {
    return rawRequest<InvoiceRequestItem>(`/api/resources/invoices/${encodeURIComponent(id)}`);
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

  async fetchOrderMediaObjectUrl(
    orderId: string,
    imageId: string,
  ): Promise<string> {
    const currentToken = readStoredSessionToken();
    const reqEpoch = getSessionEpoch();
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
    if (
      getSessionEpoch() !== reqEpoch ||
      readStoredSessionToken() !== currentToken
    ) {
      const aborted = new Error("会话已变更，已取消加载订单图片");
      aborted.name = "AbortError";
      throw aborted;
    }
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
