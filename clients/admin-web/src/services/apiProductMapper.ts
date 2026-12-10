import { formatShanghaiDateTime } from "../domain/dateTime";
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
  CommandResponsesCategory,
  CommandResponsesClearanceLot,
  CommandResponsesInventoryItem,
  CommandResponsesWholesaleOffer,
  EnrichedLISTINGSStaff,
} from "../generated/contracts";
import { configuredBase, getCachedEvidenceUrl } from "./apiCore";
import { firstChar, normalizeSellerType, text } from "./apiMappers";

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

type ListingDetail = EnrichedLISTINGSStaff["_detail"];

function isWholesaleDetail(
  detail: ListingDetail,
  mode: ProductMode,
): detail is CommandResponsesWholesaleOffer {
  return detail != null && mode === "wholesale";
}

function isClearanceDetail(
  detail: ListingDetail,
  mode: ProductMode,
): detail is CommandResponsesClearanceLot {
  return detail != null && mode === "clearance";
}

export const mapProduct = (
  listing: EnrichedLISTINGSStaff,
  detail:
    | ((CommandResponsesWholesaleOffer | CommandResponsesClearanceLot) & {
        updatedAt?: string;
      })
    | null
    | undefined,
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
    saleMode === "TAKE_ALL" ? 1 : Number(lot?.assets?.[0]?.quantity ?? 0);
  const onHand = stockRestricted
    ? 0
    : inventory != null
      ? Number(inventory.onHand ?? 0)
      : fallbackOnHand;
  const reserved = stockRestricted ? 0 : Number(inventory?.reserved ?? 0);
  const specs =
    offer?.specs && typeof offer.specs === "object"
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
  const cachedEvidenceUrl = firstImage
    ? getCachedEvidenceUrl(firstImage)
    : undefined;
  const imageUrl =
    firstImage && listingId && isPublished && notExpired
      ? `${configuredBase}/api/media/${encodeURIComponent(listingId)}/${encodeURIComponent(firstImage)}`
      : cachedEvidenceUrl;
  const rawUpdated = text(listing.publishedAt ?? detail?.updatedAt, "");
  const clearanceState =
    mode === "clearance"
      ? resolveClearanceLotState({
          listingState: statusOf(text(listing.state)),
          effectiveState: listing._effectiveState,
          expired: listing._expired,
          expiresAt: lot?.expiresAt,
        })
      : null;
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
    replenishable: stockRestricted
      ? undefined
      : typeof inventory?.replenishable === "boolean"
        ? inventory.replenishable
        : mode !== "clearance",
    refundRestockQuota: stockRestricted
      ? undefined
      : Number(inventory?.refundRestockQuota ?? 0),
    sold: Number(inventory?.sold ?? 0),
    updatedAt: rawUpdated ? formatShanghaiDateTime(rawUpdated) : "刚刚更新",
    cover: firstChar(text(detail?.title, "品")),
    accent: accentFor(scene, index),
    imageUrl,
    evidenceId: firstImage || undefined,
    condition:
      mode === "clearance"
        ? text(lot?.disclosure?.condition, "待补充成色")
        : undefined,
    saleMode,
    minOrderQty: mode === "wholesale" ? Number(offer?.minOrderQty ?? 0) : undefined,
    purchaseStep: mode === "wholesale" ? Number(offer?.purchaseStep ?? 0) : undefined,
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
    stockSource: detail?.fulfillmentMode === "SUPPLIER_DROPSHIP" ? "DROPSHIP" : "SELF",
    fulfillmentMode: (detail?.fulfillmentMode === "SUPPLIER_DROPSHIP"
      ? "SUPPLIER_DROPSHIP"
      : "COMPANY_WAREHOUSE") as FulfillmentMode,
    supplierId: text(detail?.supplierId) || undefined,
    supplierSkuCode: text(detail?.supplierSkuCode) || undefined,
    supplierCostCents:
      detail?.supplierCostCents != null ? Number(detail.supplierCostCents) : undefined,
    deliveryMethods: Array.isArray(detail?.deliveryMethods)
      ? (detail.deliveryMethods.filter(
          (m: unknown) => m === "SHIP" || m === "PICKUP",
        ) as DeliveryMethod[])
      : undefined,
    deliveryFeeCents:
      detail?.deliveryFeeCents != null ? Number(detail.deliveryFeeCents) : undefined,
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
      mode === "clearance" ? text(lot?.disclosure?.defects) || undefined : undefined,
    publicLocation:
      mode === "clearance" ? text(lot?.disclosure?.publicLocation) || undefined : undefined,
    handoverTerms:
      mode === "clearance" ? text(lot?.disclosure?.handoverTerms) || undefined : undefined,
    expiresAt:
      mode === "clearance" && lot?.expiresAt
        ? formatShanghaiDateTime(text(lot.expiresAt))
        : undefined,
    expiresAtIso:
      mode === "clearance" && lot?.expiresAt ? text(lot.expiresAt) : undefined,
    expired: clearanceState ? clearanceState.expired : false,
    effectiveState: clearanceState
      ? clearanceState.effectiveState
      : statusOf(text(listing.state)),
    reason: text(listing.reviewReason, "") || undefined,
  };
};

export type CategoryOptionFallback = Partial<
  Pick<CategoryOption, "name" | "parentCode" | "sortOrder">
> &
  Pick<CategoryOption, "scenes" | "enabled">;

export function mapCategoryOption(
  code: string,
  raw: Partial<CommandResponsesCategory> & { scenes?: unknown },
  fallback: CategoryOptionFallback,
): CategoryOption {
  return {
    code,
    name: text(raw.name, fallback.name ?? code),
    parentCode: text(raw.parentCode, fallback.parentCode ?? ""),
    scenes: Array.isArray(raw.scenes)
      ? (raw.scenes as CategoryOption["scenes"])
      : fallback.scenes,
    sortOrder: Number(raw.sortOrder ?? fallback.sortOrder ?? 10),
    enabled: raw.enabled != null ? Boolean(raw.enabled) : fallback.enabled,
    version: Number(raw.version ?? 0),
  };
}

export function mapResolvedListingProduct(options: {
  listing: EnrichedLISTINGSStaff;
  detail: CommandResponsesClearanceLot | CommandResponsesWholesaleOffer;
  inventory: CommandResponsesInventoryItem | null | undefined;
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
  const mId = text(listing.merchantId);
  const enriched = "_detail" in listing;
  const resolvedName = enriched
    ? text(listing._merchantName).trim() || names.get(mId) || "入驻商家"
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
  raw: CommandResponsesInventoryItem | null | undefined,
): Product {
  const onHand = Number(raw?.onHand ?? product.stock + signedDelta);
  const reserved = Number(raw?.reserved ?? 0);
  return {
    ...product,
    stock: Math.max(0, onHand - reserved),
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
