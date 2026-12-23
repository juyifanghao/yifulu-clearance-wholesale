import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BRAND } from "../../generated/brand";
import {
  CopyOutlined,
  ExportOutlined,
  PlusOutlined,
  ReloadOutlined,
  ShopOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Empty,
  Form,
  Input,
  Popconfirm,
  Skeleton,
  Space,
  Table,
  Tabs,
  Tag,
  Upload,
  type TableProps,
} from "antd";
import {
  ConsoleEvidencePreviewGroup,
  validateEvidenceFile,
} from "../../components/console/ConsoleEvidenceUpload";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { CopyId } from "../../components/primitives";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  type AccessContext,
} from "../../domain/accessControl";
import {
  MERCHANT_SELLER_TYPE_META,
  formatMerchantClientError,
  normalizeMerchantSellerType,
  uploadMerchantProductEvidence,
  useMerchantPickupPointsQuery,
  useMerchantQualificationQuery,
  useMerchantStorefrontQuery,
  useSaveMerchantStorefrontMutation,
  useUpdateMerchantPickupPointMutation,
  type MerchantPickupPointItem,
} from "../../queries/merchantQueries";
import { api } from "../../services/api";
import { shopLogoUrl } from "../../services/buyerClient";
import type { LiveUser, ShopInfo, ToastMessage } from "../../types";
import { copyTextToClipboard } from "../../utils/clipboard";
import { formatCategories } from "../../utils/format";
import { PickupPointModal } from "./store-settings/PickupPointModal";
import { StorefrontFreightPolicyCard } from "./store-settings/StorefrontFreightPolicyCard";
import {
  formatPickupPointCopyText,
  resolveStoreSettingsPermissions,
  validateStorefrontSaveInput,
  type StorefrontFormValues,
} from "./store-settings/storeProfileReducer";

export function StoreSettingsPage({
  merchantId,
  merchantName,
  merchantState,
  liveUser,
  shopInfo,
  access = ANONYMOUS_ACCESS,
  onShopSaved,
  onNotify,
}: {
  merchantId?: string;
  merchantName: string;
  merchantState?: string;
  liveUser?: LiveUser | null;
  shopInfo?: ShopInfo | null;
  access?: AccessContext;
  onShopSaved?: (next: ShopInfo) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const currentMerchant = liveUser?.merchants.find(
    (m) => !merchantId || m.id === merchantId,
  ) as (LiveUser["merchants"][number] & { sellerType?: string }) | undefined;

  const effectiveMerchantId =
    merchantId || currentMerchant?.id || shopInfo?.merchantId || "";
  const initialSellerType = normalizeMerchantSellerType(
    currentMerchant?.sellerType,
  );

  const {
    canEditShop,
    canReadPickupPoints,
    canManagePickupPoints,
    canSaveStorefrontState,
    isMerchantActive,
  } = resolveStoreSettingsPermissions(access, merchantState);
  const canReadCatalog = canReadWorkspaceResource(access, "products");
  const isMerchantOwner =
    (access.kind === "authenticated" &&
      access.scope === "merchant" &&
      access.isMerchantOwner) ||
    Boolean(currentMerchant?.owner);
  const canViewQualificationOriginal = isMerchantOwner && canEditShop;

  const matchedShopInfo =
    shopInfo && shopInfo.merchantId === effectiveMerchantId ? shopInfo : null;

  const [form] = Form.useForm<StorefrontFormValues>();
  const [activeTab, setActiveTab] = useState<
    "profile" | "freight" | "pickup" | "qualification"
  >("profile");
  const [userEdited, setUserEdited] = useState(false);
  const [logoRef, setLogoRef] = useState<string>(
    () => matchedShopInfo?.logoRef ?? "",
  );
  const [logoPreview, setLogoPreview] = useState<string | null>(() =>
    matchedShopInfo?.logoRef
      ? effectiveMerchantId
        ? shopLogoUrl(effectiveMerchantId, matchedShopInfo.logoRef)
        : (api.getCachedEvidenceUrl(matchedShopInfo.logoRef) ?? null)
      : null,
  );
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [shopError, setShopError] = useState("");
  const [pointModal, setPointModal] = useState<
    { mode: "create" } | { mode: "edit"; item: MerchantPickupPointItem } | null
  >(null);
  const [togglingPointId, setTogglingPointId] = useState<string | null>(null);
  const [copiedPointId, setCopiedPointId] = useState<string | null>(null);

  const storefrontQuery = useMerchantStorefrontQuery(
    liveUser?.id,
    effectiveMerchantId,
    {
      merchantState,
      fallbackSellerType: currentMerchant?.sellerType,
      fallbackName: merchantName,
    },
  );
  const pickupPointsQuery = useMerchantPickupPointsQuery(
    liveUser?.id,
    effectiveMerchantId,
    canReadPickupPoints,
  );
  const qualificationQuery = useMerchantQualificationQuery(
    liveUser?.id,
    effectiveMerchantId,
  );

  const saveStorefrontMutation = useSaveMerchantStorefrontMutation(
    liveUser?.id,
    effectiveMerchantId,
  );
  const updatePointMutation = useUpdateMerchantPickupPointMutation(
    liveUser?.id,
    effectiveMerchantId,
  );

  const merchantNameRef = useRef(merchantName);
  const prevMerchantIdRef = useRef<string | null>(null);

  useEffect(() => {
    merchantNameRef.current = merchantName;
  }, [merchantName]);

  useEffect(() => {
    if (prevMerchantIdRef.current === effectiveMerchantId) return;
    prevMerchantIdRef.current = effectiveMerchantId;
    setUserEdited(false);
    setLogoRef("");
    setLogoPreview(null);
    setShopError("");
    setPointModal(null);
    setTogglingPointId(null);
    setCopiedPointId(null);
    form.setFieldsValue({
      shopName: merchantNameRef.current,
      intro: "",
      servicePhone: "",
      pickupAddress: "",
    });
  }, [effectiveMerchantId, form]);

  useEffect(() => {
    const view = storefrontQuery.data;
    if (!view) return;
    if (!userEdited) {
      form.setFieldsValue({
        shopName: view.shopName,
        intro: view.intro,
        servicePhone: view.servicePhone,
        pickupAddress: view.pickupAddress,
      });
      setLogoRef(view.logoRef);
      const resolvedMerchantId = view.merchantId || effectiveMerchantId;
      setLogoPreview(
        view.logoRef
          ? resolvedMerchantId
            ? shopLogoUrl(resolvedMerchantId, view.logoRef)
            : (api.getCachedEvidenceUrl(view.logoRef) ?? null)
          : null,
      );
    }
  }, [effectiveMerchantId, form, storefrontQuery.data, userEdited]);

  const watchedShopName =
    Form.useWatch("shopName", form) ??
    storefrontQuery.data?.shopName ??
    merchantName;
  const watchedIntro =
    Form.useWatch("intro", form) ?? storefrontQuery.data?.intro ?? "";
  const watchedServicePhone =
    Form.useWatch("servicePhone", form) ??
    storefrontQuery.data?.servicePhone ??
    "";
  const watchedPickupAddress =
    Form.useWatch("pickupAddress", form) ??
    storefrontQuery.data?.pickupAddress ??
    "";

  const sellerType =
    storefrontQuery.data?.sellerType ??
    qualificationQuery.data?.sellerType ??
    initialSellerType;
  const badgeMeta = MERCHANT_SELLER_TYPE_META[sellerType];
  const approvedCategories =
    storefrontQuery.data?.categories?.length
      ? storefrontQuery.data.categories
      : (qualificationQuery.data?.categories ??
        matchedShopInfo?.categories ??
        []);

  const pickupPoints = pickupPointsQuery.data ?? [];
  const activePointCount = pickupPoints.filter((p) => p.enabled).length;

  const shopFormReadOnly =
    !canEditShop ||
    !canSaveStorefrontState ||
    storefrontQuery.isPending ||
    storefrontQuery.isError;

  const handleReloadAll = useCallback(() => {
    setShopError("");
    void storefrontQuery.refetch();
    if (canReadPickupPoints) {
      void pickupPointsQuery.refetch();
    }
    void qualificationQuery.refetch();
  }, [
    canReadPickupPoints,
    pickupPointsQuery,
    qualificationQuery,
    storefrontQuery,
  ]);

  const handleUploadLogo = async (file: File) => {
    if (storefrontQuery.isError || uploadingLogo) return;
    setUploadingLogo(true);
    setShopError("");
    try {
      const id = await uploadMerchantProductEvidence(file);
      const cachedUrl = api.getCachedEvidenceUrl(id);
      const previewUrl = cachedUrl ?? URL.createObjectURL(file);
      if (!cachedUrl) {
        api.cacheEvidenceUrl(id, previewUrl);
      }
      setUserEdited(true);
      setLogoRef(id);
      setLogoPreview(previewUrl);
      onNotify("店铺标志图片上传成功，点击保存后正式生效", "info");
    } catch (cause) {
      setShopError(
        formatMerchantClientError(cause, "上传店铺标志图片失败"),
      );
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSaveShop = async () => {
    const vals = form.getFieldsValue();
    const validationError = validateStorefrontSaveInput({
      shopName: vals.shopName ?? "",
      loadingShop: storefrontQuery.isPending,
      hasLoadError: storefrontQuery.isError,
      canEditShop,
      canSaveStorefrontState,
    });
    if (validationError) {
      setShopError(validationError);
      return;
    }
    if (!effectiveMerchantId) {
      setShopError("当前未绑定有效店铺，暂不可保存设置");
      return;
    }
    setShopError("");
    try {
      const payload = {
        merchantId: effectiveMerchantId,
        shopName: (vals.shopName ?? "").trim(),
        logoRef: logoRef.trim(),
        intro: (vals.intro ?? "").trim(),
        servicePhone: (vals.servicePhone ?? "").trim(),
        pickupAddress: (vals.pickupAddress ?? "").trim(),
      };
      const outcome = await saveStorefrontMutation.submitAsync(payload);
      if (!outcome.executed) return;
      setUserEdited(false);
      onShopSaved?.({ ...payload, categories: approvedCategories });
      onNotify("店铺展示设置已同步更新", "success");
    } catch (cause) {
      setShopError(formatMerchantClientError(cause, "保存店铺设置失败"));
    }
  };

  const handleTogglePoint = useCallback(
    async (item: MerchantPickupPointItem) => {
      if (!canManagePickupPoints || !isMerchantActive) return;
      setTogglingPointId(item.id);
      try {
        const nextEnabled = !item.enabled;
        const outcome = await updatePointMutation.submitAsync({
          pickupPointId: item.id,
          name: item.name,
          address: item.address,
          contactPhone: item.contactPhone,
          businessHours: item.businessHours || "",
          enabled: nextEnabled,
        });
        if (!outcome.executed) return;
        onNotify(
          nextEnabled
            ? `网点「${item.name}」已启用`
            : `网点「${item.name}」已停用`,
          "success",
        );
      } catch (cause) {
        onNotify(
          formatMerchantClientError(cause, "更新网点状态失败"),
          "warning",
        );
      } finally {
        setTogglingPointId(null);
      }
    },
    [canManagePickupPoints, isMerchantActive, onNotify, updatePointMutation],
  );

  const handleCopyPoint = useCallback(
    async (pt: MerchantPickupPointItem) => {
      const ok = await copyTextToClipboard(formatPickupPointCopyText(pt));
      if (ok) {
        setCopiedPointId(pt.id);
        window.setTimeout(() => {
          setCopiedPointId((cur) => (cur === pt.id ? null : cur));
        }, 1500);
        onNotify(`已复制「${pt.name}」地址与电话`, "success");
      } else {
        onNotify("当前环境不支持自动复制，请手动复制", "warning");
      }
    },
    [onNotify],
  );

  const pickupColumns = useMemo<
    NonNullable<TableProps<MerchantPickupPointItem>["columns"]>
  >(
    () => [
      {
        title: "序号",
        key: "idx",
        width: 68,
        render: (_, _pt, index) => (
          <Tag color="default" variant="filled" className="m-0 font-mono">
            {String(index + 1).padStart(2, "0")}
          </Tag>
        ),
      },
      {
        title: "门店名称与营业状态",
        key: "name",
        render: (_, pt) => (
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-console font-semibold text-ink-primary">
              {pt.name}
            </strong>
            <Tag
              color={pt.enabled ? "success" : "default"}
              variant="filled"
              className="m-0"
            >
              {pt.enabled ? "营业自提中" : "已暂停"}
            </Tag>
          </div>
        ),
      },
      {
        title: "详细提货地址",
        dataIndex: "address",
        key: "address",
        render: (addr: string) => (
          <span className="text-console text-ink-secondary">{addr}</span>
        ),
      },
      {
        title: "联系电话与提货时间",
        key: "contact",
        render: (_, pt) => (
          <div className="space-y-0.5 text-dense text-ink-muted">
            <div>电话：{pt.contactPhone}</div>
            {pt.businessHours && <div>提货时间：{pt.businessHours}</div>}
          </div>
        ),
      },
      {
        title: "操作",
        key: "actions",
        align: "right",
        render: (_, pt) => (
          <Space size={4} wrap>
            <Button
              size="small"
              icon={<CopyOutlined />}
              onClick={() => void handleCopyPoint(pt)}
            >
              {copiedPointId === pt.id ? "已复制" : "复制"}
            </Button>
            <Button
              size="small"
              disabled={!canManagePickupPoints || !isMerchantActive}
              onClick={() => setPointModal({ mode: "edit", item: pt })}
            >
              编辑
            </Button>
            {pt.enabled ? (
              <Popconfirm
                title="确认停用该自提门店？"
                description="停用后买家结算页将无法再选择此自提网点。"
                okText="确认停用"
                cancelText="取消"
                okButtonProps={{ danger: true }}
                disabled={
                  !canManagePickupPoints ||
                  !isMerchantActive ||
                  togglingPointId === pt.id
                }
                onConfirm={() => void handleTogglePoint(pt)}
              >
                <Button
                  size="small"
                  danger
                  disabled={!canManagePickupPoints || !isMerchantActive}
                  loading={togglingPointId === pt.id}
                >
                  停用
                </Button>
              </Popconfirm>
            ) : (
              <Button
                size="small"
                disabled={!canManagePickupPoints || !isMerchantActive}
                loading={togglingPointId === pt.id}
                onClick={() => void handleTogglePoint(pt)}
              >
                启用
              </Button>
            )}
          </Space>
        ),
      },
    ],
    [
      canManagePickupPoints,
      copiedPointId,
      handleCopyPoint,
      handleTogglePoint,
      isMerchantActive,
      togglingPointId,
    ],
  );

  const qual = qualificationQuery.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">
            店铺与自提网点
          </h1>
          <p className="mt-0.5 mb-0 text-dense text-ink-muted">
            维护采购商城公开店铺招牌、多门店凭码自提网点与企业核准资质信息
          </p>
        </div>
        <Space size={8} wrap>
          <Button
            icon={<ReloadOutlined />}
            loading={storefrontQuery.isFetching || pickupPointsQuery.isFetching}
            onClick={handleReloadAll}
          >
            刷新
          </Button>
          <a
            href={
              effectiveMerchantId
                ? `#market/shop/${encodeURIComponent(effectiveMerchantId)}`
                : "#market"
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-dense font-medium text-ink-secondary no-underline transition hover:border-brand-merchant hover:text-brand-merchant"
          >
            <ExportOutlined />
            <span>去商城查看</span>
          </a>
        </Space>
      </div>

      <Card
        size="small"
        className="border-brand-merchant-border bg-brand-merchant-soft shadow-2xs"
        aria-label="采购商城店铺招牌实时预览"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5">
            {logoPreview ? (
              <img
                src={logoPreview}
                alt="店铺标志预览"
                className="h-14 w-14 shrink-0 rounded-xl border border-line bg-surface object-cover"
                onError={() => setLogoPreview(null)}
              />
            ) : (
              <span className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-brand-merchant text-lg font-bold text-white shadow-xs">
                {(watchedShopName || merchantName || "店").trim().slice(0, 1)}
              </span>
            )}
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-base font-bold text-ink-primary">
                  {(watchedShopName || "").trim() || merchantName || "未命名店铺"}
                </strong>
                <Tag
                  color={badgeMeta.color}
                  variant="filled"
                  className="m-0 font-medium"
                  data-testid="merchant-seller-type-badge"
                >
                  {badgeMeta.label}
                </Tag>
                <Tag color="default" variant="filled" className="m-0 text-2xs">
                  买家端招牌实时预览
                </Tag>
              </div>
              <div className="max-w-2xl truncate text-dense text-ink-secondary">
                {storefrontQuery.isError
                  ? "店铺资料加载异常，请重新加载恢复"
                  : (watchedIntro || "").trim() ||
                    "源头品质现货直供，支持线上下单物流直发及多门店凭码自提。"}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-caption text-ink-muted">
                <span>
                  <ShopOutlined className="mr-1" />
                  {activePointCount > 0
                    ? `已开通 ${activePointCount} 家自提门店`
                    : (watchedPickupAddress || "").trim() || "支持快递物流直发"}
                </span>
                {(watchedServicePhone || "").trim() && (
                  <span>客服热线：{watchedServicePhone.trim()}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      </Card>

      <Card className="border-line shadow-card">
        <Tabs
          activeKey={activeTab}
          onChange={(k) =>
            setActiveTab(
              k as "profile" | "freight" | "pickup" | "qualification",
            )
          }
          items={[
            {
              key: "profile",
              label: "店铺公开资料",
              children: storefrontQuery.isPending ? (
                <Skeleton active paragraph={{ rows: 5 }} />
              ) : (
                <div className="space-y-4">
                  {storefrontQuery.isError && (
                    <Alert
                      type="error"
                      showIcon
                      title="读取店铺公开资料失败，已禁止保存以防覆盖历史配置"
                      description={formatMerchantClientError(
                        storefrontQuery.error,
                      )}
                      action={
                        <Button size="small" onClick={handleReloadAll}>
                          重新加载
                        </Button>
                      }
                    />
                  )}

                  <Descriptions
                    bordered
                    size="small"
                    column={{ xs: 1, sm: 3 }}
                  >
                    <Descriptions.Item label="店铺编号">
                      {effectiveMerchantId ? (
                        <CopyId id={effectiveMerchantId} />
                      ) : (
                        "—"
                      )}
                    </Descriptions.Item>
                    <Descriptions.Item label="营业状态">
                      <ConsoleStatusTag
                        domain="merchant"
                        code={merchantState ?? "ACTIVE"}
                      />
                    </Descriptions.Item>
                    <Descriptions.Item label="核准经营类目">
                      {approvedCategories.length > 0
                        ? formatCategories(approvedCategories)
                        : storefrontQuery.isError
                          ? "—"
                          : "综合百货"}
                    </Descriptions.Item>
                  </Descriptions>

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-canvas-subtle p-3">
                    <div>
                      <div className="text-console font-medium text-ink-primary">
                        店铺品牌标志
                      </div>
                      <div className="text-caption text-ink-muted">
                        {logoRef
                          ? "已上传品牌标志（JPG / PNG / WebP）"
                          : "建议上传正方形图片（≤2MB），未上传时默认展示店铺首字"}
                      </div>
                    </div>
                    {canEditShop &&
                      canSaveStorefrontState &&
                      !storefrontQuery.isError && (
                        <Upload
                          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                          showUploadList={false}
                          disabled={uploadingLogo}
                          beforeUpload={(file) => {
                            const checked = validateEvidenceFile(file, "image");
                            if (!checked.ok) {
                              setShopError(checked.error);
                              return Upload.LIST_IGNORE;
                            }
                            void handleUploadLogo(file);
                            return false;
                          }}
                        >
                          <Button
                            icon={<UploadOutlined />}
                            loading={uploadingLogo}
                            aria-label="上传店铺标识"
                          >
                            上传标志
                          </Button>
                        </Upload>
                      )}
                  </div>

                  <Form<StorefrontFormValues>
                    form={form}
                    layout="vertical"
                    initialValues={{
                      shopName: matchedShopInfo?.shopName || merchantName,
                      intro: matchedShopInfo?.intro ?? "",
                      servicePhone: matchedShopInfo?.servicePhone ?? "",
                      pickupAddress: matchedShopInfo?.pickupAddress ?? "",
                    }}
                    onValuesChange={() => {
                      setUserEdited(true);
                      setShopError("");
                    }}
                    onFinish={() => void handleSaveShop()}
                  >
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Form.Item
                        name="shopName"
                        label="店铺展示名称"
                        required
                      >
                        <Input
                          readOnly={shopFormReadOnly}
                          placeholder={`例如：${BRAND.brandName}官方自营旗舰店`}
                          aria-label="店铺名称"
                        />
                      </Form.Item>

                      <Form.Item
                        name="servicePhone"
                        label="客服与退货联系电话"
                      >
                        <Input
                          readOnly={shopFormReadOnly}
                          placeholder="例如：0755-88886666 / 400-800-0001"
                          aria-label="客服电话"
                        />
                      </Form.Item>
                    </div>

                    <Form.Item
                      name="pickupAddress"
                      label="主仓提货与售后退货地址"
                    >
                      <Input
                        readOnly={shopFormReadOnly}
                        placeholder="用于默认总仓自提与买家退货寄回地址"
                        aria-label="默认自提地址"
                      />
                    </Form.Item>

                    <Form.Item name="intro" label="店铺主营优势简介">
                      <Input.TextArea
                        rows={3}
                        readOnly={shopFormReadOnly}
                        placeholder="介绍主营货源优势、起批政策与门店自提服务说明"
                        aria-label="店铺简介"
                      />
                    </Form.Item>

                    {shopError && (
                      <div className="mb-3">
                        <Alert type="error" showIcon title={shopError} />
                      </div>
                    )}

                    <Button
                      type="primary"
                      htmlType="submit"
                      disabled={
                        storefrontQuery.isError ||
                        storefrontQuery.isPending ||
                        !canEditShop ||
                        !canSaveStorefrontState ||
                        uploadingLogo
                      }
                      loading={saveStorefrontMutation.isPending}
                    >
                      保存店铺设置
                    </Button>
                  </Form>
                </div>
              ),
            },
            {
              key: "freight",
              label: "运费模式配置",
              children: storefrontQuery.isPending ? (
                <Skeleton active paragraph={{ rows: 4 }} />
              ) : (
                <StorefrontFreightPolicyCard
                  liveUserId={liveUser?.id}
                  merchantId={effectiveMerchantId}
                  freightConfig={storefrontQuery.data?.freightConfig ?? null}
                  canEdit={canEditShop && canSaveStorefrontState}
                  canReadCatalog={canReadCatalog}
                  loading={storefrontQuery.isPending}
                  hasLoadError={storefrontQuery.isError}
                  onRetry={() => void storefrontQuery.refetch()}
                  onNotify={onNotify}
                />
              ),
            },
            {
              key: "pickup",
              label: `自提门店 (${pickupPointsQuery.isError ? "—" : pickupPoints.length})`,
              children: !canReadPickupPoints ? (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="当前岗位未授权读取自提网点列表"
                />
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-dense text-ink-muted">
                      配置支持买家线上下单、线下凭 8 位提货码核销提货的门店与分仓网点
                    </span>
                    <Button
                      type="primary"
                      icon={<PlusOutlined />}
                      disabled={!canManagePickupPoints || !isMerchantActive}
                      title={
                        !canManagePickupPoints
                          ? "当前岗位无自提网点维护权限"
                          : !isMerchantActive
                            ? "商家需处于正常营业状态才可新增网点"
                            : undefined
                      }
                      onClick={() => setPointModal({ mode: "create" })}
                    >
                      新增自提门店
                    </Button>
                  </div>

                  {pickupPointsQuery.isError && (
                    <Alert
                      type="error"
                      showIcon
                      title="自提网点读取失败"
                      description={formatMerchantClientError(
                        pickupPointsQuery.error,
                      )}
                      action={
                        <Button size="small" onClick={handleReloadAll}>
                          重试
                        </Button>
                      }
                    />
                  )}

                  <Table<MerchantPickupPointItem>
                    columns={pickupColumns}
                    dataSource={pickupPoints}
                    rowKey="id"
                    size="middle"
                    loading={pickupPointsQuery.isPending}
                    pagination={false}
                    scroll={{ x: "max-content" }}
                    locale={{
                      emptyText: pickupPointsQuery.isError ? (
                        <div className="py-6 text-center text-console text-ink-muted">
                          自提门店读取失败，请点击上方「重试」重新加载
                        </div>
                      ) : (
                        <Empty
                          image={Empty.PRESENTED_IMAGE_SIMPLE}
                          description="暂未配置自提门店，点击右上角「新增自提门店」可添加直营门店或分仓提货点"
                        />
                      ),
                    }}
                  />
                </div>
              ),
            },
            {
              key: "qualification",
              label: "主体资质与收款账户",
              children: qualificationQuery.isPending ? (
                <Skeleton active paragraph={{ rows: 4 }} />
              ) : qualificationQuery.isError && !qual ? (
                <Alert
                  type="error"
                  showIcon
                  title="主体资质与收款账户读取失败"
                  description={formatMerchantClientError(
                    qualificationQuery.error,
                    "请检查网络连接后点击重试",
                  )}
                  action={
                    <Button
                      size="small"
                      danger
                      onClick={() => void qualificationQuery.refetch()}
                    >
                      重试
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-4">
                  {qualificationQuery.isError && (
                    <Alert
                      type="error"
                      showIcon
                      title="主体资质最新状态刷新失败"
                      description={formatMerchantClientError(
                        qualificationQuery.error,
                        "当前展示为上次缓存的主体信息，请点击重试刷新",
                      )}
                      action={
                        <Button
                          size="small"
                          danger
                          onClick={() => void qualificationQuery.refetch()}
                        >
                          重试
                        </Button>
                      }
                    />
                  )}
                  <Descriptions
                    bordered
                    size="small"
                    column={{ xs: 1, sm: 2 }}
                  >
                    <Descriptions.Item label="认证主体名称">
                      {qual?.legalName || merchantName || "—"}
                    </Descriptions.Item>
                    <Descriptions.Item label="卖家身份类型">
                      <Tag color={badgeMeta.color} variant="filled" className="m-0">
                        {badgeMeta.label} · {badgeMeta.desc}
                      </Tag>
                    </Descriptions.Item>
                    <Descriptions.Item label="准入状态">
                      <ConsoleStatusTag
                        domain="merchant"
                        code={qual?.state ?? merchantState ?? "ACTIVE"}
                      />
                    </Descriptions.Item>
                    <Descriptions.Item label="平台清分收款标识">
                      {qual?.payeeRef ? (
                        <CopyId id={qual.payeeRef} />
                      ) : (
                        <span className="text-ink-muted">平台统一托管清分</span>
                      )}
                    </Descriptions.Item>
                    <Descriptions.Item label="核准经营类目" span={2}>
                      {approvedCategories.length > 0
                        ? formatCategories(approvedCategories)
                        : "综合百货"}
                    </Descriptions.Item>
                  </Descriptions>

                  {canViewQualificationOriginal && qual?.qualificationRef ? (
                    <div className="space-y-2">
                      <div className="text-console font-semibold text-ink-primary">
                        营业执照与入驻资质凭证
                      </div>
                      <ConsoleEvidencePreviewGroup
                        evidenceIds={[qual.qualificationRef]}
                        labelPrefix="营业执照原件"
                      />
                    </div>
                  ) : (
                    <Alert
                      type="info"
                      showIcon
                      title="当前岗位仅展示主体核准摘要，资质原件由平台准入档案安全托管。"
                    />
                  )}
                </div>
              ),
            },
          ]}
        />
      </Card>

      {pointModal && (
        <PickupPointModal
          key={`${effectiveMerchantId}:${pointModal.mode}:${
            pointModal.mode === "edit" ? pointModal.item.id : "new"
          }`}
          liveUserId={liveUser?.id}
          merchantId={effectiveMerchantId}
          mode={pointModal.mode}
          initial={pointModal.mode === "edit" ? pointModal.item : undefined}
          onClose={() => setPointModal(null)}
          onSaved={(saved) => {
            setPointModal(null);
            onNotify(
              pointModal.mode === "create"
                ? `自提门店「${saved.name}」已创建`
                : `自提门店「${saved.name}」已更新`,
              "success",
            );
          }}
        />
      )}
    </div>
  );
}
