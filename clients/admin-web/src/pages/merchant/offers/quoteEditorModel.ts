import {
  centsToCompactYuanInput,
  centsToYuanInput,
  parseOptionalYuanToCents,
  parseYuanToCents,
} from "../../../domain/money";
import type {
  DeliveryMethod,
  FulfillmentMode,
  Product,
  SupplierItem,
} from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import type { MerchantWholesaleDetail } from "../api/merchantWholesaleApi";
import { parseSpecsText } from "./offerHelpers";

export interface QuoteTierDraft {
  threshold: string;
  unitPrice: string;
}

export interface QuoteSpecPair {
  key: string;
  value: string;
}

export interface QuoteEditorFormState {
  // Tab 1: Pricing & MOQ
  mode: "SINGLE" | "TIER";
  tierDrafts: QuoteTierDraft[];
  minOrderQty: string;
  purchaseStep: string;
  // Tab 2: Profile & Dropship
  offerVersion: number;
  spuId: string;
  revTitle: string;
  revDesc: string;
  revSpecs: QuoteSpecPair[];
  revImages: GalleryImageItem[];
  revDeliveryMethods: Set<DeliveryMethod>;
  revDeliveryFeeYuan: string;
  revFulfillmentMode: FulfillmentMode;
  revSupplierId: string;
  revSupplierSkuCode: string;
  revSupplierCostYuan: string;
  profileEdited: boolean;
}

export type QuoteEditorAction =
  | { type: "SET_MODE"; mode: "SINGLE" | "TIER" }
  | { type: "UPDATE_TIER"; index: number; field: "threshold" | "unitPrice"; value: string }
  | { type: "ADD_TIER"; fallbackPrice: number }
  | { type: "REMOVE_TIER"; index: number }
  | { type: "SET_MIN_ORDER_QTY"; value: string }
  | { type: "SET_PURCHASE_STEP"; value: string }
  | { type: "SET_PROFILE_FIELD"; field: "revTitle" | "revDesc" | "revDeliveryFeeYuan" | "revSupplierId" | "revSupplierSkuCode" | "revSupplierCostYuan"; value: string }
  | { type: "SET_FULFILLMENT_MODE"; mode: FulfillmentMode; firstActiveSupplierId?: string }
  | { type: "TOGGLE_DELIVERY_METHOD"; method: DeliveryMethod }
  | { type: "UPDATE_SPEC"; index: number; field: "key" | "value"; value: string }
  | { type: "REMOVE_SPEC"; index: number }
  | { type: "ADD_SPEC" }
  | { type: "APPEND_IMAGES"; items: GalleryImageItem[] }
  | { type: "SET_PRIMARY_IMAGE"; id: string }
  | { type: "REMOVE_IMAGE"; id: string }
  | { type: "SYNC_FRESH_DETAIL"; fresh: MerchantWholesaleDetail; productImageUrl?: string; firstActiveSupplierId?: string };

export function createInitialQuoteEditorState(args: {
  product: Product;
  initialDetail?: MerchantWholesaleDetail;
  suppliers: SupplierItem[];
  isLive: boolean;
}): QuoteEditorFormState {
  const { product, initialDetail, suppliers, isLive } = args;
  const seedTiers = product.tiers?.length
    ? product.tiers
    : [{ threshold: 1, unitPrice: product.price }];
  const initialImages: GalleryImageItem[] = initialDetail?.images?.length
    ? initialDetail.images.map((id, i) => ({
        id,
        name: `实拍图 ${i + 1}`,
        previewUrl: i === 0 ? product.imageUrl : undefined,
      }))
    : product.evidenceId
      ? [{ id: product.evidenceId, name: product.title, previewUrl: product.imageUrl }]
      : !isLive
        ? [{ id: `mock_img_${product.id}`, name: product.title, previewUrl: product.imageUrl }]
        : [];
  return {
    mode: seedTiers.length > 1 ? "TIER" : "SINGLE",
    tierDrafts: seedTiers.map((t, idx) => ({
      threshold: idx === 0 ? "1" : String(t.threshold),
      unitPrice: String(t.unitPrice),
    })),
    minOrderQty: String(product.minOrderQty ?? 1),
    purchaseStep: String(product.purchaseStep ?? 1),
    offerVersion: initialDetail?.version ?? product.offerVersion ?? product.contentVersion ?? 0,
    spuId: initialDetail?.spuId || product.offerId || product.id,
    revTitle: initialDetail?.title || product.title,
    revDesc: initialDetail?.description ?? "",
    revSpecs:
      initialDetail && Object.keys(initialDetail.specs).length > 0
        ? Object.entries(initialDetail.specs).map(([key, value]) => ({ key, value }))
        : parseSpecsText(product.specs),
    revImages: initialImages,
    revDeliveryMethods: new Set(initialDetail?.deliveryMethods ?? ["SHIP", "PICKUP"]),
    revDeliveryFeeYuan: initialDetail != null ? centsToCompactYuanInput(initialDetail.deliveryFeeCents) : "0",
    revFulfillmentMode:
      initialDetail?.fulfillmentMode ??
      (product.stockSource === "DROPSHIP" ? "SUPPLIER_DROPSHIP" : "COMPANY_WAREHOUSE"),
    revSupplierId: initialDetail?.supplierId || suppliers.find((s) => s.state === "ACTIVE")?.id || "",
    revSupplierSkuCode: initialDetail?.supplierSkuCode ?? "",
    revSupplierCostYuan:
      initialDetail?.supplierCostCents != null ? centsToYuanInput(initialDetail.supplierCostCents) : "",
    profileEdited: false,
  };
}

export function quoteEditorReducer(
  state: QuoteEditorFormState,
  action: QuoteEditorAction,
): QuoteEditorFormState {
  switch (action.type) {
    case "SET_MODE":
      return { ...state, mode: action.mode };
    case "UPDATE_TIER":
      return {
        ...state,
        tierDrafts: state.tierDrafts.map((tier, idx) =>
          idx === action.index ? { ...tier, [action.field]: action.value } : tier,
        ),
      };
    case "ADD_TIER": {
      const last = state.tierDrafts[state.tierDrafts.length - 1] ?? {
        threshold: "1",
        unitPrice: String(action.fallbackPrice),
      };
      const lastTh = Number(last.threshold) || 1;
      const lastUp = Number.parseFloat(last.unitPrice) || action.fallbackPrice;
      return {
        ...state,
        tierDrafts: [
          ...state.tierDrafts,
          {
            threshold: String(Math.max(lastTh + 10, lastTh * 2)),
            unitPrice: Math.max(0.01, Number((lastUp * 0.96).toFixed(2))).toFixed(2),
          },
        ],
      };
    }
    case "REMOVE_TIER":
      if (action.index === 0) return state;
      return { ...state, tierDrafts: state.tierDrafts.filter((_, idx) => idx !== action.index) };
    case "SET_MIN_ORDER_QTY":
      return { ...state, minOrderQty: action.value };
    case "SET_PURCHASE_STEP":
      return { ...state, purchaseStep: action.value };
    case "SET_PROFILE_FIELD":
      return { ...state, profileEdited: true, [action.field]: action.value };
    case "SET_FULFILLMENT_MODE":
      return {
        ...state,
        profileEdited: true,
        revFulfillmentMode: action.mode,
        revDeliveryMethods:
          action.mode === "SUPPLIER_DROPSHIP" ? new Set<DeliveryMethod>(["SHIP"]) : state.revDeliveryMethods,
        revSupplierId:
          action.mode === "SUPPLIER_DROPSHIP" && !state.revSupplierId && action.firstActiveSupplierId
            ? action.firstActiveSupplierId
            : state.revSupplierId,
      };
    case "TOGGLE_DELIVERY_METHOD": {
      const next = new Set(state.revDeliveryMethods);
      if (next.has(action.method)) next.delete(action.method);
      else next.add(action.method);
      return { ...state, profileEdited: true, revDeliveryMethods: next };
    }
    case "UPDATE_SPEC":
      return {
        ...state,
        profileEdited: true,
        revSpecs: state.revSpecs.map((item, i) =>
          i === action.index ? { ...item, [action.field]: action.value } : item,
        ),
      };
    case "REMOVE_SPEC":
      return {
        ...state,
        profileEdited: true,
        revSpecs:
          state.revSpecs.length === 1
            ? [{ key: "", value: "" }]
            : state.revSpecs.filter((_, i) => i !== action.index),
      };
    case "ADD_SPEC":
      return { ...state, profileEdited: true, revSpecs: [...state.revSpecs, { key: "", value: "" }] };
    case "APPEND_IMAGES":
      return { ...state, profileEdited: true, revImages: [...state.revImages, ...action.items] };
    case "SET_PRIMARY_IMAGE": {
      const hit = state.revImages.find((img) => img.id === action.id);
      if (!hit) return { ...state, profileEdited: true };
      return {
        ...state,
        profileEdited: true,
        revImages: [hit, ...state.revImages.filter((img) => img.id !== action.id)],
      };
    }
    case "REMOVE_IMAGE":
      return {
        ...state,
        profileEdited: true,
        revImages: state.revImages.filter((img) => img.id !== action.id),
      };
    case "SYNC_FRESH_DETAIL": {
      const { fresh, productImageUrl, firstActiveSupplierId } = action;
      if (state.profileEdited) {
        return { ...state, offerVersion: fresh.version, spuId: fresh.spuId };
      }
      return {
        ...state,
        offerVersion: fresh.version,
        spuId: fresh.spuId,
        revTitle: fresh.title,
        revDesc: fresh.description,
        revSpecs:
          Object.keys(fresh.specs).length > 0
            ? Object.entries(fresh.specs).map(([key, value]) => ({ key, value }))
            : [{ key: "", value: "" }],
        revImages: fresh.images.map((id, i) => ({
          id,
          name: `实拍图 ${i + 1}`,
          previewUrl: i === 0 ? productImageUrl : undefined,
        })),
        revDeliveryMethods: new Set(fresh.deliveryMethods),
        revDeliveryFeeYuan: centsToCompactYuanInput(fresh.deliveryFeeCents),
        revFulfillmentMode: fresh.fulfillmentMode,
        revSupplierId: fresh.supplierId || firstActiveSupplierId || "",
        revSupplierSkuCode: fresh.supplierSkuCode,
        revSupplierCostYuan:
          fresh.supplierCostCents != null ? centsToYuanInput(fresh.supplierCostCents) : "",
      };
    }
  }
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

export interface ValidatedPricingPayload {
  minOrderQty: number;
  purchaseStep: number;
  tiers: Array<{ threshold: number; unitPrice: string; unitPriceCents: number }>;
}

export function validateQuotePricing(
  minOrderQty: string,
  purchaseStep: string,
  visibleDrafts: QuoteTierDraft[],
): ValidationResult<ValidatedPricingPayload> {
  if (!Number.isInteger(Number(minOrderQty)) || Number(minOrderQty) < 1) {
    return { ok: false, error: "最小起批量必须为正整数" };
  }
  if (!Number.isInteger(Number(purchaseStep)) || Number(purchaseStep) < 1) {
    return { ok: false, error: "加购步长必须为正整数" };
  }
  const parsed: Array<{ threshold: number; unitPrice: string; unitPriceCents: number }> = [];
  for (let index = 0; index < visibleDrafts.length; index += 1) {
    const raw = visibleDrafts[index];
    const threshold = index === 0 ? 1 : Number(raw.threshold);
    const unitPriceCents = parseYuanToCents(raw.unitPrice);
    if (!Number.isInteger(threshold) || threshold < 1) {
      return { ok: false, error: "阶梯起订数量必须为正整数" };
    }
    if (unitPriceCents === null || unitPriceCents <= 0) {
      return { ok: false, error: "请填写大于 0 的有效单价" };
    }
    if (index > 0 && threshold <= parsed[index - 1].threshold) {
      return { ok: false, error: "阶梯起订数量必须严格递增" };
    }
    if (index > 0 && unitPriceCents > parsed[index - 1].unitPriceCents) {
      return { ok: false, error: "阶梯单价不能高于前一档" };
    }
    parsed.push({ threshold, unitPrice: raw.unitPrice, unitPriceCents });
  }
  return {
    ok: true,
    value: { minOrderQty: Number(minOrderQty), purchaseStep: Number(purchaseStep), tiers: parsed },
  };
}

export interface ValidatedProfileRevision {
  title: string;
  effectiveDesc: string;
  feeCents: number;
  activeMethods: DeliveryMethod[];
  specsRecord: Record<string, string>;
  resolvedCostCents: number | null;
  supplierId: string;
  supplierSkuCode: string;
}

export function validateQuoteProfileRevision(
  canEdit: boolean,
  form: QuoteEditorFormState,
  product: Product,
): ValidationResult<ValidatedProfileRevision> {
  if (!canEdit) return { ok: false, error: "当前岗位无商品编辑权限" };
  const title = form.revTitle.trim();
  if (!title) return { ok: false, error: "商品标题不能为空" };
  const feeCents = parseOptionalYuanToCents(form.revDeliveryFeeYuan);
  if (feeCents === null || Number(form.revDeliveryFeeYuan) < 0) {
    return { ok: false, error: "运费不能为负数" };
  }
  if (form.revFulfillmentMode === "SUPPLIER_DROPSHIP" && !form.revSupplierId.trim()) {
    return { ok: false, error: "请选择合作代发供应商" };
  }
  const hasCost = form.revFulfillmentMode === "SUPPLIER_DROPSHIP" && form.revSupplierCostYuan.trim();
  const resolvedCostCents = hasCost ? parseYuanToCents(form.revSupplierCostYuan) : null;
  if (hasCost && (resolvedCostCents === null || resolvedCostCents < 0)) {
    return { ok: false, error: "请填写有效的代发结算底价" };
  }
  const activeMethods: DeliveryMethod[] =
    form.revFulfillmentMode === "SUPPLIER_DROPSHIP" ? ["SHIP"] : Array.from(form.revDeliveryMethods);
  if (activeMethods.length === 0) return { ok: false, error: "请至少保留一种交付方式" };
  if (form.revImages.length === 0) return { ok: false, error: "请至少保留 1 张商品实拍图" };
  const specsRecord: Record<string, string> = {};
  for (const pair of form.revSpecs) {
    const k = pair.key.trim();
    const v = pair.value.trim();
    if (!k && !v) continue;
    if (!k || !v) return { ok: false, error: "规格参数需同时填写名称与值，或删除空白行" };
    specsRecord[k] = v;
  }
  const effectiveDesc =
    form.revDesc.trim() || `${title}，${product.minOrderQty ?? 1}${product.unit ?? "件"}起批`;
  return {
    ok: true,
    value: {
      title,
      effectiveDesc,
      feeCents,
      activeMethods,
      specsRecord,
      resolvedCostCents,
      supplierId: form.revFulfillmentMode === "SUPPLIER_DROPSHIP" ? form.revSupplierId.trim() : "",
      supplierSkuCode: form.revFulfillmentMode === "SUPPLIER_DROPSHIP" ? form.revSupplierSkuCode.trim() : "",
    },
  };
}

export function buildMockRevisedWholesaleDetail(args: {
  offerId: string;
  form: QuoteEditorFormState;
  product: Product;
  initialDetail?: MerchantWholesaleDetail;
  validated: ValidatedProfileRevision;
}): MerchantWholesaleDetail {
  const { offerId, form, product, initialDetail, validated } = args;
  return {
    id: offerId,
    version: form.offerVersion + 1,
    merchantId: product.merchantId,
    spuId: form.spuId,
    skuCode: product.skuCode ?? "",
    title: validated.title,
    category: product.category,
    unit: product.unit ?? "件",
    minOrderQty: product.minOrderQty ?? 1,
    purchaseStep: product.purchaseStep ?? 1,
    tiers: (product.tiers ?? []).map((t) => ({
      threshold: t.threshold,
      unitPriceCents: parseYuanToCents(t.unitPrice) ?? 0,
    })),
    mixedGroupId: initialDetail?.mixedGroupId ?? "",
    deliveryMethods: validated.activeMethods,
    deliveryFeeCents: validated.feeCents,
    description: validated.effectiveDesc,
    images: form.revImages.map((img) => img.id),
    specs: validated.specsRecord,
    fulfillmentMode: form.revFulfillmentMode,
    supplierId: validated.supplierId,
    supplierSkuCode: validated.supplierSkuCode,
    supplierCostCents: validated.resolvedCostCents,
  };
}

export function buildRevisedWholesaleProduct(args: {
  product: Product;
  form: QuoteEditorFormState;
  validated: ValidatedProfileRevision;
  savedDetail: MerchantWholesaleDetail;
  getCachedEvidenceUrl: (id: string) => string | undefined;
}): Product {
  const { product, form, validated, savedDetail, getCachedEvidenceUrl } = args;
  const specsText = Object.entries(validated.specsRecord)
    .map(([k, v]) => `${k}：${v}`)
    .join(" · ");
  const primaryImg = form.revImages[0];
  return {
    ...product,
    title: validated.title,
    specs: specsText,
    offerVersion: savedDetail.version,
    contentVersion: savedDetail.version,
    status: "PENDING_REVIEW",
    quoteStatus: "PENDING",
    stockSource: form.revFulfillmentMode === "SUPPLIER_DROPSHIP" ? "DROPSHIP" : "SELF",
    evidenceId: primaryImg?.id ?? product.evidenceId,
    imageUrl:
      primaryImg?.previewUrl ??
      (primaryImg ? getCachedEvidenceUrl(primaryImg.id) : undefined) ??
      product.imageUrl,
    reason: "修订内容，待重新审核",
    updatedAt: "刚刚",
  };
}
