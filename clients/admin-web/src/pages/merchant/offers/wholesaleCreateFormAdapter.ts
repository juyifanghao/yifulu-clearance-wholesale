import type { DeliveryMethod } from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import type { WholesaleAntdFormValues } from "./WholesaleBasicInfoSection";
import type { BatchSkuRow } from "./offerHelpers";
import type { WholesaleCreateFormState } from "./wholesaleCreateFormReducer";

export function buildWholesaleInitialFormValues(
  initialState: WholesaleCreateFormState,
): WholesaleAntdFormValues {
  return {
    publishMode: initialState.publishMode,
    appendSpecToTitle: initialState.appendSpecToTitle,
    category: initialState.category,
    title: initialState.title,
    spuId: initialState.spuId,
    skuCode: initialState.skuCode,
    mixedGroupId: initialState.mixedGroupId,
    unit: initialState.unit,
    baseUnit: initialState.baseUnit,
    unitsPerPackage: initialState.unitsPerPackage,
    sampleUnitPriceYuan: initialState.sampleUnitPriceYuan,
    maxSampleQty: initialState.maxSampleQty,
    minOrderQty: initialState.minOrderQty,
    purchaseStep: initialState.purchaseStep,
    tiers: initialState.tiers,
    specs: initialState.specs,
    fulfillmentMode: initialState.fulfillmentMode,
    supplierId: initialState.supplierId,
    supplierSkuCode: initialState.supplierSkuCode,
    supplierCostYuan: initialState.supplierCostYuan,
    deliveryMethods: Array.from(initialState.deliveryMethods),
    deliveryFeeYuan: initialState.deliveryFeeYuan,
    initialStock: initialState.initialStock,
    description: initialState.description,
  };
}

export function buildWholesaleRestoredFormPatch(
  restored: WholesaleCreateFormState,
): WholesaleAntdFormValues {
  return buildWholesaleInitialFormValues(restored);
}

export function assembleWholesaleFormState(params: {
  vals: Partial<WholesaleAntdFormValues>;
  initialState: WholesaleCreateFormState;
  batchSpecKeys: string[];
  batchRows: BatchSkuRow[];
  images: GalleryImageItem[];
  userEdited: boolean;
}): WholesaleCreateFormState {
  const { vals, initialState, batchSpecKeys, batchRows, images, userEdited } =
    params;
  const fm = vals.fulfillmentMode ?? initialState.fulfillmentMode;
  const rawMethods =
    vals.deliveryMethods ?? Array.from(initialState.deliveryMethods);
  const methodSet: Set<DeliveryMethod> =
    fm === "SUPPLIER_DROPSHIP"
      ? new Set(["SHIP"])
      : new Set(
          rawMethods.filter(
            (m): m is DeliveryMethod => m === "SHIP" || m === "PICKUP",
          ),
        );
  return {
    publishMode: vals.publishMode ?? initialState.publishMode,
    appendSpecToTitle: vals.appendSpecToTitle ?? initialState.appendSpecToTitle,
    category: vals.category ?? initialState.category,
    title: vals.title ?? "",
    spuId: vals.spuId ?? initialState.spuId,
    skuCode: vals.skuCode ?? initialState.skuCode,
    mixedGroupId: vals.mixedGroupId ?? "",
    unit: vals.unit ?? initialState.unit,
    baseUnit: vals.baseUnit ?? "",
    unitsPerPackage:
      vals.unitsPerPackage == null ? "" : String(vals.unitsPerPackage),
    sampleUnitPriceYuan:
      vals.sampleUnitPriceYuan == null ? "" : String(vals.sampleUnitPriceYuan),
    maxSampleQty: vals.maxSampleQty == null ? "" : String(vals.maxSampleQty),
    minOrderQty: String(vals.minOrderQty ?? initialState.minOrderQty),
    purchaseStep: String(vals.purchaseStep ?? initialState.purchaseStep),
    tiers: vals.tiers?.length ? vals.tiers : initialState.tiers,
    specs: vals.specs?.length ? vals.specs : [{ key: "", value: "" }],
    batchSpecKeys,
    batchRows,
    fulfillmentMode: fm,
    supplierId: vals.supplierId ?? "",
    supplierSkuCode: vals.supplierSkuCode ?? "",
    supplierCostYuan: vals.supplierCostYuan ?? "",
    deliveryMethods: methodSet,
    deliveryFeeYuan: String(
      vals.deliveryFeeYuan ?? initialState.deliveryFeeYuan,
    ),
    initialStock: String(vals.initialStock ?? initialState.initialStock),
    description: vals.description ?? "",
    images,
    userEdited,
  };
}
