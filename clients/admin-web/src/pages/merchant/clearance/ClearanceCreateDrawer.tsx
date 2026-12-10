import { useEffect, useMemo, useRef, useState } from "react";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Drawer,
  Form,
  Input,
  Segmented,
  Select,
  Space,
  Tag,
} from "antd";
import { formatDateTimeInput } from "../../../domain/dateTime";
import {
  UNIT_MAX_LENGTH,
  saveRecentCustomUnit,
} from "../../../domain/unitDictionary";
import type { DeliveryMethod, FulfillmentMode } from "../../../generated/contracts";
import {
  formatMerchantClientError,
  useCreateClearanceLotMutation,
} from "../../../queries/merchantQueries";
import type { CategoryOption, SupplierItem } from "../../../types";
import { formatCategory } from "../../../utils/format";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import {
  ProductGalleryUploader,
  type GalleryImageItem,
} from "../ProductGalleryUploader";
import { UnitFieldAssist } from "../shared/UnitFieldAssist";
import {
  createClearanceBlobRegistry,
  uploadClearanceGalleryFiles,
  type ClearanceBlobRegistry,
} from "./clearanceBlobGuard";
import {
  createInitialClearanceCreateState,
  promotePrimaryGalleryImage,
  validateClearanceCreateForm,
  type BundleAssetDraft,
  type ClearanceCreateFormState,
} from "./clearanceCreateModel";
import {
  CLEARANCE_UNIT_PILLS,
  CONDITION_OPTIONS,
  EXPIRY_DAY_PILLS,
} from "./clearanceHelpers";

interface ClearanceCreateAntdValues {
  saleMode: "PIECE" | "TAKE_ALL";
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostYuan: string;
  category: string;
  title: string;
  priceYuan: string;
  negotiable: boolean;
  pieceUnit: string;
  initialStock: string;
  bundleAssets: BundleAssetDraft[];
  condition: string;
  defects: string;
  sourceLocation: string;
  warrantyTerms: string;
  handoverTerms: string;
  manufactureYear: string;
  ownershipAgreed: boolean;
  deliveryMethods: DeliveryMethod[];
  deliveryFeeYuan: string;
  expiresAt: string;
}

export function ClearanceCreateDrawer({
  liveUserId,
  merchantId,
  categoryOptions,
  approvedCategories,
  suppliers,
  canCreate,
  onClose,
  onCreated,
}: {
  liveUserId?: string;
  merchantId: string;
  categoryOptions: CategoryOption[];
  approvedCategories: string[];
  suppliers: SupplierItem[];
  canCreate: boolean;
  onClose: () => void;
  onCreated: () => Promise<void> | void;
}) {
  const selectableCategories = useMemo(() => {
    if (!approvedCategories.length) return categoryOptions;
    const matched = categoryOptions.filter((item) =>
      approvedCategories.includes(item.code),
    );
    return matched.length > 0 ? matched : categoryOptions;
  }, [categoryOptions, approvedCategories]);

  const seedSuffix = useMemo(() => Date.now().toString(36).toUpperCase(), []);
  const initialState = useMemo(
    () =>
      createInitialClearanceCreateState(
        selectableCategories[0]?.code ?? "EQUIPMENT",
        suppliers,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [formInstance] = Form.useForm<ClearanceCreateAntdValues>();
  const [images, setImages] = useState<GalleryImageItem[]>(
    () => initialState.images,
  );
  const [selectedExpiryDays, setSelectedExpiryDays] = useState<number | null>(
    initialState.selectedExpiryDays,
  );
  const [showMoreTerms, setShowMoreTerms] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  const mountedRef = useRef(true);
  const uploadingRef = useRef(false);
  const blobRegistryRef = useRef<ClearanceBlobRegistry | null>(null);

  const createLotMutation = useCreateClearanceLotMutation(
    liveUserId,
    merchantId,
  );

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

  const watchedSaleMode =
    Form.useWatch("saleMode", formInstance) ?? initialState.saleMode;
  const watchedCategory =
    Form.useWatch("category", formInstance) ?? initialState.category;
  const watchedPieceUnit =
    Form.useWatch("pieceUnit", formInstance) ?? initialState.pieceUnit;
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

  useEffect(() => {
    if (
      selectableCategories.length > 0 &&
      !selectableCategories.some((c) => c.code === watchedCategory)
    ) {
      formInstance.setFieldsValue({ category: selectableCategories[0].code });
    }
  }, [formInstance, selectableCategories, watchedCategory]);

  const isBusy = createLotMutation.isPending || uploading;

  const addFiles = async (files: File[]) => {
    if (uploadingRef.current || isBusy) return;
    if (images.length + files.length > 8) {
      setError("最多可上传 8 张清仓实拍图片");
      return;
    }
    uploadingRef.current = true;
    setError("");
    setUploading(true);
    try {
      const next = await uploadClearanceGalleryFiles(files, {
        isMounted: () => mountedRef.current,
        registry: getBlobRegistry(),
      });
      if (!next || !mountedRef.current) return;
      setImages((prev) => [...prev, ...next]);
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "实拍图片上传失败"));
      }
    } finally {
      uploadingRef.current = false;
      if (mountedRef.current) {
        setUploading(false);
      }
    }
  };

  const removeImage = (id: string) => {
    const target = images.find((item) => item.id === id);
    getBlobRegistry().revoke(target?.previewUrl);
    setImages((prev) => prev.filter((item) => item.id !== id));
  };

  const submit = async () => {
    if (isBusy) return;
    const vals = formInstance.getFieldsValue(true) as Partial<ClearanceCreateAntdValues>;
    const fm = vals.fulfillmentMode ?? initialState.fulfillmentMode;
    const rawMethods = vals.deliveryMethods ?? Array.from(initialState.deliveryMethods);
    const assembled: ClearanceCreateFormState = {
      saleMode: vals.saleMode ?? initialState.saleMode,
      fulfillmentMode: fm,
      supplierId: vals.supplierId ?? "",
      supplierSkuCode: vals.supplierSkuCode ?? "",
      supplierCostYuan: vals.supplierCostYuan ?? "",
      category: vals.category ?? initialState.category,
      title: vals.title ?? "",
      priceYuan: String(vals.priceYuan ?? initialState.priceYuan),
      negotiable: Boolean(vals.negotiable),
      pieceUnit: vals.pieceUnit ?? initialState.pieceUnit,
      initialStock: String(vals.initialStock ?? initialState.initialStock),
      bundleAssets: vals.bundleAssets ?? initialState.bundleAssets,
      condition: vals.condition ?? initialState.condition,
      defects: vals.defects ?? "",
      sourceLocation: vals.sourceLocation ?? initialState.sourceLocation,
      warrantyTerms: vals.warrantyTerms ?? initialState.warrantyTerms,
      handoverTerms: vals.handoverTerms ?? initialState.handoverTerms,
      manufactureYear: String(vals.manufactureYear ?? ""),
      ownershipAgreed: Boolean(vals.ownershipAgreed),
      deliveryMethods:
        fm === "SUPPLIER_DROPSHIP"
          ? new Set(["SHIP"])
          : new Set(
              rawMethods.filter(
                (m): m is DeliveryMethod => m === "SHIP" || m === "PICKUP",
              ),
            ),
      deliveryFeeYuan: String(vals.deliveryFeeYuan ?? "0"),
      selectedExpiryDays,
      expiresAt: vals.expiresAt ?? initialState.expiresAt,
      images,
    };

    const validated = validateClearanceCreateForm({
      form: assembled,
      merchantId,
      seedSuffix,
      canCreate,
    });
    if (!validated.ok) {
      setError(validated.error);
      return;
    }

    setError("");
    try {
      const outcome = await createLotMutation.submitAsync(validated.payload);
      if (!outcome.executed || !mountedRef.current) return;
      getBlobRegistry().handoffToCache(images);
      await onCreated();
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantClientError(cause, "发布清仓批次失败"));
      }
    }
  };

  return (
    <Drawer
      open
      size="large"
      title="发布清仓批次"
      onClose={() => !isBusy && onClose()}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button disabled={isBusy} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            disabled={!canCreate || uploading}
            loading={createLotMutation.isPending}
            onClick={() => void submit()}
          >
            确认发布清仓批次
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Form<ClearanceCreateAntdValues>
          form={formInstance}
          layout="vertical"
          initialValues={{
            saleMode: initialState.saleMode,
            fulfillmentMode: initialState.fulfillmentMode,
            supplierId: initialState.supplierId,
            supplierSkuCode: initialState.supplierSkuCode,
            supplierCostYuan: initialState.supplierCostYuan,
            category: initialState.category,
            title: initialState.title,
            priceYuan: initialState.priceYuan,
            negotiable: initialState.negotiable,
            pieceUnit: initialState.pieceUnit,
            initialStock: initialState.initialStock,
            bundleAssets: initialState.bundleAssets,
            condition: initialState.condition,
            defects: initialState.defects,
            sourceLocation: initialState.sourceLocation,
            warrantyTerms: initialState.warrantyTerms,
            handoverTerms: initialState.handoverTerms,
            manufactureYear: initialState.manufactureYear,
            ownershipAgreed: initialState.ownershipAgreed,
            deliveryMethods: Array.from(initialState.deliveryMethods),
            deliveryFeeYuan: initialState.deliveryFeeYuan,
            expiresAt: initialState.expiresAt,
          }}
          onValuesChange={() => setError("")}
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
              onModeChange={(nextMode) => {
                const firstActiveId =
                  suppliers.find((s) => s.state === "ACTIVE")?.id ?? "";
                const patch: Partial<ClearanceCreateAntdValues> = {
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
              onSupplierIdChange={(val) =>
                formInstance.setFieldsValue({ supplierId: val })
              }
              onSupplierSkuCodeChange={(val) =>
                formInstance.setFieldsValue({ supplierSkuCode: val })
              }
              onSupplierCostYuanChange={(val) =>
                formInstance.setFieldsValue({ supplierCostYuan: val })
              }
            />
          </div>

          <Card
            size="small"
            title="售卖方式与清仓定价"
            className="mb-4 border-line shadow-2xs"
          >
            <Form.Item name="saleMode" label="售卖方式">
              <Segmented<"PIECE" | "TAKE_ALL">
                block
                options={[
                  { label: "按件销售（同款逐件购买）", value: "PIECE" },
                  { label: "整批打包（一单打包买断）", value: "TAKE_ALL" },
                ]}
              />
            </Form.Item>

            <Form.Item name="title" label="清仓标题" required>
              <Input
                aria-label="清仓批次标题"
                placeholder={
                  watchedSaleMode === "TAKE_ALL"
                    ? "例如：门店升级撤场商用冷柜与不锈钢货架整批转让"
                    : "例如：全新尾货铝合金折叠梯 5 步加厚款清仓"
                }
              />
            </Form.Item>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Form.Item name="category" label="所属分类" required>
                <Select
                  aria-label="清仓批次分类"
                  options={selectableCategories.map((c) => ({
                    value: c.code,
                    label: c.name || formatCategory(c.code),
                  }))}
                />
              </Form.Item>

              <Form.Item
                name="priceYuan"
                label={
                  watchedSaleMode === "TAKE_ALL"
                    ? "整批打包总价（元）"
                    : "单件清仓价（元）"
                }
                required
              >
                <Input
                  prefix="¥"
                  inputMode="decimal"
                  aria-label="清仓价格"
                />
              </Form.Item>

              {watchedSaleMode === "PIECE" && (
                <>
                  <Form.Item
                    name="initialStock"
                    label="可售数量"
                    required
                  >
                    <Input
                      inputMode="numeric"
                      suffix={watchedPieceUnit || "件"}
                      aria-label="清仓初始库存"
                    />
                  </Form.Item>

                  <Form.Item name="pieceUnit" label="计价单位" required>
                    <Input
                      maxLength={UNIT_MAX_LENGTH}
                      aria-label="按件资产单位"
                      placeholder="如：台、件、组、套"
                      onBlur={() => {
                        if (watchedPieceUnit.trim()) {
                          saveRecentCustomUnit(
                            watchedPieceUnit,
                            "clearance",
                            CLEARANCE_UNIT_PILLS,
                          );
                        }
                      }}
                    />
                  </Form.Item>

                  <div className="-mt-2 sm:col-span-2">
                    <UnitFieldAssist
                      value={watchedPieceUnit}
                      builtInUnits={CLEARANCE_UNIT_PILLS}
                      storageScope="clearance"
                      onSelectUnit={(next) =>
                        formInstance.setFieldsValue({ pieceUnit: next })
                      }
                    />
                  </div>
                </>
              )}
            </div>

            <Form.Item
              name="negotiable"
              valuePropName="checked"
              className="mb-0"
            >
              <Checkbox>支持买家在线议价</Checkbox>
            </Form.Item>
          </Card>

          {watchedSaleMode === "TAKE_ALL" && (
            <Card
              size="small"
              title="整批包含物品明细"
              extra={
                <span className="text-caption text-ink-muted">
                  填写每项资产名称、数量与单位
                </span>
              }
              className="mb-4 border-line shadow-2xs"
            >
              <Form.List name="bundleAssets">
                {(fields, { add, remove }) => (
                  <div className="space-y-2.5">
                    {fields.map((field, index) => (
                      <div
                        key={field.key}
                        className="grid grid-cols-12 items-center gap-2"
                      >
                        <div className="col-span-6">
                          <Form.Item name={[field.name, "name"]} noStyle>
                            <Input
                              placeholder="物品名称（如：立式双门冷柜 500L）"
                              aria-label={`资产行${index + 1}名称`}
                            />
                          </Form.Item>
                        </div>
                        <div className="col-span-3">
                          <Form.Item name={[field.name, "quantity"]} noStyle>
                            <Input
                              inputMode="numeric"
                              placeholder="数量"
                              aria-label={`资产行${index + 1}数量`}
                            />
                          </Form.Item>
                        </div>
                        <div className="col-span-2">
                          <Form.Item name={[field.name, "unit"]} noStyle>
                            <Input
                              placeholder="单位"
                              aria-label={`资产行${index + 1}单位`}
                            />
                          </Form.Item>
                        </div>
                        <div className="col-span-1 text-right">
                          <Button
                            type="text"
                            size="small"
                            danger
                            disabled={fields.length <= 1}
                            icon={<DeleteOutlined />}
                            aria-label={`删除资产行${index + 1}`}
                            onClick={() => remove(field.name)}
                          />
                        </div>
                      </div>
                    ))}
                    <Button
                      type="dashed"
                      size="small"
                      icon={<PlusOutlined />}
                      onClick={() =>
                        add({ name: "", quantity: "1", unit: "台" })
                      }
                    >
                      添加一项物品
                    </Button>
                  </div>
                )}
              </Form.List>
            </Card>
          )}

          <Card
            size="small"
            title="成色披露、实拍凭证与交付设置"
            className="border-line shadow-2xs"
          >
            <div className="mb-3">
              <div className="mb-1.5 text-dense font-medium text-ink-secondary">
                点选成色等级自动填充说明（可按实况微调）
              </div>
              <Space size={[6, 6]} wrap>
                {CONDITION_OPTIONS.map((opt) => (
                  <Tag
                    key={opt.code}
                    color={watchedCondition === opt.code ? "orange" : "default"}
                    className="m-0 cursor-pointer select-none"
                    onClick={() =>
                      formInstance.setFieldsValue({
                        condition: opt.code,
                        defects: opt.defaultDefects,
                      })
                    }
                  >
                    {opt.pill}
                  </Tag>
                ))}
              </Space>
            </div>

            <Form.Item name="defects" label="成色与瑕疵说明" required>
              <Input.TextArea rows={2} aria-label="瑕疵说明" />
            </Form.Item>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Form.Item name="deliveryMethods" label="交付方式" required>
                <Checkbox.Group
                  options={[
                    { label: "快递发货", value: "SHIP" as DeliveryMethod },
                    {
                      label: "到店自提",
                      value: "PICKUP" as DeliveryMethod,
                      disabled: watchedFulfillmentMode === "SUPPLIER_DROPSHIP",
                    },
                  ]}
                />
              </Form.Item>

              <Form.Item name="deliveryFeeYuan" label="运费（元）">
                <Input
                  prefix="¥"
                  inputMode="decimal"
                  aria-label="清仓运费"
                />
              </Form.Item>
            </div>

            <div className="mb-3">
              <ProductGalleryUploader
                images={images}
                uploading={uploading}
                label="上传清仓实拍照片"
                onAddFiles={addFiles}
                onSetPrimary={(id) =>
                  setImages((prev) => promotePrimaryGalleryImage(prev, id))
                }
                onRemove={removeImage}
              />
            </div>

            <div className="mb-3">
              <div className="mb-1.5 text-console font-medium text-ink-primary">
                清仓截止有效期
              </div>
              <Space size={[6, 6]} wrap className="mb-2">
                {EXPIRY_DAY_PILLS.map((days) => (
                  <Tag
                    key={days}
                    color={selectedExpiryDays === days ? "orange" : "default"}
                    className="m-0 cursor-pointer select-none"
                    onClick={() => {
                      setSelectedExpiryDays(days);
                      formInstance.setFieldsValue({
                        expiresAt: formatDateTimeInput(
                          new Date(Date.now() + days * 86400_000),
                        ),
                      });
                    }}
                  >
                    {days} 天有效
                  </Tag>
                ))}
              </Space>
              <Form.Item name="expiresAt" noStyle>
                <Input
                  type="datetime-local"
                  aria-label="批次有效期"
                  onChange={() => setSelectedExpiryDays(null)}
                />
              </Form.Item>
            </div>

            <Button
              type="link"
              size="small"
              className="mb-2 h-auto p-0 text-dense"
              onClick={() => setShowMoreTerms((prev) => !prev)}
            >
              存放地点与交接售后说明（已填默认条款）{" "}
              {showMoreTerms ? "▴" : "▾"}
            </Button>

            {showMoreTerms && (
              <div className="mb-3 grid grid-cols-1 gap-3 rounded-md border border-line bg-canvas-subtle p-3 sm:grid-cols-2">
                <Form.Item
                  name="sourceLocation"
                  label="货源存放地点"
                  className="mb-0"
                >
                  <Input aria-label="货源与存放地" />
                </Form.Item>
                <Form.Item
                  name="manufactureYear"
                  label="出厂年份（选填）"
                  className="mb-0"
                >
                  <Input
                    inputMode="numeric"
                    placeholder="如：2024"
                    aria-label="出厂年份"
                  />
                </Form.Item>
                <Form.Item
                  name="handoverTerms"
                  label="交接说明"
                  className="mb-0 sm:col-span-2"
                >
                  <Input aria-label="交接条款" />
                </Form.Item>
                <Form.Item
                  name="warrantyTerms"
                  label="售后说明"
                  className="mb-0 sm:col-span-2"
                >
                  <Input aria-label="质保与售后条款" />
                </Form.Item>
              </div>
            )}

            <Form.Item
              name="ownershipAgreed"
              valuePropName="checked"
              className="mb-0"
            >
              <Checkbox>
                我确认本店对所发布清仓物资享有合法完整处分权，无任何权属争议
              </Checkbox>
            </Form.Item>
          </Card>
        </Form>

        {error && <Alert type="error" showIcon title={error} />}
      </div>
    </Drawer>
  );
}
