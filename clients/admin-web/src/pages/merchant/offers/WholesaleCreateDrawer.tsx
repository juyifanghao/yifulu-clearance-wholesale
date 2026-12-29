import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Form, Segmented, Space } from "antd";
import type {
  MerchantMixedPolicy,
  MerchantWholesaleDetail,
} from "../../../queries/merchantQueries";
import type {
  CategoryOption,
  Product,
  SupplierItem,
} from "../../../types";
import type { GalleryImageItem } from "../ProductGalleryUploader";
import { OfferDrawer } from "./OfferDrawer";
import {
  WholesaleBasicInfoSection,
  type WholesaleAntdFormValues,
} from "./WholesaleBasicInfoSection";
import {
  WholesaleDeliveryAndMediaSection,
  WholesaleFulfillmentSection,
} from "./WholesaleFulfillmentAndMediaSection";
import { WholesalePricingAndSpecsSection } from "./WholesalePricingAndSpecsSection";
import {
  formatMixedPolicySummary,
  type BatchSkuRow,
  type PublishMode,
  type WholesaleCloneSeed,
} from "./offerHelpers";
import { useWholesaleCreateSubmit } from "./useWholesaleCreateSubmit";
import { useWholesaleDraftAndGallery } from "./useWholesaleDraftAndGallery";
import {
  assembleWholesaleFormState,
  buildWholesaleInitialFormValues,
  buildWholesaleRestoredFormPatch,
} from "./wholesaleCreateFormAdapter";
import { createInitialWholesaleFormState } from "./wholesaleCreateFormReducer";
import { summarizeBatchRows } from "./wholesaleCreateModel";

export type { WholesaleAntdFormValues } from "./WholesaleBasicInfoSection";

export interface WholesaleCreateDrawerProps {
  liveUserId?: string;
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
  isSelfOperated?: boolean;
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
  liveUserId,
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
  isSelfOperated = false,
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

  const baseCodeSeed = useMemo(() => Date.now().toString(36).toUpperCase(), []);
  const baseSkuPrefix = `SKU-${baseCodeSeed}`;

  const initialState = useMemo(
    () =>
      createInitialWholesaleFormState({
        initialMode,
        baseCodeSeed,
        defaultMixedGroupId,
        selectableCategories,
        suppliers,
        mixedPolicies,
        seed,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [formInstance] = Form.useForm<WholesaleAntdFormValues>();
  const [images, setImages] = useState<GalleryImageItem[]>(
    () => initialState.images,
  );
  const [batchSpecKeys, setBatchSpecKeys] = useState<string[]>(
    () => initialState.batchSpecKeys,
  );
  const [batchRows, setBatchRows] = useState<BatchSkuRow[]>(
    () => initialState.batchRows,
  );
  const [userEdited, setUserEdited] = useState(false);
  const [draftRevision, setDraftRevision] = useState(0);
  const [showCustomCodes, setShowCustomCodes] = useState(Boolean(seed));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const submittingRef = useRef(false);

  const watchedPublishMode =
    Form.useWatch("publishMode", formInstance) ?? initialState.publishMode;
  const watchedCategory =
    Form.useWatch("category", formInstance) ?? initialState.category;
  const watchedMixedGroupId =
    Form.useWatch("mixedGroupId", formInstance) ?? initialState.mixedGroupId;
  const watchedUnit = Form.useWatch("unit", formInstance) ?? initialState.unit;
  const watchedTiers =
    Form.useWatch("tiers", formInstance) ?? initialState.tiers;
  const watchedFulfillmentMode =
    Form.useWatch("fulfillmentMode", formInstance) ??
    initialState.fulfillmentMode;
  const watchedSupplierId =
    Form.useWatch("supplierId", formInstance) ?? initialState.supplierId;
  const watchedSupplierSkuCode =
    Form.useWatch("supplierSkuCode", formInstance) ??
    initialState.supplierSkuCode;
  const watchedSupplierCostYuan =
    Form.useWatch("supplierCostYuan", formInstance) ??
    initialState.supplierCostYuan;
  const watchedSpuId =
    Form.useWatch("spuId", formInstance) ?? initialState.spuId;
  const watchedSkuCode =
    Form.useWatch("skuCode", formInstance) ?? initialState.skuCode;

  useEffect(() => {
    if (
      !seed &&
      selectableCategories.length > 0 &&
      !selectableCategories.some((item) => item.code === watchedCategory)
    ) {
      formInstance.setFieldsValue({ category: selectableCategories[0].code });
    }
  }, [formInstance, seed, selectableCategories, watchedCategory]);

  const selectedMixedPolicy = useMemo(
    () => mixedPolicies.find((p) => p.id === watchedMixedGroupId) ?? null,
    [mixedPolicies, watchedMixedGroupId],
  );

  useEffect(() => {
    if (
      selectedMixedPolicy?.thresholdType === "QUANTITY" &&
      selectedMixedPolicy.quantityUnit &&
      watchedUnit !== selectedMixedPolicy.quantityUnit
    ) {
      formInstance.setFieldsValue({ unit: selectedMixedPolicy.quantityUnit });
    }
  }, [formInstance, selectedMixedPolicy, watchedUnit]);

  const assembleFormState = () =>
    assembleWholesaleFormState({
      vals: formInstance.getFieldsValue(
        true,
      ) as Partial<WholesaleAntdFormValues>,
      initialState,
      batchSpecKeys,
      batchRows,
      images,
      userEdited,
    });

  const {
    uploading,
    recoverableDraft,
    mountedRef,
    uploadingRef,
    handleRestoreDraft,
    handleDiscardDraft,
    addFiles,
    handleRemoveImage,
    handleSetPrimaryImage,
    handoffEvidenceUrls,
  } = useWholesaleDraftAndGallery({
    liveUserId,
    merchantId,
    seed,
    baseSkuPrefix,
    images,
    userEdited,
    draftRevision,
    batchSpecKeys,
    batchRows,
    watchedPublishMode,
    watchedCategory,
    watchedMixedGroupId,
    watchedUnit,
    watchedTiers,
    watchedFulfillmentMode,
    submittingRef,
    setImages,
    setUserEdited,
    setDraftRevision,
    setBatchSpecKeys,
    setBatchRows,
    setError,
    assembleFormState,
    applyRestoredFormFields: (restored) =>
      formInstance.setFieldsValue(buildWholesaleRestoredFormPatch(restored)),
  });

  const { createOfferPending, submitSingle, submitBatch } =
    useWholesaleCreateSubmit({
      liveUserId,
      merchantId,
      merchantName,
      canCreate,
      isSelfOperated,
      selectedMixedPolicy,
      mountedRef,
      uploadingRef,
      submittingRef,
      setSubmitting,
      setError,
      setBatchRows,
      assembleFormState,
      onItemCreated: (product, detail) => {
        handoffEvidenceUrls();
        onBatchItemCreated(product, detail);
      },
      onCompleted,
    });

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

  const {
    succeededCount: succeededBatchCount,
    failedCount: failedBatchCount,
    pendingCount: pendingBatchCount,
  } = summarizeBatchRows(batchRows);

  const basePriceNum = Number.parseFloat(watchedTiers?.[0]?.unitPrice ?? "0");
  const isBusy = submitting || uploading || createOfferPending;
  const isDirty =
    userEdited &&
    (watchedPublishMode === "SINGLE" || pendingBatchCount > 0);

  const markDirty = () => {
    setUserEdited(true);
    setDraftRevision((prev) => prev + 1);
    setError("");
  };

  return (
    <OfferDrawer
      open
      size="large"
      title={seed ? `发布同款新规格 · 款号 ${watchedSpuId}` : "发布批发商品"}
      dirty={isDirty}
      busy={isBusy}
      error={error}
      onClose={onClose}
      footer={({ requestClose }) => (
        <div className="flex items-center justify-end gap-2">
          <Button disabled={isBusy} onClick={requestClose}>
            {succeededBatchCount > 0 ? "完成并关闭" : "取消"}
          </Button>
          {watchedPublishMode === "SINGLE" ? (
            <Button
              type="primary"
              disabled={!canCreate || uploading}
              loading={submitting || createOfferPending}
              onClick={() => void submitSingle()}
            >
              {isSelfOperated ? "确认发布并直接上架" : "确认发布并送审"}
            </Button>
          ) : (
            <Button
              type="primary"
              disabled={!canCreate || uploading || pendingBatchCount === 0}
              loading={submitting}
              onClick={() => void submitBatch()}
            >
              {failedBatchCount > 0
                ? `重试失败项 (${pendingBatchCount})`
                : isSelfOperated
                  ? `批量发布 ${pendingBatchCount} 个规格并直接上架`
                  : `批量发布 ${pendingBatchCount} 个规格并送审`}
            </Button>
          )}
        </div>
      )}
    >
      <div className="space-y-4">
        {recoverableDraft && (
          <Alert
            type="info"
            showIcon
            role="region"
            aria-label="未提交草稿提示"
            title={`检测到未提交的批发商品草稿${
              recoverableDraft.title ? `「${recoverableDraft.title}」` : ""
            }`}
            action={
              <Space size={6}>
                <Button size="small" onClick={handleDiscardDraft}>
                  清空草稿
                </Button>
                <Button
                  size="small"
                  type="primary"
                  onClick={() => void handleRestoreDraft()}
                >
                  恢复未提交草稿
                </Button>
              </Space>
            }
          />
        )}

        <Form<WholesaleAntdFormValues>
          form={formInstance}
          layout="vertical"
          initialValues={buildWholesaleInitialFormValues(initialState)}
          onValuesChange={markDirty}
        >
          <Form.Item name="publishMode" label="发布模式">
            <Segmented<PublishMode>
              block
              aria-label="发布模式切换"
              disabled={isBusy}
              options={[
                {
                  label: "单规格发布",
                  value: "SINGLE",
                  disabled: succeededBatchCount > 0,
                },
                {
                  label: "多规格批量发布（同款矩阵）",
                  value: "BATCH",
                },
              ]}
            />
          </Form.Item>

          <WholesaleFulfillmentSection
            fulfillmentMode={watchedFulfillmentMode}
            supplierId={watchedSupplierId}
            supplierSkuCode={watchedSupplierSkuCode}
            supplierCostYuan={watchedSupplierCostYuan}
            suppliers={suppliers}
            onModeChange={(nextMode) => {
              markDirty();
              const firstActive = suppliers.find((s) => s.state === "ACTIVE");
              const patch: Partial<WholesaleAntdFormValues> = {
                fulfillmentMode: nextMode,
              };
              if (nextMode === "SUPPLIER_DROPSHIP") {
                patch.deliveryMethods = ["SHIP"];
                if (!watchedSupplierId && firstActive?.id) {
                  patch.supplierId = firstActive.id;
                }
              }
              formInstance.setFieldsValue(patch);
            }}
            onSupplierIdChange={(val) => {
              markDirty();
              formInstance.setFieldsValue({ supplierId: val });
            }}
            onSupplierSkuCodeChange={(val) => {
              markDirty();
              formInstance.setFieldsValue({ supplierSkuCode: val });
            }}
            onSupplierCostYuanChange={(val) => {
              markDirty();
              formInstance.setFieldsValue({ supplierCostYuan: val });
            }}
          />

          <WholesaleBasicInfoSection
            publishMode={watchedPublishMode}
            unit={watchedUnit}
            spuId={watchedSpuId}
            skuCode={watchedSkuCode}
            selectableCategories={selectableCategories}
            lockedQuantityUnit={lockedQuantityUnit}
            enabledMixedPolicyOptions={enabledMixedPolicyOptions}
            showCustomCodes={showCustomCodes}
            succeededBatchCount={succeededBatchCount}
            onSelectUnit={(nextUnit) => {
              markDirty();
              formInstance.setFieldsValue({ unit: nextUnit });
            }}
            onOpenMixedSettings={onOpenMixedSettings}
            onToggleCustomCodes={() => setShowCustomCodes((prev) => !prev)}
          />

          <WholesalePricingAndSpecsSection
            formInstance={formInstance}
            publishMode={watchedPublishMode}
            tiers={watchedTiers}
            unit={watchedUnit}
            basePriceNum={basePriceNum}
            batchSpecKeys={batchSpecKeys}
            batchRows={batchRows}
            fulfillmentMode={watchedFulfillmentMode}
            defaultSupplierSkuCode={watchedSupplierSkuCode}
            defaultSupplierCostYuan={watchedSupplierCostYuan}
            baseSkuPrefix={baseSkuPrefix}
            submitting={submitting}
            succeededBatchCount={succeededBatchCount}
            failedBatchCount={failedBatchCount}
            onChangeMatrix={(nextKeys, nextRows) => {
              markDirty();
              setBatchSpecKeys(nextKeys);
              setBatchRows(nextRows);
            }}
            onChangeRows={(nextRows) => {
              markDirty();
              setBatchRows(nextRows);
            }}
            onError={setError}
          />

          <WholesaleDeliveryAndMediaSection
            fulfillmentMode={watchedFulfillmentMode}
            images={images}
            uploading={uploading}
            onAddFiles={addFiles}
            onSetPrimary={handleSetPrimaryImage}
            onRemove={handleRemoveImage}
          />
        </Form>
      </div>
    </OfferDrawer>
  );
}
