import { parseYuanToCents } from "../../../domain/money";
import type {
  ClearanceLotAssetLine,
  CommandPayloads,
  DeliveryMethod,
  FulfillmentMode,
} from "../../../generated/contracts";
import type { SupplierItem } from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import { formatDateTimeInput } from "../shared";
import { STANDARD_OWNERSHIP_DECLARATION } from "./clearanceHelpers";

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
  deliveryFeeYuan: string;
  selectedExpiryDays: number | null;
  expiresAt: string;
  images: GalleryImageItem[];
}

export type ClearanceCreateFormAction =
  | { type: "SET_FIELD"; patch: Partial<ClearanceCreateFormState> }
  | {
      type: "SET_FULFILLMENT_MODE";
      mode: FulfillmentMode;
      suppliers: SupplierItem[];
    }
  | { type: "TOGGLE_DELIVERY"; method: DeliveryMethod }
  | { type: "APPLY_EXPIRY_PRESET"; days: number }
  | { type: "SET_EXPIRES_AT"; value: string }
  | { type: "SELECT_CONDITION"; code: string; defaultDefects: string }
  | {
      type: "UPDATE_BUNDLE_ROW";
      index: number;
      patch: Partial<BundleAssetDraft>;
    }
  | { type: "REMOVE_BUNDLE_ROW"; index: number }
  | { type: "ADD_BUNDLE_ROW" }
  | { type: "APPEND_IMAGES"; items: GalleryImageItem[] }
  | { type: "SET_PRIMARY_IMAGE"; id: string }
  | { type: "REMOVE_IMAGE"; id: string };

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
  suppliers: SupplierItem[],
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
    deliveryFeeYuan: "0",
    selectedExpiryDays: 30,
    expiresAt: formatDateTimeInput(new Date(Date.now() + 30 * 86400_000)),
    images: [],
  };
}

export function clearanceCreateFormReducer(
  state: ClearanceCreateFormState,
  action: ClearanceCreateFormAction,
): ClearanceCreateFormState {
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
      if (
        state.fulfillmentMode === "SUPPLIER_DROPSHIP" &&
        action.method === "PICKUP"
      ) {
        return state;
      }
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
    case "SELECT_CONDITION":
      return {
        ...state,
        condition: action.code,
        defects: action.defaultDefects,
      };
    case "UPDATE_BUNDLE_ROW":
      return {
        ...state,
        bundleAssets: state.bundleAssets.map((item, i) =>
          i === action.index ? { ...item, ...action.patch } : item,
        ),
      };
    case "REMOVE_BUNDLE_ROW":
      return {
        ...state,
        bundleAssets: state.bundleAssets.filter((_, i) => i !== action.index),
      };
    case "ADD_BUNDLE_ROW":
      return {
        ...state,
        bundleAssets: [
          ...state.bundleAssets,
          { name: "", quantity: "1", unit: "台" },
        ],
      };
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

export function isClearanceCreateDirty(
  form: ClearanceCreateFormState,
): boolean {
  return Boolean(
    form.title.trim() ||
      form.images.length > 0 ||
      form.supplierSkuCode.trim() ||
      form.supplierCostYuan.trim() ||
      form.bundleAssets.some((row) => row.name.trim()),
  );
}

export function validateClearanceCreateForm(args: {
  form: ClearanceCreateFormState;
  merchantId: string;
  seedSuffix: string;
  canCreate: boolean;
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
  if (!form.title.trim()) {
    return { ok: false, error: "请填写清仓批次标题" };
  }
  const priceCents = parseYuanToCents(form.priceYuan);
  if (priceCents === null || priceCents <= 0) {
    return { ok: false, error: "请填写大于 0 的销售价格" };
  }
  const feeCents = parseYuanToCents(form.deliveryFeeYuan);
  if (feeCents === null || Number(form.deliveryFeeYuan) < 0) {
    return { ok: false, error: "运费不能为负数" };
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
    return { ok: false, error: "请至少选择一种交付方式（快递发货 / 到店自提）" };
  }
  const expiryDate = new Date(form.expiresAt);
  if (
    Number.isNaN(expiryDate.getTime()) ||
    expiryDate.getTime() <= Date.now()
  ) {
    return { ok: false, error: "批次截止有效期必须晚于当前时间" };
  }
  if (
    !form.defects.trim() ||
    !form.sourceLocation.trim() ||
    !form.warrantyTerms.trim() ||
    !form.handoverTerms.trim()
  ) {
    return { ok: false, error: "请完整填写成色瑕疵、存放地、交接与售后说明" };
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

  let assetsPayload: ClearanceLotAssetLine[] = [];
  if (form.saleMode === "PIECE") {
    const stockQty = Number(form.initialStock);
    if (!Number.isInteger(stockQty) || stockQty < 1) {
      return { ok: false, error: "按件销售的可售数量必须为大于等于 1 的整数" };
    }
    assetsPayload = [
      {
        assetRef: `ITEM-1-${seedSuffix}`,
        name: form.title.trim(),
        quantity: stockQty,
        unit: form.pieceUnit.trim() || "件",
      },
    ];
  } else {
    if (form.bundleAssets.length === 0) {
      return { ok: false, error: "整批打包请至少填写 1 项物品清单" };
    }
    for (let i = 0; i < form.bundleAssets.length; i += 1) {
      const row = form.bundleAssets[i];
      const nm = row.name.trim();
      const qty = Number(row.quantity);
      const u = row.unit.trim() || "件";
      if (!nm) {
        return { ok: false, error: `请填写第 ${i + 1} 行物品的名称` };
      }
      if (!Number.isInteger(qty) || qty < 1) {
        return { ok: false, error: `第 ${i + 1} 行物品数量必须为正整数` };
      }
      assetsPayload.push({
        assetRef: `ITEM-${i + 1}-${seedSuffix}`,
        name: nm,
        quantity: qty,
        unit: u,
      });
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
    },
  };
}
