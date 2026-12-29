import type { BuyerOrderBucket as CanonicalBuyerOrderBucket } from "./buyerOrderView";
import type {
  FlawHotspotDTO,
  InvoiceDocumentResponseDTO,
  MerchantTaxPolicyDTO,
  TimelineEntryResponseDTO,
} from "../generated/contracts";
import type { HealthStatus, MarketScene, SellerType } from "../types";

export type StorefrontScene = "ALL" | "WHOLESALE" | "CLEARANCE";
export type StorefrontSort = "RECOMMENDED" | "PRICE_ASC" | "PRICE_DESC" | "MOQ_ASC";
export type StorefrontPageView = "market" | "product" | "shop" | "buyer-center";
export type BuyerCenterTab = "orders" | "frequent" | "quotes" | "aftersales" | "invoices" | "addresses";
export type BuyerOrderBucket = CanonicalBuyerOrderBucket;
export type BuyerInquirySubTab = "quotes" | "appointments";

export interface StorefrontCapabilities {
  enabledScenes: MarketScene[];
  allowedSellerTypes: SellerType[];
  wholesaleEnabled: boolean;
  clearanceEnabled: boolean;
  externalMerchantEntryEnabled: boolean;
  factorySellerEnabled?: boolean;
  selfOperatedOnly?: boolean;
}

export const DEFAULT_ENABLED_SCENES: MarketScene[] = ["WHOLESALE", "CLEARANCE"];
export const DEFAULT_ALLOWED_SELLER_TYPES: SellerType[] = [
  "SELF_OPERATED",
  "FACTORY",
  "MERCHANT",
];

export const DEFAULT_STOREFRONT_CAPABILITIES: StorefrontCapabilities = {
  enabledScenes: DEFAULT_ENABLED_SCENES,
  allowedSellerTypes: DEFAULT_ALLOWED_SELLER_TYPES,
  wholesaleEnabled: true,
  clearanceEnabled: true,
  externalMerchantEntryEnabled: true,
  factorySellerEnabled: true,
  selfOperatedOnly: false,
};

export function isFactorySellerEnabled(
  capabilities: Pick<
    StorefrontCapabilities,
    "allowedSellerTypes" | "factorySellerEnabled"
  >,
): boolean {
  if (
    Array.isArray(capabilities.allowedSellerTypes) &&
    capabilities.allowedSellerTypes.length > 0
  ) {
    return capabilities.allowedSellerTypes.includes("FACTORY");
  }
  return capabilities.factorySellerEnabled !== false;
}

export function isSelfOperatedOnly(
  capabilities: Pick<
    StorefrontCapabilities,
    "allowedSellerTypes" | "selfOperatedOnly"
  >,
): boolean {
  if (
    Array.isArray(capabilities.allowedSellerTypes) &&
    capabilities.allowedSellerTypes.length > 0
  ) {
    return (
      capabilities.allowedSellerTypes.length === 1 &&
      capabilities.allowedSellerTypes[0] === "SELF_OPERATED"
    );
  }
  return Boolean(capabilities.selfOperatedOnly);
}

export function resolveStorefrontCapabilities(
  health?: Pick<HealthStatus, "enabledScenes" | "allowedSellerTypes"> | null,
): StorefrontCapabilities {
  const rawScenes =
    Array.isArray(health?.enabledScenes) && health.enabledScenes.length > 0
      ? health.enabledScenes
      : DEFAULT_ENABLED_SCENES;
  const enabledScenes = Array.from(new Set(rawScenes));

  const rawSellerTypes =
    Array.isArray(health?.allowedSellerTypes) &&
    health.allowedSellerTypes.length > 0
      ? health.allowedSellerTypes
      : DEFAULT_ALLOWED_SELLER_TYPES;
  const allowedSellerTypes = Array.from(new Set(rawSellerTypes));

  return {
    enabledScenes,
    allowedSellerTypes,
    wholesaleEnabled: enabledScenes.includes("WHOLESALE"),
    clearanceEnabled: enabledScenes.includes("CLEARANCE"),
    externalMerchantEntryEnabled: allowedSellerTypes.some(
      (type) => type !== "SELF_OPERATED",
    ),
    factorySellerEnabled: allowedSellerTypes.includes("FACTORY"),
    selfOperatedOnly:
      allowedSellerTypes.length === 1 &&
      allowedSellerTypes[0] === "SELF_OPERATED",
  };
}

export interface BuyerLiveStats {
  pendingPay: number | null;
  pendingReceive: number | null;
  pendingPickup: number | null;
  activeInquiries: number | null;
  invoiceCount: number | null;
  pendingQuoteCount?: number | null;
  pendingAppointmentCount?: number | null;
  pendingAfterSales?: number | null;
  ordersError?: boolean;
  inquiriesError?: boolean;
  invoicesError?: boolean;
}

export interface SavedBuyerAddress {
  id: string;
  receiver: string;
  phone: string;
  address: string;
  isDefault?: boolean;
  source?: "saved" | "history";
}

export interface PickupPointItem {
  id: string;
  merchantId: string;
  name: string;
  address: string;
  contactPhone: string;
  businessHours?: string | null;
  supportsHeavyClearance?: boolean;
}

export interface CatalogFreightPolicyView {
  mode: string;
  fixedFeeCents?: number | null;
  firstUnits?: number | null;
  firstFeeCents?: number | null;
  nextUnits?: number | null;
  nextFeeCents?: number | null;
  unitGrossWeightGrams?: number | null;
  firstWeightGrams?: number | null;
  stepWeightGrams?: number | null;
  stepFeeCents?: number | null;
  estimatedMinCents?: number | null;
  estimatedMaxCents?: number | null;
  logisticsNote?: string;
  handlingTerms?: string;
}

export interface WholesaleTierItem {
  threshold: number;
  unitPriceCents: number;
}

export interface ClearanceAssetItem {
  assetRef?: string | null;
  name: string;
  quantity: number;
  unit: string;
  allocatedPriceCents?: number | null;
}

export interface ClearanceDisclosureView {
  condition?: string;
  defects?: string;
  manufactureYear?: number | null;
  publicLocation?: string;
  images?: string[];
  imageUrls?: string[];
  flawHotspots?: FlawHotspotDTO[] | null;
  handoverTerms?: string;
  afterSalesTerms?: string;
  ownershipDeclaration?: string | null;
  policyVersion?: string | null;
}

export interface MixedPolicyView {
  id: string;
  enabled: boolean;
  thresholdType: "QUANTITY" | "AMOUNT" | (string & {});
  minimum: number;
  waiveSkuMinimum: boolean;
  quantityUnit?: string;
}

export interface SiblingSkuItem {
  listingId: string;
  offerId: string;
  skuCode: string;
  title: string;
  specs?: Record<string, string>;
  unit: string;
  baseUnit?: string;
  unitsPerPackage?: number;
  packagingSpecText?: string;
  referenceBaseUnitPriceText?: string;
  supportsSingleUnit?: boolean;
  supportsSampleBuy?: boolean;
  sampleUnitPriceCents?: number;
  maxSampleQty?: number;
  supportsMixedBatch?: boolean;
  supportsInspection?: boolean;
  minOrderQty: number;
  purchaseStep: number;
  tiers: WholesaleTierItem[];
  priceCents: number;
  moqUnitPriceCents?: number;
  minPurchaseTotalCents?: number;
  lowestUnitPriceCents?: number;
  mixedMoqWaivable?: boolean;
  mixedGroupId?: string;
  fulfillmentMode?: string;
  deliveryFeeCents?: number;
  available: number;
  availability: string;
}

export interface CatalogItem {
  id: string;
  scene: "WHOLESALE" | "CLEARANCE";
  merchantId: string;
  merchantName: string;
  sellerType?: SellerType | (string & {});
  listingVersion?: number;
  contentVersion?: number;
  available: number;
  availability: string;
  title: string;
  category: string;
  priceCents: number;
  moqUnitPriceCents?: number;
  minPurchaseTotalCents?: number;
  lowestUnitPriceCents?: number;
  mixedMoqWaivable?: boolean;
  deliveryMethods?: string[];
  deliveryFeeCents?: number;
  freightPolicy?: CatalogFreightPolicyView | null;
  fulfillmentMode?: string;
  publicUrl?: string | null;
  imageUrls?: string[];
  spuId?: string;
  skuCode?: string;
  specs?: Record<string, string>;
  unit?: string;
  baseUnit?: string;
  unitsPerPackage?: number;
  packagingSpecText?: string;
  referenceBaseUnitPriceText?: string;
  supportsSingleUnit?: boolean;
  supportsSampleBuy?: boolean;
  sampleUnitPriceCents?: number;
  maxSampleQty?: number;
  supportsMixedBatch?: boolean;
  supportsInspection?: boolean;
  minOrderQty?: number;
  purchaseStep?: number;
  tiers?: WholesaleTierItem[];
  mixedGroupId?: string;
  mixedPolicy?: MixedPolicyView;
  description?: string;
  images?: string[];
  saleMode?: "PIECE" | "TAKE_ALL" | (string & {});
  negotiable?: boolean;
  disclosure?: ClearanceDisclosureView;
  assets?: ClearanceAssetItem[];
  expiresAt?: string;
}

export interface CatalogDetail extends CatalogItem {
  pickupPoints?: PickupPointItem[];
  siblingSkus?: SiblingSkuItem[];
}

export interface ShopDetail {
  merchantId: string;
  sellerType?: SellerType | (string & {});
  legalName?: string;
  shopName: string;
  logoRef?: string;
  logoUrl?: string | null;
  publicUrl?: string | null;
  intro?: string;
  servicePhone?: string;
  pickupAddress?: string;
  categories?: string[];
  pickupPoints?: PickupPointItem[];
  taxPolicy?: MerchantTaxPolicyDTO;
  readinessState?: string;
  readinessMissingItems?: string[];
}

export interface CartMixedProgress {
  mixedGroupId: string;
  thresholdType: string;
  minimum: number;
  current: number;
  shortfall: number;
  satisfied: boolean;
  waiveSkuMinimum: boolean;
  skuMinimumWaived?: boolean;
  quantityUnit?: string;
  unitConflict?: boolean;
}

export interface CartLineView {
  listingId: string;
  merchantId: string;
  quantity: number;
  seenVersion?: number;
  selected: boolean;
  title: string;
  skuCode?: string;
  spuId?: string;
  specs?: Record<string, string>;
  unit?: string;
  minOrderQty?: number;
  purchaseStep?: number;
  matchedTierThreshold?: number;
  unitPriceCents?: number;
  lineSubtotalCents?: number;
  available?: number;
  mixedGroupId?: string;
  waiveSkuMinimum?: boolean;
  purchasable?: boolean;
  versionChanged?: boolean;
  statusCode: string;
  deliveryMethods?: string[];
}

export interface CartMerchantGroup {
  merchantId: string;
  merchantName: string;
  sellerType?: SellerType | (string & {});
  merchantActive: boolean;
  lines: CartLineView[];
  mixedProgress: CartMixedProgress[];
  selectedCount: number;
  selectedGoodsCents: number;
  canCheckout: boolean;
}

export interface CartView {
  id: string;
  version: number;
  ownerId: string;
  items: Array<{
    listingId: string;
    merchantId: string;
    quantity: number;
    seenVersion: number;
    selected: boolean;
  }>;
  merchantGroups: CartMerchantGroup[];
}

export interface CheckoutSelection {
  listingId: string;
  quantity: number;
  quotationId?: string;
}

export interface CheckoutLinePricing {
  lineId: string;
  listingId: string;
  scene: string;
  ruleCode: string;
  quantity: number;
  minOrderQty: number;
  purchaseStep: number;
  matchedTierThreshold: number;
  unitPriceCents: number;
  goodsCents: number;
  mixedGroupId?: string;
  waiveSkuMinimum?: boolean;
  explanation?: string;
}

export interface BuyerOrderLine {
  lineId: string;
  listingId: string;
  stockId: string;
  contentVersion?: number;
  title: string;
  quantity: number;
  goodsCents: number;
  priceBasis?: string;
  disclosureSnapshot?: string;
  quotationId?: string;
  fulfillmentMode?: string;
}

export interface BuyerDeliveryInfo {
  method: "SHIP" | "PICKUP" | (string & {});
  receiver: string;
  phone: string;
  address?: string;
  pickupPointId?: string;
  pickupPointName?: string;
  pickupPointPhone?: string;
  pickupPointHours?: string;
}

export interface CheckoutQuoteView {
  id: string;
  merchantId: string;
  scene: string;
  lines: BuyerOrderLine[];
  pricingBreakdown?: CheckoutLinePricing[];
  delivery: BuyerDeliveryInfo;
  goodsCents: number;
  freightCents: number;
  totalCents: number;
  expiresAt: string;
  fromCart?: boolean;
  freightMode?: string;
  freightSettlement?: string;
  freightPendingConfirmation?: boolean;
  estimatedFreightMinCents?: number | null;
  estimatedFreightMaxCents?: number | null;
  freightNote?: string;
  handlingTerms?: string;
  requiresDisclosureAck?: boolean;
  disclosureSummaryDigest?: string;
}

export interface CheckoutPriceSnapshot {
  quoteId: string;
  goodsCents: number;
  freightCents: number;
  totalCents: number;
}

export interface CheckoutPriceDiffNotice {
  prevGoodsCents: number;
  prevFreightCents: number;
  prevTotalCents: number;
  nextGoodsCents: number;
  nextFreightCents: number;
  nextTotalCents: number;
}

export interface CheckoutCartChangeNotice {
  summaryText: string;
  changeLabels: string[];
  prevGoodsCents: number | null;
  prevFreightCents: number | null;
  prevTotalCents: number | null;
  nextGoodsCents: number | null;
  nextFreightCents: number | null;
  nextTotalCents: number | null;
}

export interface BuyerOrder {
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  scene: "WHOLESALE" | "CLEARANCE" | (string & {});
  lines: BuyerOrderLine[];
  goodsCents: number;
  freightCents: number;
  totalCents: number;
  delivery: BuyerDeliveryInfo;
  payeeRef?: string;
  state: string;
  paymentState: string;
  shipped?: Record<string, number>;
  received?: Record<string, number>;
  refundBudget?: {
    held?: number;
    refunded?: number;
    inTransitRefundedQty?: Record<string, number>;
    frozenByShipment?: Record<string, Record<string, number>>;
    heldQty?: Record<string, number>;
    paidQty?: Record<string, number>;
    heldCents?: Record<string, number>;
    paidCents?: Record<string, number>;
    freightHeld?: number;
    freightPaid?: number;
  };
  createdAt?: string;
  expiresAt?: string;
  sellerType?: string;
  freightMode?: string;
  freightSettlement?: string;
  freightNote?: string;
  purchasePurpose?: string;
  disclosureAckDigest?: string;
  disclosureAckAt?: string | null;
  taxPolicySnapshot?: MerchantTaxPolicyDTO | null;
  _shopName?: string;
  _sellerType?: string | null;
  _taxPolicy?: MerchantTaxPolicyDTO | null;
  _lineImages?: Record<string, string>;
  _shipments?: BuyerShipment[];
  _latestPayment?: BuyerPayment | null;
  _latestVoucher?: BuyerVoucher | null;
  _invoiceState?: string | null;
  _latestInvoice?: InvoiceRequestItem | null;
  _allowedActions?: string[];
}

export interface BuyerShipment {
  id: string;
  version?: number;
  ownerId?: string;
  merchantId: string;
  orderId: string;
  method: "SHIP" | "PICKUP" | (string & {});
  quantities: Record<string, number>;
  inTransitRefunded?: Record<string, number>;
  received?: Record<string, number>;
  carrier?: string;
  carrierCode?: string;
  trackingNo?: string;
  previousCarrier?: string;
  previousTrackingNo?: string;
  trackingCorrectionCount?: number;
  pickupLocation?: string;
  pickupExpiresAt?: string | null;
  shippedAt?: string | null;
  state: "SHIPPED" | "READY" | "RECEIVED" | (string & {});
  fulfillmentMode?: string;
}

export interface BuyerPayment {
  id: string;
  orderId: string;
  merchantId: string;
  channel: string;
  amountCents: number;
  state: string;
  providerTradeNo?: string;
  paidAt?: string;
  refundedCents?: number;
}

export interface BuyerVoucher {
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  paymentId: string;
  evidenceIds: string[];
  payerNote: string;
  state: "SUBMITTED" | "VERIFIED" | "REJECTED" | (string & {});
  reviewedBy?: string | null;
  bankReference?: string | null;
  submittedAt?: string;
}

export interface BuyerQuote {
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  lotId: string;
  lotVersion?: number;
  saleMode: string;
  quantity: number;
  goodsTotalCents: number;
  message?: string;
  state:
    | "REQUESTED"
    | "ISSUED"
    | "ACCEPTED"
    | "CONSUMED"
    | "WITHDRAWN"
    | "EXPIRED"
    | (string & {});
  expiresAt?: string | null;
  orderId?: string | null;
  _lotTitle?: string;
  _lotUnit?: string;
  _effectiveState?: string;
  _expired?: boolean;
  _invalidReason?: string | null;
  _actionable?: boolean;
  _shopName?: string;
  _sellerType?: string | null;
  _firstImage?: string;
  _lot?: {
    id?: string;
    version?: number;
    title?: string;
    expiresAt?: string;
    listingState?: string | null;
    available?: number | null;
  } | null;
}

export interface BuyerAppointmentLotSnapshot {
  id?: string;
  version?: number | null;
  title?: string | null;
  expiresAt?: string | null;
  listingState?: string | null;
  available?: number | null;
}

export interface BuyerAppointment {
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  lotId: string;
  requestedAt: string;
  message?: string;
  state: "REQUESTED" | "ACCEPTED" | "DECLINED" | (string & {});
  reply?: string;
  contactPhone?: string;
  _lotTitle?: string | null;
  _effectiveState?: string | null;
  _expired?: boolean | null;
  _invalidReason?: string | null;
  _actionable?: boolean | null;
  _shopName?: string | null;
  _sellerType?: string | null;
  _firstImage?: string | null;
  _lot?: BuyerAppointmentLotSnapshot | null;
}

export type BuyerAfterSalesTimelineItem = Omit<
  TimelineEntryResponseDTO,
  "actorRole" | "note"
> & {
  actorRole: "BUYER" | "MERCHANT" | "PLATFORM" | "SYSTEM" | (string & {});
  note?: string;
};

export interface BuyerAfterSales {
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  orderId: string;
  type: "REFUND_ONLY" | "RETURN_REFUND" | (string & {});
  resolutionMode?:
    | "QUANTITY_REFUND"
    | "NEGOTIATED_COMPENSATION"
    | "PARTIAL_ASSET_RETURN"
    | (string & {});
  quantities?: Record<string, number>;
  allocation?: {
    quantities?: Record<string, number>;
    cents?: Record<string, number>;
    freightCents?: number;
  };
  counterLineAmountsCents?: Record<string, number>;
  assetClaims?: Array<{
    assetRef: string;
    damagedQty: number;
    agreedAmountCents: number;
  }>;
  reason: string;
  evidenceIds?: string[];
  state: string;
  decisionReason?: string;
  returnCarrier?: string;
  returnTracking?: string;
  createdAt?: string;
  reviewDeadline?: string;
  timeline?: BuyerAfterSalesTimelineItem[];
  _shopName?: string;
  _sellerType?: string | null;
  _order?: BuyerOrder | null;
}

export interface InvoiceProfileItem {
  id: string;
  version: number;
  ownerId: string;
  invoiceType: "NORMAL" | "SPECIAL" | (string & {});
  buyerKind: "ENTERPRISE" | "PERSONAL" | (string & {});
  title: string;
  taxId?: string;
  email?: string;
  bankName?: string;
  bankAccount?: string;
  registerAddress?: string;
  registerPhone?: string;
  state: string;
  updatedAt?: string;
}

export interface InvoiceRequestItem {
  redAmountVerificationRequired?: boolean;
  history?: InvoiceDocumentResponseDTO[];
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  orderId: string;
  amountCents: number;
  invoiceType: string;
  buyerKind: string;
  title: string;
  taxId?: string;
  email?: string;
  bankName?: string;
  bankAccount?: string;
  registerAddress?: string;
  registerPhone?: string;
  state: string;
  invoiceNo?: string;
  evidenceId?: string;
  rejectReason?: string;
  redFlushReason?: string;
  redFlushInvoiceNo?: string;
  redFlushEvidenceId?: string;
  redFlushedAt?: string;
  issuedAt?: string;
  createdAt?: string;
  issuerMode?: string;
  _shopName?: string;
  _sellerType?: string | null;
  _taxPolicy?: MerchantTaxPolicyDTO | null;
  _order?: BuyerOrder | null;
}

export interface TrackingEventView {
  time?: string;
  status?: string;
  description: string;
  location?: string;
}

export interface TrackingResultView {
  provider?: string;
  carrierCode?: string;
  trackingNo: string;
  state?: string;
  events: TrackingEventView[];
  fetchedAt?: string;
}
