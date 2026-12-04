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
  appendEmptyBatchRow,
  createInitialBatchRows,
  duplicateBatchRow,
  markBatchRowFailed,
  markBatchRowSubmitting,
  markBatchRowSucceeded,
  patchBatchRow,
  removeBatchRowById,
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

export type WholesaleScalarField =
  | "publishMode"
  | "appendSpecToTitle"
  | "category"
  | "title"
  | "spuId"
  | "skuCode"
  | "mixedGroupId"
  | "unit"
  | "minOrderQty"
  | "purchaseStep"
  | "supplierId"
  | "supplierSkuCode"
  | "supplierCostYuan"
  | "deliveryFeeYuan"
  | "initialStock"
  | "description";

export type WholesaleScalarPatch = Partial<
  Pick<WholesaleCreateFormState, WholesaleScalarField>
>;

export type WholesaleCreateFormAction =
  | { type: "PATCH_FIELDS"; patch: WholesaleScalarPatch }
  | { type: "SYNC_CATEGORY"; category: string }
  | { type: "SYNC_UNIT"; unit: string }
  | {
      type: "SET_FULFILLMENT_MODE";
      mode: FulfillmentMode;
      firstActiveSupplierId?: string;
    }
  | { type: "TOGGLE_DELIVERY"; method: DeliveryMethod }
  | { type: "ADD_TIER" }
  | { type: "UPDATE_TIER"; index: number; patch: Partial<TierDraftInput> }
  | { type: "REMOVE_TIER"; index: number }
  | { type: "ADD_SPEC" }
  | { type: "UPDATE_SPEC"; index: number; patch: Partial<SpecPairInput> }
  | { type: "REMOVE_SPEC"; index: number }
  | {
      type: "SET_BATCH_MATRIX";
      batchSpecKeys: string[];
      batchRows: BatchSkuRow[];
    }
  | {
      type: "UPDATE_BATCH_ROW";
      rowId: string;
      updater: (row: BatchSkuRow) => Partial<BatchSkuRow>;
    }
  | { type: "ADD_EMPTY_BATCH_ROW"; baseSkuPrefix: string }
  | { type: "COPY_BATCH_ROW"; baseSkuPrefix: string; sourceIndex?: number }
  | { type: "REMOVE_BATCH_ROW"; rowId: string }
  | { type: "MARK_BATCH_ROW_SUBMITTING"; rowId: string }
  | { type: "MARK_BATCH_ROW_SUCCEEDED"; rowId: string; createdOfferId: string }
  | { type: "MARK_BATCH_ROW_FAILED"; rowId: string; errorMsg: string }
  | { type: "APPEND_IMAGES"; items: GalleryImageItem[] }
  | { type: "SET_PRIMARY_IMAGE"; id: string }
  | { type: "REMOVE_IMAGE"; id: string }
  | {
      type: "APPLY_RESTORED_DRAFT";
      draft: WholesaleSavedDraft;
      baseSkuPrefix: string;
      markEdited: boolean;
    }
  | { type: "FINISH_RESTORE_DRAFT_IMAGES"; images: GalleryImageItem[] };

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
    preselectedPolicy?.thresholdType === "QUANTITY" && preselectedPolicy.quantityUnit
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

function applyRestoredDraftState(
  state: WholesaleCreateFormState,
  draft: WholesaleSavedDraft,
  baseSkuPrefix: string,
  markEdited: boolean,
): WholesaleCreateFormState {
  const restoredSpecKeys = draft.batchSpecKeys?.length
    ? draft.batchSpecKeys.slice(0, MAX_BATCH_SPEC_DIMENSIONS)
    : ["规格"];
  return {
    ...state,
    publishMode: draft.publishMode || "SINGLE",
    category: draft.category || state.category,
    title: draft.title ?? "",
    appendSpecToTitle: draft.appendSpecToTitle !== false,
    spuId: draft.spuId || state.spuId,
    skuCode: draft.skuCode || state.skuCode,
    unit: draft.unit || state.unit,
    minOrderQty: draft.minOrderQty || state.minOrderQty,
    purchaseStep: draft.purchaseStep || state.purchaseStep,
    tiers: draft.tiers?.length ? draft.tiers : state.tiers,
    specs: draft.specs?.length ? draft.specs : state.specs,
    batchSpecKeys: draft.batchSpecKeys?.length
      ? restoredSpecKeys
      : state.batchSpecKeys,
    batchRows: draft.batchRows?.length
      ? restoreBatchRowsFromDraft(draft.batchRows, restoredSpecKeys, baseSkuPrefix)
      : state.batchRows,
    mixedGroupId: draft.mixedGroupId ?? "",
    fulfillmentMode: draft.fulfillmentMode ?? "COMPANY_WAREHOUSE",
    supplierId: draft.supplierId ?? "",
    supplierSkuCode: draft.supplierSkuCode ?? "",
    supplierCostYuan: draft.supplierCostYuan ?? "",
    deliveryMethods: new Set<DeliveryMethod>(
      draft.deliveryMethods?.length ? draft.deliveryMethods : ["SHIP"],
    ),
    deliveryFeeYuan: draft.deliveryFeeYuan ?? "15",
    initialStock: draft.initialStock ?? "200",
    description: draft.description ?? "",
    userEdited: markEdited ? true : state.userEdited,
  };
}

export function wholesaleCreateFormReducer(
  state: WholesaleCreateFormState,
  action: WholesaleCreateFormAction,
): WholesaleCreateFormState {
  switch (action.type) {
    case "PATCH_FIELDS":
      return { ...state, ...action.patch, userEdited: true };
    case "SYNC_CATEGORY":
      return state.category === action.category
        ? state
        : { ...state, category: action.category };
    case "SYNC_UNIT":
      return state.unit === action.unit ? state : { ...state, unit: action.unit };
    case "SET_FULFILLMENT_MODE": {
      const nextMethods =
        action.mode === "SUPPLIER_DROPSHIP"
          ? new Set<DeliveryMethod>(["SHIP"])
          : state.deliveryMethods;
      const nextSupplierId =
        action.mode === "SUPPLIER_DROPSHIP" &&
        !state.supplierId &&
        action.firstActiveSupplierId
          ? action.firstActiveSupplierId
          : state.supplierId;
      return {
        ...state,
        fulfillmentMode: action.mode,
        deliveryMethods: nextMethods,
        supplierId: nextSupplierId,
        userEdited: true,
      };
    }
    case "TOGGLE_DELIVERY": {
      if (state.fulfillmentMode === "SUPPLIER_DROPSHIP" && action.method === "PICKUP") {
        return state;
      }
      const next = new Set(state.deliveryMethods);
      if (next.has(action.method)) next.delete(action.method);
      else next.add(action.method);
      return { ...state, deliveryMethods: next, userEdited: true };
    }
    case "ADD_TIER": {
      const last = state.tiers[state.tiers.length - 1];
      const nextThreshold = Math.max(10, (Number(last?.threshold) || 1) * 2);
      const nextPrice = Math.max(
        0.01,
        Number(((Number(last?.unitPrice) || 10) * 0.95).toFixed(2)),
      );
      return {
        ...state,
        tiers: [
          ...state.tiers,
          { threshold: String(nextThreshold), unitPrice: nextPrice.toFixed(2) },
        ],
        userEdited: true,
      };
    }
    case "UPDATE_TIER":
      return {
        ...state,
        tiers: state.tiers.map((row, idx) =>
          idx === action.index ? { ...row, ...action.patch } : row,
        ),
        userEdited: true,
      };
    case "REMOVE_TIER":
      return {
        ...state,
        tiers: state.tiers.filter((_, idx) => idx !== action.index),
        userEdited: true,
      };
    case "ADD_SPEC":
      return { ...state, specs: [...state.specs, { key: "", value: "" }], userEdited: true };
    case "UPDATE_SPEC":
      return {
        ...state,
        specs: state.specs.map((item, idx) =>
          idx === action.index ? { ...item, ...action.patch } : item,
        ),
        userEdited: true,
      };
    case "REMOVE_SPEC":
      return {
        ...state,
        specs:
          state.specs.length === 1
            ? [{ key: "", value: "" }]
            : state.specs.filter((_, idx) => idx !== action.index),
        userEdited: true,
      };
    case "SET_BATCH_MATRIX":
      return {
        ...state,
        batchSpecKeys: action.batchSpecKeys,
        batchRows: action.batchRows,
        userEdited: true,
      };
    case "UPDATE_BATCH_ROW":
      return {
        ...state,
        batchRows: patchBatchRow(state.batchRows, action.rowId, action.updater),
        userEdited: true,
      };
    case "ADD_EMPTY_BATCH_ROW":
      return {
        ...state,
        batchRows: appendEmptyBatchRow(
          state.batchRows,
          action.baseSkuPrefix,
          state.batchSpecKeys,
        ),
        userEdited: true,
      };
    case "COPY_BATCH_ROW":
      return {
        ...state,
        batchRows: duplicateBatchRow(
          state.batchRows,
          action.baseSkuPrefix,
          state.batchSpecKeys,
          action.sourceIndex,
        ),
        userEdited: true,
      };
    case "REMOVE_BATCH_ROW":
      return {
        ...state,
        batchRows: removeBatchRowById(state.batchRows, action.rowId),
        userEdited: true,
      };
    case "MARK_BATCH_ROW_SUBMITTING":
      return { ...state, batchRows: markBatchRowSubmitting(state.batchRows, action.rowId) };
    case "MARK_BATCH_ROW_SUCCEEDED":
      return {
        ...state,
        batchRows: markBatchRowSucceeded(
          state.batchRows,
          action.rowId,
          action.createdOfferId,
        ),
      };
    case "MARK_BATCH_ROW_FAILED":
      return {
        ...state,
        batchRows: markBatchRowFailed(state.batchRows, action.rowId, action.errorMsg),
      };
    case "APPEND_IMAGES":
      return { ...state, images: [...state.images, ...action.items], userEdited: true };
    case "SET_PRIMARY_IMAGE": {
      const hit = state.images.find((img) => img.id === action.id);
      if (!hit) return { ...state, userEdited: true };
      return {
        ...state,
        images: [hit, ...state.images.filter((img) => img.id !== action.id)],
        userEdited: true,
      };
    }
    case "REMOVE_IMAGE":
      return {
        ...state,
        images: state.images.filter((item) => item.id !== action.id),
        userEdited: true,
      };
    case "APPLY_RESTORED_DRAFT":
      return applyRestoredDraftState(
        state,
        action.draft,
        action.baseSkuPrefix,
        action.markEdited,
      );
    case "FINISH_RESTORE_DRAFT_IMAGES":
      return { ...state, images: action.images, userEdited: true };
  }
}
