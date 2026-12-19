import { Suspense, lazy, type Dispatch } from "react";
import { ArrowUp, FileText, Handshake, ShoppingCart } from "lucide-react";
import type { CategoryOption, LiveUser, ToastMessage } from "../../../types";
import { CatalogGrid } from "../CatalogGrid";
import {
  SF_BTN_OUTLINE,
  SF_BTN_PRIMARY,
  SF_CONTAINER,
  SF_SPINNER,
  SF_STATE_BOX,
} from "../StorefrontPrimitives";
import {
  isFactorySellerEnabled,
  isSelfOperatedOnly,
  type BuyerCenterTab,
  type BuyerInquirySubTab,
  type BuyerLiveStats,
  type BuyerOrder,
  type BuyerOrderBucket,
  type CartView,
  type CatalogItem,
  type CheckoutSelection,
} from "../storefrontTypes";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "./storefrontCatalogRules";
import type {
  StorefrontFilterAction,
  StorefrontFilterState,
} from "./storefrontFilterReducer";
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
    <div className={`${SF_CONTAINER} py-8`}>
      <div className={SF_STATE_BOX}>
        <div className={SF_SPINNER} />
        <p className="text-console text-ink-muted">加载中…</p>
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
  categoriesLoaded?: boolean;
  allItems: CatalogItem[];
  filteredItems: CatalogItem[];
  catalogLoading: boolean;
  catalogError: string;
  catalogHasMore?: boolean;
  catalogLoadingMore?: boolean;
  catalogLoadMoreError?: string;
  onLoadMoreCatalog?: () => void;
  buyerStats: BuyerLiveStats;
  buyerStatsError?: string;
  onRetryBuyerStats?: () => void;
  buyerCenterRefreshKey: number;
  cart?: CartView | null;
  cartItemCount: number;
  favoriteIds: Set<string>;
  favoriteCount?: number;
  footprintCount: number;
  onCloseProductDetail: () => void;
  onRetryColdProduct?: () => void;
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
  onOpenOrder?: (orderId: string) => void;
  onOpenProductById: (listingId: string) => void;
  onPayOrder: (order: BuyerOrder) => void;
  onCheckoutWithQuote: (selections: CheckoutSelection[]) => void;
  onReorder: (
    entries: Array<{ listingId: string; quantity: number }>,
  ) => Promise<void>;
  onBuyerDataChanged: () => void;
  onOpenAuth: (mode: "login" | "register", prompt?: string) => void;
  onOpenShopApply: () => void;
  onSwitchMerchant: () => void;
  onOpenCart: () => void;
  onQuickAddToCart: (item: CatalogItem) => Promise<void>;
  onToggleFavorite: (item: CatalogItem) => void;
  onOpenFavorites: () => void;
  onOpenFootprints: () => void;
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
  categoriesLoaded = false,
  allItems,
  filteredItems,
  catalogLoading,
  catalogError,
  catalogHasMore = false,
  catalogLoadingMore = false,
  catalogLoadMoreError = "",
  onLoadMoreCatalog,
  buyerStats,
  buyerStatsError = "",
  onRetryBuyerStats,
  buyerCenterRefreshKey,
  cart,
  cartItemCount,
  favoriteIds,
  favoriteCount,
  footprintCount,
  onCloseProductDetail,
  onRetryColdProduct,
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
  onOpenOrder,
  onOpenProductById,
  onPayOrder,
  onCheckoutWithQuote,
  onReorder,
  onBuyerDataChanged,
  onOpenAuth,
  onOpenShopApply,
  onSwitchMerchant,
  onOpenCart,
  onQuickAddToCart,
  onToggleFavorite,
  onOpenFavorites,
  onOpenFootprints,
  onRetryCatalog,
  onNotify,
}: StorefrontMainViewProps) {
  const factoryEnabled = isFactorySellerEnabled(capabilities);
  const selfOpOnly = isSelfOperatedOnly(capabilities);
  return (
    <>
      <main className="flex-1">
        {route.pageView === "product" ? (
          route.detailItem ? (
            <Suspense fallback={<StorefrontRouteFallback />}>
              <ProductDetailModal
                initialItem={route.detailItem}
                initialAction={route.detailInitialAction}
                categories={categories}
                isLoggedIn={Boolean(user)}
                cart={cart}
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
            <div className={`${SF_CONTAINER} py-8`}>
              <div className={SF_STATE_BOX}>
                <div className={SF_SPINNER} />
                <p className="text-console text-ink-muted">
                  正在加载商品详情与实时库存…
                </p>
              </div>
            </div>
          ) : route.coldProductError ? (
            <div className={`${SF_CONTAINER} py-8`}>
              <div
                className={`${SF_STATE_BOX} border-red-200`}
                role="alert"
                data-testid="product-load-error-state"
              >
                <h3 className="text-lg font-bold text-ink-storefront">
                  商品详情加载失败
                </h3>
                <p className="text-console font-medium text-status-danger">
                  {route.coldProductError}
                </p>
                <div className="mt-2 flex items-center gap-3">
                  {onRetryColdProduct ? (
                    <button
                      type="button"
                      className={SF_BTN_PRIMARY}
                      onClick={onRetryColdProduct}
                    >
                      重新加载
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={SF_BTN_OUTLINE}
                    onClick={onGoHome}
                  >
                    返回商城首页
                  </button>
                </div>
              </div>
            </div>
          ) : null
        ) : route.pageView === "shop" && route.activeShopId ? (
          <Suspense fallback={<StorefrontRouteFallback />}>
            <ShopView
              merchantId={route.activeShopId}
              categories={categories}
              categoriesLoaded={categoriesLoaded}
              capabilities={capabilities}
              favoriteIds={favoriteIds}
              onToggleFavorite={onToggleFavorite}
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
                onOpenOrder={onOpenOrder}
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
            <div className={`${SF_CONTAINER} py-8`}>
              <div className={SF_STATE_BOX}>
                <h3 className="text-base font-bold text-ink-storefront">
                  请登录后查看买家采购中心
                </h3>
                <p className="text-console text-ink-muted">
                  {capabilities.clearanceEnabled
                    ? "登录后可管理采购订单、清仓议价看货、售后服务、电子发票与收货地址"
                    : "登录后可管理采购订单、售后服务、电子发票与收货地址"}
                </p>
                <button
                  type="button"
                  className={SF_BTN_PRIMARY}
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
            categories={categories}
            categoriesLoaded={categoriesLoaded}
            allItems={allItems}
            filteredItems={filteredItems}
            loading={catalogLoading}
            error={catalogError}
            hasMore={catalogHasMore}
            loadingMore={catalogLoadingMore}
            loadMoreError={catalogLoadMoreError}
            onLoadMore={onLoadMoreCatalog}
            scene={filters.scene}
            selectedCategory={filters.selectedCategory}
            sellerFilter={filters.sellerFilter}
            appliedKeyword={filters.appliedKeyword}
            pickupOnly={filters.pickupOnly}
            singleUnitOnly={filters.singleUnitOnly}
            sampleOnly={filters.sampleOnly}
            mixedBatchOnly={filters.mixedBatchOnly}
            inspectionOnly={filters.inspectionOnly}
            sortBy={filters.sortBy}
            buyerStats={buyerStats}
            buyerStatsError={buyerStatsError}
            onRetryBuyerStats={onRetryBuyerStats}
            favoriteIds={favoriteIds}
            favoriteCount={favoriteCount}
            footprintCount={footprintCount}
            onSceneChange={(next) =>
              dispatchFilter({ type: "SET_SCENE", scene: next })
            }
            onSelectCategory={(code) =>
              dispatchFilter({ type: "SET_CATEGORY", category: code })
            }
            onSellerFilterChange={(next) =>
              dispatchFilter({ type: "SET_SELLER_FILTER", sellerFilter: next })
            }
            onClearKeyword={() => dispatchFilter({ type: "CLEAR_KEYWORD" })}
            onTogglePickupOnly={(val) =>
              dispatchFilter({ type: "SET_PICKUP_ONLY", pickupOnly: val })
            }
            onToggleSingleUnitOnly={(val) =>
              dispatchFilter({
                type: "SET_SINGLE_UNIT_ONLY",
                singleUnitOnly: val,
              })
            }
            onToggleSampleOnly={(val) =>
              dispatchFilter({ type: "SET_SAMPLE_ONLY", sampleOnly: val })
            }
            onToggleMixedBatchOnly={(val) =>
              dispatchFilter({
                type: "SET_MIXED_BATCH_ONLY",
                mixedBatchOnly: val,
              })
            }
            onToggleInspectionOnly={(val) =>
              dispatchFilter({
                type: "SET_INSPECTION_ONLY",
                inspectionOnly: val,
              })
            }
            onSortChange={(next) =>
              dispatchFilter({ type: "SET_SORT", sortBy: next })
            }
            onResetFilters={() => dispatchFilter({ type: "RESET_ALL" })}
            onSelectProduct={onSelectProduct}
            onQuickAddToCart={onQuickAddToCart}
            onToggleFavorite={onToggleFavorite}
            onOpenShop={onOpenShopFromCatalog}
            onOpenAuth={(mode) => onOpenAuth(mode, "")}
            onOpenBuyerCenter={onOpenBuyerCenter}
            onOpenShopApply={onOpenShopApply}
            onSwitchMerchant={onSwitchMerchant}
            onOpenFavorites={onOpenFavorites}
            onOpenFootprints={onOpenFootprints}
            onRetry={onRetryCatalog}
          />
        )}
      </main>

      {/* ⑦ 右侧统一垂直悬浮工具条（w-[64px] + whitespace-nowrap 彻底消除 3+1 孤字折行） */}
      {route.pageView !== "buyer-center" && (
        <aside
          aria-label="快捷工具栏"
          className="fixed right-3 bottom-24 z-40 hidden w-[64px] flex-col overflow-hidden rounded-2xl border border-[#eceef2] bg-white/95 shadow-[0_8px_28px_rgba(15,23,42,0.10)] backdrop-blur-xs lg:flex"
        >
          <button
            type="button"
            className="relative flex flex-col items-center justify-center gap-1 border-b border-[#f1f3f5] px-1.5 py-3 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-[#fff4ee] hover:text-brand-storefront"
            onClick={onOpenCart}
          >
            <ShoppingCart size={18} strokeWidth={1.9} />
            <span className="whitespace-nowrap">进货单</span>
            {cartItemCount > 0 && (
              <span className="absolute top-1.5 right-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-storefront px-1 text-[9px] leading-none font-bold text-white">
                {cartItemCount > 99 ? "99+" : cartItemCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className="flex flex-col items-center justify-center gap-1 border-b border-[#f1f3f5] px-1.5 py-3 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-[#fff4ee] hover:text-brand-storefront"
            onClick={() => onOpenBuyerCenter("orders")}
          >
            <FileText size={18} strokeWidth={1.9} />
            <span className="whitespace-nowrap">我的订单</span>
          </button>

          {capabilities.clearanceEnabled && (
            <button
              type="button"
              className="flex flex-col items-center justify-center gap-1 border-b border-[#f1f3f5] px-1.5 py-3 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-[#fff4ee] hover:text-brand-storefront"
              onClick={() => onOpenBuyerCenter("quotes", "ALL", "quotes")}
            >
              <Handshake size={18} strokeWidth={1.9} />
              <span className="whitespace-nowrap">议价看货</span>
            </button>
          )}

          <button
            type="button"
            className="flex flex-col items-center justify-center gap-1 px-1.5 py-3 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-[#fff4ee] hover:text-brand-storefront"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          >
            <ArrowUp size={18} strokeWidth={1.9} />
            <span className="whitespace-nowrap">回顶部</span>
          </button>
        </aside>
      )}

      {/* 极简底部保障与版权条 */}
      <footer className="mt-auto border-t border-line bg-surface py-6">
        <div
          className={`${SF_CONTAINER} flex flex-wrap items-center justify-between gap-4 text-dense text-ink-muted`}
        >
          <div className="space-y-1">
            <strong className="text-sm font-bold text-ink-storefront">
              易富路 ·{" "}
              {capabilities.wholesaleEnabled && capabilities.clearanceEnabled
                ? factoryEnabled
                  ? "源头批发 & 企业清仓"
                  : "自营直采 & 企业清仓"
                : capabilities.wholesaleEnabled
                  ? selfOpOnly
                    ? "自营直采批发商城"
                    : factoryEnabled
                      ? "源头工厂批发市场"
                      : "优选批发商城"
                  : "企业清仓交易市场"}
            </strong>
            <p className="text-caption">
              全渠道统一订单中心 · 阶梯批发透明报价 · 支持到店自提免运费与电子发票
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-caption">
            {capabilities.externalMerchantEntryEnabled && (
              <button
                type="button"
                className="transition-colors hover:text-brand-storefront"
                onClick={onOpenShopApply}
              >
                {factoryEnabled ? "工厂 / 批发商入驻" : "批发商入驻"}
              </button>
            )}
            <button
              type="button"
              className="transition-colors hover:text-brand-storefront"
              onClick={() => onOpenBuyerCenter("orders")}
            >
              我的采购订单
            </button>
            <button
              type="button"
              className="transition-colors hover:text-brand-storefront"
              onClick={() => onOpenBuyerCenter("invoices")}
            >
              发票与对账
            </button>
          </div>
        </div>
      </footer>
    </>
  );
}
