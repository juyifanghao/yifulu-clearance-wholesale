import {
  hasAnyPermission,
  hasPermission,
  type AccessContext,
} from "../../../domain/accessControl";
import type { ShopInfo } from "../../../types";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import type { SellerType } from "../merchantApi";
import type {
  MerchantStorefrontView,
  PickupPointItem,
} from "../api/merchantStoreApi";

export function resolveStoreSettingsPermissions(
  access: AccessContext,
  merchantState?: string,
) {
  return {
    canEditShop: hasPermission(access, "merchant.shop.edit"),
    canReadPickupPoints: hasAnyPermission(access, [
      "merchant.shop.edit",
      "merchant.order.read",
      "merchant.order.ship",
      "merchant.pickup.verify",
      "merchant.staff.manage",
    ]),
    canManagePickupPoints: hasAnyPermission(access, [
      "merchant.shop.edit",
      "merchant.order.ship",
      "merchant.pickup.verify",
    ]),
    canSaveStorefrontState:
      !merchantState ||
      merchantState === "ACTIVE" ||
      merchantState === "SUSPENDED",
    isMerchantActive: !merchantState || merchantState === "ACTIVE",
  };
}

export function formatPickupPointCopyText(pt: PickupPointItem): string {
  return [
    pt.name,
    pt.address,
    `电话：${pt.contactPhone}`,
    pt.businessHours ? `营业时间：${pt.businessHours}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export type StoreProfileField =
  | "shopName"
  | "intro"
  | "servicePhone"
  | "pickupAddress";

export interface StoreProfileState {
  sellerType: SellerType;
  shopName: string;
  intro: string;
  servicePhone: string;
  pickupAddress: string;
  logoRef: string;
  logoPreview: string | null;
  approvedCategories: string[];
  loadingShop: boolean;
  storefrontLoadError: QueryErrorInfo | null;
  savingShop: boolean;
  uploadingLogo: boolean;
  shopError: string;
}

export type StoreProfileAction =
  | {
      type: "RESET_MERCHANT";
      sellerType: SellerType;
      merchantName: string;
    }
  | { type: "LOAD_START" }
  | { type: "LOAD_SUCCESS"; view: MerchantStorefrontView; cachedLogoPreview?: string | null }
  | { type: "SET_LOGO_PREVIEW"; preview: string | null }
  | { type: "LOAD_ERROR"; error: QueryErrorInfo }
  | { type: "LOAD_DONE" }
  | { type: "PATCH_FIELD"; field: StoreProfileField; value: string }
  | { type: "SET_SHOP_ERROR"; error: string }
  | { type: "UPLOAD_START" }
  | { type: "UPLOAD_SUCCESS"; logoRef: string; logoPreview: string }
  | { type: "UPLOAD_ERROR"; error: string }
  | { type: "UPLOAD_END" }
  | { type: "SAVE_START" }
  | { type: "SAVE_ERROR"; error: string }
  | { type: "SAVE_END" };

export function createInitialStoreProfileState({
  initialSellerType,
  merchantName,
  matchedShopInfo,
  initialLogoPreview,
  isLive,
}: {
  initialSellerType: SellerType;
  merchantName: string;
  matchedShopInfo: ShopInfo | null;
  initialLogoPreview: string | null;
  isLive: boolean;
}): StoreProfileState {
  return {
    sellerType: initialSellerType,
    shopName: matchedShopInfo?.shopName || merchantName,
    intro: matchedShopInfo?.intro ?? "",
    servicePhone: matchedShopInfo?.servicePhone ?? "",
    pickupAddress: matchedShopInfo?.pickupAddress ?? "",
    logoRef: matchedShopInfo?.logoRef ?? "",
    logoPreview: initialLogoPreview,
    approvedCategories: matchedShopInfo?.categories ?? [],
    loadingShop: isLive,
    storefrontLoadError: null,
    savingShop: false,
    uploadingLogo: false,
    shopError: "",
  };
}

export function storeProfileReducer(
  state: StoreProfileState,
  action: StoreProfileAction,
): StoreProfileState {
  switch (action.type) {
    case "RESET_MERCHANT":
      return {
        ...state,
        sellerType: action.sellerType,
        shopName: action.merchantName,
        intro: "",
        servicePhone: "",
        pickupAddress: "",
        logoRef: "",
        logoPreview: null,
        approvedCategories: [],
        storefrontLoadError: null,
        savingShop: false,
        uploadingLogo: false,
        shopError: "",
      };
    case "LOAD_START":
      return {
        ...state,
        loadingShop: true,
        storefrontLoadError: null,
      };
    case "LOAD_SUCCESS":
      return {
        ...state,
        sellerType: action.view.sellerType,
        shopName: action.view.shopName,
        intro: action.view.intro,
        servicePhone: action.view.servicePhone,
        pickupAddress: action.view.pickupAddress,
        logoRef: action.view.logoRef,
        approvedCategories: action.view.categories,
        storefrontLoadError: null,
        logoPreview:
          action.cachedLogoPreview !== undefined
            ? action.cachedLogoPreview
            : state.logoPreview,
      };
    case "SET_LOGO_PREVIEW":
      return { ...state, logoPreview: action.preview };
    case "LOAD_ERROR":
      return { ...state, storefrontLoadError: action.error };
    case "LOAD_DONE":
      return { ...state, loadingShop: false };
    case "PATCH_FIELD":
      return { ...state, [action.field]: action.value };
    case "SET_SHOP_ERROR":
      return { ...state, shopError: action.error };
    case "UPLOAD_START":
      return { ...state, shopError: "", uploadingLogo: true };
    case "UPLOAD_SUCCESS":
      return {
        ...state,
        logoRef: action.logoRef,
        logoPreview: action.logoPreview,
      };
    case "UPLOAD_ERROR":
      return { ...state, shopError: action.error };
    case "UPLOAD_END":
      return { ...state, uploadingLogo: false };
    case "SAVE_START":
      return { ...state, shopError: "", savingShop: true };
    case "SAVE_ERROR":
      return { ...state, shopError: action.error };
    case "SAVE_END":
      return { ...state, savingShop: false };
  }
}

export interface MerchantWriteGate {
  epoch: number;
  mounted: boolean;
  savingShop: boolean;
  uploadingLogo: boolean;
  togglingIds: Set<string>;
  copyTimer: number | null;
}

export function createMerchantWriteGate(): MerchantWriteGate {
  return {
    epoch: 0,
    mounted: true,
    savingShop: false,
    uploadingLogo: false,
    togglingIds: new Set<string>(),
    copyTimer: null,
  };
}

export function resetMerchantWriteGate(gate: MerchantWriteGate): void {
  gate.epoch += 1;
  gate.savingShop = false;
  gate.uploadingLogo = false;
  gate.togglingIds.clear();
  if (gate.copyTimer !== null) {
    window.clearTimeout(gate.copyTimer);
    gate.copyTimer = null;
  }
}

export function isGateActive(gate: MerchantWriteGate, reqEpoch: number): boolean {
  return gate.mounted && gate.epoch === reqEpoch;
}

export function validateStorefrontSave(
  profile: StoreProfileState,
  canEditShop: boolean,
  canSaveStorefrontState: boolean,
): string | null {
  if (profile.storefrontLoadError || profile.loadingShop) {
    return "店铺原资料尚未成功加载，请点击重新加载后再修改保存";
  }
  if (!canEditShop) return "当前岗位无店铺资料编辑权限";
  if (!canSaveStorefrontState) return "商家尚未通过准入审核，暂不可保存公开店铺资料";
  if (!profile.shopName.trim()) return "请填写公开展示店铺名称";
  return null;
}
