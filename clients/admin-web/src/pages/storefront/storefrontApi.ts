import {
  MAX_STOREFRONT_CURSOR_PAGES,
  buyerClient,
  fallbackMediaProxyUrlOf,
  isDirectPublicMediaUrl,
  mediaUrlOf,
  shopLogoUrl,
  translateBuyerError,
  type CatalogQueryParams,
} from "../../services/buyerClient";

export {
  MAX_STOREFRONT_CURSOR_PAGES,
  fallbackMediaProxyUrlOf,
  isDirectPublicMediaUrl,
  mediaUrlOf,
  shopLogoUrl,
};
export type { CatalogQueryParams };

export const translateStorefrontError = translateBuyerError;

/**
 * PC 买家批发商城 API 门面：
 * 100% 委托至统一 httpClient (surface: "buyer") 的 buyerClient 服务，
 * 零重复手写会话鉴权、幂等池或模块级 LRU 缓存。
 */
export const storefrontApi = {
  ...buyerClient,
  fetchStorefrontCapabilities: () => buyerClient.fetchStorefrontCapabilities(),
};
