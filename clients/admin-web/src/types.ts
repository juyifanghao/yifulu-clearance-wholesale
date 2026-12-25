import type {
  DeliveryMethod,
  FulfillmentMode,
  InvoiceDocumentResponseDTO,
  MarketScene,
  MerchantTaxPolicyDTO,
  SellerType,
  TimelineEntryResponseDTO,
  WaybillResultResponseDTO,
} from "./generated/contracts";

export type { DeliveryMethod, FulfillmentMode, MarketScene, SellerType };

export type Workspace = "platform" | "merchant" | "supplier" | "buyer";
export type Section =
  | "dashboard"
  | "merchants"
  | "products"
  | "clearance"
  | "wholesale"
  | "orders"
  | "aftersales"
  | "quotes"
  | "inventory"
  | "suppliers"
  | "permissions"
  | "settings";

export type PlatformSection = Section | "finance";

export type ProductMode = "clearance" | "wholesale";
export type ProductStatus =
  | "PUBLISHED"
  | "PENDING_REVIEW"
  | "REJECTED"
  | "SUSPENDED"
  | "ARCHIVED";

export interface PriceTier {
  threshold: number;
  unitPrice: number;
}

export interface Product {
  id: string;
  /** Listing aggregate id used by moderation commands. */
  listingId?: string;
  /** Inventory aggregate id from Listing.stockId. */
  stockId?: string;
  /** Wholesale offer id used by reprice commands. */
  offerId?: string;
  /** Wholesale offer version used by optimistic concurrency. */
  offerVersion?: number;
  listingVersion?: number;
  /** Product aggregate version used for optimistic review/revision checks. */
  contentVersion?: number;
  /** Inventory aggregate version used by stock adjustment. */
  inventoryVersion?: number;
  title: string;
  mode: ProductMode;
  status: ProductStatus;
  merchantId: string;
  merchantName: string;
  sellerType?: SellerType;
  category: string;
  price: number;
  originalPrice?: number;
  stock: number;
  /** Physical on-hand inventory quantity from inventory aggregate. */
  onHand?: number;
  /** Reserved inventory quantity locked by unpaid or active orders. */
  reserved?: number;
  /** True when current actor lacks inventory read permission for this listing. */
  stockRestricted?: boolean;
  replenishable?: boolean;
  refundRestockQuota?: number;
  sold: number;
  updatedAt: string;
  cover: string;
  accent: string;
  imageUrl?: string;
  evidenceId?: string;
  condition?: string;
  saleMode?: "PIECE" | "TAKE_ALL";
  minOrderQty?: number;
  purchaseStep?: number;
  skuCount?: number;
  skuCode?: string;
  specs?: string;
  unit?: string;
  baseUnit?: string;
  unitsPerPackage?: number;
  sampleUnitPriceCents?: number | null;
  maxSampleQty?: number | null;
  tiers?: PriceTier[];
  quoteStatus?: "NORMAL" | "PENDING" | "ABNORMAL";
  stockSource?: "SELF" | "DROPSHIP";
  fulfillmentMode?: FulfillmentMode;
  supplierId?: string;
  supplierSkuCode?: string;
  supplierCostCents?: number;
  deliveryMethods?: DeliveryMethod[];
  deliveryFeeCents?: number;
  description?: string;
  images?: string[];
  assets?: Array<{
    assetRef?: string;
    name: string;
    quantity: number;
    unit: string;
  }>;
  defects?: string;
  publicLocation?: string;
  handoverTerms?: string;
  expiresAt?: string;
  expiresAtIso?: string;
  expired?: boolean;
  effectiveState?: ProductStatus | "EXPIRED";
  reason?: string;
}

export interface LiveSession {
  token: string;
  userId: string;
  platformRoles: string[];
}

export interface LiveUser {
  id: string;
  login: string;
  workspaces?: string[];
  platformRoles: string[];
  permissions?: string[];
  merchants: Array<{
    id: string;
    name: string;
    state: string;
    sellerType?: SellerType;
    owner: boolean;
    roles: string[];
    permissions?: string[];
  }>;
  suppliers?: Array<{
    id: string;
    merchantId: string;
    name: string;
    state: string;
  }>;
}

export interface ShopInfo {
  merchantId: string;
  sellerType?: SellerType;
  shopName: string;
  logoRef: string;
  intro: string;
  servicePhone: string;
  pickupAddress: string;
  categories: string[];
  taxPolicy?: MerchantTaxPolicyDTO;
  readinessState?: string;
  readinessMissingItems?: string[];
}

export interface CategoryOption {
  code: string;
  name: string;
  parentCode?: string;
  scenes?: MarketScene[];
  sortOrder?: number;
  enabled?: boolean;
  version?: number;
}

export interface Merchant {
  id: string;
  name: string;
  owner: string;
  ownerId?: string;
  ownerLogin?: string | null;
  ownerStatus?: "ACTIVE" | "DISABLED" | "DELETED" | null;
  category: string;
  categories?: string[];
  status: "ACTIVE" | "PENDING" | "SUSPENDED" | "REJECTED";
  rawState?: string;
  sellerType?: SellerType;
  payeeRef?: string;
  qualificationRef?: string;
  reason?: string;
  taxPolicy?: MerchantTaxPolicyDTO;
  readinessState?: string;
  readinessMissingItems?: string[];
  products: number;
  publishedProducts?: number;
  paidAmount: number;
  paidOrderCount?: number;
  servicePhone?: string;
  pickupPointCount?: number;
  joinedAt: string;
  logo: string;
}

export type OrderStatusCode =
  | "AWAITING_FREIGHT_QUOTE"
  | "AWAITING_FREIGHT_CONFIRM"
  | "PENDING_PAYMENT"
  | "CLOSING"
  | "TO_SHIP"
  | "PARTIALLY_SHIPPED"
  | "SHIPPED"
  | "IN_TRANSIT"
  | "PENDING_RECEIPT"
  | "COMPLETED"
  | "CLOSED"
  | "AFTER_SALES"
  | "PAYMENT_EXCEPTION"
  | "SHIPPING_EXCEPTION";

export interface Order {
  statusCode?: OrderStatusCode;
  id: string;
  buyer: string;
  buyerId?: string;
  merchant: string;
  merchantId?: string;
  mode: ProductMode;
  item: string;
  amount: number;
  goodsCents?: number;
  freightCents?: number;
  totalCents?: number;
  freightMode?: string;
  freightSettlement?: string;
  freightNote?: string;
  purchasePurpose?: string;
  disclosureAckDigest?: string;
  disclosureAckAt?: string;
  status:
    | "待核定运费"
    | "待确认运费"
    | "待付款"
    | "关单核实中"
    | "待发货"
    | "部分发货"
    | "已发货"
    | "配送中"
    | "待收货"
    | "已完成"
    | "已关闭"
    | "售后中"
    | "付款异常"
    | "发货异常";
  createdAt: string;
  delivery: "物流" | "自提";
  state?: string;
  paymentState?: string;
  refundHeldCents?: number;
  version?: number;
  imageUrl?: string;
  evidenceId?: string;
  lines?: OrderLineItem[];
  deliveryInfo?: {
    receiver: string;
    phone: string;
    address: string;
    pickupPointId?: string;
    pickupPointName?: string;
    pickupPointPhone?: string;
    pickupPointHours?: string;
  };
  warehouse?: string;
  expiresAt?: string;
}

export interface OrderLineItem {
  id: string;
  listingId: string;
  stockId: string;
  title: string;
  quantity: number;
  shipped: number;
  unshippedRefundedQty?: number;
  frozenUnshippedQty?: number;
  fulfillmentMode?: "COMPANY_WAREHOUSE" | "SUPPLIER_DROPSHIP";
  received: number;
  amount: number;
  imageUrl?: string;
  evidenceId?: string;
}

export interface Quote {
  id: string;
  buyer: string;
  buyerId?: string;
  product: string;
  quantity: number;
  target: number;
  goodsTotalCents?: number;
  status:
    | "待回复"
    | "已报价"
    | "已接受"
    | "已接受 · 待下单"
    | "已下单成交"
    | "已过期"
    | "已失效"
    | "已撤回";
  expires: string;
  expiresAtIso?: string;
  rawState?: string;
  effectiveState?: string;
  invalidReason?: string | null;
  expired?: boolean;
  actionable?: boolean;
  lotVersion?: number;
  currentLotVersion?: number;
  lotExpiresAtIso?: string;
  lotId?: string;
  orderId?: string | null;
  merchantId?: string;
  version?: number;
  saleMode?: string;
  message?: string;
  unit?: string;
  region?: string;
  createdAt?: string;
  expectedDelivery?: string;
}

export type AfterSalesTimelineItem = TimelineEntryResponseDTO;

export interface AfterSalesItem {
  id: string;
  order: string;
  buyer: string;
  item: string;
  reason: string;
  status: "待处理" | "平台介入" | "处理中" | "已处理";
  time: string;
  rawState?: string;
  type?: string;
  resolutionMode?: string;
  lineCents?: Record<string, number>;
  lineTitles?: Record<string, string>;
  counterLineAmountsCents?: Record<string, number>;
  assetClaims?: Array<{
    assetRef: string;
    damagedQty: number;
    agreedAmountCents: number;
  }>;
  merchantId?: string;
  ownerId?: string;
  amount?: number;
  decisionReason?: string;
  returnCarrier?: string;
  returnTracking?: string;
  evidenceIds?: string[];
  timeline?: AfterSalesTimelineItem[];
}

export interface BankPayeeInfo {
  accountName: string;
  bankBranch: string;
  accountNo: string;
  simulated: boolean;
}

export interface PiiEncryptionStatusInfo {
  sensitiveTypeCount: number;
  unencryptedCount: number;
  staleKeyCount: number;
  activeKeyId: string;
  allowPlaintextRead: boolean;
  fullyEncrypted: boolean;
}

export interface PiiReencryptResult {
  reencrypted: number;
  activeKeyId: string;
  batchLimit: number;
  remainingUnencrypted: number;
  remainingStaleKey: number;
}

export interface HealthStatus {
  status: string;
  storageStatus?: string;
  diskStatus?: string;
  schedulerStatus?: string;
  liveMode: boolean;
  testPayments: boolean;
  bankTransfer?: boolean;
  bankPayee?: BankPayeeInfo | null;
  wechatLogin?: boolean;
  wechatPayments?: boolean;
  wechatPaySimulator?: boolean;
  wechatPayMode?: string;
  wechatShippingUpload?: boolean;
  wechatShippingSimulator?: boolean;
  wechatShippingMode?: string;
  logisticsTrackingProvider?: string;
  logisticsTrackingConfigured?: boolean;
  waybillProvider?: string;
  waybillConfigured?: boolean;
  enabledScenes?: MarketScene[];
  allowedSellerTypes?: SellerType[];
  pcStorefrontEnabled?: boolean;
  siteNotice?: string | null;
  bankDualCheckThresholdCents?: number | null;
}

export type WaybillIssueResult = WaybillResultResponseDTO;

export interface AuditLogItem {
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  command: string;
  targetType: string;
  targetId: string;
  requestKey: string;
  occurredAt: string;
}

export interface SystemJobsResult {
  expiredOrders: number;
  deliveredEvents: number;
  wechatSweep?: {
    checked?: number;
    failures?: number;
  };
  wechatShippingSweep?: {
    synced?: number;
    failed?: number;
    skipped?: number;
  };
}

export interface SearchSeed {
  section: PlatformSection;
  keyword: string;
  seq: number;
}

export interface PlatformPendingCounts {
  merchants?: number;
  clearance?: number;
  wholesale?: number;
  orders?: number;
  aftersales?: number;
  finance?: number;
}

export interface PlatformPaymentItem {
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  _merchantName?: string | null;
  _sellerType?: SellerType | null;
  orderId: string;
  channel: string;
  payeeRef: string;
  amountCents: number;
  state: string;
  providerTradeNo?: string | null;
  paidAt?: string | null;
  refundedCents: number;
  claimMakerBy?: string | null;
  claimMakerRef?: string | null;
  claimMakerReceivedAt?: string | null;
}

export interface PlatformVoucherItem {
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  _merchantName?: string | null;
  _sellerType?: SellerType | null;
  paymentId: string;
  evidenceIds: string[];
  payerNote: string;
  state: string;
  reviewedBy?: string | null;
  bankReference?: string | null;
  submittedAt: string;
  preVerifiedBy?: string | null;
  preVerifiedAmountCents?: number | null;
  preVerifiedReceivedAt?: string | null;
}

export interface PlatformRefundItem {
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  _merchantName?: string | null;
  _sellerType?: SellerType | null;
  orderId: string;
  paymentId: string;
  afterSalesId?: string | null;
  amountCents: number;
  state: string;
  providerRefundNo?: string | null;
  confirmedAt?: string | null;
  providerRefundedAt?: string | null;
  requestedBy?: string;
  authorizedBy?: string | null;
  authorizedAt?: string | null;
  settlementChannel?: string;
  providerStatus?: string;
}

export interface PlatformReconciliationItem {
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  _merchantName?: string | null;
  _sellerType?: SellerType | null;
  createdAt: string;
  sourceReference: string;
  mismatches: string[];
  comparedRows: number;
  periodStart?: string | null;
  periodEnd?: string | null;
  channel?: string | null;
  payeeRef?: string | null;
  comparedPayments?: number;
  comparedRefunds?: number;
  status?: string;
}

export interface ToastMessage {
  id: number;
  text: string;
  tone: "success" | "info" | "warning";
}

export interface DashboardSummary {
  scope: "platform" | "merchant";
  merchantId: string;
  window: string;
  ordersCreated?: number;
  paidOrders?: number;
  paidGmvCents?: number;
  netPaidCents?: number;
  confirmedPaymentCents?: number;
  pendingPayments?: number;
  pendingRefunds?: number;
  pendingInvoices?: number;
  pendingRedFlushVerifications?: number;
  reconciliationMismatches?: number;
  refundedCents?: number;
  generatedAt: string;
  windowStart: string;
  ordersByState?: Record<string, number>;
  paidByDay?: Record<string, { paidOrders: number; paidGmvCents: number }>;
  pendingPaymentOrders?: number;
  pendingBankVouchers?: number;
  publishedListings?: number;
  pendingListings?: number;
  lowStockItems?: number;
  pendingShipments?: number;
  pendingQuotes?: number;
  pendingAppointments?: number;
  pendingAfterSales?: number;
  pendingMerchantReviews?: number;
  activeMerchants?: number;
  suspendedMerchants?: number;
  pendingListingReviews?: number;
  pendingClearanceReviews?: number;
  pendingWholesaleReviews?: number;
  publishedClearanceListings?: number;
  publishedWholesaleListings?: number;
  publishedByCategory?: Record<string, number>;
  suspendedListings?: number;
  disputedAfterSales?: number;
}

export interface PlatformInvoiceItem {
  redAmountVerificationRequired?: boolean;
  history?: InvoiceDocumentResponseDTO[];
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  _merchantName?: string | null;
  _sellerType?: SellerType | null;
  orderId: string;
  amountCents: number;
  invoiceType: string;
  buyerKind: string;
  title: string;
  taxId?: string | null;
  email?: string | null;
  bankName?: string | null;
  bankAccount?: string | null;
  registerAddress?: string | null;
  registerPhone?: string | null;
  state: string;
  invoiceNo?: string | null;
  evidenceId?: string | null;
  issuedBy?: string | null;
  issuedAt?: string | null;
  rejectReason?: string | null;
  redFlushReason?: string | null;
  redFlushInvoiceNo?: string | null;
  redFlushEvidenceId?: string | null;
  redFlushedAt?: string | null;
  createdAt?: string | null;
  issuerMode?: string | null;
  updatedAt?: string | null;
}

export type WechatShippingSyncState =
  | "PENDING"
  | "SYNCED"
  | "SKIPPED_NON_WECHAT"
  | "SKIPPED_NOT_CONFIGURED"
  | "FAILED"
  | "DEAD";

export interface WechatShippingSyncItem {
  id: string;
  version: number;
  buyerUserId: string;
  merchantId: string;
  orderId: string;
  shipmentId: string;
  paymentId?: string | null;
  transactionId?: string | null;
  logisticsType: number;
  expressCompany?: string | null;
  trackingNo?: string | null;
  state: WechatShippingSyncState;
  attempts: number;
  lastError?: string | null;
  providerTraceId?: string | null;
  nextAttemptAt?: string | null;
  syncedAt?: string | null;
  updatedAt?: string | null;
}

export interface SupplierItem {
  id: string;
  version: number;
  merchantId: string;
  name: string;
  contactName?: string | null;
  contactPhone?: string | null;
  state: string;
  memberUserIds?: string[];
  apiKeyPrefix?: string | null;
  note?: string | null;
}

export interface FulfillmentDispatchLine {
  lineId: string;
  listingId?: string;
  title: string;
  supplierSkuCode?: string | null;
  quantity: number;
  supplierCostCents?: number | null;
}

export interface FulfillmentDispatchItem {
  id: string;
  version: number;
  orderId: string;
  merchantId: string;
  supplierId: string;
  scene?: string;
  state: string;
  receiver?: string | null;
  phone?: string | null;
  address?: string | null;
  lines: FulfillmentDispatchLine[];
  refunded?: Record<string, number>;
  pendingAttributionQty?: Record<string, number>;
  pendingUnshippedQty?: Record<string, number>;
  shippableQty?: Record<string, number>;
  shipped?: Record<string, number>;
  createdAt?: string | null;
}

export interface SupplierShipmentItem {
  id: string;
  version: number;
  orderId: string;
  merchantId: string;
  supplierId?: string | null;
  dispatchId?: string | null;
  fulfillmentMode?: string | null;
  trackingSource?: string | null;
  carrier: string;
  carrierCode?: string | null;
  trackingNo: string;
  trackingCorrectionCount?: number;
  previousTrackingNo?: string | null;
  quantities?: Record<string, number>;
  received?: Record<string, number>;
}

export interface SupplierReconciliationRow {
  dispatchId: string;
  merchantId: string;
  supplierId: string;
  supplierName: string;
  orderId: string;
  scene: string;
  lineId: string;
  title: string;
  supplierSkuCode?: string | null;
  pendingAttributionQty: number;
  pendingUnshippedQty: number;
  shippableQty: number;
  orderedQty: number;
  shippedQty: number;
  receivedQty: number;
  refundedQty: number;
  netShippedQty: number;
  netReceivedQty: number;
  unitCostCents?: number | null;
  shippedCostCents?: number | null;
  receivedCostCents?: number | null;
  dispatchState: string;
  orderState: string;
  paymentState: string;
  trackingSummary?: string;
  createdAt?: string;
}

export interface SupplierReconciliationReport {
  merchantId: string;
  supplierId: string;
  generatedAt: string;
  summary: {
    rowCount: number;
    pendingAttributionQty: number;
    pendingUnshippedQty: number;
    shippableQty: number;
    orderedQty: number;
    shippedQty: number;
    receivedQty: number;
    estimatedShippedCostCents: number | null;
    estimatedReceivedCostCents: number | null;
    refundedOrderCount: number;
  };
  rows: SupplierReconciliationRow[];
}
