import { useMemo } from "react";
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
  allItems,
  filteredItems,
  loading,
  error,
  scene,
  selectedCategory,
  sellerFilter,
  appliedKeyword,
  pickupOnly,
  sortBy,
  buyerStats,
  favoriteIds,
  footprintCount,
  onSceneChange,
  onSelectCategory,
  onSellerFilterChange,
  onClearKeyword,
  onTogglePickupOnly,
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
  allItems: CatalogItem[];
  filteredItems: CatalogItem[];
  loading: boolean;
  error: string;
  scene: StorefrontScene;
  selectedCategory: string;
  sellerFilter: StorefrontSellerFilter;
  appliedKeyword: string;
  pickupOnly: boolean;
  sortBy: StorefrontSort;
  buyerStats: BuyerLiveStats;
  favoriteIds: Set<string>;
  footprintCount: number;
  onSceneChange: (scene: StorefrontScene) => void;
  onSelectCategory: (code: string) => void;
  onSellerFilterChange: (next: StorefrontSellerFilter) => void;
  onClearKeyword: () => void;
  onTogglePickupOnly: (val: boolean) => void;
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
        capabilities,
        scene,
        selectedCategory,
        sellerFilter,
        appliedKeyword,
        pickupOnly,
      }),
    [
      allItems,
      appliedKeyword,
      capabilities,
      categories,
      pickupOnly,
      scene,
      selectedCategory,
      sellerFilter,
    ],
  );

  const handleScrollToCatalog = () => {
    const anchor = document.getElementById("catalog-feed-anchor");
    if (anchor && typeof anchor.scrollIntoView === "function") {
      anchor.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div className="pb-10">
      {/* 1688 风格：从暖橙头部平滑向下渐变过渡到浅灰白底的首屏画布 */}
      {!summary.heroCollapsed && (
        <div className="bg-[linear-gradient(180deg,#ff7526_0%,#ff9d5c_58px,#ffd9bd_150px,#fff4ec_260px,#f7f8fa_390px)] pt-3.5 pb-4">
          <CatalogHeroSection
            user={user}
            capabilities={capabilities}
            selectedCategory={selectedCategory}
            heroSceneCards={summary.heroSceneCards}
            hotWholesaleItems={summary.hotWholesaleItems}
            clearanceBentoItems={summary.clearanceBentoItems}
            fastConsumableItems={summary.fastConsumableItems}
            buyerStats={buyerStats}
            favoriteCount={favoriteIds.size}
            footprintCount={footprintCount}
            onSelectCategory={onSelectCategory}
            onSceneChange={onSceneChange}
            onTogglePickupOnly={onTogglePickupOnly}
            onScrollToCatalog={handleScrollToCatalog}
            onSelectProduct={(item) => onSelectProduct(item)}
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
        sortBy={sortBy}
        filteredCount={filteredItems.length}
        hasAnyFilter={summary.hasAnyFilter}
        onSceneChange={onSceneChange}
        onSelectCategory={onSelectCategory}
        onSellerFilterChange={onSellerFilterChange}
        onClearKeyword={onClearKeyword}
        onTogglePickupOnly={onTogglePickupOnly}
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
