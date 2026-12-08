import { formatShanghaiDateTime } from "../domain/dateTime";
import { centsToYuan } from "../domain/money";
import { resolveClearanceLotState } from "../domain/clearanceValidity";
import type {
  DeliveryMethod,
  FulfillmentMode,
  Product,
  ProductMode,
  ProductStatus,
  SellerType,
} from "../types";
import type {
  CommandResponsesClearanceLot,
  CommandResponsesInventoryItem,
  CommandResponsesWholesaleOffer,
  EnrichedLISTINGSStaff,
} from "../generated/contracts";
import { configuredBase, getCachedEvidenceUrl, liveMode } from "./apiCore";
import { firstChar, text } from "./apiMappers";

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
    liveMode && firstImage && listingId && isPublished && notExpired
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
    frozenLegacyRestockQuota: stockRestricted
      ? undefined
      : Number(inventory?.frozenLegacyRestockQuota ?? 0),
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
    conditionReviewRequired: listing._conditionReviewRequired === true,
  };
};
