import { useEffect, useMemo, useReducer, useState } from "react";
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
  buildCreatedWholesaleOfferPair,
  buildWholesaleDraftSnapshot,
  addBatchDimension,
  removeBatchDimension,
  summarizeBatchRows,
  validateAndBuildBatchRowPlans,
  validateSharedWholesaleFields,
  validateSingleWholesaleFields,
} from "./wholesaleCreateModel";
import {
  createInitialWholesaleFormState,
  wholesaleCreateFormReducer,
  type WholesaleCreateFormState,
  type WholesaleScalarField,
} from "./wholesaleCreateFormReducer";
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

  const [form, dispatchForm] = useReducer(
    wholesaleCreateFormReducer,
    {
      initialMode,
      baseCodeSeed,
      defaultMixedGroupId,
      selectableCategories,
      suppliers,
      mixedPolicies,
      seed,
    },
    createInitialWholesaleFormState,
  );
  const {
    publishMode,
    appendSpecToTitle,
    category,
    title,
    spuId,
    skuCode,
    mixedGroupId,
    unit,
    minOrderQty,
    purchaseStep,
    tiers,
    specs,
    batchSpecKeys,
    batchRows,
    fulfillmentMode,
    supplierId,
    supplierSkuCode,
    supplierCostYuan,
    deliveryMethods,
    deliveryFeeYuan,
    initialStock,
    description,
    images,
    userEdited,
  } = form;

  const [showCustomCodes, setShowCustomCodes] = useState(() => Boolean(seed));
  const [newSpecDimInput, setNewSpecDimInput] = useState("");
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // localStorage Draft Auto-Save & Restore Banner
  const [recoverableDraft, setRecoverableDraft] =
    useState<WholesaleSavedDraft | null>(() =>
      seed ? null : readSavedWholesaleDraft(merchantId),
    );

  const setField = <K extends WholesaleScalarField>(
    field: K,
    value: WholesaleCreateFormState[K],
  ) => {
    dispatchForm({ type: "PATCH_FIELDS", patch: { [field]: value } });
  };

  useEffect(() => {
    if (
      !seed &&
      selectableCategories.length > 0 &&
      !selectableCategories.some((item) => item.code === category)
    ) {
      dispatchForm({
        type: "SYNC_CATEGORY",
        category: selectableCategories[0].code,
      });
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
      dispatchForm({
        type: "SYNC_UNIT",
        unit: selectedMixedPolicy.quantityUnit,
      });
    }
  }, [selectedMixedPolicy]);

  // Auto-save draft to localStorage whenever user edits fields
  useEffect(() => {
    if (!form.userEdited || !merchantId) return;
    const timer = window.setTimeout(() => {
      writeSavedWholesaleDraft(
        merchantId,
        buildWholesaleDraftSnapshot({
          savedAt: new Date().toISOString(),
          publishMode: form.publishMode,
          category: form.category,
          title: form.title,
          appendSpecToTitle: form.appendSpecToTitle,
          spuId: form.spuId,
          skuCode: form.skuCode,
          unit: form.unit,
          minOrderQty: form.minOrderQty,
          purchaseStep: form.purchaseStep,
          tiers: form.tiers,
          specs: form.specs,
          batchSpecKeys: form.batchSpecKeys,
          batchRows: form.batchRows,
          mixedGroupId: form.mixedGroupId,
          fulfillmentMode: form.fulfillmentMode,
          supplierId: form.supplierId,
          supplierSkuCode: form.supplierSkuCode,
          supplierCostYuan: form.supplierCostYuan,
          deliveryMethods: form.deliveryMethods,
          deliveryFeeYuan: form.deliveryFeeYuan,
          initialStock: form.initialStock,
          description: form.description,
          images: form.images,
        }),
      );
    }, 350);
    return () => window.clearTimeout(timer);
  }, [form, merchantId]);

  const handleRestoreDraft = async () => {
    if (!recoverableDraft) return;
    const d = recoverableDraft;
    const hasDraftImages = Boolean(d.images?.length);
    dispatchForm({
      type: "APPLY_RESTORED_DRAFT",
      draft: d,
      baseSkuPrefix: `SKU-${baseCodeSeed}`,
      markEdited: !hasDraftImages,
    });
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
      dispatchForm({ type: "FINISH_RESTORE_DRAFT_IMAGES", images: hydrated });
    }
    setRecoverableDraft(null);
  };

  const handleDiscardDraft = () => {
    clearSavedWholesaleDraft(merchantId);
    setRecoverableDraft(null);
  };

  const dirty = Boolean(
    userEdited ||
      (!seed && title.trim()) ||
      (!seed && images.length > 0) ||
      batchRows.some((r) => r.status === "SUCCESS" || r.status === "FAILED"),
  );

  const handleFulfillmentModeChange = (nextMode: FulfillmentMode) => {
    const firstActive = suppliers.find((s) => s.state === "ACTIVE");
    dispatchForm({
      type: "SET_FULFILLMENT_MODE",
      mode: nextMode,
      firstActiveSupplierId: firstActive?.id,
    });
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
      dispatchForm({ type: "APPEND_IMAGES", items: uploaded });
    } catch (cause) {
      setError(formatMerchantError(cause, "商品图片上传失败"));
    } finally {
      setUploading(false);
    }
  };

  const setPrimaryImage = (id: string) => {
    dispatchForm({ type: "SET_PRIMARY_IMAGE", id });
  };

  const removeImage = (id: string) => {
    dispatchForm({ type: "REMOVE_IMAGE", id });
  };

  const toggleDelivery = (method: DeliveryMethod) => {
    dispatchForm({ type: "TOGGLE_DELIVERY", method });
  };

  const addTier = () => {
    dispatchForm({ type: "ADD_TIER" });
  };

  // Batch Matrix Row Helpers
  const addBatchSpecDimension = () => {
    const result = addBatchDimension(batchSpecKeys, batchRows, newSpecDimInput);
    if (result.status === "EMPTY") return;
    if (result.status === "ERROR") {
      setError(result.error);
      return;
    }
    setError("");
    dispatchForm({
      type: "SET_BATCH_MATRIX",
      batchSpecKeys: result.nextKeys,
      batchRows: result.nextRows,
    });
    setNewSpecDimInput("");
  };

  const removeBatchSpecDimension = (dimKey: string) => {
    const result = removeBatchDimension(batchSpecKeys, batchRows, dimKey);
    if (!result.changed) return;
    dispatchForm({
      type: "SET_BATCH_MATRIX",
      batchSpecKeys: result.nextKeys,
      batchRows: result.nextRows,
    });
  };

  const updateBatchRow = (
    rowId: string,
    updater: (row: BatchSkuRow) => Partial<BatchSkuRow>,
  ) => {
    dispatchForm({ type: "UPDATE_BATCH_ROW", rowId, updater });
  };

  const handleAddEmptyBatchRow = () => {
    dispatchForm({
      type: "ADD_EMPTY_BATCH_ROW",
      baseSkuPrefix: `SKU-${baseCodeSeed}`,
    });
  };

  const handleCopyPreviousBatchRow = (sourceIndex?: number) => {
    dispatchForm({
      type: "COPY_BATCH_ROW",
      baseSkuPrefix: `SKU-${baseCodeSeed}`,
      sourceIndex,
    });
  };

  const handleRemoveBatchRow = (rowId: string) => {
    dispatchForm({ type: "REMOVE_BATCH_ROW", rowId });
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
        dispatchForm({ type: "MARK_BATCH_ROW_SUBMITTING", rowId: plan.rowId });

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
          dispatchForm({
            type: "MARK_BATCH_ROW_SUCCEEDED",
            rowId: plan.rowId,
            createdOfferId: createdId,
          });
        } catch (rowCause) {
          failedCount += 1;
          const msg = formatMerchantError(rowCause, "该规格提交未成功");
          dispatchForm({
            type: "MARK_BATCH_ROW_FAILED",
            rowId: plan.rowId,
            errorMsg: msg,
          });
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
              setError("");
              setField("publishMode", "SINGLE");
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
              setError("");
              setField("publishMode", "BATCH");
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
            onSupplierIdChange={(val) => setField("supplierId", val)}
            onSupplierSkuCodeChange={(val) => setField("supplierSkuCode", val)}
            onSupplierCostYuanChange={(val) => setField("supplierCostYuan", val)}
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
              onChange={(e) => setField("title", e.target.value)}
              placeholder="例如：加厚五层瓦楞快递打包纸箱"
              aria-label="批发商品标题"
            />
          </label>
          {publishMode === "BATCH" && (
            <label className="merchant-check-chip supplier-field-span-2">
              <input
                type="checkbox"
                checked={appendSpecToTitle}
                onChange={(e) => setField("appendSpecToTitle", e.target.checked)}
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
              onChange={(e) => setField("category", e.target.value)}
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
              onChange={(e) => setField("unit", e.target.value)}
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
                  onClick={() => setField("unit", pill)}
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
                onChange={(e) => setField("minOrderQty", e.target.value)}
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
                onChange={(e) => setField("purchaseStep", e.target.value)}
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
                  onChange={(e) => setField("initialStock", e.target.value)}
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
                onChange={(e) => setField("deliveryFeeYuan", e.target.value)}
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
              onChange={(e) => setField("mixedGroupId", e.target.value)}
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
                    onChange={(e) => setField("spuId", e.target.value)}
                    placeholder="同款多规格共用款号"
                    aria-label="SPU编码"
                  />
                </label>
                {publishMode === "SINGLE" && (
                  <label className="supplier-form-field">
                    <span>店内规格货号</span>
                    <input
                      value={skuCode}
                      onChange={(e) => setField("skuCode", e.target.value)}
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
                        onChange={(e) =>
                          dispatchForm({
                            type: "UPDATE_TIER",
                            index,
                            patch: { threshold: e.target.value },
                          })
                        }
                      />
                    </label>
                  )}
                  <label className="quote-tier-input">
                    <small>¥</small>
                    <input
                      value={tier.unitPrice}
                      inputMode="decimal"
                      aria-label={`新建第${index + 1}档单价`}
                      onChange={(e) =>
                        dispatchForm({
                          type: "UPDATE_TIER",
                          index,
                          patch: { unitPrice: e.target.value },
                        })
                      }
                    />
                    {disc && <em className="tier-discount-tag">{disc}</em>}
                  </label>
                  <button
                    type="button"
                    className="quote-tier-delete"
                    disabled={index === 0}
                    aria-label={`移除第${index + 1}档`}
                    onClick={() => dispatchForm({ type: "REMOVE_TIER", index })}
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
                    onChange={(e) =>
                      dispatchForm({
                        type: "UPDATE_SPEC",
                        index: idx,
                        patch: { key: e.target.value },
                      })
                    }
                    placeholder="规格名（如：容量 / 尺码）"
                    aria-label={`规格名${idx + 1}`}
                  />
                  <input
                    value={pair.value}
                    onChange={(e) =>
                      dispatchForm({
                        type: "UPDATE_SPEC",
                        index: idx,
                        patch: { value: e.target.value },
                      })
                    }
                    placeholder="规格值（如：500ml / 特硬五层）"
                    aria-label={`规格值${idx + 1}`}
                  />
                  <button
                    type="button"
                    className="quote-tier-delete"
                    onClick={() =>
                      dispatchForm({ type: "REMOVE_SPEC", index: idx })
                    }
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
                onClick={() => dispatchForm({ type: "ADD_SPEC" })}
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
              onChange={(e) => setField("description", e.target.value)}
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
