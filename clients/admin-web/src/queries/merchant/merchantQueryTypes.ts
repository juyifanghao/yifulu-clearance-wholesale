import type {
  AssetLineRequestDTO,
  DeliveryMethod,
  DisclosureRequestDTO,
  FulfillmentMode,
  MerchantTaxPolicyDTO,
  SellerType,
  StorefrontFreightConfigResponseDTO,
} from "../../generated/contracts";
import type { Product, ProductStatus } from "../../types";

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

export interface MerchantSellerTypeMeta {
  readonly label: string;
  readonly color: "orange" | "blue" | "green";
  readonly desc: string;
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

export interface SubmitMerchantOnboardingInput {
  isResubmit: boolean;
  rejectedMerchantId?: string;
  legalName: string;
  categories: string[];
  existingQualificationRef: string;
  qualificationFile: File | null;
}
