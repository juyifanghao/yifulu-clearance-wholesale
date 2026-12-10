import {
  hasAnyPermission,
  hasPermission,
  type AccessContext,
} from "../../../domain/accessControl";
import type { MerchantPickupPointItem } from "../../../queries/merchantQueries";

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

export function formatPickupPointCopyText(pt: MerchantPickupPointItem): string {
  return [
    pt.name,
    pt.address,
    `电话：${pt.contactPhone}`,
    pt.businessHours ? `营业时间：${pt.businessHours}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export interface StorefrontFormValues {
  shopName: string;
  intro: string;
  servicePhone: string;
  pickupAddress: string;
}

export function validateStorefrontSaveInput(args: {
  shopName: string;
  loadingShop: boolean;
  hasLoadError: boolean;
  canEditShop: boolean;
  canSaveStorefrontState: boolean;
}): string | null {
  if (args.hasLoadError || args.loadingShop) {
    return "店铺原资料尚未成功加载，请点击重新加载后再修改保存";
  }
  if (!args.canEditShop) {
    return "当前岗位无店铺资料编辑权限";
  }
  if (!args.canSaveStorefrontState) {
    return "商家尚未通过准入审核，暂不可保存公开店铺资料";
  }
  if (!args.shopName.trim()) {
    return "请填写公开展示店铺名称";
  }
  return null;
}
