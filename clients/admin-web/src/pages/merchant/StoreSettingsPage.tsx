import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { CopyId, EmptyState, Icon, formatCategories } from "../../components/ui";
import { api } from "../../services/api";
import type { LiveUser, ShopInfo, ToastMessage } from "../../types";
import {
  SELLER_TYPE_META,
  createMerchantPickupPoint,
  fetchAuthorizedEvidenceUrl,
  formatMerchantError,
  loadMerchantPickupPoints,
  loadMerchantStorefront,
  normalizeSellerType,
  saveMerchantStorefront,
  updateMerchantPickupPoint,
  uploadProductImage,
  type PickupPointItem,
  type SellerType,
} from "./merchantApi";
import { SupplierDrawer, SupplierPageHeading } from "./shared";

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
  const currentMerchant = liveUser?.merchants[0] as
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

  const [sellerType, setSellerType] = useState<SellerType>(initialSellerType);
  const [shopName, setShopName] = useState(shopInfo?.shopName || merchantName);
  const [intro, setIntro] = useState(shopInfo?.intro ?? "");
  const [servicePhone, setServicePhone] = useState(
    shopInfo?.servicePhone ?? "",
  );
  const [pickupAddress, setPickupAddress] = useState(
    shopInfo?.pickupAddress ?? "",
  );
  const [logoRef, setLogoRef] = useState(shopInfo?.logoRef ?? "");
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [approvedCategories, setApprovedCategories] = useState<string[]>(
    shopInfo?.categories ?? [],
  );
  const [loadingShop, setLoadingShop] = useState(() => api.isLive());
  const [savingShop, setSavingShop] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [shopError, setShopError] = useState("");

  const [pickupPoints, setPickupPoints] = useState<PickupPointItem[]>([]);
  const [loadingPoints, setLoadingPoints] = useState(() => api.isLive());
  const [pointDrawer, setPointDrawer] = useState<
    { mode: "create" } | { mode: "edit"; item: PickupPointItem } | null
  >(null);
  const [togglingPointId, setTogglingPointId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoadingShop(true);
    try {
      const view = await loadMerchantStorefront(
        effectiveMerchantId,
        currentMerchant?.sellerType,
        merchantName,
      );
      setSellerType(view.sellerType);
      setShopName(view.shopName);
      setIntro(view.intro);
      setServicePhone(view.servicePhone);
      setPickupAddress(view.pickupAddress);
      setLogoRef(view.logoRef);
      if (view.categories.length > 0) {
        setApprovedCategories(view.categories);
      }
      if (api.isLive() && view.logoRef && Boolean(currentMerchant?.owner)) {
        const preview = await fetchAuthorizedEvidenceUrl(view.logoRef).catch(
          () => "",
        );
        if (preview) {
          setLogoPreview((prev) => {
            if (prev && prev !== preview) URL.revokeObjectURL(prev);
            return preview;
          });
        }
      }
    } catch (error) {
      onNotify(formatMerchantError(error, "读取店铺资料失败"), "warning");
    } finally {
      setLoadingShop(false);
    }

    if (canReadPickupPoints) {
      setLoadingPoints(true);
      try {
        const points = await loadMerchantPickupPoints(effectiveMerchantId);
        setPickupPoints(points);
      } catch (error) {
        onNotify(formatMerchantError(error, "读取自提网点失败"), "warning");
      } finally {
        setLoadingPoints(false);
      }
    } else {
      setLoadingPoints(false);
    }
  }, [
    effectiveMerchantId,
    currentMerchant?.sellerType,
    currentMerchant?.owner,
    merchantName,
    canReadPickupPoints,
    onNotify,
  ]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    return () => {
      if (logoPreview) URL.revokeObjectURL(logoPreview);
    };
  }, [logoPreview]);

  const onUploadLogo = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setShopError("");
    setUploadingLogo(true);
    try {
      const id = api.isLive()
        ? await uploadProductImage(file)
        : `mock_logo_${Date.now()}`;
      if (logoPreview) URL.revokeObjectURL(logoPreview);
      setLogoPreview(URL.createObjectURL(file));
      setLogoRef(id);
      onNotify("店铺标识图片上传成功，点击保存后生效", "info");
    } catch (error) {
      setShopError(formatMerchantError(error, "上传店铺标识图片失败"));
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSaveShop = async () => {
    if (!canEditShop) {
      setShopError("当前岗位无店铺资料编辑权限");
      return;
    }
    if (!canSaveStorefrontState) {
      setShopError("商家尚未通过准入审核，暂不可保存公开店铺档案");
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
        nextEnabled ? `网点「${item.name}」已启用` : `网点「${item.name}」已停用`,
        "success",
      );
    } catch (error) {
      onNotify(formatMerchantError(error, "更新网点状态失败"), "warning");
    } finally {
      setTogglingPointId(null);
    }
  };

  const badgeMeta = SELLER_TYPE_META[sellerType];

  return (
    <div
      className={`supplier-list-page store-settings-page ${
        pointDrawer ? "has-supplier-drawer" : ""
      }`}
    >
      <SupplierPageHeading
        title="店铺与自提网点"
        action={
          <button
            className="supplier-outline-button"
            onClick={() => void loadAll()}
          >
            <Icon name="refresh" size={15} />
            刷新
          </button>
        }
      />

      <div className="merchant-settings-grid">
        <section className="supplier-table-card merchant-settings-card">
          <div className="merchant-card-head">
            <div>
              <h2>店铺公开资料</h2>
              <p>展示在采购商城店铺页、商品详情及订单信息中</p>
            </div>
            <div className="merchant-seller-badge-wrap">
              <span
                className={`supplier-status-pill tone-${badgeMeta.tone}`}
                data-testid="merchant-seller-type-badge"
              >
                {badgeMeta.label}
              </span>
            </div>
          </div>

          {loadingShop ? (
            <div className="merchant-card-body">正在加载店铺资料…</div>
          ) : (
            <div className="merchant-card-body">
              <div className="merchant-identity-strip">
                <div>
                  <span>店铺编号</span>
                  <b>
                    <CopyId id={effectiveMerchantId} />
                  </b>
                </div>
                <div>
                  <span>经营状态</span>
                  <b>
                    {merchantState === "SUSPENDED"
                      ? "已暂停"
                      : merchantState === "APPLIED"
                        ? "待审核"
                        : "营业中"}
                  </b>
                </div>
                <div>
                  <span>卖家身份</span>
                  <b>{badgeMeta.label}</b>
                </div>
                <div>
                  <span>已核准经营类目</span>
                  <b>
                    {approvedCategories.length > 0
                      ? formatCategories(approvedCategories)
                      : "以平台准入记录为准"}
                  </b>
                </div>
              </div>

              <div className="quote-field-grid">
                <label className="supplier-form-field">
                  <span>
                    店铺展示名称 <em>*</em>
                  </span>
                  <input
                    value={shopName}
                    readOnly={!canEditShop || !canSaveStorefrontState}
                    onChange={(e) => setShopName(e.target.value)}
                    placeholder="例如：易富路官方自营旗舰店"
                    aria-label="店铺名称"
                  />
                </label>
                <label className="supplier-form-field">
                  <span>客服联系电话</span>
                  <input
                    value={servicePhone}
                    readOnly={!canEditShop || !canSaveStorefrontState}
                    onChange={(e) => setServicePhone(e.target.value)}
                    placeholder="例如：0755-88886666 / 400-800-0001"
                    aria-label="客服电话"
                  />
                </label>
                <label className="supplier-form-field supplier-field-span-2">
                  <span>默认主仓自提地址</span>
                  <input
                    value={pickupAddress}
                    readOnly={!canEditShop || !canSaveStorefrontState}
                    onChange={(e) => setPickupAddress(e.target.value)}
                    placeholder="未单独指定门店网点时的默认提货地址"
                    aria-label="默认自提地址"
                  />
                </label>
                <label className="supplier-form-field supplier-field-span-2">
                  <span>店铺简介</span>
                  <textarea
                    className="merchant-textarea"
                    rows={3}
                    value={intro}
                    readOnly={!canEditShop || !canSaveStorefrontState}
                    onChange={(e) => setIntro(e.target.value)}
                    placeholder="介绍主营货源优势、起批政策与多店自提服务说明"
                    aria-label="店铺简介"
                  />
                </label>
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
                  <span>店铺标志</span>
                  <small>
                    {logoRef ? "已上传标志图片" : "暂未上传自定义标志"}
                  </small>
                </div>
                {canEditShop && canSaveStorefrontState && (
                  <label className="merchant-upload-trigger compact">
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      disabled={uploadingLogo}
                      onChange={(e) => void onUploadLogo(e)}
                      aria-label="上传店铺标识"
                    />
                    <Icon name="plus" size={14} />
                    <span>{uploadingLogo ? "上传中…" : "更换标志图片"}</span>
                  </label>
                )}
              </div>

              {shopError && (
                <div className="supplier-inline-error">
                  <Icon name="alert" size={15} />
                  {shopError}
                </div>
              )}

              <div className="merchant-card-actions">
                <button
                  className="supplier-primary-button"
                  disabled={
                    !canEditShop ||
                    !canSaveStorefrontState ||
                    savingShop ||
                    uploadingLogo
                  }
                  title={
                    !canEditShop
                      ? "当前岗位无店铺编辑权限"
                      : !canSaveStorefrontState
                        ? "商家通过审核后才可修改店铺资料"
                        : undefined
                  }
                  onClick={() => void handleSaveShop()}
                >
                  {savingShop ? "保存中…" : "保存店铺资料"}
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="supplier-table-card merchant-settings-card">
          <div className="merchant-card-head">
            <div>
              <h2>门店与自提网点（{pickupPoints.length}）</h2>
              <p>
                支持配置多家直营门店或仓库自提点，买家下单时可自行选择就近网点自提。
              </p>
            </div>
            <button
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
              新增自提网点
            </button>
          </div>

          <div className="merchant-card-body">
            {!canReadPickupPoints ? (
              <EmptyState
                title="无网点读取权限"
                desc="当前岗位未授权读取自提网点列表"
              />
            ) : loadingPoints ? (
              <div>正在加载自提网点…</div>
            ) : pickupPoints.length === 0 ? (
              <EmptyState
                title="暂未配置自提门店网点"
                desc="点击右上角「新增自提网点」可添加直营门店或分仓提货点（如一店、二店、三店）"
              />
            ) : (
              <div className="merchant-pickup-list">
                {pickupPoints.map((pt) => (
                  <div className="merchant-pickup-card" key={pt.id}>
                    <div className="merchant-pickup-main">
                      <div>
                        <b>{pt.name}</b>
                        <i
                          className={`supplier-status-pill ${
                            pt.enabled ? "tone-green" : "tone-gray"
                          }`}
                        >
                          {pt.enabled ? "启用中" : "已停用"}
                        </i>
                      </div>
                      <p>{pt.address}</p>
                      <small>
                        联系电话：{pt.contactPhone}
                        {pt.businessHours ? ` · 营业时间：${pt.businessHours}` : ""}
                      </small>
                    </div>
                    <div className="offer-actions">
                      <button
                        disabled={!canManagePickupPoints || !isMerchantActive}
                        onClick={() =>
                          setPointDrawer({ mode: "edit", item: pt })
                        }
                      >
                        编辑
                      </button>
                      <button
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
                ? `自提网点「${saved.name}」已创建`
                : `自提网点「${saved.name}」已更新`,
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
    initial?.businessHours ?? "09:00-20:30",
  );
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    if (!name.trim()) {
      setError("请填写门店/自提网点名称");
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
      subtitle={
        mode === "create"
          ? "启用后买方在结算自提时可直接选择该门店"
          : `${initial?.id} · 版本 v${initial?.version ?? 0}`
      }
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
          <label className="supplier-form-field">
            <span>
              网点联系电话 <em>*</em>
            </span>
            <input
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder="例如：0755-83001122"
              aria-label="自提网点电话"
            />
          </label>
          <label className="supplier-form-field">
            <span>营业与提货时间</span>
            <input
              value={businessHours}
              onChange={(e) => setBusinessHours(e.target.value)}
              placeholder="例如：周一至周日 09:00-21:00"
              aria-label="营业时间"
            />
          </label>
        </div>

        {mode === "edit" && (
          <label className="merchant-check-chip merchant-inline-toggle">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span>启用该自提网点（停用后仅新订单不可选，不影响已有订单）</span>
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
        <button className="supplier-outline-button" onClick={onClose}>
          取消
        </button>
        <button
          className="supplier-primary-button"
          disabled={busy}
          onClick={() => void submit()}
        >
          {busy ? "保存中…" : mode === "create" ? "确认创建网点" : "保存网点修改"}
        </button>
      </div>
    </SupplierDrawer>
  );
}
