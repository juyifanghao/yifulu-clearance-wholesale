import { formatDateTimeInput } from "../../../domain/dateTime";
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
import type { MerchantClearanceLotRecord } from "../../../queries/merchantQueries";
import type { SupplierItem } from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import {
  CLEARANCE_LOCATION_MAX_LENGTH,
  CLEARANCE_SKU_CODE_MAX_LENGTH,
  CLEARANCE_TEXT_MAX_LENGTH,
  CLEARANCE_TITLE_MAX_LENGTH,
  STANDARD_OWNERSHIP_DECLARATION,
} from "./clearanceHelpers";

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
  baseUnit?: string;
  unitsPerPackage?: string;
}

export function deriveReviseInitialInputs(
  lot: MerchantClearanceLotRecord,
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
  lot: MerchantClearanceLotRecord,
  suppliers: readonly SupplierItem[],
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
    baseUnit:
      lot.saleMode === "PIECE" && (lot.unitsPerPackage ?? 1) > 1
        ? (lot.baseUnit ?? "")
        : "",
    unitsPerPackage:
      lot.saleMode === "PIECE" && (lot.unitsPerPackage ?? 1) > 1
        ? String(lot.unitsPerPackage)
        : "",
  };
}

function areReviseDeliveryMethodsEqual(
  a: ReadonlySet<DeliveryMethod>,
  b: ReadonlySet<DeliveryMethod>,
): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function areReviseImagesEqual(
  a: readonly GalleryImageItem[],
  b: readonly GalleryImageItem[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]?.id !== b[i]?.id) return false;
  }
  return true;
}

/** 全字段检测清仓修订表单是否存在未保存改动（含交付方式、代发供应商与手动修改截止有效期）。 */
export function isClearanceReviseDirty(
  current: ClearanceReviseFormState,
  initial: ClearanceReviseFormState,
): boolean {
  return (
    current.title !== initial.title ||
    current.priceYuan !== initial.priceYuan ||
    current.negotiable !== initial.negotiable ||
    current.condition !== initial.condition ||
    current.defects !== initial.defects ||
    current.sourceLocation !== initial.sourceLocation ||
    current.warrantyTerms !== initial.warrantyTerms ||
    current.handoverTerms !== initial.handoverTerms ||
    current.fulfillmentMode !== initial.fulfillmentMode ||
    current.supplierId !== initial.supplierId ||
    current.supplierSkuCode !== initial.supplierSkuCode ||
    current.supplierCostYuan !== initial.supplierCostYuan ||
    !areReviseDeliveryMethodsEqual(
      current.deliveryMethods,
      initial.deliveryMethods,
    ) ||
    current.deliveryFeeYuan !== initial.deliveryFeeYuan ||
    current.selectedExpiryDays !== initial.selectedExpiryDays ||
    current.expiresAt !== initial.expiresAt ||
    (current.baseUnit ?? "") !== (initial.baseUnit ?? "") ||
    (current.unitsPerPackage ?? "") !== (initial.unitsPerPackage ?? "") ||
    !areReviseImagesEqual(current.images, initial.images)
  );
}

export function validateClearanceReviseForm(args: {
  form: ClearanceReviseFormState;
  lot: MerchantClearanceLotRecord;
}):
  | { ok: true; payload: CommandPayloads["clearance.revise"] }
  | { ok: false; error: string } {
  const { form, lot } = args;
  const trimmedTitle = form.title.trim();
  const priceCents = parseYuanToCents(form.priceYuan);
  if (!trimmedTitle || priceCents === null || priceCents <= 0) {
    return { ok: false, error: "请填写有效标题与大于 0 的价格" };
  }
  if (trimmedTitle.length > CLEARANCE_TITLE_MAX_LENGTH) {
    return {
      ok: false,
      error: `批次标题不能超过 ${CLEARANCE_TITLE_MAX_LENGTH} 个字符`,
    };
  }
  const feeCents = parseOptionalYuanToCents(form.deliveryFeeYuan);
  if (feeCents === null || feeCents < 0) {
    return { ok: false, error: "运费不能为负数" };
  }
  const expiry = new Date(form.expiresAt);
  if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
    return { ok: false, error: "截止有效期必须晚于当前时间" };
  }
  if (form.fulfillmentMode === "SUPPLIER_DROPSHIP" && !form.supplierId.trim()) {
    return { ok: false, error: "请选择合作代发供应商" };
  }
  if (
    form.fulfillmentMode === "SUPPLIER_DROPSHIP" &&
    form.supplierSkuCode.trim().length > CLEARANCE_SKU_CODE_MAX_LENGTH
  ) {
    return {
      ok: false,
      error: `厂家货号不能超过 ${CLEARANCE_SKU_CODE_MAX_LENGTH} 个字符`,
    };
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
  const trimmedDefects = form.defects.trim();
  if (!trimmedDefects) {
    return { ok: false, error: "请填写成色与瑕疵说明" };
  }
  if (trimmedDefects.length > CLEARANCE_TEXT_MAX_LENGTH) {
    return {
      ok: false,
      error: `成色与瑕疵说明不能超过 ${CLEARANCE_TEXT_MAX_LENGTH} 个字符`,
    };
  }
  const trimmedLocation = form.sourceLocation.trim();
  if (!trimmedLocation) {
    return { ok: false, error: "请填写货源存放地点" };
  }
  if (trimmedLocation.length > CLEARANCE_LOCATION_MAX_LENGTH) {
    return {
      ok: false,
      error: `货源存放地点不能超过 ${CLEARANCE_LOCATION_MAX_LENGTH} 个字符`,
    };
  }
  const trimmedHandover = form.handoverTerms.trim();
  if (!trimmedHandover) {
    return { ok: false, error: "请填写交接说明" };
  }
  if (trimmedHandover.length > CLEARANCE_TEXT_MAX_LENGTH) {
    return {
      ok: false,
      error: `交接说明不能超过 ${CLEARANCE_TEXT_MAX_LENGTH} 个字符`,
    };
  }
  const trimmedWarranty = form.warrantyTerms.trim();
  if (!trimmedWarranty) {
    return { ok: false, error: "请填写售后说明" };
  }
  if (trimmedWarranty.length > CLEARANCE_TEXT_MAX_LENGTH) {
    return {
      ok: false,
      error: `售后说明不能超过 ${CLEARANCE_TEXT_MAX_LENGTH} 个字符`,
    };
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
  let baseUnit: string | null = null;
  let unitsPerPackage: number | null = null;
  if (lot.saleMode === "PIECE") {
    const trimmedBaseUnit = (form.baseUnit ?? "").trim();
    const rawRatio = (form.unitsPerPackage ?? "").trim();
    if (trimmedBaseUnit || rawRatio) {
      const ratio = rawRatio ? Number(rawRatio) : 1;
      if (!Number.isInteger(ratio) || ratio < 1 || ratio > 100_000) {
        return {
          ok: false,
          error: "包装换算比必须为 1 ~ 100000 之间的正整数",
        };
      }
      if (ratio > 1 && !trimmedBaseUnit) {
        return {
          ok: false,
          error: "配置双层包装换算比时，请填写基础计量单位（如：瓶、支、盒）",
        };
      }
      if (trimmedBaseUnit.length > 30) {
        return { ok: false, error: "基础计量单位不能超过 30 个字符" };
      }
      baseUnit = trimmedBaseUnit;
      unitsPerPackage = ratio;
    } else {
      baseUnit = "";
      unitsPerPackage = 1;
    }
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
      baseUnit,
      unitsPerPackage,
    },
  };
}
