import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CategoryOption,
  LiveUser,
  ToastMessage,
  Workspace,
} from "../../types";
import type {
  BuyerCenterTab,
  BuyerOrder,
  CartView,
  CatalogItem,
  CheckoutSelection,
  StorefrontPageView,
  StorefrontScene,
  StorefrontSort,
} from "./storefrontTypes";
import { lowestUnitPriceCents, supportsPickup } from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { StorefrontHeader } from "./StorefrontHeader";
import { CatalogGrid } from "./CatalogGrid";
import { ProductDetailModal } from "./ProductDetailModal";
import { ShopView } from "./ShopView";
import { CartDrawer } from "./CartDrawer";
import { CheckoutModal } from "./CheckoutModal";
import { BuyerCenterView } from "./BuyerCenterView";
import { StorefrontAuthModal, StorefrontOpenShopModal } from "../Buyer";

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
  const [activeShopId, setActiveShopId] = useState("");
  const [buyerTab, setBuyerTab] = useState<BuyerCenterTab>("orders");
  const [highlightOrderId, setHighlightOrderId] = useState("");
  const [buyerCenterRefreshKey, setBuyerCenterRefreshKey] = useState(0);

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

  // Modals & drawers
  const [detailItem, setDetailItem] = useState<CatalogItem | null>(null);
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

  useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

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
      registered ? `欢迎加入易富路，${loggedUser.login}` : `欢迎回来，${loggedUser.login}`,
      "success",
    );
    const pending = pendingAfterLoginRef.current;
    pendingAfterLoginRef.current = null;
    if (pending) {
      pending(loggedUser);
    }
  };

  const handleOpenBuyerCenter = (tab: BuyerCenterTab) => {
    requireLogin(() => {
      setDetailItem(null);
      setCartOpen(false);
      setBuyerTab(tab);
      setPageView("buyer-center");
    }, "请登录后查看您的订单、议价与发票记录");
  };

  const handleOpenShopApply = () => {
    requireLogin((loggedUser) => {
      if ((loggedUser.merchants?.length ?? 0) > 0) {
        onSwitchWorkspace("merchant");
        return;
      }
      setOpenShopModal(true);
    }, "请先登录或免费注册账号，即可在线提交开店申请");
  };

  const handleAddToCart = async (listingId: string, quantity: number) => {
    const currentCart = cart ?? (await storefrontApi.loadCart());
    const existing = currentCart.items.find((i) => i.listingId === listingId);
    const nextQty = existing ? existing.quantity + quantity : quantity;
    const updated = await storefrontApi.changeCart({
      listingId,
      quantity: nextQty,
      expectedVersion: currentCart.version,
      selected: true,
    });
    setCart(updated);
    onNotify("已加入进货单", "success");
  };

  const handleBuyNow = (selection: { listingId: string; quantity: number }) => {
    requireLogin(() => {
      setDetailItem(null);
      setCheckoutState({
        selections: [
          {
            listingId: selection.listingId,
            quantity: selection.quantity,
            quotationId: "",
          },
        ],
        fromCart: false,
      });
    }, "请先登录会员账号，继续确认收货或门店自提");
  };

  const handleOpenProductById = async (listingId: string) => {
    const hit = allItems.find((item) => item.id === listingId);
    if (hit) {
      setDetailItem(hit);
      return;
    }
    try {
      const loaded = await storefrontApi.loadCatalogDetail(listingId);
      setDetailItem(loaded);
    } catch {
      onNotify("该商品可能已下架或售罄", "info");
    }
  };

  const cartItemCount = useMemo(
    () =>
      cart
        ? cart.items.length
        : 0,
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
        onKeywordChange={setKeywordInput}
        onSearchSubmit={() => {
          setAppliedKeyword(keywordInput);
          if (pageView !== "market") setPageView("market");
        }}
        onHotKeyword={(kw) => {
          setKeywordInput(kw);
          setAppliedKeyword(kw);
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
        onOpenBuyerCenter={handleOpenBuyerCenter}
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
        {pageView === "shop" && activeShopId ? (
          <ShopView
            merchantId={activeShopId}
            categories={categories}
            onBackToMarket={() => {
              setPageView("market");
              setActiveShopId("");
            }}
            onSelectProduct={(item) => setDetailItem(item)}
          />
        ) : pageView === "buyer-center" && user ? (
          <BuyerCenterView
            key={buyerCenterRefreshKey}
            activeTab={buyerTab}
            highlightOrderId={highlightOrderId}
            onTabChange={setBuyerTab}
            onBackToMarket={() => {
              setPageView("market");
              setHighlightOrderId("");
            }}
            onOpenShop={(merchantId) => {
              setActiveShopId(merchantId);
              setPageView("shop");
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
            onNotify={onNotify}
          />
        ) : (
          <CatalogGrid
            user={user}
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
            onResetFilters={() => {
              setScene("ALL");
              setSelectedCategory("ALL");
              setSellerFilter("ALL");
              setPickupOnly(false);
              setSortBy("RECOMMENDED");
              setKeywordInput("");
              setAppliedKeyword("");
            }}
            onSelectProduct={(item) => setDetailItem(item)}
            onOpenShop={(merchantId) => {
              setActiveShopId(merchantId);
              setPageView("shop");
            }}
            onOpenAuth={(mode) => {
              pendingAfterLoginRef.current = null;
              setAuthModal({ open: true, mode, prompt: "" });
            }}
            onOpenShopApply={handleOpenShopApply}
            onOpenBuyerCenter={handleOpenBuyerCenter}
            onRetry={() => void refreshCatalog(true)}
          />
        )}
      </main>

      <footer className="sf-footer">
        <div className="sf-container sf-footer-inner">
          <div className="sf-footer-promises">
            <div>
              <strong>源头批发阶梯低价</strong>
              <span>工厂与自营仓直连 · 数量越多单价越省</span>
            </div>
            <div>
              <strong>企业清仓实拍披露</strong>
              <span>撤场设备与断码尾货逐项列明成色清单</span>
            </div>
            <div>
              <strong>3家直营门店免运费自提</strong>
              <span>线上下单锁库存 · 凭 8 位提货码当面交接</span>
            </div>
            <div>
              <strong>自营电子发票服务</strong>
              <span>支持企业普票与增值税专票在线申请下载</span>
            </div>
          </div>
          <div className="sf-footer-copy">
            <span>易富路批发清仓网 · B2B 源头货源与企业闲置资产交易平台</span>
          </div>
        </div>
      </footer>

      {detailItem && (
        <ProductDetailModal
          initialItem={detailItem}
          categories={categories}
          isLoggedIn={Boolean(user)}
          onClose={() => setDetailItem(null)}
          onOpenShop={(merchantId) => {
            setDetailItem(null);
            setActiveShopId(merchantId);
            setPageView("shop");
          }}
          onBuyNow={handleBuyNow}
          onAddToCart={handleAddToCart}
          onRequireLogin={(afterLogin) =>
            requireLogin(() => afterLogin(), "请先登录会员账号后继续操作")
          }
          onOpenMyQuotes={() => handleOpenBuyerCenter("quotes")}
          onNotify={onNotify}
        />
      )}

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
            setBuyerCenterRefreshKey((n) => n + 1);
          }}
          onOrderPaid={() => {
            void refreshCatalog(false);
            setBuyerCenterRefreshKey((n) => n + 1);
          }}
          onViewOrderInCenter={(orderId) => {
            setCheckoutState(null);
            setHighlightOrderId(orderId);
            setBuyerTab("orders");
            setBuyerCenterRefreshKey((n) => n + 1);
            setPageView("buyer-center");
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
