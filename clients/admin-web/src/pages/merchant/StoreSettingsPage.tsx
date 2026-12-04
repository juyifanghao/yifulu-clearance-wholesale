import { type AccessContext, ANONYMOUS_ACCESS } from "../../domain/accessControl";
import {
  useCallback,
  useEffect,
  useReducer,
  useState,
  type ChangeEvent,
} from "react";
import { Icon } from "../../components/ui";
import { api } from "../../services/api";
import type { LiveUser, ShopInfo, ToastMessage } from "../../types";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../utils/useRequestEpoch";
import {
  SELLER_TYPE_META,
  fetchAuthorizedEvidenceUrl,
  formatMerchantError,
  isAbortError,
  normalizeSellerType,
  uploadProductImage,
} from "./merchantApi";
import {
  loadMerchantPickupPoints,
  loadMerchantStorefront,
  saveMerchantStorefront,
  updateMerchantPickupPoint,
  type PickupPointItem,
} from "./api/merchantStoreApi";
import { SupplierPageHeading, copyTextToClipboard } from "./shared";
import { PickupPointDrawer } from "./store-settings/PickupPointDrawer";
import { PickupPointsSection } from "./store-settings/PickupPointsSection";
import {
  StoreLivePreviewBanner,
  StorefrontProfileCard,
} from "./store-settings/StorefrontProfileCard";
import {
  createInitialStoreProfileState,
  formatPickupPointCopyText,
  resolveStoreSettingsPermissions,
  storeProfileReducer,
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
  ) as
    | (LiveUser["merchants"][number] & { sellerType?: string })
    | undefined;
  const effectiveMerchantId =
    merchantId || currentMerchant?.id || shopInfo?.merchantId || "m-001";
  const initialSellerType = normalizeSellerType(currentMerchant?.sellerType);

  const {
    canEditShop,
    canReadPickupPoints,
    canManagePickupPoints,
    canSaveStorefrontState,
    isMerchantActive,
  } = resolveStoreSettingsPermissions(access, merchantState);

  const matchedShopInfo =
    shopInfo && shopInfo.merchantId === effectiveMerchantId ? shopInfo : null;

  const [profile, dispatchProfile] = useReducer(
    storeProfileReducer,
    undefined,
    () =>
      createInitialStoreProfileState({
        initialSellerType,
        merchantName,
        matchedShopInfo,
        initialLogoPreview: matchedShopInfo?.logoRef
          ? (api.getCachedEvidenceUrl(matchedShopInfo.logoRef) ?? null)
          : null,
        isLive: api.isLive(),
      }),
  );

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
    dispatchProfile({
      type: "RESET_MERCHANT",
      sellerType: initialSellerType,
      merchantName,
    });
    setPickupPoints([]);
    setPointDrawer(null);
    setPointsLoadError(null);
  }, [effectiveMerchantId, initialSellerType, merchantName]);

  const loadAll = useCallback(async () => {
    const { epoch, signal } = nextEpoch();
    dispatchProfile({ type: "LOAD_START" });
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
        const cached = view.logoRef
          ? api.getCachedEvidenceUrl(view.logoRef)
          : null;
        dispatchProfile({
          type: "LOAD_SUCCESS",
          view,
          cachedLogoPreview: view.logoRef ? (cached || undefined) : null,
        });
        if (view.logoRef && !cached && api.isLive()) {
          const preview = await fetchAuthorizedEvidenceUrl(view.logoRef);
          if (isCurrent(epoch)) {
            dispatchProfile({ type: "SET_LOGO_PREVIEW", preview });
          }
        }
      } catch (error) {
        if (isAbortError(error) || !isCurrent(epoch)) return;
        dispatchProfile({
          type: "LOAD_ERROR",
          error: classifyQueryError(
            error,
            "读取店铺公开资料失败，已禁止保存以防覆盖历史配置",
          ),
        });
      } finally {
        if (isCurrent(epoch)) {
          dispatchProfile({ type: "LOAD_DONE" });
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
    if (profile.storefrontLoadError) return;
    dispatchProfile({ type: "UPLOAD_START" });
    try {
      const id = api.isLive()
        ? await uploadProductImage(file)
        : `mock_logo_${Date.now()}`;
      const localUrl = URL.createObjectURL(file);
      api.cacheEvidenceUrl(id, localUrl);
      dispatchProfile({
        type: "UPLOAD_SUCCESS",
        logoRef: id,
        logoPreview: localUrl,
      });
      onNotify("店铺标志图片上传成功，点击保存后正式生效", "info");
    } catch (error) {
      dispatchProfile({
        type: "UPLOAD_ERROR",
        error: formatMerchantError(error, "上传店铺标志图片失败"),
      });
    } finally {
      dispatchProfile({ type: "UPLOAD_END" });
    }
  };

  const handleSaveShop = async () => {
    if (profile.storefrontLoadError || profile.loadingShop) {
      dispatchProfile({
        type: "SET_SHOP_ERROR",
        error: "店铺原资料尚未成功加载，请点击重新加载后再修改保存",
      });
      return;
    }
    if (!canEditShop) {
      dispatchProfile({
        type: "SET_SHOP_ERROR",
        error: "当前岗位无店铺资料编辑权限",
      });
      return;
    }
    if (!canSaveStorefrontState) {
      dispatchProfile({
        type: "SET_SHOP_ERROR",
        error: "商家尚未通过准入审核，暂不可保存公开店铺资料",
      });
      return;
    }
    if (!profile.shopName.trim()) {
      dispatchProfile({
        type: "SET_SHOP_ERROR",
        error: "请填写公开展示店铺名称",
      });
      return;
    }
    dispatchProfile({ type: "SAVE_START" });
    try {
      const payload = {
        merchantId: effectiveMerchantId,
        shopName: profile.shopName.trim(),
        logoRef: profile.logoRef.trim(),
        intro: profile.intro.trim(),
        servicePhone: profile.servicePhone.trim(),
        pickupAddress: profile.pickupAddress.trim(),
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
        categories: profile.approvedCategories,
      });
      onNotify("店铺展示设置已同步更新", "success");
    } catch (error) {
      dispatchProfile({
        type: "SAVE_ERROR",
        error: formatMerchantError(error, "保存店铺设置失败"),
      });
    } finally {
      dispatchProfile({ type: "SAVE_END" });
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
    const ok = await copyTextToClipboard(formatPickupPointCopyText(pt));
    if (ok) {
      setCopiedPointId(pt.id);
      window.setTimeout(() => setCopiedPointId(null), 1500);
      onNotify(`已复制「${pt.name}」地址与电话`, "success");
    } else {
      onNotify("当前环境不支持自动复制，请手动复制", "warning");
    }
  };

  const badgeMeta = SELLER_TYPE_META[profile.sellerType];
  const activePointCount = pickupPoints.filter((p) => p.enabled).length;
  const shopFormReadOnly =
    !canEditShop ||
    !canSaveStorefrontState ||
    profile.loadingShop ||
    Boolean(profile.storefrontLoadError);

  return (
    <div className="supplier-list-page store-settings-page">
      <SupplierPageHeading
        title="店铺与自提网点"
        action={
          <button
            type="button"
            className="supplier-outline-button"
            disabled={profile.loadingShop || loadingPoints}
            onClick={() => void loadAll()}
          >
            <Icon name="refresh" size={15} />
            刷新
          </button>
        }
      />

      <StoreLivePreviewBanner
        effectiveMerchantId={effectiveMerchantId}
        merchantName={merchantName}
        profile={profile}
        badgeMeta={badgeMeta}
        activePointCount={activePointCount}
      />

      <div className="merchant-settings-grid">
        <StorefrontProfileCard
          effectiveMerchantId={effectiveMerchantId}
          merchantState={merchantState}
          profile={profile}
          badgeMeta={badgeMeta}
          canEditShop={canEditShop}
          canSaveStorefrontState={canSaveStorefrontState}
          shopFormReadOnly={shopFormReadOnly}
          onReload={() => void loadAll()}
          onFieldChange={(field, value) =>
            dispatchProfile({ type: "PATCH_FIELD", field, value })
          }
          onUploadLogo={(e) => void onUploadLogo(e)}
          onSaveShop={() => void handleSaveShop()}
        />

        <PickupPointsSection
          pickupPoints={pickupPoints}
          canReadPickupPoints={canReadPickupPoints}
          canManagePickupPoints={canManagePickupPoints}
          isMerchantActive={isMerchantActive}
          loadingPoints={loadingPoints}
          pointsLoadError={pointsLoadError}
          togglingPointId={togglingPointId}
          copiedPointId={copiedPointId}
          onReload={() => void loadAll()}
          onCreatePoint={() => setPointDrawer({ mode: "create" })}
          onEditPoint={(item) => setPointDrawer({ mode: "edit", item })}
          onCopyPoint={(pt) => void handleCopyPoint(pt)}
          onTogglePoint={(pt) => void handleTogglePoint(pt)}
        />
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
