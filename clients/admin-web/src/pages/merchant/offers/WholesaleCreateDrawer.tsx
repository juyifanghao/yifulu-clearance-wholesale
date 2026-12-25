import { useEffect, useMemo, useRef, useState } from "react";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  Segmented,
  Select,
  Space,
  Tag,
} from "antd";
import {
  UNIT_MAX_LENGTH,
  saveRecentCustomUnit,
} from "../../../domain/unitDictionary";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import {
  fetchAuthorizedMerchantEvidenceUrl,
  formatMerchantClientError,
  merchantQueryKeys,
  uploadMerchantProductEvidence,
  useCreateWholesaleOfferMutation,
  type MerchantMixedPolicy,
  type MerchantWholesaleDetail,
} from "../../../queries/merchantQueries";
import { api } from "../../../services/api";
import { httpClient } from "../../../services/httpClient";
import type {
  CategoryOption,
  DeliveryMethod,
  FulfillmentMode,
  Product,
  SupplierItem,
} from "../../../types";
import { formatCategory } from "../../../utils/format";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import {
  ProductGalleryUploader,
  type GalleryImageItem,
} from "../ProductGalleryUploader";
import { UnitFieldAssist } from "../shared/UnitFieldAssist";
import { OfferDrawer } from "./OfferDrawer";
import {
  WHOLESALE_CODE_MAX_LENGTH,
  WHOLESALE_DESCRIPTION_MAX_LENGTH,
  WHOLESALE_SPEC_NAME_MAX_LENGTH,
  WHOLESALE_SPEC_VALUE_MAX_LENGTH,
  WHOLESALE_TITLE_MAX_LENGTH,
  WHOLESALE_UNIT_PILLS,
  clearSavedWholesaleDraft,
  formatDiscountTag,
  formatMixedPolicySummary,
  readSavedWholesaleDraft,
  writeSavedWholesaleDraft,
  type BatchSkuRow,
  type PublishMode,
  type WholesaleCloneSeed,
  type WholesaleSavedDraft,
} from "./offerHelpers";
import { WholesaleVariantEditor } from "./WholesaleVariantEditor";
import {
  buildNextWholesaleTierDraft,
  buildRestoredWholesaleFormState,
  createInitialWholesaleFormState,
  type WholesaleCreateFormState,
} from "./wholesaleCreateFormReducer";
import {
  buildWholesaleDraftSnapshot,
  markBatchRowFailed,
  markBatchRowSubmitting,
  markBatchRowSucceeded,
  summarizeBatchRows,
  validateSharedWholesaleFields,
  type SpecPairInput,
  type TierDraftInput,
  type ValidatedSharedWholesaleFields,
} from "./wholesaleCreateModel";
import {
  createOwnedBlobUrlRegistry,
  hydrateWholesaleDraftImages,
  submitBatchWholesaleOffers,
  submitSingleWholesaleOffer,
  uploadWholesaleGalleryFiles,
} from "./wholesaleCreateSubmit";

interface WholesaleAntdFormValues {
  publishMode: PublishMode;
  appendSpecToTitle: boolean;
  category: string;
  title: string;
  spuId: string;
  skuCode: string;
  mixedGroupId: string;
  unit: string;
  baseUnit: string;
  unitsPerPackage: string;
  sampleUnitPriceYuan: string;
  maxSampleQty: string;
  minOrderQty: string;
  purchaseStep: string;
  tiers: TierDraftInput[];
  specs: SpecPairInput[];
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostYuan: string;
  deliveryMethods: DeliveryMethod[];
  deliveryFeeYuan: string;
  initialStock: string;
  description: string;
}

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
  const queryClient = useAppQueryClient();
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
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [recoverableDraft, setRecoverableDraft] =
    useState<WholesaleSavedDraft | null>(() =>
      seed ? null : readSavedWholesaleDraft(merchantId, liveUserId),
    );

  const mountedRef = useRef(true);
  const blobUrlsRef = useRef(createOwnedBlobUrlRegistry());
  const restoreEpochRef = useRef(0);
  const submittingRef = useRef(false);
  const uploadingRef = useRef(false);

  const createOfferMutation = useCreateWholesaleOfferMutation(
    liveUserId,
    merchantId,
  );

  useEffect(() => {
    mountedRef.current = true;
    const registry = blobUrlsRef.current;
    return () => {
      mountedRef.current = false;
      restoreEpochRef.current += 1;
      registry.revokeAll();
    };
  }, []);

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

  const assembleFormState = (): WholesaleCreateFormState => {
    const vals = formInstance.getFieldsValue(true) as Partial<WholesaleAntdFormValues>;
    const fm = vals.fulfillmentMode ?? initialState.fulfillmentMode;
    const rawMethods = vals.deliveryMethods ?? Array.from(initialState.deliveryMethods);
    const methodSet: Set<DeliveryMethod> =
      fm === "SUPPLIER_DROPSHIP"
        ? new Set(["SHIP"])
        : new Set(
            rawMethods.filter(
              (m): m is DeliveryMethod => m === "SHIP" || m === "PICKUP",
            ),
          );
    return {
      publishMode: vals.publishMode ?? initialState.publishMode,
      appendSpecToTitle: vals.appendSpecToTitle ?? initialState.appendSpecToTitle,
      category: vals.category ?? initialState.category,
      title: vals.title ?? "",
      spuId: vals.spuId ?? initialState.spuId,
      skuCode: vals.skuCode ?? initialState.skuCode,
      mixedGroupId: vals.mixedGroupId ?? "",
      unit: vals.unit ?? initialState.unit,
      baseUnit: vals.baseUnit ?? "",
      unitsPerPackage:
        vals.unitsPerPackage == null ? "" : String(vals.unitsPerPackage),
      sampleUnitPriceYuan:
        vals.sampleUnitPriceYuan == null
          ? ""
          : String(vals.sampleUnitPriceYuan),
      maxSampleQty:
        vals.maxSampleQty == null ? "" : String(vals.maxSampleQty),
      minOrderQty: String(vals.minOrderQty ?? initialState.minOrderQty),
      purchaseStep: String(vals.purchaseStep ?? initialState.purchaseStep),
      tiers: vals.tiers?.length ? vals.tiers : initialState.tiers,
      specs: vals.specs?.length ? vals.specs : [{ key: "", value: "" }],
      batchSpecKeys,
      batchRows,
      fulfillmentMode: fm,
      supplierId: vals.supplierId ?? "",
      supplierSkuCode: vals.supplierSkuCode ?? "",
      supplierCostYuan: vals.supplierCostYuan ?? "",
      deliveryMethods: methodSet,
      deliveryFeeYuan: String(vals.deliveryFeeYuan ?? initialState.deliveryFeeYuan),
      initialStock: String(vals.initialStock ?? initialState.initialStock),
      description: vals.description ?? "",
      images,
      userEdited,
    };
  };

  useEffect(() => {
    if (seed) {
      setRecoverableDraft(null);
      return;
    }
    setRecoverableDraft(readSavedWholesaleDraft(merchantId, liveUserId));
  }, [merchantId, liveUserId, seed]);

  useEffect(() => {
    if (!userEdited || !merchantId || !liveUserId) return;
    const timer = window.setTimeout(() => {
      const current = assembleFormState();
      writeSavedWholesaleDraft(
        merchantId,
        buildWholesaleDraftSnapshot({
          savedAt: new Date().toISOString(),
          ...current,
        }),
        liveUserId,
      );
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    userEdited,
    draftRevision,
    merchantId,
    liveUserId,
    images,
    batchSpecKeys,
    batchRows,
    watchedPublishMode,
    watchedCategory,
    watchedMixedGroupId,
    watchedUnit,
    watchedTiers,
    watchedFulfillmentMode,
  ]);

  const handleRestoreDraft = async () => {
    if (!recoverableDraft) return;
    const restoreEpoch = ++restoreEpochRef.current;
    const d = recoverableDraft;
    let hydrated: GalleryImageItem[] = [];
    if (d.images?.length) {
      hydrated = await hydrateWholesaleDraftImages(
        d.images,
        fetchAuthorizedMerchantEvidenceUrl,
      );
      if (!mountedRef.current || restoreEpochRef.current !== restoreEpoch) {
        return;
      }
    }
    const restored = buildRestoredWholesaleFormState(
      assembleFormState(),
      d,
      baseSkuPrefix,
      hydrated,
    );
    formInstance.setFieldsValue({
      publishMode: restored.publishMode,
      appendSpecToTitle: restored.appendSpecToTitle,
      category: restored.category,
      title: restored.title,
      spuId: restored.spuId,
      skuCode: restored.skuCode,
      mixedGroupId: restored.mixedGroupId,
      unit: restored.unit,
      baseUnit: restored.baseUnit,
      unitsPerPackage: restored.unitsPerPackage,
      sampleUnitPriceYuan: restored.sampleUnitPriceYuan,
      maxSampleQty: restored.maxSampleQty,
      minOrderQty: restored.minOrderQty,
      purchaseStep: restored.purchaseStep,
      tiers: restored.tiers,
      specs: restored.specs,
      fulfillmentMode: restored.fulfillmentMode,
      supplierId: restored.supplierId,
      supplierSkuCode: restored.supplierSkuCode,
      supplierCostYuan: restored.supplierCostYuan,
      deliveryMethods: Array.from(restored.deliveryMethods),
      deliveryFeeYuan: restored.deliveryFeeYuan,
      initialStock: restored.initialStock,
      description: restored.description,
    });
    setBatchSpecKeys(restored.batchSpecKeys);
    setBatchRows(restored.batchRows);
    setImages(restored.images);
    setUserEdited(true);
    setRecoverableDraft(null);
  };

  const handleDiscardDraft = () => {
    restoreEpochRef.current += 1;
    clearSavedWholesaleDraft(merchantId, liveUserId);
    setRecoverableDraft(null);
  };

  const addFiles = async (files: File[]) => {
    if (uploadingRef.current || submittingRef.current) return;
    if (images.length + files.length > 8) {
      setError("最多可上传 8 张商品实拍图");
      return;
    }
    restoreEpochRef.current += 1;
    uploadingRef.current = true;
    setError("");
    setUploading(true);
    try {
      const { uploaded, localUrls } = await uploadWholesaleGalleryFiles(files, {
        uploadProductImage: uploadMerchantProductEvidence,
        getCachedEvidenceUrl: (id) => api.getCachedEvidenceUrl(id),
        isMounted: () => mountedRef.current,
      });
      if (!mountedRef.current) {
        for (const url of localUrls.values()) URL.revokeObjectURL(url);
        return;
      }
      blobUrlsRef.current.trackAll(localUrls);
      setUserEdited(true);
      setDraftRevision((prev) => prev + 1);
      setImages((prev) => [...prev, ...uploaded]);
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "商品图片上传失败"));
      }
    } finally {
      uploadingRef.current = false;
      if (mountedRef.current) setUploading(false);
    }
  };

  const handleRemoveImage = (id: string) => {
    restoreEpochRef.current += 1;
    blobUrlsRef.current.revoke(id);
    setUserEdited(true);
    setDraftRevision((prev) => prev + 1);
    setError("");
    setImages((prev) => prev.filter((img) => img.id !== id));
  };

  const handleSetPrimaryImage = (id: string) => {
    setUserEdited(true);
    setDraftRevision((prev) => prev + 1);
    setError("");
    setImages((prev) => {
      const hit = prev.find((img) => img.id === id);
      if (!hit) return prev;
      return [hit, ...prev.filter((img) => img.id !== id)];
    });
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

  const handleItemCreated = (
    product: Product,
    detail: MerchantWholesaleDetail,
  ) => {
    blobUrlsRef.current.handoff(images, (id, url) =>
      api.cacheEvidenceUrl(id, url),
    );
    onBatchItemCreated(product, detail);
  };

  const runGuardedSubmit = async (
    task: (
      currentState: WholesaleCreateFormState,
      shared: ValidatedSharedWholesaleFields,
    ) => Promise<void>,
  ) => {
    if (submittingRef.current || uploadingRef.current) return;
    const currentState = assembleFormState();
    const result = validateSharedWholesaleFields({
      canCreate,
      selectedMixedPolicy,
      imageCount: currentState.images.length,
      ...currentState,
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    submittingRef.current = true;
    try {
      await task(currentState, result.value);
    } finally {
      submittingRef.current = false;
    }
  };

  const submitSingle = () =>
    runGuardedSubmit((currentState, shared) =>
      submitSingleWholesaleOffer({
        form: currentState,
        merchantId,
        merchantName,
        shared,
        publishImmediately: isSelfOperated,
        isMounted: () => mountedRef.current,
        formatError: formatMerchantClientError,
        clearDraft: (mid) => clearSavedWholesaleDraft(mid, liveUserId),
        setSubmitting: (busy) => mountedRef.current && setSubmitting(busy),
        setError: (msg) => mountedRef.current && setError(msg),
        onItemCreated: handleItemCreated,
        onCompleted,
        createOffer: async (payload) => {
          const outcome = await createOfferMutation.submitAsync({ payload });
          if (!outcome.executed) {
            throw new Error("请求正在提交中，请勿重复点击");
          }
          return outcome.data;
        },
      }),
    );

  const submitBatch = () =>
    runGuardedSubmit(async (currentState, shared) => {
      await submitBatchWholesaleOffers({
        form: currentState,
        merchantId,
        merchantName,
        shared,
        publishImmediately: isSelfOperated,
        isMounted: () => mountedRef.current,
        formatError: formatMerchantClientError,
        clearDraft: (mid) => clearSavedWholesaleDraft(mid, liveUserId),
        setSubmitting: (busy) => mountedRef.current && setSubmitting(busy),
        setError: (msg) => mountedRef.current && setError(msg),
        onItemCreated: handleItemCreated,
        onCompleted,
        createOfferWithKey: (payload, idempotencyKey) =>
          httpClient.command(
            "wholesale.create",
            payload,
            { surface: "merchant", idempotencyKey },
          ),
        onRowSubmitting: (rowId) =>
          setBatchRows((prev) => markBatchRowSubmitting(prev, rowId)),
        onRowSucceeded: (rowId, createdOfferId) =>
          setBatchRows((prev) =>
            markBatchRowSucceeded(prev, rowId, createdOfferId),
          ),
        onRowFailed: (rowId, errorMsg) =>
          setBatchRows((prev) => markBatchRowFailed(prev, rowId, errorMsg)),
      });
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: merchantQueryKeys.wholesaleCatalogPrefix(
            liveUserId,
            merchantId,
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: merchantQueryKeys.dashboardPrefix(liveUserId, merchantId),
        }),
      ]);
    });

  const {
    succeededCount: succeededBatchCount,
    failedCount: failedBatchCount,
    pendingCount: pendingBatchCount,
  } = summarizeBatchRows(batchRows);

  const basePriceNum = Number.parseFloat(watchedTiers?.[0]?.unitPrice ?? "0");
  const isBusy = submitting || uploading || createOfferMutation.isPending;
  const isDirty =
    userEdited &&
    (watchedPublishMode === "SINGLE" || pendingBatchCount > 0);

  return (
    <OfferDrawer
      open
      size="large"
      title={
        seed
          ? `发布同款新规格 · 款号 ${watchedSpuId}`
          : "发布批发商品"
      }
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
              loading={submitting || createOfferMutation.isPending}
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
          initialValues={{
            publishMode: initialState.publishMode,
            appendSpecToTitle: initialState.appendSpecToTitle,
            category: initialState.category,
            title: initialState.title,
            spuId: initialState.spuId,
            skuCode: initialState.skuCode,
            mixedGroupId: initialState.mixedGroupId,
            unit: initialState.unit,
            baseUnit: initialState.baseUnit,
            unitsPerPackage: initialState.unitsPerPackage,
            sampleUnitPriceYuan: initialState.sampleUnitPriceYuan,
            maxSampleQty: initialState.maxSampleQty,
            minOrderQty: initialState.minOrderQty,
            purchaseStep: initialState.purchaseStep,
            tiers: initialState.tiers,
            specs: initialState.specs,
            fulfillmentMode: initialState.fulfillmentMode,
            supplierId: initialState.supplierId,
            supplierSkuCode: initialState.supplierSkuCode,
            supplierCostYuan: initialState.supplierCostYuan,
            deliveryMethods: Array.from(initialState.deliveryMethods),
            deliveryFeeYuan: initialState.deliveryFeeYuan,
            initialStock: initialState.initialStock,
            description: initialState.description,
          }}
          onValuesChange={() => {
            setUserEdited(true);
            setDraftRevision((prev) => prev + 1);
            setError("");
          }}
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

          <Form.Item name="fulfillmentMode" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="supplierId" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="supplierSkuCode" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="supplierCostYuan" hidden>
            <Input />
          </Form.Item>

          <div className="mb-4">
            <FulfillmentModeFields
              mode={watchedFulfillmentMode}
              supplierId={watchedSupplierId}
              supplierSkuCode={watchedSupplierSkuCode}
              supplierCostYuan={watchedSupplierCostYuan}
              suppliers={suppliers}
              onModeChange={(nextMode) => {
                setUserEdited(true);
                setDraftRevision((prev) => prev + 1);
                setError("");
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
                setUserEdited(true);
                setDraftRevision((prev) => prev + 1);
                setError("");
                formInstance.setFieldsValue({ supplierId: val });
              }}
              onSupplierSkuCodeChange={(val) => {
                setUserEdited(true);
                setDraftRevision((prev) => prev + 1);
                setError("");
                formInstance.setFieldsValue({ supplierSkuCode: val });
              }}
              onSupplierCostYuanChange={(val) => {
                setUserEdited(true);
                setDraftRevision((prev) => prev + 1);
                setError("");
                formInstance.setFieldsValue({ supplierCostYuan: val });
              }}
            />
          </div>

          <Card
            size="small"
            title="基础属性与混批规则"
            className="mb-4 border-line shadow-2xs"
          >
            <Form.Item
              name="title"
              label={
                watchedPublishMode === "BATCH"
                  ? "同款商品标题前缀"
                  : "商品标题"
              }
              required
            >
              <Input
                maxLength={WHOLESALE_TITLE_MAX_LENGTH}
                placeholder="例如：加厚五层瓦楞快递打包纸箱"
                aria-label="批发商品标题"
              />
            </Form.Item>

            {watchedPublishMode === "BATCH" && (
              <Form.Item name="appendSpecToTitle" valuePropName="checked">
                <Checkbox>
                  自动在标题后拼接各行规格值（便于采购商检索区分）
                </Checkbox>
              </Form.Item>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Form.Item name="category" label="商品分类" required>
                <Select
                  aria-label="批发商品分类"
                  options={selectableCategories.map((item) => ({
                    value: item.code,
                    label: item.name || formatCategory(item.code),
                  }))}
                />
              </Form.Item>

              <Form.Item name="unit" label="计价单位" required>
                <Input
                  maxLength={UNIT_MAX_LENGTH}
                  readOnly={Boolean(lockedQuantityUnit)}
                  aria-label="计价单位"
                  placeholder="如：箱、件、包、公斤"
                  onBlur={() => {
                    if (!lockedQuantityUnit && watchedUnit.trim()) {
                      saveRecentCustomUnit(
                        watchedUnit,
                        "wholesale",
                        WHOLESALE_UNIT_PILLS,
                      );
                    }
                  }}
                />
              </Form.Item>
            </div>

            <div className="-mt-2 mb-3">
              <UnitFieldAssist
                value={watchedUnit}
                builtInUnits={WHOLESALE_UNIT_PILLS}
                storageScope="wholesale"
                disabled={Boolean(lockedQuantityUnit)}
                lockedValue={lockedQuantityUnit}
                onSelectUnit={(nextUnit) => {
                  setUserEdited(true);
                  setDraftRevision((prev) => prev + 1);
                  setError("");
                  formInstance.setFieldsValue({ unit: nextUnit });
                }}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Form.Item name="minOrderQty" label="最小起批量" required>
                <Input
                  inputMode="numeric"
                  suffix={watchedUnit || "件"}
                  aria-label="最小起订量"
                />
              </Form.Item>

              <Form.Item name="purchaseStep" label="加购步长" required>
                <Input
                  inputMode="numeric"
                  suffix={watchedUnit || "件"}
                  aria-label="加购步长"
                />
              </Form.Item>

              {watchedPublishMode === "SINGLE" && (
                <Form.Item
                  name="initialStock"
                  label="初始可售库存"
                  required
                >
                  <Input
                    inputMode="numeric"
                    suffix={watchedUnit || "件"}
                    aria-label="初始库存"
                  />
                </Form.Item>
              )}

              <Form.Item
                name="deliveryFeeYuan"
                label="单笔运费（元）"
                required
              >
                <Input
                  prefix="¥"
                  inputMode="decimal"
                  aria-label="单笔运费"
                />
              </Form.Item>
            </div>

            <div className="mb-3 rounded-lg border border-line bg-canvas-subtle p-3">
              <div className="mb-2 text-dense font-semibold text-ink-primary">
                双层包装换算与拿样策略（选填）
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Form.Item
                  name="baseUnit"
                  label="基础计量单位（选填）"
                  extra={`例如销售单位为「${watchedUnit || "箱"}」，基础单位填「瓶」`}
                >
                  <Input
                    maxLength={UNIT_MAX_LENGTH}
                    aria-label="基础计量单位"
                    placeholder="如：瓶、支、袋（不填同销售单位）"
                  />
                </Form.Item>
                <Form.Item
                  name="unitsPerPackage"
                  label={`每 ${watchedUnit || "销售单位"} 含基础单位数（选填）`}
                  extra="填写大于 1 的整数（1~100000），订单与库存仍按销售单位结算"
                >
                  <Input
                    inputMode="numeric"
                    aria-label="包装换算比"
                    placeholder="如：24（代表 1箱 = 24瓶）"
                  />
                </Form.Item>
                <Form.Item
                  name="sampleUnitPriceYuan"
                  label="拿样单价（元，选填）"
                  extra="开启拿样须同时填写单价与单次限购数"
                >
                  <Input
                    prefix="¥"
                    inputMode="decimal"
                    aria-label="拿样单价"
                    placeholder="留空则不支持拿样"
                  />
                </Form.Item>
                <Form.Item
                  name="maxSampleQty"
                  label="单次最大拿样件数（1~20，选填）"
                >
                  <Input
                    inputMode="numeric"
                    suffix={watchedUnit || "件"}
                    aria-label="单次最大拿样件数"
                    placeholder="如：2"
                  />
                </Form.Item>
              </div>
            </div>

            <Form.Item
              name="mixedGroupId"
              label={
                <div className="flex w-full items-center justify-between gap-2">
                  <span>同店混批规则组（选填）</span>
                  <Button
                    type="link"
                    size="small"
                    className="h-auto p-0"
                    onClick={onOpenMixedSettings}
                  >
                    管理混批规则
                  </Button>
                </div>
              }
            >
              <Select
                aria-label="同店混批规则组"
                options={[
                  {
                    value: "",
                    label: "不参与混批（按单款最小起批量独立校验）",
                  },
                  ...enabledMixedPolicyOptions.map((opt) => ({
                    value: opt.id,
                    label: opt.summary,
                  })),
                ]}
              />
            </Form.Item>

            <Button
              type="link"
              size="small"
              className="h-auto p-0 text-dense"
              onClick={() => setShowCustomCodes((prev) => !prev)}
            >
              {watchedPublishMode === "BATCH"
                ? `同款共用款号（${watchedSpuId}）`
                : `款号与店内货号（自动生成 ${watchedSkuCode}）`}{" "}
              {showCustomCodes ? "▴" : "▾"}
            </Button>

            {showCustomCodes && (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Form.Item name="spuId" label="同款款号" className="mb-0">
                  <Input
                    readOnly={succeededBatchCount > 0}
                    maxLength={WHOLESALE_CODE_MAX_LENGTH}
                    placeholder="同款多规格共用款号"
                    aria-label="SPU编码"
                  />
                </Form.Item>
                {watchedPublishMode === "SINGLE" && (
                  <Form.Item name="skuCode" label="店内规格货号" className="mb-0">
                    <Input
                      maxLength={WHOLESALE_CODE_MAX_LENGTH}
                      placeholder="店内唯一的规格货号"
                      aria-label="SKU编码"
                    />
                  </Form.Item>
                )}
              </div>
            )}
          </Card>

          <Card
            size="small"
            title={
              watchedPublishMode === "BATCH"
                ? "默认阶梯批发价设置"
                : "阶梯批发价设置"
            }
            extra={
              <span className="text-caption text-ink-muted">
                设置多档阶梯折扣，鼓励整箱大批量采购
              </span>
            }
            className="mb-4 border-line shadow-2xs"
          >
            <Form.List name="tiers">
              {(fields, { add, remove }) => (
                <div className="space-y-2.5">
                  {fields.map((field, index) => {
                    const tierPrice = Number.parseFloat(
                      watchedTiers?.[index]?.unitPrice ?? "0",
                    );
                    const disc =
                      index > 0
                        ? formatDiscountTag(basePriceNum, tierPrice)
                        : "";
                    const unitLabel = watchedUnit || "件";
                    return (
                      <div
                        key={field.key}
                        className="grid grid-cols-12 items-center gap-2"
                      >
                        <div className="col-span-5">
                          {index === 0 ? (
                            <div className="flex h-8 items-center rounded-md border border-line bg-canvas-subtle px-3 text-dense font-medium text-ink-secondary">
                              基准批发价（1 {unitLabel}起）
                            </div>
                          ) : (
                            <Form.Item
                              name={[field.name, "threshold"]}
                              noStyle
                            >
                              <Input
                                prefix="满"
                                suffix={unitLabel}
                                inputMode="numeric"
                                aria-label={`新建第${index + 1}档数量`}
                              />
                            </Form.Item>
                          )}
                        </div>
                        <div className="col-span-6 flex items-center gap-1.5">
                          <Form.Item name={[field.name, "unitPrice"]} noStyle>
                            <Input
                              prefix="¥"
                              suffix={`/${unitLabel}`}
                              inputMode="decimal"
                              aria-label={`新建第${index + 1}档单价`}
                            />
                          </Form.Item>
                          {disc && (
                            <Tag
                              color="orange"
                              variant="filled"
                              className="m-0 shrink-0 text-2xs"
                            >
                              {disc}
                            </Tag>
                          )}
                        </div>
                        <div className="col-span-1 text-right">
                          <Button
                            type="text"
                            size="small"
                            danger
                            disabled={index === 0}
                            icon={<DeleteOutlined />}
                            aria-label={`移除第${index + 1}档`}
                            onClick={() => remove(field.name)}
                          />
                        </div>
                      </div>
                    );
                  })}

                  <Button
                    type="dashed"
                    size="small"
                    icon={<PlusOutlined />}
                    disabled={fields.length >= 30}
                    onClick={() =>
                      add(
                        buildNextWholesaleTierDraft(
                          formInstance.getFieldValue("tiers"),
                        ),
                      )
                    }
                  >
                    添加阶梯价档位
                  </Button>
                </div>
              )}
            </Form.List>
          </Card>

          {watchedPublishMode === "SINGLE" ? (
            <Card
              size="small"
              title="规格参数（选填，最多 10 项）"
              className="mb-4 border-line shadow-2xs"
            >
              <Form.List name="specs">
                {(fields, { add, remove }) => (
                  <div className="space-y-2">
                    {fields.map((field, idx) => (
                      <div
                        key={field.key}
                        className="grid grid-cols-11 items-center gap-2"
                      >
                        <div className="col-span-5">
                          <Form.Item name={[field.name, "key"]} noStyle>
                            <Input
                              maxLength={WHOLESALE_SPEC_NAME_MAX_LENGTH}
                              placeholder="规格名（如：容量 / 尺码）"
                              aria-label={`规格名${idx + 1}`}
                            />
                          </Form.Item>
                        </div>
                        <div className="col-span-5">
                          <Form.Item name={[field.name, "value"]} noStyle>
                            <Input
                              maxLength={WHOLESALE_SPEC_VALUE_MAX_LENGTH}
                              placeholder="规格值（如：500ml / 特硬五层）"
                              aria-label={`规格值${idx + 1}`}
                            />
                          </Form.Item>
                        </div>
                        <div className="col-span-1 text-right">
                          <Button
                            type="text"
                            size="small"
                            danger
                            icon={<DeleteOutlined />}
                            aria-label={`删除规格${idx + 1}`}
                            onClick={() => remove(field.name)}
                          />
                        </div>
                      </div>
                    ))}
                    {fields.length < 10 && (
                      <Button
                        type="dashed"
                        size="small"
                        icon={<PlusOutlined />}
                        onClick={() => add({ key: "", value: "" })}
                      >
                        添加规格属性
                      </Button>
                    )}
                  </div>
                )}
              </Form.List>
            </Card>
          ) : (
            <div className="mb-4">
              <WholesaleVariantEditor
                batchSpecKeys={batchSpecKeys}
                batchRows={batchRows}
                tiers={watchedTiers}
                unit={watchedUnit}
                fulfillmentMode={watchedFulfillmentMode}
                defaultSupplierSkuCode={watchedSupplierSkuCode}
                defaultSupplierCostYuan={watchedSupplierCostYuan}
                baseSkuPrefix={baseSkuPrefix}
                submitting={submitting}
                succeededBatchCount={succeededBatchCount}
                failedBatchCount={failedBatchCount}
                onChangeMatrix={(nextKeys, nextRows) => {
                  setUserEdited(true);
                  setDraftRevision((prev) => prev + 1);
                  setError("");
                  setBatchSpecKeys(nextKeys);
                  setBatchRows(nextRows);
                }}
                onChangeRows={(nextRows) => {
                  setUserEdited(true);
                  setDraftRevision((prev) => prev + 1);
                  setError("");
                  setBatchRows(nextRows);
                }}
                onError={setError}
              />
            </div>
          )}

          <Card
            size="small"
            title="配送方式与商品实拍图"
            className="border-line shadow-2xs"
          >
            <Form.Item name="deliveryMethods" label="交付方式" required>
              <Checkbox.Group
                options={[
                  {
                    label: "快递物流发货",
                    value: "SHIP" as DeliveryMethod,
                    disabled: watchedFulfillmentMode === "SUPPLIER_DROPSHIP",
                  },
                  {
                    label: "支持到店自提",
                    value: "PICKUP" as DeliveryMethod,
                    disabled: watchedFulfillmentMode === "SUPPLIER_DROPSHIP",
                  },
                ]}
              />
            </Form.Item>

            <div className="mb-3">
              <ProductGalleryUploader
                images={images}
                uploading={uploading}
                onAddFiles={addFiles}
                onSetPrimary={handleSetPrimaryImage}
                onRemove={handleRemoveImage}
              />
            </div>

            <Form.Item
              name="description"
              label="采购说明（选填）"
              className="mb-0"
            >
              <Input.TextArea
                rows={2}
                maxLength={WHOLESALE_DESCRIPTION_MAX_LENGTH}
                placeholder="如整箱装箱数、发货截单时效与开票说明"
                aria-label="商品详情描述"
              />
            </Form.Item>
          </Card>
        </Form>
      </div>
    </OfferDrawer>
  );
}
