import { formatDateTimeInput } from "../../../domain/dateTime";
import {
  parseOptionalYuanToCents,
  parseYuanToCents,
} from "../../../domain/money";
import { UNIT_MAX_LENGTH } from "../../../domain/unitDictionary";
import type {
  AssetLineRequestDTO,
  CommandPayloads,
  DeliveryMethod,
  FulfillmentMode,
} from "../../../generated/contracts";
import type { SupplierItem } from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import {
  CLEARANCE_ASSET_NAME_MAX_LENGTH,
  CLEARANCE_LOCATION_MAX_LENGTH,
  CLEARANCE_SKU_CODE_MAX_LENGTH,
  CLEARANCE_TEXT_MAX_LENGTH,
  CLEARANCE_TITLE_MAX_LENGTH,
  STANDARD_OWNERSHIP_DECLARATION,
} from "./clearanceHelpers";

export interface BundleAssetDraft {
  name: string;
  quantity: string;
  unit: string;
}

export interface ClearanceCreateFormState {
  saleMode: "PIECE" | "TAKE_ALL";
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostYuan: string;
  category: string;
  title: string;
  priceYuan: string;
  negotiable: boolean;
  pieceUnit: string;
  baseUnit: string;
  unitsPerPackage: string;
  initialStock: string;
  bundleAssets: BundleAssetDraft[];
  condition: string;
  defects: string;
  sourceLocation: string;
  warrantyTerms: string;
  handoverTerms: string;
  manufactureYear: string;
  ownershipAgreed: boolean;
  deliveryMethods: Set<DeliveryMethod>;
  allowedPickupPointIds: string[];
  deliveryFeeYuan: string;
  selectedExpiryDays: number | null;
  expiresAt: string;
  images: GalleryImageItem[];
}

export function promotePrimaryGalleryImage(
  prev: GalleryImageItem[],
  id: string,
): GalleryImageItem[] {
  const hit = prev.find((img) => img.id === id);
  if (!hit) return prev;
  return [hit, ...prev.filter((img) => img.id !== id)];
}

export function createInitialClearanceCreateState(
  initialCategory: string,
  suppliers: readonly SupplierItem[],
): ClearanceCreateFormState {
  return {
    saleMode: "PIECE",
    fulfillmentMode: "COMPANY_WAREHOUSE",
    supplierId: suppliers.find((s) => s.state === "ACTIVE")?.id ?? "",
    supplierSkuCode: "",
    supplierCostYuan: "",
    category: initialCategory,
    title: "",
    priceYuan: "180.00",
    negotiable: true,
    pieceUnit: "台",
    baseUnit: "",
    unitsPerPackage: "",
    initialStock: "10",
    bundleAssets: [
      { name: "", quantity: "4", unit: "台" },
      { name: "", quantity: "6", unit: "组" },
    ],
    condition: "NEW_OVERSTOCK",
    defects: "全新未拆封库存尾货，包装完好功能正常",
    sourceLocation: "直营仓现场存放",
    warrantyTerms: "按实拍现状交接，提货或签收当场核对数量",
    handoverTerms: "支持预约现场看货自提或快递物流直发",
    manufactureYear: "2024",
    ownershipAgreed: true,
    deliveryMethods: new Set<DeliveryMethod>(["SHIP", "PICKUP"]),
    allowedPickupPointIds: [],
    deliveryFeeYuan: "0",
    selectedExpiryDays: 30,
    expiresAt: formatDateTimeInput(new Date(Date.now() + 30 * 86400_000)),
    images: [],
  };
}

function areDeliveryMethodsEqual(
  a: ReadonlySet<DeliveryMethod>,
  b: ReadonlySet<DeliveryMethod>,
): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function areBundleAssetsEqual(
  a: readonly BundleAssetDraft[],
  b: readonly BundleAssetDraft[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      (a[i]?.name ?? "") !== (b[i]?.name ?? "") ||
      String(a[i]?.quantity ?? "") !== String(b[i]?.quantity ?? "") ||
      (a[i]?.unit ?? "") !== (b[i]?.unit ?? "")
    ) {
      return false;
    }
  }
  return true;
}

function areImagesEqual(
  a: readonly GalleryImageItem[],
  b: readonly GalleryImageItem[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]?.id !== b[i]?.id) return false;
  }
  return true;
}

/** 全字段检测清仓发布表单是否存在未保存改动。 */
export function isClearanceCreateDirty(
  current: ClearanceCreateFormState,
  initial: ClearanceCreateFormState,
): boolean {
  return (
    current.saleMode !== initial.saleMode ||
    current.fulfillmentMode !== initial.fulfillmentMode ||
    current.supplierId !== initial.supplierId ||
    current.supplierSkuCode !== initial.supplierSkuCode ||
    current.supplierCostYuan !== initial.supplierCostYuan ||
    current.category !== initial.category ||
    current.title !== initial.title ||
    current.priceYuan !== initial.priceYuan ||
    current.negotiable !== initial.negotiable ||
    current.pieceUnit !== initial.pieceUnit ||
    current.baseUnit !== initial.baseUnit ||
    current.unitsPerPackage !== initial.unitsPerPackage ||
    current.initialStock !== initial.initialStock ||
    !areBundleAssetsEqual(current.bundleAssets, initial.bundleAssets) ||
    current.condition !== initial.condition ||
    current.defects !== initial.defects ||
    current.sourceLocation !== initial.sourceLocation ||
    current.warrantyTerms !== initial.warrantyTerms ||
    current.handoverTerms !== initial.handoverTerms ||
    current.manufactureYear !== initial.manufactureYear ||
    current.ownershipAgreed !== initial.ownershipAgreed ||
    !areDeliveryMethodsEqual(current.deliveryMethods, initial.deliveryMethods) ||
    current.allowedPickupPointIds.join(",") !== initial.allowedPickupPointIds.join(",") ||
    current.deliveryFeeYuan !== initial.deliveryFeeYuan ||
    current.selectedExpiryDays !== initial.selectedExpiryDays ||
    current.expiresAt !== initial.expiresAt ||
    !areImagesEqual(current.images, initial.images)
  );
}

export function validateClearanceCreateForm(args: {
  form: ClearanceCreateFormState;
  merchantId: string;
  seedSuffix: string;
  canCreate: boolean;
  publishImmediately?: boolean;
}):
  | { ok: true; payload: CommandPayloads["clearance.create"] }
  | { ok: false; error: string } {
  const { form, merchantId, seedSuffix, canCreate } = args;
  if (!canCreate) {
    return { ok: false, error: "当前账号无清仓发布权限或商家尚未激活" };
  }
  if (!form.ownershipAgreed) {
    return { ok: false, error: "请勾选确认对处置物资享有合法完整处分权" };
  }
  if (!form.category || /[\u4e00-\u9fa5]/.test(form.category)) {
    return { ok: false, error: "请选择有效的清仓分类" };
  }
  const trimmedTitle = form.title.trim();
  if (!trimmedTitle) {
    return { ok: false, error: "请填写清仓批次标题" };
  }
  if (trimmedTitle.length > CLEARANCE_TITLE_MAX_LENGTH) {
    return {
      ok: false,
      error: `清仓批次标题不能超过 ${CLEARANCE_TITLE_MAX_LENGTH} 个字符`,
    };
  }
  const priceCents = parseYuanToCents(form.priceYuan);
  if (priceCents === null || priceCents <= 0) {
    return { ok: false, error: "请填写大于 0 的销售价格" };
  }
  const feeCents = parseOptionalYuanToCents(form.deliveryFeeYuan);
  if (feeCents === null || feeCents < 0) {
    return { ok: false, error: "运费不能为负数" };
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
  const activeMethods: DeliveryMethod[] =
    form.fulfillmentMode === "SUPPLIER_DROPSHIP"
      ? ["SHIP"]
      : Array.from(form.deliveryMethods);
  if (activeMethods.length === 0) {
    return { ok: false, error: "请至少选择一种交付方式（快递发货 / 到店自提）" };
  }
  const expiryDate = new Date(form.expiresAt);
  if (
    Number.isNaN(expiryDate.getTime()) ||
    expiryDate.getTime() <= Date.now()
  ) {
    return { ok: false, error: "批次截止有效期必须晚于当前时间" };
  }
  const trimmedDefects = form.defects.trim();
  const trimmedLocation = form.sourceLocation.trim();
  const trimmedWarranty = form.warrantyTerms.trim();
  const trimmedHandover = form.handoverTerms.trim();
  if (
    !trimmedDefects ||
    !trimmedLocation ||
    !trimmedWarranty ||
    !trimmedHandover
  ) {
    return { ok: false, error: "请完整填写成色瑕疵、存放地、交接与售后说明" };
  }
  if (trimmedDefects.length > CLEARANCE_TEXT_MAX_LENGTH) {
    return {
      ok: false,
      error: `成色与瑕疵说明不能超过 ${CLEARANCE_TEXT_MAX_LENGTH} 个字符`,
    };
  }
  if (trimmedLocation.length > CLEARANCE_LOCATION_MAX_LENGTH) {
    return {
      ok: false,
      error: `货源存放地点不能超过 ${CLEARANCE_LOCATION_MAX_LENGTH} 个字符`,
    };
  }
  if (trimmedHandover.length > CLEARANCE_TEXT_MAX_LENGTH) {
    return {
      ok: false,
      error: `交接说明不能超过 ${CLEARANCE_TEXT_MAX_LENGTH} 个字符`,
    };
  }
  if (trimmedWarranty.length > CLEARANCE_TEXT_MAX_LENGTH) {
    return {
      ok: false,
      error: `售后说明不能超过 ${CLEARANCE_TEXT_MAX_LENGTH} 个字符`,
    };
  }
  const yearNum = form.manufactureYear.trim()
    ? Number(form.manufactureYear)
    : null;
  if (
    yearNum !== null &&
    (!Number.isInteger(yearNum) || yearNum < 1900 || yearNum > 2100)
  ) {
    return { ok: false, error: "出厂年份需在 1900 - 2100 之间" };
  }
  if (form.images.length === 0) {
    return { ok: false, error: "请至少上传 1 张清仓实物照片" };
  }

  let assetsPayload: AssetLineRequestDTO[] = [];
  if (form.saleMode === "PIECE") {
    const stockQty = Number(form.initialStock);
    if (!Number.isInteger(stockQty) || stockQty < 1) {
      return { ok: false, error: "按件销售的可售数量必须为大于等于 1 的整数" };
    }
    const pieceUnit = form.pieceUnit.trim() || "件";
    if (pieceUnit.length > UNIT_MAX_LENGTH) {
      return {
        ok: false,
        error: `计价单位不能超过 ${UNIT_MAX_LENGTH} 个字符`,
      };
    }
    assetsPayload = [
      {
        assetRef: `ITEM-1-${seedSuffix}`,
        name: trimmedTitle,
        quantity: stockQty,
        unit: pieceUnit,
      },
    ];
  } else {
    if (form.bundleAssets.length === 0) {
      return { ok: false, error: "整批打包请至少填写 1 项物品清单" };
    }
    for (let i = 0; i < form.bundleAssets.length; i += 1) {
      const row = form.bundleAssets[i];
      const nm = (row?.name ?? "").trim();
      const qty = Number(row?.quantity);
      const u = (row?.unit ?? "").trim() || "件";
      if (!nm) {
        return { ok: false, error: `请填写第 ${i + 1} 行物品的名称` };
      }
      if (nm.length > CLEARANCE_ASSET_NAME_MAX_LENGTH) {
        return {
          ok: false,
          error: `第 ${i + 1} 行物品名称不能超过 ${CLEARANCE_ASSET_NAME_MAX_LENGTH} 个字符`,
        };
      }
      if (!Number.isInteger(qty) || qty < 1) {
        return { ok: false, error: `第 ${i + 1} 行物品数量必须为正整数` };
      }
      if (u.length > UNIT_MAX_LENGTH) {
        return {
          ok: false,
          error: `第 ${i + 1} 行物品单位不能超过 ${UNIT_MAX_LENGTH} 个字符`,
        };
      }
      assetsPayload.push({
        assetRef: `ITEM-${i + 1}-${seedSuffix}`,
        name: nm,
        quantity: qty,
        unit: u,
      });
    }
  }

  let resolvedBaseUnit: string | null = null;
  let resolvedUnitsPerPackage: number | null = null;
  if (form.saleMode === "PIECE") {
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
      if (trimmedBaseUnit.length > UNIT_MAX_LENGTH) {
        return {
          ok: false,
          error: `基础计量单位不能超过 ${UNIT_MAX_LENGTH} 个字符`,
        };
      }
      if (ratio > 1 || trimmedBaseUnit) {
        resolvedBaseUnit = trimmedBaseUnit || (form.pieceUnit.trim() || "件");
        resolvedUnitsPerPackage = ratio;
      }
    }
  }

  return {
    ok: true,
    payload: {
      merchantId,
      title: form.title.trim(),
      category: form.category,
      saleMode: form.saleMode,
      assets: assetsPayload,
      priceCents,
      negotiable: form.negotiable,
      disclosure: {
        condition: form.condition,
        defects: form.defects.trim(),
        manufactureYear: yearNum,
        publicLocation: form.sourceLocation.trim(),
        images: form.images.map((img) => img.id),
        handoverTerms: form.handoverTerms.trim(),
        afterSalesTerms: form.warrantyTerms.trim(),
        policyVersion: "vNext-D-2026",
        ownershipDeclaration: STANDARD_OWNERSHIP_DECLARATION,
      },
      deliveryMethods: activeMethods,
      allowedPickupPointIds:
        form.allowedPickupPointIds.length > 0
          ? form.allowedPickupPointIds
          : null,
      deliveryFeeCents: feeCents,
      expiresAt: expiryDate.toISOString(),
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
      baseUnit: resolvedBaseUnit,
      unitsPerPackage: resolvedUnitsPerPackage,
      publishImmediately: Boolean(args.publishImmediately),
    },
  };
}
