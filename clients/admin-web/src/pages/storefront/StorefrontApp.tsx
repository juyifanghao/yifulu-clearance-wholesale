import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type {
  CategoryOption,
  LiveUser,
  ToastMessage,
  Workspace,
} from "../../types";
import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerLiveStats,
  BuyerOrderBucket,
  CartView,
  CatalogItem,
  CheckoutSelection,
  StorefrontPageView,
} from "./storefrontTypes";
import { orderStatusInfo } from "./storefrontFormat";
import { resolveQuoteValidity } from "../../domain/clearanceValidity";
import { isListingUnavailableError } from "../../domain/listingAvailability";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import {
  SESSION_CLEARED_EVENT,
  SESSION_EXPIRED_EVENT,
} from "../../services/sessionGuard";
import { SfIcon } from "./StorefrontIcons";
import { StorefrontHeader } from "./StorefrontHeader";
import { CatalogGrid } from "./CatalogGrid";
import {
  buildBuyerHash,
  parseStorefrontHash,
  pushStorefrontHash,
  replaceStorefrontHash,
  type ParsedStorefrontRoute,
} from "./storefrontRouting";
import { useStorefrontLocationSync } from "./useStorefrontLocationSync";
import { useRequestEpoch } from "../../utils/useRequestEpoch";
import {
  INITIAL_STOREFRONT_FILTER_STATE,
  filterAndSortCatalogItems,
  storefrontFilterReducer,
} from "./app/storefrontFilterReducer";
import { StorefrontRecoveryBanner } from "./app/StorefrontRecoveryBanner";
import {
  StorefrontOverlays,
  type StorefrontAuthModalState,
  type StorefrontCheckoutState,
} from "./app/StorefrontOverlays";

const ProductDetailModal = lazy(() =>
  import("./ProductDetailModal").then((m) => ({
    default: m.ProductDetailModal,
  })),
);
const ShopView = lazy(() =>
  import("./ShopView").then((m) => ({ default: m.ShopView })),
);
const BuyerCenterView = lazy(() =>
  import("./BuyerCenterView").then((m) => ({ default: m.BuyerCenterView })),
);

function StorefrontRouteFallback() {
  return (
    <div className="sf-container sf-cold-loading-wrap">
      <div className="sf-state-box">
        <div className="sf-spinner" />
        <p>加载中…</p>
      </div>
    </div>
  );
}

const EMPTY_STATS: BuyerLiveStats = {
  pendingPay: 0,
  pendingReceive: 0,
  pendingPickup: 0,
  activeInquiries: 0,
};

export function StorefrontApp({
  user,
  sessionChecking = false,
  onUserChange,
  onSwitchWorkspace,
  onLogout,
  onNotify,
}: {
  user: LiveUser | null;
  sessionChecking?: boolean;
  onUserChange: (next: LiveUser | null) => void;
  onSwitchWorkspace: (workspace: Workspace) => void;
  onLogout: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [bootRoute] = useState<ParsedStorefrontRoute>(() => {
    const raw =
      typeof window !== "undefined" ? window.location.hash : "#market";
    return parseStorefrontHash(raw) ?? { view: "market" };
  });
  const initialRawHashRef = useRef(
    typeof window !== "undefined" ? window.location.hash : "#market",
  );
  const suppressMountResetRef = useRef(
    typeof window !== "undefined" &&
      window.location.hash.startsWith("#market/"),
  );

  const [localSessionChecking, setLocalSessionChecking] = useState<boolean>(
    () => Boolean(!user && storefrontApi.hasSessionToken()),
  );
  const effectiveSessionChecking = Boolean(
    sessionChecking || (!user && localSessionChecking),
  );

  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [allItems, setAllItems] = useState<CatalogItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");

  const [pageView, setPageView] = useState<StorefrontPageView>(
    () => bootRoute.view,
  );
  const [productReturnView, setProductReturnView] =
    useState<"market" | "shop" | "buyer-center">("market");
  const savedScrollYRef = useRef(0);

  const [activeShopId, setActiveShopId] = useState(() =>
    bootRoute.view === "shop" ? bootRoute.merchantId : "",
  );
  const [buyerTab, setBuyerTab] = useState<BuyerCenterTab>(() =>
    bootRoute.view === "buyer-center" ? bootRoute.buyerTab : "orders",
  );
  const [buyerOrderBucket, setBuyerOrderBucket] =
    useState<BuyerOrderBucket>("ALL");
  const [buyerInquirySubTab, setBuyerInquirySubTab] =
    useState<BuyerInquirySubTab>("quotes");
  const [highlightOrderId, setHighlightOrderId] = useState("");
  const [buyerCenterRefreshKey, setBuyerCenterRefreshKey] = useState(0);
  const [buyerStats, setBuyerStats] = useState<BuyerLiveStats>(EMPTY_STATS);

  // Search & filter state
  const [filters, dispatchFilter] = useReducer(
    storefrontFilterReducer,
    INITIAL_STOREFRONT_FILTER_STATE,
  );

  // Full-page Product Detail + Cold-load hydration
  const [detailItem, setDetailItem] = useState<CatalogItem | null>(null);
  const [coldProductId, setColdProductId] = useState<string>(() =>
    bootRoute.view === "product" ? bootRoute.listingId : "",
  );
  const [coldProductLoading, setColdProductLoading] = useState<boolean>(
    () => bootRoute.view === "product",
  );
  const [detailInitialAction, setDetailInitialAction] = useState<
    "bid" | undefined
  >(undefined);

  const [cartOpen, setCartOpen] = useState(false);
  const [cart, setCart] = useState<CartView | null>(null);
  const [cartLoading, setCartLoading] = useState(false);

  const [checkoutState, setCheckoutState] =
    useState<StorefrontCheckoutState | null>(null);

  const [sessionResetEpoch, setSessionResetEpoch] = useState(0);
  const prevUserIdRef = useRef<string | null>(user?.id ?? null);
  const activeUserIdRef = useRef<string | null>(user?.id ?? null);
  const cartEpoch = useRequestEpoch(user?.id ?? "guest");
  const statsEpoch = useRequestEpoch(user?.id ?? "guest");
  const catalogEpoch = useRequestEpoch("catalog");
  const productOpenEpoch = useRequestEpoch("product-open");

  const [authModal, setAuthModal] = useState<StorefrontAuthModalState>({
    open: false,
    mode: "login",
    prompt: "",
  });
  const pendingAfterLoginRef = useRef<((loggedUser: LiveUser) => void) | null>(
    null,
  );
  const pendingBuyerRouteAuthRef = useRef(false);

  const [openShopModal, setOpenShopModal] = useState(false);

  // Resolve local token session probe cleanly on cold-load
  useEffect(() => {
    if (user) {
      setLocalSessionChecking(false);
      return;
    }
    if (!storefrontApi.hasSessionToken()) {
      setLocalSessionChecking(false);
      return;
    }
    let cancelled = false;
    setLocalSessionChecking(true);
    storefrontApi
      .me()
      .then((loadedUser) => {
        if (cancelled) return;
        onUserChange(loadedUser);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) {
          setLocalSessionChecking(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user, onUserChange]);

  // Close open checkout / drawer / modal overlays so backdrops never linger across route or session changes.
  const dismissTransientOverlays = useCallback(() => {
    setCheckoutState(null);
    setCartOpen(false);
    setOpenShopModal(false);
    pendingAfterLoginRef.current = null;
    pendingBuyerRouteAuthRef.current = false;
    setAuthModal((prev) => (prev.open ? { open: false, mode: "login", prompt: "" } : prev));
  }, []);

  const resetSessionScopedState = useCallback(
    (nextUserId: string | null) => {
      activeUserIdRef.current = nextUserId;
      cartEpoch.nextEpoch();
      statsEpoch.nextEpoch();
      setSessionResetEpoch((n) => n + 1);
      setLocalSessionChecking(false);
      dismissTransientOverlays();
      setCart(null);
      setCartLoading(false);
      setBuyerStats(EMPTY_STATS);
    },
    [cartEpoch, dismissTransientOverlays, statsEpoch],
  );

  useEffect(() => {
    const nextUserId = user?.id ?? null;
    const prevUserId = prevUserIdRef.current;
    prevUserIdRef.current = nextUserId;
    if (prevUserId !== null && prevUserId !== nextUserId) {
      resetSessionScopedState(nextUserId);
    } else {
      activeUserIdRef.current = nextUserId;
    }
  }, [resetSessionScopedState, user?.id]);

  useEffect(() => {
    const onSessionEnded = () => resetSessionScopedState(null);
    window.addEventListener(SESSION_EXPIRED_EVENT, onSessionEnded);
    window.addEventListener(SESSION_CLEARED_EVENT, onSessionEnded);
    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, onSessionEnded);
      window.removeEventListener(SESSION_CLEARED_EVENT, onSessionEnded);
    };
  }, [resetSessionScopedState]);

  // Preserve deep-linked #market/... hash on initial mount if parent App resets to #market
  useEffect(() => {
    if (!suppressMountResetRef.current) return;
    const savedHash = initialRawHashRef.current;
    const timer = window.setTimeout(() => {
      if (
        suppressMountResetRef.current &&
        window.location.hash === "#market" &&
        savedHash.startsWith("#market/")
      ) {
        replaceStorefrontHash(savedHash);
      }
      suppressMountResetRef.current = false;
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Sync Browser Back / Forward & direct hash edits (#market/...)
  useStorefrontLocationSync({
    suppressMountResetRef,
    initialRawHashRef,
    onDismissOverlays: dismissTransientOverlays,
    onApplyRoute: (parsed) => {
      if (parsed.view === "market") {
        setPageView("market");
        setActiveShopId("");
        setColdProductId("");
        setColdProductLoading(false);
        return;
      }
      if (parsed.view === "product") {
        setPageView("product");
        setDetailInitialAction(undefined);
        setDetailItem((prev) =>
          prev && prev.id === parsed.listingId ? prev : null,
        );
        setColdProductId(parsed.listingId);
        return;
      }
      if (parsed.view === "shop") {
        setActiveShopId(parsed.merchantId);
        setPageView("shop");
        setColdProductId("");
        setColdProductLoading(false);
        return;
      }
      if (parsed.view === "buyer-center") {
        setBuyerTab(parsed.buyerTab);
        setPageView("buyer-center");
        setColdProductId("");
        setColdProductLoading(false);
      }
    },
  });

  // Cold-load & refresh (F5) hydration for #market/product/<listingId>
  useEffect(() => {
    if (!coldProductId) return;
    if (detailItem && detailItem.id === coldProductId) {
      setColdProductId("");
      setColdProductLoading(false);
      return;
    }
    const cachedHit = allItems.find((item) => item.id === coldProductId);
    if (cachedHit) {
      setDetailItem(cachedHit);
      setColdProductId("");
      setColdProductLoading(false);
      return;
    }
    let cancelled = false;
    setColdProductLoading(true);
    storefrontApi
      .loadCatalogDetail(coldProductId)
      .then((loaded) => {
        if (cancelled) return;
        setDetailItem(loaded);
        setColdProductId("");
        setColdProductLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        onNotify("该商品已下架或不存在", "warning");
        setColdProductId("");
        setColdProductLoading(false);
        setDetailItem(null);
        setPageView("market");
        replaceStorefrontHash("#market");
      });
    return () => {
      cancelled = true;
    };
  }, [allItems, coldProductId, detailItem, onNotify]);

  // Guard #market/buyer/* ONLY after effectiveSessionChecking finishes!
  useEffect(() => {
    if (pageView !== "buyer-center") {
      pendingBuyerRouteAuthRef.current = false;
      return;
    }
    if (effectiveSessionChecking || user) {
      pendingBuyerRouteAuthRef.current = false;
      return;
    }
    if (!pendingBuyerRouteAuthRef.current) {
      pendingBuyerRouteAuthRef.current = true;
      const targetTab = buyerTab;
      pendingAfterLoginRef.current = () => {
        setBuyerTab(targetTab);
        setPageView("buyer-center");
        replaceStorefrontHash(buildBuyerHash(targetTab));
      };
      setAuthModal({
        open: true,
        mode: "login",
        prompt: "请登录会员账号后查看采购订单、议价看货与发票记录",
      });
    }
  }, [buyerTab, effectiveSessionChecking, pageView, user]);

  // 150ms debounced live keyword filtering + instant clear when empty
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

  const refreshCatalog = useCallback(async (showSpinner = false) => {
    const { epoch } = catalogEpoch.nextEpoch();
    if (showSpinner) setCatalogLoading(true);
    setCatalogError("");
    try {
      const [cats, items] = await Promise.all([
        storefrontApi.loadCategories().catch(() => [] as CategoryOption[]),
        storefrontApi.loadCatalog(),
      ]);
      if (!catalogEpoch.isCurrent(epoch)) return;
      if (cats.length > 0) setCategories(cats);
      setAllItems(items);
    } catch (cause) {
      if (catalogEpoch.isCurrent(epoch)) setCatalogError(translateStorefrontError(cause, "货源目录读取失败"));
    } finally {
      if (catalogEpoch.isCurrent(epoch)) setCatalogLoading(false);
    }
  }, [catalogEpoch]);

  useEffect(() => {
    void refreshCatalog(true);
  }, [refreshCatalog]);

  const refreshCart = useCallback(async () => {
    const { epoch } = cartEpoch.nextEpoch();
    if (!user) { setCart(null); setCartLoading(false); return; }
    setCartLoading(true);
    try {
      const loaded = await storefrontApi.loadCart();
      if (!cartEpoch.isCurrent(epoch)) return;
      setCart(loaded);
    } catch {
      // Keep previous cart state on transient failure
    } finally {
      if (cartEpoch.isCurrent(epoch)) setCartLoading(false);
    }
  }, [cartEpoch, user]);

  const refreshBuyerStats = useCallback(async () => {
    const { epoch } = statsEpoch.nextEpoch();
    if (!user) { setBuyerStats(EMPTY_STATS); return; }
    try {
      const [ordRes, quoRes, aptRes] = await Promise.allSettled([
        storefrontApi.loadBuyerOrders(),
        storefrontApi.loadBuyerQuotes(),
        storefrontApi.loadBuyerAppointments(),
      ]);
      if (!statsEpoch.isCurrent(epoch)) return;
      const ords = ordRes.status === "fulfilled" ? ordRes.value : [];
      const quos = quoRes.status === "fulfilled" ? quoRes.value : [];
      const apts = aptRes.status === "fulfilled" ? aptRes.value : [];
      let pendingPay = 0;
      let pendingReceive = 0;
      let pendingPickup = 0;
      for (const o of ords) {
        const info = orderStatusInfo(o);
        if (info.bucket === "PENDING_PAY") pendingPay += 1;
        else if (info.bucket === "PENDING_RECEIVE" || info.bucket === "PENDING_SHIP") {
          if (o.delivery?.method === "PICKUP") pendingPickup += 1;
          else if (info.bucket === "PENDING_RECEIVE") pendingReceive += 1;
        }
      }
      const nowMs = Date.now();
      const activeInquiries =
        quos.filter((q) => resolveQuoteValidity(q, nowMs).countsAsPendingInquiry).length +
        apts.filter((a) => a.state === "REQUESTED" || a.state === "ACCEPTED").length;
      setBuyerStats({ pendingPay, pendingReceive, pendingPickup, activeInquiries });
    } catch {
      // Keep existing stats
    }
  }, [statsEpoch, user]);

  useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

  useEffect(() => {
    void refreshBuyerStats();
  }, [refreshBuyerStats, buyerCenterRefreshKey]);

  const filteredItems = useMemo(
    () => filterAndSortCatalogItems(allItems, filters),
    [allItems, filters],
  );

  const navigateToMarketHome = useCallback(() => {
    suppressMountResetRef.current = false;
    setPageView("market");
    setActiveShopId("");
    setHighlightOrderId("");
    setColdProductId("");
    setColdProductLoading(false);
    pushStorefrontHash("#market");
  }, []);

  const openShopPage = useCallback((merchantId: string) => {
    suppressMountResetRef.current = false;
    setActiveShopId(merchantId);
    setColdProductId("");
    setColdProductLoading(false);
    setPageView("shop");
    pushStorefrontHash(`#market/shop/${encodeURIComponent(merchantId)}`);
    window.scrollTo(0, 0);
  }, []);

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
    if (pending) {
      pending(loggedUser);
    }
  };

  const openProductDetailPage = useCallback(
    (item: CatalogItem, initialAction?: "bid") => {
      suppressMountResetRef.current = false;
      if (pageView !== "product") {
        setProductReturnView(pageView);
        savedScrollYRef.current = window.scrollY;
      }
      setColdProductId("");
      setColdProductLoading(false);
      setDetailItem(item);
      setDetailInitialAction(initialAction);
      setPageView("product");
      pushStorefrontHash(`#market/product/${encodeURIComponent(item.id)}`);
      window.scrollTo(0, 0);
    },
    [pageView],
  );

  const handleActiveListingChange = useCallback((nextItem: CatalogItem) => {
    setDetailItem(nextItem);
    replaceStorefrontHash(
      `#market/product/${encodeURIComponent(nextItem.id)}`,
    );
  }, []);

  const handleListingUnavailable = useCallback(
    (listingId?: string) => {
      if (listingId) {
        setAllItems((prev) => prev.filter((item) => item.id !== listingId));
      }
      void refreshCatalog(false);
      if (user) {
        void refreshCart();
      }
    },
    [refreshCart, refreshCatalog, user],
  );

  const handleCloseProductDetail = useCallback(() => {
    suppressMountResetRef.current = false;
    if (productReturnView === "shop" && activeShopId) {
      setPageView("shop");
      pushStorefrontHash(`#market/shop/${encodeURIComponent(activeShopId)}`);
    } else if (productReturnView === "buyer-center" && user) {
      setPageView("buyer-center");
      pushStorefrontHash(buildBuyerHash(buyerTab));
    } else {
      setPageView("market");
      pushStorefrontHash("#market");
    }
    const targetY = savedScrollYRef.current;
    window.requestAnimationFrame(() => {
      window.scrollTo(0, targetY);
    });
  }, [activeShopId, buyerTab, productReturnView, user]);

  const handleOpenBuyerCenter = (
    tab: BuyerCenterTab,
    orderBucket: BuyerOrderBucket = "ALL",
    inquirySub: BuyerInquirySubTab = "quotes",
  ) => {
    requireLogin(() => {
      suppressMountResetRef.current = false;
      setCartOpen(false);
      setBuyerTab(tab);
      setBuyerOrderBucket(orderBucket);
      setBuyerInquirySubTab(inquirySub);
      setPageView("buyer-center");
      pushStorefrontHash(buildBuyerHash(tab));
      window.scrollTo(0, 0);
    }, "请登录后查看订单、议价看货与发票记录");
  };

  const handleBuyerTabChange = useCallback((nextTab: BuyerCenterTab) => {
    suppressMountResetRef.current = false;
    setBuyerTab(nextTab);
    pushStorefrontHash(buildBuyerHash(nextTab));
  }, []);

  const handleOpenShopApply = () => {
    requireLogin((loggedUser) => {
      const firstMerchant = loggedUser.merchants?.[0];
      if (firstMerchant && firstMerchant.state !== "REJECTED") {
        onSwitchWorkspace("merchant");
        return;
      }
      setOpenShopModal(true);
    }, "请先登录或免费注册账号，在线提交开店申请");
  };

  const handleScopedCartUpdate = useCallback(
    (nextCart: CartView) => {
      if (!user?.id || activeUserIdRef.current !== user.id) return;
      cartEpoch.nextEpoch();
      setCart(nextCart);
    },
    [cartEpoch, user?.id],
  );

  const handleAddBatchToCart = async (
    entries: Array<{ listingId: string; quantity: number }>,
    idempotencyKey?: string,
  ) => {
    const actorId = activeUserIdRef.current ?? user?.id ?? null;
    if (!actorId) return;
    const updated = await storefrontApi.addItemsToCart(entries, idempotencyKey);
    if (activeUserIdRef.current !== actorId) return;
    cartEpoch.nextEpoch();
    setCart(updated);
    const totalAdded = entries.reduce((s, e) => s + e.quantity, 0);
    onNotify(entries.length > 1 ? `已将 ${entries.length} 款规格（共 ${totalAdded} 件）加入进货单` : "已加入进货单", "success");
  };

  const handleQuickAddToCart = async (item: CatalogItem) => {
    const qty = Math.max(1, item.minOrderQty || 1);
    const unit = item.unit || "件";
    const runAdd = async (actorId: string) => {
      try {
        const updated = await storefrontApi.addItemsToCart([{ listingId: item.id, quantity: qty }]);
        if (activeUserIdRef.current !== actorId) return;
        cartEpoch.nextEpoch();
        setCart(updated);
        onNotify(`已将 ${qty}${unit} 加入进货单`, "success");
      } catch (cause) {
        if (activeUserIdRef.current !== actorId) return;
        if (isListingUnavailableError(cause)) handleListingUnavailable(item.id);
        onNotify(translateStorefrontError(cause, "加入进货单失败"), "warning");
      }
    };
    if (!user) { requireLogin((loggedUser) => { void runAdd(loggedUser.id); }, "登录后即可将货源加入进货单"); return; }
    await runAdd(user.id);
  };

  const handleBuyNow = (selections: CheckoutSelection[]) => {
    requireLogin(() => { setCheckoutState({ selections, fromCart: false }); }, "请先登录会员账号后继续下单");
  };

  const handleReorder = async (entries: Array<{ listingId: string; quantity: number }>) => {
    const actorId = activeUserIdRef.current ?? user?.id ?? null;
    if (!actorId) return;
    const updated = await storefrontApi.addItemsToCart(entries);
    if (activeUserIdRef.current !== actorId) return;
    cartEpoch.nextEpoch();
    setCart(updated);
    setCartOpen(true);
    onNotify("订单商品已重新加入进货单", "success");
  };

  const handleOpenProductById = async (listingId: string) => {
    const { epoch } = productOpenEpoch.nextEpoch();
    const hit = allItems.find((item) => item.id === listingId);
    if (hit) { openProductDetailPage(hit); return; }
    try {
      const loaded = await storefrontApi.loadCatalogDetail(listingId);
      if (productOpenEpoch.isCurrent(epoch)) openProductDetailPage(loaded);
    } catch {
      if (productOpenEpoch.isCurrent(epoch)) onNotify("该商品已下架或不存在", "warning");
    }
  };

  const cartItemCount = useMemo(
    () => (cart ? cart.items.length : 0),
    [cart],
  );

  const handleCloseAuthModal = useCallback(() => {
    pendingAfterLoginRef.current = null;
    setAuthModal({ open: false, mode: "login", prompt: "" });
    if (pageView === "buyer-center" && !user) {
      setPageView("market");
      replaceStorefrontHash("#market");
    }
  }, [pageView, user]);

  return (
    <div className="sf-root">
      <StorefrontHeader
        user={user}
        pageView={pageView}
        scene={filters.scene}
        keyword={filters.keywordInput}
        cartCount={cartItemCount}
        onSceneChange={(next) => {
          dispatchFilter({ type: "SET_SCENE", scene: next });
          if (pageView !== "market") navigateToMarketHome();
        }}
        onKeywordChange={(next) => {
          dispatchFilter({ type: "SET_KEYWORD_INPUT", value: next });
          if (pageView !== "market") {
            navigateToMarketHome();
          }
        }}
        onClearKeyword={() => dispatchFilter({ type: "CLEAR_KEYWORD" })}
        onSearchSubmit={() => {
          dispatchFilter({ type: "SUBMIT_KEYWORD" });
          if (pageView !== "market") navigateToMarketHome();
        }}
        onHotKeyword={(kw) => {
          dispatchFilter({ type: "SET_HOT_KEYWORD", value: kw });
          if (pageView !== "market") navigateToMarketHome();
        }}
        onGoHome={navigateToMarketHome}
        onOpenCart={() => {
          setCartOpen(true);
          if (user) void refreshCart();
        }}
        onOpenBuyerCenter={(tab) => handleOpenBuyerCenter(tab)}
        onOpenAuth={(mode) => {
          pendingAfterLoginRef.current = null;
          setAuthModal({ open: true, mode, prompt: "" });
        }}
        onOpenShopApply={handleOpenShopApply}
        onSwitchWorkspace={onSwitchWorkspace}
        onLogout={() => {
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

      <main className="sf-main">
        {pageView === "product" ? (
          detailItem ? (
            <Suspense fallback={<StorefrontRouteFallback />}>
              <ProductDetailModal
                initialItem={detailItem}
                initialAction={detailInitialAction}
                categories={categories}
                isLoggedIn={Boolean(user)}
                onClose={handleCloseProductDetail}
                onGoHome={navigateToMarketHome}
                onSelectCategory={(code) => {
                  dispatchFilter({ type: "SET_CATEGORY", category: code });
                  navigateToMarketHome();
                }}
                onOpenShop={openShopPage}
                onBuyNow={handleBuyNow}
                onAddBatchToCart={handleAddBatchToCart}
                onActiveListingChange={handleActiveListingChange}
                onListingUnavailable={handleListingUnavailable}
                onRequireLogin={(afterLogin) =>
                  requireLogin(() => afterLogin(), "请先登录会员账号后继续操作")
                }
                onOpenMyQuotes={(subTab = "quotes") =>
                  handleOpenBuyerCenter("quotes", "ALL", subTab)
                }
                onNotify={onNotify}
              />
            </Suspense>
          ) : coldProductLoading ? (
            <div className="sf-container sf-cold-loading-wrap">
              <div className="sf-state-box">
                <div className="sf-spinner" />
                <p>正在加载商品详情与实时库存…</p>
              </div>
            </div>
          ) : null
        ) : pageView === "shop" && activeShopId ? (
          <Suspense fallback={<StorefrontRouteFallback />}>
            <ShopView
              merchantId={activeShopId}
              categories={categories}
              onBackToMarket={navigateToMarketHome}
              onSelectProduct={openProductDetailPage}
              onQuickAddToCart={handleQuickAddToCart}
            />
          </Suspense>
        ) : pageView === "buyer-center" ? (
          effectiveSessionChecking ? (
            <StorefrontRouteFallback />
          ) : user ? (
            <Suspense fallback={<StorefrontRouteFallback />}>
              <BuyerCenterView
                key={buyerCenterRefreshKey}
                userId={user.id}
                activeTab={buyerTab}
                initialOrderBucket={buyerOrderBucket}
                initialInquirySubTab={buyerInquirySubTab}
                highlightOrderId={highlightOrderId}
                onTabChange={handleBuyerTabChange}
                onBackToMarket={navigateToMarketHome}
                onOpenShop={openShopPage}
                onOpenProductById={(listingId) => {
                  void handleOpenProductById(listingId);
                }}
                onPayOrder={(order) => {
                  setCheckoutState({ initialOrder: order });
                }}
                onCheckoutWithQuote={(selections) => {
                  setCheckoutState({ selections, fromCart: false });
                }}
                onReorder={handleReorder}
                onDataChanged={() => void refreshBuyerStats()}
                onNotify={onNotify}
              />
            </Suspense>
          ) : (
            <div className="sf-container sf-cold-loading-wrap">
              <div className="sf-state-box">
                <h3>请登录后查看买家采购中心</h3>
                <p>登录后可管理采购订单、清仓议价看货、售后服务、电子发票与收货地址</p>
                <button
                  type="button"
                  className="sf-btn sf-btn-primary"
                  onClick={() =>
                    setAuthModal({
                      open: true,
                      mode: "login",
                      prompt: "请登录会员账号后查看买家采购中心",
                    })
                  }
                >
                  立即登录
                </button>
              </div>
            </div>
          )
        ) : (
          <CatalogGrid
            user={user}
            buyerStats={buyerStats}
            categories={categories}
            allItems={allItems}
            filteredItems={filteredItems}
            loading={catalogLoading}
            error={catalogError}
            scene={filters.scene}
            selectedCategory={filters.selectedCategory}
            sellerFilter={filters.sellerFilter}
            pickupOnly={filters.pickupOnly}
            sortBy={filters.sortBy}
            keyword={filters.appliedKeyword}
            onSceneChange={(next) => dispatchFilter({ type: "SET_SCENE", scene: next })}
            onCategoryChange={(next) => dispatchFilter({ type: "SET_CATEGORY", category: next })}
            onSellerFilterChange={(next) =>
              dispatchFilter({ type: "SET_SELLER_FILTER", sellerFilter: next })
            }
            onPickupOnlyChange={(next) =>
              dispatchFilter({ type: "SET_PICKUP_ONLY", pickupOnly: next })
            }
            onSortChange={(next) => dispatchFilter({ type: "SET_SORT", sortBy: next })}
            onClearKeyword={() => dispatchFilter({ type: "CLEAR_KEYWORD" })}
            onResetFilters={() => dispatchFilter({ type: "RESET_ALL" })}
            onSelectProduct={openProductDetailPage}
            onQuickAddToCart={handleQuickAddToCart}
            onOpenShop={(merchantId) => {
              savedScrollYRef.current = window.scrollY;
              openShopPage(merchantId);
            }}
            onOpenAuth={(mode) => {
              pendingAfterLoginRef.current = null;
              setAuthModal({ open: true, mode, prompt: "" });
            }}
            onOpenShopApply={handleOpenShopApply}
            onOpenBuyerCenter={(tab, bucket) =>
              handleOpenBuyerCenter(tab, bucket ?? "ALL")
            }
            onRetry={() => void refreshCatalog(true)}
          />
        )}
      </main>

      <aside className="sf-float-rail" aria-label="快捷工具栏">
        <button
          type="button"
          className="sf-float-rail-btn"
          onClick={() => {
            setCartOpen(true);
            if (user) void refreshCart();
          }}
        >
          <SfIcon name="cart" size={18} />
          <span>进货单</span>
          {cartItemCount > 0 && (
            <em className="sf-float-badge">{cartItemCount}</em>
          )}
        </button>
        <button
          type="button"
          className="sf-float-rail-btn"
          onClick={() => handleOpenBuyerCenter("orders")}
        >
          <SfIcon name="truck" size={18} />
          <span>我的订单</span>
        </button>
        <button
          type="button"
          className="sf-float-rail-btn"
          onClick={() => handleOpenBuyerCenter("quotes")}
        >
          <SfIcon name="gavel" size={18} />
          <span>议价看货</span>
        </button>
        <button
          type="button"
          className="sf-float-rail-btn"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
        >
          <SfIcon name="arrowUp" size={18} />
          <span>回顶部</span>
        </button>
      </aside>

      <footer className="sf-footer">
        <div className="sf-container sf-footer-inner">
          <div className="sf-footer-promises">
            <div>
              <strong>源头批发阶梯低价</strong>
            </div>
            <div>
              <strong>企业清仓实拍验货</strong>
            </div>
            <div>
              <strong>直营门店免邮自提</strong>
            </div>
            <div>
              <strong>自营普票 / 专票</strong>
            </div>
          </div>
          <div className="sf-footer-copy">
            <span>易富路批发清仓网</span>
          </div>
        </div>
      </footer>

      <StorefrontOverlays
        user={user}
        cartOpen={cartOpen}
        cart={cart}
        cartLoading={cartLoading}
        checkoutState={checkoutState}
        authModal={authModal}
        openShopModal={openShopModal}
        onCloseCart={() => setCartOpen(false)}
        onScopedCartUpdate={handleScopedCartUpdate}
        onReloadCart={refreshCart}
        onOpenShopFromCart={(merchantId) => {
          setCartOpen(false);
          openShopPage(merchantId);
        }}
        onOpenProductById={(listingId) => {
          void handleOpenProductById(listingId);
        }}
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
        onCloseCheckout={() => setCheckoutState(null)}
        onListingUnavailable={() => handleListingUnavailable()}
        onReturnToMarketFromCheckout={() => {
          setCheckoutState(null);
          navigateToMarketHome();
        }}
        onReturnToCartFromCheckout={(message) => {
          setCheckoutState(null);
          setCartOpen(true);
          void refreshCart();
          onNotify(message, "warning");
        }}
        onOrderCreated={() => {
          void refreshCatalog(false);
          void refreshCart();
          void refreshBuyerStats();
          setBuyerCenterRefreshKey((n) => n + 1);
        }}
        onOrderPaid={() => {
          void refreshCatalog(false);
          void refreshBuyerStats();
          setBuyerCenterRefreshKey((n) => n + 1);
        }}
        onViewOrderInCenter={(orderId) => {
          setCheckoutState(null);
          setHighlightOrderId(orderId);
          setBuyerTab("orders");
          setBuyerOrderBucket("ALL");
          setBuyerCenterRefreshKey((n) => n + 1);
          setPageView("buyer-center");
          pushStorefrontHash("#market/buyer/orders");
          window.scrollTo(0, 0);
        }}
        onCloseAuthModal={handleCloseAuthModal}
        onAuthSuccess={handleAuthSuccess}
        onCloseOpenShopModal={() => setOpenShopModal(false)}
        onShopApplied={(updatedUser) => {
          setOpenShopModal(false);
          onUserChange(updatedUser);
          if ((updatedUser.merchants?.length ?? 0) > 0) {
            onSwitchWorkspace("merchant");
          }
        }}
        onNotify={onNotify}
      />
    </div>
  );
}
