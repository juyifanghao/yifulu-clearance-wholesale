import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { SfIcon } from "./StorefrontIcons";
import { StorefrontHeader } from "./StorefrontHeader";
import { CatalogGrid } from "./CatalogGrid";
import { ProductDetailModal } from "./ProductDetailModal";
import { ShopView } from "./ShopView";
import { CartDrawer } from "./CartDrawer";
import { CheckoutModal } from "./CheckoutModal";
import { BuyerCenterView } from "./BuyerCenterView";
import { StorefrontAuthModal, StorefrontOpenShopModal } from "../Buyer";

const EMPTY_STATS: BuyerLiveStats = {
  pendingPay: 0,
  pendingReceive: 0,
  pendingPickup: 0,
  activeInquiries: 0,
};

export function StorefrontApp({
  user,
  onUserChange,
  onSwitchWorkspace,
  onLogout,
  onNotify,
}: {
  user: LiveUser | null;
  onUserChange: (next: LiveUser | null) => void;
  onSwitchWorkspace: (workspace: Workspace) => void;
  onLogout: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [allItems, setAllItems] = useState<CatalogItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");

  const [pageView, setPageView] = useState<StorefrontPageView>("market");
  const [productReturnView, setProductReturnView] =
    useState<"market" | "shop" | "buyer-center">("market");
  const savedScrollYRef = useRef(0);

  const [activeShopId, setActiveShopId] = useState("");
  const [buyerTab, setBuyerTab] = useState<BuyerCenterTab>("orders");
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

  // Full-page Product Detail + Drawers / Modals
  const [detailItem, setDetailItem] = useState<CatalogItem | null>(null);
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

  const [authModal, setAuthModal] = useState<{
    open: boolean;
    mode: "login" | "register";
    prompt: string;
  }>({ open: false, mode: "login", prompt: "" });
  const pendingAfterLoginRef = useRef<((loggedUser: LiveUser) => void) | null>(
    null,
  );

  const [openShopModal, setOpenShopModal] = useState(false);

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
  }, [authModal.open, cartOpen, checkoutState, openShopModal]);

  const refreshCatalog = useCallback(async (showSpinner = false) => {
    if (showSpinner) setCatalogLoading(true);
    setCatalogError("");
    try {
      const [cats, items] = await Promise.all([
        storefrontApi.loadCategories().catch(() => [] as CategoryOption[]),
        storefrontApi.loadCatalog(),
      ]);
      if (cats.length > 0) setCategories(cats);
      setAllItems(items);
    } catch (cause) {
      setCatalogError(translateStorefrontError(cause, "货源目录读取失败"));
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshCatalog(true);
  }, [refreshCatalog]);

  const refreshCart = useCallback(async () => {
    if (!user) {
      setCart(null);
      return;
    }
    setCartLoading(true);
    try {
      const loaded = await storefrontApi.loadCart();
      setCart(loaded);
    } catch {
      // Keep previous cart state on transient failure
    } finally {
      setCartLoading(false);
    }
  }, [user]);

  const refreshBuyerStats = useCallback(async () => {
    if (!user) {
      setBuyerStats(EMPTY_STATS);
      return;
    }
    try {
      const [ordRes, quoRes, aptRes] = await Promise.allSettled([
        storefrontApi.loadBuyerOrders(),
        storefrontApi.loadBuyerQuotes(),
        storefrontApi.loadBuyerAppointments(),
      ]);
      const ords = ordRes.status === "fulfilled" ? ordRes.value : [];
      const quos = quoRes.status === "fulfilled" ? quoRes.value : [];
      const apts = aptRes.status === "fulfilled" ? aptRes.value : [];

      let pendingPay = 0;
      let pendingReceive = 0;
      let pendingPickup = 0;
      for (const o of ords) {
        const info = orderStatusInfo(o);
        if (info.bucket === "PENDING_PAY") {
          pendingPay += 1;
        } else if (
          info.bucket === "PENDING_RECEIVE" ||
          info.bucket === "PENDING_SHIP"
        ) {
          if (o.delivery?.method === "PICKUP") {
            pendingPickup += 1;
          } else if (info.bucket === "PENDING_RECEIVE") {
            pendingReceive += 1;
          }
        }
      }
      const activeInquiries =
        quos.filter(
          (q) =>
            q.state === "REQUESTED" ||
            q.state === "ISSUED" ||
            q.state === "ACCEPTED",
        ).length +
        apts.filter((a) => a.state === "REQUESTED" || a.state === "ACCEPTED")
          .length;

      setBuyerStats({
        pendingPay,
        pendingReceive,
        pendingPickup,
        activeInquiries,
      });
    } catch {
      // Keep existing stats
    }
  }, [user]);

  useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

  useEffect(() => {
    void refreshBuyerStats();
  }, [refreshBuyerStats, buyerCenterRefreshKey]);

  useEffect(() => {
    if (!user && pageView === "buyer-center") {
      setPageView("market");
    }
  }, [user, pageView]);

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
      if (pageView !== "product") {
        setProductReturnView(pageView);
        savedScrollYRef.current = window.scrollY;
      }
      setDetailItem(item);
      setDetailInitialAction(initialAction);
      setPageView("product");
      window.scrollTo(0, 0);
    },
    [pageView],
  );

  const handleCloseProductDetail = useCallback(() => {
    const targetView =
      productReturnView === "shop" && activeShopId
        ? "shop"
        : productReturnView === "buyer-center" && user
          ? "buyer-center"
          : "market";
    setPageView(targetView);
    const targetY = savedScrollYRef.current;
    window.requestAnimationFrame(() => {
      window.scrollTo(0, targetY);
    });
  }, [activeShopId, productReturnView, user]);

  const handleOpenBuyerCenter = (
    tab: BuyerCenterTab,
    orderBucket: BuyerOrderBucket = "ALL",
    inquirySub: BuyerInquirySubTab = "quotes",
  ) => {
    requireLogin(() => {
      setCartOpen(false);
      setBuyerTab(tab);
      setBuyerOrderBucket(orderBucket);
      setBuyerInquirySubTab(inquirySub);
      setPageView("buyer-center");
      window.scrollTo(0, 0);
    }, "请登录后查看订单、议价看货与发票记录");
  };

  const handleOpenShopApply = () => {
    requireLogin((loggedUser) => {
      if ((loggedUser.merchants?.length ?? 0) > 0) {
        onSwitchWorkspace("merchant");
        return;
      }
      setOpenShopModal(true);
    }, "请先登录或免费注册账号，在线提交开店申请");
  };

  const handleAddBatchToCart = async (
    entries: Array<{ listingId: string; quantity: number }>,
  ) => {
    const updated = await storefrontApi.addItemsToCart(entries);
    setCart(updated);
    const totalAdded = entries.reduce((s, e) => s + e.quantity, 0);
    onNotify(
      entries.length > 1
        ? `已将 ${entries.length} 款规格（共 ${totalAdded} 件）加入进货单`
        : "已加入进货单",
      "success",
    );
  };

  const handleQuickAddToCart = async (item: CatalogItem) => {
    const qty = Math.max(1, item.minOrderQty || 1);
    const unit = item.unit || "件";
    const runAdd = async () => {
      try {
        const updated = await storefrontApi.addItemsToCart([
          { listingId: item.id, quantity: qty },
        ]);
        setCart(updated);
        onNotify(`已将 ${qty}${unit} 加入进货单`, "success");
      } catch (cause) {
        onNotify(translateStorefrontError(cause, "加入进货单失败"), "warning");
      }
    };
    if (!user) {
      requireLogin(() => {
        void runAdd();
      }, "登录后即可将货源加入进货单");
      return;
    }
    await runAdd();
  };

  // Opening CheckoutModal NEVER destroys detailItem so closing CheckoutModal returns smoothly to the product page!
  const handleBuyNow = (selections: CheckoutSelection[]) => {
    requireLogin(() => {
      setCheckoutState({
        selections,
        fromCart: false,
      });
    }, "请先登录会员账号后继续下单");
  };

  const handleReorder = async (
    entries: Array<{ listingId: string; quantity: number }>,
  ) => {
    const updated = await storefrontApi.addItemsToCart(entries);
    setCart(updated);
    setCartOpen(true);
    onNotify("订单商品已重新加入进货单", "success");
  };

  const handleOpenProductById = async (listingId: string) => {
    const hit = allItems.find((item) => item.id === listingId);
    if (hit) {
      openProductDetailPage(hit);
      return;
    }
    try {
      const loaded = await storefrontApi.loadCatalogDetail(listingId);
      openProductDetailPage(loaded);
    } catch {
      onNotify("该商品可能已下架或售罄", "info");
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
          if (pageView !== "market") setPageView("market");
        }}
        onKeywordChange={(next) => {
          setKeywordInput(next);
          if (next === "") {
            setAppliedKeyword("");
          }
          if (pageView !== "market") {
            setPageView("market");
          }
        }}
        onClearKeyword={() => {
          setKeywordInput("");
          setAppliedKeyword("");
        }}
        onSearchSubmit={() => {
          setAppliedKeyword(keywordInput.trim());
          if (pageView !== "market") setPageView("market");
        }}
        onHotKeyword={(kw) => {
          setKeywordInput(kw);
          setAppliedKeyword(kw.trim());
          if (pageView !== "market") setPageView("market");
        }}
        onGoHome={() => {
          setPageView("market");
          setActiveShopId("");
          setHighlightOrderId("");
        }}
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

      <main className="sf-main">
        {pageView === "product" && detailItem ? (
          <ProductDetailModal
            initialItem={detailItem}
            initialAction={detailInitialAction}
            categories={categories}
            isLoggedIn={Boolean(user)}
            onClose={handleCloseProductDetail}
            onGoHome={() => {
              setPageView("market");
            }}
            onSelectCategory={(code) => {
              setSelectedCategory(code);
              setPageView("market");
            }}
            onOpenShop={(merchantId) => {
              setActiveShopId(merchantId);
              setPageView("shop");
              window.scrollTo(0, 0);
            }}
            onBuyNow={handleBuyNow}
            onAddBatchToCart={handleAddBatchToCart}
            onRequireLogin={(afterLogin) =>
              requireLogin(() => afterLogin(), "请先登录会员账号后继续操作")
            }
            onOpenMyQuotes={(subTab = "quotes") =>
              handleOpenBuyerCenter("quotes", "ALL", subTab)
            }
            onNotify={onNotify}
          />
        ) : pageView === "shop" && activeShopId ? (
          <ShopView
            merchantId={activeShopId}
            categories={categories}
            onBackToMarket={() => {
              setPageView("market");
              setActiveShopId("");
            }}
            onSelectProduct={openProductDetailPage}
            onQuickAddToCart={handleQuickAddToCart}
          />
        ) : pageView === "buyer-center" && user ? (
          <BuyerCenterView
            key={buyerCenterRefreshKey}
            activeTab={buyerTab}
            initialOrderBucket={buyerOrderBucket}
            initialInquirySubTab={buyerInquirySubTab}
            highlightOrderId={highlightOrderId}
            onTabChange={setBuyerTab}
            onBackToMarket={() => {
              setPageView("market");
              setHighlightOrderId("");
            }}
            onOpenShop={(merchantId) => {
              setActiveShopId(merchantId);
              setPageView("shop");
              window.scrollTo(0, 0);
            }}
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
              setActiveShopId(merchantId);
              setPageView("shop");
              window.scrollTo(0, 0);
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
              <span>工厂与自营仓直连 · 多规格合并算价</span>
            </div>
            <div>
              <strong>企业清仓实拍披露</strong>
              <span>撤场设备与断码尾货逐项列明成色清单</span>
            </div>
            <div>
              <strong>3家直营店免运费自提</strong>
              <span>线上下单锁库存 · 凭 8 位提货码当面取货</span>
            </div>
            <div>
              <strong>自营电子发票服务</strong>
              <span>支持企业普票与增值税专票在线申请下载</span>
            </div>
          </div>
          <div className="sf-footer-copy">
            <span>易富路批发清仓网 · B2B 源头货源与企业闲置资产采购平台</span>
          </div>
        </div>
      </footer>

      <CartDrawer
        open={cartOpen}
        isLoggedIn={Boolean(user)}
        cart={cart}
        loading={cartLoading}
        onClose={() => setCartOpen(false)}
        onCartUpdated={setCart}
        onOpenShop={(merchantId) => {
          setActiveShopId(merchantId);
          setPageView("shop");
          window.scrollTo(0, 0);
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

      {checkoutState && (
        <CheckoutModal
          user={user}
          selections={checkoutState.selections}
          fromCart={checkoutState.fromCart}
          initialOrder={checkoutState.initialOrder}
          onClose={() => setCheckoutState(null)}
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
            window.scrollTo(0, 0);
          }}
          onNotify={onNotify}
        />
      )}

      <StorefrontAuthModal
        open={authModal.open}
        initialMode={authModal.mode}
        promptText={authModal.prompt}
        onClose={() => {
          pendingAfterLoginRef.current = null;
          setAuthModal({ open: false, mode: "login", prompt: "" });
        }}
        onLoggedIn={handleAuthSuccess}
      />

      <StorefrontOpenShopModal
        open={openShopModal}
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
    </div>
  );
}
