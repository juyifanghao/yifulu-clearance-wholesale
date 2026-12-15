import type { MerchantTaxPolicyDTO } from "../../../generated/contracts";
import { useStorefrontShopQuery } from "../../../queries/storefrontQueries";

/**
 * 基于 TanStack Query 缓存读取商家的店铺 logoRef / logoUrl，
 * 自动防并发重复请求并在切换商家时隔离数据。
 */
export function useShopLogoRef(merchantId: string): string {
  const targetId = merchantId.trim();
  const shopQuery = useStorefrontShopQuery(targetId, Boolean(targetId));
  const shop = shopQuery.data;
  if (!shop) return "";
  if (shop.merchantId && shop.merchantId.trim() !== targetId) return "";
  return (
    shop.logoUrl?.trim() ||
    shop.publicUrl?.trim() ||
    shop.logoRef?.trim() ||
    ""
  );
}

/**
 * 复用同一份 TanStack Query 店铺缓存读取商家税票政策，用于商品详情页下单前披露。
 */
export function useShopTaxPolicy(
  merchantId: string,
): MerchantTaxPolicyDTO | null {
  const targetId = merchantId.trim();
  const shopQuery = useStorefrontShopQuery(targetId, Boolean(targetId));
  const shop = shopQuery.data;
  if (!shop) return null;
  if (shop.merchantId && shop.merchantId.trim() !== targetId) return null;
  return shop.taxPolicy ?? null;
}
