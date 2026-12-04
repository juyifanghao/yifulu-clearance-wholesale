import { useEffect, useMemo, useState } from "react";
import { Icon, formatCategory } from "../../../components/ui";
import { api } from "../../../services/api";
import type {
  CategoryOption,
  DeliveryMethod,
  FulfillmentMode,
  Product,
  SupplierItem,
} from "../../../types";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import { ProductGalleryUploader, type GalleryImageItem } from "../ProductGalleryUploader";
import { fetchAuthorizedEvidenceUrl, formatMerchantError, uploadProductImage } from "../merchantApi";
import { createWholesaleOffer, createWholesaleOfferWithKey, type MerchantMixedPolicy, type MerchantWholesaleDetail } from "../api/merchantWholesaleApi";
import { SupplierDrawer } from "../shared";
import {
  type PublishMode,
  type WholesaleCloneSeed,
  type BatchSkuRow,
  type WholesaleSavedDraft,
  WHOLESALE_UNIT_PILLS,
  readSavedWholesaleDraft,
  writeSavedWholesaleDraft,
  clearSavedWholesaleDraft,
  formatDiscountTag,
  formatMixedPolicySummary,
} from "./offerHelpers";
import {
  MAX_BATCH_SPEC_DIMENSIONS,
  addBatchDimension,
  appendEmptyBatchRow,
  buildCreatedWholesaleOfferPair,
  buildWholesaleDraftSnapshot,
  createInitialBatchRows,
  duplicateBatchRow,
  markBatchRowFailed,
  markBatchRowSubmitting,
  markBatchRowSucceeded,
  patchBatchRow,
  removeBatchDimension,
  removeBatchRowById,
  restoreBatchRowsFromDraft,
  summarizeBatchRows,
  validateAndBuildBatchRowPlans,
  validateSharedWholesaleFields,
  validateSingleWholesaleFields,
} from "./wholesaleCreateModel";
import { WholesaleVariantEditor } from "./WholesaleVariantEditor";

export function WholesaleCreateDrawer({
  merchantId,
  merchantName,
  categoryOptions,
  approvedCategories,
  suppliers,
  mixedPolicies,
  seed,
  initialMode = "SINGLE",
  defaultMixedGroupId = "",
  canCreate,
  onOpenMixedSettings,
  onClose,
  onBatchItemCreated,
  onCompleted,
}: {
  merchantId: string;
  merchantName: string;
  categoryOptions: CategoryOption[];
  approvedCategories: string[];
  suppliers: SupplierItem[];
  mixedPolicies: MerchantMixedPolicy[];
  seed?: WholesaleCloneSeed;
  initialMode?: PublishMode;
  defaultMixedGroupId?: string;
  canCreate: boolean;
  onOpenMixedSettings: () => void;
  onClose: () => void;
  onBatchItemCreated: (
    product: Product,
    detail: MerchantWholesaleDetail,
  ) => void;
  onCompleted: (
    publishedCount: number,
    usedBatchMode: boolean,
  ) => Promise<void> | void;
}) {
  const selectableCategories = useMemo(() => {
    if (!approvedCategories.length) return categoryOptions;
    const matched = categoryOptions.filter((item) =>
      approvedCategories.includes(item.code),
    );
    return matched.length > 0 ? matched : categoryOptions;
  }, [categoryOptions, approvedCategories]);

  const baseCodeSeed = useMemo(
    () => Date.now().toString(36).toUpperCase(),
    [],
  );

  const [publishMode, setPublishMode] = useState<PublishMode>(initialMode);
  const [appendSpecToTitle, setAppendSpecToTitle] = useState(true);
  const [category, setCategory] = useState(
    () => seed?.category || selectableCategories[0]?.code || "GENERAL",
  );
  const [title, setTitle] = useState(() => seed?.title ?? "");
  const [spuId, setSpuId] = useState(
    () => seed?.spuId || `SPU-${baseCodeSeed}`,
  );
  const [skuCode, setSkuCode] = useState(() => `SKU-${baseCodeSeed}`);
  const [showCustomCodes, setShowCustomCodes] = useState(() => Boolean(seed));
  const [mixedGroupId, setMixedGroupId] = useState(
    () => seed?.mixedGroupId || defaultMixedGroupId || "",
  );
  const [unit, setUnit] = useState(() => {
    const preselectedPolicy = mixedPolicies.find(
      (p) => p.id === (seed?.mixedGroupId || defaultMixedGroupId),
    );
    if (
      preselectedPolicy?.thresholdType === "QUANTITY" &&
      preselectedPolicy.quantityUnit
    ) {
      return preselectedPolicy.quantityUnit;
    }
    return seed?.unit ?? "箱";
  });
  const [minOrderQty, setMinOrderQty] = useState(() =>
    String(seed?.minOrderQty ?? 10),
  );
  const [purchaseStep, setPurchaseStep] = useState(() =>
    String(seed?.purchaseStep ?? 5),
  );
  const [tiers, setTiers] = useState<
    Array<{ threshold: string; unitPrice: string }>
  >(() =>
    seed?.tiers?.length
      ? seed.tiers.map((t, idx) => ({
          threshold: idx === 0 ? "1" : String(t.threshold),
          unitPrice: String(t.unitPrice),
        }))
      : [
          { threshold: "1", unitPrice: "32.00" },
          { threshold: "50", unitPrice: "28.50" },
        ],
  );
  const [specs, setSpecs] = useState<Array<{ key: string; value: string }>>(() =>
    seed?.specKeys && seed.specKeys.length > 0
      ? seed.specKeys.map((key) => ({ key, value: "" }))
      : [{ key: seed ? "规格" : "", value: "" }],
  );

  // Batch Variant Matrix state
  const [batchSpecKeys, setBatchSpecKeys] = useState<string[]>(() =>
    seed?.specKeys && seed.specKeys.length > 0
      ? seed.specKeys.slice(0, MAX_BATCH_SPEC_DIMENSIONS)
      : ["规格"],
  );
  const [newSpecDimInput, setNewSpecDimInput] = useState("");
  const [batchRows, setBatchRows] = useState<BatchSkuRow[]>(() => {
    const keys =
      seed?.specKeys && seed.specKeys.length > 0
        ? seed.specKeys.slice(0, MAX_BATCH_SPEC_DIMENSIONS)
        : ["规格"];
    return createInitialBatchRows(`SKU-${baseCodeSeed}`, keys);
  });

  const [fulfillmentMode, setFulfillmentMode] = useState<FulfillmentMode>(
    () => seed?.fulfillmentMode ?? "COMPANY_WAREHOUSE",
  );
  const [supplierId, setSupplierId] = useState(
    () =>
      seed?.supplierId ||
      suppliers.find((s) => s.state === "ACTIVE")?.id ||
      "",
  );
  const [supplierSkuCode, setSupplierSkuCode] = useState(
    () => seed?.supplierSkuCode ?? "",
  );
  const [supplierCostYuan, setSupplierCostYuan] = useState(
    () => seed?.supplierCostYuan ?? "",
  );
  const [deliveryMethods, setDeliveryMethods] = useState<Set<DeliveryMethod>>(
    () => {
      if (seed?.fulfillmentMode === "SUPPLIER_DROPSHIP") {
        return new Set(["SHIP"]);
      }
      return new Set(seed?.deliveryMethods ?? ["SHIP", "PICKUP"]);
    },
  );
  const [deliveryFeeYuan, setDeliveryFeeYuan] = useState(
    () => seed?.deliveryFeeYuan ?? "15",
  );
  const [initialStock, setInitialStock] = useState("200");
  const [description, setDescription] = useState(() => seed?.description ?? "");
  const [images, setImages] = useState<GalleryImageItem[]>(
    () => seed?.images ?? [],
  );
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // localStorage Draft Auto-Save & Restore Banner
  const [recoverableDraft, setRecoverableDraft] =
    useState<WholesaleSavedDraft | null>(() =>
      seed ? null : readSavedWholesaleDraft(merchantId),
    );
  const [userEdited, setUserEdited] = useState(false);

  useEffect(() => {
    if (
      !seed &&
      selectableCategories.length > 0 &&
      !selectableCategories.some((item) => item.code === category)
    ) {
      setCategory(selectableCategories[0].code);
    }
  }, [selectableCategories, category, seed]);

  // Keep unit synced when a QUANTITY MixedBatchPolicy is selected
  const selectedMixedPolicy = useMemo(
    () => mixedPolicies.find((p) => p.id === mixedGroupId) ?? null,
    [mixedPolicies, mixedGroupId],
  );

  useEffect(() => {
    if (
      selectedMixedPolicy?.thresholdType === "QUANTITY" &&
      selectedMixedPolicy.quantityUnit
    ) {
      setUnit(selectedMixedPolicy.quantityUnit);
    }
  }, [selectedMixedPolicy]);

  // Auto-save draft to localStorage whenever user edits fields
  useEffect(() => {
    if (!userEdited || !merchantId) return;
    const timer = window.setTimeout(() => {
      writeSavedWholesaleDraft(
        merchantId,
        buildWholesaleDraftSnapshot({
          savedAt: new Date().toISOString(),
          publishMode,
          category,
          title,
          appendSpecToTitle,
          spuId,
          skuCode,
          unit,
          minOrderQty,
          purchaseStep,
          tiers,
          specs,
          batchSpecKeys,
          batchRows,
          mixedGroupId,
          fulfillmentMode,
          supplierId,
          supplierSkuCode,
          supplierCostYuan,
          deliveryMethods,
          deliveryFeeYuan,
          initialStock,
          description,
          images,
        }),
      );
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    userEdited,
    merchantId,
    publishMode,
    category,
    title,
    appendSpecToTitle,
    spuId,
    skuCode,
    unit,
    minOrderQty,
    purchaseStep,
    tiers,
    specs,
    batchSpecKeys,
    batchRows,
    mixedGroupId,
    fulfillmentMode,
    supplierId,
    supplierSkuCode,
    supplierCostYuan,
    deliveryMethods,
    deliveryFeeYuan,
    initialStock,
    description,
    images,
  ]);

  const handleRestoreDraft = async () => {
    if (!recoverableDraft) return;
    const d = recoverableDraft;
    setPublishMode(d.publishMode || "SINGLE");
    if (d.category) setCategory(d.category);
    setTitle(d.title ?? "");
    setAppendSpecToTitle(d.appendSpecToTitle !== false);
    if (d.spuId) setSpuId(d.spuId);
    if (d.skuCode) setSkuCode(d.skuCode);
    if (d.unit) setUnit(d.unit);
    if (d.minOrderQty) setMinOrderQty(d.minOrderQty);
    if (d.purchaseStep) setPurchaseStep(d.purchaseStep);
    if (d.tiers?.length) setTiers(d.tiers);
    if (d.specs?.length) setSpecs(d.specs);
    const restoredSpecKeys = d.batchSpecKeys?.length
      ? d.batchSpecKeys.slice(0, MAX_BATCH_SPEC_DIMENSIONS)
      : ["规格"];
    if (d.batchSpecKeys?.length) setBatchSpecKeys(restoredSpecKeys);
    if (d.batchRows?.length) {
      setBatchRows(
        restoreBatchRowsFromDraft(
          d.batchRows,
          restoredSpecKeys,
          `SKU-${baseCodeSeed}`,
        ),
      );
    }
    setMixedGroupId(d.mixedGroupId ?? "");
    setFulfillmentMode(d.fulfillmentMode ?? "COMPANY_WAREHOUSE");
    setSupplierId(d.supplierId ?? "");
    setSupplierSkuCode(d.supplierSkuCode ?? "");
    setSupplierCostYuan(d.supplierCostYuan ?? "");
    setDeliveryMethods(
      new Set(d.deliveryMethods?.length ? d.deliveryMethods : ["SHIP"]),
    );
    setDeliveryFeeYuan(d.deliveryFeeYuan ?? "15");
    setInitialStock(d.initialStock ?? "200");
    setDescription(d.description ?? "");
    if (d.images?.length) {
      const hydrated: GalleryImageItem[] = await Promise.all(
        d.images.map(async (item) => {
          const url = api.isLive()
            ? await fetchAuthorizedEvidenceUrl(item.id)
            : null;
          return {
            id: item.id,
            name: item.name,
            previewUrl: url ?? undefined,
          };
        }),
      );
      setImages(hydrated);
    }
    setRecoverableDraft(null);
    setUserEdited(true);
  };

  const handleDiscardDraft = () => {
    clearSavedWholesaleDraft(merchantId);
    setRecoverableDraft(null);
  };

  const markEdited = () => {
    if (!userEdited) setUserEdited(true);
  };

  const dirty = Boolean(
    userEdited ||
      (!seed && title.trim()) ||
      (!seed && images.length > 0) ||
      batchRows.some((r) => r.status === "SUCCESS" || r.status === "FAILED"),
  );

  const handleFulfillmentModeChange = (nextMode: FulfillmentMode) => {
    markEdited();
    setFulfillmentMode(nextMode);
    if (nextMode === "SUPPLIER_DROPSHIP") {
      setDeliveryMethods(new Set(["SHIP"]));
      if (!supplierId) {
        const firstActive = suppliers.find((s) => s.state === "ACTIVE");
        if (firstActive) setSupplierId(firstActive.id);
      }
    }
  };

  const addFiles = async (files: File[]) => {
    if (images.length + files.length > 8) {
      setError("最多可上传 8 张商品实拍图");
      return;
    }
    setError("");
    setUploading(true);
    try {
      const uploaded: GalleryImageItem[] = [];
      for (const file of files) {
        const evidenceId = api.isLive()
          ? await uploadProductImage(file)
          : `mock_img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        uploaded.push({
          id: evidenceId,
          name: file.name,
          previewUrl: URL.createObjectURL(file),
        });
      }
      markEdited();
      setImages((prev) => [...prev, ...uploaded]);
    } catch (cause) {
      setError(formatMerchantError(cause, "商品图片上传失败"));
    } finally {
      setUploading(false);
    }
  };

  const setPrimaryImage = (id: string) => {
    markEdited();
    setImages((prev) => {
      const hit = prev.find((img) => img.id === id);
      if (!hit) return prev;
      return [hit, ...prev.filter((img) => img.id !== id)];
    });
  };

  const removeImage = (id: string) => {
    markEdited();
    setImages((prev) => prev.filter((item) => item.id !== id));
  };

  const toggleDelivery = (method: DeliveryMethod) => {
    if (fulfillmentMode === "SUPPLIER_DROPSHIP" && method === "PICKUP") return;
    markEdited();
    setDeliveryMethods((prev) => {
      const next = new Set(prev);
      if (next.has(method)) next.delete(method);
      else next.add(method);
      return next;
    });
  };

  const addTier = () => {
    markEdited();
    setTiers((prev) => {
      const last = prev[prev.length - 1];
      const nextThreshold = Math.max(10, (Number(last?.threshold) || 1) * 2);
      const nextPrice = Math.max(
        0.01,
        Number(((Number(last?.unitPrice) || 10) * 0.95).toFixed(2)),
      );
      return [
        ...prev,
        { threshold: String(nextThreshold), unitPrice: nextPrice.toFixed(2) },
      ];
    });
  };

  // Batch Matrix Row Helpers
  const addBatchSpecDimension = () => {
    const result = addBatchDimension(batchSpecKeys, batchRows, newSpecDimInput);
    if (result.status === "EMPTY") return;
    if (result.status === "ERROR") {
      setError(result.error);
      return;
    }
    markEdited();
    setError("");
    setBatchSpecKeys(result.nextKeys);
    setBatchRows(result.nextRows);
    setNewSpecDimInput("");
  };

  const removeBatchSpecDimension = (dimKey: string) => {
    const result = removeBatchDimension(batchSpecKeys, batchRows, dimKey);
    if (!result.changed) return;
    markEdited();
    setBatchSpecKeys(result.nextKeys);
    setBatchRows(result.nextRows);
  };

  const updateBatchRow = (
    rowId: string,
    updater: (row: BatchSkuRow) => Partial<BatchSkuRow>,
  ) => {
    markEdited();
    setBatchRows((prev) => patchBatchRow(prev, rowId, updater));
  };

  const handleAddEmptyBatchRow = () => {
    markEdited();
    setBatchRows((prev) =>
      appendEmptyBatchRow(prev, `SKU-${baseCodeSeed}`, batchSpecKeys),
    );
  };

  const handleCopyPreviousBatchRow = (sourceIndex?: number) => {
    markEdited();
    setBatchRows((prev) =>
      duplicateBatchRow(
        prev,
        `SKU-${baseCodeSeed}`,
        batchSpecKeys,
        sourceIndex,
      ),
    );
  };

  const handleRemoveBatchRow = (rowId: string) => {
    markEdited();
    setBatchRows((prev) => removeBatchRowById(prev, rowId));
  };

  const basePriceNum = Number.parseFloat(tiers[0]?.unitPrice ?? "0");

  const validateSharedFields = () => {
    const result = validateSharedWholesaleFields({
      canCreate,
      category,
      title,
      spuId,
      unit,
      selectedMixedPolicy,
      minOrderQty,
      purchaseStep,
      deliveryFeeYuan,
      fulfillmentMode,
      supplierId,
      supplierCostYuan,
      deliveryMethods,
      imageCount: images.length,
      tiers,
    });
    if (!result.ok) {
      setError(result.error);
      return null;
    }
    return result.value;
  };

  const submitSingle = async () => {
    const shared = validateSharedFields();
    if (!shared) return;
    const singleResult = validateSingleWholesaleFields({
      spuId,
      skuCode,
      title,
      unit,
      description,
      initialStock,
      specs,
      moq: shared.moq,
    });
    if (!singleResult.ok) {
      setError(singleResult.error);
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

    setError("");
    setSubmitting(true);
    try {
      let createdId = `off_${Date.now()}`;
      if (api.isLive()) {
        const res = await createWholesaleOffer({
          merchantId,
          spuId: effectiveSpuId,
          skuCode: effectiveSkuCode,
          title: effectiveTitle,
          category,
          unit: unit.trim(),
          minOrderQty: shared.moq,
          purchaseStep: shared.step,
          tiers: shared.parsedTiers.map((t) => ({
            threshold: t.threshold,
            unitPriceCents: t.unitPriceCents,
          })),
          mixedGroupId: mixedGroupId.trim(),
          specs: specsRecord,
          deliveryMethods: shared.activeMethods,
          deliveryFeeCents: shared.feeCents,
          stock,
          description: effectiveDesc,
          images: images.map((img) => img.id),
          fulfillmentMode,
          supplierId:
            fulfillmentMode === "SUPPLIER_DROPSHIP" ? supplierId.trim() : "",
          supplierSkuCode:
            fulfillmentMode === "SUPPLIER_DROPSHIP"
              ? supplierSkuCode.trim()
              : "",
          supplierCostCents: shared.resolvedCostCents,
        });
        if (res && typeof (res as { id?: string }).id === "string") {
          createdId = (res as { id: string }).id;
        }
      }

      const pair = buildCreatedWholesaleOfferPair({
        merchantId,
        merchantName,
        category,
        unit,
        mixedGroupId,
        fulfillmentMode,
        supplierId,
        images,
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
        effectiveSupplierSku: supplierSkuCode.trim(),
        resolvedCostCents: shared.resolvedCostCents,
      });
      onBatchItemCreated(pair.product, pair.detail);
      clearSavedWholesaleDraft(merchantId);
      await onCompleted(1, false);
    } catch (cause) {
      setError(formatMerchantError(cause, "发布批发商品失败"));
    } finally {
      setSubmitting(false);
    }
  };

  const submitBatch = async () => {
    const shared = validateSharedFields();
    if (!shared) return;

    const pendingRows = batchRows.filter((row) => row.status !== "SUCCESS");
    if (pendingRows.length === 0) {
      clearSavedWholesaleDraft(merchantId);
      await onCompleted(batchRows.length, true);
      return;
    }

    // Pre-validate every pending row before firing network calls
    const plansResult = validateAndBuildBatchRowPlans({
      batchRows,
      batchSpecKeys,
      title,
      appendSpecToTitle,
      description,
      unit,
      supplierSkuCode,
      shared,
    });
    if (!plansResult.ok) {
      setError(plansResult.error);
      return;
    }

    setError("");
    setSubmitting(true);
    const effectiveSpuId = spuId.trim();
    const alreadySucceededCount = batchRows.filter(
      (r) => r.status === "SUCCESS",
    ).length;
    let newlySucceeded = 0;
    let failedCount = 0;

    try {
      for (const plan of plansResult.value) {
        setBatchRows((prev) => markBatchRowSubmitting(prev, plan.rowId));

        try {
          let createdId = `off_${Date.now()}_${Math.random()
            .toString(36)
            .slice(2, 6)}`;
          if (api.isLive()) {
            const res = await createWholesaleOfferWithKey(
              {
                merchantId,
                spuId: effectiveSpuId,
                skuCode: plan.effectiveSkuCode,
                title: plan.effectiveTitle,
                category,
                unit: unit.trim(),
                minOrderQty: shared.moq,
                purchaseStep: shared.step,
                tiers: plan.rowTiers.map((t) => ({
                  threshold: t.threshold,
                  unitPriceCents: t.unitPriceCents,
                })),
                mixedGroupId: mixedGroupId.trim(),
                specs: plan.specsRecord,
                deliveryMethods: shared.activeMethods,
                deliveryFeeCents: shared.feeCents,
                stock: plan.stock,
                description: plan.effectiveDesc,
                images: images.map((img) => img.id),
                fulfillmentMode,
                supplierId:
                  fulfillmentMode === "SUPPLIER_DROPSHIP"
                    ? supplierId.trim()
                    : "",
                supplierSkuCode:
                  fulfillmentMode === "SUPPLIER_DROPSHIP"
                    ? plan.effectiveSupplierSku
                    : "",
                supplierCostCents: shared.resolvedCostCents,
              },
              plan.idempotencyKey,
            );
            if (res && typeof (res as { id?: string }).id === "string") {
              createdId = (res as { id: string }).id;
            }
          }

          const pair = buildCreatedWholesaleOfferPair({
            merchantId,
            merchantName,
            category,
            unit,
            mixedGroupId,
            fulfillmentMode,
            supplierId,
            images,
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
            resolvedCostCents: shared.resolvedCostCents,
          });
          onBatchItemCreated(pair.product, pair.detail);
          newlySucceeded += 1;
          setBatchRows((prev) =>
            markBatchRowSucceeded(prev, plan.rowId, createdId),
          );
        } catch (rowCause) {
          failedCount += 1;
          const msg = formatMerchantError(rowCause, "该规格提交未成功");
          setBatchRows((prev) => markBatchRowFailed(prev, plan.rowId, msg));
        }
      }

      const totalPublished = alreadySucceededCount + newlySucceeded;
      if (failedCount === 0) {
        clearSavedWholesaleDraft(merchantId);
        await onCompleted(totalPublished, true);
      } else {
        setError(
          `已发布 ${totalPublished} 个规格，仍有 ${failedCount} 个未通过。修正红框项后可点击底部按钮重试。`,
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const {
    succeededCount: succeededBatchCount,
    failedCount: failedBatchCount,
    pendingCount: pendingBatchCount,
  } = summarizeBatchRows(batchRows);

  return (
    <SupplierDrawer
      title={seed ? "发布同款新规格" : "发布批发商品"}
      subtitle={seed ? `款号 ${spuId}` : undefined}
      dirty={dirty}
      busy={submitting || uploading}
      onClose={onClose}
      className="quote-editor-drawer wholesale-create-drawer"
    >
      <div className="quote-editor-scroll">
        {recoverableDraft && (
          <div className="wholesale-draft-banner" role="region" aria-label="未提交草稿提示">
            <div>
              <Icon name="clock" size={16} />
              <span>
                检测到未提交的批发商品草稿
                {recoverableDraft.title
                  ? `「${recoverableDraft.title}」`
                  : ""}
              </span>
            </div>
            <div className="wholesale-draft-actions">
              <button
                type="button"
                className="supplier-outline-button supplier-btn-xs"
                onClick={handleDiscardDraft}
              >
                清空草稿
              </button>
              <button
                type="button"
                className="supplier-primary-button supplier-btn-xs"
                onClick={() => void handleRestoreDraft()}
              >
                恢复未提交草稿
              </button>
            </div>
          </div>
        )}

        <div className="wholesale-mode-switch" role="tablist" aria-label="发布模式切换">
          <button
            type="button"
            role="tab"
            aria-selected={publishMode === "SINGLE"}
            disabled={submitting || succeededBatchCount > 0}
            className={publishMode === "SINGLE" ? "is-active" : ""}
            onClick={() => {
              markEdited();
              setError("");
              setPublishMode("SINGLE");
            }}
          >
            单规格发布
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={publishMode === "BATCH"}
            disabled={submitting}
            className={publishMode === "BATCH" ? "is-active" : ""}
            onClick={() => {
              markEdited();
              setError("");
              setPublishMode("BATCH");
            }}
          >
            多规格批量发布（同款矩阵）
          </button>
        </div>

        <div className="quote-editor-section">
          <FulfillmentModeFields
            mode={fulfillmentMode}
            supplierId={supplierId}
            supplierSkuCode={supplierSkuCode}
            supplierCostYuan={supplierCostYuan}
            suppliers={suppliers}
            onModeChange={handleFulfillmentModeChange}
            onSupplierIdChange={(val) => {
              markEdited();
              setSupplierId(val);
            }}
            onSupplierSkuCodeChange={(val) => {
              markEdited();
              setSupplierSkuCode(val);
            }}
            onSupplierCostYuanChange={(val) => {
              markEdited();
              setSupplierCostYuan(val);
            }}
          />
        </div>

        <div className="quote-editor-section quote-field-grid">
          <label className="supplier-form-field supplier-field-span-2">
            <span>
              {publishMode === "BATCH" ? "同款商品标题前缀" : "商品标题"}{" "}
              <em>*</em>
            </span>
            <input
              value={title}
              onChange={(e) => {
                markEdited();
                setTitle(e.target.value);
              }}
              placeholder="例如：加厚五层瓦楞快递打包纸箱"
              aria-label="批发商品标题"
            />
          </label>
          {publishMode === "BATCH" && (
            <label className="merchant-check-chip supplier-field-span-2">
              <input
                type="checkbox"
                checked={appendSpecToTitle}
                onChange={(e) => {
                  markEdited();
                  setAppendSpecToTitle(e.target.checked);
                }}
              />
              <span>自动在标题后拼接各行规格值（便于采购商检索区分）</span>
            </label>
          )}
          <label className="supplier-form-field">
            <span>
              商品分类 <em>*</em>
            </span>
            <select
              value={category}
              onChange={(e) => {
                markEdited();
                setCategory(e.target.value);
              }}
              aria-label="批发商品分类"
            >
              {selectableCategories.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name || formatCategory(item.code)}
                </option>
              ))}
            </select>
          </label>
          <div className="supplier-form-field">
            <span>
              计价单位 <em>*</em>
            </span>
            <input
              value={unit}
              readOnly={
                selectedMixedPolicy?.thresholdType === "QUANTITY" &&
                Boolean(selectedMixedPolicy.quantityUnit)
              }
              onChange={(e) => {
                markEdited();
                setUnit(e.target.value);
              }}
              placeholder="如：箱、件、包"
              aria-label="计价单位"
            />
            <div className="quick-pill-bar">
              {WHOLESALE_UNIT_PILLS.map((pill) => (
                <button
                  type="button"
                  key={pill}
                  disabled={
                    selectedMixedPolicy?.thresholdType === "QUANTITY" &&
                    Boolean(selectedMixedPolicy.quantityUnit) &&
                    selectedMixedPolicy.quantityUnit !== pill
                  }
                  className={`quick-pill ${unit === pill ? "is-active" : ""}`}
                  onClick={() => {
                    markEdited();
                    setUnit(pill);
                  }}
                >
                  {pill}
                </button>
              ))}
            </div>
          </div>
          <label className="supplier-form-field">
            <span>
              最小起批量 <em>*</em>
            </span>
            <div className="supplier-suffix-input">
              <input
                value={minOrderQty}
                inputMode="numeric"
                onChange={(e) => {
                  markEdited();
                  setMinOrderQty(e.target.value);
                }}
                aria-label="最小起订量"
              />
              <i>{unit || "件"}</i>
            </div>
          </label>
          <label className="supplier-form-field">
            <span>
              加购步长 <em>*</em>
            </span>
            <div className="supplier-suffix-input">
              <input
                value={purchaseStep}
                inputMode="numeric"
                onChange={(e) => {
                  markEdited();
                  setPurchaseStep(e.target.value);
                }}
                aria-label="加购步长"
              />
              <i>{unit || "件"}</i>
            </div>
          </label>
          {publishMode === "SINGLE" && (
            <label className="supplier-form-field">
              <span>
                初始可售库存 <em>*</em>
              </span>
              <div className="supplier-suffix-input">
                <input
                  value={initialStock}
                  inputMode="numeric"
                  onChange={(e) => {
                    markEdited();
                    setInitialStock(e.target.value);
                  }}
                  aria-label="初始库存"
                />
                <i>{unit || "件"}</i>
              </div>
            </label>
          )}
          <label className="supplier-form-field">
            <span>
              单笔运费（元） <em>*</em>
            </span>
            <div className="supplier-prefix-input">
              <i>¥</i>
              <input
                value={deliveryFeeYuan}
                inputMode="decimal"
                onChange={(e) => {
                  markEdited();
                  setDeliveryFeeYuan(e.target.value);
                }}
                aria-label="单笔运费"
              />
            </div>
          </label>

          <div className="supplier-form-field supplier-field-span-2">
            <div className="mixed-select-label-row">
              <span>同店混批规则组（选填）</span>
              <button
                type="button"
                className="link-action-btn"
                onClick={onOpenMixedSettings}
              >
                管理混批规则
              </button>
            </div>
            <select
              value={mixedGroupId}
              onChange={(e) => {
                markEdited();
                setMixedGroupId(e.target.value);
              }}
              aria-label="同店混批规则组"
            >
              <option value="">不参与混批（按单款最小起批量独立校验）</option>
              {mixedPolicies
                .filter((p) => p.enabled)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {formatMixedPolicySummary(p)}
                  </option>
                ))}
            </select>
          </div>

          <div className="supplier-field-span-2">
            <button
              type="button"
              className="optional-toggle-btn"
              onClick={() => setShowCustomCodes((prev) => !prev)}
            >
              <span>
                {publishMode === "BATCH"
                  ? `同款共用款号（${spuId}）`
                  : `款号与店内货号（自动生成 ${skuCode}）`}
              </span>
              <Icon name="chevron" size={14} />
            </button>
            {showCustomCodes && (
              <div className="quote-field-grid mt-10">
                <label className="supplier-form-field">
                  <span>同款款号</span>
                  <input
                    value={spuId}
                    readOnly={succeededBatchCount > 0}
                    onChange={(e) => {
                      markEdited();
                      setSpuId(e.target.value);
                    }}
                    placeholder="同款多规格共用款号"
                    aria-label="SPU编码"
                  />
                </label>
                {publishMode === "SINGLE" && (
                  <label className="supplier-form-field">
                    <span>店内规格货号</span>
                    <input
                      value={skuCode}
                      onChange={(e) => {
                        markEdited();
                        setSkuCode(e.target.value);
                      }}
                      placeholder="店内唯一的规格货号"
                      aria-label="SKU编码"
                    />
                  </label>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>
              {publishMode === "BATCH" ? "默认阶梯批发价设置" : "阶梯批发价设置"}
            </b>
            <small>
              {publishMode === "BATCH"
                ? "各规格默认继承此阶梯价，也可在下表中单独覆盖首档价"
                : "设置多档批发折扣，鼓励采购商整箱大批量拿货"}
            </small>
          </div>
          <div className="quote-tier-editor">
            <div className="quote-tier-row is-head">
              <span>起批档位（{unit || "件"}）</span>
              <span>含税单价（元/{unit || "件"}）</span>
              <span />
            </div>
            {tiers.map((tier, index) => {
              const disc =
                index > 0
                  ? formatDiscountTag(
                      basePriceNum,
                      Number.parseFloat(tier.unitPrice),
                    )
                  : "";
              return (
                <div className="quote-tier-row" key={index}>
                  {index === 0 ? (
                    <span className="quote-tier-base-badge">基准批发价</span>
                  ) : (
                    <label className="quote-tier-input">
                      <small>满</small>
                      <input
                        value={tier.threshold}
                        inputMode="numeric"
                        aria-label={`新建第${index + 1}档数量`}
                        onChange={(e) => {
                          markEdited();
                          setTiers((prev) =>
                            prev.map((row, idx) =>
                              idx === index
                                ? { ...row, threshold: e.target.value }
                                : row,
                            ),
                          );
                        }}
                      />
                    </label>
                  )}
                  <label className="quote-tier-input">
                    <small>¥</small>
                    <input
                      value={tier.unitPrice}
                      inputMode="decimal"
                      aria-label={`新建第${index + 1}档单价`}
                      onChange={(e) => {
                        markEdited();
                        setTiers((prev) =>
                          prev.map((row, idx) =>
                            idx === index
                              ? { ...row, unitPrice: e.target.value }
                              : row,
                          ),
                        );
                      }}
                    />
                    {disc && <em className="tier-discount-tag">{disc}</em>}
                  </label>
                  <button
                    type="button"
                    className="quote-tier-delete"
                    disabled={index === 0}
                    aria-label={`移除第${index + 1}档`}
                    onClick={() => {
                      markEdited();
                      setTiers((prev) => prev.filter((_, idx) => idx !== index));
                    }}
                  >
                    <Icon name="close" size={15} />
                  </button>
                </div>
              );
            })}
          </div>
          <button
            type="button"
            className="quote-add-tier"
            disabled={tiers.length >= 30}
            onClick={addTier}
          >
            <Icon name="plus" size={15} />
            添加阶梯价档位
          </button>
        </div>

        {publishMode === "SINGLE" ? (
          <div className="quote-editor-section">
            <div className="quote-tier-heading">
              <b>规格参数（选填，最多 10 项）</b>
              <small>同款不同规格在买家端详情页自动聚合展示</small>
            </div>
            <div className="merchant-kv-list">
              {specs.map((pair, idx) => (
                <div className="merchant-kv-row" key={idx}>
                  <input
                    value={pair.key}
                    onChange={(e) => {
                      markEdited();
                      setSpecs((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, key: e.target.value } : item,
                        ),
                      );
                    }}
                    placeholder="规格名（如：容量 / 尺码）"
                    aria-label={`规格名${idx + 1}`}
                  />
                  <input
                    value={pair.value}
                    onChange={(e) => {
                      markEdited();
                      setSpecs((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, value: e.target.value } : item,
                        ),
                      );
                    }}
                    placeholder="规格值（如：500ml / 特硬五层）"
                    aria-label={`规格值${idx + 1}`}
                  />
                  <button
                    type="button"
                    className="quote-tier-delete"
                    onClick={() => {
                      markEdited();
                      setSpecs((prev) =>
                        prev.length === 1
                          ? [{ key: "", value: "" }]
                          : prev.filter((_, i) => i !== idx),
                      );
                    }}
                    aria-label={`删除规格${idx + 1}`}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              ))}
            </div>
            {specs.length < 10 && (
              <button
                type="button"
                className="quote-add-tier"
                onClick={() => {
                  markEdited();
                  setSpecs((prev) => [...prev, { key: "", value: "" }]);
                }}
              >
                <Icon name="plus" size={15} />
                添加规格属性
              </button>
            )}
          </div>
        ) : (
          <WholesaleVariantEditor
            batchSpecKeys={batchSpecKeys}
            batchRows={batchRows}
            newSpecDimInput={newSpecDimInput}
            defaultBasePriceYuan={tiers[0]?.unitPrice ?? ""}
            unit={unit}
            fulfillmentMode={fulfillmentMode}
            defaultSupplierSkuCode={supplierSkuCode}
            submitting={submitting}
            succeededBatchCount={succeededBatchCount}
            failedBatchCount={failedBatchCount}
            onNewSpecDimInputChange={setNewSpecDimInput}
            onAddDimension={addBatchSpecDimension}
            onRemoveDimension={removeBatchSpecDimension}
            onUpdateRow={updateBatchRow}
            onAddEmptyRow={handleAddEmptyBatchRow}
            onCopyRow={handleCopyPreviousBatchRow}
            onRemoveRow={handleRemoveBatchRow}
          />
        )}

        <div className="quote-editor-section">
          <div className="quote-tier-heading">
            <b>配送方式与商品图</b>
          </div>
          <div className="merchant-check-group">
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                checked={deliveryMethods.has("SHIP")}
                onChange={() => toggleDelivery("SHIP")}
              />
              <span>快递物流发货</span>
            </label>
            <label
              className={`merchant-check-chip ${
                fulfillmentMode === "SUPPLIER_DROPSHIP" ? "is-disabled" : ""
              }`}
            >
              <input
                type="checkbox"
                disabled={fulfillmentMode === "SUPPLIER_DROPSHIP"}
                checked={
                  fulfillmentMode !== "SUPPLIER_DROPSHIP" &&
                  deliveryMethods.has("PICKUP")
                }
                onChange={() => toggleDelivery("PICKUP")}
              />
              <span>支持到店自提</span>
            </label>
          </div>

          <ProductGalleryUploader
            images={images}
            uploading={uploading}
            onAddFiles={addFiles}
            onSetPrimary={setPrimaryImage}
            onRemove={removeImage}
          />

          <label className="supplier-form-field">
            <span>采购说明（选填）</span>
            <textarea
              className="merchant-textarea"
              rows={2}
              value={description}
              onChange={(e) => {
                markEdited();
                setDescription(e.target.value);
              }}
              placeholder="如整箱装箱数、发货截单时效与开票说明"
              aria-label="商品详情描述"
            />
          </label>
        </div>

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>
      <div className="supplier-drawer-footer">
        <button
          type="button"
          className="supplier-outline-button"
          disabled={submitting || uploading}
          onClick={onClose}
        >
          {succeededBatchCount > 0 ? "完成并关闭" : "取消"}
        </button>
        {publishMode === "SINGLE" ? (
          <button
            type="button"
            className="supplier-primary-button"
            disabled={!canCreate || uploading || submitting}
            onClick={() => void submitSingle()}
          >
            {submitting ? "提交中…" : "确认发布并送审"}
          </button>
        ) : (
          <button
            type="button"
            className="supplier-primary-button"
            disabled={
              !canCreate ||
              uploading ||
              submitting ||
              pendingBatchCount === 0
            }
            onClick={() => void submitBatch()}
          >
            {submitting
              ? "提交中…"
              : failedBatchCount > 0
                ? `重试失败项 (${pendingBatchCount})`
                : `批量发布 ${pendingBatchCount} 个规格并送审`}
          </button>
        )}
      </div>
    </SupplierDrawer>
  );
}
