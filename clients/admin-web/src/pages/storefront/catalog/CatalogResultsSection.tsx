import type { CatalogItem } from "../storefrontTypes";
import { ProductGridSkeleton } from "../StorefrontWidgets";
import { ProductCardGrid } from "./ProductCardGrid";

/** 在售货源列表容器：统一承接骨架屏加载态、错误重试态、空筛选态与商品卡片网格。 */
export function CatalogResultsSection({
  filteredItems,
  multiSkuKeys,
  loading,
  error,
  onResetFilters,
  onSelectProduct,
  onQuickAddToCart,
  onOpenShop,
  onRetry,
}: {
  filteredItems: CatalogItem[];
  multiSkuKeys: Set<string>;
  loading: boolean;
  error: string;
  onResetFilters: () => void;
  onSelectProduct: (item: CatalogItem, initialAction?: "bid") => void;
  onQuickAddToCart: (item: CatalogItem) => Promise<void>;
  onOpenShop: (merchantId: string) => void;
  onRetry: () => void;
}) {
  return (
    <section className="sf-container sf-catalog-section" aria-label="在售货源列表">
      {loading ? (
        <ProductGridSkeleton count={10} />
      ) : error ? (
        <div className="sf-state-box sf-state-error">
          <h3>货源目录暂时未能加载</h3>
          <p>{error}</p>
          <button
            type="button"
            className="sf-btn sf-btn-primary"
            onClick={onRetry}
          >
            重新加载
          </button>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="sf-state-box">
          <h3>未找到符合筛选条件的货源</h3>
          <p>建议尝试放宽类目、切换交易频道或清空搜索关键词</p>
          <button
            type="button"
            className="sf-btn sf-btn-outline"
            onClick={onResetFilters}
          >
            清空筛选查看全部
          </button>
        </div>
      ) : (
        <ProductCardGrid
          items={filteredItems}
          multiSkuKeys={multiSkuKeys}
          onSelectProduct={onSelectProduct}
          onOpenShop={onOpenShop}
          onQuickAddToCart={onQuickAddToCart}
        />
      )}
    </section>
  );
}
