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
