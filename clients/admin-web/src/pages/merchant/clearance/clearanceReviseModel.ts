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
import { STANDARD_OWNERSHIP_DECLARATION } from "./clearanceHelpers";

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
  };
}

export function validateClearanceReviseForm(args: {
  form: ClearanceReviseFormState;
  lot: MerchantClearanceLotRecord;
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
