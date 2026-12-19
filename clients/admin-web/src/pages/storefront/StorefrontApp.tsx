import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  HashRouter,
  useInRouterContext,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { createHashRouterWindow } from "../../app/AppWorkspaceHelpers";
import { resolveMerchantEntry } from "../../domain/merchantEntry";
import type { BuyerFavoriteItemResponseDTO } from "../../generated/contracts";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import { queryKeys } from "../../queries/queryKeys";
import { useStorefrontFavoritesQuery } from "../../queries/storefrontQueries";
import {
  SESSION_CLEARED_EVENT,
  SESSION_EXPIRED_EVENT,
  getSessionEpoch,
} from "../../services/sessionGuard";
import type { LiveUser, ToastMessage, Workspace } from "../../types";
import {
  BuyerQuickListModal,
  type BuyerQuickListMode,
} from "./BuyerQuickListModal";
import { StorefrontHeader } from "./StorefrontHeader";
import { isCatalogHeroCollapsed } from "./catalog/catalogGridModel";
import {
  clearFootprintIds,
  loadFootprintIds,
  recordFootprintId,
} from "./app/buyerQuickStorage";
import { isSceneEnabled } from "./app/storefrontCatalogRules";
import {
  INITIAL_STOREFRONT_FILTER_STATE,
  filterAndSortCatalogItems,
  storefrontFilterReducer,
} from "./app/storefrontFilterReducer";
import { StorefrontMainView } from "./app/StorefrontMainView";
import {
  StorefrontOverlays,
  type StorefrontAuthModalState,
  type StorefrontCheckoutState,
} from "./app/StorefrontOverlays";
import { StorefrontRecoveryBanner } from "./app/StorefrontRecoveryBanner";
import { useStorefrontCatalogAndBuyerData } from "./app/useStorefrontCatalogAndBuyerData";
import { clearCheckoutDeliveryDraft } from "./checkout/checkoutDraftStorage";
import {
  isDirectPublicMediaUrl,
  storefrontApi,
  translateStorefrontError,
} from "./storefrontApi";
import {
  buildBuyerCenterPath,
  buildBuyerOrderHash,
  buildStorefrontProductPath,
  buildStorefrontShopPath,
} from "./storefrontRouting";
import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerOrderBucket,
  CatalogItem,
  CheckoutSelection,
  StorefrontPageView,
} from "./storefrontTypes";

export interface StorefrontAppProps {
  user: LiveUser | null;
  sessionChecking?: boolean;
  onUserChange: (next: LiveUser | null) => void;
  onSwitchWorkspace: (
    workspace: Workspace,
    userOverride?: LiveUser | null,
  ) => void;
  onLogout: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

function pageViewFromPathname(pathname: string): StorefrontPageView {
  if (pathname.startsWith("/market/product/")) return "product";
  if (pathname.startsWith("/market/shop/")) return "shop";
  if (pathname.startsWith("/market/buyer/")) return "buyer-center";
  return "market";
}

function mapFavoriteDtoToCatalogItem(
  fav: BuyerFavoriteItemResponseDTO,
): CatalogItem {
  const isClearance = fav.scene === "CLEARANCE";
  const priceCents = fav.unitPriceCents ?? 0;
  const images = fav.firstImage ? [fav.firstImage] : [];
  return {
    id: fav.listingId,
    scene: isClearance ? "CLEARANCE" : "WHOLESALE",
    merchantId: fav.merchantId,
    merchantName: fav.shopName,
    sellerType: fav.sellerType,
    available: fav.available ? 1 : 0,
    availability: fav.availability,
    title: fav.title,
    category: "",
    priceCents,
    moqUnitPriceCents: priceCents,
    unit: fav.unit || undefined,
    images: isClearance ? undefined : images,
    publicUrl: isDirectPublicMediaUrl(fav.firstImage) ? fav.firstImage : undefined,
    disclosure: isClearance && images.length > 0 ? { images } : undefined,
  };
}

function EnsureStorefrontRouter({ children }: { children: ReactNode }) {
  const inRouter = useInRouterContext();
  const routerWindow = useMemo(
    () =>
      !inRouter && typeof window !== "undefined"
        ? createHashRouterWindow(window)
        : undefined,
    [inRouter],
  );
  if (inRouter) return <>{children}</>;
  return (
    <HashRouter useTransitions={false} window={routerWindow}>
      {children}
    </HashRouter>
  );
}

export function StorefrontApp(props: StorefrontAppProps) {
  return (
    <EnsureStorefrontRouter>
      <StorefrontAppInner {...props} />
    </EnsureStorefrontRouter>
  );
}

function StorefrontAppInner({
  user,
  sessionChecking = false,
  onUserChange,
  onSwitchWorkspace,
  onLogout,
  onNotify,
}: StorefrontAppProps) {
  const queryClient = useAppQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const pageView = pageViewFromPathname(location.pathname);

  const [filters, dispatchFilter] = useReducer(
    storefrontFilterReducer,
    INITIAL_STOREFRONT_FILTER_STATE,
  );
  const [localSessionChecking, setLocalSessionChecking] = useState<boolean>(() =>
    Boolean(!user && storefrontApi.hasSessionToken()),
  );
  const [sessionResetEpoch, setSessionResetEpoch] = useState(0);
  const [buyerOrderBucket, setBuyerOrderBucket] =
    useState<BuyerOrderBucket>("ALL");
  const [buyerInquirySubTab, setBuyerInquirySubTab] =
    useState<BuyerInquirySubTab>("quotes");
  const [cartOpen, setCartOpen] = useState(false);
  const [checkoutState, setCheckoutState] =
    useState<StorefrontCheckoutState | null>(null);
  const [authModal, setAuthModal] = useState<StorefrontAuthModalState>({
    open: false,
    mode: "login",
    prompt: "",
  });
  const [openShopModal, setOpenShopModal] = useState(false);
  const [footprintIds, setFootprintIds] = useState<string[]>(() =>
    loadFootprintIds(user?.id ?? null),
  );
  const [quickListMode, setQuickListMode] = useState<BuyerQuickListMode | null>(
    null,
  );

  useEffect(() => {
    setFootprintIds(loadFootprintIds(user?.id ?? null));
  }, [user?.id]);

  const prevPathnameRef = useRef(location.pathname);
  const lastNonProductPathRef = useRef("/market");
  const prevUserIdRef = useRef<string | null>(user?.id ?? null);
  const activeUserIdRef = useRef<string | null>(user?.id ?? null);
  const pendingAfterLoginRef = useRef<((loggedUser: LiveUser) => void) | null>(
    null,
  );
  const pendingBuyerRouteAuthRef = useRef(false);
  const checkoutStateRef = useRef<StorefrontCheckoutState | null>(null);
  const onUserChangeRef = useRef(onUserChange);
  const effectiveSessionChecking = Boolean(
    sessionChecking || (!user && localSessionChecking),
  );

  useEffect(() => {
    checkoutStateRef.current = checkoutState;
  }, [checkoutState]);
  useEffect(() => {
    onUserChangeRef.current = onUserChange;
  }, [onUserChange]);
  useEffect(() => {
    if (pageView !== "product") {
      lastNonProductPathRef.current = `${location.pathname}${location.search}`;
    }
  }, [location.pathname, location.search, pageView]);

  const requireLogin = useCallback(
    (
      action: (loggedUser: LiveUser) => void,
      prompt = "请登录会员账号后继续操作",
    ) => {
      if (user) {
        action(user);
        return;
      }
      pendingAfterLoginRef.current = action;
      setAuthModal({ open: true, mode: "login", prompt });
    },
    [user],
  );

  const handleOpenCartDrawer = useCallback(() => setCartOpen(true), []);
  const handleCloseCartDrawer = useCallback(() => setCartOpen(false), []);

  const dismissTransientOverlays = useCallback(() => {
    setCheckoutState(null);
    setCartOpen(false);
    setOpenShopModal(false);
    pendingAfterLoginRef.current = null;
    pendingBuyerRouteAuthRef.current = false;
    setAuthModal((prev) =>
      prev.open ? { open: false, mode: "login", prompt: "" } : prev,
    );
  }, []);

  useEffect(() => {
    if (prevPathnameRef.current !== location.pathname) {
      prevPathnameRef.current = location.pathname;
      dismissTransientOverlays();
    }
  }, [dismissTransientOverlays, location.pathname]);

  const serverCatalogParams = useMemo(
    () => ({
      scene: filters.scene !== "ALL" ? filters.scene : undefined,
      category:
        filters.selectedCategory !== "ALL"
          ? filters.selectedCategory
          : undefined,
      q: filters.appliedKeyword.trim() || undefined,
      singleUnitOnly: filters.singleUnitOnly,
      sampleOnly: filters.sampleOnly,
      mixedBatchOnly: filters.mixedBatchOnly,
      inspectionOnly: filters.inspectionOnly,
    }),
    [
      filters.appliedKeyword,
      filters.inspectionOnly,
      filters.mixedBatchOnly,
      filters.sampleOnly,
      filters.scene,
      filters.selectedCategory,
      filters.singleUnitOnly,
    ],
  );

  const data = useStorefrontCatalogAndBuyerData({
    user,
    activeUserIdRef,
    catalogParams: serverCatalogParams,
    requireLogin,
    onOpenCartDrawer: handleOpenCartDrawer,
    onNotify,
  });
  const favoritesQuery = useStorefrontFavoritesQuery(user?.id);

  useEffect(() => {
    if (user || !storefrontApi.hasSessionToken()) {
      setLocalSessionChecking(false);
      return;
    }
    let cancelled = false;
    const probeEpoch = getSessionEpoch();
    setLocalSessionChecking(true);
    storefrontApi
      .me()
      .then((loadedUser) => {
        if (
          !cancelled &&
          getSessionEpoch() === probeEpoch &&
          storefrontApi.hasSessionToken()
        ) {
          onUserChange(loadedUser);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLocalSessionChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, onUserChange]);

  const { resetBuyerData } = data;
  const resetSessionUiState = useCallback(
    (nextUserId: string | null) => {
      activeUserIdRef.current = nextUserId;
      setSessionResetEpoch((n) => n + 1);
      setLocalSessionChecking(false);
      dispatchFilter({ type: "CLEAR_KEYWORD" });
      dismissTransientOverlays();
    },
    [dismissTransientOverlays],
  );

  useEffect(() => {
    const nextUserId = user?.id ?? null;
    const prevUserId = prevUserIdRef.current;
    prevUserIdRef.current = nextUserId;
    if (prevUserId !== null && prevUserId !== nextUserId) {
      clearCheckoutDeliveryDraft();
      resetSessionUiState(nextUserId);
    } else {
      activeUserIdRef.current = nextUserId;
    }
  }, [resetSessionUiState, user?.id]);

  useEffect(() => {
    const onSessionCleared = () => {
      prevUserIdRef.current = null;
      clearCheckoutDeliveryDraft();
      resetBuyerData();
      resetSessionUiState(null);
    };
    const onSessionExpired = () => {
      const resumeCheckout = checkoutStateRef.current;
      const expiredUserId = activeUserIdRef.current;
      const canResumeConfirm = Boolean(
        resumeCheckout &&
          !resumeCheckout.initialOrder &&
          (resumeCheckout.selections?.length ?? 0) > 0,
      );
      prevUserIdRef.current = null;
      if (!canResumeConfirm) clearCheckoutDeliveryDraft();
      resetBuyerData();
      resetSessionUiState(null);
      if (canResumeConfirm && resumeCheckout) {
        pendingAfterLoginRef.current = (loggedUser) => {
          if (expiredUserId && loggedUser.id !== expiredUserId) {
            clearCheckoutDeliveryDraft();
          }
          setCheckoutState(resumeCheckout);
        };
        setAuthModal({
          open: true,
          mode: "login",
          prompt:
            "登录状态已失效，请重新登录后继续结算（已为您保留填写的收货信息）",
        });
      }
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
    window.addEventListener(SESSION_CLEARED_EVENT, onSessionCleared);
    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
      window.removeEventListener(SESSION_CLEARED_EVENT, onSessionCleared);
    };
  }, [resetBuyerData, resetSessionUiState]);

  useEffect(() => {
    let cancelled = false;
    const onBuyerIdentityUpdated = () => {
      const refreshEpoch = getSessionEpoch();
      const expectedUserId = activeUserIdRef.current;
      void storefrontApi
        .me()
        .then((freshUser) => {
          if (
            cancelled ||
            getSessionEpoch() !== refreshEpoch ||
            !activeUserIdRef.current ||
            (expectedUserId && freshUser.id !== expectedUserId)
          ) {
            return;
          }
          activeUserIdRef.current = freshUser.id;
          onUserChangeRef.current(freshUser);
        })
        .catch(() => undefined);
    };
    window.addEventListener(
      "yifulu-buyer-identity-updated",
      onBuyerIdentityUpdated,
    );
    return () => {
      cancelled = true;
      window.removeEventListener(
        "yifulu-buyer-identity-updated",
        onBuyerIdentityUpdated,
      );
    };
  }, []);

  useEffect(() => {
    if (pageView !== "buyer-center" || effectiveSessionChecking || user) {
      pendingBuyerRouteAuthRef.current = false;
      return;
    }
    if (!pendingBuyerRouteAuthRef.current) {
      pendingBuyerRouteAuthRef.current = true;
      pendingAfterLoginRef.current = null;
      setAuthModal({
        open: true,
        mode: "login",
        prompt: data.capabilities.clearanceEnabled
          ? "请登录会员账号后查看采购订单、议价看货与发票记录"
          : "请登录会员账号后查看采购订单与发票记录",
      });
    }
  }, [data.capabilities.clearanceEnabled, effectiveSessionChecking, pageView, user]);

  useEffect(() => {
    const trimmed = filters.keywordInput.trim();
    if (trimmed === "") {
      dispatchFilter({ type: "APPLY_KEYWORD", value: "" });
      return;
    }
    const timer = window.setTimeout(() => {
      dispatchFilter({ type: "APPLY_KEYWORD", value: trimmed });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [filters.keywordInput]);

  const visibleCategories = useMemo(
    () => data.categories.filter((cat) => cat.enabled !== false),
    [data.categories],
  );

  useEffect(() => {
    if (
      filters.scene !== "ALL" &&
      !isSceneEnabled(filters.scene, data.capabilities)
    ) {
      dispatchFilter({ type: "SET_SCENE", scene: "ALL" });
    }
    if (
      filters.sellerFilter !== "ALL" &&
      !data.capabilities.allowedSellerTypes.includes(filters.sellerFilter)
    ) {
      dispatchFilter({ type: "SET_SELLER_FILTER", sellerFilter: "ALL" });
    }
    if (!data.capabilities.wholesaleEnabled) {
      if (filters.sampleOnly) {
        dispatchFilter({ type: "SET_SAMPLE_ONLY", sampleOnly: false });
      }
      if (filters.mixedBatchOnly) {
        dispatchFilter({ type: "SET_MIXED_BATCH_ONLY", mixedBatchOnly: false });
      }
    }
    if (!data.capabilities.clearanceEnabled && filters.inspectionOnly) {
      dispatchFilter({ type: "SET_INSPECTION_ONLY", inspectionOnly: false });
    }
    if (
      data.categoriesLoaded &&
      filters.selectedCategory !== "ALL" &&
      !visibleCategories.some((cat) => cat.code === filters.selectedCategory)
    ) {
      dispatchFilter({ type: "SET_CATEGORY", category: "ALL" });
    }
  }, [
    data.capabilities,
    data.categoriesLoaded,
    filters.inspectionOnly,
    filters.mixedBatchOnly,
    filters.sampleOnly,
    filters.scene,
    filters.selectedCategory,
    filters.sellerFilter,
    visibleCategories,
  ]);

  const filteredItems = useMemo(
    () => filterAndSortCatalogItems(data.allItems, filters),
    [data.allItems, filters],
  );

  const navigateToMarket = useCallback(() => navigate("/market"), [navigate]);
  const openShopPage = useCallback(
    (merchantId: string) => {
      navigate(buildStorefrontShopPath(merchantId));
      window.scrollTo(0, 0);
    },
    [navigate],
  );
  const openProductDetailPage = useCallback(
    (item: CatalogItem, initialAction?: "bid") => {
      const target = buildStorefrontProductPath(item.id);
      navigate(initialAction === "bid" ? `${target}?action=bid` : target);
      window.scrollTo(0, 0);
    },
    [navigate],
  );
  const openProductById = useCallback(
    (listingId: string) => {
      const cleanId = listingId.trim();
      if (!cleanId) return;
      navigate(buildStorefrontProductPath(cleanId));
      window.scrollTo(0, 0);
    },
    [navigate],
  );
  const handleCloseProductDetail = useCallback(() => {
    navigate(lastNonProductPathRef.current || "/market");
  }, [navigate]);
  const handleOpenBuyerCenter = useCallback(
    (
      tab: BuyerCenterTab,
      orderBucket: BuyerOrderBucket = "ALL",
      inquirySub: BuyerInquirySubTab = "quotes",
    ) => {
      requireLogin(
        () => {
          handleCloseCartDrawer();
          setBuyerOrderBucket(orderBucket);
          setBuyerInquirySubTab(inquirySub);
          navigate(buildBuyerCenterPath(tab));
          window.scrollTo(0, 0);
        },
        data.capabilities.clearanceEnabled
          ? "请登录后查看订单、议价看货与发票记录"
          : "请登录后查看订单与发票记录",
      );
    },
    [data.capabilities.clearanceEnabled, handleCloseCartDrawer, navigate, requireLogin],
  );
  const handleBuyerTabChange = useCallback(
    (nextTab: BuyerCenterTab) => {
      navigate(buildBuyerCenterPath(nextTab));
    },
    [navigate],
  );
  const openOrderInBuyerCenter = useCallback(
    (orderId: string) => {
      const cleanId = orderId.trim();
      navigate(
        cleanId
          ? buildBuyerOrderHash(cleanId).slice(1)
          : buildBuyerCenterPath("orders"),
      );
      if (!cleanId) window.scrollTo(0, 0);
    },
    [navigate],
  );

  const handleAuthSuccess = (loggedUser: LiveUser, registered?: boolean) => {
    activeUserIdRef.current = loggedUser.id;
    onUserChange(loggedUser);
    setAuthModal({ open: false, mode: "login", prompt: "" });
    onNotify(
      registered
        ? `欢迎加入易富路，${loggedUser.login}`
        : `欢迎回来，${loggedUser.login}`,
      "success",
    );
    const pending = pendingAfterLoginRef.current;
    pendingAfterLoginRef.current = null;
    pending?.(loggedUser);
  };

  const handleCloseAuthModal = useCallback(() => {
    pendingAfterLoginRef.current = null;
    setAuthModal({ open: false, mode: "login", prompt: "" });
    if (pageView === "buyer-center" && !user) {
      navigate("/market", { replace: true });
    }
  }, [navigate, pageView, user]);

  const handleOpenShopApply = () => {
    if (!data.capabilities.externalMerchantEntryEnabled) {
      if (user) {
        const entry = resolveMerchantEntry(user);
        if (entry.hasMerchantCenter && !entry.ownerRejectedMerchant) {
          onSwitchWorkspace("merchant", user);
          return;
        }
      }
      setOpenShopModal(true);
      return;
    }
    requireLogin((loggedUser) => {
      const entry = resolveMerchantEntry(loggedUser);
      if (!entry.ownerRejectedMerchant && entry.hasMerchantCenter) {
        onSwitchWorkspace("merchant", loggedUser);
        return;
      }
      setOpenShopModal(true);
    }, "请先登录或免费注册账号，在线提交开店申请");
  };

  const openCartAndRefresh = () => {
    setCartOpen(true);
    if (user) void data.refreshCart();
  };

  const handleGoHome = useCallback(() => {
    dispatchFilter({ type: "RESET_ALL" });
    navigateToMarket();
  }, [navigateToMarket]);

  const recordProductFootprint = useCallback(
    (listingId: string) => {
      setFootprintIds(recordFootprintId(listingId, user?.id ?? null));
    },
    [user?.id],
  );

  const handleSelectProductWithFootprint = useCallback(
    (item: CatalogItem, initialAction?: "bid") => {
      recordProductFootprint(item.id);
      openProductDetailPage(item, initialAction);
    },
    [openProductDetailPage, recordProductFootprint],
  );

  const invalidateFavorites = useCallback(
    async (actorId: string) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.buyer.resource(actorId, "favorites"),
      });
    },
    [queryClient],
  );

  const handleToggleFavorite = useCallback(
    (item: CatalogItem) => {
      requireLogin((loggedUser) => {
        void (async () => {
          try {
            const res = await storefrontApi.toggleBuyerFavorite(item.id);
            if (activeUserIdRef.current !== loggedUser.id) return;
            await invalidateFavorites(loggedUser.id);
            onNotify(
              res.favorited
                ? `已收藏「${item.title}」`
                : `已取消收藏「${item.title}」`,
              "info",
            );
          } catch (cause) {
            if (activeUserIdRef.current !== loggedUser.id) return;
            onNotify(
              translateStorefrontError(cause, "收藏操作失败，请稍后重试"),
              "warning",
            );
          }
        })();
      }, "请登录会员账号后收藏常购货源");
    },
    [invalidateFavorites, onNotify, requireLogin],
  );

  const handleOpenFavorites = useCallback(() => {
    requireLogin(
      () => setQuickListMode("favorites"),
      "请登录会员账号后收藏常购货源",
    );
  }, [requireLogin]);

  const baseCatalogById = useMemo(
    () => new Map(data.baseCatalogItems.map((it) => [it.id, it])),
    [data.baseCatalogItems],
  );

  const favoriteResponse = user ? favoritesQuery.data : undefined;
  const staleFavoriteIds = useMemo(
    () => favoriteResponse?.staleListingIds ?? [],
    [favoriteResponse?.staleListingIds],
  );
  const availableFavoriteDtos = useMemo(() => {
    const staleSet = new Set(staleFavoriteIds);
    return (favoriteResponse?.items ?? []).filter(
      (it) => it.status !== "stale" && !staleSet.has(it.listingId),
    );
  }, [favoriteResponse?.items, staleFavoriteIds]);

  const favoriteIdSet = useMemo(
    () => new Set(availableFavoriteDtos.map((it) => it.listingId)),
    [availableFavoriteDtos],
  );

  const favoriteItems = useMemo(
    () =>
      availableFavoriteDtos.map(
        (fav) =>
          baseCatalogById.get(fav.listingId) ?? mapFavoriteDtoToCatalogItem(fav),
      ),
    [availableFavoriteDtos, baseCatalogById],
  );

  const footprintItems = useMemo(
    () =>
      footprintIds
        .map((id) => baseCatalogById.get(id))
        .filter((it): it is CatalogItem => Boolean(it)),
    [baseCatalogById, footprintIds],
  );

  const handleRemoveFavorite = useCallback(
    (listingId: string) => {
      if (!user) return;
      const target = favoriteItems.find((it) => it.id === listingId);
      void (async () => {
        try {
          await storefrontApi.toggleBuyerFavorite(listingId);
          if (activeUserIdRef.current !== user.id) return;
          await invalidateFavorites(user.id);
          onNotify(
            target ? `已取消收藏「${target.title}」` : "已移除失效收藏",
            "info",
          );
        } catch (cause) {
          if (activeUserIdRef.current !== user.id) return;
          onNotify(
            translateStorefrontError(cause, "取消收藏失败，请稍后重试"),
            "warning",
          );
        }
      })();
    },
    [favoriteItems, invalidateFavorites, onNotify, user],
  );

  const handleClearStaleFavorites = useCallback(() => {
    if (!user) return;
    void (async () => {
      try {
        const res = await storefrontApi.clearStaleBuyerFavorites();
        if (activeUserIdRef.current !== user.id) return;
        await invalidateFavorites(user.id);
        onNotify(
          `已清理 ${res.removedCount || staleFavoriteIds.length} 件失效收藏`,
          "info",
        );
      } catch (cause) {
        if (activeUserIdRef.current !== user.id) return;
        onNotify(
          translateStorefrontError(cause, "清理失效收藏失败，请稍后重试"),
          "warning",
        );
      }
    })();
  }, [invalidateFavorites, onNotify, staleFavoriteIds.length, user]);

  const heroSeamless =
    pageView === "market" &&
    !isCatalogHeroCollapsed({
      scene: filters.scene,
      selectedCategory: filters.selectedCategory,
      sellerFilter: filters.sellerFilter,
      appliedKeyword: filters.appliedKeyword,
      pickupOnly: filters.pickupOnly,
      singleUnitOnly: filters.singleUnitOnly,
      sampleOnly: filters.sampleOnly,
      mixedBatchOnly: filters.mixedBatchOnly,
      inspectionOnly: filters.inspectionOnly,
    });

  return (
    <div
      data-testid="storefront-page-shell"
      data-hero-seamless={heroSeamless ? "true" : "false"}
      className={`flex min-h-screen flex-col bg-[#F8FAFC] font-sans text-ink-storefront ${
        heroSeamless
          ? "bg-[linear-gradient(180deg,#FF5000_0%,#FF620F_150px,#FF883D_310px,#FFDCC2_480px,#F8FAFC_640px)]"
          : ""
      }`}
    >
      <StorefrontHeader
        user={user}
        userId={user?.id ?? null}
        capabilities={data.capabilities}
        visibleCategories={visibleCategories}
        categoriesLoaded={data.categoriesLoaded}
        pageView={pageView}
        heroSeamless={heroSeamless}
        scene={filters.scene}
        pickupOnly={filters.pickupOnly}
        keyword={filters.keywordInput}
        cartCount={data.cartItemCount}
        favoriteCount={favoriteItems.length}
        footprintCount={footprintItems.length}
        onSceneChange={(next) => {
          dispatchFilter({ type: "SET_SCENE", scene: next });
          if (pageView !== "market") navigateToMarket();
        }}
        onTogglePickupOnly={(val) => {
          dispatchFilter({ type: "SET_PICKUP_ONLY", pickupOnly: val });
          if (val && pageView !== "market") navigateToMarket();
        }}
        onSelectCategory={(code) => {
          dispatchFilter({ type: "SET_CATEGORY", category: code });
          if (pageView !== "market") navigateToMarket();
        }}
        onSellerFilterChange={(seller) => {
          dispatchFilter({ type: "SET_SELLER_FILTER", sellerFilter: seller });
          if (pageView !== "market") navigateToMarket();
        }}
        onKeywordChange={(next) =>
          dispatchFilter({ type: "SET_KEYWORD_INPUT", value: next })
        }
        onClearKeyword={() => dispatchFilter({ type: "CLEAR_KEYWORD" })}
        onSearchSubmit={() => {
          dispatchFilter({ type: "SUBMIT_KEYWORD" });
          if (pageView !== "market") navigateToMarket();
        }}
        onHotKeyword={(kw) => {
          dispatchFilter({ type: "SET_HOT_KEYWORD", value: kw });
          if (pageView !== "market") navigateToMarket();
        }}
        onGoHome={handleGoHome}
        onOpenCart={openCartAndRefresh}
        onOpenFavorites={handleOpenFavorites}
        onOpenFootprints={() => setQuickListMode("footprints")}
        onOpenBuyerCenter={(tab) => handleOpenBuyerCenter(tab)}
        onOpenAuth={(mode) => {
          pendingAfterLoginRef.current = null;
          setAuthModal({ open: true, mode, prompt: "" });
        }}
        onOpenShopApply={handleOpenShopApply}
        onSwitchWorkspace={onSwitchWorkspace}
        onLogout={() => {
          clearCheckoutDeliveryDraft();
          dispatchFilter({ type: "CLEAR_KEYWORD" });
          void onLogout();
        }}
      />

      <StorefrontRecoveryBanner
        user={user}
        hidden={Boolean(checkoutState)}
        sessionResetEpoch={sessionResetEpoch}
        activeUserIdRef={activeUserIdRef}
        onOrderCommitted={(order) => setCheckoutState({ initialOrder: order })}
        onNotify={onNotify}
      />

      <StorefrontMainView
        user={user}
        effectiveSessionChecking={effectiveSessionChecking}
        capabilities={data.capabilities}
        pageView={pageView}
        buyerOrderBucket={buyerOrderBucket}
        buyerInquirySubTab={buyerInquirySubTab}
        filters={filters}
        categories={data.categories}
        categoriesLoaded={data.categoriesLoaded}
        allItems={data.allItems}
        filteredItems={filteredItems}
        catalogLoading={data.catalogLoading}
        catalogError={data.catalogError}
        catalogHasMore={data.catalogHasMore}
        catalogLoadingMore={data.catalogLoadingMore}
        catalogLoadMoreError={data.catalogLoadMoreError}
        onLoadMoreCatalog={data.loadMoreCatalog}
        buyerStats={data.buyerStats}
        buyerStatsError={data.buyerStatsError}
        onRetryBuyerStats={() => void data.refreshBuyerStats()}
        buyerCenterRefreshKey={data.buyerCenterRefreshKey}
        cart={data.cart}
        cartItemCount={data.cartItemCount}
        favoriteIds={favoriteIdSet}
        favoriteCount={favoriteItems.length}
        footprintCount={footprintItems.length}
        onCloseProductDetail={handleCloseProductDetail}
        onGoHome={handleGoHome}
        onNavigateToMarket={navigateToMarket}
        onBackToCatalogFromShop={navigateToMarket}
        dispatchFilter={dispatchFilter}
        onOpenShop={openShopPage}
        onOpenShopFromCatalog={openShopPage}
        onSelectProduct={handleSelectProductWithFootprint}
        onBuyNow={(selections: CheckoutSelection[]) =>
          requireLogin(
            () => setCheckoutState({ selections, fromCart: false }),
            "请先登录会员账号后继续下单",
          )
        }
        onAddBatchToCart={data.handleAddBatchToCart}
        onListingUnavailable={data.handleListingUnavailable}
        onRequireLogin={(afterLogin) =>
          requireLogin(() => afterLogin(), "请先登录会员账号后继续操作")
        }
        onOpenBuyerCenter={handleOpenBuyerCenter}
        onBuyerTabChange={handleBuyerTabChange}
        onOpenOrder={openOrderInBuyerCenter}
        onOpenProductById={openProductById}
        onPayOrder={(order) => setCheckoutState({ initialOrder: order })}
        onCheckoutWithQuote={(selections) =>
          setCheckoutState({ selections, fromCart: false })
        }
        onReorder={data.handleReorder}
        onBuyerDataChanged={() => void data.refreshBuyerStats()}
        onOpenAuth={(mode, prompt = "") => {
          pendingAfterLoginRef.current = null;
          setAuthModal({ open: true, mode, prompt });
        }}
        onOpenShopApply={handleOpenShopApply}
        onSwitchMerchant={() => onSwitchWorkspace("merchant")}
        onOpenCart={openCartAndRefresh}
        onQuickAddToCart={data.handleQuickAddToCart}
        onToggleFavorite={handleToggleFavorite}
        onOpenFavorites={handleOpenFavorites}
        onOpenFootprints={() => setQuickListMode("footprints")}
        onRetryCatalog={() => void data.refreshCatalog(true)}
        onNotify={onNotify}
      />

      <BuyerQuickListModal
        open={quickListMode !== null}
        mode={quickListMode ?? "favorites"}
        items={quickListMode === "footprints" ? footprintItems : favoriteItems}
        staleCount={
          quickListMode === "favorites" ? staleFavoriteIds.length : 0
        }
        onClearStale={
          quickListMode === "favorites" && staleFavoriteIds.length > 0
            ? handleClearStaleFavorites
            : undefined
        }
        onClose={() => setQuickListMode(null)}
        onSelectProduct={handleSelectProductWithFootprint}
        onRemoveFavorite={handleRemoveFavorite}
        onClearFootprints={() => {
          setFootprintIds(clearFootprintIds(user?.id ?? null));
          onNotify("已清空浏览足迹", "info");
        }}
      />

      <StorefrontOverlays
        user={user}
        capabilities={data.capabilities}
        cartOpen={cartOpen}
        cart={data.cart}
        cartLoading={data.cartLoading}
        cartFetching={data.cartFetching}
        cartError={data.cartError}
        checkoutState={checkoutState}
        authModal={authModal}
        openShopModal={openShopModal}
        onCloseCart={handleCloseCartDrawer}
        onScopedCartUpdate={data.handleScopedCartUpdate}
        onReloadCart={data.refreshCart}
        onOpenShopFromCart={(merchantId) => {
          setCartOpen(false);
          openShopPage(merchantId);
        }}
        onOpenProductById={openProductById}
        onCheckoutGroup={(selections) => {
          setCartOpen(false);
          setCheckoutState({ selections, fromCart: true });
        }}
        onOpenAuthFromCart={() => {
          setCartOpen(false);
          setAuthModal({
            open: true,
            mode: "login",
            prompt: "登录后即可同步进货单与阶梯批价",
          });
        }}
        onCloseCheckout={() => {
          clearCheckoutDeliveryDraft();
          setCheckoutState(null);
        }}
        onListingUnavailable={() => data.handleListingUnavailable()}
        onReturnToMarketFromCheckout={() => {
          clearCheckoutDeliveryDraft();
          setCheckoutState(null);
          navigateToMarket();
        }}
        onReturnToCartFromCheckout={(message) => {
          clearCheckoutDeliveryDraft();
          setCheckoutState(null);
          openCartAndRefresh();
          onNotify(message, "warning");
        }}
        onOrderCreated={() => {
          clearCheckoutDeliveryDraft();
          void data.refreshCatalog(false);
          void data.refreshCart();
          void data.refreshBuyerStats();
          data.bumpBuyerCenterRefresh();
        }}
        onOrderPaid={() => {
          void data.refreshCatalog(false);
          void data.refreshBuyerStats();
          data.bumpBuyerCenterRefresh();
        }}
        onViewOrderInCenter={(orderId) => {
          clearCheckoutDeliveryDraft();
          setCheckoutState(null);
          data.bumpBuyerCenterRefresh();
          openOrderInBuyerCenter(orderId);
        }}
        onCloseAuthModal={handleCloseAuthModal}
        onAuthSuccess={handleAuthSuccess}
        onCloseOpenShopModal={() => setOpenShopModal(false)}
        onShopApplied={(updatedUser) => {
          setOpenShopModal(false);
          onUserChange(updatedUser);
          if ((updatedUser.merchants?.length ?? 0) > 0) {
            onSwitchWorkspace("merchant", updatedUser);
          }
        }}
        onNotify={onNotify}
      />
    </div>
  );
}
