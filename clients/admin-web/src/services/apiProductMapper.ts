import { formatShanghaiDateTime } from "../domain/dateTime";
import { normalizeSellerType } from "../domain/merchantEntry";
import { centsToYuan } from "../domain/money";
import { resolveClearanceLotState } from "../domain/clearanceValidity";
import type {
  CategoryOption,
  DeliveryMethod,
  FulfillmentMode,
  Product,
  ProductMode,
  ProductStatus,
  SellerType,
} from "../types";
import type {
  CategoryResponseDTO,
  ClearanceLotResponseDTO,
  EnrichedLISTINGSStaff,
  InventoryItemResponseDTO,
  WholesaleOfferResponseDTO,
} from "../generated/contracts";
import { configuredBase, getCachedEvidenceUrl } from "./apiCore";

const firstGlyph = (value: string) => value.trim().slice(0, 1) || "货";

const accentFor = (scene: string, index: number) =>
  scene === "CLEARANCE"
    ? ["ice", "steel", "blue", "wood"][index % 4]
    : ["mint", "dark", "orange", "purple"][index % 4];

export const normalizeListingStatus = (rawState: unknown): ProductStatus => {
  const state = String(rawState ?? "");
  return state === "PUBLISHED"
    ? "PUBLISHED"
    : state === "REJECTED"
      ? "REJECTED"
      : state === "SUSPENDED"
        ? "SUSPENDED"
        : state === "ARCHIVED"
          ? "ARCHIVED"
          : "PENDING_REVIEW";
};

const statusOf = normalizeListingStatus;

type ListingDetail = EnrichedLISTINGSStaff["_detail"];

function isWholesaleDetail(
  detail: ListingDetail,
  mode: ProductMode,
): detail is WholesaleOfferResponseDTO {
  return detail != null && mode === "wholesale";
}

function isClearanceDetail(
  detail: ListingDetail,
  mode: ProductMode,
): detail is ClearanceLotResponseDTO {
  return detail != null && mode === "clearance";
}

export const mapProduct = (
  listing: EnrichedLISTINGSStaff,
  detail:
    | ((WholesaleOfferResponseDTO | ClearanceLotResponseDTO) & {
        updatedAt?: string;
      })
    | null
    | undefined,
  inventory: InventoryItemResponseDTO | null | undefined,
  merchantName: string,
  index: number,
  sellerType?: SellerType,
  merchantActive = true,
  stockRestricted = false,
): Product => {
  const scene = (listing.scene ?? "CLEARANCE").toUpperCase();
  const mode: ProductMode = scene === "WHOLESALE" ? "wholesale" : "clearance";
  const offer = isWholesaleDetail(detail, mode) ? detail : undefined;
  const lot = isClearanceDetail(detail, mode) ? detail : undefined;
  const rawTiers = Array.isArray(offer?.tiers) ? offer.tiers : [];
  const tiers = rawTiers.map((tier) => ({
    threshold: tier.threshold ?? 1,
    unitPrice: centsToYuan(tier.unitPriceCents),
  }));
  const priceCents =
    mode === "wholesale"
      ? (rawTiers[rawTiers.length - 1]?.unitPriceCents ??
        rawTiers[0]?.unitPriceCents)
      : lot?.unitOrLotPriceCents;
  const saleMode: "PIECE" | "TAKE_ALL" | undefined =
    mode === "clearance"
      ? lot?.saleMode === "TAKE_ALL"
        ? "TAKE_ALL"
        : "PIECE"
      : undefined;
  const fallbackOnHand =
    saleMode === "TAKE_ALL" ? 1 : (lot?.assets?.[0]?.quantity ?? 0);
  const onHand = stockRestricted
    ? 0
    : inventory != null
      ? (inventory.onHand ?? 0)
      : fallbackOnHand;
  const reserved = stockRestricted ? 0 : (inventory?.reserved ?? 0);
  const specs =
    offer?.specs && typeof offer.specs === "object"
      ? Object.entries(offer.specs)
          .map(([key, value]) => `${key}：${value ?? ""}`)
          .join(" · ")
      : "";
  const rawImages =
    mode === "wholesale" ? offer?.images : lot?.disclosure?.images;
  const firstImage =
    Array.isArray(rawImages) && rawImages.length > 0 ? (rawImages[0] ?? "") : "";
  const listingId = listing.id ?? "";
  const listingState = listing.state ?? "";
  const isPublished = listingState === "PUBLISHED" && merchantActive;
  const notExpired =
    mode === "wholesale" ||
    !lot?.expiresAt ||
    new Date(lot.expiresAt).getTime() > Date.now();
  const cachedEvidenceUrl = firstImage
    ? getCachedEvidenceUrl(firstImage)
    : undefined;
  const imageUrl =
    firstImage && listingId && isPublished && notExpired
      ? `${configuredBase}/api/media/${encodeURIComponent(listingId)}/${encodeURIComponent(firstImage)}`
      : cachedEvidenceUrl;
  const rawUpdated = listing.publishedAt ?? detail?.updatedAt ?? "";
  const clearanceState =
    mode === "clearance"
      ? resolveClearanceLotState({
          listingState: statusOf(listingState),
          effectiveState: listing._effectiveState,
          expired: listing._expired,
          expiresAt: lot?.expiresAt,
        })
      : null;
  const targetOrListingId = listing.targetId ?? listingId;
  return {
    id: targetOrListingId,
    listingId,
    stockId: listing.stockId ?? targetOrListingId,
    offerId: mode === "wholesale" ? (detail?.id ?? listing.targetId) : undefined,
    offerVersion: mode === "wholesale" ? (detail?.version ?? 0) : undefined,
    listingVersion: listing.version ?? 0,
    contentVersion: detail?.version ?? listing.contentVersion ?? 0,
    inventoryVersion: inventory?.version ?? 0,
    title: detail?.title ?? "待补充商品标题",
    mode,
    status: statusOf(listingState),
    merchantId: listing.merchantId ?? "",
    merchantName,
    sellerType,
    category: detail?.category ?? "GENERAL",
    price: centsToYuan(priceCents),
    stock: stockRestricted ? 0 : Math.max(0, onHand - reserved),
    onHand: stockRestricted ? undefined : onHand,
    reserved: stockRestricted ? undefined : reserved,
    stockRestricted: stockRestricted || undefined,
    replenishable: stockRestricted
      ? undefined
      : typeof inventory?.replenishable === "boolean"
        ? inventory.replenishable
        : mode !== "clearance",
    refundRestockQuota: stockRestricted
      ? undefined
      : (inventory?.refundRestockQuota ?? 0),
    sold: inventory?.sold ?? 0,
    updatedAt: rawUpdated ? formatShanghaiDateTime(rawUpdated) : "刚刚更新",
    cover: firstGlyph(detail?.title ?? "品"),
    accent: accentFor(scene, index),
    imageUrl,
    evidenceId: firstImage || undefined,
    condition:
      mode === "clearance"
        ? (lot?.disclosure?.condition ?? "待补充成色")
        : undefined,
    saleMode,
    minOrderQty: mode === "wholesale" ? (offer?.minOrderQty ?? 0) : undefined,
    purchaseStep: mode === "wholesale" ? (offer?.purchaseStep ?? 0) : undefined,
    skuCount: mode === "wholesale" ? 1 : undefined,
    skuCode: mode === "wholesale" ? (offer?.skuCode ?? "") : undefined,
    specs: mode === "wholesale" ? specs : undefined,
    unit:
      mode === "wholesale"
        ? (offer?.unit ?? "件")
        : saleMode === "TAKE_ALL"
          ? "批"
          : (lot?.assets?.[0]?.unit?.trim() || "件"),
    baseUnit:
      mode === "wholesale"
        ? offer?.baseUnit || undefined
        : lot?.baseUnit || undefined,
    unitsPerPackage:
      mode === "wholesale"
        ? (offer?.unitsPerPackage ?? 1)
        : (lot?.unitsPerPackage ?? 1),
    sampleUnitPriceCents:
      mode === "wholesale"
        ? (offer?.sampleUnitPriceCents ?? null)
        : undefined,
    maxSampleQty:
      mode === "wholesale" ? (offer?.maxSampleQty ?? null) : undefined,
    tiers: mode === "wholesale" ? tiers : undefined,
    quoteStatus:
      listingState === "REJECTED"
        ? "ABNORMAL"
        : listingState === "PENDING_REVIEW"
          ? "PENDING"
          : "NORMAL",
    stockSource: detail?.fulfillmentMode === "SUPPLIER_DROPSHIP" ? "DROPSHIP" : "SELF",
    fulfillmentMode: (detail?.fulfillmentMode === "SUPPLIER_DROPSHIP"
      ? "SUPPLIER_DROPSHIP"
      : "COMPANY_WAREHOUSE") as FulfillmentMode,
    supplierId: detail?.supplierId || undefined,
    supplierSkuCode: detail?.supplierSkuCode || undefined,
    supplierCostCents:
      detail?.supplierCostCents != null ? detail.supplierCostCents : undefined,
    deliveryMethods: Array.isArray(detail?.deliveryMethods)
      ? detail.deliveryMethods.filter(
          (m): m is DeliveryMethod => m === "SHIP" || m === "PICKUP",
        )
      : undefined,
    deliveryFeeCents:
      detail?.deliveryFeeCents != null ? detail.deliveryFeeCents : undefined,
    description:
      mode === "wholesale" ? offer?.description || undefined : undefined,
    images: Array.isArray(rawImages)
      ? rawImages.filter((img): img is string => Boolean(img))
      : undefined,
    assets:
      mode === "clearance" && Array.isArray(lot?.assets)
        ? lot.assets.map((asset) => ({
            assetRef: asset?.assetRef || undefined,
            name: asset?.name ?? "清仓物资",
            quantity: asset?.quantity ?? 0,
            unit: asset?.unit ?? "件",
          }))
        : undefined,
    defects:
      mode === "clearance" ? lot?.disclosure?.defects || undefined : undefined,
    publicLocation:
      mode === "clearance"
        ? lot?.disclosure?.publicLocation || undefined
        : undefined,
    handoverTerms:
      mode === "clearance"
        ? lot?.disclosure?.handoverTerms || undefined
        : undefined,
    expiresAt:
      mode === "clearance" && lot?.expiresAt
        ? formatShanghaiDateTime(lot.expiresAt)
        : undefined,
    expiresAtIso:
      mode === "clearance" && lot?.expiresAt ? lot.expiresAt : undefined,
    expired: clearanceState ? clearanceState.expired : false,
    effectiveState: clearanceState
      ? clearanceState.effectiveState
      : statusOf(listingState),
    reason: listing.reviewReason || undefined,
  };
};

export type CategoryOptionFallback = Partial<
  Pick<CategoryOption, "name" | "parentCode" | "sortOrder">
> &
  Pick<CategoryOption, "scenes" | "enabled">;

export function mapCategoryOption(
  code: string,
  raw: Partial<CategoryResponseDTO>,
  fallback: CategoryOptionFallback,
): CategoryOption {
  return {
    code,
    name: raw.name ?? fallback.name ?? code,
    parentCode: raw.parentCode ?? fallback.parentCode ?? "",
    scenes: Array.isArray(raw.scenes)
      ? (raw.scenes as CategoryOption["scenes"])
      : fallback.scenes,
    sortOrder: raw.sortOrder ?? fallback.sortOrder ?? 10,
    enabled: raw.enabled != null ? Boolean(raw.enabled) : fallback.enabled,
    version: raw.version ?? 0,
  };
}

export function mapResolvedListingProduct(options: {
  listing: EnrichedLISTINGSStaff;
  detail: ClearanceLotResponseDTO | WholesaleOfferResponseDTO;
  inventory: InventoryItemResponseDTO | null | undefined;
  index: number;
  canReadInventory: boolean;
  names: ReadonlyMap<string, string>;
  activeFlags: ReadonlyMap<string, boolean>;
  sellerTypes: ReadonlyMap<string, SellerType | undefined>;
}): Product {
  const {
    listing,
    detail,
    inventory,
    index,
    canReadInventory,
    names,
    activeFlags,
    sellerTypes,
  } = options;
  const mId = listing.merchantId ?? "";
  const enriched = "_detail" in listing;
  const resolvedName = enriched
    ? (listing._merchantName ?? "").trim() || names.get(mId) || "入驻商家"
    : (names.get(mId) ?? "入驻商家");
  const resolvedSellerType =
    (enriched ? normalizeSellerType(listing._sellerType) : undefined) ??
    sellerTypes.get(mId);
  const resolvedActive =
    enriched && typeof listing._merchantActive === "boolean"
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
    !canReadInventory || inventory == null,
  );
}

export function applyListingStatusToProduct(
  product: Product,
  status: Extract<ProductStatus, "PUBLISHED" | "REJECTED" | "SUSPENDED">,
  resolvedReason: string,
): Product {
  if (status === "SUSPENDED") {
    return {
      ...product,
      status: "SUSPENDED",
      quoteStatus: "NORMAL",
      reason: resolvedReason,
    };
  }
  if (status === "REJECTED") {
    return {
      ...product,
      status: "REJECTED",
      quoteStatus: "ABNORMAL",
      reason: resolvedReason,
    };
  }
  const imageUrl =
    product.evidenceId && product.listingId
      ? `${configuredBase}/api/media/${encodeURIComponent(product.listingId)}/${encodeURIComponent(product.evidenceId)}`
      : product.imageUrl;
  return {
    ...product,
    status: "PUBLISHED",
    quoteStatus: "NORMAL",
    reason: resolvedReason,
    imageUrl,
  };
}

export function applyAdjustedInventoryToProduct(
  product: Product,
  signedDelta: number,
  raw: InventoryItemResponseDTO | null | undefined,
): Product {
  const fallbackOnHand =
    product.onHand ?? product.stock + (product.reserved ?? 0);
  const onHand = Number(raw?.onHand ?? fallbackOnHand + signedDelta);
  const reserved = Number(raw?.reserved ?? product.reserved ?? 0);
  return {
    ...product,
    stock: Math.max(0, onHand - reserved),
    onHand,
    reserved,
    sold: Number(raw?.sold ?? product.sold),
    replenishable:
      typeof raw?.replenishable === "boolean"
        ? raw.replenishable
        : product.replenishable,
    refundRestockQuota: Number(raw?.refundRestockQuota ?? 0),
    inventoryVersion: Number(
      raw?.version ?? (product.inventoryVersion ?? 0) + 1,
    ),
    updatedAt: "刚刚",
  };
}
