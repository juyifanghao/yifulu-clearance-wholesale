import type { CategoryOption } from "../../../types";
import type { StorefrontScene, StorefrontSort } from "../storefrontTypes";
import { categoryNameOf, sellerBadgeInfo } from "../storefrontFormat";
import { SfIcon } from "../StorefrontIcons";
import {
  SORT_FILTER_OPTIONS,
  type CatalogSellerFilter,
} from "./catalogGridModel";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  resolveVisibleSellerFilterOptions,
  type StorefrontCapabilities,
} from "../app/storefrontCatalogRules";

/** 商品筛选与排序工具栏：包含已选筛选面包屑、类目/卖家筛选行、频道切换标签、排序与自提开关。 */
export function CatalogFilterBar({
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  enabledCategories,
  totalItemCount,
  filteredItemCount,
  wholesaleCount,
  clearanceCount,
  heroCollapsed,
  hasAnyFilter,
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
}: {
  capabilities?: StorefrontCapabilities;
  enabledCategories: CategoryOption[];
  totalItemCount: number;
  filteredItemCount: number;
  wholesaleCount: number;
  clearanceCount: number;
  heroCollapsed: boolean;
  hasAnyFilter: boolean;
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
}) {
  const trimmedKeyword = keyword.trim();
  const visibleSellerOptions = resolveVisibleSellerFilterOptions(capabilities);

  return (
    <section
      className={`sf-container sf-filter-panel ${heroCollapsed ? "is-compact-top" : ""}`}
      aria-label="商品筛选与排序"
    >
      {hasAnyFilter && (
        <div className="sf-active-crumb-bar">
          <div className="sf-active-crumb-left">
            <button
              type="button"
              className="sf-crumb-root"
              onClick={onResetFilters}
            >
              全部货源
            </button>
            <span className="sf-crumb-arrow">&gt;</span>

            {scene !== "ALL" && (
              <button
                type="button"
                className="sf-active-filter-chip"
                onClick={() => onSceneChange("ALL")}
              >
                <span>
                  频道：{scene === "WHOLESALE" ? "源头批发" : "企业清仓"}
                </span>
                <SfIcon name="close" size={12} />
              </button>
            )}

            {selectedCategory !== "ALL" && (
              <button
                type="button"
                className="sf-active-filter-chip"
                onClick={() => onCategoryChange("ALL")}
              >
                <span>
                  类目：{categoryNameOf(selectedCategory, enabledCategories)}
                </span>
                <SfIcon name="close" size={12} />
              </button>
            )}

            {sellerFilter !== "ALL" && (
              <button
                type="button"
                className="sf-active-filter-chip"
                onClick={() => onSellerFilterChange("ALL")}
              >
                <span>
                  卖家：{sellerBadgeInfo(sellerFilter)?.label ?? "指定类型"}
                </span>
                <SfIcon name="close" size={12} />
              </button>
            )}

            {pickupOnly && (
              <button
                type="button"
                className="sf-active-filter-chip"
                onClick={() => onPickupOnlyChange(false)}
              >
                <span>仅看到店自提</span>
                <SfIcon name="close" size={12} />
              </button>
            )}

            {trimmedKeyword !== "" && (
              <button
                type="button"
                className="sf-active-filter-chip"
                onClick={onClearKeyword}
              >
                <span>搜索：“{trimmedKeyword}”</span>
                <SfIcon name="close" size={12} />
              </button>
            )}
          </div>

          <button
            type="button"
            className="sf-filter-reset"
            onClick={onResetFilters}
          >
            清空筛选
          </button>
        </div>
      )}

      <div className="sf-filter-row">
        <span className="sf-filter-label">货源类目：</span>
        <div className="sf-filter-pills">
          <button
            type="button"
            className={selectedCategory === "ALL" ? "is-active" : ""}
            onClick={() => onCategoryChange("ALL")}
          >
            全部
          </button>
          {enabledCategories.map((cat) => (
            <button
              key={cat.code}
              type="button"
              className={selectedCategory === cat.code ? "is-active" : ""}
              onClick={() => onCategoryChange(cat.code)}
            >
              {categoryNameOf(cat.code, enabledCategories)}
            </button>
          ))}
        </div>
      </div>

      {visibleSellerOptions.length > 1 && (
        <div className="sf-filter-row">
          <span className="sf-filter-label">卖家类型：</span>
          <div className="sf-filter-pills">
            <button
              type="button"
              className={sellerFilter === "ALL" ? "is-active" : ""}
              onClick={() => onSellerFilterChange("ALL")}
            >
              全部
            </button>
            {visibleSellerOptions.map(([code, text]) => (
              <button
                key={code}
                type="button"
                className={sellerFilter === code ? "is-active" : ""}
                onClick={() => onSellerFilterChange(code)}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="sf-filter-tabs-row sf-sort-row-bottom">
        <div className="sf-channel-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={scene === "ALL"}
            className={scene === "ALL" ? "is-active" : ""}
            onClick={() => onSceneChange("ALL")}
          >
            全部 <em>{totalItemCount}</em>
          </button>
          {capabilities.wholesaleEnabled && (
            <button
              type="button"
              role="tab"
              aria-selected={scene === "WHOLESALE"}
              className={scene === "WHOLESALE" ? "is-active" : ""}
              onClick={() => onSceneChange("WHOLESALE")}
            >
              源头批发 <em>{wholesaleCount}</em>
            </button>
          )}
          {capabilities.clearanceEnabled && (
            <button
              type="button"
              role="tab"
              aria-selected={scene === "CLEARANCE"}
              className={scene === "CLEARANCE" ? "is-active" : ""}
              onClick={() => onSceneChange("CLEARANCE")}
            >
              企业清仓 <em>{clearanceCount}</em>
            </button>
          )}
        </div>

        <div className="sf-sort-group">
          <div className="sf-sort-pills" role="group" aria-label="排序方式">
            {SORT_FILTER_OPTIONS.map(([code, label]) => (
              <button
                key={code}
                type="button"
                className={sortBy === code ? "is-active" : ""}
                onClick={() => onSortChange(code)}
              >
                {label}
              </button>
            ))}
          </div>

          <label className="sf-pickup-check">
            <input
              type="checkbox"
              checked={pickupOnly}
              onChange={(e) => onPickupOnlyChange(e.target.checked)}
            />
            <span>支持到店自提</span>
          </label>

          <span className="sf-result-count">共 {filteredItemCount} 款</span>
        </div>
      </div>
    </section>
  );
}
