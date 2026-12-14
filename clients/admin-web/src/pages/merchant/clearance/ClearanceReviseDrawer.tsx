import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Form,
  Input,
  InputNumber,
  Row,
  Space,
  Statistic,
  Tag,
} from "antd";
import { ConsoleDrawer } from "../../../components/console/ConsoleDrawer";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { CopyId } from "../../../components/primitives";
import { formatDateTimeInput } from "../../../domain/dateTime";
import type { DeliveryMethod, FulfillmentMode } from "../../../generated/contracts";
import { useExpiryClock } from "../../../hooks/useExpiryClock";
import {
  formatMerchantClientError,
  useReviseClearanceLotMutation,
  type MerchantClearanceLotRecord,
} from "../../../queries/merchantQueries";
import type { SupplierItem } from "../../../types";
import { formatCategory } from "../../../utils/format";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import {
  ProductGalleryUploader,
  type GalleryImageItem,
} from "../ProductGalleryUploader";
import {
  createClearanceBlobRegistry,
  uploadClearanceGalleryFiles,
  type ClearanceBlobRegistry,
} from "./clearanceBlobGuard";
import { promotePrimaryGalleryImage } from "./clearanceCreateModel";
import {
  CLEARANCE_LOCATION_MAX_LENGTH,
  CLEARANCE_RESTOCK_REASON_MAX_LENGTH,
  CLEARANCE_TEXT_MAX_LENGTH,
  CLEARANCE_TITLE_MAX_LENGTH,
  CONDITION_OPTIONS,
  EXPIRY_DAY_PILLS,
  effectiveLotState,
  isClearanceLotReserved,
  isClearanceLotSoldTakeAll,
  isLotExpired,
  lotVisualProduct,
  statusLabel,
} from "./clearanceHelpers";
import { getClearanceResubmitGuard } from "./clearanceLotsModel";
import {
  createInitialClearanceReviseState,
  deriveReviseInitialInputs,
  isClearanceReviseDirty,
  validateClearanceReviseForm,
  type ClearanceReviseFormState,
} from "./clearanceReviseModel";

interface ClearanceReviseAntdValues {
  title: string;
  priceYuan: string;
  negotiable: boolean;
  condition: string;
  defects: string;
  sourceLocation: string;
  warrantyTerms: string;
  handoverTerms: string;
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostYuan: string;
  deliveryMethods: DeliveryMethod[];
  deliveryFeeYuan: string;
  expiresAt: string;
  baseUnit: string;
  unitsPerPackage: string;
}

export function ClearanceReviseDrawer({
  liveUserId,
  lot,
  suppliers,
  canEdit,
  canReadInventory,
  isMerchantActive = true,
  nowMs,
  onClose,
  onResubmit,
  onRestock,
  onRevised,
}: {
  liveUserId?: string;
  lot: MerchantClearanceLotRecord;
  suppliers: SupplierItem[];
  canEdit: boolean;
  canReadInventory: boolean;
  isMerchantActive?: boolean;
  nowMs?: number;
  onClose: () => void;
  onResubmit: () => Promise<void>;
  onRestock?: (quantity: number, reason: string) => Promise<void>;
  onRevised: (autoSuspended: boolean) => Promise<void>;
}) {
  const initialInputs = useMemo(() => deriveReviseInitialInputs(lot), [lot]);
  const initialState = useMemo(
    () => createInitialClearanceReviseState(lot, suppliers, initialInputs),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [formInstance] = Form.useForm<ClearanceReviseAntdValues>();
  const [images, setImages] = useState<GalleryImageItem[]>(
    () => initialState.images,
  );
  const [selectedExpiryDays, setSelectedExpiryDays] = useState<number | null>(
    null,
  );
  const [restockQuantity, setRestockQuantity] = useState<number | null>(1);
  const [restockReason, setRestockReason] = useState("");
  const [isDirty, setIsDirty] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState("");

  const mountedRef = useRef(true);
  const uploadingRef = useRef(false);
  const blobRegistryRef = useRef<ClearanceBlobRegistry | null>(null);

  const reviseMutation = useReviseClearanceLotMutation(
    liveUserId,
    lot.merchantId,
  );

  const fallbackExpiryList = useMemo(
    () =>
      nowMs === undefined && lot.listingState === "PUBLISHED" && !lot.expired
        ? [lot.expiresAt]
        : [],
    [lot.expired, lot.expiresAt, lot.listingState, nowMs],
  );
  const [fallbackNowMs] = useExpiryClock(fallbackExpiryList);
  const effectiveNowMs = nowMs ?? fallbackNowMs;

  const getBlobRegistry = (): ClearanceBlobRegistry => {
    if (!blobRegistryRef.current) {
      blobRegistryRef.current = createClearanceBlobRegistry();
    }
    return blobRegistryRef.current;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      blobRegistryRef.current?.revokeAll();
    };
  }, []);

  const showStock = canReadInventory && lot.hasInventory;
  const isPublished = lot.listingState === "PUBLISHED";
  const isSoldTakeAll = isClearanceLotSoldTakeAll(lot);
  const hasReserved = isClearanceLotReserved(lot);
  const canEditFields =
    canEdit && isMerchantActive && !isSoldTakeAll && !hasReserved;
  const expired = isLotExpired(lot, effectiveNowMs);
  const notExpired = !expired;
  const restockQuota = lot.refundRestockQuota ?? 0;
  const resubmitGuard = getClearanceResubmitGuard({
    lot,
    canEdit,
    isMerchantActive,
    nowMs: effectiveNowMs,
  });

  const watchedAllValues = Form.useWatch([], formInstance);
  const watchedCondition =
    Form.useWatch("condition", formInstance) ?? initialState.condition;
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

  const isBusy = reviseMutation.isPending || uploading || actionBusy;

  const clearFeedback = () => {
    setError("");
  };

  const assembleCurrentState = (): ClearanceReviseFormState => {
    const vals = formInstance.getFieldsValue(
      true,
    ) as Partial<ClearanceReviseAntdValues>;
    const fm = vals.fulfillmentMode ?? initialState.fulfillmentMode;
    const rawMethods =
      vals.deliveryMethods ?? Array.from(initialState.deliveryMethods);
    return {
      title: vals.title ?? "",
      priceYuan: vals.priceYuan == null ? "" : String(vals.priceYuan),
      negotiable: Boolean(vals.negotiable),
      condition: vals.condition ?? initialState.condition,
      defects: vals.defects ?? "",
      sourceLocation: vals.sourceLocation ?? "",
      warrantyTerms: vals.warrantyTerms ?? "",
      handoverTerms: vals.handoverTerms ?? "",
      fulfillmentMode: fm,
      supplierId: vals.supplierId ?? "",
      supplierSkuCode: vals.supplierSkuCode ?? "",
      supplierCostYuan: vals.supplierCostYuan ?? "",
      deliveryMethods:
        fm === "SUPPLIER_DROPSHIP"
          ? new Set(["SHIP"])
          : new Set(
              rawMethods.filter(
                (m): m is DeliveryMethod => m === "SHIP" || m === "PICKUP",
              ),
            ),
      deliveryFeeYuan:
        vals.deliveryFeeYuan == null ? "" : String(vals.deliveryFeeYuan),
      selectedExpiryDays,
      expiresAt: vals.expiresAt ?? initialState.expiresAt,
      baseUnit: vals.baseUnit ?? "",
      unitsPerPackage:
        vals.unitsPerPackage == null ? "" : String(vals.unitsPerPackage),
      images,
    };
  };

  const syncDirtyState = (nextRestockReason = restockReason) => {
    const vals = formInstance.getFieldsValue(
      true,
    ) as Partial<ClearanceReviseAntdValues>;
    const hasFormValues = Object.keys(vals).length > 0;
    const nextDirty =
      (canEditFields &&
        hasFormValues &&
        isClearanceReviseDirty(assembleCurrentState(), initialState)) ||
      Boolean(
        showStock && onRestock && restockQuota > 0 && nextRestockReason.trim(),
      );
    setIsDirty(nextDirty);
  };

  useEffect(() => {
    syncDirtyState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    watchedAllValues,
    images,
    selectedExpiryDays,
    restockReason,
    canEditFields,
    showStock,
    onRestock,
    restockQuota,
  ]);

  const addFiles = async (files: File[]) => {
    if (uploadingRef.current || isBusy) return;
    if (images.length + files.length > 8) {
      setError("最多保留 8 张实拍图片");
      return;
    }
    uploadingRef.current = true;
    setUploading(true);
    clearFeedback();
    try {
      const added = await uploadClearanceGalleryFiles(files, {
        isMounted: () => mountedRef.current,
        registry: getBlobRegistry(),
      });
      if (!added || !mountedRef.current) return;
      setImages((prev) => [...prev, ...added]);
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "图片上传失败"));
      }
    } finally {
      uploadingRef.current = false;
      if (mountedRef.current) {
        setUploading(false);
      }
    }
  };

  const removeImage = (id: string) => {
    clearFeedback();
    const target = images.find((item) => item.id === id);
    getBlobRegistry().revoke(target?.previewUrl);
    setImages((prev) => prev.filter((item) => item.id !== id));
  };

  const runRestock = async () => {
    if (!onRestock || isBusy) return;
    const qty = Number(restockQuantity);
    if (
      !restockReason.trim() ||
      !Number.isInteger(qty) ||
      qty < 1 ||
      qty > restockQuota
    ) {
      return;
    }
    setActionBusy(true);
    clearFeedback();
    try {
      await onRestock(qty, restockReason.trim());
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "返仓登记失败"));
      }
    } finally {
      if (mountedRef.current) setActionBusy(false);
    }
  };

  const handleResubmit = async () => {
    if (isBusy || resubmitGuard.disabled) return;
    setActionBusy(true);
    clearFeedback();
    try {
      await onResubmit();
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "重新提审失败"));
      }
    } finally {
      if (mountedRef.current) setActionBusy(false);
    }
  };

  const submitRevise = async () => {
    if (!canEditFields || isBusy) return;
    const assembled = assembleCurrentState();

    const validated = validateClearanceReviseForm({ form: assembled, lot });
    if (!validated.ok) {
      setError(validated.error);
      return;
    }

    clearFeedback();
    try {
      const outcome = await reviseMutation.submitAsync(validated.payload);
      if (!outcome.executed || !mountedRef.current) return;
      getBlobRegistry().handoffToCache(images);
      await onRevised(isPublished);
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "修订清仓批次失败"));
      }
    }
  };

  return (
    <ConsoleDrawer
      open
      size="large"
      title={`${canEditFields ? "编辑清仓批次" : "查看清仓批次"} · ${statusLabel(effectiveLotState(lot, effectiveNowMs))} · ${
        lot.saleMode === "TAKE_ALL" ? "整批打包" : "按件销售"
      }`}
      dirty={isDirty}
      busy={isBusy}
      error={error || undefined}
      dirtyConfirmTitle="当前修改的清仓批次内容尚未保存，确认放弃已编辑内容吗？"
      dirtyConfirmDescription="关闭后尚未提交的清仓批次修订内容将被丢弃。"
      onClose={onClose}
      footer={({ requestClose }) => (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button disabled={isBusy} onClick={requestClose}>
            关闭
          </Button>
          {resubmitGuard.visible && (
            <Button
              disabled={isBusy || resubmitGuard.disabled}
              loading={actionBusy}
              title={resubmitGuard.reason}
              onClick={() => void handleResubmit()}
            >
              直接重新提审
            </Button>
          )}
          {canEditFields && (
            <Button
              type="primary"
              disabled={uploading || actionBusy}
              loading={reviseMutation.isPending}
              onClick={() => void submitRevise()}
            >
              {isPublished ? "下架并保存修改" : "保存修订并重新送审"}
            </Button>
          )}
        </div>
      )}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-lg border border-line bg-canvas-subtle p-3">
          <MerchantProductVisual product={lotVisualProduct(lot)} />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="truncate text-console font-semibold text-ink-primary">
              {lot.title}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-caption text-ink-muted">
              <CopyId id={lot.lotId} />
              <span>·</span>
              <span>{formatCategory(lot.category)}</span>
            </div>
          </div>
        </div>

        <Row gutter={[10, 10]}>
          <Col span={6}>
            <Card size="small" className="border-line bg-canvas-subtle">
              <Statistic
                title={<span className="text-caption text-ink-muted">当前可售</span>}
                value={showStock ? Math.max(0, lot.onHand - lot.reserved) : "—"}
              />
            </Card>
          </Col>
          <Col span={6}>
            <Card size="small" className="border-line bg-canvas-subtle">
              <Statistic
                title={<span className="text-caption text-ink-muted">锁定待发</span>}
                value={showStock ? lot.reserved : "—"}
              />
            </Card>
          </Col>
          <Col span={6}>
            <Card size="small" className="border-line bg-canvas-subtle">
              <Statistic
                title={<span className="text-caption text-ink-muted">已售出</span>}
                value={showStock ? lot.sold : "—"}
              />
            </Card>
          </Col>
          <Col span={6}>
            <Card size="small" className="border-line bg-canvas-subtle">
              <Statistic
                title={<span className="text-caption text-ink-muted">实物总数</span>}
                value={showStock ? lot.onHand : "—"}
              />
            </Card>
          </Col>
        </Row>

        {showStock && restockQuota > 0 && !onRestock && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-canvas-subtle px-3 py-2 text-dense text-ink-secondary">
            <span>退款可返仓额度：{restockQuota}</span>
          </div>
        )}

        {showStock && onRestock && restockQuota > 0 && (
          <Card
            size="small"
            title="退款实物返仓登记"
            extra={
              <Tag color="orange" variant="filled" className="m-0 font-medium">
                可返仓额度 {restockQuota}
              </Tag>
            }
            className="border-brand-merchant-border bg-brand-merchant-soft"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <div className="mb-1 text-caption font-medium text-ink-secondary">
                  核实返仓数量
                </div>
                <InputNumber
                  min={1}
                  max={restockQuota}
                  precision={0}
                  value={restockQuantity}
                  onChange={(val) => {
                    clearFeedback();
                    setRestockQuantity(val);
                  }}
                  className="w-full"
                />
              </div>
              <div className="sm:col-span-2">
                <div className="mb-1 text-caption font-medium text-ink-secondary">
                  返仓原因
                </div>
                <div className="flex gap-2">
                  <Input
                    maxLength={CLEARANCE_RESTOCK_REASON_MAX_LENGTH}
                    value={restockReason}
                    onChange={(e) => {
                      clearFeedback();
                      const nextValue = e.target.value;
                      setRestockReason(nextValue);
                      syncDirtyState(nextValue);
                    }}
                    placeholder="填写仓库验收返仓说明"
                  />
                  <Button
                    type="primary"
                    loading={actionBusy}
                    disabled={
                      isBusy ||
                      !restockReason.trim() ||
                      restockQuantity == null ||
                      !Number.isInteger(restockQuantity) ||
                      restockQuantity < 1 ||
                      restockQuantity > restockQuota
                    }
                    onClick={() => void runRestock()}
                  >
                    确认实物返仓
                  </Button>
                </div>
              </div>
            </div>
          </Card>
        )}

        {!canReadInventory && (
          <Alert
            type="info"
            showIcon
            title="当前岗位无库存查看权限，库存数量不予展示。"
          />
        )}
        {!isMerchantActive && (
          <Alert
            type="warning"
            showIcon
            title="当前店铺处于暂停营业状态，暂不可保存修订或重新提审。"
          />
        )}
        {isPublished && canEditFields && (
          <Alert
            type="info"
            showIcon
            title="保存修改将原子下架并重新送审（校验未通过时不影响当前线上在售状态）。"
          />
        )}
        {(hasReserved || isSoldTakeAll) && (
          <Alert
            type="warning"
            showIcon
            title={
              hasReserved
                ? "当前存在未发完订单锁定库存，暂不可修改批次内容"
                : "整批打包批次已售出，不可修改"
            }
          />
        )}
        {expired &&
          (lot.listingState === "SUSPENDED" ||
            lot.listingState === "REJECTED") &&
          canEditFields && (
            <Alert
              type="warning"
              showIcon
              title="当前批次已过截止有效期，请先延长截止有效期后点击「保存修订并重新送审」。"
            />
          )}
        {lot.reviewReason && (
          <Alert
            type={
              lot.listingState === "REJECTED" ||
              lot.listingState === "SUSPENDED"
                ? "warning"
                : "info"
            }
            showIcon
            title={`审核说明：${lot.reviewReason}`}
          />
        )}

        <Card
          size="small"
          title="包含物品明细"
          className="border-line shadow-2xs"
        >
          <div className="space-y-1.5">
            {lot.assets.map((asset) => (
              <div
                key={asset.assetRef}
                className="flex items-center justify-between rounded border border-line bg-canvas-subtle px-3 py-1.5 text-console"
              >
                <span className="font-medium text-ink-primary">
                  {asset.name}
                </span>
                <strong className="text-ink-secondary">
                  {asset.quantity} {asset.unit}
                </strong>
              </div>
            ))}
          </div>
        </Card>

        <Form<ClearanceReviseAntdValues>
          form={formInstance}
          layout="vertical"
          initialValues={{
            title: initialState.title,
            priceYuan: initialState.priceYuan,
            negotiable: initialState.negotiable,
            condition: initialState.condition,
            defects: initialState.defects,
            sourceLocation: initialState.sourceLocation,
            warrantyTerms: initialState.warrantyTerms,
            handoverTerms: initialState.handoverTerms,
            fulfillmentMode: initialState.fulfillmentMode,
            supplierId: initialState.supplierId,
            supplierSkuCode: initialState.supplierSkuCode,
            supplierCostYuan: initialState.supplierCostYuan,
            deliveryMethods: Array.from(initialState.deliveryMethods),
            deliveryFeeYuan: initialState.deliveryFeeYuan,
            expiresAt: initialState.expiresAt,
            baseUnit: initialState.baseUnit ?? "",
            unitsPerPackage: initialState.unitsPerPackage ?? "",
          }}
          onValuesChange={() => {
            clearFeedback();
            syncDirtyState();
          }}
        >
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
          <Form.Item name="condition" hidden>
            <Input />
          </Form.Item>

          <div className="mb-4">
            <FulfillmentModeFields
              mode={watchedFulfillmentMode}
              supplierId={watchedSupplierId}
              supplierSkuCode={watchedSupplierSkuCode}
              supplierCostYuan={watchedSupplierCostYuan}
              suppliers={suppliers}
              disabled={!canEditFields}
              onModeChange={(nextMode) => {
                clearFeedback();
                const firstActiveId =
                  suppliers.find((s) => s.state === "ACTIVE")?.id ?? "";
                const patch: Partial<ClearanceReviseAntdValues> = {
                  fulfillmentMode: nextMode,
                };
                if (nextMode === "SUPPLIER_DROPSHIP") {
                  patch.deliveryMethods = ["SHIP"];
                  if (!watchedSupplierId && firstActiveId) {
                    patch.supplierId = firstActiveId;
                  }
                }
                formInstance.setFieldsValue(patch);
              }}
              onSupplierIdChange={(val) => {
                clearFeedback();
                formInstance.setFieldsValue({ supplierId: val });
              }}
              onSupplierSkuCodeChange={(val) => {
                clearFeedback();
                formInstance.setFieldsValue({ supplierSkuCode: val });
              }}
              onSupplierCostYuanChange={(val) => {
                clearFeedback();
                formInstance.setFieldsValue({ supplierCostYuan: val });
              }}
            />
          </div>

          <Card
            size="small"
            title="价格与披露条款修订"
            className="border-line shadow-2xs"
          >
            <Form.Item name="title" label="批次标题" required>
              <Input
                maxLength={CLEARANCE_TITLE_MAX_LENGTH}
                disabled={!canEditFields}
                aria-label="修订批次标题"
              />
            </Form.Item>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Form.Item
                name="priceYuan"
                label={
                  lot.saleMode === "TAKE_ALL"
                    ? "整批价格（元）"
                    : "单件价格（元）"
                }
                required
              >
                <Input
                  prefix="¥"
                  disabled={!canEditFields}
                  inputMode="decimal"
                  aria-label="修订清仓价格"
                />
              </Form.Item>

              <Form.Item name="deliveryFeeYuan" label="单笔运费（元）">
                <Input
                  prefix="¥"
                  disabled={!canEditFields}
                  inputMode="decimal"
                />
              </Form.Item>
            </div>

            {lot.saleMode === "PIECE" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Form.Item name="baseUnit" label="基础计量单位（选填）">
                  <Input
                    maxLength={30}
                    disabled={!canEditFields}
                    aria-label="修订清仓基础计量单位"
                    placeholder="如：瓶、盒（留空同销售单位）"
                  />
                </Form.Item>
                <Form.Item
                  name="unitsPerPackage"
                  label={`每 ${lot.assets[0]?.unit || "件"} 含基础单位数（选填）`}
                >
                  <Input
                    disabled={!canEditFields}
                    inputMode="numeric"
                    aria-label="修订清仓包装换算比"
                    placeholder="如：24（留空或填1为单层）"
                  />
                </Form.Item>
              </div>
            )}

            <div className="mb-3">
              <div className="mb-1.5 text-dense font-medium text-ink-secondary">
                成色等级
              </div>
              <Space size={[6, 6]} wrap>
                {CONDITION_OPTIONS.map((opt) => (
                  <Tag
                    key={opt.code}
                    color={watchedCondition === opt.code ? "orange" : "default"}
                    className={[
                      "m-0 select-none",
                      canEditFields
                        ? "cursor-pointer"
                        : "cursor-not-allowed opacity-60",
                    ].join(" ")}
                    onClick={() => {
                      if (canEditFields) {
                        clearFeedback();
                        formInstance.setFieldsValue({ condition: opt.code });
                      }
                    }}
                  >
                    {opt.pill}
                  </Tag>
                ))}
              </Space>
            </div>

            <div className="mb-3">
              <div className="mb-1.5 text-console font-medium text-ink-primary">
                截止有效期
              </div>
              {canEditFields && (
                <Space size={[6, 6]} wrap className="mb-2">
                  {EXPIRY_DAY_PILLS.map((days) => (
                    <Tag
                      key={days}
                      color={selectedExpiryDays === days ? "orange" : "default"}
                      className="m-0 cursor-pointer select-none"
                      onClick={() => {
                        clearFeedback();
                        setSelectedExpiryDays(days);
                        formInstance.setFieldsValue({
                          expiresAt: formatDateTimeInput(
                            new Date(Date.now() + days * 86400_000),
                          ),
                        });
                      }}
                    >
                      顺延 {days} 天
                    </Tag>
                  ))}
                </Space>
              )}
              <Form.Item name="expiresAt" noStyle>
                <Input
                  type="datetime-local"
                  disabled={!canEditFields}
                  aria-label="修订截止有效期"
                  onChange={() => {
                    clearFeedback();
                    setSelectedExpiryDays(null);
                  }}
                />
              </Form.Item>
            </div>

            <Form.Item name="defects" label="成色与瑕疵说明" required>
              <Input.TextArea
                rows={2}
                maxLength={CLEARANCE_TEXT_MAX_LENGTH}
                disabled={!canEditFields}
                aria-label="修订成色与瑕疵说明"
              />
            </Form.Item>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Form.Item name="sourceLocation" label="货源存放地点" required>
                <Input
                  maxLength={CLEARANCE_LOCATION_MAX_LENGTH}
                  disabled={!canEditFields}
                  aria-label="修订货源存放地点"
                />
              </Form.Item>
              <Form.Item name="handoverTerms" label="交接说明" required>
                <Input
                  maxLength={CLEARANCE_TEXT_MAX_LENGTH}
                  disabled={!canEditFields}
                  aria-label="修订交接说明"
                />
              </Form.Item>
            </div>

            <Form.Item name="warrantyTerms" label="售后说明" required>
              <Input.TextArea
                rows={2}
                maxLength={CLEARANCE_TEXT_MAX_LENGTH}
                disabled={!canEditFields}
                aria-label="修订售后说明"
              />
            </Form.Item>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Form.Item name="negotiable" valuePropName="checked">
                <Checkbox disabled={!canEditFields}>
                  支持买家在线议价
                </Checkbox>
              </Form.Item>
              <Form.Item name="deliveryMethods" label="交付方式">
                <Checkbox.Group
                  disabled={!canEditFields}
                  options={[
                    { label: "快递发货", value: "SHIP" as DeliveryMethod },
                    {
                      label: "到店自提",
                      value: "PICKUP" as DeliveryMethod,
                      disabled:
                        !canEditFields ||
                        watchedFulfillmentMode === "SUPPLIER_DROPSHIP",
                    },
                  ]}
                />
              </Form.Item>
            </div>

            <ProductGalleryUploader
              images={images}
              listingId={lot.listingId}
              isPublished={isPublished}
              notExpired={notExpired}
              disabled={!canEditFields}
              uploading={uploading}
              onAddFiles={addFiles}
              onSetPrimary={(id) => {
                clearFeedback();
                setImages((prev) => promotePrimaryGalleryImage(prev, id));
              }}
              onRemove={removeImage}
            />
          </Card>
        </Form>
      </div>
    </ConsoleDrawer>
  );
}
