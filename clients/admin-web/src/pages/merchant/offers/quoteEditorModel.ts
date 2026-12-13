import {
  centsToCompactYuanInput,
  centsToYuanInput,
  parseOptionalYuanToCents,
  parseYuanToCents,
} from "../../../domain/money";
import type { MerchantWholesaleDetail } from "../../../queries/merchantQueries";
import type {
  DeliveryMethod,
  FulfillmentMode,
  Product,
  SupplierItem,
} from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import {
  WHOLESALE_CODE_MAX_LENGTH,
  WHOLESALE_DESCRIPTION_MAX_LENGTH,
  WHOLESALE_SPEC_NAME_MAX_LENGTH,
  WHOLESALE_SPEC_VALUE_MAX_LENGTH,
  WHOLESALE_TITLE_MAX_LENGTH,
  parseSpecsText,
} from "./offerHelpers";

export interface QuoteTierDraft {
  threshold: string;
  unitPrice: string;
}

export interface QuoteSpecPair {
  key: string;
  value: string;
}

export interface QuotePricingFormValues {
  mode: "SINGLE" | "TIER";
  tiers: QuoteTierDraft[];
  minOrderQty: string;
  purchaseStep: string;
}

export interface QuoteProfileFormValues {
  revTitle: string;
  revDesc: string;
  revSpecs: QuoteSpecPair[];
  revDeliveryMethods: DeliveryMethod[];
  revDeliveryFeeYuan: string;
  revFulfillmentMode: FulfillmentMode;
  revSupplierId: string;
  revSupplierSkuCode: string;
  revSupplierCostYuan: string;
  revBaseUnit?: string;
  revUnitsPerPackage?: string;
  revSampleUnitPriceYuan?: string;
  revMaxSampleQty?: string;
}

export function buildInitialQuotePricingValues(
  product: Product,
): QuotePricingFormValues {
  const seedTiers = product.tiers?.length
    ? product.tiers
    : [{ threshold: 1, unitPrice: product.price }];
  return {
    mode: seedTiers.length > 1 ? "TIER" : "SINGLE",
    tiers: seedTiers.map((t, idx) => ({
      threshold: idx === 0 ? "1" : String(t.threshold),
      unitPrice: String(t.unitPrice),
    })),
    minOrderQty: String(product.minOrderQty ?? 1),
    purchaseStep: String(product.purchaseStep ?? 1),
  };
}

export function buildInitialQuoteProfileValues(args: {
  product: Product;
  detail?: MerchantWholesaleDetail | null;
  suppliers: readonly SupplierItem[];
}): {
  values: QuoteProfileFormValues;
  images: GalleryImageItem[];
  offerVersion: number;
  spuId: string;
} {
  const { product, detail, suppliers } = args;
  const images: GalleryImageItem[] = detail?.images?.length
    ? detail.images.map((id, i) => ({
        id,
        name: `实拍图 ${i + 1}`,
        previewUrl: i === 0 ? product.imageUrl : undefined,
      }))
    : product.evidenceId
      ? [
          {
            id: product.evidenceId,
            name: product.title,
            previewUrl: product.imageUrl,
          },
        ]
      : [];

  const revFulfillmentMode: FulfillmentMode =
    detail?.fulfillmentMode ??
    (product.stockSource === "DROPSHIP"
      ? "SUPPLIER_DROPSHIP"
      : "COMPANY_WAREHOUSE");

  const revDeliveryMethods: DeliveryMethod[] =
    revFulfillmentMode === "SUPPLIER_DROPSHIP"
      ? ["SHIP"]
      : detail?.deliveryMethods?.length
        ? [...detail.deliveryMethods]
        : ["SHIP", "PICKUP"];

  return {
    offerVersion:
      detail?.version ?? product.offerVersion ?? product.contentVersion ?? 0,
    spuId: detail?.spuId || product.offerId || product.id,
    images,
    values: {
      revTitle: detail?.title || product.title,
      revDesc: detail?.description ?? product.description ?? "",
      revSpecs:
        detail && Object.keys(detail.specs).length > 0
          ? Object.entries(detail.specs).map(([key, value]) => ({ key, value }))
          : parseSpecsText(product.specs),
      revDeliveryMethods,
      revDeliveryFeeYuan:
        detail != null
          ? centsToCompactYuanInput(detail.deliveryFeeCents)
          : product.deliveryFeeCents != null
            ? centsToCompactYuanInput(product.deliveryFeeCents)
            : "0",
      revFulfillmentMode,
      revSupplierId:
        detail?.supplierId ||
        product.supplierId ||
        suppliers.find((s) => s.state === "ACTIVE")?.id ||
        "",
      revSupplierSkuCode:
        detail?.supplierSkuCode ?? product.supplierSkuCode ?? "",
      revSupplierCostYuan:
        detail?.supplierCostCents != null
          ? centsToYuanInput(detail.supplierCostCents)
          : product.supplierCostCents != null
            ? centsToYuanInput(product.supplierCostCents)
            : "",
      revBaseUnit:
        (detail?.unitsPerPackage ?? product.unitsPerPackage ?? 1) > 1
          ? (detail?.baseUnit ?? product.baseUnit ?? "")
          : "",
      revUnitsPerPackage:
        (detail?.unitsPerPackage ?? product.unitsPerPackage ?? 1) > 1
          ? String(detail?.unitsPerPackage ?? product.unitsPerPackage)
          : "",
      revSampleUnitPriceYuan:
        (detail?.sampleUnitPriceCents ?? product.sampleUnitPriceCents ?? 0) > 0
          ? centsToYuanInput(
              (detail?.sampleUnitPriceCents ??
                product.sampleUnitPriceCents) as number,
            )
          : "",
      revMaxSampleQty:
        (detail?.maxSampleQty ?? product.maxSampleQty ?? 0) > 0
          ? String(detail?.maxSampleQty ?? product.maxSampleQty)
          : "",
    },
  };
}

export function buildNextQuoteTierDraft(
  tiers: ReadonlyArray<QuoteTierDraft> | undefined,
  fallbackPrice: number,
): QuoteTierDraft {
  const last = tiers && tiers.length > 0 ? tiers[tiers.length - 1] : undefined;
  const lastTh = Number(last?.threshold) || 1;
  const lastCents =
    parseYuanToCents(last?.unitPrice) ??
    parseYuanToCents(fallbackPrice) ??
    1000;
  const nextCents = Math.max(1, Math.floor((lastCents * 96) / 100));
  return {
    threshold: String(Math.max(lastTh + 10, lastTh * 2)),
    unitPrice: centsToYuanInput(nextCents),
  };
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export interface ValidatedPricingPayload {
  minOrderQty: number;
  purchaseStep: number;
  tiers: Array<{
    threshold: number;
    unitPrice: string;
    unitPriceCents: number;
  }>;
}

export function validateQuotePricing(
  minOrderQty: string,
  purchaseStep: string,
  visibleDrafts: ReadonlyArray<QuoteTierDraft>,
): ValidationResult<ValidatedPricingPayload> {
  if (!Number.isInteger(Number(minOrderQty)) || Number(minOrderQty) < 1) {
    return { ok: false, error: "最小起批量必须为正整数" };
  }
  if (!Number.isInteger(Number(purchaseStep)) || Number(purchaseStep) < 1) {
    return { ok: false, error: "加购步长必须为正整数" };
  }
  if (visibleDrafts.length === 0) {
    return { ok: false, error: "请至少保留 1 档批发价格" };
  }
  const parsed: Array<{
    threshold: number;
    unitPrice: string;
    unitPriceCents: number;
  }> = [];
  for (let index = 0; index < visibleDrafts.length; index += 1) {
    const raw = visibleDrafts[index];
    const threshold = index === 0 ? 1 : Number(raw?.threshold);
    const unitPriceCents = parseYuanToCents(raw?.unitPrice);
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
    parsed.push({
      threshold,
      unitPrice: String(raw?.unitPrice ?? ""),
      unitPriceCents,
    });
  }
  return {
    ok: true,
    value: {
      minOrderQty: Number(minOrderQty),
      purchaseStep: Number(purchaseStep),
      tiers: parsed,
    },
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
  baseUnit: string | null;
  unitsPerPackage: number | null;
  sampleUnitPriceCents: number | null;
  maxSampleQty: number | null;
}

export function validateQuoteProfileRevision(
  canEdit: boolean,
  values: QuoteProfileFormValues,
  images: ReadonlyArray<GalleryImageItem>,
  product: Product,
): ValidationResult<ValidatedProfileRevision> {
  if (!canEdit) return { ok: false, error: "当前岗位无商品编辑权限" };
  const title = (values.revTitle ?? "").trim();
  if (!title) return { ok: false, error: "商品标题不能为空" };
  if (title.length > WHOLESALE_TITLE_MAX_LENGTH) {
    return {
      ok: false,
      error: `商品标题不能超过 ${WHOLESALE_TITLE_MAX_LENGTH} 个字符`,
    };
  }
  const feeCents = parseOptionalYuanToCents(values.revDeliveryFeeYuan);
  if (feeCents === null || Number(values.revDeliveryFeeYuan) < 0) {
    return { ok: false, error: "运费不能为负数" };
  }
  if (
    values.revFulfillmentMode === "SUPPLIER_DROPSHIP" &&
    !(values.revSupplierId ?? "").trim()
  ) {
    return { ok: false, error: "请选择合作代发供应商" };
  }
  const supplierSkuCode =
    values.revFulfillmentMode === "SUPPLIER_DROPSHIP"
      ? (values.revSupplierSkuCode ?? "").trim()
      : "";
  if (supplierSkuCode.length > WHOLESALE_CODE_MAX_LENGTH) {
    return {
      ok: false,
      error: `厂家货号不能超过 ${WHOLESALE_CODE_MAX_LENGTH} 个字符`,
    };
  }
  const costText = (values.revSupplierCostYuan ?? "").trim();
  const hasCost =
    values.revFulfillmentMode === "SUPPLIER_DROPSHIP" && Boolean(costText);
  const resolvedCostCents = hasCost ? parseYuanToCents(costText) : null;
  if (hasCost && (resolvedCostCents === null || resolvedCostCents < 0)) {
    return { ok: false, error: "请填写有效的代发结算底价" };
  }
  const activeMethods: DeliveryMethod[] =
    values.revFulfillmentMode === "SUPPLIER_DROPSHIP"
      ? ["SHIP"]
      : (values.revDeliveryMethods ?? []).filter(
          (m): m is DeliveryMethod => m === "SHIP" || m === "PICKUP",
        );
  if (activeMethods.length === 0) {
    return { ok: false, error: "请至少保留一种交付方式" };
  }
  if (images.length === 0) {
    return { ok: false, error: "请至少保留 1 张商品实拍图" };
  }
  const specsRecord: Record<string, string> = {};
  for (const pair of values.revSpecs ?? []) {
    const k = (pair?.key ?? "").trim();
    const v = (pair?.value ?? "").trim();
    if (!k && !v) continue;
    if (!k || !v) {
      return {
        ok: false,
        error: "规格参数需同时填写名称与值，或删除空白行",
      };
    }
    if (k.length > WHOLESALE_SPEC_NAME_MAX_LENGTH) {
      return {
        ok: false,
        error: `规格名不能超过 ${WHOLESALE_SPEC_NAME_MAX_LENGTH} 个字符`,
      };
    }
    if (v.length > WHOLESALE_SPEC_VALUE_MAX_LENGTH) {
      return {
        ok: false,
        error: `规格值不能超过 ${WHOLESALE_SPEC_VALUE_MAX_LENGTH} 个字符`,
      };
    }
    specsRecord[k] = v;
  }
  const rawDesc = (values.revDesc ?? "").trim();
  if (rawDesc.length > WHOLESALE_DESCRIPTION_MAX_LENGTH) {
    return {
      ok: false,
      error: `采购说明不能超过 ${WHOLESALE_DESCRIPTION_MAX_LENGTH} 个字符`,
    };
  }
  const effectiveDesc =
    rawDesc ||
    `${title}，${product.minOrderQty ?? 1}${product.unit ?? "件"}起批`;

  const trimmedBaseUnit = (values.revBaseUnit ?? "").trim();
  const rawUnitsPerPackage = (values.revUnitsPerPackage ?? "").trim();
  let baseUnit: string | null = "";
  let unitsPerPackage: number | null = 1;
  if (trimmedBaseUnit || rawUnitsPerPackage) {
    const ratio = rawUnitsPerPackage ? Number(rawUnitsPerPackage) : 1;
    if (!Number.isInteger(ratio) || ratio < 1 || ratio > 100_000) {
      return {
        ok: false,
        error: "包装换算比必须为 1 ~ 100000 之间的正整数",
      };
    }
    if (ratio > 1 && !trimmedBaseUnit) {
      return {
        ok: false,
        error: "配置双层包装换算比时，请填写基础计量单位（如：瓶、支、袋）",
      };
    }
    if (trimmedBaseUnit.length > 30) {
      return { ok: false, error: "基础计量单位不能超过 30 个字符" };
    }
    baseUnit = trimmedBaseUnit;
    unitsPerPackage = ratio;
  }

  const rawSamplePrice = (values.revSampleUnitPriceYuan ?? "").trim();
  const rawMaxSampleQty = (values.revMaxSampleQty ?? "").trim();
  let sampleUnitPriceCents: number | null = null;
  let maxSampleQty: number | null = 0;
  if (rawSamplePrice || rawMaxSampleQty) {
    if (!rawSamplePrice || !rawMaxSampleQty) {
      return {
        ok: false,
        error: "开启拿样须同时填写拿样单价与单次最大拿样件数",
      };
    }
    const parsedSampleCents = parseYuanToCents(rawSamplePrice);
    if (parsedSampleCents === null || parsedSampleCents <= 0) {
      return { ok: false, error: "拿样单价必须大于 0" };
    }
    const parsedMaxQty = Number(rawMaxSampleQty);
    if (!Number.isInteger(parsedMaxQty) || parsedMaxQty < 1 || parsedMaxQty > 20) {
      return { ok: false, error: "单次最大拿样件数必须为 1 ~ 20 之间的整数" };
    }
    sampleUnitPriceCents = parsedSampleCents;
    maxSampleQty = parsedMaxQty;
  }

  return {
    ok: true,
    value: {
      title,
      effectiveDesc,
      feeCents,
      activeMethods,
      specsRecord,
      resolvedCostCents,
      supplierId:
        values.revFulfillmentMode === "SUPPLIER_DROPSHIP"
          ? values.revSupplierId.trim()
          : "",
      supplierSkuCode:
        values.revFulfillmentMode === "SUPPLIER_DROPSHIP"
          ? (values.revSupplierSkuCode ?? "").trim()
          : "",
      baseUnit,
      unitsPerPackage,
      sampleUnitPriceCents,
      maxSampleQty,
    },
  };
}

export function buildRevisedWholesaleProduct(args: {
  product: Product;
  fulfillmentMode: FulfillmentMode;
  images: ReadonlyArray<GalleryImageItem>;
  validated: ValidatedProfileRevision;
  savedDetail: MerchantWholesaleDetail;
  getCachedEvidenceUrl: (id: string) => string | undefined;
}): Product {
  const {
    product,
    fulfillmentMode,
    images,
    validated,
    savedDetail,
    getCachedEvidenceUrl,
  } = args;
  const specsText = Object.entries(validated.specsRecord)
    .map(([k, v]) => `${k}：${v}`)
    .join(" · ");
  const primaryImg = images[0];
  return {
    ...product,
    title: validated.title,
    specs: specsText,
    offerVersion: savedDetail.version,
    contentVersion: savedDetail.version,
    status: "PENDING_REVIEW",
    quoteStatus: "PENDING",
    stockSource: fulfillmentMode === "SUPPLIER_DROPSHIP" ? "DROPSHIP" : "SELF",
    fulfillmentMode,
    evidenceId: primaryImg?.id ?? product.evidenceId,
    imageUrl:
      primaryImg?.previewUrl ??
      (primaryImg ? getCachedEvidenceUrl(primaryImg.id) : undefined) ??
      product.imageUrl,
    reason: "修订内容，待重新审核",
    updatedAt: "刚刚",
  };
}
