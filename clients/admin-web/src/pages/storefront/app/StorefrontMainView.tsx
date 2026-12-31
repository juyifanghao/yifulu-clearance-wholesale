import { Suspense, lazy, useCallback, useEffect, useRef, useState, type Dispatch } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { BRAND } from "../../../generated/brand";
import type { PortalHomeResponseDTO } from "../../../generated/contracts";
import { ArrowUp, FileText, Handshake, ShoppingCart } from "lucide-react";
import {
  isListingUnavailableError,
  resolveListingUnavailableMessage,
} from "../../../domain/listingAvailability";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import { queryKeys } from "../../../queries/queryKeys";
import { seedListingSnapshotsInCache } from "../../../queries/storefrontQueries";
import type { CategoryOption, LiveUser, ToastMessage } from "../../../types";
import { CatalogGrid } from "../CatalogGrid";
import {
  SF_BTN_OUTLINE,
  SF_BTN_PRIMARY,
  SF_CONTAINER,
  SF_SPINNER,
  SF_STATE_BOX,
} from "../StorefrontPrimitives";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  buildStorefrontProductPath,
  buyerTabFromSegment,
} from "../storefrontRouting";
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
  type StorefrontPageView,
  type StorefrontScene,
  type StorefrontSort,
} from "../storefrontTypes";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "./storefrontCatalogRules";
import type {
  StorefrontFilterAction,
  StorefrontFilterState,
  StorefrontSellerFilter,
} from "./storefrontFilterReducer";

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

function StorefrontRouteFallback({
  message = "加载中…",
}: {
  message?: string;
}) {
  return (
    <div className={`${SF_CONTAINER} py-8`}>
      <div className={SF_STATE_BOX}>
        <div className={SF_SPINNER} />
        <p className="text-console text-ink-muted">{message}</p>
      </div>
    </div>
  );
}

interface ProductDetailRouteProps {
  user: LiveUser | null;
  categories: CategoryOption[];
  allItems: CatalogItem[];
  cart?: CartView | null;
  onClose: () => void;
  onGoHome: () => void;
  onNavigateToMarket: () => void;
  dispatchFilter: Dispatch<StorefrontFilterAction>;
  onOpenShop: (merchantId: string) => void;
  onBuyNow: (selections: CheckoutSelection[]) => void;
  onAddBatchToCart: (
    entries: Array<{ listingId: string; quantity: number }>,
    idempotencyKey?: string,
  ) => Promise<void>;
  onListingUnavailable: (listingId?: string) => void;
  onRequireLogin: (afterLogin: () => void) => void;
  onOpenBuyerCenter: (
    tab: BuyerCenterTab,
    orderBucket?: BuyerOrderBucket,
    inquirySub?: BuyerInquirySubTab,
  ) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

function ProductDetailRoute({
  user,
  categories,
  allItems,
  cart,
  onClose,
  onGoHome,
  onNavigateToMarket,
  dispatchFilter,
  onOpenShop,
  onBuyNow,
  onAddBatchToCart,
  onListingUnavailable,
  onRequireLogin,
  onOpenBuyerCenter,
  onNotify,
}: ProductDetailRouteProps) {
  const { listingId = "" } = useParams<{ listingId: string }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useAppQueryClient();
  const handledErrorKeyRef = useRef("");
  const [siblingSeed, setSiblingSeed] = useState<CatalogItem | null>(null);

  const cachedItem = allItems.find((item) => item.id === listingId) ?? null;
  const warmItem =
    (siblingSeed?.id === listingId ? siblingSeed : null) ?? cachedItem;
  const locationAction = (
    location.state as { initialAction?: "bid" } | null | undefined
  )?.initialAction;
  const initialAction: "bid" | undefined =
    searchParams.get("action") === "bid" || locationAction === "bid"
      ? "bid"
      : undefined;

  const detailQuery = useQuery(
    {
      queryKey: queryKeys.buyer.resource(null, "catalog-detail", { listingId }),
      enabled: Boolean(listingId) && !warmItem,
      staleTime: 0,
      retry: false,
      queryFn: async ({ signal }) => {
        const loaded = await storefrontApi.loadCatalogDetail(listingId, signal);
        seedListingSnapshotsInCache(queryClient, [loaded]);
        return loaded;
      },
    },
    queryClient,
  );

  useEffect(() => {
    if (!detailQuery.isError) return;
    const errorKey = `${listingId}:${detailQuery.errorUpdatedAt}`;
    if (handledErrorKeyRef.current === errorKey) return;
    handledErrorKeyRef.current = errorKey;
    if (isListingUnavailableError(detailQuery.error)) {
      onNotify(resolveListingUnavailableMessage(detailQuery.error), "warning");
      navigate("/market", { replace: true });
      return;
    }
    onNotify(
      translateStorefrontError(detailQuery.error, "商品详情加载失败，请重试"),
      "warning",
    );
  }, [detailQuery.error, detailQuery.errorUpdatedAt, detailQuery.isError, listingId, navigate, onNotify]);

  if (!listingId) {
    return <Navigate to="/market" replace />;
  }

  const activeItem =
    warmItem ?? (detailQuery.data?.id === listingId ? detailQuery.data : null);

  if (activeItem) {
    return (
      <Suspense fallback={<StorefrontRouteFallback />}>
        <ProductDetailModal
          initialItem={activeItem}
          hydratedListingId={
            !warmItem && detailQuery.data?.id === listingId
              ? listingId
              : undefined
          }
          hydratedDataUpdatedAt={
            !warmItem && detailQuery.data?.id === listingId
              ? detailQuery.dataUpdatedAt
              : undefined
          }
          initialAction={initialAction}
          categories={categories}
          isLoggedIn={Boolean(user)}
          cart={cart}
          onClose={onClose}
          onGoHome={onGoHome}
          onSelectCategory={(code) => {
            dispatchFilter({ type: "RESET_TO_CATEGORY", category: code });
            onNavigateToMarket();
          }}
          onOpenShop={onOpenShop}
          onBuyNow={onBuyNow}
          onAddBatchToCart={onAddBatchToCart}
          onActiveListingChange={(nextItem) => {
            setSiblingSeed(nextItem);
            navigate(buildStorefrontProductPath(nextItem.id), { replace: true });
          }}
          onListingUnavailable={onListingUnavailable}
          onRequireLogin={onRequireLogin}
          onOpenMyQuotes={(subTab = "quotes") =>
            onOpenBuyerCenter("quotes", "ALL", subTab)
          }
          onNotify={onNotify}
        />
      </Suspense>
    );
  }

  if (detailQuery.isPending) {
    return <StorefrontRouteFallback message="正在加载商品详情与实时库存…" />;
  }

  if (detailQuery.isError && !isListingUnavailableError(detailQuery.error)) {
    return (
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
            {translateStorefrontError(
              detailQuery.error,
              "商品详情加载失败，请重试",
            )}
          </p>
          <div className="mt-2 flex items-center gap-3">
            <button
              type="button"
              className={SF_BTN_PRIMARY}
              onClick={() => {
                handledErrorKeyRef.current = "";
                void detailQuery.refetch();
              }}
            >
              重新加载
            </button>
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
    );
  }

  return null;
}

function ShopRoute({
  categories,
  categoriesLoaded,
  capabilities,
  favoriteIds,
  onToggleFavorite,
  onBackToMarket,
  onSelectProduct,
  onQuickAddToCart,
}: {
  categories: CategoryOption[];
  categoriesLoaded: boolean;
  capabilities: StorefrontCapabilities;
  favoriteIds: Set<string>;
  onToggleFavorite: (item: CatalogItem) => void;
  onBackToMarket: () => void;
  onSelectProduct: (item: CatalogItem, initialAction?: "bid") => void;
  onQuickAddToCart: (item: CatalogItem) => Promise<void>;
}) {
  const { merchantId = "" } = useParams<{ merchantId: string }>();
  if (!merchantId) {
    return <Navigate to="/market" replace />;
  }
  return (
    <Suspense fallback={<StorefrontRouteFallback />}>
      <ShopView
        merchantId={merchantId}
        categories={categories}
        categoriesLoaded={categoriesLoaded}
        capabilities={capabilities}
        favoriteIds={favoriteIds}
        onToggleFavorite={onToggleFavorite}
        onBackToMarket={onBackToMarket}
        onSelectProduct={onSelectProduct}
        onQuickAddToCart={onQuickAddToCart}
      />
    </Suspense>
  );
}

function BuyerCenterRoute({
  user,
  effectiveSessionChecking,
  capabilities,
  buyerOrderBucket,
  buyerInquirySubTab,
  buyerCenterRefreshKey,
  onBuyerTabChange,
  onOpenOrder,
  onGoHome,
  onOpenShop,
  onOpenProductById,
  onPayOrder,
  onCheckoutWithQuote,
  onReorder,
  onBuyerDataChanged,
  onOpenAuth,
  onNotify,
}: {
  user: LiveUser | null;
  effectiveSessionChecking: boolean;
  capabilities: StorefrontCapabilities;
  buyerOrderBucket: BuyerOrderBucket;
  buyerInquirySubTab: BuyerInquirySubTab;
  buyerCenterRefreshKey: number;
  onBuyerTabChange: (nextTab: BuyerCenterTab) => void;
  onOpenOrder?: (orderId: string) => void;
  onGoHome: () => void;
  onOpenShop: (merchantId: string) => void;
  onOpenProductById: (listingId: string) => void;
  onPayOrder: (order: BuyerOrder) => void;
  onCheckoutWithQuote: (selections: CheckoutSelection[]) => void;
  onReorder: (entries: Array<{ listingId: string; quantity: number }>) => Promise<void>;
  onBuyerDataChanged: () => void;
  onOpenAuth: (mode: "login" | "register", prompt?: string) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const { tab = "orders" } = useParams<{ tab: string }>();
  const [searchParams] = useSearchParams();
  const buyerTab = buyerTabFromSegment(tab.trim() || "orders") ?? "orders";
  const highlightOrderId =
    buyerTab === "orders" ? (searchParams.get("order")?.trim() ?? "") : "";
  const effectiveOrderBucket: BuyerOrderBucket = highlightOrderId
    ? "ALL"
    : buyerOrderBucket;

  if (effectiveSessionChecking) {
    return <StorefrontRouteFallback />;
  }
  if (!user) {
    return (
      <div className={`${SF_CONTAINER} py-8`}>
        <div className={SF_STATE_BOX}>
          <h3 className="text-base font-bold text-ink-storefront">
            请登录后查看买家采购中心
          </h3>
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
    );
  }
  return (
    <Suspense fallback={<StorefrontRouteFallback />}>
      <BuyerCenterView
        key={buyerCenterRefreshKey}
        userId={user.id}
        capabilities={capabilities}
        activeTab={buyerTab}
        initialOrderBucket={effectiveOrderBucket}
        initialInquirySubTab={buyerInquirySubTab}
        highlightOrderId={highlightOrderId}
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
  );
}

export interface StorefrontMainViewProps {
  user: LiveUser | null;
  effectiveSessionChecking: boolean;
  capabilities?: StorefrontCapabilities;
  pageView: StorefrontPageView;
  buyerOrderBucket: BuyerOrderBucket;
  buyerInquirySubTab: BuyerInquirySubTab;
  filters: StorefrontFilterState;
  categories: CategoryOption[];
  categoriesLoaded?: boolean;
  allItems: CatalogItem[];
  filteredItems: CatalogItem[];
  portalHome?: PortalHomeResponseDTO | null;
  heroLoading?: boolean;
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
  pageView,
  buyerOrderBucket,
  buyerInquirySubTab,
  filters,
  categories,
  categoriesLoaded = false,
  allItems,
  filteredItems,
  portalHome = null,
  heroLoading = false,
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
  onGoHome,
  onNavigateToMarket,
  onBackToCatalogFromShop,
  dispatchFilter,
  onOpenShop,
  onOpenShopFromCatalog,
  onSelectProduct,
  onBuyNow,
  onAddBatchToCart,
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
  const handleSceneChange = useCallback(
    (next: StorefrontScene) =>
      dispatchFilter({ type: "SET_SCENE", scene: next }),
    [dispatchFilter],
  );
  const handleSelectCategory = useCallback(
    (code: string) =>
      dispatchFilter({ type: "SET_CATEGORY", category: code }),
    [dispatchFilter],
  );
  const handleSellerFilterChange = useCallback(
    (next: StorefrontSellerFilter) =>
      dispatchFilter({ type: "SET_SELLER_FILTER", sellerFilter: next }),
    [dispatchFilter],
  );
  const handleClearKeyword = useCallback(
    () => dispatchFilter({ type: "CLEAR_KEYWORD" }),
    [dispatchFilter],
  );
  const handleTogglePickupOnly = useCallback(
    (val: boolean) =>
      dispatchFilter({ type: "SET_PICKUP_ONLY", pickupOnly: val }),
    [dispatchFilter],
  );
  const handleToggleSingleUnitOnly = useCallback(
    (val: boolean) =>
      dispatchFilter({ type: "SET_SINGLE_UNIT_ONLY", singleUnitOnly: val }),
    [dispatchFilter],
  );
  const handleToggleSampleOnly = useCallback(
    (val: boolean) =>
      dispatchFilter({ type: "SET_SAMPLE_ONLY", sampleOnly: val }),
    [dispatchFilter],
  );
  const handleToggleMixedBatchOnly = useCallback(
    (val: boolean) =>
      dispatchFilter({ type: "SET_MIXED_BATCH_ONLY", mixedBatchOnly: val }),
    [dispatchFilter],
  );
  const handleToggleInspectionOnly = useCallback(
    (val: boolean) =>
      dispatchFilter({ type: "SET_INSPECTION_ONLY", inspectionOnly: val }),
    [dispatchFilter],
  );
  const handleSortChange = useCallback(
    (next: StorefrontSort) =>
      dispatchFilter({ type: "SET_SORT", sortBy: next }),
    [dispatchFilter],
  );
  const handleResetFilters = useCallback(
    () => dispatchFilter({ type: "RESET_ALL" }),
    [dispatchFilter],
  );
  const handleOpenAuthFromCatalog = useCallback(
    (mode: "login" | "register") => onOpenAuth(mode, ""),
    [onOpenAuth],
  );
  const catalogElement = (
    <CatalogGrid
      user={user}
      capabilities={capabilities}
      categories={categories}
      categoriesLoaded={categoriesLoaded}
      allItems={allItems}
      filteredItems={filteredItems}
      portalHome={portalHome}
      heroLoading={heroLoading}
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
      onSceneChange={handleSceneChange}
      onSelectCategory={handleSelectCategory}
      onSellerFilterChange={handleSellerFilterChange}
      onClearKeyword={handleClearKeyword}
      onTogglePickupOnly={handleTogglePickupOnly}
      onToggleSingleUnitOnly={handleToggleSingleUnitOnly}
      onToggleSampleOnly={handleToggleSampleOnly}
      onToggleMixedBatchOnly={handleToggleMixedBatchOnly}
      onToggleInspectionOnly={handleToggleInspectionOnly}
      onSortChange={handleSortChange}
      onResetFilters={handleResetFilters}
      onSelectProduct={onSelectProduct}
      onQuickAddToCart={onQuickAddToCart}
      onToggleFavorite={onToggleFavorite}
      onOpenShop={onOpenShopFromCatalog}
      onOpenAuth={handleOpenAuthFromCatalog}
      onOpenBuyerCenter={onOpenBuyerCenter}
      onOpenShopApply={onOpenShopApply}
      onSwitchMerchant={onSwitchMerchant}
      onOpenFavorites={onOpenFavorites}
      onOpenFootprints={onOpenFootprints}
      onRetry={onRetryCatalog}
    />
  );

  return (
    <>
      <main className="flex-1">
        <Routes>
          <Route path="/market" element={catalogElement} />
          <Route
            path="/market/product/:listingId"
            element={
              <ProductDetailRoute
                user={user}
                categories={categories}
                allItems={allItems}
                cart={cart}
                onClose={onCloseProductDetail}
                onGoHome={onGoHome}
                onNavigateToMarket={onNavigateToMarket}
                dispatchFilter={dispatchFilter}
                onOpenShop={onOpenShop}
                onBuyNow={onBuyNow}
                onAddBatchToCart={onAddBatchToCart}
                onListingUnavailable={onListingUnavailable}
                onRequireLogin={onRequireLogin}
                onOpenBuyerCenter={onOpenBuyerCenter}
                onNotify={onNotify}
              />
            }
          />
          <Route
            path="/market/shop/:merchantId"
            element={
              <ShopRoute
                categories={categories}
                categoriesLoaded={categoriesLoaded}
                capabilities={capabilities}
                favoriteIds={favoriteIds}
                onToggleFavorite={onToggleFavorite}
                onBackToMarket={onBackToCatalogFromShop}
                onSelectProduct={onSelectProduct}
                onQuickAddToCart={onQuickAddToCart}
              />
            }
          />
          <Route
            path="/market/buyer/:tab"
            element={
              <BuyerCenterRoute
                user={user}
                effectiveSessionChecking={effectiveSessionChecking}
                capabilities={capabilities}
                buyerOrderBucket={buyerOrderBucket}
                buyerInquirySubTab={buyerInquirySubTab}
                buyerCenterRefreshKey={buyerCenterRefreshKey}
                onBuyerTabChange={onBuyerTabChange}
                onOpenOrder={onOpenOrder}
                onGoHome={onGoHome}
                onOpenShop={onOpenShop}
                onOpenProductById={onOpenProductById}
                onPayOrder={onPayOrder}
                onCheckoutWithQuote={onCheckoutWithQuote}
                onReorder={onReorder}
                onBuyerDataChanged={onBuyerDataChanged}
                onOpenAuth={onOpenAuth}
                onNotify={onNotify}
              />
            }
          />
          <Route path="*" element={<Navigate to="/market" replace />} />
        </Routes>
      </main>

      {pageView !== "buyer-center" && (
        <aside
          aria-label="快捷工具栏"
          className="fixed right-3 bottom-24 z-40 hidden w-[64px] flex-col overflow-hidden rounded-2xl border border-[#eceef2] bg-white/95 shadow-[0_8px_28px_rgba(15,23,42,0.10)] backdrop-blur-xs lg:flex"
        >
          <button
            type="button"
            className="relative flex flex-col items-center justify-center gap-1 border-b border-[#f1f3f5] px-1.5 py-3 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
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
            className="flex flex-col items-center justify-center gap-1 border-b border-[#f1f3f5] px-1.5 py-3 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
            onClick={() => onOpenBuyerCenter("orders")}
          >
            <FileText size={18} strokeWidth={1.9} />
            <span className="whitespace-nowrap">我的订单</span>
          </button>

          {capabilities.clearanceEnabled && (
            <button
              type="button"
              className="flex flex-col items-center justify-center gap-1 border-b border-[#f1f3f5] px-1.5 py-3 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
              onClick={() => onOpenBuyerCenter("quotes", "ALL", "quotes")}
            >
              <Handshake size={18} strokeWidth={1.9} />
              <span className="whitespace-nowrap">议价看货</span>
            </button>
          )}

          <button
            type="button"
            className="flex flex-col items-center justify-center gap-1 px-1.5 py-3 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-brand-storefront-soft hover:text-brand-storefront"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          >
            <ArrowUp size={18} strokeWidth={1.9} />
            <span className="whitespace-nowrap">回顶部</span>
          </button>
        </aside>
      )}

      <footer className="mt-auto border-t border-line bg-surface py-6">
        <div
          className={`${SF_CONTAINER} flex flex-wrap items-center justify-between gap-4 text-dense text-ink-muted`}
        >
          <div className="space-y-1">
            <strong className="text-sm font-bold text-ink-storefront">
              {BRAND.brandName} ·{" "}
              {capabilities.wholesaleEnabled && capabilities.clearanceEnabled
                ? factoryEnabled
                  ? "源头批发 · 企业清仓"
                  : "自营直采 · 企业清仓"
                : capabilities.wholesaleEnabled
                  ? selfOpOnly
                    ? "自营直采批发商城"
                    : factoryEnabled
                      ? "源头工厂批发市场"
                      : "优选批发商城"
                  : "企业撤场清仓专场"}
            </strong>
            <p className="text-caption">
              © {BRAND.legalEntityName} · 客服电话：{BRAND.supportPhone}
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
