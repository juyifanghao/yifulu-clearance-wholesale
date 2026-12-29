import { normalizeSellerType } from "../../domain/merchantEntry";
import type {
  DeliveryMethod,
  FulfillmentMode,
  InventoryItemResponseDTO,
  MixedBatchPolicyResponseDTO,
  PickupPointResponseDTO,
  SellerType,
  WholesaleOfferResponseDTO,
} from "../../generated/contracts";
import { formatClientError } from "../../services/httpClient";
import type {
  MerchantInventorySnapshot,
  MerchantMixedPolicy,
  MerchantPickupPointItem,
  MerchantSellerTypeMeta,
  MerchantWholesaleDetail,
} from "./merchantQueryTypes";

/* ==========================================================================
   Pure Response Normalizers & Error Formatting
   ========================================================================== */

export function formatMerchantClientError(
  cause: unknown,
  fallback = "提交未成功，请核对信息后重试",
): string {
  return formatClientError(cause, "merchant", fallback);
}

export function isAbortSignalError(cause: unknown): boolean {
  if (!cause || typeof cause !== "object") return false;
  const candidate = cause as { name?: unknown; code?: unknown };
  return (
    candidate.name === "AbortError" ||
    candidate.code === "ERR_CANCELED" ||
    candidate.code === 20
  );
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
