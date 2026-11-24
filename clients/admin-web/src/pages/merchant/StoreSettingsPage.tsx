import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import {
  CopyId,
  EmptyState,
  Icon,
  QueryErrorBanner,
  formatCategories,
} from "../../components/ui";
import { api } from "../../services/api";
import type { LiveUser, ShopInfo, ToastMessage } from "../../types";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../utils/useRequestEpoch";
import {
  SELLER_TYPE_META,
  createMerchantPickupPoint,
  fetchAuthorizedEvidenceUrl,
  formatMerchantError,
  isAbortError,
  loadMerchantPickupPoints,
  loadMerchantStorefront,
  normalizeSellerType,
  saveMerchantStorefront,
  updateMerchantPickupPoint,
  uploadProductImage,
  type PickupPointItem,
  type SellerType,
} from "./merchantApi";
import {
  SupplierDrawer,
  SupplierPageHeading,
  copyTextToClipboard,
} from "./shared";

const BUSINESS_HOURS_PILLS = [
  "09:00-21:00",
  "08:30-18:00",
  "09:00-19:00",
  "全天 24 小时",
];

export function StoreSettingsPage({
  merchantId,
  merchantName,
  merchantState,
  liveUser,
  shopInfo,
  permissions,
  onShopSaved,
  onNotify,
}: {
  merchantId?: string;
  merchantName: string;
  merchantState?: string;
  liveUser?: LiveUser | null;
  shopInfo?: ShopInfo | null;
  permissions?: string[];
  onShopSaved?: (next: ShopInfo) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const currentMerchant = liveUser?.merchants.find(
    (m) => !merchantId || m.id === merchantId,
  ) as
    | (LiveUser["merchants"][number] & { sellerType?: string })
    | undefined;
  const effectiveMerchantId =
    merchantId || currentMerchant?.id || shopInfo?.merchantId || "m-001";
  const initialSellerType = normalizeSellerType(currentMerchant?.sellerType);

  const canEditShop =
    !permissions || permissions.includes("merchant.shop.edit");
  const canReadPickupPoints =
    !permissions ||
    [
      "merchant.shop.edit",
      "merchant.order.read",
      "merchant.order.ship",
      "merchant.pickup.verify",
      "merchant.staff.manage",
    ].some((perm) => permissions.includes(perm));
  const canManagePickupPoints =
    !permissions ||
    [
      "merchant.shop.edit",
      "merchant.order.ship",
      "merchant.pickup.verify",
    ].some((perm) => permissions.includes(perm));
  const canSaveStorefrontState =
    !merchantState ||
    merchantState === "ACTIVE" ||
    merchantState === "SUSPENDED";
  const isMerchantActive = !merchantState || merchantState === "ACTIVE";

  const matchedShopInfo =
    shopInfo && shopInfo.merchantId === effectiveMerchantId ? shopInfo : null;

  const [sellerType, setSellerType] = useState<SellerType>(initialSellerType);
  const [shopName, setShopName] = useState(
    matchedShopInfo?.shopName || merchantName,
  );
  const [intro, setIntro] = useState(matchedShopInfo?.intro ?? "");
  const [servicePhone, setServicePhone] = useState(
    matchedShopInfo?.servicePhone ?? "",
  );
  const [pickupAddress, setPickupAddress] = useState(
    matchedShopInfo?.pickupAddress ?? "",
  );
  const [logoRef, setLogoRef] = useState(matchedShopInfo?.logoRef ?? "");
  const [logoPreview, setLogoPreview] = useState<string | null>(() =>
    matchedShopInfo?.logoRef
      ? (api.getCachedEvidenceUrl(matchedShopInfo.logoRef) ?? null)
      : null,
  );
  const [approvedCategories, setApprovedCategories] = useState<string[]>(
    matchedShopInfo?.categories ?? [],
  );
  const [loadingShop, setLoadingShop] = useState(() => api.isLive());
  const [storefrontLoadError, setStorefrontLoadError] =
    useState<QueryErrorInfo | null>(null);
  const [savingShop, setSavingShop] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [shopError, setShopError] = useState("");

  const [pickupPoints, setPickupPoints] = useState<PickupPointItem[]>([]);
  const [loadingPoints, setLoadingPoints] = useState(() => api.isLive());
  const [pointsLoadError, setPointsLoadError] =
    useState<QueryErrorInfo | null>(null);
  const [pointDrawer, setPointDrawer] = useState<
    { mode: "create" } | { mode: "edit"; item: PickupPointItem } | null
  >(null);
  const [togglingPointId, setTogglingPointId] = useState<string | null>(null);
  const [copiedPointId, setCopiedPointId] = useState<string | null>(null);

  const { nextEpoch, isCurrent } = useRequestEpoch(effectiveMerchantId);

  // Immediately clear stale shop state when merchantId changes
  useEffect(() => {
    setSellerType(initialSellerType);
    setShopName(merchantName);
    setIntro("");
    setServicePhone("");
    setPickupAddress("");
    setLogoRef("");
    setLogoPreview(null);
    setApprovedCategories([]);
    setPickupPoints([]);
    setPointDrawer(null);
    setStorefrontLoadError(null);
    setPointsLoadError(null);
    setShopError("");
  }, [effectiveMerchantId, initialSellerType, merchantName]);

  const loadAll = useCallback(async () => {
    const { epoch, signal } = nextEpoch();
    setLoadingShop(true);
    setStorefrontLoadError(null);
    if (canReadPickupPoints) {
      setLoadingPoints(true);
      setPointsLoadError(null);
    } else {
      setLoadingPoints(false);
      setPointsLoadError(null);
    }

    const shopPromise = (async () => {
      try {
        const view = await loadMerchantStorefront(
          effectiveMerchantId,
          currentMerchant?.sellerType,
          merchantName,
          { merchantState, signal },
        );
        if (!isCurrent(epoch)) return;
        setSellerType(view.sellerType);
        setShopName(view.shopName);
        setIntro(view.intro);
        setServicePhone(view.servicePhone);
        setPickupAddress(view.pickupAddress);
        setLogoRef(view.logoRef);
        setApprovedCategories(view.categories);
        setStorefrontLoadError(null);
        if (view.logoRef) {
          const cached = api.getCachedEvidenceUrl(view.logoRef);
          if (cached) {
            setLogoPreview(cached);
          } else if (api.isLive()) {
            const preview = await fetchAuthorizedEvidenceUrl(view.logoRef);
            if (isCurrent(epoch)) {
              setLogoPreview(preview);
            }
          }
        } else {
          setLogoPreview(null);
        }
      } catch (error) {
        if (isAbortError(error) || !isCurrent(epoch)) return;
        setStorefrontLoadError(
          classifyQueryError(error, "读取店铺公开资料失败，已禁止保存以防覆盖历史配置"),
        );
      } finally {
        if (isCurrent(epoch)) {
          setLoadingShop(false);
        }
      }
    })();

    const pointsPromise = canReadPickupPoints
      ? (async () => {
          try {
            const points = await loadMerchantPickupPoints(
              effectiveMerchantId,
              signal,
            );
            if (!isCurrent(epoch)) return;
            setPickupPoints(points);
            setPointsLoadError(null);
          } catch (error) {
            if (isAbortError(error) || !isCurrent(epoch)) return;
            setPickupPoints([]);
            setPointsLoadError(
              classifyQueryError(error, "读取自提门店网点失败，请稍后重试"),
            );
          } finally {
            if (isCurrent(epoch)) {
              setLoadingPoints(false);
            }
          }
        })()
      : Promise.resolve();

    await Promise.all([shopPromise, pointsPromise]);
  }, [
    effectiveMerchantId,
    currentMerchant?.sellerType,
    merchantName,
    merchantState,
    canReadPickupPoints,
    nextEpoch,
    isCurrent,
  ]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const onUploadLogo = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (storefrontLoadError) return;
    setShopError("");
    setUploadingLogo(true);
    try {
      const id = api.isLive()
        ? await uploadProductImage(file)
        : `mock_logo_${Date.now()}`;
      const localUrl = URL.createObjectURL(file);
      api.cacheEvidenceUrl(id, localUrl);
      setLogoPreview(localUrl);
      setLogoRef(id);
      onNotify("店铺标志图片上传成功，点击保存后正式生效", "info");
    } catch (error) {
      setShopError(formatMerchantError(error, "上传店铺标志图片失败"));
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSaveShop = async () => {
    if (storefrontLoadError || loadingShop) {
      setShopError("店铺原资料尚未成功加载，请点击重新加载后再修改保存");
      return;
    }
    if (!canEditShop) {
      setShopError("当前岗位无店铺资料编辑权限");
      return;
    }
    if (!canSaveStorefrontState) {
      setShopError("商家尚未通过准入审核，暂不可保存公开店铺资料");
      return;
    }
    if (!shopName.trim()) {
      setShopError("请填写公开展示店铺名称");
      return;
    }
    setShopError("");
    setSavingShop(true);
    try {
      const payload = {
        merchantId: effectiveMerchantId,
        shopName: shopName.trim(),
        logoRef: logoRef.trim(),
        intro: intro.trim(),
        servicePhone: servicePhone.trim(),
        pickupAddress: pickupAddress.trim(),
      };
      if (api.isLive()) {
        await saveMerchantStorefront(payload);
      }
      onShopSaved?.({
        merchantId: effectiveMerchantId,
        shopName: payload.shopName,
        logoRef: payload.logoRef,
        intro: payload.intro,
        servicePhone: payload.servicePhone,
        pickupAddress: payload.pickupAddress,
        categories: approvedCategories,
      });
      onNotify("店铺展示设置已同步更新", "success");
    } catch (error) {
      setShopError(formatMerchantError(error, "保存店铺设置失败"));
    } finally {
      setSavingShop(false);
    }
  };

  const handleTogglePoint = async (item: PickupPointItem) => {
    if (!canManagePickupPoints || !isMerchantActive) return;
    setTogglingPointId(item.id);
    try {
      const nextEnabled = !item.enabled;
      const updated = api.isLive()
        ? await updateMerchantPickupPoint({
            pickupPointId: item.id,
            name: item.name,
            address: item.address,
            contactPhone: item.contactPhone,
            businessHours: item.businessHours || "",
            enabled: nextEnabled,
          })
        : { ...item, enabled: nextEnabled, version: item.version + 1 };
      setPickupPoints((prev) =>
        prev.map((p) => (p.id === item.id ? updated : p)),
      );
      onNotify(
        nextEnabled
          ? `网点「${item.name}」已启用`
          : `网点「${item.name}」已停用`,
        "success",
      );
    } catch (error) {
      onNotify(formatMerchantError(error, "更新网点状态失败"), "warning");
    } finally {
      setTogglingPointId(null);
    }
  };

  const handleCopyPoint = async (pt: PickupPointItem) => {
    const text = [
      pt.name,
      pt.address,
      `电话：${pt.contactPhone}`,
      pt.businessHours ? `营业时间：${pt.businessHours}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedPointId(pt.id);
      window.setTimeout(() => setCopiedPointId(null), 1500);
      onNotify(`已复制「${pt.name}」地址与电话`, "success");
    } else {
      onNotify("当前环境不支持自动复制，请手动复制", "warning");
    }
  };

  const badgeMeta = SELLER_TYPE_META[sellerType];
  const activePointCount = pickupPoints.filter((p) => p.enabled).length;
  const shopFormReadOnly =
    !canEditShop ||
    !canSaveStorefrontState ||
    loadingShop ||
    Boolean(storefrontLoadError);

  return (
    <div className="supplier-list-page store-settings-page">
      <SupplierPageHeading
        title="店铺与自提网点"
        action={
          <button
            type="button"
            className="supplier-outline-button"
            disabled={loadingShop || loadingPoints}
            onClick={() => void loadAll()}
          >
            <Icon name="refresh" size={15} />
            刷新
          </button>
        }
      />

      <section
        className="store-live-preview-banner"
        aria-label="采购商城店铺招牌实时预览"
      >
        <div className="store-live-preview-left">
          {logoPreview ? (
            <img
              src={logoPreview}
              alt="店铺标志预览"
              className="store-live-logo"
            />
          ) : (
            <span className="store-live-logo-fallback">
              {(shopName || merchantName || "店").trim().slice(0, 1)}
            </span>
          )}
          <div className="store-live-meta">
            <div className="store-live-title-row">
              <b>{shopName.trim() || merchantName || "未命名店铺"}</b>
              <span
                className={`supplier-status-pill tone-${badgeMeta.tone}`}
                data-testid="merchant-seller-type-badge"
              >
                {badgeMeta.label}
              </span>
              <span className="store-live-preview-tag">买家端招牌实时预览</span>
            </div>
            <p>
              {storefrontLoadError
                ? "店铺资料加载异常，请重新加载恢复"
                : intro.trim() ||
                  "源头品质现货直供，支持线上下单物流直发及多门店凭码自提。"}
            </p>
            <div className="store-live-chips">
              <span>
                <Icon name="shop" size={14} />
                {activePointCount > 0
                  ? `已开通 ${activePointCount} 家自提门店`
                  : pickupAddress.trim() || "支持快递物流直发"}
              </span>
              {servicePhone.trim() && (
                <span>客服热线：{servicePhone.trim()}</span>
              )}
            </div>
          </div>
        </div>
        <a href="#market" className="supplier-outline-button">
          <Icon name="external" size={14} />
          去商城查看
        </a>
      </section>

      <div className="merchant-settings-grid">
        <section className="supplier-table-card merchant-settings-card">
          <div className="merchant-card-head">
            <div>
              <h2>店铺公开资料</h2>
              <p>展示在采购商城店铺主页、商品详情及售后退货指引中</p>
            </div>
            <span className={`supplier-status-pill tone-${badgeMeta.tone}`}>
              {badgeMeta.desc}
            </span>
          </div>

          {loadingShop ? (
            <div className="merchant-card-body">正在同步店铺资料…</div>
          ) : (
            <div className="merchant-card-body">
              {storefrontLoadError && (
                <QueryErrorBanner
                  error={storefrontLoadError}
                  onRetry={() => void loadAll()}
                  title="店铺资料加载失败"
                />
              )}

              <div className="merchant-identity-strip">
                <div>
                  <span>店铺编号</span>
                  <b>
                    <CopyId id={effectiveMerchantId} />
                  </b>
                </div>
                <div>
                  <span>营业状态</span>
                  <b>
                    {merchantState === "SUSPENDED"
                      ? "已暂停"
                      : merchantState === "APPLIED"
                        ? "待审核"
                        : "正常营业"}
                  </b>
                </div>
                <div>
                  <span>核准经营类目</span>
                  <b className="span-wide">
                    {approvedCategories.length > 0
                      ? formatCategories(approvedCategories)
                      : storefrontLoadError
                        ? "—"
                        : "综合百货"}
                  </b>
                </div>
              </div>

              <div className="merchant-logo-row">
                {logoPreview ? (
                  <img
                    src={logoPreview}
                    alt="店铺标志预览"
                    className="merchant-logo-preview"
                  />
                ) : (
                  <span className="merchant-logo-placeholder">
                    {(shopName || merchantName || "店").slice(0, 1)}
                  </span>
                )}
                <div>
                  <span>店铺品牌标志</span>
                  <small>
                    {logoRef
                      ? "已设置自定义品牌标志（支持 PNG / JPG）"
                      : "建议上传正方形品牌标志，未上传时默认展示首字"}
                  </small>
                </div>
                {canEditShop &&
                  canSaveStorefrontState &&
                  !storefrontLoadError && (
                    <label className="merchant-upload-trigger compact">
                      <input
                        type="file"
                        accept="image/png,image/jpeg"
                        disabled={uploadingLogo}
                        onChange={(e) => void onUploadLogo(e)}
                        aria-label="上传店铺标识"
                      />
                      <Icon name="plus" size={14} />
                      <span>{uploadingLogo ? "上传中…" : "上传新标志"}</span>
                    </label>
                  )}
              </div>

              <div className="quote-field-grid">
                <label className="supplier-form-field">
                  <span>
                    店铺展示名称 <em>*</em>
                  </span>
                  <input
                    value={shopName}
                    readOnly={shopFormReadOnly}
                    onChange={(e) => setShopName(e.target.value)}
                    placeholder="例如：易富路官方自营旗舰店"
                    aria-label="店铺名称"
                  />
                </label>
                <label className="supplier-form-field">
                  <span>客服与退货联系电话</span>
                  <input
                    value={servicePhone}
                    readOnly={shopFormReadOnly}
                    onChange={(e) => setServicePhone(e.target.value)}
                    placeholder="例如：0755-88886666 / 400-800-0001"
                    aria-label="客服电话"
                  />
                </label>
                <label className="supplier-form-field supplier-field-span-2">
                  <span>主仓提货与售后退货地址</span>
                  <input
                    value={pickupAddress}
                    readOnly={shopFormReadOnly}
                    onChange={(e) => setPickupAddress(e.target.value)}
                    placeholder="用于默认总仓自提与买家退货寄回地址"
                    aria-label="默认自提地址"
                  />
                </label>
                <label className="supplier-form-field supplier-field-span-2">
                  <span>店铺主营优势简介</span>
                  <textarea
                    className="merchant-textarea"
                    rows={3}
                    value={intro}
                    readOnly={shopFormReadOnly}
                    onChange={(e) => setIntro(e.target.value)}
                    placeholder="介绍主营货源优势、起批政策与门店自提服务说明"
                    aria-label="店铺简介"
                  />
                </label>
              </div>

              {shopError && (
                <div className="supplier-inline-error">
                  <Icon name="alert" size={15} />
                  {shopError}
                </div>
              )}

              <div className="merchant-card-actions">
                <button
                  type="button"
                  className="supplier-primary-button"
                  disabled={
                    Boolean(storefrontLoadError) ||
                    loadingShop ||
                    !canEditShop ||
                    !canSaveStorefrontState ||
                    savingShop ||
                    uploadingLogo
                  }
                  title={
                    storefrontLoadError
                      ? "店铺资料加载失败，请先重新加载以防覆盖已有配置"
                      : !canEditShop
                        ? "当前岗位无店铺编辑权限"
                        : !canSaveStorefrontState
                          ? "商家通过审核后才可修改店铺资料"
                          : undefined
                  }
                  onClick={() => void handleSaveShop()}
                >
                  {savingShop ? "保存中…" : "保存店铺设置"}
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="supplier-table-card merchant-settings-card">
          <div className="merchant-card-head">
            <div>
              <h2>
                直营门店与自提网点（
                {pointsLoadError ? "—" : pickupPoints.length}）
              </h2>
              <p>买家结算选择「到店自提」时可自由选择任一启用中的门店提货</p>
            </div>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={!canManagePickupPoints || !isMerchantActive}
              title={
                !canManagePickupPoints
                  ? "当前岗位无自提网点维护权限"
                  : !isMerchantActive
                    ? "商家需处于正常营业状态才可新增网点"
                    : undefined
              }
              onClick={() => setPointDrawer({ mode: "create" })}
            >
              <Icon name="plus" size={15} />
              新增自提门店
            </button>
          </div>

          <div className="merchant-card-body">
            {!canReadPickupPoints ? (
              <EmptyState
                title="无网点读取权限"
                desc="当前岗位未授权读取自提网点列表"
              />
            ) : loadingPoints ? (
              <div>正在加载自提门店…</div>
            ) : pointsLoadError ? (
              <QueryErrorBanner
                error={pointsLoadError}
                onRetry={() => void loadAll()}
                title="自提网点读取失败"
              />
            ) : pickupPoints.length === 0 ? (
              <EmptyState
                title="暂未配置自提门店"
                desc="点击右上角「新增自提门店」可添加直营门店或分仓提货点"
              />
            ) : (
              <div className="merchant-pickup-list">
                {pickupPoints.map((pt, index) => (
                  <div className="merchant-pickup-card" key={pt.id}>
                    <span className="pickup-store-index">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <div className="merchant-pickup-main">
                      <div>
                        <b>{pt.name}</b>
                        <i
                          className={`supplier-status-pill ${
                            pt.enabled ? "tone-green" : "tone-gray"
                          }`}
                        >
                          {pt.enabled ? "营业自提中" : "已暂停"}
                        </i>
                      </div>
                      <p>{pt.address}</p>
                      <small>
                        电话：{pt.contactPhone}
                        {pt.businessHours
                          ? ` · 提货时间：${pt.businessHours}`
                          : ""}
                      </small>
                    </div>
                    <div className="offer-actions">
                      <button
                        type="button"
                        onClick={() => void handleCopyPoint(pt)}
                      >
                        {copiedPointId === pt.id ? "已复制" : "复制"}
                      </button>
                      <button
                        type="button"
                        disabled={!canManagePickupPoints || !isMerchantActive}
                        onClick={() =>
                          setPointDrawer({ mode: "edit", item: pt })
                        }
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        className={pt.enabled ? "is-danger" : ""}
                        disabled={
                          !canManagePickupPoints ||
                          !isMerchantActive ||
                          togglingPointId === pt.id
                        }
                        onClick={() => void handleTogglePoint(pt)}
                      >
                        {togglingPointId === pt.id
                          ? "处理中…"
                          : pt.enabled
                            ? "停用"
                            : "启用"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {pointDrawer && (
        <PickupPointDrawer
          merchantId={effectiveMerchantId}
          mode={pointDrawer.mode}
          initial={pointDrawer.mode === "edit" ? pointDrawer.item : undefined}
          onClose={() => setPointDrawer(null)}
          onSaved={(saved) => {
            setPickupPoints((prev) => {
              const exists = prev.some((item) => item.id === saved.id);
              return exists
                ? prev.map((item) => (item.id === saved.id ? saved : item))
                : [saved, ...prev];
            });
            setPointDrawer(null);
            onNotify(
              pointDrawer.mode === "create"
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

function PickupPointDrawer({
  merchantId,
  mode,
  initial,
  onClose,
  onSaved,
}: {
  merchantId: string;
  mode: "create" | "edit";
  initial?: PickupPointItem;
  onClose: () => void;
  onSaved: (item: PickupPointItem) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [address, setAddress] = useState(initial?.address ?? "");
  const [contactPhone, setContactPhone] = useState(initial?.contactPhone ?? "");
  const [businessHours, setBusinessHours] = useState(
    initial?.businessHours ?? "09:00-21:00",
  );
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const dirty =
    mode === "create"
      ? Boolean(name.trim() || address.trim() || contactPhone.trim())
      : Boolean(
          initial &&
            (name !== initial.name ||
              address !== initial.address ||
              contactPhone !== initial.contactPhone ||
              businessHours !== initial.businessHours ||
              enabled !== initial.enabled),
        );

  const submit = async () => {
    if (!name.trim()) {
      setError("请填写门店或自提网点名称");
      return;
    }
    if (!address.trim()) {
      setError("请填写详细提货地址");
      return;
    }
    if (!contactPhone.trim()) {
      setError("请填写门店联系电话");
      return;
    }
    setError("");
    setBusy(true);
    try {
      if (mode === "create") {
        const created = api.isLive()
          ? await createMerchantPickupPoint({
              merchantId,
              name: name.trim(),
              address: address.trim(),
              contactPhone: contactPhone.trim(),
              businessHours: businessHours.trim(),
            })
          : {
              id: `pp_${Date.now()}`,
              version: 0,
              merchantId,
              name: name.trim(),
              address: address.trim(),
              contactPhone: contactPhone.trim(),
              businessHours: businessHours.trim(),
              enabled: true,
              updatedAt: new Date().toISOString(),
            };
        onSaved(created);
      } else if (initial) {
        const updated = api.isLive()
          ? await updateMerchantPickupPoint({
              pickupPointId: initial.id,
              name: name.trim(),
              address: address.trim(),
              contactPhone: contactPhone.trim(),
              businessHours: businessHours.trim(),
              enabled,
            })
          : {
              ...initial,
              version: initial.version + 1,
              name: name.trim(),
              address: address.trim(),
              contactPhone: contactPhone.trim(),
              businessHours: businessHours.trim(),
              enabled,
              updatedAt: new Date().toISOString(),
            };
        onSaved(updated);
      }
    } catch (cause) {
      setError(formatMerchantError(cause, "保存自提网点失败"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SupplierDrawer
      title={mode === "create" ? "新增自提门店网点" : "编辑自提门店网点"}
      subtitle="保存后实时同步至买家结算页自提网点列表"
      dirty={dirty}
      busy={busy}
      onClose={onClose}
      className="quote-editor-drawer pickup-point-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="quote-editor-section quote-field-grid">
          <label className="supplier-form-field supplier-field-span-2">
            <span>
              门店 / 自提点名称 <em>*</em>
            </span>
            <input
              value={name}
              data-autofocus="true"
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：深圳福田华强北一店 / 龙岗平湖二店"
              aria-label="自提网点名称"
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>
              详细自提地址 <em>*</em>
            </span>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="请填写省市区街道门牌及提货窗口说明"
              aria-label="自提网点地址"
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>
              门店联系电话 <em>*</em>
            </span>
            <input
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder="例如：0755-83001122"
              aria-label="自提网点电话"
            />
          </label>
          <div className="supplier-form-field supplier-field-span-2">
            <span>营业与提货时间</span>
            <div className="quick-pill-bar">
              {BUSINESS_HOURS_PILLS.map((pill) => (
                <button
                  type="button"
                  key={pill}
                  className={`quick-pill ${
                    businessHours === pill ? "is-active" : ""
                  }`}
                  onClick={() => setBusinessHours(pill)}
                >
                  {pill}
                </button>
              ))}
            </div>
            <input
              value={businessHours}
              onChange={(e) => setBusinessHours(e.target.value)}
              placeholder="例如：09:00-21:00"
              aria-label="营业时间"
            />
          </div>
        </div>

        {mode === "edit" && (
          <label className="merchant-check-chip merchant-inline-toggle">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span>启用该自提门店（停用后新订单不可选，不影响已生成订单）</span>
          </label>
        )}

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
          disabled={busy}
          onClick={onClose}
        >
          取消
        </button>
        <button
          type="button"
          className="supplier-primary-button"
          disabled={busy}
          onClick={() => void submit()}
        >
          {busy ? "保存中…" : mode === "create" ? "确认创建门店" : "保存门店修改"}
        </button>
      </div>
    </SupplierDrawer>
  );
}
