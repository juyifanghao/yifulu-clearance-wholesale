import { Suspense, lazy, type Dispatch } from "react";
import type { CategoryOption, LiveUser, ToastMessage } from "../../../types";
import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerLiveStats,
  BuyerOrder,
  BuyerOrderBucket,
  CatalogItem,
  CheckoutSelection,
} from "../storefrontTypes";
import { SfIcon } from "../StorefrontIcons";
import { CatalogGrid } from "../CatalogGrid";
import type {
  StorefrontFilterAction,
  StorefrontFilterState,
} from "./storefrontFilterReducer";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "./storefrontCatalogRules";
import type { StorefrontRouteState } from "./storefrontRouteReducer";

const ProductDetailModal = lazy(() =>
  import("../ProductDetailModal").then((m) => ({
    default: m.ProductDetailModal,
  })),
);
const ShopView = lazy(() =>
  import("../ShopView").then((m) => ({ default: m.ShopView })),
);
const BuyerCenterView = lazy(() =>
  import("../BuyerCenterView").then((m) => ({ default: m.BuyerCenterView })),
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

export interface StorefrontMainViewProps {
  user: LiveUser | null;
  effectiveSessionChecking: boolean;
  capabilities?: StorefrontCapabilities;
  route: StorefrontRouteState;
  filters: StorefrontFilterState;
  categories: CategoryOption[];
  allItems: CatalogItem[];
  filteredItems: CatalogItem[];
  catalogLoading: boolean;
  catalogError: string;
  buyerStats: BuyerLiveStats;
  buyerCenterRefreshKey: number;
  cartItemCount: number;
  onCloseProductDetail: () => void;
  onGoHome: () => void;
  onNavigateToMarket: () => void;
  onBackToCatalogFromShop: () => void;
  dispatchFilter: Dispatch<StorefrontFilterAction>;
  onOpenShop: (merchantId: string) => void;
  onOpenShopFromCatalog: (merchantId: string) => void;
  onSelectProduct: (item: CatalogItem, initialAction?: "bid") => void;
  onBuyNow: (selections: CheckoutSelection[]) => void;
  onAddBatchToCart: (
    entries: Array<{ listingId: string; quantity: number }>,
    idempotencyKey?: string,
  ) => Promise<void>;
  onActiveListingChange: (nextItem: CatalogItem) => void;
  onListingUnavailable: (listingId?: string) => void;
  onRequireLogin: (afterLogin: () => void) => void;
  onOpenBuyerCenter: (
    tab: BuyerCenterTab,
    orderBucket?: BuyerOrderBucket,
    inquirySub?: BuyerInquirySubTab,
  ) => void;
  onBuyerTabChange: (nextTab: BuyerCenterTab) => void;
  onOpenProductById: (listingId: string) => void;
  onPayOrder: (order: BuyerOrder) => void;
  onCheckoutWithQuote: (selections: CheckoutSelection[]) => void;
  onReorder: (entries: Array<{ listingId: string; quantity: number }>) => Promise<void>;
  onBuyerDataChanged: () => void;
  onOpenAuth: (mode: "login" | "register", prompt?: string) => void;
  onOpenShopApply: () => void;
  onOpenCart: () => void;
  onQuickAddToCart: (item: CatalogItem) => Promise<void>;
  onRetryCatalog: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function StorefrontMainView({
  user,
  effectiveSessionChecking,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  route,
  filters,
  categories,
  allItems,
  filteredItems,
  catalogLoading,
  catalogError,
  buyerStats,
  buyerCenterRefreshKey,
  cartItemCount,
  onCloseProductDetail,
  onGoHome,
  onNavigateToMarket,
  onBackToCatalogFromShop,
  dispatchFilter,
  onOpenShop,
  onOpenShopFromCatalog,
  onSelectProduct,
  onBuyNow,
  onAddBatchToCart,
  onActiveListingChange,
  onListingUnavailable,
  onRequireLogin,
  onOpenBuyerCenter,
  onBuyerTabChange,
  onOpenProductById,
  onPayOrder,
  onCheckoutWithQuote,
  onReorder,
  onBuyerDataChanged,
  onOpenAuth,
  onOpenShopApply,
  onOpenCart,
  onQuickAddToCart,
  onRetryCatalog,
  onNotify,
}: StorefrontMainViewProps) {
  return (
    <>
      <main className="sf-main">
        {route.pageView === "product" ? (
          route.detailItem ? (
            <Suspense fallback={<StorefrontRouteFallback />}>
              <ProductDetailModal
                initialItem={route.detailItem}
                initialAction={route.detailInitialAction}
                categories={categories}
                isLoggedIn={Boolean(user)}
                onClose={onCloseProductDetail}
                onGoHome={onGoHome}
                onSelectCategory={(code) => {
                  dispatchFilter({ type: "RESET_TO_CATEGORY", category: code });
                  onNavigateToMarket();
                }}
                onOpenShop={onOpenShop}
                onBuyNow={onBuyNow}
                onAddBatchToCart={onAddBatchToCart}
                onActiveListingChange={onActiveListingChange}
                onListingUnavailable={onListingUnavailable}
                onRequireLogin={onRequireLogin}
                onOpenMyQuotes={(subTab = "quotes") =>
                  onOpenBuyerCenter("quotes", "ALL", subTab)
                }
                onNotify={onNotify}
              />
            </Suspense>
          ) : route.coldProductLoading ? (
            <div className="sf-container sf-cold-loading-wrap">
              <div className="sf-state-box">
                <div className="sf-spinner" />
                <p>正在加载商品详情与实时库存…</p>
              </div>
            </div>
          ) : null
        ) : route.pageView === "shop" && route.activeShopId ? (
          <Suspense fallback={<StorefrontRouteFallback />}>
            <ShopView
              merchantId={route.activeShopId}
              categories={categories}
              capabilities={capabilities}
              onBackToMarket={onBackToCatalogFromShop}
              onSelectProduct={onSelectProduct}
              onQuickAddToCart={onQuickAddToCart}
            />
          </Suspense>
        ) : route.pageView === "buyer-center" ? (
          effectiveSessionChecking ? (
            <StorefrontRouteFallback />
          ) : user ? (
            <Suspense fallback={<StorefrontRouteFallback />}>
              <BuyerCenterView
                key={buyerCenterRefreshKey}
                userId={user.id}
                capabilities={capabilities}
                activeTab={route.buyerTab}
                initialOrderBucket={route.buyerOrderBucket}
                initialInquirySubTab={route.buyerInquirySubTab}
                highlightOrderId={route.highlightOrderId}
                onTabChange={onBuyerTabChange}
                onBackToMarket={onGoHome}
                onOpenShop={onOpenShop}
                onOpenProductById={onOpenProductById}
                onPayOrder={onPayOrder}
                onCheckoutWithQuote={onCheckoutWithQuote}
                onReorder={onReorder}
                onDataChanged={onBuyerDataChanged}
                onNotify={onNotify}
              />
            </Suspense>
          ) : (
            <div className="sf-container sf-cold-loading-wrap">
              <div className="sf-state-box">
                <h3>请登录后查看买家采购中心</h3>
                <p>
                  {capabilities.clearanceEnabled
                    ? "登录后可管理采购订单、清仓议价看货、售后服务、电子发票与收货地址"
                    : "登录后可管理采购订单、售后服务、电子发票与收货地址"}
                </p>
                <button
                  type="button"
                  className="sf-btn sf-btn-primary"
                  onClick={() =>
                    onOpenAuth("login", "请登录会员账号后查看买家采购中心")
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
            capabilities={capabilities}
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
            onSceneChange={(scene) => dispatchFilter({ type: "SET_SCENE", scene })}
            onCategoryChange={(category) => dispatchFilter({ type: "SET_CATEGORY", category })}
            onSellerFilterChange={(sellerFilter) =>
              dispatchFilter({ type: "SET_SELLER_FILTER", sellerFilter })
            }
            onPickupOnlyChange={(pickupOnly) =>
              dispatchFilter({ type: "SET_PICKUP_ONLY", pickupOnly })
            }
            onSortChange={(sortBy) => dispatchFilter({ type: "SET_SORT", sortBy })}
            onClearKeyword={() => dispatchFilter({ type: "CLEAR_KEYWORD" })}
            onResetFilters={() => dispatchFilter({ type: "RESET_ALL" })}
            onSelectProduct={onSelectProduct}
            onQuickAddToCart={onQuickAddToCart}
            onOpenShop={onOpenShopFromCatalog}
            onOpenAuth={(mode) => onOpenAuth(mode)}
            onOpenShopApply={onOpenShopApply}
            onOpenBuyerCenter={(tab, bucket, inquirySub) =>
              onOpenBuyerCenter(tab, bucket ?? "ALL", inquirySub)
            }
            onRetry={onRetryCatalog}
          />
        )}
      </main>

      <aside className="sf-float-rail" aria-label="快捷工具栏">
        <button
          type="button"
          className="sf-float-rail-btn"
          onClick={onOpenCart}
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
          onClick={() => onOpenBuyerCenter("orders")}
        >
          <SfIcon name="truck" size={18} />
          <span>我的订单</span>
        </button>
        {capabilities.clearanceEnabled && (
          <button
            type="button"
            className="sf-float-rail-btn"
            onClick={() => onOpenBuyerCenter("quotes")}
          >
            <SfIcon name="gavel" size={18} />
            <span>议价看货</span>
          </button>
        )}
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
            {capabilities.wholesaleEnabled && (
              <div>
                <strong>源头批发阶梯低价</strong>
              </div>
            )}
            {capabilities.clearanceEnabled && (
              <div>
                <strong>企业清仓实拍验货</strong>
              </div>
            )}
            <div>
              <strong>直营门店免邮自提</strong>
            </div>
            <div>
              <strong>自营普票 / 专票</strong>
            </div>
          </div>
          <div className="sf-footer-copy">
            <span>
              {capabilities.wholesaleEnabled && capabilities.clearanceEnabled
                ? "易富路批发清仓网"
                : capabilities.clearanceEnabled
                  ? "易富路企业清仓网"
                  : "易富路源头批发网"}
            </span>
          </div>
        </div>
      </footer>
    </>
  );
}
