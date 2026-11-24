import type {
  ClearanceLotAssetLine,
  CommandPayloads,
  DeliveryMethod,
  Disclosure,
  FulfillmentMode,
  SellerType,
} from "../../generated/contracts";
import { formatBuyerContact, shortCode } from "../../components/ui";
import { api } from "../../services/api";
import type { CategoryOption, ProductStatus, SupplierItem } from "../../types";

export type { DeliveryMethod, FulfillmentMode, SellerType };

export const SELLER_TYPE_META: Record<
  SellerType,
  { label: string; tone: "orange" | "blue" | "green"; desc: string }
> = {
  SELF_OPERATED: {
    label: "自营",
    tone: "orange",
    desc: "平台自营直管主体",
  },
  FACTORY: {
    label: "工厂",
    tone: "blue",
    desc: "源头生产工厂主体",
  },
  MERCHANT: {
    label: "商家",
    tone: "green",
    desc: "认证经营商家主体",
  },
};

export function normalizeSellerType(value: unknown): SellerType {
  if (value === "SELF_OPERATED" || value === "FACTORY" || value === "MERCHANT") {
    return value;
  }
  return "MERCHANT";
}

const MERCHANT_ERROR_MESSAGES: Record<string, string> = {
  FORBIDDEN: "当前岗位没有执行该操作的权限",
  SELF_APPROVAL_FORBIDDEN: "不能审核本人或所属店铺记录，请由平台审核员处理",
  MAKER_CHECKER_REQUIRED: "需由独立平台财务人员核验确认",
  MERCHANT_NOT_ACTIVE: "当前店铺未处于营业状态，暂不可执行该操作",
  CATEGORY_NOT_ALLOWED: "所选分类不在当前店铺已核准的经营范围内",
  UNIQUE_CLAIM_CONFLICT: "店内规格货号已被占用，请更换货号后重试",
  VERSION_CONFLICT: "商品或单据刚刚已更新，请刷新列表后重新提交",
  SUSPEND_BEFORE_REVISION: "在售商品请先下架后再保存资料修改",
  RESERVED_LOT_CANNOT_CHANGE: "当前清仓批次存在买家待发锁定库存，暂不可修改",
  LOT_ALREADY_SOLD: "整批打包清仓批次已售出，不可再次修改",
  LISTING_EXPIRED: "截止有效期必须晚于当前时间",
  IMAGES_REQUIRED: "请至少上传 1 张（最多 8 张）清晰商品实拍图",
  EVIDENCE_REQUIRED: "请至少上传 1 张（最多 8 张）本人上传的商品实拍图",
  TOO_MANY_SPECS: "规格参数最多支持添加 10 项",
  UNSUPPORTED_FILE_TYPE: "仅支持 PNG 或 JPG 格式图片文件",
  FILE_SIZE_LIMIT: "单张图片大小需在 2MB 以内且文件不能为空",
  INVALID_FILE_ENCODING: "图片文件无法解析，请重新选择本地 PNG/JPG 图片",
  FIRST_TIER_MUST_START_AT_ONE: "基准批发价起订数量必须从 1 开始",
  TIERS_NOT_STRICTLY_INCREASING: "阶梯起订数量必须严格递增",
  TIER_PRICE_INCREASE: "阶梯单价不能高于前一档",
  PRICE_MUST_BE_POSITIVE: "商品价格必须大于 0",
  INVALID_DELIVERY: "请至少选择一种交付方式（快递发货 / 到店自提）",
  DROPSHIP_PICKUP_NOT_SUPPORTED: "厂家一件代发商品仅支持快递发货，不支持到店自提",
  WAREHOUSE_SUPPLIER_NOT_ALLOWED: "自有仓现货模式无需绑定代发供应商",
  SUPPLIER_NOT_FOUND: "所选代发供应商不存在，请刷新后重新选择",
  SUPPLIER_MERCHANT_MISMATCH: "所选代发供应商不属于当前店铺",
  SUPPLIER_NOT_ACTIVE: "所选代发供应商已停用，请先启用或更换其他供应商",
  SUPPLIER_DISABLED: "该代发供应商已停用，无法执行当前操作",
  DISPATCH_NOT_SHIPPABLE: "该代发派单当前状态不支持继续录单发货",
  SHIP_EXCEEDS_DISPATCH: "本次发货数量超出待发剩余数量",
  TRACKING_CORRECTION_LIMIT_REACHED: "每个包裹最多仅可更正一次物流单号",
  SHIPMENT_ALREADY_RECEIVED: "买家已确认收货，不能再修改物流单号",
  PIECE_REQUIRES_HOMOGENEOUS_ASSET: "按件销售仅支持单品，多件组合请选择整批打包",
  DUPLICATE_ASSET: "同一批次内的物品明细不能重复",
  ZERO_ADJUSTMENT: "库存调整数量不能为 0",
  CLEARANCE_CANNOT_REPLENISH: "清仓批次不支持补货增加库存",
  CANNOT_REMOVE_RESERVED_STOCK: "核减后实物在库不能低于买家已锁定的待发数量",
  STOCK_LIMIT: "库存总量不能超过 1,000,000",
  INVALID_PICKUP_CODE: "提货码核验未通过，请核对买家出示的 8 位提货码",
  PICKUP_CODE_EXPIRED: "自提有效期已过，当前提货码已失效",
  PICKUP_ALREADY_USED_OR_UNAVAILABLE: "该自提单已核销完成或当前不可核销",
  AFTERSALES_BLOCKS_HANDOVER: "当前订单存在处理中的售后申请，暂不可核销提货",
  INVALID_AFTERSALES_STATE: "售后单状态已更新，请刷新后查看最新进度",
  AFTERSALES_NOT_APPROVED: "售后单审核通过或验货完成后方可发起退款",
  PAYMENT_NOT_CONFIRMED: "关联订单尚未确认付款到账，无法发起退款",
  INVALID_LISTING_STATE: "当前商品状态已变更，请刷新列表后重试",
};

export function formatMerchantError(
  error: unknown,
  fallback = "提交未成功，请核对信息后重试",
): string {
  const typed = error as (Error & { code?: string }) | undefined;
  if (typed?.code && MERCHANT_ERROR_MESSAGES[typed.code]) {
    return MERCHANT_ERROR_MESSAGES[typed.code];
  }
  if (typed instanceof Error && typed.message) {
    if (MERCHANT_ERROR_MESSAGES[typed.message]) {
      return MERCHANT_ERROR_MESSAGES[typed.message];
    }
    return typed.message;
  }
  return fallback;
}

async function withMerchantError<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const wrapped = new Error(formatMerchantError(error)) as Error & {
      code?: string;
    };
    wrapped.code = (error as { code?: string } | undefined)?.code;
    throw wrapped;
  }
}

export async function uploadProductImage(file: File): Promise<string> {
  if (!file || file.size <= 8) {
    throw new Error("图片文件为空或已损坏，请选择有效 PNG/JPG 图片");
  }
  if (file.size > 2 * 1024 * 1024) {
    throw new Error("单张图片不能超过 2MB，请压缩后上传");
  }
  const lower = file.name.toLowerCase();
  let mediaType = file.type;
  if (mediaType === "image/jpg" || (!mediaType && /\.jpe?g$/.test(lower))) {
    mediaType = "image/jpeg";
  } else if (!mediaType && lower.endsWith(".png")) {
    mediaType = "image/png";
  }
  if (mediaType !== "image/png" && mediaType !== "image/jpeg") {
    throw new Error("仅支持 PNG 或 JPG 格式图片（单张最大 2MB）");
  }
  const normalizedFile =
    file.type === mediaType
      ? file
      : new File([file], file.name, { type: mediaType });
  try {
    const uploaded = await api.uploadEvidence(normalizedFile, "PRODUCT");
    return uploaded.id;
  } catch (error) {
    throw new Error(formatMerchantError(error, "图片上传失败，请检查文件格式"));
  }
}

const unavailableEvidenceIds = new Set<string>();

export async function fetchAuthorizedEvidenceUrl(
  evidenceId: string,
): Promise<string | null> {
  if (!evidenceId) return null;
  const cached = api.getCachedEvidenceUrl(evidenceId);
  if (cached) return cached;
  if (!api.isLive() || unavailableEvidenceIds.has(evidenceId)) return null;
  if (!api.hasSession()) return null;
  try {
    const objectUrl = await api.fetchEvidenceObjectUrl(evidenceId);
    api.cacheEvidenceUrl(evidenceId, objectUrl);
    return objectUrl;
  } catch {
    unavailableEvidenceIds.add(evidenceId);
    return null;
  }
}

export interface InventorySnapshot {
  id: string;
  version: number;
  merchantId: string;
  onHand: number;
  reserved: number;
  sold: number;
  replenishable: boolean;
}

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

export interface ClearanceLotRecord {
  lotId: string;
  listingId: string;
  stockId: string;
  merchantId: string;
  title: string;
  category: string;
  saleMode: "PIECE" | "TAKE_ALL";
  assets: ClearanceLotAssetLine[];
  unitOrLotPriceCents: number;
  negotiable: boolean;
  disclosure: Disclosure;
  deliveryMethods: DeliveryMethod[];
  deliveryFeeCents: number;
  expiresAt: string;
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostCents: number | null;
  lotVersion: number;
  listingState: ProductStatus;
  listingVersion: number;
  reviewReason: string;
  publishedAt?: string | null;
  onHand: number;
  reserved: number;
  sold: number;
  inventoryVersion: number;
  imageUrl?: string;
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
}

export interface PickupPointItem {
  id: string;
  version: number;
  merchantId: string;
  name: string;
  address: string;
  contactPhone: string;
  businessHours: string;
  enabled: boolean;
  updatedAt: string;
}

export interface MerchantShipment {
  id: string;
  version: number;
  ownerId: string;
  merchantId: string;
  orderId: string;
  method: "SHIP" | "PICKUP";
  quantities: Record<string, number>;
  received: Record<string, number>;
  carrier: string;
  trackingNo: string;
  pickupLocation: string;
  pickupExpiresAt: string;
  state: "READY" | "SHIPPED" | "PARTIALLY_RECEIVED" | "RECEIVED";
}

export interface AfterSalesTimelineEntry {
  occurredAt: string;
  actorId: string;
  actorRole: string;
  action: string;
  targetState: string;
  note: string;
}

export interface MerchantAfterSalesDetail {
  id: string;
  version: number;
  ownerId: string;
  buyerDisplay?: string;
  merchantId: string;
  orderId: string;
  type: "REFUND_ONLY" | "RETURN_REFUND";
  quantities: Record<string, number>;
  lineCents: Record<string, number>;
  freightCents: number;
  totalRefundCents: number;
  reason: string;
  evidenceIds: string[];
  state: string;
  decisionReason: string;
  returnCarrier: string;
  returnTracking: string;
  createdAt: string;
  reviewDeadline: string;
  timeline: AfterSalesTimelineEntry[];
  orderLinesSummary: string;
  orderTotalCents: number;
  refundId?: string;
  refundState?: string;
}

const mapListingStatus = (rawState: unknown): ProductStatus => {
  const value = String(rawState ?? "");
  if (value === "PUBLISHED") return "PUBLISHED";
  if (value === "REJECTED") return "REJECTED";
  if (value === "SUSPENDED") return "SUSPENDED";
  return "PENDING_REVIEW";
};

const normalizeWholesaleDetail = (raw: any): MerchantWholesaleDetail => {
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
      ? raw.tiers.map((tier: any) => ({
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

export async function loadMerchantSuppliers(
  merchantId: string,
): Promise<SupplierItem[]> {
  if (!api.isLive()) {
    return [
      {
        id: "sup-demo-1",
        version: 0,
        merchantId,
        name: "义乌源头日百直发一厂",
        contactName: "陈厂长",
        contactPhone: "13800138101",
        state: "ACTIVE",
        memberUserIds: [],
        note: "16:00 前截单当日揽收",
      },
      {
        id: "sup-demo-2",
        version: 0,
        merchantId,
        name: "佛山精工五金代发云仓",
        contactName: "周主管",
        contactPhone: "13900139202",
        state: "ACTIVE",
        memberUserIds: [],
        note: "默认发顺丰/中通快运",
      },
    ];
  }
  if (!merchantId) return [];
  const page = await api.query<SupplierItem>("suppliers", "merchant", merchantId);
  return page.items;
}

export async function loadMerchantOfferDetail(
  offerId: string,
): Promise<MerchantWholesaleDetail | null> {
  if (!api.isLive() || !offerId) return null;
  const raw = await api.resource<any>("offers", offerId).catch(() => null);
  return raw ? normalizeWholesaleDetail(raw) : null;
}

export async function loadMerchantOffersMap(
  merchantId: string,
): Promise<Map<string, MerchantWholesaleDetail>> {
  const map = new Map<string, MerchantWholesaleDetail>();
  if (!api.isLive() || !merchantId) return map;
  const page = await api
    .query<any>("offers", "merchant", merchantId)
    .catch(() => ({ items: [] as any[] }));
  for (const raw of page.items) {
    const detail = normalizeWholesaleDetail(raw);
    if (detail.id) map.set(detail.id, detail);
  }
  return map;
}

export async function reviseMerchantWholesale(
  payload: CommandPayloads["wholesale.revise"],
): Promise<MerchantWholesaleDetail> {
  const raw = await withMerchantError(() =>
    api.runCommand<"wholesale.revise", any>("wholesale.revise", payload),
  );
  return normalizeWholesaleDetail(raw);
}

export async function loadSceneCategories(
  scene: "WHOLESALE" | "CLEARANCE",
): Promise<CategoryOption[]> {
  if (!api.isLive()) {
    return scene === "WHOLESALE"
      ? [
          { code: "GENERAL", name: "日用百货", scenes: ["WHOLESALE", "CLEARANCE"] },
          { code: "PACKAGING", name: "包装耗材", scenes: ["WHOLESALE"] },
          { code: "HARDWARE", name: "五金工具", scenes: ["WHOLESALE", "CLEARANCE"] },
          { code: "OFFICE", name: "办公文具", scenes: ["WHOLESALE"] },
        ]
      : [
          { code: "EQUIPMENT", name: "商用设备", scenes: ["CLEARANCE"] },
          { code: "GENERAL", name: "日用百货", scenes: ["WHOLESALE", "CLEARANCE"] },
          { code: "DISPLAY", name: "展示陈列", scenes: ["CLEARANCE"] },
        ];
  }
  const items = await api.loadCategories(scene);
  return items.filter((item) => item.enabled !== false);
}

export async function loadInventoryItem(
  stockId: string,
): Promise<InventorySnapshot> {
  const raw = await api.resource<any>("inventory", stockId);
  return {
    id: String(raw.id ?? stockId),
    version: Number(raw.version ?? 0),
    merchantId: String(raw.merchantId ?? ""),
    onHand: Number(raw.onHand ?? 0),
    reserved: Number(raw.reserved ?? 0),
    sold: Number(raw.sold ?? 0),
    replenishable: Boolean(raw.replenishable),
  };
}

export async function createWholesaleOffer(
  payload: CommandPayloads["wholesale.create"],
) {
  return withMerchantError(() => api.runCommand("wholesale.create", payload));
}

export async function adjustMerchantStock(
  payload: CommandPayloads["inventory.adjust"],
): Promise<InventorySnapshot> {
  const raw = await withMerchantError(() =>
    api.runCommand<"inventory.adjust", any>("inventory.adjust", payload),
  );
  return {
    id: String(raw?.id ?? payload.stockId),
    version: Number(raw?.version ?? payload.expectedVersion + 1),
    merchantId: String(raw?.merchantId ?? ""),
    onHand: Number(raw?.onHand ?? 0),
    reserved: Number(raw?.reserved ?? 0),
    sold: Number(raw?.sold ?? 0),
    replenishable: Boolean(raw?.replenishable ?? true),
  };
}

export async function resubmitMerchantListing(listingId: string) {
  return withMerchantError(() =>
    api.runCommand("listing.resubmit", { listingId }),
  );
}

export async function suspendMerchantListing(
  listingId: string,
  reason: string,
) {
  return withMerchantError(() =>
    api.runCommand("listing.suspend", { listingId, reason }),
  );
}

export async function loadMerchantClearanceLots(
  merchantId: string,
  canReadInventory = true,
): Promise<ClearanceLotRecord[]> {
  const page = await api.query<any>("listings", "merchant", merchantId);
  const clearanceListings = page.items.filter(
    (item) => String(item.scene ?? "").toUpperCase() === "CLEARANCE",
  );
  const rows = await Promise.all(
    clearanceListings.map(async (listing): Promise<ClearanceLotRecord | null> => {
      const targetId = String(listing.targetId ?? listing.id);
      const stockId = String(listing.stockId ?? targetId);
      const [lot, inventory] = await Promise.all([
        api.resource<any>("lots", targetId).catch(() => null),
        canReadInventory
          ? api.resource<any>("inventory", stockId).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!lot) return null;
      const saleMode: "PIECE" | "TAKE_ALL" =
        lot.saleMode === "TAKE_ALL" ? "TAKE_ALL" : "PIECE";
      const assets: ClearanceLotAssetLine[] = Array.isArray(lot.assets)
        ? lot.assets.map((asset: any) => ({
            assetRef: String(asset.assetRef ?? ""),
            name: String(asset.name ?? ""),
            quantity: Number(asset.quantity ?? 1),
            unit: String(asset.unit ?? "件"),
          }))
        : [];
      const fallbackOnHand =
        saleMode === "TAKE_ALL" ? 1 : Number(assets[0]?.quantity ?? 0);
      const fulfillmentMode: FulfillmentMode =
        lot.fulfillmentMode === "SUPPLIER_DROPSHIP"
          ? "SUPPLIER_DROPSHIP"
          : "COMPANY_WAREHOUSE";
      return {
        lotId: String(lot.id ?? targetId),
        listingId: String(listing.id),
        stockId,
        merchantId: String(lot.merchantId ?? merchantId),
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
          images: Array.isArray(lot.disclosure?.images)
            ? lot.disclosure.images.map(String)
            : [],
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
        lotVersion: Number(lot.version ?? 0),
        listingState: mapListingStatus(listing.state),
        listingVersion: Number(listing.version ?? 0),
        reviewReason: String(listing.reviewReason ?? ""),
        publishedAt: listing.publishedAt ? String(listing.publishedAt) : null,
        onHand: inventory ? Number(inventory.onHand ?? 0) : fallbackOnHand,
        reserved: Number(inventory?.reserved ?? 0),
        sold: Number(inventory?.sold ?? 0),
        inventoryVersion: Number(inventory?.version ?? 0),
        imageUrl: (() => {
          const imgs = Array.isArray(lot.disclosure?.images)
            ? lot.disclosure.images.map(String)
            : [];
          const first = imgs[0] ?? "";
          if (!first) return undefined;
          const lid = String(listing.id ?? "");
          const notExp =
            !lot.expiresAt ||
            new Date(String(lot.expiresAt)).getTime() > Date.now();
          if (api.isLive() && lid && String(listing.state) === "PUBLISHED" && notExp) {
            return api.publicMediaUrl(lid, first);
          }
          return api.getCachedEvidenceUrl(first);
        })(),
      };
    }),
  );
  return rows.filter((item): item is ClearanceLotRecord => item !== null);
}

export async function createClearanceLot(
  payload: CommandPayloads["clearance.create"],
) {
  return withMerchantError(() => api.runCommand("clearance.create", payload));
}

export async function reviseClearanceLot(
  payload: CommandPayloads["clearance.revise"],
) {
  return withMerchantError(() => api.runCommand("clearance.revise", payload));
}

export async function loadMerchantStorefront(
  merchantId: string,
  fallbackSellerType?: unknown,
  fallbackName = "未命名店铺",
): Promise<MerchantStorefrontView> {
  if (!api.isLive()) {
    return {
      merchantId,
      sellerType: normalizeSellerType(fallbackSellerType),
      shopName: fallbackName,
      logoRef: "",
      intro: "源头现货直发，支持整批采购与多门店自提。",
      servicePhone: "400-800-0001",
      pickupAddress: "深圳市龙岗区一号中心仓自提区",
      categories: ["GENERAL", "PACKAGING", "EQUIPMENT"],
    };
  }
  const publicShop = await api.loadShop(merchantId);
  if (publicShop) {
    const rawShop = publicShop as ShopInfoWithSellerType;
    return {
      merchantId: String(publicShop.merchantId || merchantId),
      sellerType: normalizeSellerType(rawShop.sellerType ?? fallbackSellerType),
      shopName: String(publicShop.shopName || fallbackName),
      logoRef: String(publicShop.logoRef ?? ""),
      intro: String(publicShop.intro ?? ""),
      servicePhone: String(publicShop.servicePhone ?? ""),
      pickupAddress: String(publicShop.pickupAddress ?? ""),
      categories: Array.isArray(publicShop.categories)
        ? publicShop.categories.map(String)
        : [],
    };
  }
  const sf = await api.resource<any>("storefronts", merchantId).catch(() => null);
  return {
    merchantId,
    sellerType: normalizeSellerType(fallbackSellerType),
    shopName: String(sf?.shopName || fallbackName),
    logoRef: String(sf?.logoRef ?? ""),
    intro: String(sf?.intro ?? ""),
    servicePhone: String(sf?.servicePhone ?? ""),
    pickupAddress: String(sf?.pickupAddress ?? ""),
    categories: [],
  };
}

type ShopInfoWithSellerType = {
  sellerType?: string;
};

export async function saveMerchantStorefront(
  payload: CommandPayloads["merchant.storefront"],
) {
  return withMerchantError(() =>
    api.runCommand("merchant.storefront", payload),
  );
}

export async function loadMerchantPickupPoints(
  merchantId: string,
): Promise<PickupPointItem[]> {
  if (!api.isLive()) {
    return [
      {
        id: "pp-demo-1",
        version: 0,
        merchantId,
        name: "中心直营一店",
        address: "深圳市福田区华强北路 101 号",
        contactPhone: "0755-88880001",
        businessHours: "09:00-21:00",
        enabled: true,
        updatedAt: new Date().toISOString(),
      },
      {
        id: "pp-demo-2",
        version: 0,
        merchantId,
        name: "龙岗平湖仓储二店",
        address: "深圳市龙岗区平湖华南城二号仓",
        contactPhone: "0755-88880002",
        businessHours: "08:30-18:00",
        enabled: true,
        updatedAt: new Date().toISOString(),
      },
    ];
  }
  const page = await api.query<any>("pickupPoints", "merchant", merchantId);
  return page.items.map((raw) => ({
    id: String(raw.id ?? ""),
    version: Number(raw.version ?? 0),
    merchantId: String(raw.merchantId ?? merchantId),
    name: String(raw.name ?? ""),
    address: String(raw.address ?? ""),
    contactPhone: String(raw.contactPhone ?? ""),
    businessHours: String(raw.businessHours ?? ""),
    enabled: Boolean(raw.enabled),
    updatedAt: String(raw.updatedAt ?? ""),
  }));
}

export async function createMerchantPickupPoint(
  payload: CommandPayloads["merchant.pickupPointCreate"],
): Promise<PickupPointItem> {
  const raw = await withMerchantError(() =>
    api.runCommand<"merchant.pickupPointCreate", any>(
      "merchant.pickupPointCreate",
      payload,
    ),
  );
  return {
    id: String(raw?.id ?? ""),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? payload.merchantId),
    name: String(raw?.name ?? payload.name),
    address: String(raw?.address ?? payload.address),
    contactPhone: String(raw?.contactPhone ?? payload.contactPhone),
    businessHours: String(raw?.businessHours ?? payload.businessHours ?? ""),
    enabled: Boolean(raw?.enabled ?? true),
    updatedAt: String(raw?.updatedAt ?? new Date().toISOString()),
  };
}

export async function updateMerchantPickupPoint(
  payload: CommandPayloads["merchant.pickupPointUpdate"],
): Promise<PickupPointItem> {
  const raw = await withMerchantError(() =>
    api.runCommand<"merchant.pickupPointUpdate", any>(
      "merchant.pickupPointUpdate",
      payload,
    ),
  );
  return {
    id: String(raw?.id ?? payload.pickupPointId),
    version: Number(raw?.version ?? 0),
    merchantId: String(raw?.merchantId ?? ""),
    name: String(raw?.name ?? payload.name),
    address: String(raw?.address ?? payload.address),
    contactPhone: String(raw?.contactPhone ?? payload.contactPhone),
    businessHours: String(raw?.businessHours ?? payload.businessHours ?? ""),
    enabled: Boolean(raw?.enabled ?? payload.enabled ?? true),
    updatedAt: String(raw?.updatedAt ?? new Date().toISOString()),
  };
}

export async function loadMerchantShipments(
  merchantId: string,
): Promise<MerchantShipment[]> {
  if (!api.isLive() || !merchantId) return [];
  const page = await api.query<any>("shipments", "merchant", merchantId);
  return page.items.map((raw) => ({
    id: String(raw.id ?? ""),
    version: Number(raw.version ?? 0),
    ownerId: String(raw.ownerId ?? ""),
    merchantId: String(raw.merchantId ?? merchantId),
    orderId: String(raw.orderId ?? ""),
    method: raw.method === "PICKUP" ? "PICKUP" : "SHIP",
    quantities:
      raw.quantities && typeof raw.quantities === "object" ? raw.quantities : {},
    received:
      raw.received && typeof raw.received === "object" ? raw.received : {},
    carrier: String(raw.carrier ?? ""),
    trackingNo: String(raw.trackingNo ?? ""),
    pickupLocation: String(raw.pickupLocation ?? ""),
    pickupExpiresAt: String(raw.pickupExpiresAt ?? ""),
    state: (raw.state ?? "SHIPPED") as MerchantShipment["state"],
  }));
}

export async function verifyMerchantPickupCode(
  shipmentId: string,
  code: string,
): Promise<MerchantShipment> {
  const raw = await withMerchantError(() =>
    api.runCommand<"shipment.pickup", any>("shipment.pickup", {
      shipmentId,
      code: code.trim(),
    }),
  );
  return {
    id: String(raw?.id ?? shipmentId),
    version: Number(raw?.version ?? 0),
    ownerId: String(raw?.ownerId ?? ""),
    merchantId: String(raw?.merchantId ?? ""),
    orderId: String(raw?.orderId ?? ""),
    method: "PICKUP",
    quantities:
      raw?.quantities && typeof raw.quantities === "object"
        ? raw.quantities
        : {},
    received:
      raw?.received && typeof raw.received === "object" ? raw.received : {},
    carrier: String(raw?.carrier ?? ""),
    trackingNo: String(raw?.trackingNo ?? ""),
    pickupLocation: String(raw?.pickupLocation ?? ""),
    pickupExpiresAt: String(raw?.pickupExpiresAt ?? ""),
    state: "RECEIVED",
  };
}

export async function loadMerchantAfterSalesDetails(
  merchantId: string,
): Promise<MerchantAfterSalesDetail[]> {
  if (!api.isLive()) return [];
  const [afterPage, refundPage] = await Promise.all([
    api.query<any>("aftersales", "merchant", merchantId),
    api
      .query<any>("refunds", "merchant", merchantId)
      .catch(() => ({ items: [] as any[] })),
  ]);
  const refundByAfterSales = new Map<string, any>();
  for (const r of refundPage.items) {
    if (r?.afterSalesId) {
      refundByAfterSales.set(String(r.afterSalesId), r);
    }
  }
  return Promise.all(
    afterPage.items.map(async (raw) => {
      const orderId = String(raw.orderId ?? "");
      const order = orderId
        ? await api.resource<any>("orders", orderId).catch(() => null)
        : null;
      const quantities: Record<string, number> = {};
      if (raw.allocation?.quantities && typeof raw.allocation.quantities === "object") {
        for (const [k, v] of Object.entries(raw.allocation.quantities)) {
          quantities[k] = Number(v ?? 0);
        }
      }
      const lineCents: Record<string, number> = {};
      let goodsSum = 0;
      if (raw.allocation?.cents && typeof raw.allocation.cents === "object") {
        for (const [k, v] of Object.entries(raw.allocation.cents)) {
          const num = Number(v ?? 0);
          lineCents[k] = num;
          goodsSum += num;
        }
      }
      const freightCents = Number(raw.allocation?.freightCents ?? 0);
      const totalRefundCents = goodsSum + freightCents;
      const orderLines = Array.isArray(order?.lines) ? order.lines : [];
      const orderLinesSummary =
        orderLines
          .map((line: any) => {
            const lineId = String(line.lineId ?? line.id ?? "");
            const requestedQty = quantities[lineId];
            return requestedQty
              ? `${String(line.title ?? "商品")} × ${requestedQty}`
              : `${String(line.title ?? "商品")} × ${Number(line.quantity ?? 1)}`;
          })
          .join("、") || "订单商品";
      const refund = refundByAfterSales.get(String(raw.id));
      const ownerIdStr = String(raw.ownerId ?? "");
      const fallbackBuyer = ownerIdStr
        ? `采购商 #${shortCode(ownerIdStr, 6)}`
        : "采购客户";
      const buyerDisplay = order?.delivery
        ? formatBuyerContact(
            String(order.delivery.receiver ?? ""),
            String(order.delivery.phone ?? ""),
            fallbackBuyer,
          )
        : fallbackBuyer;
      return {
        id: String(raw.id ?? ""),
        version: Number(raw.version ?? 0),
        ownerId: ownerIdStr,
        buyerDisplay,
        merchantId: String(raw.merchantId ?? merchantId),
        orderId,
        type:
          raw.type === "RETURN_REFUND" ? "RETURN_REFUND" : "REFUND_ONLY",
        quantities,
        lineCents,
        freightCents,
        totalRefundCents,
        reason: String(raw.reason ?? ""),
        evidenceIds: Array.isArray(raw.evidenceIds)
          ? raw.evidenceIds.map(String)
          : [],
        state: String(raw.state ?? "APPLIED"),
        decisionReason: String(raw.decisionReason ?? ""),
        returnCarrier: String(raw.returnCarrier ?? ""),
        returnTracking: String(raw.returnTracking ?? ""),
        createdAt: String(raw.createdAt ?? ""),
        reviewDeadline: String(raw.reviewDeadline ?? ""),
        timeline: Array.isArray(raw.timeline)
          ? raw.timeline.map((entry: any) => ({
              occurredAt: String(entry.occurredAt ?? ""),
              actorId: String(entry.actorId ?? ""),
              actorRole: String(entry.actorRole ?? ""),
              action: String(entry.action ?? ""),
              targetState: String(entry.targetState ?? ""),
              note: String(entry.note ?? ""),
            }))
          : [],
        orderLinesSummary,
        orderTotalCents: Number(order?.totalCents ?? totalRefundCents),
        refundId: refund ? String(refund.id) : undefined,
        refundState: refund ? String(refund.state) : undefined,
      };
    }),
  );
}

export async function reviewMerchantAfterSales(
  payload: CommandPayloads["aftersales.review"],
) {
  return withMerchantError(() => api.runCommand("aftersales.review", payload));
}

export async function inspectMerchantReturn(
  payload: CommandPayloads["aftersales.inspect"],
) {
  return withMerchantError(() => api.runCommand("aftersales.inspect", payload));
}

export async function requestMerchantRefund(afterSalesId: string) {
  return withMerchantError(() =>
    api.runCommand("refund.request", { afterSalesId }),
  );
}
