import { Suspense, lazy, type Dispatch } from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import { ArrowUp, Gavel, ShoppingCart, Truck } from "lucide-react";
import type { CategoryOption, LiveUser, ToastMessage } from "../../../types";
import { CatalogGrid } from "../CatalogGrid";
import {
  SF_BTN_PRIMARY,
  SF_CONTAINER,
  SF_SPINNER,
  SF_STATE_BOX,
} from "../StorefrontPrimitives";
import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerLiveStats,
  BuyerOrder,
  BuyerOrderBucket,
  CatalogItem,
  CheckoutSelection,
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
  onReorder: (
    entries: Array<{ listingId: string; quantity: number }>,
  ) => Promise<void>;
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
      <main className="flex-1 pb-10">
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
            <div className={`${SF_CONTAINER} py-8`}>
              <div className={SF_STATE_BOX}>
                <div className={SF_SPINNER} />
                <p className="text-console text-ink-muted">
                  正在加载商品详情与实时库存…
                </p>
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
            onCategoryChange={(category) =>
              dispatchFilter({ type: "SET_CATEGORY", category })
            }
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

      <Tooltip.Provider delay={250}>
        <aside
          className="fixed right-3 bottom-16 z-30 hidden flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-lg lg:flex"
          aria-label="快捷工具栏"
        >
          <Tooltip.Root>
            <Tooltip.Trigger
              type="button"
              onClick={onOpenCart}
              className="relative flex w-14 flex-col items-center gap-1 border-b border-line px-1.5 py-2.5 text-2xs font-medium text-ink-secondary transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
            >
              <ShoppingCart size={18} />
              <span>进货单</span>
              {cartItemCount > 0 && (
                <em className="absolute top-1.5 right-1.5 inline-flex min-w-4 items-center justify-center rounded-full bg-brand-storefront px-1 text-2xs font-bold not-italic text-white">
                  {cartItemCount}
                </em>
              )}
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Positioner side="left" sideOffset={8} className="z-50">
                <Tooltip.Popup className="rounded-md bg-slate-900 px-2.5 py-1 text-caption text-white shadow-md">
                  查看进货单与混批凑单
                </Tooltip.Popup>
              </Tooltip.Positioner>
            </Tooltip.Portal>
          </Tooltip.Root>

          <button
            type="button"
            className="flex w-14 flex-col items-center gap-1 border-b border-line px-1.5 py-2.5 text-2xs font-medium text-ink-secondary transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
            onClick={() => onOpenBuyerCenter("orders")}
          >
            <Truck size={18} />
            <span>我的订单</span>
          </button>

          {capabilities.clearanceEnabled && (
            <button
              type="button"
              className="flex w-14 flex-col items-center gap-1 border-b border-line px-1.5 py-2.5 text-2xs font-medium text-ink-secondary transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
              onClick={() => onOpenBuyerCenter("quotes")}
            >
              <Gavel size={18} />
              <span>议价看货</span>
            </button>
          )}

          <button
            type="button"
            className="flex w-14 flex-col items-center gap-1 px-1.5 py-2.5 text-2xs font-medium text-ink-secondary transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          >
            <ArrowUp size={18} />
            <span>回顶部</span>
          </button>
        </aside>
      </Tooltip.Provider>

      <footer className="border-t border-line bg-surface py-6">
        <div
          className={`${SF_CONTAINER} flex flex-wrap items-center justify-between gap-4 text-dense text-ink-muted`}
        >
          <div className="flex flex-wrap items-center gap-6 text-ink-secondary">
            {capabilities.wholesaleEnabled && (
              <div>
                <strong className="font-semibold">源头批发阶梯低价</strong>
              </div>
            )}
            {capabilities.clearanceEnabled && (
              <div>
                <strong className="font-semibold">企业清仓实拍验货</strong>
              </div>
            )}
            <div>
              <strong className="font-semibold">直营门店免邮自提</strong>
            </div>
            <div>
              <strong className="font-semibold">自营普票 / 专票</strong>
            </div>
          </div>
          <div>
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
