import type { AfterSalesPoolsSnapshot } from "../domain/afterSalesPoolCap";
import { formatSurfaceError } from "../domain/errorCatalog";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  resolveStorefrontCapabilities,
  type BuyerAfterSales,
  type BuyerAppointment,
  type BuyerOrder,
  type BuyerPayment,
  type BuyerQuote,
  type BuyerShipment,
  type BuyerVoucher,
  type CartView,
  type CatalogDetail,
  type CatalogItem,
  type CheckoutQuoteView,
  type InvoiceProfileItem,
  type InvoiceRequestItem,
  type ShopDetail,
  type StorefrontCapabilities,
  type TrackingResultView,
} from "../domain/storefrontTypes";
import type {
  BuyerAddressDeleteResponseDTO,
  BuyerAddressResponseDTO,
  BuyerAddressSaveRequestDTO,
  BuyerCheckoutContextRequestDTO,
  BuyerCheckoutContextResponseDTO,
  BuyerFavoriteClearStaleResponseDTO,
  BuyerFavoriteListResponseDTO,
  BuyerFavoriteToggleResponseDTO,
  CategoryResponseDTO,
  CommandName,
  CommandPayloads,
  CommandResultMap,
  FrequentPurchaseListResponseDTO,
  KnownApiPath,
  NativePrepayResponseDTO,
  PaymentOrderResponseDTO,
  PaymentReferenceRequestDTO,
  ResolveApiPathResponse,
} from "../generated/contracts";
import type { CategoryOption, HealthStatus } from "../types";
import { api } from "./api";
import { normalizePageResponse } from "./apiBoundary";
import { httpClient, type PagedResponse } from "./httpClient";
import { captureSessionSnapshot, getSessionEpoch } from "./sessionGuard";
import type { CommandReceiptResult } from "./txRecoveryStore";
import { configuredApiBase } from "./webTransport";

export const MAX_STOREFRONT_CURSOR_PAGES = 50;

export interface CatalogQueryParams {
  scene?: string;
  category?: string;
  q?: string;
  merchantId?: string;
  saleMode?: string;
  sortBy?: string;
  inStockOnly?: boolean;
  singleUnitOnly?: boolean;
  sampleOnly?: boolean;
  mixedBatchOnly?: boolean;
  inspectionOnly?: boolean;
  cursor?: string;
  maxPages?: number;
  signal?: AbortSignal;
}

export function isDirectPublicMediaUrl(ref: string | undefined | null): boolean {
  if (!ref) return false;
  const trimmed = ref.trim();
  return (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("blob:") ||
    trimmed.startsWith("data:")
  );
}

export function mediaUrlOf(listingId: string, imageRef: string): string {
  const trimmed = imageRef.trim();
  if (!trimmed) return "";
  if (isDirectPublicMediaUrl(trimmed)) return trimmed;
  const cachedCdn = api.getCachedEvidenceUrl(trimmed);
  if (cachedCdn) return cachedCdn;
  return `${configuredApiBase}/api/media/${encodeURIComponent(listingId)}/${encodeURIComponent(trimmed)}`;
}

export function fallbackMediaProxyUrlOf(
  listingId: string,
  imageRef: string,
): string {
  const trimmed = imageRef.trim();
  if (!trimmed || isDirectPublicMediaUrl(trimmed)) return "";
  return `${configuredApiBase}/api/media/${encodeURIComponent(listingId)}/${encodeURIComponent(trimmed)}`;
}

export function shopLogoUrl(merchantId: string, logoRefOrUrl?: string | null): string {
  const trimmedRef = (logoRefOrUrl ?? "").trim();
  if (isDirectPublicMediaUrl(trimmedRef)) return trimmedRef;
  if (trimmedRef) {
    const cachedCdn = api.getCachedEvidenceUrl(trimmedRef);
    if (cachedCdn) return cachedCdn;
  }
  return `${configuredApiBase}/api/shops/${encodeURIComponent(merchantId)}/logo`;
}

export function translateBuyerError(
  cause: unknown,
  fallback = "操作未能完成，请稍后重试",
): string {
  return formatSurfaceError(cause, "buyer", fallback);
}

export async function collectBuyerCursorPages<T>(
  fetchPage: (cursor: string) => Promise<PagedResponse<T>>,
  maxPages = MAX_STOREFRONT_CURSOR_PAGES,
): Promise<T[]> {
  const items: T[] = [];
  let cursor = "";
  const seenCursors = new Set<string>();
  const pageCap = Number.isFinite(maxPages) ? Math.max(1, Math.floor(maxPages)) : 1;
  for (let pageIdx = 0; pageIdx < pageCap; pageIdx += 1) {
    const page = await fetchPage(cursor);
    items.push(...page.items);
    const next = page.nextCursor ? page.nextCursor.trim() : "";
    if (!next || seenCursors.has(next)) break;
    seenCursors.add(next);
    cursor = next;
  }
  return items;
}

export function buyerRequest<P extends KnownApiPath>(
  path: P,
  init?: RequestInit,
): Promise<ResolveApiPathResponse<P>>;
export function buyerRequest<T = unknown>(
  path: string,
  init?: RequestInit,
): Promise<T>;
export function buyerRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  return httpClient.request<T>(path, init, { surface: "buyer" });
}

export function buyerCommand<N extends CommandName, T = CommandResultMap[N]>(
  name: N,
  payload: CommandPayloads[N],
  idempotencyKey?: string,
  signal?: AbortSignal,
): Promise<T> {
  return httpClient.command<N, T>(name, payload, {
    surface: "buyer",
    idempotencyKey,
    signal,
  });
}

export const buyerClient = {
  hasSession: () => api.hasSession(),
  hasSessionToken: (): boolean =>
    Boolean(api.hasSession() || captureSessionSnapshot().token),
  runCommand: buyerCommand,
  login: (login: string, password: string) => api.login(login, password),
  register: (login: string, password: string) => api.register(login, password),
  logout: () => api.logout(),
  me: () => api.me(),
  health: (): Promise<HealthStatus> => api.health(),
  async fetchStorefrontCapabilities(): Promise<StorefrontCapabilities> {
    try {
      return resolveStorefrontCapabilities(await api.health());
    } catch {
      return DEFAULT_STOREFRONT_CAPABILITIES;
    }
  },
  loadCategories(scene?: string): Promise<CategoryOption[]> {
    const query = scene ? `?scene=${encodeURIComponent(scene)}` : "";
    return buyerRequest<
      Array<CategoryResponseDTO & Pick<CategoryOption, "scenes">>
    >(`/api/categories${query}`);
  },

  async loadCatalogPage(
    params: CatalogQueryParams = {},
  ): Promise<PagedResponse<CatalogItem>> {
    const qs = new URLSearchParams();
    if (params.scene && params.scene !== "ALL") qs.set("scene", params.scene);
    if (params.category && params.category !== "ALL")
      qs.set("category", params.category);
    if (params.q && params.q.trim()) qs.set("q", params.q.trim());
    if (params.merchantId) qs.set("merchantId", params.merchantId);
    if (params.saleMode) qs.set("saleMode", params.saleMode);
    if (params.sortBy && params.sortBy !== "DEFAULT")
      qs.set("sortBy", params.sortBy);
    if (params.inStockOnly) qs.set("inStockOnly", "true");
    if (params.singleUnitOnly) qs.set("singleUnitOnly", "true");
    if (params.sampleOnly) qs.set("sampleOnly", "true");
    if (params.mixedBatchOnly) qs.set("mixedBatchOnly", "true");
    if (params.inspectionOnly) qs.set("inspectionOnly", "true");
    if (params.cursor) qs.set("cursor", params.cursor);
    const queryStr = qs.toString();
    const raw = await buyerRequest<unknown>(
      `/api/catalog${queryStr ? `?${queryStr}` : ""}`,
      { signal: params.signal },
    );
    return normalizePageResponse<CatalogItem>(raw);
  },

  loadCatalogDetail(
    listingId: string,
    signal?: AbortSignal,
  ): Promise<CatalogDetail> {
    return buyerRequest<CatalogDetail>(
      `/api/catalog/${encodeURIComponent(listingId)}`,
      { signal },
    );
  },

  loadShop(merchantId: string, signal?: AbortSignal): Promise<ShopDetail> {
    return buyerRequest<ShopDetail>(
      `/api/shops/${encodeURIComponent(merchantId)}`,
      { signal },
    );
  },

  loadCart(signal?: AbortSignal): Promise<CartView> {
    return buyerRequest<CartView>("/api/cart", { signal });
  },

  loadBuyerFavorites(
    signal?: AbortSignal,
  ): Promise<BuyerFavoriteListResponseDTO> {
    return buyerRequest<BuyerFavoriteListResponseDTO>("/api/buyer/favorites", {
      signal,
    });
  },

  toggleBuyerFavorite(
    listingId: string,
    idempotencyKey?: string,
  ): Promise<BuyerFavoriteToggleResponseDTO> {
    return buyerCommand("buyer.favoriteToggle", { listingId }, idempotencyKey);
  },

  clearStaleBuyerFavorites(
    idempotencyKey?: string,
  ): Promise<BuyerFavoriteClearStaleResponseDTO> {
    return buyerCommand(
      "buyer.favoriteClearStale",
      { dryRun: false },
      idempotencyKey,
    );
  },

  loadBuyerAddresses(
    signal?: AbortSignal,
  ): Promise<BuyerAddressResponseDTO[]> {
    return buyerRequest<BuyerAddressResponseDTO[]>("/api/buyer/addresses", {
      signal,
    });
  },

  saveBuyerAddress(
    payload: BuyerAddressSaveRequestDTO,
    idempotencyKey?: string,
  ): Promise<BuyerAddressResponseDTO> {
    return buyerCommand("buyer.addressSave", payload, idempotencyKey);
  },

  deleteBuyerAddress(
    id: string,
    idempotencyKey?: string,
  ): Promise<BuyerAddressDeleteResponseDTO> {
    return buyerCommand("buyer.addressDelete", { id }, idempotencyKey);
  },

  loadBuyerCheckoutContext(
    payload: BuyerCheckoutContextRequestDTO,
    signal?: AbortSignal,
  ): Promise<BuyerCheckoutContextResponseDTO> {
    return buyerRequest<BuyerCheckoutContextResponseDTO>(
      "/api/buyer/checkout-context",
      {
        method: "POST",
        body: JSON.stringify(payload),
        signal,
      },
    );
  },

  loadBuyerDashboardStats(signal?: AbortSignal): Promise<{
    pendingPay?: number | null;
    pendingReceive?: number | null;
    pendingPickup?: number | null;
    pendingQuotes?: number | null;
    pendingAppointments?: number | null;
    pendingAfterSales?: number | null;
    invoiceCount?: number | null;
  }> {
    return buyerRequest("/api/dashboard?scope=buyer&window=all", { signal });
  },

  loadFrequentItems(params?: {
    scene?: string;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<FrequentPurchaseListResponseDTO> {
    const qs = new URLSearchParams();
    if (params?.scene) qs.set("scene", params.scene);
    if (params?.limit) qs.set("limit", String(params.limit));
    const queryStr = qs.toString();
    return buyerRequest<FrequentPurchaseListResponseDTO>(
      `/api/frequent-items${queryStr ? `?${queryStr}` : ""}`,
      { signal: params?.signal },
    );
  },

  loadBuyerPage<T>(
    view: string,
    options?: {
      state?: string;
      orderId?: string;
      enrich?: boolean;
      cursor?: string;
      signal?: AbortSignal;
    },
  ): Promise<PagedResponse<T>> {
    return httpClient.queryPage<T>({
      view,
      scope: "buyer",
      surface: "buyer",
      state: options?.state,
      orderId: options?.orderId,
      enrich: options?.enrich,
      cursor: options?.cursor || null,
      signal: options?.signal,
    });
  },

  loadBuyerView<T>(
    view: string,
    state?: string,
    options?: {
      orderId?: string;
      enrich?: boolean;
      maxPages?: number;
      signal?: AbortSignal;
    },
  ): Promise<T[]> {
    return collectBuyerCursorPages<T>(
      (cursor) =>
        this.loadBuyerPage<T>(view, {
          state,
          orderId: options?.orderId,
          enrich: options?.enrich,
          cursor,
          signal: options?.signal,
        }),
      options?.maxPages,
    );
  },

  loadBuyerOrders(state?: string, signal?: AbortSignal): Promise<BuyerOrder[]> {
    return this.loadBuyerView<BuyerOrder>("orders", state, { signal });
  },
  loadOrderDetail(orderId: string, signal?: AbortSignal): Promise<BuyerOrder> {
    return buyerRequest<BuyerOrder>(
      `/api/resources/orders/${encodeURIComponent(orderId)}`,
      { signal },
    );
  },
  loadAfterSalesPools(
    orderId: string,
    signal?: AbortSignal,
  ): Promise<AfterSalesPoolsSnapshot> {
    return buyerRequest<AfterSalesPoolsSnapshot>(
      `/api/orders/${encodeURIComponent(orderId)}/aftersales-pools`,
      { signal },
    );
  },
  loadBuyerShipments(signal?: AbortSignal): Promise<BuyerShipment[]> {
    return this.loadBuyerView<BuyerShipment>("shipments", undefined, { signal });
  },
  loadBuyerPayments(
    signal?: AbortSignal,
    options?: { orderId?: string },
  ): Promise<BuyerPayment[]> {
    return this.loadBuyerView<BuyerPayment>("payments", undefined, {
      orderId: options?.orderId,
      maxPages: options?.orderId ? 1 : undefined,
      signal,
    });
  },
  loadBuyerVouchers(signal?: AbortSignal): Promise<BuyerVoucher[]> {
    return this.loadBuyerView<BuyerVoucher>("vouchers", undefined, { signal });
  },
  loadBuyerQuotes(signal?: AbortSignal): Promise<BuyerQuote[]> {
    return this.loadBuyerView<BuyerQuote>("quotes", undefined, {
      enrich: true,
      signal,
    });
  },
  loadBuyerAppointments(signal?: AbortSignal): Promise<BuyerAppointment[]> {
    return this.loadBuyerView<BuyerAppointment>("appointments", undefined, {
      enrich: true,
      signal,
    });
  },
  loadBuyerAfterSales(signal?: AbortSignal): Promise<BuyerAfterSales[]> {
    return this.loadBuyerView<BuyerAfterSales>("aftersales", undefined, {
      signal,
    });
  },
  async loadInvoiceProfiles(signal?: AbortSignal): Promise<InvoiceProfileItem[]> {
    const all = await this.loadBuyerView<InvoiceProfileItem>(
      "invoiceProfiles",
      undefined,
      { signal },
    );
    return all.filter((item) => item.state === "ACTIVE");
  },
  loadInvoiceDetail(
    id: string,
    signal?: AbortSignal,
  ): Promise<InvoiceRequestItem> {
    return buyerRequest<InvoiceRequestItem>(
      `/api/resources/invoices/${encodeURIComponent(id)}`,
      { signal },
    );
  },
  loadBuyerInvoices(signal?: AbortSignal): Promise<InvoiceRequestItem[]> {
    return this.loadBuyerView<InvoiceRequestItem>("invoices", undefined, {
      signal,
    });
  },

  async changeCart(
    payload: CommandPayloads["cart.change"],
    idempotencyKey?: string,
  ): Promise<CartView> {
    await buyerCommand("cart.change", payload, idempotencyKey);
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
    if (mutations.length === 0) return this.loadCart();
    await buyerCommand(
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
    if (validEntries.length === 0) return this.loadCart();
    await buyerCommand(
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

  previewCheckout(
    payload: CommandPayloads["checkout.preview"],
    idempotencyKey?: string,
  ): Promise<CheckoutQuoteView> {
    return buyerCommand<"checkout.preview", CheckoutQuoteView>(
      "checkout.preview",
      payload,
      idempotencyKey,
    );
  },

  placeOrder(
    payload: CommandPayloads["order.place"],
    idempotencyKey?: string,
  ): Promise<BuyerOrder> {
    return buyerCommand<"order.place", BuyerOrder>(
      "order.place",
      payload,
      idempotencyKey,
    );
  },

  createPayment(
    orderId: string,
    channel: "WECHAT" | "BANK",
    idempotencyKey?: string,
  ): Promise<BuyerPayment> {
    return buyerCommand<"payment.create", BuyerPayment>(
      "payment.create",
      { orderId, channel },
      idempotencyKey,
    );
  },

  async payBySimulatedWechat(
    orderId: string,
    existingPayment?: BuyerPayment | null,
    onPaymentCreated?: (payment: BuyerPayment) => void,
  ): Promise<BuyerPayment> {
    const payment =
      existingPayment && existingPayment.channel === "WECHAT"
        ? existingPayment
        : await this.createPayment(orderId, "WECHAT");
    if (payment !== existingPayment) onPaymentCreated?.(payment);
    if (payment.state !== "SUCCEEDED") {
      await buyerRequest("/api/wechat/prepay", {
        method: "POST",
        body: JSON.stringify({ paymentId: payment.id }),
      });
    }
    await buyerRequest("/api/wechat/simulator/pay", {
      method: "POST",
      body: JSON.stringify({ paymentId: payment.id, outcome: "SUCCESS" }),
    });
    return payment;
  },

  uploadBuyerEvidence(
    file: File,
    purpose: string,
    idempotencyKey?: string,
  ): Promise<{ id: string; publicUrl?: string | null }> {
    return httpClient.uploadEvidence(file, purpose, {
      surface: "buyer",
      idempotencyKey,
    });
  },

  async submitBankVoucher(
    orderId: string,
    file: File,
    payerNote: string,
    existingPayment?: BuyerPayment | null,
    onPaymentCreated?: (payment: BuyerPayment) => void,
  ): Promise<BuyerPayment> {
    const payment =
      existingPayment && existingPayment.channel === "BANK"
        ? existingPayment
        : await this.createPayment(orderId, "BANK");
    if (payment !== existingPayment) onPaymentCreated?.(payment);
    const uploaded = await this.uploadBuyerEvidence(file, "PAYMENT");
    await buyerCommand("payment.voucher", {
      paymentId: payment.id,
      evidenceIds: [uploaded.id],
      payerNote: payerNote.trim() || "采购方已汇款并提交回单凭证",
    });
    return payment;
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

  queryCommandReceipt(
    command: string,
    key: string,
    quoteId?: string,
  ): Promise<CommandReceiptResult> {
    return httpClient.queryCommandReceipt(command, key, {
      quoteId,
      surface: "buyer",
    });
  },

  prepareNativeWechatPay(
    paymentId: string,
    signal?: AbortSignal,
  ): Promise<NativePrepayResponseDTO> {
    const payload: PaymentReferenceRequestDTO = { paymentId };
    return buyerRequest("/api/wechat/native-prepay", {
      method: "POST",
      body: JSON.stringify(payload),
      signal,
    });
  },

  queryWechatPayment(
    paymentId: string,
    signal?: AbortSignal,
  ): Promise<PaymentOrderResponseDTO> {
    const payload: PaymentReferenceRequestDTO = { paymentId };
    return buyerRequest("/api/wechat/query", {
      method: "POST",
      body: JSON.stringify(payload),
      signal,
    });
  },

  cancelOrder: (orderId: string) =>
    buyerCommand<"order.cancel", BuyerOrder>("order.cancel", { orderId }),
  confirmOrderFreight: (
    orderId: string,
    accept: boolean,
    expectedTotalCents?: number | null,
  ) =>
    buyerCommand<"order.confirmFreight", BuyerOrder>("order.confirmFreight", {
      orderId,
      accept,
      expectedTotalCents: expectedTotalCents ?? null,
    }),
  receiveShipment: (shipmentId: string, cumulative: Record<string, number>) =>
    buyerCommand<"shipment.receive", BuyerShipment>("shipment.receive", {
      shipmentId,
      cumulative,
    }),
  requestQuotation: (lotId: string, quantity: number, message: string) =>
    buyerCommand<"quotation.request", BuyerQuote>("quotation.request", {
      lotId,
      quantity,
      message,
    }),
  acceptQuotation: (quotationId: string) =>
    buyerCommand<"quotation.accept", BuyerQuote>("quotation.accept", {
      quotationId,
    }),
  withdrawQuote: (quotationId: string, idempotencyKey?: string) =>
    buyerCommand<"quotation.withdraw", BuyerQuote>(
      "quotation.withdraw",
      { quotationId },
      idempotencyKey,
    ),
  requestAppointment: (
    lotId: string,
    requestedAt: string,
    message: string,
    contactPhone?: string,
  ) =>
    buyerCommand<"appointment.request", BuyerAppointment>(
      "appointment.request",
      {
        lotId,
        requestedAt,
        message,
        contactPhone: contactPhone?.trim() || null,
      },
    ),
  cancelAppointment: (appointmentId: string, idempotencyKey?: string) =>
    buyerCommand<"appointment.cancel", BuyerAppointment>(
      "appointment.cancel",
      { appointmentId },
      idempotencyKey,
    ),
  openAfterSales: (payload: CommandPayloads["aftersales.open"]) =>
    buyerCommand<"aftersales.open", BuyerAfterSales>("aftersales.open", payload),
  confirmAfterSalesCounter: (caseId: string, accept: boolean, note?: string) =>
    buyerCommand<"aftersales.confirmCounter", BuyerAfterSales>(
      "aftersales.confirmCounter",
      {
        caseId,
        accept,
        ...(note && note.trim() ? { note: note.trim() } : {}),
      },
    ),
  returnAfterSales: (
    afterSalesId: string,
    carrier: string,
    trackingNo: string,
  ) =>
    buyerCommand<"aftersales.return", BuyerAfterSales>("aftersales.return", {
      afterSalesId,
      carrier,
      trackingNo,
    }),
  disputeAfterSales: (afterSalesId: string, reason: string) =>
    buyerCommand<"aftersales.dispute", BuyerAfterSales>("aftersales.dispute", {
      afterSalesId,
      reason,
    }),
  withdrawAfterSales: (afterSalesId: string) =>
    buyerCommand<"aftersales.withdraw", BuyerAfterSales>("aftersales.withdraw", {
      afterSalesId,
    }),
  saveInvoiceProfile: (payload: CommandPayloads["invoice.profileSave"]) =>
    buyerCommand<"invoice.profileSave", InvoiceProfileItem>(
      "invoice.profileSave",
      payload,
    ),
  deleteInvoiceProfile: (profileId: string) =>
    buyerCommand<"invoice.profileDelete", InvoiceProfileItem>(
      "invoice.profileDelete",
      { profileId },
    ),
  requestInvoice: (payload: CommandPayloads["invoice.request"]) =>
    buyerCommand<"invoice.request", InvoiceRequestItem>(
      "invoice.request",
      payload,
    ),
  async deleteAccount(confirmation: string): Promise<void> {
    await buyerCommand("identity.deleteAccount", { confirmation });
    api.clearSession();
  },
  async loadPickupCode(shipmentId: string): Promise<string> {
    const res = await buyerRequest<{ code?: string }>(
      `/api/pickup-code/${encodeURIComponent(shipmentId)}`,
    );
    return res?.code ?? "";
  },
  loadTracking: (shipmentId: string) =>
    buyerRequest<TrackingResultView>(
      `/api/shipments/${encodeURIComponent(shipmentId)}/tracking`,
    ),
  async fetchOrderMediaObjectUrl(
    orderId: string,
    imageId: string,
  ): Promise<string> {
    const currentToken = captureSessionSnapshot().token;
    const reqEpoch = getSessionEpoch();
    const headers = new Headers();
    if (currentToken) headers.set("Authorization", `Bearer ${currentToken}`);
    const response = await fetch(
      `${configuredApiBase}/api/order-media/${encodeURIComponent(orderId)}/${encodeURIComponent(imageId)}`,
      { headers, credentials: "include" },
    );
    if (!response.ok) {
      throw new Error("订单快照图片读取失败");
    }
    const blob = await response.blob();
    if (
      getSessionEpoch() !== reqEpoch ||
      captureSessionSnapshot().token !== currentToken
    ) {
      const aborted = new Error("会话已变更，已取消加载订单图片");
      aborted.name = "AbortError";
      throw aborted;
    }
    return URL.createObjectURL(blob);
  },
};
