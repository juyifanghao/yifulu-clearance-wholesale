import {
  SF_BTN_OUTLINE,
  SF_BTN_PRIMARY,
  SF_CONTAINER,
  SF_STATE_BOX,
} from "../StorefrontPrimitives";
import { ProductGridSkeleton } from "../StorefrontWidgets";
import type { CatalogItem } from "../storefrontTypes";
import { ProductCardGrid } from "./ProductCardGrid";

export function CatalogResultsSection({
  filteredItems,
  multiSkuKeys,
  favoriteIds,
  loading,
  error,
  hasMore = false,
  loadingMore = false,
  loadMoreError = "",
  onLoadMore,
  onResetFilters,
  onSelectProduct,
  onQuickAddToCart,
  onToggleFavorite,
  onOpenShop,
  onRetry,
}: {
  filteredItems: CatalogItem[];
  multiSkuKeys: Set<string>;
  favoriteIds?: Set<string>;
  loading: boolean;
  error: string;
  hasMore?: boolean;
  loadingMore?: boolean;
  loadMoreError?: string;
  onLoadMore?: () => void;
  onResetFilters: () => void;
  onSelectProduct: (item: CatalogItem, initialAction?: "bid") => void;
  onQuickAddToCart: (item: CatalogItem) => Promise<void>;
  onToggleFavorite?: (item: CatalogItem) => void;
  onOpenShop: (merchantId: string) => void;
  onRetry: () => void;
}) {
  return (
    <section className={SF_CONTAINER} aria-label="在售货源列表">
      {loading ? (
        <ProductGridSkeleton count={12} />
      ) : error ? (
        <div className={`${SF_STATE_BOX} border-red-200`}>
          <h3 className="text-base font-bold text-ink-storefront">
            货源目录暂时未能加载
          </h3>
          <p className="text-console text-status-danger">{error}</p>
          <button type="button" className={SF_BTN_PRIMARY} onClick={onRetry}>
            重新加载
          </button>
        </div>
      ) : filteredItems.length === 0 && !hasMore ? (
        <div className={SF_STATE_BOX}>
          <h3 className="text-base font-bold text-ink-storefront">
            未找到符合筛选条件的货源
          </h3>
          <p className="text-console text-ink-muted">
            建议尝试放宽类目、切换交易频道或清空搜索关键词
          </p>
          <button
            type="button"
            className={SF_BTN_OUTLINE}
            onClick={onResetFilters}
          >
            清空筛选查看全部
          </button>
        </div>
      ) : (
        <>
          {filteredItems.length > 0 ? (
            <ProductCardGrid
              items={filteredItems}
              multiSkuKeys={multiSkuKeys}
              favoriteIds={favoriteIds}
              onSelectProduct={onSelectProduct}
              onOpenShop={onOpenShop}
              onQuickAddToCart={onQuickAddToCart}
              onToggleFavorite={onToggleFavorite}
            />
          ) : (
            <div className={SF_STATE_BOX}>
              <h3 className="text-base font-bold text-ink-storefront">
                当前页暂无符合本地筛选的货源
              </h3>
              <p className="text-console text-ink-muted">
                可点击下方继续加载更多货源，或清空筛选查看全部
              </p>
              <button
                type="button"
                className={SF_BTN_OUTLINE}
                onClick={onResetFilters}
              >
                清空筛选查看全部
              </button>
            </div>
          )}
          {(hasMore || loadMoreError) && onLoadMore && (
            <div className="mt-6 flex flex-col items-center gap-2">
              {loadMoreError && (
                <p className="text-dense text-status-danger" role="alert">
                  {loadMoreError}
                </p>
              )}
              <button
                type="button"
                data-testid="catalog-load-more-btn"
                className={SF_BTN_OUTLINE}
                disabled={loadingMore}
                onClick={onLoadMore}
              >
                {loadingMore
                  ? "加载中…"
                  : loadMoreError
                    ? "重试加载更多"
                    : "加载更多"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
