import { isRecord } from "../../../services/apiBoundary";
import { centsToYuan } from "../../../domain/money";
import { formatShanghaiDateTime } from "../../../domain/dateTime";
import type {
  CommandPayloads,
  CommandResponsesMixedBatchPolicy,
  CommandResponsesWholesaleOffer,
  DeliveryMethod,
  EnrichedLISTINGSStaff,
  FulfillmentMode,
} from "../../../generated/contracts";
import { api } from "../../../services/api";
import type { Product } from "../../../types";
import {
  isAbortError,
  mapListingStatus,
  merchantCommandWithKey,
  merchantQueryPage,
  merchantRequest,
  withMerchantError,
} from "../merchantApi";

export interface MerchantWholesaleDetail {
  id: string;
  version: number;
  merchantId: string;
  spuId: string;
  skuCode: string;
  title: string;
  category: string;
  unit: string;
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
  details: Map<string, MerchantWholesaleDetail>;
  inventoryKnownIds: Set<string>;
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

const normalizeWholesaleDetail = (
  raw: CommandResponsesWholesaleOffer,
): MerchantWholesaleDetail => {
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
};

const WHOLESALE_ACCENTS = ["mint", "dark", "orange", "purple"] as const;

export async function loadMerchantWholesaleCatalog(
  merchantId: string,
  options?: {
    canReadInventory?: boolean;
    cursor?: string | null;
    fallbackMerchantName?: string;
    signal?: AbortSignal;
  },
): Promise<MerchantWholesaleCatalogPage> {
  const details = new Map<string, MerchantWholesaleDetail>();
  const inventoryKnownIds = new Set<string>();
  if (!api.isLive() || !merchantId) {
    return { items: [], details, inventoryKnownIds, nextCursor: null };
  }
  const canReadInv = options?.canReadInventory !== false;
  const page = await merchantQueryPage<EnrichedLISTINGSStaff>({
    view: "listings",
    scope: "merchant",
    merchantId,
    cursor: options?.cursor,
    enrich: true,
    signal: options?.signal,
  });
  const items: Product[] = [];
  page.items.forEach((listing, index) => {
    if (String(listing?.scene ?? "").toUpperCase() !== "WHOLESALE") return;
    const rawDetail = listing?._detail;
    if (!rawDetail) return;
    const detail = normalizeWholesaleDetail(
      rawDetail as CommandResponsesWholesaleOffer,
    );
    const offerId = detail.id || String(listing.targetId ?? listing.id ?? "");
    if (offerId) details.set(offerId, detail);

    const rawInv = canReadInv ? (listing?._inventory ?? null) : null;
    const hasInv = rawInv != null;
    const onHand = hasInv ? Number(rawInv.onHand ?? 0) : 0;
    const reserved = hasInv ? Number(rawInv.reserved ?? 0) : 0;
    const sold = hasInv ? Number(rawInv.sold ?? 0) : 0;
    const availableStock = hasInv ? Math.max(0, onHand - reserved) : 0;
    const targetId = String(listing.targetId ?? offerId);
    if (hasInv) {
      inventoryKnownIds.add(targetId);
      if (offerId) inventoryKnownIds.add(offerId);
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
    const sellerTypeRaw = listing?._sellerType;
    const sellerType =
      sellerTypeRaw === "SELF_OPERATED" ||
      sellerTypeRaw === "FACTORY" ||
      sellerTypeRaw === "MERCHANT"
        ? sellerTypeRaw
        : undefined;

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
      merchantId: String(listing.merchantId ?? merchantId),
      merchantName:
        String(listing?._merchantName || "") ||
        options?.fallbackMerchantName ||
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
    inventoryKnownIds,
    nextCursor: page.nextCursor,
  };
}

export async function loadMerchantOfferDetail(
  offerId: string,
  signal?: AbortSignal,
): Promise<MerchantWholesaleDetail | null> {
  if (!api.isLive() || !offerId) return null;
  const raw = await merchantRequest<CommandResponsesWholesaleOffer>(
    `/api/resources/offers/${encodeURIComponent(offerId)}`,
    { signal },
  ).catch((err) => {
    if (isAbortError(err)) throw err;
    return null;
  });
  return raw ? normalizeWholesaleDetail(raw) : null;
}

export async function loadMerchantMixedPolicies(
  merchantId: string,
  signal?: AbortSignal,
): Promise<MerchantMixedPolicy[]> {
  if (!api.isLive()) {
    return [
      {
        id: "mix_demo_qty",
        version: 0,
        merchantId,
        thresholdType: "QUANTITY",
        minimum: 20,
        waiveSkuMinimum: true,
        quantityUnit: "箱",
        enabled: true,
      },
    ];
  }
  if (!merchantId) return [];
  const page = await merchantQueryPage<CommandResponsesMixedBatchPolicy>({
    view: "mixed",
    scope: "merchant",
    merchantId,
    signal,
  });
  return page.items.map((raw) => ({
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? merchantId),
    thresholdType:
      String(raw?.thresholdType ?? "QUANTITY") === "AMOUNT"
        ? "AMOUNT"
        : "QUANTITY",
    minimum: Number(raw?.minimum ?? 1),
    waiveSkuMinimum: Boolean(raw?.waiveSkuMinimum),
    quantityUnit: String(raw?.quantityUnit ?? ""),
    enabled: raw?.enabled !== false,
  }));
}

export async function createMerchantMixedPolicy(
  payload: CommandPayloads["wholesale.mixed"],
): Promise<MerchantMixedPolicy> {
  const raw = await withMerchantError(() =>
    api.runCommand<"wholesale.mixed", CommandResponsesMixedBatchPolicy>(
      "wholesale.mixed",
      payload,
    ),
  );
  return {
    id: String(raw?.id ?? `mix_${Date.now()}`),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? payload.merchantId),
    thresholdType:
      String(raw?.thresholdType ?? payload.thresholdType) === "AMOUNT"
        ? "AMOUNT"
        : "QUANTITY",
    minimum: Number(raw?.minimum ?? payload.minimum),
    waiveSkuMinimum: Boolean(raw?.waiveSkuMinimum ?? payload.waiveSkuMinimum),
    quantityUnit: String(raw?.quantityUnit ?? payload.quantityUnit),
    enabled: raw?.enabled !== false,
  };
}

export async function reviseMerchantWholesale(
  payload: CommandPayloads["wholesale.revise"],
): Promise<MerchantWholesaleDetail> {
  const raw = await withMerchantError(() =>
    api.runCommand<"wholesale.revise", CommandResponsesWholesaleOffer>(
      "wholesale.revise",
      payload,
    ),
  );
  return normalizeWholesaleDetail(raw);
}

export async function createWholesaleOffer(
  payload: CommandPayloads["wholesale.create"],
) {
  return withMerchantError(() =>
    api.runCommand<"wholesale.create", CommandResponsesWholesaleOffer>(
      "wholesale.create",
      payload,
    ),
  );
}

export async function createWholesaleOfferWithKey(
  payload: CommandPayloads["wholesale.create"],
  idempotencyKey: string,
) {
  return withMerchantError(() =>
    merchantCommandWithKey<"wholesale.create", CommandResponsesWholesaleOffer>(
      "wholesale.create",
      payload,
      idempotencyKey,
    ),
  );
}
