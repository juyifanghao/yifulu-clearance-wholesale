import { useCallback, useMemo } from "react";
import type { PortalHomeResponseDTO } from "../../generated/contracts";
import type { CategoryOption, LiveUser } from "../../types";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "./app/storefrontCatalogRules";
import type { StorefrontSellerFilter } from "./app/storefrontFilterReducer";
import { CatalogFilterBar } from "./catalog/CatalogFilterBar";
import { CatalogHeroSection } from "./catalog/CatalogHeroSection";
import { CatalogResultsSection } from "./catalog/CatalogResultsSection";
import { ProductCardGrid } from "./catalog/ProductCardGrid";
import {
  buildCatalogSummary,
  buildMultiSkuSpuSet,
} from "./catalog/catalogGridModel";
import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerLiveStats,
  BuyerOrderBucket,
  CatalogItem,
  StorefrontScene,
  StorefrontSort,
} from "./storefrontTypes";

export { buildMultiSkuSpuSet, ProductCardGrid };

export function CatalogGrid({
  user,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  categories,
  categoriesLoaded = false,
  allItems,
  filteredItems,
  portalHome = null,
  heroLoading = false,
  loading,
  error,
  hasMore = false,
  loadingMore = false,
  loadMoreError = "",
  onLoadMore,
  scene,
  selectedCategory,
  sellerFilter,
  appliedKeyword,
  pickupOnly,
  singleUnitOnly = false,
  sampleOnly = false,
  mixedBatchOnly = false,
  inspectionOnly = false,
  sortBy,
  buyerStats,
  buyerStatsError = "",
  onRetryBuyerStats,
  favoriteIds,
  favoriteCount,
  footprintCount,
  onSceneChange,
  onSelectCategory,
  onSellerFilterChange,
  onClearKeyword,
  onTogglePickupOnly,
  onToggleSingleUnitOnly,
  onToggleSampleOnly,
  onToggleMixedBatchOnly,
  onToggleInspectionOnly,
  onSortChange,
  onResetFilters,
  onSelectProduct,
  onQuickAddToCart,
  onToggleFavorite,
  onOpenShop,
  onOpenAuth,
  onOpenBuyerCenter,
  onOpenShopApply,
  onSwitchMerchant,
  onOpenFavorites,
  onOpenFootprints,
  onRetry,
}: {
  user: LiveUser | null;
  capabilities?: StorefrontCapabilities;
  categories: CategoryOption[];
  categoriesLoaded?: boolean;
  allItems: CatalogItem[];
  filteredItems: CatalogItem[];
  portalHome?: PortalHomeResponseDTO | null;
  heroLoading?: boolean;
  loading: boolean;
  error: string;
  hasMore?: boolean;
  loadingMore?: boolean;
  loadMoreError?: string;
  onLoadMore?: () => void;
  scene: StorefrontScene;
  selectedCategory: string;
  sellerFilter: StorefrontSellerFilter;
  appliedKeyword: string;
  pickupOnly: boolean;
  singleUnitOnly?: boolean;
  sampleOnly?: boolean;
  mixedBatchOnly?: boolean;
  inspectionOnly?: boolean;
  sortBy: StorefrontSort;
  buyerStats: BuyerLiveStats;
  buyerStatsError?: string;
  onRetryBuyerStats?: () => void;
  favoriteIds: Set<string>;
  favoriteCount?: number;
  footprintCount: number;
  onSceneChange: (scene: StorefrontScene) => void;
  onSelectCategory: (code: string) => void;
  onSellerFilterChange: (next: StorefrontSellerFilter) => void;
  onClearKeyword: () => void;
  onTogglePickupOnly: (val: boolean) => void;
  onToggleSingleUnitOnly?: (val: boolean) => void;
  onToggleSampleOnly?: (val: boolean) => void;
  onToggleMixedBatchOnly?: (val: boolean) => void;
  onToggleInspectionOnly?: (val: boolean) => void;
  onSortChange: (sort: StorefrontSort) => void;
  onResetFilters: () => void;
  onSelectProduct: (item: CatalogItem, initialAction?: "bid") => void;
  onQuickAddToCart: (item: CatalogItem) => Promise<void>;
  onToggleFavorite: (item: CatalogItem) => void;
  onOpenShop: (merchantId: string) => void;
  onOpenAuth: (mode: "login" | "register") => void;
  onOpenBuyerCenter: (
    tab: BuyerCenterTab,
    orderBucket?: BuyerOrderBucket,
    inquirySub?: BuyerInquirySubTab,
  ) => void;
  onOpenShopApply: () => void;
  onSwitchMerchant: () => void;
  onOpenFavorites: () => void;
  onOpenFootprints: () => void;
  onRetry: () => void;
}) {
  const summary = useMemo(
    () =>
      buildCatalogSummary({
        allItems,
        categories,
        categoriesLoaded,
        capabilities,
        portalHome,
        scene,
        selectedCategory,
        sellerFilter,
        appliedKeyword,
        pickupOnly,
        singleUnitOnly,
        sampleOnly,
        mixedBatchOnly,
        inspectionOnly,
      }),
    [
      allItems,
      appliedKeyword,
      capabilities,
      categories,
      categoriesLoaded,
      inspectionOnly,
      mixedBatchOnly,
      pickupOnly,
      portalHome,
      sampleOnly,
      scene,
      selectedCategory,
      sellerFilter,
      singleUnitOnly,
    ],
  );

  const handleScrollToCatalog = useCallback(() => {
    const anchor = document.getElementById("catalog-feed-anchor");
    if (anchor && typeof anchor.scrollIntoView === "function") {
      anchor.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  const handleSelectHeroProduct = useCallback(
    (item: CatalogItem) => onSelectProduct(item),
    [onSelectProduct],
  );

  return (
    <div className="pb-10">
      {/* 1688 风格：由外层共同容器铺设无缝多色标暖橙渐变，首屏直接浮于其上零接缝 */}
      {!summary.heroCollapsed && (
        <div className="pb-4">
          <CatalogHeroSection
            user={user}
            capabilities={capabilities}
            portalHome={portalHome}
            heroLoading={heroLoading}
            wholesaleCount={summary.wholesaleCount}
            clearanceCount={summary.clearanceCount}
            lowestWholesalePriceCents={summary.lowestWholesalePriceCents}
            visibleCategories={summary.visibleCategories}
            categoriesLoaded={categoriesLoaded}
            selectedCategory={selectedCategory}
            heroSceneCards={summary.heroSceneCards}
            hotWholesaleItems={summary.hotWholesaleItems}
            clearanceBentoItems={summary.clearanceBentoItems}
            fastConsumableItems={summary.fastConsumableItems}
            buyerStats={buyerStats}
            buyerStatsError={buyerStatsError}
            onRetryBuyerStats={onRetryBuyerStats}
            favoriteCount={favoriteCount ?? favoriteIds.size}
            footprintCount={footprintCount}
            onSelectCategory={onSelectCategory}
            onSceneChange={onSceneChange}
            onTogglePickupOnly={onTogglePickupOnly}
            onScrollToCatalog={handleScrollToCatalog}
            onSelectProduct={handleSelectHeroProduct}
            onOpenAuth={onOpenAuth}
            onOpenBuyerCenter={onOpenBuyerCenter}
            onOpenShopApply={onOpenShopApply}
            onSwitchMerchant={onSwitchMerchant}
            onOpenFavorites={onOpenFavorites}
            onOpenFootprints={onOpenFootprints}
          />
        </div>
      )}

      {/* ⑤ 单行轻量吸顶精选货源切换栏 */}
      <CatalogFilterBar
        capabilities={capabilities}
        visibleCategories={summary.visibleCategories}
        sellerFilterOptions={summary.sellerFilterOptions}
        scene={scene}
        sceneCounts={summary.sceneCounts}
        selectedCategory={selectedCategory}
        sellerFilter={sellerFilter}
        appliedKeyword={appliedKeyword}
        pickupOnly={pickupOnly}
        singleUnitOnly={singleUnitOnly}
        sampleOnly={sampleOnly}
        mixedBatchOnly={mixedBatchOnly}
        inspectionOnly={inspectionOnly}
        sortBy={sortBy}
        filteredCount={filteredItems.length}
        hasAnyFilter={summary.hasAnyFilter}
        onSceneChange={onSceneChange}
        onSelectCategory={onSelectCategory}
        onSellerFilterChange={onSellerFilterChange}
        onClearKeyword={onClearKeyword}
        onTogglePickupOnly={onTogglePickupOnly}
        onToggleSingleUnitOnly={onToggleSingleUnitOnly}
        onToggleSampleOnly={onToggleSampleOnly}
        onToggleMixedBatchOnly={onToggleMixedBatchOnly}
        onToggleInspectionOnly={onToggleInspectionOnly}
        onSortChange={onSortChange}
        onResetFilters={onResetFilters}
      />

      {/* ⑥ 高密度 6 列精选货源商品流 */}
      <div className="pt-4">
        <CatalogResultsSection
          filteredItems={filteredItems}
          multiSkuKeys={summary.multiSkuKeys}
          favoriteIds={favoriteIds}
          loading={loading}
          error={error}
          hasMore={hasMore}
          loadingMore={loadingMore}
          loadMoreError={loadMoreError}
          onLoadMore={onLoadMore}
          onResetFilters={onResetFilters}
          onSelectProduct={onSelectProduct}
          onQuickAddToCart={onQuickAddToCart}
          onToggleFavorite={onToggleFavorite}
          onOpenShop={onOpenShop}
          onRetry={onRetry}
        />
      </div>
    </div>
  );
}
