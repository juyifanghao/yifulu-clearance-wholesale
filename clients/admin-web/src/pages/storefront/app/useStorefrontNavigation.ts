import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  type MutableRefObject,
} from "react";
import {
  isListingUnavailableError,
  resolveListingUnavailableMessage,
} from "../../../domain/listingAvailability";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import { queryKeys } from "../../../queries/queryKeys";
import { seedListingSnapshotsInCache } from "../../../queries/storefrontQueries";
import type { LiveUser, ToastMessage } from "../../../types";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  buildBuyerHash,
  buildBuyerOrderHash,
  pushStorefrontHash,
  replaceStorefrontHash,
  type ParsedStorefrontRoute,
} from "../storefrontRouting";
import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerOrderBucket,
  CatalogItem,
} from "../storefrontTypes";
import {
  createInitialStorefrontRouteState,
  storefrontRouteReducer,
} from "./storefrontRouteReducer";

export interface UseStorefrontNavigationParams {
  user: LiveUser | null;
  allItems: CatalogItem[];
  clearanceEnabled?: boolean;
  suppressMountResetRef: MutableRefObject<boolean>;
  requireLogin: (
    action: (loggedUser: LiveUser) => void,
    prompt?: string,
  ) => void;
  onCloseCart: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function useStorefrontNavigation({
  user,
  allItems,
  clearanceEnabled = true,
  suppressMountResetRef,
  requireLogin,
  onCloseCart,
  onNotify,
}: UseStorefrontNavigationParams) {
  const queryClient = useAppQueryClient();
  const [route, dispatchRoute] = useReducer(
    storefrontRouteReducer,
    undefined,
    createInitialStorefrontRouteState,
  );

  const savedScrollYRef = useRef(0);
  const savedShopScrollYRef = useRef(0);
  const productOpenSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const onNotifyRef = useRef(onNotify);

  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      productOpenSeqRef.current += 1;
    };
  }, []);

  const applyParsedRoute = useCallback((parsed: ParsedStorefrontRoute) => {
    dispatchRoute({ type: "APPLY_PARSED_ROUTE", parsed });
  }, []);

  useEffect(() => {
    if (!route.coldProductId) return;
    if (route.detailItem && route.detailItem.id === route.coldProductId) {
      dispatchRoute({ type: "COLD_PRODUCT_LOADED" });
      return;
    }
    const cachedHit = allItems.find((item) => item.id === route.coldProductId);
    if (cachedHit) {
      dispatchRoute({ type: "COLD_PRODUCT_LOADED", item: cachedHit });
      return;
    }
    if (route.coldProductError) return;
    let cancelled = false;
    const targetId = route.coldProductId;
    dispatchRoute({ type: "COLD_PRODUCT_START" });
    queryClient
      .fetchQuery({
        queryKey: queryKeys.buyer.resource(null, "catalog-detail", {
          listingId: targetId,
        }),
        queryFn: async ({ signal }) => {
          const loaded = await storefrontApi.loadCatalogDetail(targetId, signal);
          seedListingSnapshotsInCache(queryClient, [loaded]);
          return loaded;
        },
        staleTime: 0,
      })
      .then((loaded) => {
        if (!cancelled) {
          dispatchRoute({ type: "COLD_PRODUCT_LOADED", item: loaded });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (isListingUnavailableError(err)) {
          onNotifyRef.current(resolveListingUnavailableMessage(err), "warning");
          dispatchRoute({ type: "COLD_PRODUCT_FAILED" });
          replaceStorefrontHash("#market");
          return;
        }
        const msg = translateStorefrontError(err, "商品详情加载失败，请重试");
        onNotifyRef.current(msg, "warning");
        dispatchRoute({ type: "COLD_PRODUCT_ERROR", error: msg });
      });
    return () => {
      cancelled = true;
    };
  }, [
    allItems,
    queryClient,
    route.coldProductError,
    route.coldProductId,
    route.coldProductRetrySeq,
    route.detailItem,
  ]);

  const retryColdProduct = useCallback(() => {
    dispatchRoute({ type: "COLD_PRODUCT_RETRY" });
  }, []);

  const navigateToMarketHome = useCallback(() => {
    suppressMountResetRef.current = false;
    dispatchRoute({ type: "NAVIGATE_MARKET" });
    pushStorefrontHash("#market");
  }, [suppressMountResetRef]);

  const openShopPage = useCallback(
    (merchantId: string) => {
      suppressMountResetRef.current = false;
      dispatchRoute({ type: "OPEN_SHOP", merchantId });
      pushStorefrontHash(`#market/shop/${encodeURIComponent(merchantId)}`);
      window.scrollTo(0, 0);
    },
    [suppressMountResetRef],
  );

  const openShopFromCatalog = useCallback(
    (merchantId: string) => {
      savedScrollYRef.current = window.scrollY;
      openShopPage(merchantId);
    },
    [openShopPage],
  );

  const backToCatalogFromShop = useCallback(() => {
    suppressMountResetRef.current = false;
    dispatchRoute({ type: "NAVIGATE_MARKET" });
    pushStorefrontHash("#market");
    const targetY = savedScrollYRef.current;
    window.requestAnimationFrame(() => window.scrollTo(0, targetY));
  }, [suppressMountResetRef]);

  const openProductDetailPage = useCallback(
    (item: CatalogItem, initialAction?: "bid") => {
      suppressMountResetRef.current = false;
      if (route.pageView === "shop") {
        savedShopScrollYRef.current = window.scrollY;
      } else if (route.pageView !== "product") {
        savedScrollYRef.current = window.scrollY;
      }
      dispatchRoute({ type: "OPEN_PRODUCT_DETAIL", item, initialAction });
      pushStorefrontHash(`#market/product/${encodeURIComponent(item.id)}`);
      window.scrollTo(0, 0);
    },
    [route.pageView, suppressMountResetRef],
  );

  const handleActiveListingChange = useCallback((nextItem: CatalogItem) => {
    dispatchRoute({ type: "UPDATE_ACTIVE_LISTING", item: nextItem });
    replaceStorefrontHash(`#market/product/${encodeURIComponent(nextItem.id)}`);
  }, []);

  const handleCloseProductDetail = useCallback(() => {
    suppressMountResetRef.current = false;
    let targetY = savedScrollYRef.current;
    if (route.productReturnView === "shop" && route.activeShopId) {
      dispatchRoute({ type: "SET_PAGE_VIEW", pageView: "shop" });
      pushStorefrontHash(
        `#market/shop/${encodeURIComponent(route.activeShopId)}`,
      );
      targetY = savedShopScrollYRef.current;
    } else if (route.productReturnView === "buyer-center" && user) {
      dispatchRoute({ type: "SET_PAGE_VIEW", pageView: "buyer-center" });
      pushStorefrontHash(buildBuyerHash(route.buyerTab));
    } else {
      dispatchRoute({ type: "SET_PAGE_VIEW", pageView: "market" });
      pushStorefrontHash("#market");
    }
    window.requestAnimationFrame(() => window.scrollTo(0, targetY));
  }, [
    route.activeShopId,
    route.buyerTab,
    route.productReturnView,
    suppressMountResetRef,
    user,
  ]);

  const handleOpenBuyerCenter = useCallback(
    (
      tab: BuyerCenterTab,
      orderBucket: BuyerOrderBucket = "ALL",
      inquirySub: BuyerInquirySubTab = "quotes",
    ) => {
      requireLogin(
        () => {
          suppressMountResetRef.current = false;
          onCloseCart();
          dispatchRoute({
            type: "OPEN_BUYER_CENTER",
            tab,
            orderBucket,
            inquirySub,
          });
          pushStorefrontHash(buildBuyerHash(tab));
          window.scrollTo(0, 0);
        },
        clearanceEnabled
          ? "请登录后查看订单、议价看货与发票记录"
          : "请登录后查看订单与发票记录",
      );
    },
    [clearanceEnabled, onCloseCart, requireLogin, suppressMountResetRef],
  );

  const handleBuyerTabChange = useCallback(
    (nextTab: BuyerCenterTab) => {
      suppressMountResetRef.current = false;
      dispatchRoute({ type: "SET_BUYER_TAB", tab: nextTab });
      pushStorefrontHash(buildBuyerHash(nextTab));
    },
    [suppressMountResetRef],
  );

  const handleOpenProductById = useCallback(
    async (listingId: string) => {
      const seq = ++productOpenSeqRef.current;
      const hit = allItems.find((item) => item.id === listingId);
      if (hit) {
        openProductDetailPage(hit);
        return;
      }
      try {
        const loaded = await queryClient.fetchQuery({
          queryKey: queryKeys.buyer.resource(null, "catalog-detail", {
            listingId,
          }),
          queryFn: async ({ signal }) => {
            const detail = await storefrontApi.loadCatalogDetail(
              listingId,
              signal,
            );
            seedListingSnapshotsInCache(queryClient, [detail]);
            return detail;
          },
        });
        if (mountedRef.current && productOpenSeqRef.current === seq) {
          openProductDetailPage(loaded);
        }
      } catch (err) {
        if (mountedRef.current && productOpenSeqRef.current === seq) {
          const msg = isListingUnavailableError(err)
            ? resolveListingUnavailableMessage(err)
            : translateStorefrontError(err, "商品详情加载失败，请重试");
          onNotify(msg, "warning");
        }
      }
    },
    [allItems, onNotify, openProductDetailPage, queryClient],
  );

  const openOrderInBuyerCenter = useCallback(
    (orderId: string) => {
      const cleanId = orderId.trim();
      suppressMountResetRef.current = false;
      dispatchRoute({ type: "VIEW_ORDER_IN_CENTER", orderId: cleanId });
      pushStorefrontHash(buildBuyerOrderHash(cleanId));
      if (!cleanId) {
        window.scrollTo(0, 0);
      }
    },
    [suppressMountResetRef],
  );

  const redirectGuestToMarket = useCallback(() => {
    dispatchRoute({ type: "SET_PAGE_VIEW", pageView: "market" });
    replaceStorefrontHash("#market");
  }, []);

  const openBuyerTabDirectly = useCallback(
    (tab: BuyerCenterTab, highlightOrderId?: string) => {
      const cleanHighlight =
        tab === "orders" ? (highlightOrderId?.trim() ?? "") : "";
      if (cleanHighlight) {
        dispatchRoute({
          type: "VIEW_ORDER_IN_CENTER",
          orderId: cleanHighlight,
        });
        replaceStorefrontHash(buildBuyerOrderHash(cleanHighlight));
        return;
      }
      dispatchRoute({ type: "OPEN_BUYER_CENTER", tab });
      replaceStorefrontHash(buildBuyerHash(tab));
    },
    [],
  );

  return {
    route,
    applyParsedRoute,
    navigateToMarketHome,
    openShopPage,
    openShopFromCatalog,
    backToCatalogFromShop,
    openProductDetailPage,
    handleActiveListingChange,
    handleCloseProductDetail,
    handleOpenBuyerCenter,
    handleBuyerTabChange,
    handleOpenProductById,
    openOrderInBuyerCenter,
    redirectGuestToMarket,
    openBuyerTabDirectly,
    retryColdProduct,
  };
}
