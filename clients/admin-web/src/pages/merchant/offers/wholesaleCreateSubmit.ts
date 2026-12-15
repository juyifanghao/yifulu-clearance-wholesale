import type { CommandPayloads } from "../../../generated/contracts";
import type { FulfillmentMode, Product } from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import type { WholesaleCreateFormState } from "./wholesaleCreateFormReducer";
import {
  buildCreatedWholesaleOfferPair,
  validateAndBuildBatchRowPlans,
  validateSingleWholesaleFields,
  type ParsedWholesaleTier,
  type ValidatedSharedWholesaleFields,
} from "./wholesaleCreateModel";

type CreatedWholesaleDetail = ReturnType<
  typeof buildCreatedWholesaleOfferPair
>["detail"];

export interface WholesaleCommandPayloadInput {
  merchantId: string;
  spuId: string;
  skuCode: string;
  title: string;
  category: string;
  unit: string;
  mixedGroupId: string;
  specs: Record<string, string>;
  stock: number;
  description: string;
  images: ReadonlyArray<GalleryImageItem>;
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostCents?: number | null;
  tiers: ReadonlyArray<ParsedWholesaleTier>;
  shared: ValidatedSharedWholesaleFields;
  publishImmediately?: boolean;
}

export function buildWholesaleCreateCommandPayload(
  input: WholesaleCommandPayloadInput,
): CommandPayloads["wholesale.create"] {
  const isDropship = input.fulfillmentMode === "SUPPLIER_DROPSHIP";
  const resolvedCostCents =
    input.supplierCostCents !== undefined
      ? input.supplierCostCents
      : input.shared.resolvedCostCents;
  return {
    merchantId: input.merchantId,
    spuId: input.spuId,
    skuCode: input.skuCode,
    title: input.title,
    category: input.category,
    unit: input.unit.trim(),
    minOrderQty: input.shared.moq,
    purchaseStep: input.shared.step,
    tiers: input.tiers.map((tier) => ({
      threshold: tier.threshold,
      unitPriceCents: tier.unitPriceCents,
    })),
    mixedGroupId: input.mixedGroupId.trim(),
    specs: input.specs,
    deliveryMethods: input.shared.activeMethods,
    deliveryFeeCents: input.shared.feeCents,
    stock: input.stock,
    description: input.description,
    images: input.images.map((img) => img.id),
    fulfillmentMode: input.fulfillmentMode,
    supplierId: isDropship ? input.supplierId.trim() : "",
    supplierSkuCode: isDropship ? input.supplierSkuCode.trim() : "",
    supplierCostCents: isDropship ? resolvedCostCents : null,
    baseUnit: input.shared.baseUnit,
    unitsPerPackage: input.shared.unitsPerPackage,
    sampleUnitPriceCents: input.shared.sampleUnitPriceCents,
    maxSampleQty: input.shared.maxSampleQty,
    publishImmediately: Boolean(input.publishImmediately),
  };
}

export async function hydrateWholesaleDraftImages(
  images: ReadonlyArray<{ id: string; name: string }>,
  fetchEvidenceUrl: (evidenceId: string) => Promise<string | null>,
): Promise<GalleryImageItem[]> {
  return Promise.all(
    images.map(async (item) => {
      const url = await fetchEvidenceUrl(item.id);
      return { id: item.id, name: item.name, previewUrl: url ?? undefined };
    }),
  );
}

export interface OwnedBlobUrlRegistry {
  trackAll: (entries: ReadonlyMap<string, string>) => void;
  revoke: (id: string) => void;
  handoff: (
    images: ReadonlyArray<{ id: string }>,
    cacheUrl: (id: string, url: string) => void,
  ) => void;
  revokeAll: () => void;
}

export function createOwnedBlobUrlRegistry(): OwnedBlobUrlRegistry {
  const urls = new Map<string, string>();
  return {
    trackAll(entries) {
      for (const [id, url] of entries) {
        const previous = urls.get(id);
        if (previous && previous !== url) URL.revokeObjectURL(previous);
        urls.set(id, url);
      }
    },
    revoke(id) {
      const owned = urls.get(id);
      if (owned) {
        URL.revokeObjectURL(owned);
        urls.delete(id);
      }
    },
    handoff(images, cacheUrl) {
      for (const img of images) {
        const owned = urls.get(img.id);
        if (owned) {
          cacheUrl(img.id, owned);
          urls.delete(img.id);
        }
      }
    },
    revokeAll() {
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    },
  };
}

function revokeUrlMap(localUrls: Map<string, string>) {
  for (const url of localUrls.values()) URL.revokeObjectURL(url);
  localUrls.clear();
}

export async function uploadWholesaleGalleryFiles(
  files: ReadonlyArray<File>,
  deps: {
    uploadProductImage: (file: File) => Promise<string>;
    getCachedEvidenceUrl: (evidenceId: string) => string | undefined;
    isMounted?: () => boolean;
  },
): Promise<{
  uploaded: GalleryImageItem[];
  localUrls: Map<string, string>;
}> {
  const isMounted = deps.isMounted ?? (() => true);
  const uploaded: GalleryImageItem[] = [];
  const localUrls = new Map<string, string>();
  try {
    for (const file of files) {
      if (!isMounted()) {
        revokeUrlMap(localUrls);
        return { uploaded: [], localUrls };
      }
      const evidenceId = await deps.uploadProductImage(file);
      if (!isMounted()) {
        revokeUrlMap(localUrls);
        return { uploaded: [], localUrls };
      }
      const cachedUrl = deps.getCachedEvidenceUrl(evidenceId);
      const previewUrl = cachedUrl ?? URL.createObjectURL(file);
      if (!cachedUrl) {
        const previous = localUrls.get(evidenceId);
        if (previous && previous !== previewUrl) {
          URL.revokeObjectURL(previous);
        }
        localUrls.set(evidenceId, previewUrl);
      }
      uploaded.push({ id: evidenceId, name: file.name, previewUrl });
    }
    return { uploaded, localUrls };
  } catch (cause) {
    revokeUrlMap(localUrls);
    throw cause;
  }
}

function extractCreatedOfferId(res: unknown, fallbackId: string): string {
  if (
    typeof res === "object" &&
    res !== null &&
    "id" in res &&
    typeof res.id === "string"
  ) {
    return res.id;
  }
  return fallbackId;
}

export interface SingleWholesaleSubmitParams {
  form: WholesaleCreateFormState;
  merchantId: string;
  merchantName: string;
  shared: ValidatedSharedWholesaleFields;
  publishImmediately?: boolean;
  createOffer: (payload: CommandPayloads["wholesale.create"]) => Promise<unknown>;
  formatError: (cause: unknown, fallback: string) => string;
  clearDraft: (merchantId: string) => void;
  setSubmitting: (busy: boolean) => void;
  setError: (message: string) => void;
  onItemCreated: (product: Product, detail: CreatedWholesaleDetail) => void;
  onCompleted: (publishedCount: number, usedBatchMode: boolean) => Promise<void> | void;
  isMounted?: () => boolean;
}

export async function submitSingleWholesaleOffer(
  params: SingleWholesaleSubmitParams,
): Promise<void> {
  const isMounted = params.isMounted ?? (() => true);
  const { form, merchantId, merchantName, shared } = params;
  const singleResult = validateSingleWholesaleFields({
    spuId: form.spuId,
    skuCode: form.skuCode,
    title: form.title,
    unit: form.unit,
    description: form.description,
    initialStock: form.initialStock,
    specs: form.specs,
    moq: shared.moq,
  });
  if (!singleResult.ok) {
    params.setError(singleResult.error);
    return;
  }
  const {
    effectiveSpuId,
    effectiveSkuCode,
    effectiveTitle,
    effectiveDesc,
    specsRecord,
    stock,
  } = singleResult.value;

  params.setError("");
  params.setSubmitting(true);
  try {
    const res = await params.createOffer(
      buildWholesaleCreateCommandPayload({
        merchantId,
        spuId: effectiveSpuId,
        skuCode: effectiveSkuCode,
        title: effectiveTitle,
        category: form.category,
        unit: form.unit,
        mixedGroupId: form.mixedGroupId,
        specs: specsRecord,
        stock,
        description: effectiveDesc,
        images: form.images,
        fulfillmentMode: form.fulfillmentMode,
        supplierId: form.supplierId,
        supplierSkuCode: form.supplierSkuCode,
        supplierCostCents: shared.resolvedCostCents,
        tiers: shared.parsedTiers,
        shared,
        publishImmediately: params.publishImmediately,
      }),
    );
    const createdId = extractCreatedOfferId(res, `off_${Date.now()}`);

    params.clearDraft(merchantId);
    if (!isMounted()) return;
    const pair = buildCreatedWholesaleOfferPair({
      merchantId,
      merchantName,
      category: form.category,
      unit: form.unit,
      mixedGroupId: form.mixedGroupId,
      fulfillmentMode: form.fulfillmentMode,
      supplierId: form.supplierId,
      images: form.images,
      createdId,
      effectiveSpuId,
      effectiveSkuCode,
      effectiveTitle,
      effectiveDesc,
      specsRecord,
      rowTiers: shared.parsedTiers,
      moq: shared.moq,
      step: shared.step,
      stock,
      feeCents: shared.feeCents,
      activeMethods: shared.activeMethods,
      effectiveSupplierSku: form.supplierSkuCode.trim(),
      resolvedCostCents: shared.resolvedCostCents,
      baseUnit: shared.baseUnit,
      unitsPerPackage: shared.unitsPerPackage,
      sampleUnitPriceCents: shared.sampleUnitPriceCents,
      maxSampleQty: shared.maxSampleQty,
    });
    params.onItemCreated(pair.product, pair.detail);
    await params.onCompleted(1, false);
  } catch (cause) {
    if (isMounted()) params.setError(params.formatError(cause, "发布批发商品失败"));
  } finally {
    if (isMounted()) params.setSubmitting(false);
  }
}

export interface BatchWholesaleSubmitParams {
  form: WholesaleCreateFormState;
  merchantId: string;
  merchantName: string;
  shared: ValidatedSharedWholesaleFields;
  publishImmediately?: boolean;
  createOfferWithKey: (
    payload: CommandPayloads["wholesale.create"],
    idempotencyKey: string,
  ) => Promise<unknown>;
  formatError: (cause: unknown, fallback: string) => string;
  clearDraft: (merchantId: string) => void;
  setSubmitting: (busy: boolean) => void;
  setError: (message: string) => void;
  onRowSubmitting: (rowId: string) => void;
  onRowSucceeded: (rowId: string, createdOfferId: string) => void;
  onRowFailed: (rowId: string, errorMsg: string) => void;
  onItemCreated: (product: Product, detail: CreatedWholesaleDetail) => void;
  onCompleted: (publishedCount: number, usedBatchMode: boolean) => Promise<void> | void;
  isMounted?: () => boolean;
}

export async function submitBatchWholesaleOffers(
  params: BatchWholesaleSubmitParams,
): Promise<void> {
  const isMounted = params.isMounted ?? (() => true);
  const { form, merchantId, merchantName, shared } = params;
  const pendingRows = form.batchRows.filter((row) => row.status !== "SUCCESS");
  if (pendingRows.length === 0) {
    params.clearDraft(merchantId);
    if (isMounted()) await params.onCompleted(form.batchRows.length, true);
    return;
  }

  const plansResult = validateAndBuildBatchRowPlans({
    batchRows: form.batchRows,
    batchSpecKeys: form.batchSpecKeys,
    title: form.title,
    appendSpecToTitle: form.appendSpecToTitle,
    description: form.description,
    unit: form.unit,
    fulfillmentMode: form.fulfillmentMode,
    supplierSkuCode: form.supplierSkuCode,
    shared,
  });
  if (!plansResult.ok) {
    params.setError(plansResult.error);
    return;
  }

  params.setError("");
  params.setSubmitting(true);
  const effectiveSpuId = form.spuId.trim();
  const alreadySucceededCount = form.batchRows.filter(
    (r) => r.status === "SUCCESS",
  ).length;
  let newlySucceeded = 0;
  let failedCount = 0;

  try {
    for (const plan of plansResult.value) {
      if (!isMounted()) return;
      params.onRowSubmitting(plan.rowId);
      try {
        const res = await params.createOfferWithKey(
          buildWholesaleCreateCommandPayload({
            merchantId,
            spuId: effectiveSpuId,
            skuCode: plan.effectiveSkuCode,
            title: plan.effectiveTitle,
            category: form.category,
            unit: form.unit,
            mixedGroupId: form.mixedGroupId,
            specs: plan.specsRecord,
            stock: plan.stock,
            description: plan.effectiveDesc,
            images: form.images,
            fulfillmentMode: form.fulfillmentMode,
            supplierId: form.supplierId,
            supplierSkuCode: plan.effectiveSupplierSku,
            supplierCostCents: plan.effectiveSupplierCostCents,
            tiers: plan.rowTiers,
            shared,
            publishImmediately: params.publishImmediately,
          }),
          plan.idempotencyKey,
        );
        const createdId = extractCreatedOfferId(
          res,
          `off_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        );
        if (!isMounted()) return;

        const pair = buildCreatedWholesaleOfferPair({
          merchantId,
          merchantName,
          category: form.category,
          unit: form.unit,
          mixedGroupId: form.mixedGroupId,
          fulfillmentMode: form.fulfillmentMode,
          supplierId: form.supplierId,
          images: form.images,
          createdId,
          effectiveSpuId,
          effectiveSkuCode: plan.effectiveSkuCode,
          effectiveTitle: plan.effectiveTitle,
          effectiveDesc: plan.effectiveDesc,
          specsRecord: plan.specsRecord,
          rowTiers: plan.rowTiers,
          moq: shared.moq,
          step: shared.step,
          stock: plan.stock,
          feeCents: shared.feeCents,
          activeMethods: shared.activeMethods,
          effectiveSupplierSku: plan.effectiveSupplierSku,
          resolvedCostCents: plan.effectiveSupplierCostCents,
          baseUnit: shared.baseUnit,
          unitsPerPackage: shared.unitsPerPackage,
          sampleUnitPriceCents: shared.sampleUnitPriceCents,
          maxSampleQty: shared.maxSampleQty,
        });
        params.onItemCreated(pair.product, pair.detail);
        newlySucceeded += 1;
        params.onRowSucceeded(plan.rowId, createdId);
      } catch (rowCause) {
        if (!isMounted()) return;
        failedCount += 1;
        const msg = params.formatError(rowCause, "该规格提交未成功");
        params.onRowFailed(plan.rowId, msg);
      }
    }

    if (!isMounted()) return;
    const totalPublished = alreadySucceededCount + newlySucceeded;
    if (failedCount === 0) {
      params.clearDraft(merchantId);
      await params.onCompleted(totalPublished, true);
    } else {
      params.setError(
        `已发布 ${totalPublished} 个规格，仍有 ${failedCount} 个未通过。修正红框项后可点击底部按钮重试。`,
      );
    }
  } finally {
    if (isMounted()) params.setSubmitting(false);
  }
}
