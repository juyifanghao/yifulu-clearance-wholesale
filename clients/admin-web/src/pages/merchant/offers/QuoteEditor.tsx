import { useEffect, useMemo, useRef, useState } from "react";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  Segmented,
  Tabs,
  Tag,
} from "antd";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { centsToYuan } from "../../../domain/money";
import {
  formatMerchantClientError,
  uploadMerchantProductEvidence,
  useMerchantOfferDetailQuery,
  useRepriceWholesaleOfferMutation,
  useReviseWholesaleOfferMutation,
  type MerchantWholesaleDetail,
} from "../../../queries/merchantQueries";
import { api } from "../../../services/api";
import type {
  DeliveryMethod,
  FulfillmentMode,
  Product,
  SupplierItem,
  ToastMessage,
} from "../../../types";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import {
  ProductGalleryUploader,
  type GalleryImageItem,
} from "../ProductGalleryUploader";
import {
  createOwnedBlobUrlRegistry,
  uploadMerchantGalleryFiles,
} from "../ownedBlobUrls";
import { OfferDrawer } from "./OfferDrawer";
import {
  WHOLESALE_DESCRIPTION_MAX_LENGTH,
  WHOLESALE_SPEC_NAME_MAX_LENGTH,
  WHOLESALE_SPEC_VALUE_MAX_LENGTH,
  WHOLESALE_TITLE_MAX_LENGTH,
  formatDiscountTag,
  resolveOfferDisplayReason,
  type EditorTab,
} from "./offerHelpers";
import {
  buildInitialQuotePricingValues,
  buildInitialQuoteProfileValues,
  buildNextQuoteTierDraft,
  buildRevisedWholesaleProduct,
  validateQuotePricing,
  validateQuoteProfileRevision,
  type QuotePricingFormValues,
  type QuoteProfileFormValues,
  type QuoteTierDraft,
} from "./quoteEditorModel";

export function QuoteEditor({
  liveUserId,
  product,
  initialTab = "pricing",
  initialDetail,
  hasStockAccess,
  canReadInventory,
  suppliers,
  categoryLabel,
  canEdit,
  readOnlyReason,
  canClone,
  isSelfOperated,
  onCloneVariant,
  onClose,
  onResubmit,
  onSaved,
  onNotify,
}: {
  liveUserId?: string;
  product: Product;
  initialTab?: EditorTab;
  initialDetail?: MerchantWholesaleDetail;
  hasStockAccess: boolean;
  canReadInventory: boolean;
  suppliers: SupplierItem[];
  categoryLabel: string;
  canEdit: boolean;
  readOnlyReason?: string;
  canClone: boolean;
  isSelfOperated?: boolean;
  onCloneVariant: () => void;
  onClose: () => void;
  onResubmit?: () => Promise<void> | void;
  onSaved: (product: Product, detail?: MerchantWholesaleDetail) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const selfOperated = Boolean(
    isSelfOperated || product.sellerType === "SELF_OPERATED",
  );
  const offerId = product.offerId || product.id;
  const [activeTab, setActiveTab] = useState<EditorTab>(initialTab);
  const [pricingForm] = Form.useForm<QuotePricingFormValues>();
  const [profileForm] = Form.useForm<QuoteProfileFormValues>();

  const initialPricing = useMemo(
    () => buildInitialQuotePricingValues(product),
    [product],
  );
  const initialProfileBundle = useMemo(
    () =>
      buildInitialQuoteProfileValues({
        product,
        detail: initialDetail,
        suppliers,
      }),
    [initialDetail, product, suppliers],
  );

  const [revImages, setRevImages] = useState<GalleryImageItem[]>(
    () => initialProfileBundle.images,
  );
  const [offerVersion, setOfferVersion] = useState<number>(
    () => initialProfileBundle.offerVersion,
  );
  const [spuId, setSpuId] = useState<string>(() => initialProfileBundle.spuId);
  const [pricingEdited, setPricingEdited] = useState(false);
  const [profileEdited, setProfileEdited] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [resubmitting, setResubmitting] = useState(false);
  const [error, setError] = useState("");

  const uploadingRef = useRef(false);
  const mountedRef = useRef(true);
  const blobUrlsRef = useRef(createOwnedBlobUrlRegistry());

  useEffect(() => {
    mountedRef.current = true;
    const registry = blobUrlsRef.current;
    return () => {
      mountedRef.current = false;
      registry.revokeAll();
    };
  }, []);

  const detailQuery = useMerchantOfferDetailQuery(
    liveUserId,
    product.merchantId,
    offerId,
    Boolean(offerId) && !initialDetail,
  );

  useEffect(() => {
    const fresh = detailQuery.data;
    if (!fresh) return;
    setOfferVersion(fresh.version);
    setSpuId(fresh.spuId);
    if (!profileEdited) {
      const synced = buildInitialQuoteProfileValues({
        product,
        detail: fresh,
        suppliers,
      });
      profileForm.setFieldsValue(synced.values);
      setRevImages(synced.images);
    }
  }, [detailQuery.data, product, profileEdited, profileForm, suppliers]);

  const repriceMutation = useRepriceWholesaleOfferMutation(
    liveUserId,
    product.merchantId,
  );
  const reviseMutation = useReviseWholesaleOfferMutation(
    liveUserId,
    product.merchantId,
  );

  const pricingMode = Form.useWatch("mode", pricingForm) ?? initialPricing.mode;
  const watchedTiers =
    Form.useWatch("tiers", pricingForm) ?? initialPricing.tiers;
  const watchedFulfillmentMode =
    Form.useWatch("revFulfillmentMode", profileForm) ??
    initialProfileBundle.values.revFulfillmentMode;
  const watchedSupplierId =
    Form.useWatch("revSupplierId", profileForm) ??
    initialProfileBundle.values.revSupplierId;
  const watchedSupplierSkuCode =
    Form.useWatch("revSupplierSkuCode", profileForm) ??
    initialProfileBundle.values.revSupplierSkuCode;
  const watchedSupplierCostYuan =
    Form.useWatch("revSupplierCostYuan", profileForm) ??
    initialProfileBundle.values.revSupplierCostYuan;

  const detailLoadError = !initialDetail && detailQuery.isError
    ? detailQuery.error
    : null;
  const detailUnavailable =
    !initialDetail &&
    !detailQuery.data &&
    (detailQuery.isLoading || detailQuery.isError);

  const isBusy =
    repriceMutation.isPending ||
    reviseMutation.isPending ||
    uploading ||
    resubmitting;

  const savePricing = async () => {
    if (isBusy || detailUnavailable) return;
    if (!canEdit) {
      setError(readOnlyReason || "当前岗位无商品编辑权限");
      return;
    }
    const currentValues = pricingForm.getFieldsValue();
    const rawTiers: QuoteTierDraft[] =
      currentValues.tiers && currentValues.tiers.length > 0
        ? currentValues.tiers
        : initialPricing.tiers;
    const visibleDrafts: QuoteTierDraft[] =
      currentValues.mode === "SINGLE"
        ? [
            {
              threshold: "1",
              unitPrice: rawTiers[0]?.unitPrice ?? String(product.price),
            },
          ]
        : rawTiers;

    const validation = validateQuotePricing(
      String(currentValues.minOrderQty ?? ""),
      String(currentValues.purchaseStep ?? ""),
      visibleDrafts,
    );
    if (!validation.ok) {
      setError(validation.error);
      return;
    }

    setError("");
    try {
      const tiersPayload = validation.value.tiers.map((t) => ({
        threshold: t.threshold,
        unitPriceCents: t.unitPriceCents,
      }));
      const outcome = await repriceMutation.submitAsync({
        offerId,
        expectedVersion: offerVersion,
        minOrderQty: validation.value.minOrderQty,
        purchaseStep: validation.value.purchaseStep,
        tiers: tiersPayload,
      });
      if (!outcome.executed || !mountedRef.current) return;
      const displayTiers = tiersPayload.map((t) => ({
        threshold: t.threshold,
        unitPrice: centsToYuan(t.unitPriceCents),
      }));
      const stayedPublished =
        selfOperated ||
        (outcome.data as { state?: string } | undefined)?.state === "PUBLISHED";
      const updatedProduct: Product = {
        ...product,
        offerVersion: Number(outcome.data?.version ?? offerVersion + 1),
        contentVersion: Number(outcome.data?.version ?? offerVersion + 1),
        minOrderQty: validation.value.minOrderQty,
        purchaseStep: validation.value.purchaseStep,
        tiers: displayTiers,
        price:
          displayTiers[displayTiers.length - 1]?.unitPrice ?? product.price,
        status: stayedPublished ? "PUBLISHED" : "PENDING_REVIEW",
        quoteStatus: stayedPublished ? "NORMAL" : "PENDING",
        updatedAt: "刚刚",
        reason: stayedPublished ? "" : "价规变更重新审核",
      };
      setPricingEdited(false);
      onNotify(
        stayedPublished
          ? "自营商品报价已实时更新生效（无需停售复审）"
          : "报价已更新并提交平台重新审核",
        "success",
      );
      onSaved(updatedProduct);
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "报价保存失败，请重试"));
      }
    }
  };

  const addRevFiles = async (files: File[]) => {
    if (uploadingRef.current || isBusy) return;
    if (revImages.length + files.length > 8) {
      setError("最多保留 8 张商品实拍图");
      return;
    }
    uploadingRef.current = true;
    setUploading(true);
    setError("");
    try {
      const { uploaded, localUrls } = await uploadMerchantGalleryFiles(files, {
        uploadProductImage: uploadMerchantProductEvidence,
        getCachedEvidenceUrl: (id) => api.getCachedEvidenceUrl(id),
        isMounted: () => mountedRef.current,
      });
      if (!mountedRef.current) {
        for (const url of localUrls.values()) URL.revokeObjectURL(url);
        return;
      }
      blobUrlsRef.current.trackAll(localUrls);
      setProfileEdited(true);
      setRevImages((prev) => [...prev, ...uploaded]);
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "上传实拍图片失败"));
      }
    } finally {
      uploadingRef.current = false;
      if (mountedRef.current) setUploading(false);
    }
  };

  const handleRemoveImage = (id: string) => {
    blobUrlsRef.current.revoke(id);
    setProfileEdited(true);
    setError("");
    setRevImages((prev) => prev.filter((img) => img.id !== id));
  };

  const handleSetPrimaryImage = (id: string) => {
    setProfileEdited(true);
    setError("");
    setRevImages((prev) => {
      const hit = prev.find((img) => img.id === id);
      if (!hit) return prev;
      return [hit, ...prev.filter((img) => img.id !== id)];
    });
  };

  const saveProfileRevision = async () => {
    if (isBusy || detailUnavailable) return;
    const currentValues = profileForm.getFieldsValue();
    const validation = validateQuoteProfileRevision(
      canEdit,
      currentValues,
      revImages,
      product,
    );
    if (!validation.ok) {
      setError(validation.error);
      return;
    }
    const v = validation.value;
    setError("");
    try {
      const outcome = await reviseMutation.submitAsync({
        payload: {
          offerId,
          expectedVersion: offerVersion,
          title: v.title,
          description: v.effectiveDesc,
          images: revImages.map((img) => img.id),
          deliveryMethods: v.activeMethods,
          deliveryFeeCents: v.feeCents,
          specs: v.specsRecord,
          fulfillmentMode: currentValues.revFulfillmentMode,
          supplierId: v.supplierId,
          supplierSkuCode: v.supplierSkuCode,
          supplierCostCents: v.resolvedCostCents,
          baseUnit: v.baseUnit,
          unitsPerPackage: v.unitsPerPackage,
          sampleUnitPriceCents: v.sampleUnitPriceCents,
          maxSampleQty: v.maxSampleQty,
        },
      });
      if (!outcome.executed || !mountedRef.current) return;
      blobUrlsRef.current.handoff(revImages, (id, url) =>
        api.cacheEvidenceUrl(id, url),
      );
      const nextProduct = buildRevisedWholesaleProduct({
        product,
        fulfillmentMode: currentValues.revFulfillmentMode,
        images: revImages,
        validated: v,
        savedDetail: outcome.data,
        getCachedEvidenceUrl: (id) => api.getCachedEvidenceUrl(id),
      });
      setProfileEdited(false);
      const stayedPublished =
        selfOperated ||
        (outcome.data as { state?: string } | undefined)?.state === "PUBLISHED";
      onNotify(
        stayedPublished
          ? "自营商品资料已实时更新生效"
          : product.status === "PUBLISHED"
            ? "已自动下架并保存商品资料修改，进入重新审核"
            : "商品资料与代发设置已保存并送审",
        "success",
      );
      onSaved(nextProduct, outcome.data);
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "保存商品资料失败"));
      }
    }
  };

  const handleResubmit = async () => {
    if (!canEdit || !onResubmit || isBusy) return;
    setError("");
    setResubmitting(true);
    try {
      await onResubmit();
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "重新提审失败"));
      }
    } finally {
      if (mountedRef.current) setResubmitting(false);
    }
  };

  const stockSubtitle = hasStockAccess
    ? `可售库存 ${product.stock.toLocaleString()} ${product.unit ?? "件"}`
    : canReadInventory
      ? "库存待同步"
      : "无库存权限";

  const unit = product.unit ?? "件";
  const basePriceNum = Number.parseFloat(watchedTiers?.[0]?.unitPrice ?? "0");
  const displayReason = resolveOfferDisplayReason(product);

  const isDirty = canEdit && (pricingEdited || profileEdited);
  const readOnlyBannerText =
    readOnlyReason || "当前岗位无商品编辑权限，仅支持只读查看";

  return (
    <OfferDrawer
      open
      size="large"
      title={`编辑商品与报价 · 货号 ${product.skuCode || product.id}`}
      dirty={isDirty}
      busy={isBusy}
      error={error}
      onClose={onClose}
      footer={({ requestClose }) => (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button disabled={isBusy} onClick={requestClose}>
            取消
          </Button>
          {onResubmit && activeTab === "pricing" && (
            <Button
              disabled={!canEdit || isBusy}
              loading={resubmitting}
              onClick={() => void handleResubmit()}
            >
              直接重新提审
            </Button>
          )}
          {activeTab === "pricing" ? (
            <Button
              type="primary"
              disabled={!canEdit || uploading || detailUnavailable}
              loading={repriceMutation.isPending}
              onClick={() => void savePricing()}
            >
              {canEdit ? "保存并重新审核" : "无编辑权限"}
            </Button>
          ) : (
            <Button
              type="primary"
              disabled={!canEdit || uploading || detailUnavailable}
              loading={reviseMutation.isPending}
              onClick={() => void saveProfileRevision()}
            >
              {!canEdit
                ? "无编辑权限"
                : product.status === "PUBLISHED"
                  ? "下架并保存修改"
                  : "保存资料并重新送审"}
            </Button>
          )}
        </div>
      )}
    >
      <div className="space-y-4">
        {!canEdit && (
          <Alert type="warning" showIcon title={readOnlyBannerText} />
        )}
        {Boolean(detailLoadError) && (
          <Alert
            type="error"
            showIcon
            title="商品详情读取失败，暂不可保存修订"
            description={formatMerchantClientError(
              detailLoadError,
              "请点击重试重新拉取商品最新版本与明细后再保存",
            )}
            action={
              <Button
                size="small"
                danger
                onClick={() => void detailQuery.refetch()}
              >
                重试
              </Button>
            }
          />
        )}
        <div className="flex items-center gap-3 rounded-lg border border-line bg-canvas-subtle p-3">
          <MerchantProductVisual product={product} />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="truncate text-console font-semibold text-ink-primary">
              {product.title}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-caption text-ink-muted">
              <span>分类：{categoryLabel}</span>
              <span>·</span>
              <span>单位：{unit}</span>
              <span>·</span>
              <span>{stockSubtitle}</span>
            </div>
          </div>
          <ConsoleStatusTag domain="product" code={product.status} />
        </div>

        {displayReason && (
          <Alert
            type={
              product.status === "REJECTED" || product.status === "SUSPENDED"
                ? "warning"
                : "info"
            }
            showIcon
            title={`审核说明：${displayReason}`}
          />
        )}

        <Tabs
          activeKey={activeTab}
          onChange={(nextKey) => {
            setError("");
            setActiveTab(nextKey as EditorTab);
          }}
          items={[
            {
              key: "pricing",
              label: "改价与起批",
              children: (
                <Form<QuotePricingFormValues>
                  form={pricingForm}
                  layout="vertical"
                  initialValues={initialPricing}
                  onValuesChange={() => {
                    if (canEdit) setPricingEdited(true);
                    if (error) setError("");
                  }}
                >
                  <Form.Item name="mode" label="报价模式">
                    <Segmented<"SINGLE" | "TIER">
                      disabled={!canEdit}
                      options={[
                        { label: "一口批发价", value: "SINGLE" },
                        { label: "多档阶梯价", value: "TIER" },
                      ]}
                    />
                  </Form.Item>

                  <div className="mb-3 rounded-lg border border-line bg-canvas-subtle p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <strong className="text-console text-ink-primary">
                        {pricingMode === "TIER" ? "阶梯批发价" : "基准批发价"}
                      </strong>
                      <span className="text-caption text-ink-muted">
                        阶梯数量严格递增，高档位单价不高于前一档
                      </span>
                    </div>

                    <Form.List name="tiers">
                      {(fields, { add, remove }) => {
                        const visibleFields =
                          pricingMode === "SINGLE"
                            ? fields.slice(0, 1)
                            : fields;
                        return (
                          <div className="space-y-2.5">
                            {visibleFields.map((field, index) => {
                              const currentTierPrice = Number.parseFloat(
                                watchedTiers?.[index]?.unitPrice ?? "0",
                              );
                              const disc =
                                index > 0
                                  ? formatDiscountTag(
                                      basePriceNum,
                                      currentTierPrice,
                                    )
                                  : "";
                              return (
                                <div
                                  key={field.key}
                                  className="grid grid-cols-12 items-center gap-2"
                                >
                                  <div className="col-span-5">
                                    {index === 0 ? (
                                      <div className="flex h-8 items-center rounded-md border border-line bg-surface px-3 text-dense font-medium text-ink-secondary">
                                        基准批发价（1 {unit}起）
                                      </div>
                                    ) : (
                                      <Form.Item
                                        name={[field.name, "threshold"]}
                                        noStyle
                                      >
                                        <Input
                                          prefix="满"
                                          suffix={unit}
                                          inputMode="numeric"
                                          readOnly={!canEdit}
                                          disabled={!canEdit}
                                          aria-label={`第${index + 1}档起订数量`}
                                        />
                                      </Form.Item>
                                    )}
                                  </div>

                                  <div className="col-span-6 flex items-center gap-1.5">
                                    <Form.Item
                                      name={[field.name, "unitPrice"]}
                                      noStyle
                                    >
                                      <Input
                                        prefix="¥"
                                        suffix={`/${unit}`}
                                        inputMode="decimal"
                                        readOnly={!canEdit}
                                        disabled={!canEdit}
                                        aria-label={`第${index + 1}档单价`}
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
                                      icon={<DeleteOutlined />}
                                      disabled={
                                        !canEdit ||
                                        index === 0 ||
                                        pricingMode === "SINGLE"
                                      }
                                      aria-label={`删除第${index + 1}档`}
                                      onClick={() => {
                                        setPricingEdited(true);
                                        setError("");
                                        remove(field.name);
                                      }}
                                    />
                                  </div>
                                </div>
                              );
                            })}

                            {pricingMode === "TIER" && (
                              <Button
                                type="dashed"
                                size="small"
                                icon={<PlusOutlined />}
                                disabled={!canEdit || fields.length >= 30}
                                onClick={() => {
                                  setPricingEdited(true);
                                  setError("");
                                  add(
                                    buildNextQuoteTierDraft(
                                      pricingForm.getFieldValue("tiers"),
                                      product.price,
                                    ),
                                  );
                                }}
                              >
                                添加阶梯
                              </Button>
                            )}
                          </div>
                        );
                      }}
                    </Form.List>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Form.Item
                      name="minOrderQty"
                      label="最小起批量"
                      required
                    >
                      <Input
                        inputMode="numeric"
                        suffix={unit}
                        readOnly={!canEdit}
                        disabled={!canEdit}
                        aria-label="最小起批量"
                      />
                    </Form.Item>
                    <Form.Item name="purchaseStep" label="加购步长" required>
                      <Input
                        inputMode="numeric"
                        suffix={unit}
                        readOnly={!canEdit}
                        disabled={!canEdit}
                        aria-label="加购步长"
                      />
                    </Form.Item>
                  </div>
                </Form>
              ),
            },
            {
              key: "profile",
              label: "商品资料与代发",
              children: (
                <Form<QuoteProfileFormValues>
                  form={profileForm}
                  layout="vertical"
                  initialValues={initialProfileBundle.values}
                  onValuesChange={() => {
                    if (canEdit) setProfileEdited(true);
                    if (error) setError("");
                  }}
                >
                  <div className="space-y-3">
                    {product.status === "PUBLISHED" && (
                      <Alert
                        type="info"
                        showIcon
                        title="在售商品保存资料修改后将自动下架并重新送审。"
                      />
                    )}

                    <Form.Item name="revFulfillmentMode" hidden>
                      <Input />
                    </Form.Item>
                    <Form.Item name="revSupplierId" hidden>
                      <Input />
                    </Form.Item>
                    <Form.Item name="revSupplierSkuCode" hidden>
                      <Input />
                    </Form.Item>
                    <Form.Item name="revSupplierCostYuan" hidden>
                      <Input />
                    </Form.Item>

                    <FulfillmentModeFields
                      mode={watchedFulfillmentMode}
                      supplierId={watchedSupplierId}
                      supplierSkuCode={watchedSupplierSkuCode}
                      supplierCostYuan={watchedSupplierCostYuan}
                      suppliers={suppliers}
                      disabled={!canEdit}
                      onModeChange={(nextMode: FulfillmentMode) => {
                        setProfileEdited(true);
                        setError("");
                        const firstActiveId =
                          suppliers.find((s) => s.state === "ACTIVE")?.id ?? "";
                        const patch: Partial<QuoteProfileFormValues> = {
                          revFulfillmentMode: nextMode,
                        };
                        if (nextMode === "SUPPLIER_DROPSHIP") {
                          patch.revDeliveryMethods = ["SHIP"];
                          if (!watchedSupplierId && firstActiveId) {
                            patch.revSupplierId = firstActiveId;
                          }
                        }
                        profileForm.setFieldsValue(patch);
                      }}
                      onSupplierIdChange={(val) => {
                        setProfileEdited(true);
                        setError("");
                        profileForm.setFieldsValue({ revSupplierId: val });
                      }}
                      onSupplierSkuCodeChange={(val) => {
                        setProfileEdited(true);
                        setError("");
                        profileForm.setFieldsValue({ revSupplierSkuCode: val });
                      }}
                      onSupplierCostYuanChange={(val) => {
                        setProfileEdited(true);
                        setError("");
                        profileForm.setFieldsValue({
                          revSupplierCostYuan: val,
                        });
                      }}
                    />

                    <Form.Item name="revTitle" label="商品标题" required>
                      <Input
                        disabled={!canEdit}
                        maxLength={WHOLESALE_TITLE_MAX_LENGTH}
                        aria-label="编辑商品标题"
                      />
                    </Form.Item>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 text-dense font-medium text-ink-secondary">
                          所属分类与单位
                        </div>
                        <div className="flex h-8 items-center rounded-md border border-line bg-canvas-subtle px-3 text-console text-ink-secondary">
                          {categoryLabel} · 按{unit}计价
                        </div>
                      </div>
                      <div>
                        <div className="mb-1 text-dense font-medium text-ink-secondary">
                          多规格扩展（款号 {spuId}）
                        </div>
                        <Button
                          icon={<PlusOutlined />}
                          disabled={!canClone}
                          className="w-full"
                          onClick={onCloneVariant}
                        >
                          发同款新规格 / 单位
                        </Button>
                      </div>
                    </div>

                    <div className="rounded-lg border border-line bg-canvas-subtle p-3">
                      <div className="mb-2 text-console font-semibold text-ink-primary">
                        双层包装换算与拿样策略（选填）
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Form.Item
                          name="revBaseUnit"
                          label="基础计量单位"
                          className="mb-0"
                        >
                          <Input
                            disabled={!canEdit}
                            maxLength={30}
                            aria-label="修订基础计量单位"
                            placeholder="如：瓶、支（留空同销售单位）"
                          />
                        </Form.Item>
                        <Form.Item
                          name="revUnitsPerPackage"
                          label={`每 ${unit} 含基础单位数`}
                          className="mb-0"
                        >
                          <Input
                            disabled={!canEdit}
                            inputMode="numeric"
                            aria-label="修订包装换算比"
                            placeholder="如：24（留空或填1为单层）"
                          />
                        </Form.Item>
                        <Form.Item
                          name="revSampleUnitPriceYuan"
                          label="拿样单价（元）"
                          className="mb-0"
                        >
                          <Input
                            disabled={!canEdit}
                            prefix="¥"
                            inputMode="decimal"
                            aria-label="修订拿样单价"
                            placeholder="留空则关闭拿样"
                          />
                        </Form.Item>
                        <Form.Item
                          name="revMaxSampleQty"
                          label="单次最大拿样件数（1~20）"
                          className="mb-0"
                        >
                          <Input
                            disabled={!canEdit}
                            inputMode="numeric"
                            suffix={unit}
                            aria-label="修订单次最大拿样件数"
                            placeholder="如：2（留空关闭拿样）"
                          />
                        </Form.Item>
                      </div>
                    </div>

                    <div className="rounded-lg border border-line bg-canvas-subtle p-3">
                      <div className="mb-2 text-console font-semibold text-ink-primary">
                        规格参数（最多 10 项）
                      </div>
                      <Form.List name="revSpecs">
                        {(fields, { add, remove }) => (
                          <div className="space-y-2">
                            {fields.map((field) => (
                              <div
                                key={field.key}
                                className="grid grid-cols-11 items-center gap-2"
                              >
                                <div className="col-span-5">
                                  <Form.Item name={[field.name, "key"]} noStyle>
                                    <Input
                                      disabled={!canEdit}
                                      maxLength={WHOLESALE_SPEC_NAME_MAX_LENGTH}
                                      placeholder="规格名"
                                    />
                                  </Form.Item>
                                </div>
                                <div className="col-span-5">
                                  <Form.Item
                                    name={[field.name, "value"]}
                                    noStyle
                                  >
                                    <Input
                                      disabled={!canEdit}
                                      maxLength={WHOLESALE_SPEC_VALUE_MAX_LENGTH}
                                      placeholder="规格值"
                                    />
                                  </Form.Item>
                                </div>
                                <div className="col-span-1 text-right">
                                  <Button
                                    type="text"
                                    size="small"
                                    danger
                                    disabled={!canEdit}
                                    icon={<DeleteOutlined />}
                                    aria-label="移除规格行"
                                    onClick={() => {
                                      setProfileEdited(true);
                                      setError("");
                                      remove(field.name);
                                    }}
                                  />
                                </div>
                              </div>
                            ))}
                            {canEdit && fields.length < 10 && (
                              <Button
                                type="dashed"
                                size="small"
                                icon={<PlusOutlined />}
                                onClick={() => {
                                  setProfileEdited(true);
                                  setError("");
                                  add({ key: "", value: "" });
                                }}
                              >
                                添加规格属性
                              </Button>
                            )}
                          </div>
                        )}
                      </Form.List>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Form.Item
                        name="revDeliveryMethods"
                        label="配送方式"
                        required
                      >
                        <Checkbox.Group
                          disabled={!canEdit}
                          options={[
                            {
                              label: "快递物流发货",
                              value: "SHIP" as DeliveryMethod,
                              disabled:
                                watchedFulfillmentMode === "SUPPLIER_DROPSHIP",
                            },
                            {
                              label: "支持到店自提",
                              value: "PICKUP" as DeliveryMethod,
                              disabled:
                                watchedFulfillmentMode === "SUPPLIER_DROPSHIP",
                            },
                          ]}
                        />
                      </Form.Item>

                      <Form.Item
                        name="revDeliveryFeeYuan"
                        label="单笔运费（元）"
                      >
                        <Input
                          prefix="¥"
                          disabled={!canEdit}
                          inputMode="decimal"
                        />
                      </Form.Item>
                    </div>

                    <ProductGalleryUploader
                      images={revImages}
                      listingId={product.listingId || product.id}
                      isPublished={product.status === "PUBLISHED"}
                      disabled={!canEdit}
                      uploading={uploading}
                      onAddFiles={(files) => void addRevFiles(files)}
                      onSetPrimary={handleSetPrimaryImage}
                      onRemove={handleRemoveImage}
                    />

                    <Form.Item name="revDesc" label="采购说明">
                      <Input.TextArea
                        rows={2}
                        disabled={!canEdit}
                        maxLength={WHOLESALE_DESCRIPTION_MAX_LENGTH}
                        placeholder="补充整箱包装规格、发货时效与开票说明"
                      />
                    </Form.Item>
                  </div>
                </Form>
              ),
            },
          ]}
        />
      </div>
    </OfferDrawer>
  );
}
