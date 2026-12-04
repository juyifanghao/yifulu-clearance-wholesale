import {
  centsToYuanInput,
  parseOptionalYuanToCents,
  parseYuanToCents,
} from "../../../domain/money";
import type {
  CommandPayloads,
  DeliveryMethod,
  FulfillmentMode,
} from "../../../generated/contracts";
import type { SupplierItem } from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import type { ClearanceLotRecord } from "../api/merchantClearanceApi";
import { formatDateTimeInput } from "../shared";
import { STANDARD_OWNERSHIP_DECLARATION } from "./clearanceHelpers";
import { promotePrimaryGalleryImage } from "./clearanceCreateModel";

export interface ClearanceReviseInitialInputs {
  priceYuan: string;
  feeYuan: string;
  costYuan: string;
}

export interface ClearanceReviseFormState {
  title: string;
  priceYuan: string;
  negotiable: boolean;
  condition: string;
  defects: string;
  sourceLocation: string;
  warrantyTerms: string;
  handoverTerms: string;
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostYuan: string;
  deliveryMethods: Set<DeliveryMethod>;
  deliveryFeeYuan: string;
  selectedExpiryDays: number | null;
  expiresAt: string;
  images: GalleryImageItem[];
}

export type ClearanceReviseFormAction =
  | { type: "SET_FIELD"; patch: Partial<ClearanceReviseFormState> }
  | {
      type: "SET_FULFILLMENT_MODE";
      mode: FulfillmentMode;
      suppliers: SupplierItem[];
    }
  | { type: "TOGGLE_DELIVERY"; method: DeliveryMethod }
  | { type: "APPLY_EXPIRY_PRESET"; days: number }
  | { type: "SET_EXPIRES_AT"; value: string }
  | { type: "APPEND_IMAGES"; items: GalleryImageItem[] }
  | { type: "SET_PRIMARY_IMAGE"; id: string }
  | { type: "REMOVE_IMAGE"; id: string };

export function deriveReviseInitialInputs(
  lot: ClearanceLotRecord,
): ClearanceReviseInitialInputs {
  return {
    priceYuan: centsToYuanInput(lot.unitOrLotPriceCents),
    feeYuan: centsToYuanInput(lot.deliveryFeeCents),
    costYuan:
      lot.supplierCostCents != null
        ? centsToYuanInput(lot.supplierCostCents)
        : "",
  };
}

export function createInitialClearanceReviseState(
  lot: ClearanceLotRecord,
  suppliers: SupplierItem[],
  initial: ClearanceReviseInitialInputs,
): ClearanceReviseFormState {
  const parsedExpiry = new Date(lot.expiresAt);
  const initialExpiresAt =
    !Number.isNaN(parsedExpiry.getTime()) && parsedExpiry.getTime() > Date.now()
      ? formatDateTimeInput(parsedExpiry)
      : formatDateTimeInput(new Date(Date.now() + 15 * 86400_000));
  return {
    title: lot.title,
    priceYuan: initial.priceYuan,
    negotiable: lot.negotiable,
    condition: lot.disclosure.condition,
    defects: lot.disclosure.defects,
    sourceLocation: lot.disclosure.publicLocation,
    warrantyTerms: lot.disclosure.afterSalesTerms,
    handoverTerms: lot.disclosure.handoverTerms,
    fulfillmentMode: lot.fulfillmentMode,
    supplierId:
      lot.supplierId || suppliers.find((s) => s.state === "ACTIVE")?.id || "",
    supplierSkuCode: lot.supplierSkuCode,
    supplierCostYuan: initial.costYuan,
    deliveryMethods:
      lot.fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? new Set<DeliveryMethod>(["SHIP"])
        : new Set<DeliveryMethod>(lot.deliveryMethods),
    deliveryFeeYuan: initial.feeYuan,
    selectedExpiryDays: null,
    expiresAt: initialExpiresAt,
    images: lot.disclosure.images.map((id, idx) => ({
      id,
      name: `实拍图 ${idx + 1}`,
      previewUrl: idx === 0 ? lot.imageUrl : undefined,
    })),
  };
}

export function clearanceReviseFormReducer(
  state: ClearanceReviseFormState,
  action: ClearanceReviseFormAction,
): ClearanceReviseFormState {
  switch (action.type) {
    case "SET_FIELD":
      return { ...state, ...action.patch };
    case "SET_FULFILLMENT_MODE": {
      if (action.mode !== "SUPPLIER_DROPSHIP") {
        return { ...state, fulfillmentMode: action.mode };
      }
      const nextSupplierId =
        state.supplierId ||
        action.suppliers.find((s) => s.state === "ACTIVE")?.id ||
        "";
      return {
        ...state,
        fulfillmentMode: action.mode,
        deliveryMethods: new Set<DeliveryMethod>(["SHIP"]),
        supplierId: nextSupplierId,
      };
    }
    case "TOGGLE_DELIVERY": {
      const next = new Set(state.deliveryMethods);
      if (next.has(action.method)) next.delete(action.method);
      else next.add(action.method);
      return { ...state, deliveryMethods: next };
    }
    case "APPLY_EXPIRY_PRESET":
      return {
        ...state,
        selectedExpiryDays: action.days,
        expiresAt: formatDateTimeInput(
          new Date(Date.now() + action.days * 86400_000),
        ),
      };
    case "SET_EXPIRES_AT":
      return { ...state, selectedExpiryDays: null, expiresAt: action.value };
    case "APPEND_IMAGES":
      return { ...state, images: [...state.images, ...action.items] };
    case "SET_PRIMARY_IMAGE":
      return {
        ...state,
        images: promotePrimaryGalleryImage(state.images, action.id),
      };
    case "REMOVE_IMAGE":
      return {
        ...state,
        images: state.images.filter((item) => item.id !== action.id),
      };
  }
}

export function isClearanceReviseDirty(
  form: ClearanceReviseFormState,
  lot: ClearanceLotRecord,
  canEditFields: boolean,
  initial: ClearanceReviseInitialInputs,
): boolean {
  return (
    canEditFields &&
    (form.title !== lot.title ||
      form.priceYuan !== initial.priceYuan ||
      form.negotiable !== lot.negotiable ||
      form.condition !== lot.disclosure.condition ||
      form.defects !== lot.disclosure.defects ||
      form.sourceLocation !== lot.disclosure.publicLocation ||
      form.warrantyTerms !== lot.disclosure.afterSalesTerms ||
      form.handoverTerms !== lot.disclosure.handoverTerms ||
      form.fulfillmentMode !== lot.fulfillmentMode ||
      form.supplierSkuCode !== lot.supplierSkuCode ||
      form.supplierCostYuan !== initial.costYuan ||
      form.deliveryFeeYuan !== initial.feeYuan ||
      form.selectedExpiryDays !== null ||
      form.images.map((i) => i.id).join(",") !== lot.disclosure.images.join(","))
  );
}

export function validateClearanceReviseForm(args: {
  form: ClearanceReviseFormState;
  lot: ClearanceLotRecord;
}):
  | { ok: true; payload: CommandPayloads["clearance.revise"] }
  | { ok: false; error: string } {
  const { form, lot } = args;
  const priceCents = parseYuanToCents(form.priceYuan);
  if (!form.title.trim() || priceCents === null || priceCents <= 0) {
    return { ok: false, error: "请填写有效标题与大于 0 的价格" };
  }
  const feeCents = parseOptionalYuanToCents(form.deliveryFeeYuan);
  if (feeCents === null || Number(form.deliveryFeeYuan) < 0) {
    return { ok: false, error: "运费不能为负数" };
  }
  const expiry = new Date(form.expiresAt);
  if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
    return { ok: false, error: "截止有效期必须晚于当前时间" };
  }
  if (form.fulfillmentMode === "SUPPLIER_DROPSHIP" && !form.supplierId.trim()) {
    return { ok: false, error: "请选择合作代发供应商" };
  }
  const hasCost =
    form.fulfillmentMode === "SUPPLIER_DROPSHIP" &&
    form.supplierCostYuan.trim();
  const resolvedCostCents = hasCost
    ? parseYuanToCents(form.supplierCostYuan)
    : null;
  if (hasCost && (resolvedCostCents === null || resolvedCostCents < 0)) {
    return { ok: false, error: "请填写有效的代发结算底价" };
  }
  const activeMethods: DeliveryMethod[] =
    form.fulfillmentMode === "SUPPLIER_DROPSHIP"
      ? ["SHIP"]
      : Array.from(form.deliveryMethods);
  if (activeMethods.length === 0) {
    return { ok: false, error: "请至少保留一种交付方式" };
  }
  if (form.images.length === 0) {
    return { ok: false, error: "请至少保留 1 张实拍图片" };
  }
  return {
    ok: true,
    payload: {
      lotId: lot.lotId,
      expectedVersion: lot.lotVersion,
      title: form.title.trim(),
      priceCents,
      negotiable: form.negotiable,
      disclosure: {
        condition: form.condition,
        defects: form.defects.trim(),
        manufactureYear: lot.disclosure.manufactureYear ?? null,
        publicLocation: form.sourceLocation.trim(),
        images: form.images.map((img) => img.id),
        handoverTerms: form.handoverTerms.trim(),
        afterSalesTerms: form.warrantyTerms.trim(),
        policyVersion: lot.disclosure.policyVersion || "vNext-D-2026",
        ownershipDeclaration:
          lot.disclosure.ownershipDeclaration ?? STANDARD_OWNERSHIP_DECLARATION,
      },
      deliveryMethods: activeMethods,
      deliveryFeeCents: feeCents,
      expiresAt: expiry.toISOString(),
      fulfillmentMode: form.fulfillmentMode,
      supplierId:
        form.fulfillmentMode === "SUPPLIER_DROPSHIP"
          ? form.supplierId.trim()
          : "",
      supplierSkuCode:
        form.fulfillmentMode === "SUPPLIER_DROPSHIP"
          ? form.supplierSkuCode.trim()
          : "",
      supplierCostCents: resolvedCostCents,
    },
  };
}
