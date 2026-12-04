import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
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
  BuyerOrder,
  BuyerOrderBucket,
  CartView,
  CatalogItem,
  CheckoutSelection,
  StorefrontPageView,
  StorefrontScene,
  StorefrontSort,
} from "./storefrontTypes";
import {
  lowestUnitPriceCents,
  orderStatusInfo,
  supportsPickup,
} from "./storefrontFormat";
import { resolveQuoteValidity } from "../../domain/clearanceValidity";
import { isListingUnavailableError } from "../../domain/listingAvailability";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { executeCheckoutSubmit } from "./checkoutTxController";
import {
  readPendingCheckoutHandle,
  reconcilePendingCheckoutHandle,
  subscribeTxHandles,
  type TxRecoveryHandle,
} from "../../services/txRecoveryStore";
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

const ProductDetailModal = lazy(() =>
  import("./ProductDetailModal").then((m) => ({
    default: m.ProductDetailModal,
  })),
);
const ShopView = lazy(() =>
  import("./ShopView").then((m) => ({ default: m.ShopView })),
);
const CartDrawer = lazy(() =>
  import("./CartDrawer").then((m) => ({ default: m.CartDrawer })),
);
const CheckoutModal = lazy(() =>
  import("./CheckoutModal").then((m) => ({ default: m.CheckoutModal })),
);
const BuyerCenterView = lazy(() =>
  import("./BuyerCenterView").then((m) => ({ default: m.BuyerCenterView })),
);
const StorefrontAuthModal = lazy(() =>
  import("../Buyer").then((m) => ({ default: m.StorefrontAuthModal })),
);
const StorefrontOpenShopModal = lazy(() =>
  import("../Buyer").then((m) => ({ default: m.StorefrontOpenShopModal })),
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
  const [scene, setScene] = useState<StorefrontScene>("ALL");
  const [keywordInput, setKeywordInput] = useState("");
  const [appliedKeyword, setAppliedKeyword] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const [sellerFilter, setSellerFilter] = useState<
    "ALL" | "SELF_OPERATED" | "FACTORY" | "MERCHANT"
  >("ALL");
  const [pickupOnly, setPickupOnly] = useState(false);
  const [sortBy, setSortBy] = useState<StorefrontSort>("RECOMMENDED");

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

  const [checkoutState, setCheckoutState] = useState<{
    selections?: CheckoutSelection[];
    fromCart?: boolean;
    initialOrder?: BuyerOrder | null;
  } | null>(null);

  const [pendingCheckoutHandle, setPendingCheckoutHandle] =
    useState<TxRecoveryHandle | null>(() => readPendingCheckoutHandle(user?.id));
  const [recoveryCollapsed, setRecoveryCollapsed] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [canReplayPendingBanner, setCanReplayPendingBanner] = useState(false);
  const recoveryBusyRef = useRef(false);
  const recoverySeqRef = useRef(0);
  const prevUserIdRef = useRef<string | null>(user?.id ?? null);
  const activeUserIdRef = useRef<string | null>(user?.id ?? null);
  const cartEpoch = useRequestEpoch(user?.id ?? "guest");
  const statsEpoch = useRequestEpoch(user?.id ?? "guest");
  const catalogEpoch = useRequestEpoch("catalog");
  const productOpenEpoch = useRequestEpoch("product-open");

  useEffect(() => {
    const sync = () => {
      const next = readPendingCheckoutHandle(user?.id);
      setPendingCheckoutHandle(next);
      if (!next) { setRecoveryCollapsed(false); setCanReplayPendingBanner(false); }
    };
    sync();
    return subscribeTxHandles(user?.id, sync);
  }, [user?.id]);

  const handleVerifyBannerPending = useCallback(async () => {
    if (!user?.id || !pendingCheckoutHandle || recoveryBusyRef.current) return;
    const expectedUserId = user.id;
    const seq = ++recoverySeqRef.current;
    recoveryBusyRef.current = true;
    setRecoveryBusy(true);
    try {
      const result = await reconcilePendingCheckoutHandle(expectedUserId, pendingCheckoutHandle, {
        queryCommandReceipt: storefrontApi.queryCommandReceipt,
        loadOrderDetail: storefrontApi.loadOrderDetail,
      });
      if (recoverySeqRef.current !== seq || activeUserIdRef.current !== expectedUserId) return;
      if (result.outcome === "COMMITTED") {
        setPendingCheckoutHandle(null); setCanReplayPendingBanner(false);
        setCheckoutState({ initialOrder: result.order });
        onNotify("已通过只读回执核对确认：订单已创建成功，已为您打开收银台", "success");
      } else if (result.outcome === "EXPIRED_UNCLAIMED") {
        setPendingCheckoutHandle(null); setCanReplayPendingBanner(false);
        onNotify("服务端已确认原结算单过期且未生成订单，已安全解除锁定", "info");
      } else if (result.outcome === "CLAIMED_OTHER") {
        setPendingCheckoutHandle(null); setCanReplayPendingBanner(false);
        onNotify("原结算单已生成订单，请前往订单中心核对", "warning");
      } else if (result.outcome === "ACTIVE_UNCOMMITTED") {
        setCanReplayPendingBanner(true);
        onNotify("服务端暂未查到成交记录且原结算单仍有效，可按原结算单重试或稍后再核对", "info");
      } else {
        onNotify(result.error ? translateStorefrontError(result.error, "核对结果失败，请稍后重试") : "暂无法确认订单状态，请稍后再次核对", "warning");
      }
    } finally {
      if (recoverySeqRef.current === seq) { recoveryBusyRef.current = false; setRecoveryBusy(false); }
    }
  }, [onNotify, pendingCheckoutHandle, user?.id]);

  const handleReplayBannerPending = useCallback(async () => {
    if (!user?.id || !pendingCheckoutHandle?.quoteId || recoveryBusyRef.current) return;
    const expectedUserId = user.id;
    const seq = ++recoverySeqRef.current;
    recoveryBusyRef.current = true;
    setRecoveryBusy(true);
    try {
      const outcome = await executeCheckoutSubmit({
        userId: expectedUserId, quoteId: pendingCheckoutHandle.quoteId,
        quoteExpiresAt: pendingCheckoutHandle.quoteExpiresAt, fromCart: pendingCheckoutHandle.fromCart,
        summary: pendingCheckoutHandle.summary, existingHandle: pendingCheckoutHandle,
        placeOrder: storefrontApi.placeOrder,
      });
      if (recoverySeqRef.current !== seq || activeUserIdRef.current !== expectedUserId) return;
      if (outcome.outcome === "COMMITTED") {
        setPendingCheckoutHandle(null); setCanReplayPendingBanner(false);
        setCheckoutState({ initialOrder: outcome.order });
        onNotify("订单提交成功，请完成支付", "success");
      } else if (outcome.outcome === "REJECTED") {
        setPendingCheckoutHandle(null); setCanReplayPendingBanner(false);
        onNotify(translateStorefrontError(outcome.error, "原结算单已变更或失效，请重新下单"), "warning");
      } else if (outcome.outcome === "UNKNOWN") {
        setCanReplayPendingBanner(false);
        onNotify("提交结果仍未确认，请稍后点击「立即核对结果」", "warning");
      }
    } finally {
      if (recoverySeqRef.current === seq) { recoveryBusyRef.current = false; setRecoveryBusy(false); }
    }
  }, [onNotify, pendingCheckoutHandle, user?.id]);

  const [authModal, setAuthModal] = useState<{
    open: boolean;
    mode: "login" | "register";
    prompt: string;
  }>({ open: false, mode: "login", prompt: "" });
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
      recoverySeqRef.current += 1;
      recoveryBusyRef.current = false;
      setRecoveryBusy(false);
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
    const trimmed = keywordInput.trim();
    if (trimmed === "") {
      setAppliedKeyword("");
      return;
    }
    const timer = window.setTimeout(() => {
      setAppliedKeyword(trimmed);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [keywordInput]);

  // Global Escape key handler to close topmost active modal/drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (authModal.open) {
        pendingAfterLoginRef.current = null;
        setAuthModal({ open: false, mode: "login", prompt: "" });
        if (pageView === "buyer-center" && !user) {
          setPageView("market");
          replaceStorefrontHash("#market");
        }
        return;
      }
      if (openShopModal) {
        setOpenShopModal(false);
        return;
      }
      if (checkoutState) {
        setCheckoutState(null);
        return;
      }
      if (cartOpen) {
        setCartOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [authModal.open, cartOpen, checkoutState, openShopModal, pageView, user]);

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

  const filteredItems = useMemo(() => {
    const q = appliedKeyword.trim().toLowerCase();
    const filtered = allItems.filter((item) => {
      if (scene !== "ALL" && item.scene !== scene) return false;
      if (selectedCategory !== "ALL" && item.category !== selectedCategory) {
        return false;
      }
      if (sellerFilter !== "ALL" && item.sellerType !== sellerFilter) {
        return false;
      }
      if (pickupOnly && !supportsPickup(item)) {
        return false;
      }
      if (q) {
        const hay = `${item.title} ${item.merchantName} ${item.description ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === "PRICE_ASC") {
      return [...filtered].sort(
        (a, b) => lowestUnitPriceCents(a) - lowestUnitPriceCents(b),
      );
    }
    if (sortBy === "PRICE_DESC") {
      return [...filtered].sort(
        (a, b) => lowestUnitPriceCents(b) - lowestUnitPriceCents(a),
      );
    }
    if (sortBy === "MOQ_ASC") {
      return [...filtered].sort(
        (a, b) => (a.minOrderQty ?? 1) - (b.minOrderQty ?? 1),
      );
    }
    return filtered;
  }, [
    allItems,
    scene,
    selectedCategory,
    sellerFilter,
    pickupOnly,
    appliedKeyword,
    sortBy,
  ]);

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

  return (
    <div className="sf-root">
      <StorefrontHeader
        user={user}
        pageView={pageView}
        scene={scene}
        keyword={keywordInput}
        cartCount={cartItemCount}
        onSceneChange={(next) => {
          setScene(next);
          if (pageView !== "market") navigateToMarketHome();
        }}
        onKeywordChange={(next) => {
          setKeywordInput(next);
          if (next === "") {
            setAppliedKeyword("");
          }
          if (pageView !== "market") {
            navigateToMarketHome();
          }
        }}
        onClearKeyword={() => {
          setKeywordInput("");
          setAppliedKeyword("");
        }}
        onSearchSubmit={() => {
          setAppliedKeyword(keywordInput.trim());
          if (pageView !== "market") navigateToMarketHome();
        }}
        onHotKeyword={(kw) => {
          setKeywordInput(kw);
          setAppliedKeyword(kw.trim());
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

      {user && pendingCheckoutHandle && !checkoutState && (
        <div className="sf-container">
          {recoveryCollapsed ? (
            <button
              type="button"
              className="sf-tx-recovery-pill"
              data-testid="storefront-tx-recovery-pill"
              onClick={() => setRecoveryCollapsed(false)}
            >
              有 1 笔未确认结果的订单提交 · 点击展开核对
            </button>
          ) : (
            <div
              className="sf-tx-recovery-banner"
              data-testid="storefront-tx-recovery-banner"
            >
              <div className="sf-tx-recovery-copy">
                <strong>检测到未确认结果的订单提交（已暂停重复下单）</strong>
                <span>
                  {pendingCheckoutHandle.summary
                    ? `${pendingCheckoutHandle.summary} · `
                    : ""}
                  请通过服务端只读回执核对是否已下单成功，避免重复锁库存。
                </span>
              </div>
              <div className="sf-tx-recovery-actions">
                <button
                  type="button"
                  className="sf-btn sf-btn-buy-now"
                  data-testid="storefront-tx-verify-btn"
                  disabled={recoveryBusy}
                  onClick={() => void handleVerifyBannerPending()}
                >
                  {recoveryBusy ? "核对中…" : "立即核对结果"}
                </button>
                {canReplayPendingBanner && pendingCheckoutHandle.quoteId && (
                  <button
                    type="button"
                    className="sf-btn sf-btn-ghost"
                    data-testid="storefront-tx-replay-btn"
                    disabled={recoveryBusy}
                    onClick={() => void handleReplayBannerPending()}
                  >
                    按原结算单重试
                  </button>
                )}
                <button
                  type="button"
                  className="sf-btn sf-btn-ghost"
                  data-testid="storefront-tx-collapse-btn"
                  onClick={() => setRecoveryCollapsed(true)}
                >
                  收起提示
                </button>
              </div>
            </div>
          )}
        </div>
      )}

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
                  setSelectedCategory(code);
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
            scene={scene}
            selectedCategory={selectedCategory}
            sellerFilter={sellerFilter}
            pickupOnly={pickupOnly}
            sortBy={sortBy}
            keyword={appliedKeyword}
            onSceneChange={setScene}
            onCategoryChange={setSelectedCategory}
            onSellerFilterChange={setSellerFilter}
            onPickupOnlyChange={setPickupOnly}
            onSortChange={setSortBy}
            onClearKeyword={() => {
              setKeywordInput("");
              setAppliedKeyword("");
            }}
            onResetFilters={() => {
              setScene("ALL");
              setSelectedCategory("ALL");
              setSellerFilter("ALL");
              setPickupOnly(false);
              setSortBy("RECOMMENDED");
              setKeywordInput("");
              setAppliedKeyword("");
            }}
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

      {cartOpen && (
        <Suspense fallback={null}>
          <CartDrawer
            open={cartOpen}
            isLoggedIn={Boolean(user)}
            cart={cart}
            loading={cartLoading}
            onClose={() => setCartOpen(false)}
            onCartUpdated={handleScopedCartUpdate}
            onReloadCart={refreshCart}
            onOpenShop={(merchantId) => {
              setCartOpen(false);
              openShopPage(merchantId);
            }}
            onOpenProductById={(listingId) => {
              void handleOpenProductById(listingId);
            }}
            onCheckoutGroup={(_merchantId, selections) => {
              setCartOpen(false);
              setCheckoutState({ selections, fromCart: true });
            }}
            onOpenAuth={() => {
              setCartOpen(false);
              setAuthModal({
                open: true,
                mode: "login",
                prompt: "登录后即可同步进货单与阶梯批价",
              });
            }}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {checkoutState && (
        <Suspense fallback={null}>
          <CheckoutModal
            user={user}
            selections={checkoutState.selections}
            fromCart={checkoutState.fromCart}
            initialOrder={checkoutState.initialOrder}
            onClose={() => setCheckoutState(null)}
            onCartSynced={handleScopedCartUpdate}
            onListingUnavailable={() => handleListingUnavailable()}
            onReturnToMarket={() => {
              setCheckoutState(null);
              navigateToMarketHome();
            }}
            onReturnToCart={(message) => {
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
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {authModal.open && (
        <Suspense fallback={null}>
          <StorefrontAuthModal
            open={authModal.open}
            initialMode={authModal.mode}
            promptText={authModal.prompt}
            onClose={() => {
              pendingAfterLoginRef.current = null;
              setAuthModal({ open: false, mode: "login", prompt: "" });
              if (pageView === "buyer-center" && !user) {
                setPageView("market");
                replaceStorefrontHash("#market");
              }
            }}
            onLoggedIn={handleAuthSuccess}
          />
        </Suspense>
      )}

      {openShopModal && (
        <Suspense fallback={null}>
          <StorefrontOpenShopModal
            open={openShopModal}
            user={user}
            onClose={() => setOpenShopModal(false)}
            onApplied={(updatedUser) => {
              setOpenShopModal(false);
              onUserChange(updatedUser);
              if ((updatedUser.merchants?.length ?? 0) > 0) {
                onSwitchWorkspace("merchant");
              }
            }}
            onNotify={onNotify}
          />
        </Suspense>
      )}
    </div>
  );
}
