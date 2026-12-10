import {
  classifyCommandOutcome,
  normalizePageResponse,
  unwrapJsonResponse,
  type ApiClientError,
} from "../../services/apiBoundary";
import {
  captureSessionSnapshot,
  handleAccountDisabledForSnapshot,
  handleUnauthorizedForSnapshot,
  isPublicAuthPath,
} from "../../services/sessionGuard";
import {
  configuredApiBase,
  createBoundedIdempotencyPool,
  fetchJsonRequest,
} from "../../services/webTransport";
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
  CartView,
  CatalogDetail,
  CatalogItem,
  CheckoutQuoteView,
  InvoiceProfileItem,
  InvoiceRequestItem,
  ShopDetail,
  TrackingResultView,
} from "./storefrontTypes";
import {
  MAX_CATALOG_CACHE_ENTRIES,
  getCachedListingImage,
  getCachedListingMeta,
  hasCachedListingImage,
  rememberCatalogItems,
} from "./storefrontCatalogCache";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  resolveStorefrontCapabilities,
  type StorefrontCapabilities,
} from "./app/storefrontCatalogRules";
import {
  MAX_STOREFRONT_CURSOR_PAGES,
  type NormalizedPage,
  collectCursorPages,
  createStorefrontBuyerReads,
} from "./storefrontBuyerReads";

export {
  MAX_CATALOG_CACHE_ENTRIES,
  MAX_STOREFRONT_CURSOR_PAGES,
  getCachedListingImage,
  getCachedListingMeta,
  rememberCatalogItems,
};

const configuredBase = configuredApiBase;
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

export function mediaUrlOf(listingId: string, imageId: string): string {
  return `${configuredBase}/api/media/${encodeURIComponent(listingId)}/${encodeURIComponent(imageId)}`;
}

export function shopLogoUrl(merchantId: string): string {
  return `${configuredBase}/api/shops/${encodeURIComponent(merchantId)}/logo`;
}

export async function fetchStorefrontCapabilities(): Promise<StorefrontCapabilities> {
  try {
    return resolveStorefrontCapabilities(await storefrontApi.health());
  } catch {
    return DEFAULT_STOREFRONT_CAPABILITIES;
  }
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
  const currentToken = readStoredSessionToken();
  const reqEpoch = getSessionEpoch();
  const allowSessionExpiry = !isPublicAuthPath(path);
  const response = await fetchJsonRequest(path, init, {
    bearerToken: currentToken,
  });
  return unwrapJsonResponse<T>(response, {
    surface: "buyer",
    strictCommandEnvelope,
    onUnauthorized: () => {
      if (
        !allowSessionExpiry ||
        !currentToken ||
        !snapshot.token ||
        getSessionEpoch() !== reqEpoch
      ) {
        return;
      }
      handleUnauthorizedForSnapshot(snapshot, () => {
        pendingStorefrontCommandKeys.clear();
        api.clearSession();
      });
    },
    onAccountDisabled: () => {
      if (
        !allowSessionExpiry ||
        !currentToken ||
        !snapshot.token ||
        getSessionEpoch() !== reqEpoch
      ) {
        return;
      }
      handleAccountDisabledForSnapshot(snapshot, () => {
        pendingStorefrontCommandKeys.clear();
        api.clearSession();
      });
    },
  });
}

const MAX_PENDING_STOREFRONT_COMMAND_KEYS = 200;
const pendingStorefrontCommandKeys = createBoundedIdempotencyPool(
  MAX_PENDING_STOREFRONT_COMMAND_KEYS,
);
registerSessionResetListener(() => {
  pendingStorefrontCommandKeys.clear();
});

async function runCommand<N extends CommandName, T = unknown>(
  name: N,
  payload: CommandPayloads[N],
  idempotencyKey?: string,
): Promise<T> {
  const serialized = JSON.stringify(payload);
  const fingerprint = `${name}:${serialized}`;
  const { key, managed } = pendingStorefrontCommandKeys.resolve(
    fingerprint,
    idempotencyKey,
  );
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
    if (managed) {
      pendingStorefrontCommandKeys.drop(fingerprint, key);
    }
    return result;
  } catch (cause) {
    const err = cause as ApiClientError | undefined;
    if (managed && classifyCommandOutcome(err) === "REJECTED") {
      pendingStorefrontCommandKeys.drop(fingerprint, key);
    }
    const wrapped: ApiClientError = new Error(translateStorefrontError(cause));
    wrapped.code = err?.code;
    wrapped.status = err?.status;
    wrapped.txOutcome = err?.txOutcome ?? "UNKNOWN";
    wrapped.requestId = err?.requestId;
    throw wrapped;
  }
}

export interface CatalogQueryParams {
  scene?: string;
  category?: string;
  q?: string;
  merchantId?: string;
  saleMode?: string;
  cursor?: string;
  maxPages?: number;
}

const buyerReads = createStorefrontBuyerReads(
  <T>(path: string, init?: RequestInit) => rawRequest<T>(path, init),
  runCommand,
);

export const storefrontApi = {
  ...buyerReads,
  hasSession: () => api.hasSession(),
  hasSessionToken: (): boolean => Boolean(api.hasSession() || readStoredSessionToken()),
  runCommand,
  login: (login: string, password: string) => api.login(login, password),
  register: (login: string, password: string) => api.register(login, password),
  logout: () => api.logout(),
  me: () => api.me(),
  health: (): Promise<HealthStatus> => api.health(),
  fetchStorefrontCapabilities,
  loadCategories: (scene?: string): Promise<CategoryOption[]> => api.loadCategories(scene),

  async loadCatalogPage(params: CatalogQueryParams = {}): Promise<NormalizedPage<CatalogItem>> {
    const qs = new URLSearchParams();
    if (params.scene && params.scene !== "ALL") qs.set("scene", params.scene);
    if (params.category && params.category !== "ALL") qs.set("category", params.category);
    if (params.q && params.q.trim()) qs.set("q", params.q.trim());
    if (params.merchantId) qs.set("merchantId", params.merchantId);
    if (params.saleMode) qs.set("saleMode", params.saleMode);
    if (params.cursor) qs.set("cursor", params.cursor);
    const queryStr = qs.toString();
    const raw = await rawRequest<unknown>(`/api/catalog${queryStr ? `?${queryStr}` : ""}`);
    const page = normalizePageResponse<CatalogItem>(raw);
    rememberCatalogItems(page.items);
    return page;
  },

  async loadCatalog(params: CatalogQueryParams = {}): Promise<CatalogItem[]> {
    return collectCursorPages<CatalogItem>(
      (cursor) => this.loadCatalogPage({ ...params, cursor }),
      params.maxPages,
    );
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
      (id) => id && !hasCachedListingImage(id),
    );
    if (missing.length > 0) {
      await Promise.allSettled(missing.map((id) => this.loadCatalogDetail(id)));
    }
    const map: Record<string, string> = {};
    for (const id of listingIds) {
      const cached = getCachedListingImage(id);
      if (cached) map[id] = cached;
    }
    return map;
  },

  loadShop(merchantId: string): Promise<ShopDetail> {
    return rawRequest<ShopDetail>(`/api/shops/${encodeURIComponent(merchantId)}`);
  },

  loadCart(): Promise<CartView> {
    return rawRequest<CartView>("/api/cart");
  },

  async changeCart(
    payload: CommandPayloads["cart.change"],
    idempotencyKey?: string,
  ): Promise<CartView> {
    await runCommand("cart.change", payload, idempotencyKey);
    return this.loadCart();
  },

  previewCheckout(
    payload: CommandPayloads["checkout.preview"],
    idempotencyKey?: string,
  ): Promise<CheckoutQuoteView> {
    return runCommand<"checkout.preview", CheckoutQuoteView>(
      "checkout.preview",
      payload,
      idempotencyKey,
    );
  },

  placeOrder(
    payload: CommandPayloads["order.place"],
    idempotencyKey?: string,
  ): Promise<BuyerOrder> {
    return runCommand<"order.place", BuyerOrder>(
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
    return runCommand<"payment.create", BuyerPayment>(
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
      await rawRequest("/api/wechat/prepay", { method: "POST", body: JSON.stringify({ paymentId: payment.id }) });
    }
    await rawRequest("/api/wechat/simulator/pay", { method: "POST", body: JSON.stringify({ paymentId: payment.id, outcome: "SUCCESS" }) });
    return payment;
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
    const uploaded = await api.uploadEvidence(file, "PAYMENT");
    await runCommand("payment.voucher", {
      paymentId: payment.id,
      evidenceIds: [uploaded.id],
      payerNote: payerNote.trim() || "采购方已汇款并提交回单凭证",
    });
    return payment;
  },

  cancelOrder(orderId: string): Promise<BuyerOrder> {
    return runCommand<"order.cancel", BuyerOrder>("order.cancel", { orderId });
  },

  receiveShipment(
    shipmentId: string,
    cumulative: Record<string, number>,
  ): Promise<BuyerShipment> {
    return runCommand<"shipment.receive", BuyerShipment>("shipment.receive", {
      shipmentId,
      cumulative,
    });
  },

  requestQuotation(lotId: string, quantity: number, message: string): Promise<BuyerQuote> {
    return runCommand<"quotation.request", BuyerQuote>("quotation.request", {
      lotId,
      quantity,
      message,
    });
  },

  acceptQuotation(quotationId: string): Promise<BuyerQuote> {
    return runCommand<"quotation.accept", BuyerQuote>("quotation.accept", { quotationId });
  },

  requestAppointment(
    lotId: string,
    requestedAt: string,
    message: string,
  ): Promise<BuyerAppointment> {
    return runCommand<"appointment.request", BuyerAppointment>("appointment.request", {
      lotId,
      requestedAt,
      message,
    });
  },

  openAfterSales(payload: CommandPayloads["aftersales.open"]): Promise<BuyerAfterSales> {
    return runCommand<"aftersales.open", BuyerAfterSales>("aftersales.open", payload);
  },

  saveInvoiceProfile(
    payload: CommandPayloads["invoice.profileSave"],
  ): Promise<InvoiceProfileItem> {
    return runCommand<"invoice.profileSave", InvoiceProfileItem>(
      "invoice.profileSave",
      payload,
    );
  },

  requestInvoice(payload: CommandPayloads["invoice.request"]): Promise<InvoiceRequestItem> {
    return runCommand<"invoice.request", InvoiceRequestItem>("invoice.request", payload);
  },

  async loadPickupCode(shipmentId: string): Promise<string> {
    const res = await rawRequest<{ code?: string }>(
      `/api/pickup-code/${encodeURIComponent(shipmentId)}`,
    );
    return res?.code ?? "";
  },

  loadTracking(shipmentId: string): Promise<TrackingResultView> {
    return rawRequest<TrackingResultView>(
      `/api/shipments/${encodeURIComponent(shipmentId)}/tracking`,
    );
  },

  async fetchOrderMediaObjectUrl(orderId: string, imageId: string): Promise<string> {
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
    if (getSessionEpoch() !== reqEpoch || readStoredSessionToken() !== currentToken) {
      const aborted = new Error("会话已变更，已取消加载订单图片");
      aborted.name = "AbortError";
      throw aborted;
    }
    return URL.createObjectURL(blob);
  },
};
