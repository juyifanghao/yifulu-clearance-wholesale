import { centsToYuanInput, parseYuanToCents } from "../../../domain/money";
import type {
  CategoryOption,
  DeliveryMethod,
  FulfillmentMode,
  SupplierItem,
} from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import type {
  BatchSkuRow,
  PublishMode,
  WholesaleCloneSeed,
  WholesaleSavedDraft,
} from "./offerHelpers";
import {
  MAX_BATCH_SPEC_DIMENSIONS,
  createInitialBatchRows,
  restoreBatchRowsFromDraft,
  type SpecPairInput,
  type TierDraftInput,
} from "./wholesaleCreateModel";

export interface MixedPolicyUnitRule {
  id: string;
  thresholdType: string;
  quantityUnit?: string | null;
}

export interface WholesaleCreateFormState {
  publishMode: PublishMode;
  appendSpecToTitle: boolean;
  category: string;
  title: string;
  spuId: string;
  skuCode: string;
  mixedGroupId: string;
  unit: string;
  baseUnit: string;
  unitsPerPackage: string;
  sampleUnitPriceYuan: string;
  maxSampleQty: string;
  minOrderQty: string;
  purchaseStep: string;
  tiers: TierDraftInput[];
  specs: SpecPairInput[];
  batchSpecKeys: string[];
  batchRows: BatchSkuRow[];
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostYuan: string;
  deliveryMethods: Set<DeliveryMethod>;
  deliveryFeeYuan: string;
  initialStock: string;
  description: string;
  images: GalleryImageItem[];
  userEdited: boolean;
}

export interface WholesaleFormInitInput {
  initialMode: PublishMode;
  baseCodeSeed: string;
  defaultMixedGroupId: string;
  selectableCategories: ReadonlyArray<CategoryOption>;
  suppliers: ReadonlyArray<SupplierItem>;
  mixedPolicies: ReadonlyArray<MixedPolicyUnitRule>;
  seed?: WholesaleCloneSeed;
}

export function createInitialWholesaleFormState(
  input: WholesaleFormInitInput,
): WholesaleCreateFormState {
  const {
    initialMode,
    baseCodeSeed,
    defaultMixedGroupId,
    selectableCategories,
    suppliers,
    mixedPolicies,
    seed,
  } = input;
  const mixedGroupId = seed?.mixedGroupId || defaultMixedGroupId || "";
  const preselectedPolicy = mixedPolicies.find((p) => p.id === mixedGroupId);
  const unit =
    preselectedPolicy?.thresholdType === "QUANTITY" &&
    preselectedPolicy.quantityUnit
      ? preselectedPolicy.quantityUnit
      : (seed?.unit ?? "箱");
  const batchSpecKeys =
    seed?.specKeys && seed.specKeys.length > 0
      ? seed.specKeys.slice(0, MAX_BATCH_SPEC_DIMENSIONS)
      : ["规格"];
  const fulfillmentMode: FulfillmentMode =
    seed?.fulfillmentMode ?? "COMPANY_WAREHOUSE";
  const deliveryMethods: Set<DeliveryMethod> =
    fulfillmentMode === "SUPPLIER_DROPSHIP"
      ? new Set(["SHIP"])
      : new Set(seed?.deliveryMethods ?? ["SHIP", "PICKUP"]);

  return {
    publishMode: initialMode,
    appendSpecToTitle: true,
    category: seed?.category || selectableCategories[0]?.code || "GENERAL",
    title: seed?.title ?? "",
    spuId: seed?.spuId || `SPU-${baseCodeSeed}`,
    skuCode: `SKU-${baseCodeSeed}`,
    mixedGroupId,
    unit,
    baseUnit: seed?.baseUnit ?? "",
    unitsPerPackage:
      seed?.unitsPerPackage && seed.unitsPerPackage > 1
        ? String(seed.unitsPerPackage)
        : "",
    sampleUnitPriceYuan: seed?.sampleUnitPriceYuan ?? "",
    maxSampleQty:
      seed?.maxSampleQty && seed.maxSampleQty > 0
        ? String(seed.maxSampleQty)
        : "",
    minOrderQty: String(seed?.minOrderQty ?? 10),
    purchaseStep: String(seed?.purchaseStep ?? 5),
    tiers: seed?.tiers?.length
      ? seed.tiers.map((t, idx) => ({
          threshold: idx === 0 ? "1" : String(t.threshold),
          unitPrice: String(t.unitPrice),
        }))
      : [
          { threshold: "1", unitPrice: "32.00" },
          { threshold: "50", unitPrice: "28.50" },
        ],
    specs:
      seed?.specKeys && seed.specKeys.length > 0
        ? seed.specKeys.map((key) => ({ key, value: "" }))
        : [{ key: seed ? "规格" : "", value: "" }],
    batchSpecKeys,
    batchRows: createInitialBatchRows(`SKU-${baseCodeSeed}`, batchSpecKeys),
    fulfillmentMode,
    supplierId:
      seed?.supplierId || suppliers.find((s) => s.state === "ACTIVE")?.id || "",
    supplierSkuCode: seed?.supplierSkuCode ?? "",
    supplierCostYuan: seed?.supplierCostYuan ?? "",
    deliveryMethods,
    deliveryFeeYuan: seed?.deliveryFeeYuan ?? "15",
    initialStock: "200",
    description: seed?.description ?? "",
    images: seed?.images ?? [],
    userEdited: false,
  };
}

export function buildRestoredWholesaleFormState(
  current: WholesaleCreateFormState,
  draft: WholesaleSavedDraft,
  baseSkuPrefix: string,
  hydratedImages?: GalleryImageItem[],
): WholesaleCreateFormState {
  const restoredSpecKeys = draft.batchSpecKeys?.length
    ? draft.batchSpecKeys.slice(0, MAX_BATCH_SPEC_DIMENSIONS)
    : ["规格"];
  const fulfillmentMode = draft.fulfillmentMode ?? "COMPANY_WAREHOUSE";
  return {
    ...current,
    publishMode: draft.publishMode || "SINGLE",
    category: draft.category || current.category,
    title: draft.title ?? "",
    appendSpecToTitle: draft.appendSpecToTitle !== false,
    spuId: draft.spuId || current.spuId,
    skuCode: draft.skuCode || current.skuCode,
    unit: draft.unit || current.unit,
    baseUnit: draft.baseUnit ?? "",
    unitsPerPackage: draft.unitsPerPackage ?? "",
    sampleUnitPriceYuan: draft.sampleUnitPriceYuan ?? "",
    maxSampleQty: draft.maxSampleQty ?? "",
    minOrderQty: draft.minOrderQty || current.minOrderQty,
    purchaseStep: draft.purchaseStep || current.purchaseStep,
    tiers: draft.tiers?.length ? draft.tiers : current.tiers,
    specs: draft.specs?.length ? draft.specs : current.specs,
    batchSpecKeys: draft.batchSpecKeys?.length
      ? restoredSpecKeys
      : current.batchSpecKeys,
    batchRows: draft.batchRows?.length
      ? restoreBatchRowsFromDraft(
          draft.batchRows,
          restoredSpecKeys,
          baseSkuPrefix,
        )
      : current.batchRows,
    mixedGroupId: draft.mixedGroupId ?? "",
    fulfillmentMode,
    supplierId: draft.supplierId ?? "",
    supplierSkuCode: draft.supplierSkuCode ?? "",
    supplierCostYuan: draft.supplierCostYuan ?? "",
    deliveryMethods:
      fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? new Set<DeliveryMethod>(["SHIP"])
        : new Set<DeliveryMethod>(
            draft.deliveryMethods?.length ? draft.deliveryMethods : ["SHIP"],
          ),
    deliveryFeeYuan: draft.deliveryFeeYuan ?? "15",
    initialStock: draft.initialStock ?? "200",
    description: draft.description ?? "",
    images: hydratedImages ?? current.images,
    userEdited: true,
  };
}

export function buildNextWholesaleTierDraft(
  tiers: ReadonlyArray<TierDraftInput> | undefined,
): TierDraftInput {
  const last = tiers && tiers.length > 0 ? tiers[tiers.length - 1] : undefined;
  const nextThreshold = Math.max(10, (Number(last?.threshold) || 1) * 2);
  const lastCents = parseYuanToCents(last?.unitPrice) ?? 1000;
  const nextCents = Math.max(1, Math.floor((lastCents * 95) / 100));
  return {
    threshold: String(nextThreshold),
    unitPrice: centsToYuanInput(nextCents),
  };
}
