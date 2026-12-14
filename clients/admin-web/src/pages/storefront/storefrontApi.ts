import { api } from "../../services/api";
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
 * 订单快照媒体复用 apiCore 共享缓存与 inflight 并发去重，零重复拉取或解码期撤销。
 */
export const storefrontApi = {
  ...buyerClient,
  fetchStorefrontCapabilities: () => buyerClient.fetchStorefrontCapabilities(),
  getCachedOrderMediaUrl: (orderId: string, evidenceId: string) =>
    api.getCachedOrderMediaUrl(orderId, evidenceId),
  fetchOrderMediaObjectUrl: async (orderId: string, evidenceId: string) => {
    const cached = await api.fetchOrderMediaObjectUrl(orderId, evidenceId);
    if (!cached) {
      throw new Error("ORDER_MEDIA_LOAD_FAILED");
    }
    return cached;
  },
};
