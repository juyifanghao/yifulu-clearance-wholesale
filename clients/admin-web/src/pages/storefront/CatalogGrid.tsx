import { useMemo } from "react";
import type { CategoryOption, LiveUser } from "../../types";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  computeSceneCounts,
  type StorefrontCapabilities,
} from "./app/storefrontCatalogRules";
import { CatalogFilterBar } from "./catalog/CatalogFilterBar";
import { CatalogHeroSection } from "./catalog/CatalogHeroSection";
import { CatalogResultsSection } from "./catalog/CatalogResultsSection";
import { ProductCardGrid } from "./catalog/ProductCardGrid";
import {
  buildCatalogSummary,
  buildMultiSkuSpuSet,
  resolveCatalogFilterFlags,
  type CatalogSellerFilter,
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
  buyerStats,
  categories,
  allItems,
  filteredItems,
  loading,
  error,
  scene,
  selectedCategory,
  sellerFilter,
  pickupOnly,
  sortBy,
  keyword,
  onSceneChange,
  onCategoryChange,
  onSellerFilterChange,
  onPickupOnlyChange,
  onSortChange,
  onClearKeyword,
  onResetFilters,
  onSelectProduct,
  onQuickAddToCart,
  onOpenShop,
  onOpenAuth,
  onOpenShopApply,
  onOpenBuyerCenter,
  onRetry,
}: {
  user: LiveUser | null;
  capabilities?: StorefrontCapabilities;
  buyerStats: BuyerLiveStats;
  categories: CategoryOption[];
  allItems: CatalogItem[];
  filteredItems: CatalogItem[];
  loading: boolean;
  error: string;
  scene: StorefrontScene;
  selectedCategory: string;
  sellerFilter: CatalogSellerFilter;
  pickupOnly: boolean;
  sortBy: StorefrontSort;
  keyword: string;
  onSceneChange: (next: StorefrontScene) => void;
  onCategoryChange: (code: string) => void;
  onSellerFilterChange: (next: CatalogSellerFilter) => void;
  onPickupOnlyChange: (next: boolean) => void;
  onSortChange: (next: StorefrontSort) => void;
  onClearKeyword: () => void;
  onResetFilters: () => void;
  onSelectProduct: (item: CatalogItem, initialAction?: "bid") => void;
  onQuickAddToCart: (item: CatalogItem) => Promise<void>;
  onOpenShop: (merchantId: string) => void;
  onOpenAuth: (mode: "login" | "register") => void;
  onOpenShopApply: () => void;
  onOpenBuyerCenter: (
    tab: BuyerCenterTab,
    orderBucket?: BuyerOrderBucket,
    inquirySub?: BuyerInquirySubTab,
  ) => void;
  onRetry: () => void;
}) {
  const summary = useMemo(
    () => buildCatalogSummary(allItems, categories),
    [allItems, categories],
  );
  const sceneCounts = useMemo(
    () =>
      computeSceneCounts(allItems, {
        selectedCategory,
        sellerFilter,
        appliedKeyword: keyword,
        pickupOnly,
      }),
    [allItems, keyword, pickupOnly, selectedCategory, sellerFilter],
  );

  const { heroCollapsed, hasAnyFilter } = resolveCatalogFilterFlags({
    keyword,
    selectedCategory,
    scene,
    sellerFilter,
    pickupOnly,
  });

  return (
    <div className="space-y-4 pt-4">
      {!heroCollapsed && (
        <CatalogHeroSection
          user={user}
          capabilities={capabilities}
          buyerStats={buyerStats}
          enabledCategories={summary.enabledCategories}
          countByCategory={summary.countByCategory}
          totalItemCount={allItems.length}
          selectedCategory={selectedCategory}
          pickupOnly={pickupOnly}
          wholesaleCount={sceneCounts.wholesale}
          clearanceCount={sceneCounts.clearance}
          wholesaleHighlights={summary.wholesaleHighlights}
          clearanceHighlights={summary.clearanceHighlights}
          onSceneChange={onSceneChange}
          onCategoryChange={onCategoryChange}
          onPickupOnlyChange={onPickupOnlyChange}
          onSelectProduct={onSelectProduct}
          onOpenAuth={onOpenAuth}
          onOpenShopApply={onOpenShopApply}
          onOpenBuyerCenter={onOpenBuyerCenter}
        />
      )}

      <CatalogFilterBar
        capabilities={capabilities}
        enabledCategories={summary.enabledCategories}
        totalItemCount={sceneCounts.all}
        filteredItemCount={filteredItems.length}
        wholesaleCount={sceneCounts.wholesale}
        clearanceCount={sceneCounts.clearance}
        heroCollapsed={heroCollapsed}
        hasAnyFilter={hasAnyFilter}
        scene={scene}
        selectedCategory={selectedCategory}
        sellerFilter={sellerFilter}
        pickupOnly={pickupOnly}
        sortBy={sortBy}
        keyword={keyword}
        onSceneChange={onSceneChange}
        onCategoryChange={onCategoryChange}
        onSellerFilterChange={onSellerFilterChange}
        onPickupOnlyChange={onPickupOnlyChange}
        onSortChange={onSortChange}
        onClearKeyword={onClearKeyword}
        onResetFilters={onResetFilters}
      />

      <CatalogResultsSection
        filteredItems={filteredItems}
        multiSkuKeys={summary.multiSkuKeys}
        loading={loading}
        error={error}
        onResetFilters={onResetFilters}
        onSelectProduct={onSelectProduct}
        onQuickAddToCart={onQuickAddToCart}
        onOpenShop={onOpenShop}
        onRetry={onRetry}
      />
    </div>
  );
}
