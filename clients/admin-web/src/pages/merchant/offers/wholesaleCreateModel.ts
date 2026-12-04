import {
  centsToYuan,
  parseOptionalYuanToCents,
  parseYuanToCents,
} from "../../../domain/money";
import type {
  DeliveryMethod,
  FulfillmentMode,
  Product,
} from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import type {
  MerchantMixedPolicy,
  MerchantWholesaleDetail,
} from "../api/merchantWholesaleApi";
import {
  makeBatchRow,
  makeIdempotencyKey,
  type BatchSkuRow,
  type PublishMode,
  type WholesaleSavedDraft,
} from "./offerHelpers";

export const MAX_BATCH_SPEC_DIMENSIONS = 4;
export const MAX_BATCH_SKU_ROWS = 30;
export const MAX_INITIAL_STOCK = 1_000_000;

export interface TierDraftInput {
  threshold: string;
  unitPrice: string;
}

export interface SpecPairInput {
  key: string;
  value: string;
}

export interface ParsedWholesaleTier {
  threshold: number;
  unitPriceCents: number;
  unitPrice: number;
}

export interface ValidatedSharedWholesaleFields {
  moq: number;
  step: number;
  feeCents: number;
  resolvedCostCents: number | null;
  activeMethods: DeliveryMethod[];
  parsedTiers: ParsedWholesaleTier[];
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export interface SharedWholesaleValidationInput {
  canCreate: boolean;
  category: string;
  title: string;
  spuId: string;
  unit: string;
  selectedMixedPolicy: MerchantMixedPolicy | null;
  minOrderQty: string;
  purchaseStep: string;
  deliveryFeeYuan: string;
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierCostYuan: string;
  deliveryMethods: ReadonlySet<DeliveryMethod>;
  imageCount: number;
  tiers: ReadonlyArray<TierDraftInput>;
}

export interface ValidatedSingleWholesaleFields {
  effectiveSpuId: string;
  effectiveSkuCode: string;
  effectiveTitle: string;
  effectiveDesc: string;
  specsRecord: Record<string, string>;
  stock: number;
}

export interface ValidatedBatchRowPlan {
  rowId: string;
  idempotencyKey: string;
  effectiveSkuCode: string;
  effectiveTitle: string;
  effectiveDesc: string;
  specsRecord: Record<string, string>;
  rowTiers: ParsedWholesaleTier[];
  stock: number;
  effectiveSupplierSku: string;
}

export interface BatchMatrixSummary {
  totalCount: number;
  succeededCount: number;
  failedCount: number;
  pendingCount: number;
}

export type AddBatchDimensionResult =
  | { status: "EMPTY" }
  | { status: "ERROR"; error: string }
  | { status: "ADDED"; nextKeys: string[]; nextRows: BatchSkuRow[] };

export interface RemoveBatchDimensionResult {
  changed: boolean;
  nextKeys: string[];
  nextRows: BatchSkuRow[];
}

export function createInitialBatchRows(
  baseSkuPrefix: string,
  specKeys: string[],
): BatchSkuRow[] {
  return [
    makeBatchRow(baseSkuPrefix, 0, specKeys),
    makeBatchRow(baseSkuPrefix, 1, specKeys),
  ];
}

export function restoreBatchRowsFromDraft(
  draftRows: WholesaleSavedDraft["batchRows"],
  specKeys: string[],
  baseSkuPrefix: string,
): BatchSkuRow[] {
  return draftRows.slice(0, MAX_BATCH_SKU_ROWS).map((row, idx) => ({
    ...makeBatchRow(baseSkuPrefix, idx, specKeys, row),
    skuCode: row.skuCode || `${baseSkuPrefix}-0${idx + 1}`,
  }));
}

export function serializeBatchRowsForDraft(
  rows: ReadonlyArray<BatchSkuRow>,
): WholesaleSavedDraft["batchRows"] {
  return rows
    .filter((row) => row.status !== "SUCCESS")
    .map((row) => ({
      specValues: row.specValues,
      skuCode: row.skuCode,
      overrideBasePriceYuan: row.overrideBasePriceYuan,
      stock: row.stock,
      supplierSkuCode: row.supplierSkuCode,
    }));
}

export function addBatchDimension(
  specKeys: ReadonlyArray<string>,
  rows: ReadonlyArray<BatchSkuRow>,
  rawDimName: string,
): AddBatchDimensionResult {
  const trimmed = rawDimName.trim();
  if (!trimmed) {
    return { status: "EMPTY" };
  }
  if (specKeys.includes(trimmed)) {
    return { status: "ERROR", error: `规格维度「${trimmed}」已存在` };
  }
  if (specKeys.length >= MAX_BATCH_SPEC_DIMENSIONS) {
    return { status: "ERROR", error: "批量矩阵最多设置 4 个规格维度" };
  }
  const nextKeys = [...specKeys, trimmed];
  const nextRows = rows.map((row) =>
    row.status === "SUCCESS"
      ? row
      : {
          ...row,
          idempotencyKey: makeIdempotencyKey(),
          specValues: { ...row.specValues, [trimmed]: "" },
        },
  );
  return { status: "ADDED", nextKeys, nextRows };
}

export function removeBatchDimension(
  specKeys: ReadonlyArray<string>,
  rows: ReadonlyArray<BatchSkuRow>,
  dimKey: string,
): RemoveBatchDimensionResult {
  if (
    specKeys.length <= 1 ||
    rows.some((row) => row.status === "SUCCESS") ||
    !specKeys.includes(dimKey)
  ) {
    return { changed: false, nextKeys: [...specKeys], nextRows: [...rows] };
  }
  const nextKeys = specKeys.filter((key) => key !== dimKey);
  const nextRows = rows.map((row) => {
    const copy = { ...row.specValues };
    delete copy[dimKey];
    return {
      ...row,
      idempotencyKey: makeIdempotencyKey(),
      specValues: copy,
    };
  });
  return { changed: true, nextKeys, nextRows };
}

export function patchBatchRow(
  rows: ReadonlyArray<BatchSkuRow>,
  rowId: string,
  updater: (row: BatchSkuRow) => Partial<BatchSkuRow>,
): BatchSkuRow[] {
  return rows.map((row) => {
    if (row.rowId !== rowId || row.status === "SUCCESS") return row;
    return {
      ...row,
      ...updater(row),
      idempotencyKey: makeIdempotencyKey(),
      status: "IDLE",
      errorMsg: "",
    };
  });
}

export function appendEmptyBatchRow(
  rows: BatchSkuRow[],
  baseSkuPrefix: string,
  specKeys: string[],
): BatchSkuRow[] {
  if (rows.length >= MAX_BATCH_SKU_ROWS) return rows;
  return [...rows, makeBatchRow(baseSkuPrefix, rows.length, specKeys)];
}

export function duplicateBatchRow(
  rows: BatchSkuRow[],
  baseSkuPrefix: string,
  specKeys: string[],
  sourceIndex?: number,
): BatchSkuRow[] {
  if (rows.length >= MAX_BATCH_SKU_ROWS) return rows;
  const idx =
    typeof sourceIndex === "number" ? sourceIndex : rows.length - 1;
  const source = rows[idx];
  if (!source) {
    return [...rows, makeBatchRow(baseSkuPrefix, rows.length, specKeys)];
  }
  return [
    ...rows,
    makeBatchRow(baseSkuPrefix, rows.length, specKeys, {
      specValues: { ...source.specValues },
      overrideBasePriceYuan: source.overrideBasePriceYuan,
      stock: source.stock,
      supplierSkuCode: source.supplierSkuCode,
    }),
  ];
}

export function removeBatchRowById(
  rows: BatchSkuRow[],
  rowId: string,
): BatchSkuRow[] {
  if (rows.length <= 1) return rows;
  const target = rows.find((row) => row.rowId === rowId);
  if (!target || target.status === "SUCCESS" || target.status === "SUBMITTING") {
    return rows;
  }
  return rows.filter((row) => row.rowId !== rowId);
}

export function markBatchRowSubmitting(
  rows: ReadonlyArray<BatchSkuRow>,
  rowId: string,
): BatchSkuRow[] {
  return rows.map((item) =>
    item.rowId === rowId
      ? { ...item, status: "SUBMITTING", errorMsg: "" }
      : item,
  );
}

export function markBatchRowSucceeded(
  rows: ReadonlyArray<BatchSkuRow>,
  rowId: string,
  createdOfferId: string,
): BatchSkuRow[] {
  return rows.map((item) =>
    item.rowId === rowId
      ? {
          ...item,
          status: "SUCCESS",
          errorMsg: "",
          createdOfferId,
        }
      : item,
  );
}

export function markBatchRowFailed(
  rows: ReadonlyArray<BatchSkuRow>,
  rowId: string,
  errorMsg: string,
): BatchSkuRow[] {
  return rows.map((item) =>
    item.rowId === rowId ? { ...item, status: "FAILED", errorMsg } : item,
  );
}

export function summarizeBatchRows(
  rows: ReadonlyArray<BatchSkuRow>,
): BatchMatrixSummary {
  let succeededCount = 0;
  let failedCount = 0;
  for (const row of rows) {
    if (row.status === "SUCCESS") succeededCount += 1;
    else if (row.status === "FAILED") failedCount += 1;
  }
  return {
    totalCount: rows.length,
    succeededCount,
    failedCount,
    pendingCount: rows.length - succeededCount,
  };
}

export function resolveBatchRowTiers(
  sharedTiers: ReadonlyArray<ParsedWholesaleTier>,
  overrideBasePriceCents?: number,
): ParsedWholesaleTier[] {
  if (overrideBasePriceCents === undefined) {
    return [...sharedTiers];
  }
  return sharedTiers.map((tier, tIdx) => {
    const nextCents =
      tIdx === 0
        ? overrideBasePriceCents
        : Math.min(tier.unitPriceCents, overrideBasePriceCents);
    return {
      threshold: tier.threshold,
      unitPriceCents: nextCents,
      unitPrice: centsToYuan(nextCents),
    };
  });
}

export function validateSharedWholesaleFields(
  input: SharedWholesaleValidationInput,
): ValidationResult<ValidatedSharedWholesaleFields> {
  if (!input.canCreate) {
    return {
      ok: false,
      error: "当前账号无权发布批发商品或商家未处于营业状态",
    };
  }
  if (!input.category || /[\u4e00-\u9fa5]/.test(input.category)) {
    return { ok: false, error: "请选择有效的商品分类" };
  }
  if (!input.title.trim()) {
    return { ok: false, error: "请填写批发商品标题" };
  }
  if (!input.spuId.trim()) {
    return { ok: false, error: "请填写同款款号" };
  }
  if (!input.unit.trim()) {
    return { ok: false, error: "请填写计价单位（如：件、箱、包）" };
  }
  if (
    input.selectedMixedPolicy?.thresholdType === "QUANTITY" &&
    input.selectedMixedPolicy.quantityUnit &&
    input.unit.trim() !== input.selectedMixedPolicy.quantityUnit
  ) {
    return {
      ok: false,
      error: `所选混批规则要求计价单位统一为「${input.selectedMixedPolicy.quantityUnit}」`,
    };
  }

  const moq = Number(input.minOrderQty);
  const step = Number(input.purchaseStep);
  const feeCents = parseOptionalYuanToCents(input.deliveryFeeYuan);
  if (!Number.isInteger(moq) || moq < 1) {
    return { ok: false, error: "最小起批量必须为大于等于 1 的整数" };
  }
  if (!Number.isInteger(step) || step < 1) {
    return { ok: false, error: "加购步长必须为大于等于 1 的整数" };
  }
  if (feeCents === null || Number(input.deliveryFeeYuan) < 0) {
    return { ok: false, error: "运费金额不能为负数" };
  }
  if (input.fulfillmentMode === "SUPPLIER_DROPSHIP" && !input.supplierId.trim()) {
    return { ok: false, error: "请选择合作代发供应商" };
  }
  const hasCost =
    input.fulfillmentMode === "SUPPLIER_DROPSHIP" &&
    Boolean(input.supplierCostYuan.trim());
  const resolvedCostCents = hasCost
    ? parseYuanToCents(input.supplierCostYuan)
    : null;
  if (hasCost && (resolvedCostCents === null || resolvedCostCents < 0)) {
    return { ok: false, error: "请填写有效的代发结算底价" };
  }

  const activeMethods: DeliveryMethod[] =
    input.fulfillmentMode === "SUPPLIER_DROPSHIP"
      ? ["SHIP"]
      : Array.from(input.deliveryMethods);
  if (activeMethods.length === 0) {
    return {
      ok: false,
      error: "请至少选择一种交付方式（快递发货 / 到店自提）",
    };
  }
  if (input.imageCount === 0) {
    return { ok: false, error: "请至少上传 1 张商品实拍图" };
  }
  if (input.tiers.length === 0) {
    return { ok: false, error: "第 1 档单价必须大于 0" };
  }

  const parsedTiers: ParsedWholesaleTier[] = [];
  for (let i = 0; i < input.tiers.length; i += 1) {
    const th = i === 0 ? 1 : Number(input.tiers[i].threshold);
    const cents = parseYuanToCents(input.tiers[i].unitPrice);
    if (!Number.isInteger(th) || th < 1) {
      return { ok: false, error: `第 ${i + 1} 档起订数量必须为正整数` };
    }
    if (cents === null || cents <= 0) {
      return { ok: false, error: `第 ${i + 1} 档单价必须大于 0` };
    }
    if (i > 0 && th <= parsedTiers[i - 1].threshold) {
      return { ok: false, error: "阶梯起订数量必须严格递增" };
    }
    if (i > 0 && cents > parsedTiers[i - 1].unitPriceCents) {
      return { ok: false, error: "阶梯单价不能高于前一档" };
    }
    parsedTiers.push({
      threshold: th,
      unitPriceCents: cents,
      unitPrice: centsToYuan(cents),
    });
  }

  return {
    ok: true,
    value: {
      moq,
      step,
      feeCents,
      resolvedCostCents,
      activeMethods,
      parsedTiers,
    },
  };
}

export function validateSingleWholesaleFields(input: {
  spuId: string;
  skuCode: string;
  title: string;
  unit: string;
  description: string;
  initialStock: string;
  specs: ReadonlyArray<SpecPairInput>;
  moq: number;
}): ValidationResult<ValidatedSingleWholesaleFields> {
  if (!input.skuCode.trim()) {
    return { ok: false, error: "请填写唯一的规格货号" };
  }
  const stock = Number(input.initialStock);
  if (!Number.isInteger(stock) || stock < 0 || stock > MAX_INITIAL_STOCK) {
    return { ok: false, error: "初始库存必须为 0 - 1,000,000 之间的整数" };
  }
  const specsRecord: Record<string, string> = {};
  for (const pair of input.specs) {
    const key = pair.key.trim();
    const value = pair.value.trim();
    if (!key && !value) continue;
    if (!key || !value) {
      return {
        ok: false,
        error: "商品规格项需同时填写规格名与规格值，或清空整行",
      };
    }
    specsRecord[key] = value;
  }

  const effectiveSpuId = input.spuId.trim();
  const effectiveSkuCode = input.skuCode.trim();
  const effectiveTitle = input.title.trim();
  const effectiveDesc =
    input.description.trim() ||
    `${effectiveTitle}，${input.moq}${input.unit.trim()}起批，品质直供`;

  return {
    ok: true,
    value: {
      effectiveSpuId,
      effectiveSkuCode,
      effectiveTitle,
      effectiveDesc,
      specsRecord,
      stock,
    },
  };
}

export function validateAndBuildBatchRowPlans(input: {
  batchRows: ReadonlyArray<BatchSkuRow>;
  batchSpecKeys: ReadonlyArray<string>;
  title: string;
  appendSpecToTitle: boolean;
  description: string;
  unit: string;
  supplierSkuCode: string;
  shared: ValidatedSharedWholesaleFields;
}): ValidationResult<ValidatedBatchRowPlan[]> {
  if (input.batchSpecKeys.length > MAX_BATCH_SPEC_DIMENSIONS) {
    return { ok: false, error: "批量矩阵最多设置 4 个规格维度" };
  }
  if (input.batchRows.length > MAX_BATCH_SKU_ROWS) {
    return { ok: false, error: "批量矩阵最多设置 30 行规格" };
  }

  const seenSkuCodes = new Set<string>(
    input.batchRows
      .filter((row) => row.status === "SUCCESS")
      .map((row) => row.skuCode.trim().toUpperCase()),
  );
  const plans: ValidatedBatchRowPlan[] = [];

  for (let idx = 0; idx < input.batchRows.length; idx += 1) {
    const row = input.batchRows[idx];
    if (row.status === "SUCCESS") continue;
    const rowLabel = `第 ${idx + 1} 行规格`;
    const code = row.skuCode.trim();
    if (!code) {
      return { ok: false, error: `${rowLabel}：请填写店内规格货号` };
    }
    if (seenSkuCodes.has(code.toUpperCase())) {
      return {
        ok: false,
        error: `${rowLabel}：规格货号「${code}」与同批其他行重复`,
      };
    }
    seenSkuCodes.add(code.toUpperCase());

    const hasAnySpec = input.batchSpecKeys.some(
      (key) => (row.specValues[key] ?? "").trim().length > 0,
    );
    if (!hasAnySpec) {
      return { ok: false, error: `${rowLabel}：请至少填写一项规格属性值` };
    }
    const stockNum = Number(row.stock);
    if (
      !Number.isInteger(stockNum) ||
      stockNum < 0 ||
      stockNum > MAX_INITIAL_STOCK
    ) {
      return {
        ok: false,
        error: `${rowLabel}：初始库存必须为 0 - 1,000,000 的整数`,
      };
    }

    let overCents: number | undefined;
    if (row.overrideBasePriceYuan.trim()) {
      const parsed = parseYuanToCents(row.overrideBasePriceYuan);
      if (parsed === null || parsed <= 0) {
        return { ok: false, error: `${rowLabel}：独立首档价必须大于 0 元` };
      }
      overCents = parsed;
    }

    const specsRecord: Record<string, string> = {};
    const specParts: string[] = [];
    for (const dimKey of input.batchSpecKeys) {
      const val = (row.specValues[dimKey] ?? "").trim();
      if (dimKey.trim() && val) {
        specsRecord[dimKey.trim()] = val;
        specParts.push(val);
      }
    }

    const effectiveTitle =
      input.appendSpecToTitle && specParts.length > 0
        ? `${input.title.trim()} ${specParts.join(" ")}`
        : input.title.trim();
    const effectiveDesc =
      input.description.trim() ||
      `${effectiveTitle}，${input.shared.moq}${input.unit.trim()}起批，品质直供`;
    const rowTiers = resolveBatchRowTiers(input.shared.parsedTiers, overCents);
    const effectiveSupplierSku =
      row.supplierSkuCode.trim() || input.supplierSkuCode.trim();

    plans.push({
      rowId: row.rowId,
      idempotencyKey: row.idempotencyKey,
      effectiveSkuCode: code,
      effectiveTitle,
      effectiveDesc,
      specsRecord,
      rowTiers,
      stock: stockNum,
      effectiveSupplierSku,
    });
  }

  return { ok: true, value: plans };
}

export function buildWholesaleDraftSnapshot(input: {
  savedAt: string;
  publishMode: PublishMode;
  category: string;
  title: string;
  appendSpecToTitle: boolean;
  spuId: string;
  skuCode: string;
  unit: string;
  minOrderQty: string;
  purchaseStep: string;
  tiers: TierDraftInput[];
  specs: SpecPairInput[];
  batchSpecKeys: string[];
  batchRows: ReadonlyArray<BatchSkuRow>;
  mixedGroupId: string;
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostYuan: string;
  deliveryMethods: ReadonlySet<DeliveryMethod>;
  deliveryFeeYuan: string;
  initialStock: string;
  description: string;
  images: ReadonlyArray<GalleryImageItem>;
}): WholesaleSavedDraft {
  return {
    savedAt: input.savedAt,
    publishMode: input.publishMode,
    category: input.category,
    title: input.title,
    appendSpecToTitle: input.appendSpecToTitle,
    spuId: input.spuId,
    skuCode: input.skuCode,
    unit: input.unit,
    minOrderQty: input.minOrderQty,
    purchaseStep: input.purchaseStep,
    tiers: input.tiers,
    specs: input.specs,
    batchSpecKeys: input.batchSpecKeys,
    batchRows: serializeBatchRowsForDraft(input.batchRows),
    mixedGroupId: input.mixedGroupId,
    fulfillmentMode: input.fulfillmentMode,
    supplierId: input.supplierId,
    supplierSkuCode: input.supplierSkuCode,
    supplierCostYuan: input.supplierCostYuan,
    deliveryMethods: Array.from(input.deliveryMethods),
    deliveryFeeYuan: input.deliveryFeeYuan,
    initialStock: input.initialStock,
    description: input.description,
    images: input.images.map((img) => ({ id: img.id, name: img.name ?? "" })),
  };
}

export function buildCreatedWholesaleOfferPair(params: {
  merchantId: string;
  merchantName: string;
  category: string;
  unit: string;
  mixedGroupId: string;
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  images: ReadonlyArray<GalleryImageItem>;
  createdId: string;
  effectiveSpuId: string;
  effectiveSkuCode: string;
  effectiveTitle: string;
  effectiveDesc: string;
  specsRecord: Record<string, string>;
  rowTiers: ReadonlyArray<ParsedWholesaleTier>;
  moq: number;
  step: number;
  stock: number;
  feeCents: number;
  activeMethods: DeliveryMethod[];
  effectiveSupplierSku: string;
  resolvedCostCents: number | null;
}): { product: Product; detail: MerchantWholesaleDetail } {
  const specsText = Object.entries(params.specsRecord)
    .map(([key, value]) => `${key}：${value}`)
    .join(" · ");
  const detail: MerchantWholesaleDetail = {
    id: params.createdId,
    version: 0,
    merchantId: params.merchantId,
    spuId: params.effectiveSpuId,
    skuCode: params.effectiveSkuCode,
    title: params.effectiveTitle,
    category: params.category,
    unit: params.unit.trim(),
    minOrderQty: params.moq,
    purchaseStep: params.step,
    tiers: params.rowTiers.map((tier) => ({
      threshold: tier.threshold,
      unitPriceCents: tier.unitPriceCents,
    })),
    mixedGroupId: params.mixedGroupId.trim(),
    deliveryMethods: params.activeMethods,
    deliveryFeeCents: params.feeCents,
    description: params.effectiveDesc,
    images: params.images.map((img) => img.id),
    specs: params.specsRecord,
    fulfillmentMode: params.fulfillmentMode,
    supplierId:
      params.fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? params.supplierId.trim()
        : "",
    supplierSkuCode:
      params.fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? params.effectiveSupplierSku
        : "",
    supplierCostCents: params.resolvedCostCents,
  };
  const product: Product = {
    id: params.createdId,
    listingId: params.createdId,
    stockId: params.createdId,
    offerId: params.createdId,
    offerVersion: 0,
    listingVersion: 0,
    contentVersion: 0,
    inventoryVersion: 0,
    title: params.effectiveTitle,
    mode: "wholesale",
    status: "PENDING_REVIEW",
    merchantId: params.merchantId,
    merchantName: params.merchantName,
    category: params.category,
    price:
      params.rowTiers[params.rowTiers.length - 1]?.unitPrice ??
      params.rowTiers[0]?.unitPrice ??
      0,
    stock: params.stock,
    sold: 0,
    updatedAt: "刚刚",
    cover: params.effectiveTitle.slice(0, 1) || "品",
    accent: "mint",
    minOrderQty: params.moq,
    purchaseStep: params.step,
    skuCount: 1,
    skuCode: params.effectiveSkuCode,
    specs: specsText,
    unit: params.unit.trim(),
    tiers: params.rowTiers.map((tier) => ({
      threshold: tier.threshold,
      unitPrice: tier.unitPrice,
    })),
    quoteStatus: "PENDING",
    stockSource:
      params.fulfillmentMode === "SUPPLIER_DROPSHIP" ? "DROPSHIP" : "SELF",
    evidenceId: params.images[0]?.id,
    imageUrl: params.images[0]?.previewUrl,
  };
  return { product, detail };
}
