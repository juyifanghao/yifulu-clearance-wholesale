import { formatMoneyFromCents } from "../../../domain/money";
import { registerSessionResetListener } from "../../../services/api";
import { isRecord } from "../../../services/apiBoundary";
import type { DeliveryMethod, FulfillmentMode, PriceTier, Product } from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import type { MerchantMixedPolicy } from "../../../queries/merchantQueries";

export const WHOLESALE_TITLE_MAX_LENGTH = 160;
export const WHOLESALE_DESCRIPTION_MAX_LENGTH = 3000;
export const WHOLESALE_CODE_MAX_LENGTH = 80;
export const WHOLESALE_SPEC_NAME_MAX_LENGTH = 40;
export const WHOLESALE_SPEC_VALUE_MAX_LENGTH = 80;
export const WHOLESALE_UNIT_MAX_LENGTH = 30;
export const STOCK_ADJUST_REASON_MAX_LENGTH = 500;
export const OFFERS_SEARCH_MAX_LENGTH = 100;

export type QuoteTab = "all" | "published" | "suspended" | "pending" | "abnormal";
export type EditorTab = "pricing" | "profile";
export type PublishMode = "SINGLE" | "BATCH";

export interface WholesaleCloneSeed {
  spuId: string;
  title: string;
  category: string;
  unit: string;
  baseUnit?: string;
  unitsPerPackage?: number;
  sampleUnitPriceYuan?: string;
  maxSampleQty?: number;
  minOrderQty: number;
  purchaseStep: number;
  tiers: PriceTier[];
  specKeys: string[];
  mixedGroupId: string;
  deliveryMethods: DeliveryMethod[];
  deliveryFeeYuan: string;
  description: string;
  images: GalleryImageItem[];
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostYuan: string;
}

export interface BatchSkuRow {
  rowId: string;
  idempotencyKey: string;
  specValues: Record<string, string>;
  skuCode: string;
  overrideBasePriceYuan: string;
  stock: string;
  supplierSkuCode: string;
  overrideSupplierCostYuan: string;
  status: "IDLE" | "SUBMITTING" | "SUCCESS" | "FAILED";
  errorMsg: string;
  createdOfferId?: string;
}

export interface WholesaleSavedDraft {
  savedAt: string;
  publishMode: PublishMode;
  category: string;
  title: string;
  appendSpecToTitle: boolean;
  spuId: string;
  skuCode: string;
  unit: string;
  baseUnit?: string;
  unitsPerPackage?: string;
  sampleUnitPriceYuan?: string;
  maxSampleQty?: string;
  minOrderQty: string;
  purchaseStep: string;
  tiers: Array<{ threshold: string; unitPrice: string }>;
  specs: Array<{ key: string; value: string }>;
  batchSpecKeys: string[];
  batchRows: Array<{
    specValues: Record<string, string>;
    skuCode: string;
    overrideBasePriceYuan: string;
    stock: string;
    supplierSkuCode: string;
    overrideSupplierCostYuan?: string;
  }>;
  mixedGroupId: string;
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostYuan: string;
  deliveryMethods: DeliveryMethod[];
  deliveryFeeYuan: string;
  initialStock: string;
  description: string;
  images: Array<{ id: string; name: string }>;
}

export const WHOLESALE_UNIT_PILLS = ["箱", "件", "包", "套", "卷", "个"];
export const STOCK_DELTA_PILLS = [10, 50, 100, 500];
export const STOCK_REASON_PILLS: Array<{
  label: string;
  dir: "ADD" | "SUB";
  text: string;
}> = [
  { label: "到货入库", dir: "ADD", text: "新批次到货入库" },
  { label: "日常补货", dir: "ADD", text: "仓库日常补货上架" },
  { label: "盘点核减", dir: "SUB", text: "仓库定期盘点核减" },
  { label: "破损损耗", dir: "SUB", text: "包装破损损耗核减" },
];

export const makeIdempotencyKey = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
};

const WHOLESALE_DRAFT_KEY_PREFIX = "yifulu.draft.wholesale.";

const trackedDraftSessionKeys = new Set<string>();

export const makeDraftStorageKey = (
  merchantId: string,
  userId?: string | null,
): string => {
  const mid = (merchantId ?? "").trim();
  const uid = (userId ?? "").trim();
  if (!mid || !uid) return "";
  return `${WHOLESALE_DRAFT_KEY_PREFIX}${mid}.${uid}`;
};

const ARRAY_DRAFT_KEYS = [
  "tiers",
  "specs",
  "batchSpecKeys",
  "batchRows",
  "deliveryMethods",
  "images",
] as const;

export const readSavedWholesaleDraft = (
  merchantId: string,
  userId?: string | null,
): WholesaleSavedDraft | null => {
  const storageKey = makeDraftStorageKey(merchantId, userId);
  if (!storageKey || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    if (parsed.title !== undefined && typeof parsed.title !== "string") {
      return null;
    }
    for (const key of ARRAY_DRAFT_KEYS) {
      if (parsed[key] !== undefined && !Array.isArray(parsed[key])) {
        return null;
      }
    }
    return parsed as unknown as WholesaleSavedDraft;
  } catch {
    return null;
  }
};

export const writeSavedWholesaleDraft = (
  merchantId: string,
  draft: WholesaleSavedDraft,
  userId?: string | null,
): void => {
  const storageKey = makeDraftStorageKey(merchantId, userId);
  if (!storageKey || typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(draft));
    trackedDraftSessionKeys.add(storageKey);
  } catch {
    // Ignore storage quota errors
  }
};

export const clearSavedWholesaleDraft = (
  merchantId: string,
  userId?: string | null,
): void => {
  const storageKey = makeDraftStorageKey(merchantId, userId);
  if (!storageKey || typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(storageKey);
    trackedDraftSessionKeys.delete(storageKey);
  } catch {
    // Ignore storage errors
  }
};

export const clearSessionWholesaleDrafts = (userId?: string | null): void => {
  if (typeof localStorage === "undefined") return;
  const uid = (userId ?? "").trim();
  try {
    for (const key of trackedDraftSessionKeys) {
      if (!uid || key.endsWith(`.${uid}`)) {
        localStorage.removeItem(key);
        trackedDraftSessionKeys.delete(key);
      }
    }
    if (uid) {
      const suffix = `.${uid}`;
      const toRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (
          key &&
          key.startsWith(WHOLESALE_DRAFT_KEY_PREFIX) &&
          key.endsWith(suffix)
        ) {
          toRemove.push(key);
        }
      }
      for (const key of toRemove) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage errors
  }
};

registerSessionResetListener(() => {
  clearSessionWholesaleDrafts();
});

export const formatDiscountTag = (basePrice: number, tierPrice: number): string => {
  if (!Number.isFinite(basePrice) || basePrice <= 0) return "";
  if (
    !Number.isFinite(tierPrice) ||
    tierPrice <= 0 ||
    tierPrice >= basePrice
  ) {
    return "";
  }
  const fold = (tierPrice / basePrice) * 10;
  if (fold >= 9.95) return "";
  return `${fold.toFixed(1).replace(/\.0$/, "")}折`;
};

export const parseSpecsText = (
  specs?: string,
): Array<{ key: string; value: string }> => {
  if (!specs) return [{ key: "", value: "" }];
  const pairs = specs
    .split("·")
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const idx = chunk.indexOf("：");
      if (idx > 0) {
        return {
          key: chunk.slice(0, idx).trim(),
          value: chunk.slice(idx + 1).trim(),
        };
      }
      return { key: "规格", value: chunk };
    });
  return pairs.length > 0 ? pairs : [{ key: "", value: "" }];
};

export const formatMixedPolicySummary = (policy: MerchantMixedPolicy): string => {
  const threshold =
    policy.thresholdType === "AMOUNT"
      ? `满 ${formatMoneyFromCents(policy.minimum)}`
      : `满 ${policy.minimum} ${policy.quantityUnit || "件"}`;
  const waive = policy.waiveSkuMinimum ? "免单款起批量" : "保留单款起批量";
  return `${threshold} · ${waive}`;
};

export type OfferStatusTab =
  | "all"
  | "published"
  | "suspended"
  | "pending"
  | "abnormal";

export type OfferStatusBucket = Exclude<OfferStatusTab, "all">;

export interface OfferStatusCounts {
  all: number;
  published: number;
  suspended: number;
  pending: number;
  abnormal: number;
}

const GENERIC_SELF_SUSPEND_REASONS: ReadonlySet<string> = new Set([
  "工作台下架",
  "商家自主下架",
]);

/**
 * Authoritative 4-way mutually exclusive partition of wholesale listing statuses.
 * Guarantees published + suspended + pending + abnormal === all.
 */
export const resolveOfferStatusBucket = (
  product: Pick<Product, "status">,
): OfferStatusBucket => {
  if (product.status === "PUBLISHED") return "published";
  if (product.status === "SUSPENDED") return "suspended";
  if (product.status === "PENDING_REVIEW") return "pending";
  return "abnormal";
};

export const computeOfferStatusCounts = (
  items: ReadonlyArray<Pick<Product, "status">>,
): OfferStatusCounts => {
  const activeItems = items.filter((item) => item.status !== "ARCHIVED");
  const counts: OfferStatusCounts = {
    all: activeItems.length,
    published: 0,
    suspended: 0,
    pending: 0,
    abnormal: 0,
  };
  for (const item of activeItems) {
    counts[resolveOfferStatusBucket(item)] += 1;
  }
  return counts;
};

export const matchesOfferStatusTab = (
  product: Pick<Product, "status">,
  tab: OfferStatusTab,
): boolean => tab === "all" || resolveOfferStatusBucket(product) === tab;

export const deriveOfferQuoteStatus = (
  status: Product["status"],
): "NORMAL" | "PENDING" | "ABNORMAL" => {
  if (status === "REJECTED") return "ABNORMAL";
  if (status === "PENDING_REVIEW") return "PENDING";
  return "NORMAL";
};

/**
 * Resolves the status note shown under a wholesale listing's status badge.
 * Suppresses stale/generic merchant self-suspension notes while preserving
 * platform rejection reasons and explicit platform suspension reasons.
 */
export const resolveOfferDisplayReason = (
  product: Pick<Product, "status" | "reason">,
): string => {
  const reason = (product.reason ?? "").trim();
  if (!reason) return "";
  if (
    product.status === "SUSPENDED" &&
    GENERIC_SELF_SUSPEND_REASONS.has(reason)
  ) {
    return "";
  }
  return reason;
};

export const productTone = (product: Product) => {
  if (product.status === "PUBLISHED") return "green";
  if (product.status === "PENDING_REVIEW") return "orange";
  if (
    product.status === "SUSPENDED" ||
    product.status === "REJECTED" ||
    product.quoteStatus === "ABNORMAL"
  ) {
    return "red";
  }
  return "gray";
};

export const makeBatchRow = (
  baseSkuPrefix: string,
  index: number,
  specKeys: string[],
  defaults?: Partial<
    Pick<
      BatchSkuRow,
      | "specValues"
      | "overrideBasePriceYuan"
      | "stock"
      | "supplierSkuCode"
      | "overrideSupplierCostYuan"
    >
  >,
): BatchSkuRow => {
  const specValues: Record<string, string> = {};
  for (const key of specKeys) {
    specValues[key] = defaults?.specValues?.[key] ?? "";
  }
  const seq = String(index + 1).padStart(2, "0");
  return {
    rowId: `row_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 6)}`,
    idempotencyKey: makeIdempotencyKey(),
    specValues,
    skuCode: `${baseSkuPrefix}-${seq}`,
    overrideBasePriceYuan: defaults?.overrideBasePriceYuan ?? "",
    stock: defaults?.stock ?? "200",
    supplierSkuCode: defaults?.supplierSkuCode ?? "",
    overrideSupplierCostYuan: defaults?.overrideSupplierCostYuan ?? "",
    status: "IDLE",
    errorMsg: "",
  };
};
