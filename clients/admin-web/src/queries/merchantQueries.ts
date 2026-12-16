import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import { formatAfterSalesSummary } from "../domain/afterSalesTimeline";
import { formatQuoteSummary } from "../domain/clearanceValidity";
import { formatShanghaiDateTime } from "../domain/dateTime";
import { normalizeSellerType } from "../domain/merchantEntry";
import { centsToYuan } from "../domain/money";
import { mapTradeOrder } from "../domain/orderModel";
import type {
  AssetLineRequestDTO,
  CategoryResponseDTO,
  ClearanceLotResponseDTO,
  CommandPayloads,
  DeliveryMethod,
  DisclosureRequestDTO,
  EnrichedAFTER_SALESStaff,
  EnrichedLISTINGSStaff,
  EnrichedQUOTESStaff,
  FinanceOrderResponseDTO,
  FulfillmentMode,
  InventoryItemResponseDTO,
  MerchantResponseDTO,
  MerchantTaxPolicyDTO,
  MixedBatchPolicyResponseDTO,
  PickupPointResponseDTO,
  SellerType,
  StorefrontFreightConfigResponseDTO,
  StorefrontResponseDTO,
  WholesaleOfferResponseDTO,
} from "../generated/contracts";
import { useAppQueryClient } from "../hooks/useAppQueryClient";
import { api } from "../services/api";
import { isRecord } from "../services/apiBoundary";
import { getCachedOrderMediaUrl } from "../services/apiCore";
import {
  formatClientError,
  httpClient,
  type PagedResponse,
  type UnifiedQueryPageParams,
} from "../services/httpClient";
import type {
  AfterSalesItem,
  CategoryOption,
  DashboardSummary,
  LiveUser,
  Order,
  PlatformInvoiceItem,
  Product,
  ProductStatus,
  Quote,
  ShopInfo,
  SupplierItem,
} from "../types";
import { isForbiddenQueryError } from "./financeQueries";
import {
  normalizeQueryUserId,
  normalizeTenantScopeId,
  queryKeys,
} from "./queryKeys";
import { merchantOpsQueryKeys } from "./merchantOpsQueries";
import { flattenInfinitePages } from "./supplierQueries";
import { useCommandMutation } from "./useCommandMutation";

export * from "./merchantOpsQueries";
export { flattenInfinitePages, isForbiddenQueryError };

/* ==========================================================================
   Domain View Types for Merchant Core Catalog & Storefront Settings
   ========================================================================== */

export interface MerchantWholesaleDetail {
  id: string;
  version: number;
  merchantId: string;
  spuId: string;
  skuCode: string;
  title: string;
  category: string;
  unit: string;
  baseUnit?: string;
  unitsPerPackage?: number;
  sampleUnitPriceCents?: number | null;
  maxSampleQty?: number | null;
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
  details: Readonly<Record<string, MerchantWholesaleDetail>>;
  inventoryKnownIds: string[];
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

export interface MerchantClearanceLotRecord {
  lotId: string;
  listingId: string;
  stockId: string;
  merchantId: string;
  title: string;
  category: string;
  saleMode: "PIECE" | "TAKE_ALL";
  assets: AssetLineRequestDTO[];
  unitOrLotPriceCents: number;
  negotiable: boolean;
  disclosure: DisclosureRequestDTO;
  deliveryMethods: DeliveryMethod[];
  deliveryFeeCents: number;
  expiresAt: string;
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostCents: number | null;
  baseUnit?: string;
  unitsPerPackage?: number;
  lotVersion: number;
  listingState: ProductStatus;
  effectiveState?: ProductStatus | "EXPIRED";
  expired?: boolean;
  listingVersion: number;
  reviewReason: string;
  publishedAt?: string | null;
  hasInventory: boolean;
  hasReserved?: boolean;
  soldTakeAll?: boolean;
  onHand: number;
  reserved: number;
  sold: number;
  refundRestockQuota?: number;
  inventoryVersion: number;
  imageUrl?: string;
}

export interface MerchantInventorySnapshot {
  id: string;
  version: number;
  merchantId: string;
  onHand: number;
  reserved: number;
  sold: number;
  refundRestockQuota: number;
  replenishable: boolean;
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
  freightConfig?: StorefrontFreightConfigResponseDTO | null;
}

export interface MerchantPickupPointItem {
  id: string;
  version: number;
  merchantId: string;
  name: string;
  address: string;
  contactPhone: string;
  businessHours: string;
  enabled: boolean;
  supportsHeavyClearance?: boolean;
  updatedAt: string;
}

export interface MerchantQualificationView {
  id: string;
  legalName: string;
  sellerType: SellerType;
  state: string;
  categories: string[];
  qualificationRef: string;
  payeeRef: string;
  reason: string;
  taxPolicy: MerchantTaxPolicyDTO;
  readinessState: string;
  readinessMissingItems: string[];
}

/* ==========================================================================
   Multi-Tenant Isolated Query Keys: ["merchant", userId, merchantId, resource, filters]
   ========================================================================== */

export const merchantQueryKeys = {
  all: () => queryKeys.merchant.all(),
  scope: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.scope(userId, merchantId),
  dashboardPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "dashboard"),
  dashboard: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    windowValue: "7d" | "30d",
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "dashboard", {
      window: windowValue,
    }),
  ordersPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "orders"),
  orders: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "orders"),
  quotesPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "quotes"),
  quotes: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "quotes"),
  afterSalesPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "afterSales"),
  afterSales: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "afterSales"),
  invoicesPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "invoices"),
  invoices: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "invoices"),
  wholesaleCatalogPrefix: (
    userId?: string | null,
    merchantId?: string | null,
  ) => queryKeys.merchant.resourcePrefix(userId, merchantId, "wholesaleCatalog"),
  wholesaleCatalog: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    canReadInventory = true,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "wholesaleCatalog", {
      canReadInventory,
    }),
  wholesaleDetailPrefix: (
    userId?: string | null,
    merchantId?: string | null,
  ) => queryKeys.merchant.resourcePrefix(userId, merchantId, "wholesaleDetail"),
  wholesaleDetail: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    offerId: string,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "wholesaleDetail", {
      offerId,
    }),
  mixedPoliciesPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "mixedPolicies"),
  mixedPolicies: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "mixedPolicies"),
  clearanceLotsPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "clearanceLots"),
  clearanceLots: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    canReadInventory = true,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "clearanceLots", {
      canReadInventory,
    }),
  clearanceDetailPrefix: (
    userId?: string | null,
    merchantId?: string | null,
  ) => queryKeys.merchant.resourcePrefix(userId, merchantId, "clearanceDetail"),
  clearanceDetail: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    lotId: string,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "clearanceDetail", {
      lotId,
    }),
  inventoryPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "inventoryItem"),
  inventoryCatalogPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "inventory"),
  inventoryItem: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    stockId: string,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "inventoryItem", {
      stockId,
    }),
  storefrontPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "storefront"),
  storefront: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    merchantState?: string,
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "storefront", {
      merchantState: merchantState ?? "ACTIVE",
    }),
  pickupPointsPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "pickupPoints"),
  pickupPoints: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "pickupPoints"),
  qualificationPrefix: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resourcePrefix(userId, merchantId, "qualification"),
  qualification: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "qualification"),
  suppliers: (userId?: string | null, merchantId?: string | null) =>
    queryKeys.merchant.resource(userId, merchantId, "suppliers"),
  sceneCategories: (
    userId: string | null | undefined,
    merchantId: string | null | undefined,
    scene: "WHOLESALE" | "CLEARANCE",
  ) =>
    queryKeys.merchant.resource(userId, merchantId, "sceneCategories", {
      scene,
    }),
  allCategories: (userId?: string | null) =>
    queryKeys.merchant.resource(userId, "global", "allCategories"),
  ...merchantOpsQueryKeys,
} as const;

/* ==========================================================================
   Pure Response Normalizers & Error Formatting
   ========================================================================== */

export function formatMerchantClientError(
  cause: unknown,
  fallback = "提交未成功，请核对信息后重试",
): string {
  return formatClientError(cause, "merchant", fallback);
}

function isAbortSignalError(cause: unknown): boolean {
  if (!cause || typeof cause !== "object") return false;
  const candidate = cause as { name?: unknown; code?: unknown };
  return (
    candidate.name === "AbortError" ||
    candidate.code === "ERR_CANCELED" ||
    candidate.code === 20
  );
}

function mapListingStatus(rawState: unknown): ProductStatus {
  const value = String(rawState ?? "");
  if (value === "PUBLISHED") return "PUBLISHED";
  if (value === "REJECTED") return "REJECTED";
  if (value === "SUSPENDED") return "SUSPENDED";
  return "PENDING_REVIEW";
}

export function normalizeMerchantSellerType(
  value: unknown,
  fallback: SellerType = "MERCHANT",
): SellerType {
  return (
    normalizeSellerType(typeof value === "string" ? value : undefined) ??
    fallback
  );
}

export interface MerchantSellerTypeMeta {
  readonly label: string;
  readonly color: "orange" | "blue" | "green";
  readonly desc: string;
}

export const MERCHANT_SELLER_TYPE_META: Readonly<
  Record<SellerType, MerchantSellerTypeMeta>
> = {
  SELF_OPERATED: {
    label: "自营",
    color: "orange",
    desc: "平台自营主体，由平台统一开票与质保",
  },
  FACTORY: {
    label: "工厂",
    color: "blue",
    desc: "认证源头工厂主体，直供批发与产能履约",
  },
  MERCHANT: {
    label: "商家",
    color: "green",
    desc: "认证贸易与渠道商家主体",
  },
};

export async function uploadMerchantProductEvidence(file: File): Promise<string> {
  const uploaded = await api.uploadEvidence(file, "PRODUCT");
  return String(uploaded.id);
}

const authorizedEvidenceInflight = new Map<string, Promise<string | null>>();

export async function fetchAuthorizedMerchantEvidenceUrl(
  evidenceId: string,
): Promise<string | null> {
  const normalizedId = evidenceId.trim();
  if (!normalizedId) return null;
  const cached = api.getCachedEvidenceUrl(normalizedId);
  if (cached) return cached;
  const pending = authorizedEvidenceInflight.get(normalizedId);
  if (pending) return pending;
  let settled = false;
  let task: Promise<string | null> | undefined;
  task = (async () => {
    try {
      const objectUrl = await api.fetchEvidenceObjectUrl(normalizedId);
      api.cacheEvidenceUrl(normalizedId, objectUrl);
      return api.getCachedEvidenceUrl(normalizedId) ?? objectUrl;
    } catch {
      return null;
    } finally {
      settled = true;
      if (task && authorizedEvidenceInflight.get(normalizedId) === task) {
        authorizedEvidenceInflight.delete(normalizedId);
      }
    }
  })();
  if (!settled) {
    authorizedEvidenceInflight.set(normalizedId, task);
  }
  return task;
}

const WHOLESALE_ACCENTS = ["mint", "dark", "orange", "purple"] as const;

export function normalizeMerchantWholesaleDetail(
  raw: WholesaleOfferResponseDTO,
): MerchantWholesaleDetail {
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
    baseUnit: raw?.baseUnit ? String(raw.baseUnit) : undefined,
    unitsPerPackage:
      raw?.unitsPerPackage != null ? Number(raw.unitsPerPackage) : 1,
    sampleUnitPriceCents:
      raw?.sampleUnitPriceCents == null
        ? null
        : Number(raw.sampleUnitPriceCents),
    maxSampleQty:
      raw?.maxSampleQty == null ? null : Number(raw.maxSampleQty),
    minOrderQty: Number(raw?.minOrderQty ?? 1),
    purchaseStep: Number(raw?.purchaseStep ?? 1),
    tiers: Array.isArray(raw?.tiers)
      ? raw.tiers.map((tier) => ({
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
}

export function normalizeMerchantMixedPolicy(
  raw: MixedBatchPolicyResponseDTO,
  fallbackMerchantId: string,
): MerchantMixedPolicy {
  return {
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? fallbackMerchantId),
    thresholdType:
      String(raw?.thresholdType ?? "QUANTITY") === "AMOUNT"
        ? "AMOUNT"
        : "QUANTITY",
    minimum: Number(raw?.minimum ?? 1),
    waiveSkuMinimum: Boolean(raw?.waiveSkuMinimum),
    quantityUnit: String(raw?.quantityUnit ?? ""),
    enabled: raw?.enabled !== false,
  };
}

export function normalizeMerchantInventorySnapshot(
  raw: InventoryItemResponseDTO,
  fallbackStockId: string,
): MerchantInventorySnapshot {
  return {
    id: String(raw?.id ?? fallbackStockId),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? ""),
    onHand: Number(raw?.onHand ?? 0),
    reserved: Number(raw?.reserved ?? 0),
    sold: Number(raw?.sold ?? 0),
    refundRestockQuota: Number(raw?.refundRestockQuota ?? 0),
    replenishable: Boolean(raw?.replenishable),
  };
}

export function normalizeMerchantPickupPoint(
  raw: PickupPointResponseDTO,
  fallbackMerchantId: string,
): MerchantPickupPointItem {
  return {
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? fallbackMerchantId),
    name: String(raw?.name ?? ""),
    address: String(raw?.address ?? ""),
    contactPhone: String(raw?.contactPhone ?? ""),
    businessHours: String(raw?.businessHours ?? ""),
    enabled: Boolean(raw?.enabled),
    supportsHeavyClearance: Boolean(raw?.supportsHeavyClearance),
    updatedAt: String(raw?.updatedAt ?? ""),
  };
}

/* ==========================================================================
   Transport Fetchers via Unified httpClient (surface: "merchant")
   ========================================================================== */

export async function fetchMerchantDashboardSummary(options: {
  merchantId: string;
  windowValue: "7d" | "30d";
  signal?: AbortSignal;
}): Promise<DashboardSummary | null> {
  if (!options.merchantId) return null;
  try {
    return await httpClient.request<DashboardSummary>(
      `/api/dashboard?scope=merchant&merchantId=${encodeURIComponent(options.merchantId)}&window=${encodeURIComponent(options.windowValue)}`,
      { signal: options.signal },
      { surface: "merchant" },
    );
  } catch (cause) {
    if (isForbiddenQueryError(cause)) return null;
    throw cause;
  }
}

export async function fetchMerchantOrdersPage(options: {
  merchantId: string;
  merchantName?: string;
  phone?: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<Order>> {
  if (!options.merchantId) return { items: [], nextCursor: null };
  const trimmedPhone = options.phone?.trim();
  const page = await httpClient.queryPage<FinanceOrderResponseDTO>({
    view: "orders",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    extraParams: trimmedPhone ? { phone: trimmedPhone } : undefined,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
  const nameMap = new Map<string, string>();
  if (options.merchantName) {
    nameMap.set(options.merchantId, options.merchantName);
  }
  return {
    items: page.items.map((row) =>
      mapTradeOrder(row, {
        merchantName: nameMap.get(row.merchantId ?? "") ?? "入驻商家",
        resolveCachedThumb: (orderId, evidenceId) =>
          getCachedOrderMediaUrl(orderId, evidenceId),
      }),
    ),
    nextCursor: page.nextCursor ?? null,
  };
}

export async function fetchMerchantQuotesPage(options: {
  merchantId: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<Quote>> {
  if (!options.merchantId) return { items: [], nextCursor: null };
  const page = await httpClient.queryPage<EnrichedQUOTESStaff>({
    view: "quotes",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    enrich: true,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
  const items = await Promise.all(
    page.items.map(async (row) => {
      if ("_lot" in row || "_lotTitle" in row) {
        return formatQuoteSummary(row, row._lot);
      }
      const lot = await httpClient
        .request<ClearanceLotResponseDTO>(
          `/api/resources/lots/${encodeURIComponent(row.lotId ?? "")}`,
          { signal: options.signal },
          { surface: "merchant" },
        )
        .catch(() => undefined);
      return formatQuoteSummary(row, lot);
    }),
  );
  return { items, nextCursor: page.nextCursor ?? null };
}

export async function fetchMerchantAfterSalesSummaryPage(options: {
  merchantId: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<AfterSalesItem>> {
  if (!options.merchantId) return { items: [], nextCursor: null };
  const page = await httpClient.queryPage<EnrichedAFTER_SALESStaff>({
    view: "aftersales",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    enrich: true,
    cursor: options.cursor ?? null,
    signal: options.signal,
  });
  const items = await Promise.all(
    page.items.map(async (row) => {
      if ("_order" in row) {
        return formatAfterSalesSummary(row, row._order);
      }
      const order = await httpClient
        .request<FinanceOrderResponseDTO>(
          `/api/resources/orders/${encodeURIComponent(row.orderId ?? "")}`,
          { signal: options.signal },
          { surface: "merchant" },
        )
        .catch(() => undefined);
      return formatAfterSalesSummary(row, order);
    }),
  );
  return { items, nextCursor: page.nextCursor ?? null };
}

export async function fetchMerchantWholesaleCatalogPage(options: {
  merchantId: string;
  canReadInventory?: boolean;
  fallbackMerchantName?: string;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<MerchantWholesaleCatalogPage> {
  if (!options.merchantId) {
    return {
      items: [],
      details: {},
      inventoryKnownIds: [],
      nextCursor: null,
    };
  }
  const canReadInv = options.canReadInventory !== false;
  const page = await httpClient.queryPage<EnrichedLISTINGSStaff>({
    view: "listings",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    enrich: true,
    cursor: options.cursor ?? null,
    signal: options.signal,
    extraParams: { scene: "WHOLESALE" },
  });

  const details: Record<string, MerchantWholesaleDetail> = {};
  const knownSet = new Set<string>();
  const items: Product[] = [];

  page.items.forEach((listing, index) => {
    if (String(listing?.scene ?? "").toUpperCase() !== "WHOLESALE") return;
    const rawDetail = listing?._detail;
    if (!rawDetail) return;
    const detail = normalizeMerchantWholesaleDetail(
      rawDetail as WholesaleOfferResponseDTO,
    );
    const offerId = detail.id || String(listing.targetId ?? listing.id ?? "");
    if (offerId) details[offerId] = detail;

    const rawInv = canReadInv ? (listing?._inventory ?? null) : null;
    const hasInv = rawInv != null;
    const onHand = hasInv ? Number(rawInv.onHand ?? 0) : 0;
    const reserved = hasInv ? Number(rawInv.reserved ?? 0) : 0;
    const sold = hasInv ? Number(rawInv.sold ?? 0) : 0;
    const availableStock = hasInv ? Math.max(0, onHand - reserved) : 0;
    const targetId = String(listing.targetId ?? offerId);
    if (hasInv) {
      knownSet.add(targetId);
      if (offerId) knownSet.add(offerId);
    }

    const tiers = detail.tiers.map((t) => ({
      threshold: t.threshold,
      unitPrice: centsToYuan(t.unitPriceCents),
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
    const detailUpdatedAt = isRecord(rawDetail)
      ? rawDetail.updatedAt
      : undefined;
    const rawUpdated = String(listing.publishedAt ?? detailUpdatedAt ?? "");
    const sellerType = normalizeSellerType(listing?._sellerType);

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
      merchantId: String(listing.merchantId ?? options.merchantId),
      merchantName:
        String(listing?._merchantName || "") ||
        options.fallbackMerchantName ||
        "当前商家",
      sellerType,
      category: detail.category || "GENERAL",
      price: priceYuan,
      stock: availableStock,
      sold,
      updatedAt: formatShanghaiDateTime(rawUpdated) || "刚刚更新",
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
        listingState === "REJECTED"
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
    inventoryKnownIds: Array.from(knownSet),
    nextCursor: page.nextCursor ?? null,
  };
}

export function flattenMerchantWholesalePages(
  pages: ReadonlyArray<MerchantWholesaleCatalogPage> | undefined,
): {
  items: Product[];
  details: Map<string, MerchantWholesaleDetail>;
  inventoryKnownIds: Set<string>;
} {
  const items: Product[] = [];
  const seenIds = new Set<string>();
  const details = new Map<string, MerchantWholesaleDetail>();
  const inventoryKnownIds = new Set<string>();

  if (!pages) {
    return { items, details, inventoryKnownIds };
  }
  for (const page of pages) {
    for (const item of page.items) {
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        items.push(item);
      }
    }
    for (const [k, v] of Object.entries(page.details)) {
      details.set(k, v);
    }
    for (const id of page.inventoryKnownIds) {
      inventoryKnownIds.add(id);
    }
  }
  return { items, details, inventoryKnownIds };
}

export async function fetchMerchantOfferDetail(
  offerId: string,
  signal?: AbortSignal,
): Promise<MerchantWholesaleDetail | null> {
  if (!offerId) return null;
  const raw = await httpClient.request<WholesaleOfferResponseDTO>(
    `/api/resources/offers/${encodeURIComponent(offerId)}`,
    { signal },
    { surface: "merchant" },
  );
  return raw ? normalizeMerchantWholesaleDetail(raw) : null;
}

export async function fetchMerchantMixedPolicies(
  merchantId: string,
  signal?: AbortSignal,
): Promise<MerchantMixedPolicy[]> {
  if (!merchantId) return [];
  const page = await httpClient.queryPage<MixedBatchPolicyResponseDTO>({
    view: "mixed",
    scope: "merchant",
    surface: "merchant",
    merchantId,
    signal,
  });
  return page.items.map((raw) => normalizeMerchantMixedPolicy(raw, merchantId));
}

export async function fetchMerchantClearanceLotsPage(options: {
  merchantId: string;
  canReadInventory?: boolean;
  cursor?: string | null;
  signal?: AbortSignal;
}): Promise<PagedResponse<MerchantClearanceLotRecord>> {
  if (!options.merchantId) {
    return { items: [], nextCursor: null };
  }
  const canReadInventory = options.canReadInventory !== false;
  const page = await httpClient.queryPage<EnrichedLISTINGSStaff>({
    view: "listings",
    scope: "merchant",
    surface: "merchant",
    merchantId: options.merchantId,
    enrich: true,
    extraParams: { scene: "CLEARANCE" },
    cursor: options.cursor ?? null,
    signal: options.signal,
  });

  const items: MerchantClearanceLotRecord[] = [];
  for (const listing of page.items) {
    if (String(listing?.scene ?? "").toUpperCase() !== "CLEARANCE") continue;
    const lot = listing?._detail as
      | ClearanceLotResponseDTO
      | null
      | undefined;
    if (!lot) continue;
    const targetId = String(listing.targetId ?? listing.id ?? "");
    const stockId = String(listing.stockId ?? targetId);
    const inventory = canReadInventory ? (listing?._inventory ?? null) : null;
    const hasInventory = canReadInventory && inventory != null;
    const saleMode: "PIECE" | "TAKE_ALL" =
      lot.saleMode === "TAKE_ALL" ? "TAKE_ALL" : "PIECE";
    const hasReserved =
      listing._hasReserved === true ||
      (hasInventory && Number(inventory.reserved ?? 0) > 0);
    const soldTakeAll =
      listing._soldTakeAll === true ||
      (hasInventory && saleMode === "TAKE_ALL" && Number(inventory.sold ?? 0) > 0);
    const assets: AssetLineRequestDTO[] = Array.isArray(lot.assets)
      ? lot.assets.map((asset) => ({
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
    const imgs = Array.isArray(lot.disclosure?.images)
      ? lot.disclosure.images.map(String)
      : [];
    const firstImg = imgs[0] ?? "";
    const lid = String(listing.id ?? "");
    const notExp =
      !lot.expiresAt || new Date(String(lot.expiresAt)).getTime() > Date.now();
    const imageUrl = !firstImg
      ? undefined
      : lid && String(listing.state) === "PUBLISHED" && merchantActive && notExp
        ? api.publicMediaUrl(lid, firstImg)
        : api.getCachedEvidenceUrl(firstImg);

    items.push({
      lotId: String(lot.id ?? targetId),
      listingId: String(listing.id ?? targetId),
      stockId,
      merchantId: String(lot.merchantId ?? options.merchantId),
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
        images: imgs,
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
      baseUnit: lot.baseUnit ? String(lot.baseUnit) : undefined,
      unitsPerPackage:
        lot.unitsPerPackage != null ? Number(lot.unitsPerPackage) : 1,
      lotVersion: Number(lot.version ?? 0),
      listingState: mapListingStatus(listing.state),
      effectiveState:
        listing._effectiveState === "EXPIRED"
          ? "EXPIRED"
          : mapListingStatus(listing._effectiveState ?? listing.state),
      expired: listing._expired === true,
      listingVersion: Number(listing.version ?? 0),
      reviewReason: String(listing.reviewReason ?? ""),
      publishedAt: listing.publishedAt ? String(listing.publishedAt) : null,
      hasInventory,
      hasReserved,
      soldTakeAll,
      onHand: hasInventory ? Number(inventory.onHand ?? 0) : 0,
      reserved: hasInventory ? Number(inventory.reserved ?? 0) : 0,
      sold: hasInventory ? Number(inventory.sold ?? 0) : 0,
      refundRestockQuota: hasInventory
        ? Number(inventory.refundRestockQuota ?? 0)
        : undefined,
      inventoryVersion: hasInventory ? Number(inventory.version ?? 0) : 0,
      imageUrl,
    });
  }
  return { items, nextCursor: page.nextCursor ?? null };
}

export function flattenMerchantClearancePages(
  pages?: ReadonlyArray<PagedResponse<MerchantClearanceLotRecord>>,
): MerchantClearanceLotRecord[] {
  if (!pages?.length) return [];
  const seen = new Set<string>();
  const merged: MerchantClearanceLotRecord[] = [];
  for (const page of pages) {
    for (const item of page.items) {
      const key = item.listingId || item.lotId;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(item);
      }
    }
  }
  return merged;
}

export async function fetchMerchantClearanceDetail(
  lotId: string,
  signal?: AbortSignal,
): Promise<ClearanceLotResponseDTO | null> {
  if (!lotId) return null;
  try {
    return await httpClient.request<ClearanceLotResponseDTO>(
      `/api/resources/lots/${encodeURIComponent(lotId)}`,
      { signal },
      { surface: "merchant" },
    );
  } catch (cause) {
    if (isAbortSignalError(cause)) throw cause;
    return null;
  }
}

export async function fetchMerchantInventoryItem(
  stockId: string,
  signal?: AbortSignal,
): Promise<MerchantInventorySnapshot> {
  const raw = await httpClient.request<InventoryItemResponseDTO>(
    `/api/resources/inventory/${encodeURIComponent(stockId)}`,
    { signal },
    { surface: "merchant" },
  );
  return normalizeMerchantInventorySnapshot(raw, stockId);
}

const MAX_MERCHANT_CURSOR_PAGES = 50;

async function queryAllMerchantPages<T>(
  params: Omit<UnifiedQueryPageParams, "cursor">,
  maxPages = MAX_MERCHANT_CURSOR_PAGES,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  const seenCursors = new Set<string>();
  const pageCap = Number.isFinite(maxPages)
    ? Math.max(1, Math.floor(maxPages))
    : 1;
  for (let pageIdx = 0; pageIdx < pageCap; pageIdx += 1) {
    const page: PagedResponse<T> = await httpClient.queryPage<T>({
      ...params,
      ...(cursor ? { cursor } : {}),
    });
    items.push(...page.items);
    const next: string =
      typeof page.nextCursor === "string" ? page.nextCursor.trim() : "";
    if (!next || seenCursors.has(next)) {
      break;
    }
    seenCursors.add(next);
    cursor = next;
  }
  return items;
}

export async function fetchMerchantStorefront(options: {
  merchantId: string;
  fallbackSellerType?: unknown;
  fallbackName?: string;
  merchantState?: string;
  signal?: AbortSignal;
}): Promise<MerchantStorefrontView> {
  const fallbackName = options.fallbackName || "未命名店铺";
  let publicShop: ShopInfo | null = null;
  let publicShopNotFound = false;
  try {
    publicShop = await httpClient.request<ShopInfo | null>(
      `/api/shops/${encodeURIComponent(options.merchantId)}`,
      { signal: options.signal },
      { surface: "merchant" },
    );
  } catch (error) {
    if (isAbortSignalError(error)) throw error;
    const status = (error as { status?: number } | undefined)?.status;
    const code = (error as { code?: string } | undefined)?.code;
    if (status !== 404 && code !== "NOT_FOUND") {
      throw error;
    }
    publicShopNotFound = true;
  }

  if (publicShopNotFound) {
    if (
      options.merchantState === "APPLIED" ||
      options.merchantState === "REJECTED"
    ) {
      return {
        merchantId: options.merchantId,
        sellerType: normalizeMerchantSellerType(options.fallbackSellerType),
        shopName: fallbackName,
        logoRef: "",
        intro: "",
        servicePhone: "",
        pickupAddress: "",
        categories: [],
      };
    }
    const sf = await httpClient.request<StorefrontResponseDTO>(
      `/api/resources/storefronts/${encodeURIComponent(options.merchantId)}`,
      { signal: options.signal },
      { surface: "merchant" },
    );
    return {
      merchantId: options.merchantId,
      sellerType: normalizeMerchantSellerType(options.fallbackSellerType),
      shopName: String(sf?.shopName || fallbackName),
      logoRef: String(sf?.logoRef ?? ""),
      intro: String(sf?.intro ?? ""),
      servicePhone: String(sf?.servicePhone ?? ""),
      pickupAddress: String(sf?.pickupAddress ?? ""),
      categories: [],
      freightConfig: sf?.freightConfig ?? null,
    };
  }

  let sfResource: StorefrontResponseDTO | null = null;
  try {
    sfResource = await httpClient.request<StorefrontResponseDTO | null>(
      `/api/resources/storefronts/${encodeURIComponent(options.merchantId)}`,
      { signal: options.signal },
      { surface: "merchant" },
    );
  } catch (sfError) {
    if (isAbortSignalError(sfError)) throw sfError;
    const sfStatus = (sfError as { status?: number } | undefined)?.status;
    const sfCode = (sfError as { code?: string } | undefined)?.code;
    if (
      isForbiddenQueryError(sfError) ||
      sfStatus === 404 ||
      sfCode === "NOT_FOUND"
    ) {
      sfResource = null;
    } else {
      throw sfError;
    }
  }

  return {
    merchantId: String(publicShop?.merchantId || options.merchantId),
    sellerType: normalizeMerchantSellerType(
      publicShop?.sellerType ?? options.fallbackSellerType,
    ),
    shopName: String(publicShop?.shopName || fallbackName),
    logoRef: String(publicShop?.logoRef ?? ""),
    intro: String(publicShop?.intro ?? ""),
    servicePhone: String(publicShop?.servicePhone ?? ""),
    pickupAddress: String(publicShop?.pickupAddress ?? ""),
    categories: Array.isArray(publicShop?.categories)
      ? publicShop.categories.map(String)
      : [],
    freightConfig: sfResource?.freightConfig ?? null,
  };
}

export async function fetchMerchantPickupPoints(
  merchantId: string,
  signal?: AbortSignal,
): Promise<MerchantPickupPointItem[]> {
  if (!merchantId) return [];
  const items = await queryAllMerchantPages<PickupPointResponseDTO>({
    view: "pickupPoints",
    scope: "merchant",
    surface: "merchant",
    merchantId,
    signal,
  });
  return items.map((raw) => normalizeMerchantPickupPoint(raw, merchantId));
}

export async function fetchMerchantQualification(
  merchantId: string,
  signal?: AbortSignal,
): Promise<MerchantQualificationView | null> {
  if (!merchantId) return null;
  try {
    const raw = await httpClient.request<
      Partial<MerchantResponseDTO> & { reason?: string }
    >(
      `/api/resources/merchants/${encodeURIComponent(merchantId)}`,
      { signal },
      { surface: "merchant" },
    );
    if (!raw) return null;
    const sellerType = normalizeMerchantSellerType(raw.sellerType);
    const defaultPolicy: MerchantTaxPolicyDTO = {
      supportedInvoiceTypes:
        sellerType === "SELF_OPERATED" ? ["NORMAL", "SPECIAL"] : [],
      priceTaxInclusive: true,
      freightInvoicable: true,
      issueLeadDays: 7,
    };
    const rawPolicy = raw.taxPolicy;
    const taxPolicy: MerchantTaxPolicyDTO = rawPolicy
      ? {
          supportedInvoiceTypes: Array.isArray(rawPolicy.supportedInvoiceTypes)
            ? rawPolicy.supportedInvoiceTypes.map(String)
            : defaultPolicy.supportedInvoiceTypes,
          priceTaxInclusive:
            typeof rawPolicy.priceTaxInclusive === "boolean"
              ? rawPolicy.priceTaxInclusive
              : true,
          freightInvoicable:
            typeof rawPolicy.freightInvoicable === "boolean"
              ? rawPolicy.freightInvoicable
              : true,
          issueLeadDays:
            typeof rawPolicy.issueLeadDays === "number" &&
            rawPolicy.issueLeadDays > 0
              ? rawPolicy.issueLeadDays
              : 7,
        }
      : defaultPolicy;
    return {
      id: String(raw.id ?? merchantId),
      legalName: String(raw.legalName ?? ""),
      sellerType,
      state: String(raw.state ?? "ACTIVE"),
      categories: Array.isArray(raw.categories)
        ? raw.categories.map(String)
        : [],
      qualificationRef: String(raw.qualificationRef ?? ""),
      payeeRef: String(raw.payeeRef ?? ""),
      reason: typeof raw.reason === "string" ? raw.reason.trim() : "",
      taxPolicy,
      readinessState:
        typeof raw.readinessState === "string" && raw.readinessState.trim()
          ? raw.readinessState.trim()
          : String(raw.state ?? "ACTIVE") === "ACTIVE"
            ? raw.payeeRef
              ? "READY_FOR_TRADE"
              : "APPROVED_PENDING_PAYEE"
            : String(raw.state ?? "ACTIVE"),
      readinessMissingItems: Array.isArray(raw.readinessMissingItems)
        ? raw.readinessMissingItems.map(String)
        : [],
    };
  } catch (cause) {
    if (isAbortSignalError(cause)) throw cause;
    if (
      isForbiddenQueryError(cause) ||
      (cause as { status?: number } | undefined)?.status === 404
    ) {
      return null;
    }
    throw cause;
  }
}

export async function fetchMerchantInvoices(
  merchantId: string,
  signal?: AbortSignal,
): Promise<PlatformInvoiceItem[]> {
  if (!merchantId) return [];
  try {
    return await queryAllMerchantPages<PlatformInvoiceItem>({
      view: "invoices",
      scope: "merchant",
      merchantId,
      enrich: true,
      signal,
      surface: "merchant",
    });
  } catch (cause) {
    if (isAbortSignalError(cause)) throw cause;
    if (isForbiddenQueryError(cause)) return [];
    throw cause;
  }
}

export async function fetchMerchantSuppliers(
  merchantId: string,
  signal?: AbortSignal,
): Promise<SupplierItem[]> {
  if (!merchantId) return [];
  try {
    return await queryAllMerchantPages<SupplierItem>({
      view: "suppliers",
      scope: "merchant",
      surface: "merchant",
      merchantId,
      signal,
    });
  } catch (cause) {
    if (isAbortSignalError(cause)) throw cause;
    if (isForbiddenQueryError(cause)) return [];
    throw cause;
  }
}

export async function fetchMerchantSceneCategories(
  scene: "WHOLESALE" | "CLEARANCE",
  signal?: AbortSignal,
): Promise<CategoryOption[]> {
  try {
    const items = await httpClient.request<
      Array<CategoryResponseDTO & Pick<CategoryOption, "scenes">>
    >(
      `/api/categories?scene=${encodeURIComponent(scene)}`,
      { signal },
      { surface: "merchant" },
    );
    return items.filter((item) => item.enabled !== false);
  } catch (cause) {
    if (isAbortSignalError(cause)) throw cause;
    return [];
  }
}

/* ==========================================================================
   Strong-Typed queryOptions & infiniteQueryOptions
   ========================================================================== */

export function merchantDashboardSummaryQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  windowValue: "7d" | "30d",
  enabled = true,
) {
  const mid = merchantId ?? "";
  const normalizedUserId = normalizeQueryUserId(userId);
  const normalizedMerchantId = normalizeTenantScopeId(mid);
  return queryOptions<DashboardSummary | null>({
    queryKey: merchantQueryKeys.dashboard(userId, mid, windowValue),
    enabled: enabled && Boolean(mid),
    placeholderData: (previousData, previousQuery) => {
      if (!previousData || !previousQuery) return undefined;
      const prevKey = previousQuery.queryKey;
      if (
        prevKey[0] === "merchant" &&
        prevKey[1] === normalizedUserId &&
        prevKey[2] === normalizedMerchantId &&
        prevKey[3] === "dashboard" &&
        previousData.scope === "merchant" &&
        (!previousData.merchantId || previousData.merchantId === mid)
      ) {
        return previousData;
      }
      return undefined;
    },
    queryFn: ({ signal }) =>
      fetchMerchantDashboardSummary({
        merchantId: mid,
        windowValue,
        signal,
      }),
  });
}

export function merchantOrdersInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: { enabled?: boolean; merchantName?: string; phone?: string } = {},
) {
  const mid = merchantId ?? "";
  const trimmedPhone = options.phone?.trim() || "";
  return infiniteQueryOptions<PagedResponse<Order>>({
    queryKey: trimmedPhone
      ? [...merchantQueryKeys.orders(userId, mid), { phone: trimmedPhone }]
      : merchantQueryKeys.orders(userId, mid),
    enabled: (options.enabled ?? true) && Boolean(mid),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantOrdersPage({
        merchantId: mid,
        merchantName: options.merchantName,
        phone: trimmedPhone || undefined,
        cursor: typeof pageParam === "string" ? pageParam : null,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function merchantQuotesInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return infiniteQueryOptions<PagedResponse<Quote>>({
    queryKey: merchantQueryKeys.quotes(userId, mid),
    enabled: enabled && Boolean(mid),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantQuotesPage({
        merchantId: mid,
        cursor: typeof pageParam === "string" ? pageParam : null,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function merchantAfterSalesInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return infiniteQueryOptions<PagedResponse<AfterSalesItem>>({
    queryKey: merchantQueryKeys.afterSales(userId, mid),
    enabled: enabled && Boolean(mid),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantAfterSalesSummaryPage({
        merchantId: mid,
        cursor: typeof pageParam === "string" ? pageParam : null,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function merchantWholesaleCatalogInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: {
    enabled?: boolean;
    canReadInventory?: boolean;
    fallbackMerchantName?: string;
  } = {},
) {
  const mid = merchantId ?? "";
  const canReadInventory = options.canReadInventory ?? true;
  return infiniteQueryOptions<MerchantWholesaleCatalogPage>({
    queryKey: merchantQueryKeys.wholesaleCatalog(userId, mid, canReadInventory),
    enabled: (options.enabled ?? true) && Boolean(mid),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantWholesaleCatalogPage({
        merchantId: mid,
        canReadInventory,
        fallbackMerchantName: options.fallbackMerchantName,
        cursor: typeof pageParam === "string" ? pageParam : null,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function merchantOfferDetailQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  offerId: string,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<MerchantWholesaleDetail | null>({
    queryKey: merchantQueryKeys.wholesaleDetail(userId, mid, offerId),
    enabled: enabled && Boolean(mid) && Boolean(offerId),
    queryFn: ({ signal }) => fetchMerchantOfferDetail(offerId, signal),
  });
}

export function merchantMixedPoliciesQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<MerchantMixedPolicy[]>({
    queryKey: merchantQueryKeys.mixedPolicies(userId, mid),
    enabled: enabled && Boolean(mid),
    queryFn: ({ signal }) => fetchMerchantMixedPolicies(mid, signal),
  });
}

export function merchantClearanceLotsInfiniteQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: {
    enabled?: boolean;
    canReadInventory?: boolean;
  } = {},
) {
  const mid = merchantId ?? "";
  const canReadInventory = options.canReadInventory ?? true;
  return infiniteQueryOptions<PagedResponse<MerchantClearanceLotRecord>>({
    queryKey: merchantQueryKeys.clearanceLots(userId, mid, canReadInventory),
    enabled: (options.enabled ?? true) && Boolean(mid),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchMerchantClearanceLotsPage({
        merchantId: mid,
        canReadInventory,
        cursor: typeof pageParam === "string" ? pageParam : null,
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function merchantClearanceDetailQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  lotId: string,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<ClearanceLotResponseDTO | null>({
    queryKey: merchantQueryKeys.clearanceDetail(userId, mid, lotId),
    enabled: enabled && Boolean(mid) && Boolean(lotId),
    queryFn: ({ signal }) => fetchMerchantClearanceDetail(lotId, signal),
  });
}

export function merchantInventoryItemQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  stockId: string,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<MerchantInventorySnapshot>({
    queryKey: merchantQueryKeys.inventoryItem(userId, mid, stockId),
    enabled: enabled && Boolean(stockId),
    queryFn: ({ signal }) => fetchMerchantInventoryItem(stockId, signal),
  });
}

export function merchantStorefrontQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: {
    enabled?: boolean;
    merchantState?: string;
    fallbackSellerType?: unknown;
    fallbackName?: string;
  } = {},
) {
  const mid = merchantId ?? "";
  return queryOptions<MerchantStorefrontView>({
    queryKey: merchantQueryKeys.storefront(userId, mid, options.merchantState),
    enabled: (options.enabled ?? true) && Boolean(mid),
    queryFn: ({ signal }) =>
      fetchMerchantStorefront({
        merchantId: mid,
        merchantState: options.merchantState,
        fallbackSellerType: options.fallbackSellerType,
        fallbackName: options.fallbackName,
        signal,
      }),
  });
}

export function merchantPickupPointsQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<MerchantPickupPointItem[]>({
    queryKey: merchantQueryKeys.pickupPoints(userId, mid),
    enabled: enabled && Boolean(mid),
    queryFn: ({ signal }) => fetchMerchantPickupPoints(mid, signal),
  });
}

export function merchantQualificationQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<MerchantQualificationView | null>({
    queryKey: merchantQueryKeys.qualification(userId, mid),
    enabled: enabled && Boolean(mid),
    queryFn: ({ signal }) => fetchMerchantQualification(mid, signal),
  });
}

export function merchantSuppliersQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  const mid = merchantId ?? "";
  return queryOptions<SupplierItem[]>({
    queryKey: merchantQueryKeys.suppliers(userId, mid),
    enabled: enabled && Boolean(mid),
    queryFn: ({ signal }) => fetchMerchantSuppliers(mid, signal),
  });
}

export function merchantSceneCategoriesQueryOptions(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  scene: "WHOLESALE" | "CLEARANCE",
  enabled = true,
) {
  return queryOptions<CategoryOption[]>({
    queryKey: merchantQueryKeys.sceneCategories(userId, merchantId, scene),
    enabled,
    staleTime: 60_000,
    queryFn: ({ signal }) => fetchMerchantSceneCategories(scene, signal),
  });
}

/* ==========================================================================
   React Query Hooks (wired to App QueryClient)
   ========================================================================== */

export function useMerchantDashboardSummaryQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  windowValue: "7d" | "30d",
  enabled = true,
) {
  return useQuery(
    merchantDashboardSummaryQueryOptions(
      userId,
      merchantId,
      windowValue,
      enabled,
    ),
    useAppQueryClient(),
  );
}

export function useMerchantOrdersQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: { enabled?: boolean; merchantName?: string; phone?: string } = {},
) {
  return useInfiniteQuery(
    merchantOrdersInfiniteQueryOptions(userId, merchantId, options),
    useAppQueryClient(),
  );
}

export function useMerchantQuotesQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useInfiniteQuery(
    merchantQuotesInfiniteQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantAfterSalesSummaryQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useInfiniteQuery(
    merchantAfterSalesInfiniteQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantWholesaleCatalogQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: {
    enabled?: boolean;
    canReadInventory?: boolean;
    fallbackMerchantName?: string;
  } = {},
) {
  return useInfiniteQuery(
    merchantWholesaleCatalogInfiniteQueryOptions(userId, merchantId, options),
    useAppQueryClient(),
  );
}

export function useMerchantOfferDetailQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  offerId: string,
  enabled = true,
) {
  return useQuery(
    merchantOfferDetailQueryOptions(userId, merchantId, offerId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantMixedPoliciesQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useQuery(
    merchantMixedPoliciesQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantClearanceLotsQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: { enabled?: boolean; canReadInventory?: boolean } = {},
) {
  return useInfiniteQuery(
    merchantClearanceLotsInfiniteQueryOptions(userId, merchantId, options),
    useAppQueryClient(),
  );
}

export function useMerchantClearanceDetailQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  lotId: string,
  enabled = true,
) {
  return useQuery(
    merchantClearanceDetailQueryOptions(userId, merchantId, lotId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantInventoryItemQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  stockId: string,
  enabled = true,
) {
  return useQuery(
    merchantInventoryItemQueryOptions(userId, merchantId, stockId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantStorefrontQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  options: {
    enabled?: boolean;
    merchantState?: string;
    fallbackSellerType?: unknown;
    fallbackName?: string;
  } = {},
) {
  return useQuery(
    merchantStorefrontQueryOptions(userId, merchantId, options),
    useAppQueryClient(),
  );
}

export function useMerchantPickupPointsQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useQuery(
    merchantPickupPointsQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantQualificationQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useQuery(
    merchantQualificationQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantSuppliersQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useQuery(
    merchantSuppliersQueryOptions(userId, merchantId, enabled),
    useAppQueryClient(),
  );
}

export function useMerchantSceneCategoriesQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  scene: "WHOLESALE" | "CLEARANCE",
  enabled = true,
) {
  return useQuery(
    merchantSceneCategoriesQueryOptions(userId, merchantId, scene, enabled),
    useAppQueryClient(),
  );
}

/* ==========================================================================
   Command Mutations (useCommandMutation with synchronous mutex + targeted invalidation)
   ========================================================================== */

export async function createWholesaleOfferWithKey(
  payload: CommandPayloads["wholesale.create"],
  idempotencyKey: string,
): Promise<WholesaleOfferResponseDTO> {
  return httpClient.command("wholesale.create", payload, {
    surface: "merchant",
    idempotencyKey,
  });
}

export function useCreateWholesaleOfferMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    {
      payload: CommandPayloads["wholesale.create"];
      idempotencyKey?: string;
    },
    WholesaleOfferResponseDTO
  >({
    mutationFn: ({ payload, idempotencyKey }) =>
      httpClient.command("wholesale.create", payload, {
        surface: "merchant",
        idempotencyKey,
      }),
    invalidateKeys: [
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useRepriceWholesaleOfferMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "wholesale.reprice",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.wholesaleDetailPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useReviseWholesaleOfferMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    {
      /**
       * 已由后端 `wholesale.revise` 单事务原子处理在售自动下架，保留可选字段仅用于调用签名向后兼容。
       */
      autoSuspendListingId?: string;
      payload: CommandPayloads["wholesale.revise"];
    },
    MerchantWholesaleDetail
  >({
    mutationFn: async ({ payload }) => {
      const raw = await httpClient.command("wholesale.revise", payload, {
        surface: "merchant",
      });
      return normalizeMerchantWholesaleDetail(raw);
    },
    invalidateKeys: [
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.wholesaleDetailPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useCreateMixedBatchPolicyMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    CommandPayloads["wholesale.mixed"],
    MerchantMixedPolicy
  >({
    mutationFn: async (payload) => {
      const raw = await httpClient.command("wholesale.mixed", payload, {
        surface: "merchant",
      });
      return normalizeMerchantMixedPolicy(raw, payload.merchantId);
    },
    invalidateKeys: [
      merchantQueryKeys.mixedPoliciesPrefix(userId, merchantId),
    ],
  });
}

export function useCreateClearanceLotMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "clearance.create",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useReviseClearanceLotMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "clearance.revise",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
      merchantQueryKeys.clearanceDetailPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useAdjustMerchantInventoryMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    CommandPayloads["inventory.adjust"],
    MerchantInventorySnapshot
  >({
    mutationFn: async (payload) => {
      const raw = await httpClient.command("inventory.adjust", payload, {
        surface: "merchant",
      });
      return normalizeMerchantInventorySnapshot(raw, payload.stockId);
    },
    invalidateKeys: [
      merchantQueryKeys.inventoryPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useSuspendMerchantListingMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "listing.suspend",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useResubmitMerchantListingMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "listing.resubmit",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export function useArchiveMerchantListingMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "listing.archive",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
      merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
      merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
      merchantQueryKeys.dashboardPrefix(userId, merchantId),
    ],
  });
}

export interface BatchMerchantListingFailure {
  listingId: string;
  reason: string;
}

export interface BatchMerchantListingResult {
  succeededCount: number;
  failedCount: number;
  succeededListingIds: string[];
  failedItems: BatchMerchantListingFailure[];
}

export function useBatchMerchantListingMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    {
      action: "suspend" | "resubmit";
      listingIds: readonly string[];
      reason?: string;
    },
    BatchMerchantListingResult
  >({
    mutationFn: async ({ action, listingIds, reason }) => {
      const succeededListingIds: string[] = [];
      const failedItems: BatchMerchantListingFailure[] = [];
      for (const listingId of listingIds) {
        try {
          if (action === "suspend") {
            await httpClient.command(
              "listing.suspend",
              { listingId, reason: reason ?? "工作台下架" },
              { surface: "merchant" },
            );
          } else {
            await httpClient.command(
              "listing.resubmit",
              { listingId },
              { surface: "merchant" },
            );
          }
          succeededListingIds.push(listingId);
        } catch (cause) {
          failedItems.push({
            listingId,
            reason: formatMerchantClientError(
              cause,
              action === "suspend" ? "下架商品失败" : "重新提审失败",
            ),
          });
        }
      }
      return {
        succeededCount: succeededListingIds.length,
        failedCount: failedItems.length,
        succeededListingIds,
        failedItems,
      };
    },
    invalidateKeys: (result) =>
      result.succeededCount > 0
        ? [
            merchantQueryKeys.wholesaleCatalogPrefix(userId, merchantId),
            merchantQueryKeys.clearanceLotsPrefix(userId, merchantId),
            merchantQueryKeys.inventoryCatalogPrefix(userId, merchantId),
            merchantQueryKeys.dashboardPrefix(userId, merchantId),
          ]
        : [],
  });
}

export function useMerchantInvoicesQuery(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: merchantQueryKeys.invoices(userId, merchantId),
    queryFn: ({ signal }) => fetchMerchantInvoices(merchantId ?? "", signal),
    enabled: Boolean(enabled && merchantId),
  });
}

export function useSaveMerchantTaxPolicyMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "merchant.taxPolicy",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.qualificationPrefix(userId, merchantId),
      merchantQueryKeys.storefrontPrefix(userId, merchantId),
    ],
  });
}

export function useMerchantIssueInvoiceMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "invoice.issue",
    surface: "merchant",
    invalidateKeys: [merchantQueryKeys.invoicesPrefix(userId, merchantId)],
  });
}

export function useMerchantRejectInvoiceMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "invoice.reject",
    surface: "merchant",
    invalidateKeys: [merchantQueryKeys.invoicesPrefix(userId, merchantId)],
  });
}

export function useMerchantMarkRedFlushedMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "invoice.markRedFlushed",
    surface: "merchant",
    invalidateKeys: [merchantQueryKeys.invoicesPrefix(userId, merchantId)],
  });
}

export function useSaveMerchantStorefrontMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "merchant.storefront",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.storefrontPrefix(userId, merchantId),
    ],
  });
}

export function useSaveStorefrontFreightPolicyMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation({
    command: "merchant.freightPolicy",
    surface: "merchant",
    invalidateKeys: [
      merchantQueryKeys.storefrontPrefix(userId, merchantId),
    ],
  });
}

export function useCreateMerchantPickupPointMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    CommandPayloads["merchant.pickupPointCreate"],
    MerchantPickupPointItem
  >({
    mutationFn: async (payload) => {
      const raw = await httpClient.command(
        "merchant.pickupPointCreate",
        payload,
        { surface: "merchant" },
      );
      return normalizeMerchantPickupPoint(raw, payload.merchantId);
    },
    invalidateKeys: [
      merchantQueryKeys.pickupPointsPrefix(userId, merchantId),
    ],
  });
}

export function useUpdateMerchantPickupPointMutation(
  userId: string | null | undefined,
  merchantId: string | null | undefined,
) {
  return useCommandMutation<
    CommandPayloads["merchant.pickupPointUpdate"],
    MerchantPickupPointItem
  >({
    mutationFn: async (payload) => {
      const raw = await httpClient.command(
        "merchant.pickupPointUpdate",
        payload,
        { surface: "merchant" },
      );
      return normalizeMerchantPickupPoint(raw, merchantId ?? "");
    },
    invalidateKeys: [
      merchantQueryKeys.pickupPointsPrefix(userId, merchantId),
    ],
  });
}

export async function fetchAllEnabledCategories(
  signal?: AbortSignal,
): Promise<CategoryOption[]> {
  try {
    const items = await httpClient.request<
      Array<CategoryResponseDTO & Pick<CategoryOption, "scenes">>
    >("/api/categories", { signal }, { surface: "merchant" });
    return items.filter((item) => item.enabled !== false);
  } catch (cause) {
    if (isAbortSignalError(cause)) throw cause;
    return [];
  }
}

export function merchantAllCategoriesQueryOptions(
  userId?: string | null,
  enabled = true,
) {
  return queryOptions<CategoryOption[]>({
    queryKey: merchantQueryKeys.allCategories(userId),
    enabled,
    staleTime: 60_000,
    queryFn: ({ signal }) => fetchAllEnabledCategories(signal),
  });
}

export function useMerchantAllCategoriesQuery(
  userId?: string | null,
  enabled = true,
) {
  return useQuery(
    merchantAllCategoriesQueryOptions(userId, enabled),
    useAppQueryClient(),
  );
}

export interface SubmitMerchantOnboardingInput {
  isResubmit: boolean;
  rejectedMerchantId?: string;
  legalName: string;
  categories: string[];
  existingQualificationRef: string;
  qualificationFile: File | null;
}

export function useSubmitMerchantOnboardingMutation(
  userId?: string | null,
) {
  return useCommandMutation<SubmitMerchantOnboardingInput, LiveUser>({
    mutationFn: async ({
      isResubmit,
      rejectedMerchantId,
      legalName,
      categories,
      existingQualificationRef,
      qualificationFile,
    }) => {
      let qualificationRef = existingQualificationRef;
      if (qualificationFile) {
        const proof = await api.uploadEvidence(
          qualificationFile,
          "QUALIFICATION",
        );
        qualificationRef = String(proof.id);
      }
      if (isResubmit && rejectedMerchantId) {
        await httpClient.command(
          "merchant.resubmit",
          {
            merchantId: rejectedMerchantId,
            qualificationRef,
            categories,
          },
          { surface: "buyer" },
        );
      } else {
        await httpClient.command(
          "merchant.apply",
          {
            legalName: legalName.trim(),
            qualificationRef,
            categories,
          },
          { surface: "buyer" },
        );
      }
      return api.me();
    },
    invalidateKeys: (_user, vars) =>
      vars.rejectedMerchantId
        ? [merchantQueryKeys.scope(userId, vars.rejectedMerchantId)]
        : [],
  });
}
