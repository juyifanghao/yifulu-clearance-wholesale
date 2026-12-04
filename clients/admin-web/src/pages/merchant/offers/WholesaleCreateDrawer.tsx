import { useEffect, useMemo, useReducer, useState } from "react";
import { Icon } from "../../../components/ui";
import { api } from "../../../services/api";
import type {
  CategoryOption,
  FulfillmentMode,
  Product,
  SupplierItem,
} from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import {
  fetchAuthorizedEvidenceUrl,
  formatMerchantError,
  uploadProductImage,
} from "../merchantApi";
import {
  createWholesaleOffer,
  createWholesaleOfferWithKey,
  type MerchantMixedPolicy,
  type MerchantWholesaleDetail,
} from "../api/merchantWholesaleApi";
import { SupplierDrawer } from "../shared";
import {
  clearSavedWholesaleDraft,
  formatMixedPolicySummary,
  readSavedWholesaleDraft,
  writeSavedWholesaleDraft,
  type PublishMode,
  type WholesaleCloneSeed,
  type WholesaleSavedDraft,
} from "./offerHelpers";
import {
  buildWholesaleDraftSnapshot,
  summarizeBatchRows,
  validateSharedWholesaleFields,
  type ValidatedSharedWholesaleFields,
} from "./wholesaleCreateModel";
import {
  createInitialWholesaleFormState,
  wholesaleCreateFormReducer,
  type WholesaleCreateFormState,
  type WholesaleScalarField,
} from "./wholesaleCreateFormReducer";
import { WholesaleBasicInfoSection } from "./WholesaleBasicInfoSection";
import { WholesaleDeliveryMediaSection } from "./WholesaleDeliveryMediaSection";
import { WholesaleModeFulfillmentSection } from "./WholesaleModeFulfillmentSection";
import { WholesalePricingSpecsSection } from "./WholesalePricingSpecsSection";
import { WholesaleVariantEditor } from "./WholesaleVariantEditor";
import {
  hydrateWholesaleDraftImages,
  submitBatchWholesaleOffers,
  submitSingleWholesaleOffer,
} from "./wholesaleCreateSubmit";

export interface WholesaleCreateDrawerProps {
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
}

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
}: WholesaleCreateDrawerProps) {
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
  const baseSkuPrefix = `SKU-${baseCodeSeed}`;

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

  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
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
      !selectableCategories.some((item) => item.code === form.category)
    ) {
      dispatchForm({
        type: "SYNC_CATEGORY",
        category: selectableCategories[0].code,
      });
    }
  }, [selectableCategories, form.category, seed]);

  const selectedMixedPolicy = useMemo(
    () => mixedPolicies.find((p) => p.id === form.mixedGroupId) ?? null,
    [mixedPolicies, form.mixedGroupId],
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

  useEffect(() => {
    if (!form.userEdited || !merchantId) return;
    const timer = window.setTimeout(() => {
      writeSavedWholesaleDraft(
        merchantId,
        buildWholesaleDraftSnapshot({
          savedAt: new Date().toISOString(),
          ...form,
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
      baseSkuPrefix,
      markEdited: !hasDraftImages,
    });
    if (d.images?.length) {
      const hydrated = await hydrateWholesaleDraftImages(
        d.images,
        api.isLive(),
        fetchAuthorizedEvidenceUrl,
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
    form.userEdited ||
      (!seed && form.title.trim()) ||
      (!seed && form.images.length > 0) ||
      form.batchRows.some((r) => r.status === "SUCCESS" || r.status === "FAILED"),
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
    if (form.images.length + files.length > 8) {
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

  const enabledMixedPolicyOptions = useMemo(
    () =>
      mixedPolicies
        .filter((p) => p.enabled)
        .map((p) => ({ id: p.id, summary: formatMixedPolicySummary(p) })),
    [mixedPolicies],
  );
  const lockedQuantityUnit =
    selectedMixedPolicy?.thresholdType === "QUANTITY" &&
    selectedMixedPolicy.quantityUnit
      ? selectedMixedPolicy.quantityUnit
      : null;

  const validateSharedFields = () => {
    const result = validateSharedWholesaleFields({
      canCreate,
      selectedMixedPolicy,
      imageCount: form.images.length,
      ...form,
    });
    if (!result.ok) {
      setError(result.error);
      return null;
    }
    return result.value;
  };

  const buildSubmitBase = (shared: ValidatedSharedWholesaleFields) => ({
    form,
    merchantId,
    merchantName,
    shared,
    isLive: api.isLive(),
    formatError: formatMerchantError,
    clearDraft: clearSavedWholesaleDraft,
    setSubmitting,
    setError,
    onItemCreated: onBatchItemCreated,
    onCompleted,
  });

  const submitSingle = async () => {
    const shared = validateSharedFields();
    if (!shared) return;
    await submitSingleWholesaleOffer({
      ...buildSubmitBase(shared),
      createOffer: createWholesaleOffer,
    });
  };

  const submitBatch = async () => {
    const shared = validateSharedFields();
    if (!shared) return;
    await submitBatchWholesaleOffers({
      ...buildSubmitBase(shared),
      createOfferWithKey: createWholesaleOfferWithKey,
      onRowSubmitting: (rowId) =>
        dispatchForm({ type: "MARK_BATCH_ROW_SUBMITTING", rowId }),
      onRowSucceeded: (rowId, createdOfferId) =>
        dispatchForm({ type: "MARK_BATCH_ROW_SUCCEEDED", rowId, createdOfferId }),
      onRowFailed: (rowId, errorMsg) =>
        dispatchForm({ type: "MARK_BATCH_ROW_FAILED", rowId, errorMsg }),
    });
  };

  const {
    succeededCount: succeededBatchCount,
    failedCount: failedBatchCount,
    pendingCount: pendingBatchCount,
  } = summarizeBatchRows(form.batchRows);

  return (
    <SupplierDrawer
      title={seed ? "发布同款新规格" : "发布批发商品"}
      subtitle={seed ? `款号 ${form.spuId}` : undefined}
      dirty={dirty}
      busy={submitting || uploading}
      onClose={onClose}
      className="quote-editor-drawer wholesale-create-drawer"
    >
      <div className="quote-editor-scroll">
        <WholesaleModeFulfillmentSection
          recoverableDraft={recoverableDraft}
          form={form}
          suppliers={suppliers}
          submitting={submitting}
          succeededBatchCount={succeededBatchCount}
          onDiscardDraft={handleDiscardDraft}
          onRestoreDraft={handleRestoreDraft}
          onPublishModeChange={(mode) => {
            setError("");
            setField("publishMode", mode);
          }}
          onFulfillmentModeChange={handleFulfillmentModeChange}
          onFieldChange={setField}
        />

        <WholesaleBasicInfoSection
          form={form}
          selectableCategories={selectableCategories}
          enabledMixedPolicyOptions={enabledMixedPolicyOptions}
          lockedQuantityUnit={lockedQuantityUnit}
          succeededBatchCount={succeededBatchCount}
          defaultExpandCustomCodes={Boolean(seed)}
          onFieldChange={setField}
          onOpenMixedSettings={onOpenMixedSettings}
        />

        <WholesalePricingSpecsSection form={form} dispatch={dispatchForm} />

        {form.publishMode === "BATCH" && (
          <WholesaleVariantEditor
            form={form}
            baseSkuPrefix={baseSkuPrefix}
            submitting={submitting}
            succeededBatchCount={succeededBatchCount}
            failedBatchCount={failedBatchCount}
            dispatch={dispatchForm}
            onError={setError}
          />
        )}

        <WholesaleDeliveryMediaSection
          form={form}
          uploading={uploading}
          onAddFiles={addFiles}
          onRemoveImage={(id) => dispatchForm({ type: "REMOVE_IMAGE", id })}
          dispatch={dispatchForm}
        />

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
        {form.publishMode === "SINGLE" ? (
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
