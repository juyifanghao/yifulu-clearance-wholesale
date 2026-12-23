import { centsToYuanInput } from "./money";

export const LISTING_UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  "LISTING_NOT_PUBLISHED",
  "NOT_FOUND",
  "MERCHANT_NOT_ACTIVE",
  "INVALID_LISTING_STATE",
  "LISTING_EXPIRED",
]);

function extractErrorCode(cause: unknown): string {
  if (typeof cause !== "object" || cause === null) return "";
  const raw = (cause as { code?: unknown }).code;
  return typeof raw === "string" ? raw.trim() : "";
}

function extractErrorStatus(cause: unknown): number | null {
  if (typeof cause !== "object" || cause === null) return null;
  const raw = (cause as { status?: unknown }).status;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

/**
 * Identifies authoritative server rejections indicating a listing is no longer
 * published, no longer exists, or belongs to a suspended merchant.
 * Transient network or 5xx errors MUST return false.
 */
export function isListingUnavailableError(cause: unknown): boolean {
  const code = extractErrorCode(cause);
  if (code && LISTING_UNAVAILABLE_CODES.has(code)) {
    return true;
  }
  const status = extractErrorStatus(cause);
  return status === 404;
}

export function resolveListingUnavailableMessage(cause: unknown): string {
  const code = extractErrorCode(cause);
  const status = extractErrorStatus(cause);
  if (code === "NOT_FOUND" || status === 404) {
    return "该商品已下架或不存在，暂不可购买";
  }
  if (code === "MERCHANT_NOT_ACTIVE") {
    return "该商品所属店铺已暂停营业，暂不可购买";
  }
  if (code === "LISTING_EXPIRED") {
    return "该清仓批次已过期，暂不可购买";
  }
  return "商品尚未上架或已下架，暂不可购买";
}

export interface CommercialDisclosureInput {
  shopSellerType?: string | null;
  detailSellerType?: string | null;
  shopLegalName?: string | null;
  shopName?: string | null;
  detailMerchantName?: string | null;
  method: "SHIP" | "PICKUP";
  chosenPickupStoreName?: string | null;
  fulfillmentModes: ReadonlyArray<string | undefined | null>;
  displayFreightCents: number;
  freightMode?: string | null;
  freightSettlement?: string | null;
  freightPendingConfirmation?: boolean;
  estimatedFreightMinCents?: number | null;
  estimatedFreightMaxCents?: number | null;
  freightNote?: string | null;
  handlingTerms?: string | null;
}

export interface ResolvedCommercialDisclosures {
  sellerTypeKnown: boolean;
  effectiveSellerType: string | undefined;
  isSelfOperated: boolean;
  legalName: string;
  sellerAndPayeeText: string;
  fulfillmentText: string;
  mixedFulfillment: boolean;
  freightRuleText: string;
  invoiceRuleText: string;
}

/**
 * Issue #154 invariant:
 * NEVER fabricate a default seller type ("MERCHANT") or legal entity ("认证经营主体")
 * when authoritative seller metadata is unavailable. Fail honestly instead of
 * mislabeling self-operated listings as third-party merchants.
 */
export function resolveCommercialDisclosures(
  input: CommercialDisclosureInput,
): ResolvedCommercialDisclosures {
  const effectiveSellerType =
    (input.shopSellerType && input.shopSellerType.trim()) ||
    (input.detailSellerType && input.detailSellerType.trim()) ||
    undefined;
  const sellerTypeKnown = Boolean(effectiveSellerType);
  const isSelfOperated = effectiveSellerType === "SELF_OPERATED";
  const rawLegalName =
    input.shopLegalName?.trim() ||
    input.shopName?.trim() ||
    input.detailMerchantName?.trim() ||
    "";

  let sellerAndPayeeText: string;
  let invoiceRuleText: string;
  let legalName: string;

  if (!sellerTypeKnown) {
    legalName = rawLegalName;
    sellerAndPayeeText = "交易主体信息暂未加载，请返回刷新商品后重试";
    invoiceRuleText = "待确认销售主体后展示开票规则";
  } else if (isSelfOperated) {
    legalName = rawLegalName || "平台自营主体";
    sellerAndPayeeText = `平台自营（${legalName}）销售并收款`;
    invoiceRuleText = "支持在线开具电子普票 / 专票（平台自营开具）";
  } else {
    legalName = rawLegalName || "入驻商家";
    sellerAndPayeeText = `入驻商家「${legalName}」销售并按商家登记收款主体直收`;
    invoiceRuleText = `由「${legalName}」开具，请联系商家索取`;
  }

  let fulfillmentText: string;
  let mixedFulfillment = false;
  if (input.method === "PICKUP") {
    fulfillmentText = input.chosenPickupStoreName
      ? `门店自提（${input.chosenPickupStoreName}）`
      : "凭 8 位提货码到店自提";
  } else {
    const normalized = input.fulfillmentModes.map(
      (m) => m || "COMPANY_WAREHOUSE",
    );
    const hasWarehouse = normalized.some((m) => m !== "SUPPLIER_DROPSHIP");
    const hasDropship = normalized.some((m) => m === "SUPPLIER_DROPSHIP");
    if (hasWarehouse && hasDropship) {
      mixedFulfillment = true;
      fulfillmentText = "多仓发货，分包裹寄出";
    } else if (hasDropship) {
      fulfillmentText = "合作厂家直发";
    } else {
      fulfillmentText = "商家现货直发";
    }
  }

  let freightRuleText: string;
  if (input.freightPendingConfirmation || input.freightMode === "NEGOTIATED_FREIGHT") {
    freightRuleText = input.handlingTerms?.trim()
      ? `大宗协商运费（下单锁库待商家核价）· ${input.handlingTerms.trim()}`
      : "大宗协商运费 · 提交锁单后由商家核定运费并经买家确认后开放支付";
  } else if (
    input.freightSettlement === "MIXED" ||
    input.freightMode === "MIXED"
  ) {
    const hasMin = typeof input.estimatedFreightMinCents === "number";
    const hasMax = typeof input.estimatedFreightMaxCents === "number";
    const estRange =
      hasMin && hasMax
        ? `到付预估 ¥${centsToYuanInput(input.estimatedFreightMinCents ?? 0)}~¥${centsToYuanInput(input.estimatedFreightMaxCents ?? 0)}`
        : hasMin
          ? `到付预估约 ¥${centsToYuanInput(input.estimatedFreightMinCents ?? 0)} 起`
          : "";
    const parts = [
      `混合运费：线上预付 ¥${centsToYuanInput(input.displayFreightCents)} + 部分商品专线到付`,
      estRange,
      input.freightNote?.trim() ?? "",
    ].filter(Boolean);
    freightRuleText = parts.join(" · ");
  } else if (
    input.freightSettlement === "COLLECT_ON_DELIVERY" ||
    input.freightMode === "FREIGHT_COLLECT"
  ) {
    const hasMin = typeof input.estimatedFreightMinCents === "number";
    const hasMax = typeof input.estimatedFreightMaxCents === "number";
    const estRange =
      hasMin && hasMax
        ? `预估 ¥${centsToYuanInput(input.estimatedFreightMinCents ?? 0)}~¥${centsToYuanInput(input.estimatedFreightMaxCents ?? 0)}`
        : hasMin
          ? `预估约 ¥${centsToYuanInput(input.estimatedFreightMinCents ?? 0)} 起`
          : "";
    const parts = ["专线运费到付（线下付给物流商，非包邮）", estRange, input.freightNote?.trim() ?? ""].filter(Boolean);
    freightRuleText = parts.join(" · ");
  } else if (input.displayFreightCents === 0) {
    freightRuleText = "¥0.00（免运费）· 下单锁价";
  } else {
    freightRuleText = `¥${centsToYuanInput(input.displayFreightCents)} · 下单锁价`;
  }

  return {
    sellerTypeKnown,
    effectiveSellerType,
    isSelfOperated,
    legalName,
    sellerAndPayeeText,
    fulfillmentText,
    mixedFulfillment,
    freightRuleText,
    invoiceRuleText,
  };
}
