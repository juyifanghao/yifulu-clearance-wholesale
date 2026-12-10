import { Tabs } from "@base-ui/react/tabs";
import { X } from "lucide-react";
import type { CategoryOption } from "../../../types";
import { SF_CONTAINER, StorefrontCheckbox } from "../StorefrontPrimitives";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  resolveVisibleSellerFilterOptions,
  type StorefrontCapabilities,
} from "../app/storefrontCatalogRules";
import { categoryNameOf, sellerBadgeInfo } from "../storefrontFormat";
import type { StorefrontScene, StorefrontSort } from "../storefrontTypes";
import {
  SORT_FILTER_OPTIONS,
  type CatalogSellerFilter,
} from "./catalogGridModel";

export function CatalogFilterBar({
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  enabledCategories,
  totalItemCount,
  filteredItemCount,
  wholesaleCount,
  clearanceCount,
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
  heroCollapsed?: boolean;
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
      className={SF_CONTAINER}
      aria-label="商品筛选与排序"
    >
      <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-card">
        {hasAnyFilter && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas-subtle px-4 py-2.5 text-dense">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                className="font-medium text-ink-secondary hover:text-brand-storefront"
                onClick={onResetFilters}
              >
                全部货源
              </button>
              <span className="text-ink-placeholder">&gt;</span>

              {scene !== "ALL" && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-md border border-brand-storefront-border bg-brand-storefront-soft px-2 py-0.5 text-caption font-semibold text-brand-storefront hover:bg-[#ffe8dc]"
                  onClick={() => onSceneChange("ALL")}
                >
                  <span>
                    频道：{scene === "WHOLESALE" ? "源头批发" : "企业清仓"}
                  </span>
                  <X size={12} />
                </button>
              )}

              {selectedCategory !== "ALL" && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-md border border-brand-storefront-border bg-brand-storefront-soft px-2 py-0.5 text-caption font-semibold text-brand-storefront hover:bg-[#ffe8dc]"
                  onClick={() => onCategoryChange("ALL")}
                >
                  <span>
                    类目：{categoryNameOf(selectedCategory, enabledCategories)}
                  </span>
                  <X size={12} />
                </button>
              )}

              {sellerFilter !== "ALL" && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-md border border-brand-storefront-border bg-brand-storefront-soft px-2 py-0.5 text-caption font-semibold text-brand-storefront hover:bg-[#ffe8dc]"
                  onClick={() => onSellerFilterChange("ALL")}
                >
                  <span>
                    卖家：{sellerBadgeInfo(sellerFilter)?.label ?? "指定类型"}
                  </span>
                  <X size={12} />
                </button>
              )}

              {pickupOnly && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-md border border-brand-storefront-border bg-brand-storefront-soft px-2 py-0.5 text-caption font-semibold text-brand-storefront hover:bg-[#ffe8dc]"
                  onClick={() => onPickupOnlyChange(false)}
                >
                  <span>仅看到店自提</span>
                  <X size={12} />
                </button>
              )}

              {trimmedKeyword !== "" && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-md border border-brand-storefront-border bg-brand-storefront-soft px-2 py-0.5 text-caption font-semibold text-brand-storefront hover:bg-[#ffe8dc]"
                  onClick={onClearKeyword}
                >
                  <span>搜索：“{trimmedKeyword}”</span>
                  <X size={12} />
                </button>
              )}
            </div>

            <button
              type="button"
              className="text-caption font-medium text-ink-muted hover:text-brand-storefront"
              onClick={onResetFilters}
            >
              清空筛选
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 border-b border-line/70 px-4 py-2.5 text-dense">
          <span className="w-20 shrink-0 font-medium text-ink-muted">
            货源类目：
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className={`rounded-md px-2.5 py-1 text-dense transition-colors ${
                selectedCategory === "ALL"
                  ? "bg-brand-storefront font-semibold text-white"
                  : "text-ink-secondary hover:bg-canvas-subtle hover:text-brand-storefront"
              }`}
              onClick={() => onCategoryChange("ALL")}
            >
              全部
            </button>
            {enabledCategories.map((cat) => (
              <button
                key={cat.code}
                type="button"
                className={`rounded-md px-2.5 py-1 text-dense transition-colors ${
                  selectedCategory === cat.code
                    ? "bg-brand-storefront font-semibold text-white"
                    : "text-ink-secondary hover:bg-canvas-subtle hover:text-brand-storefront"
                }`}
                onClick={() => onCategoryChange(cat.code)}
              >
                {categoryNameOf(cat.code, enabledCategories)}
              </button>
            ))}
          </div>
        </div>

        {visibleSellerOptions.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line/70 px-4 py-2.5 text-dense">
            <span className="w-20 shrink-0 font-medium text-ink-muted">
              卖家类型：
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                className={`rounded-md px-2.5 py-1 text-dense transition-colors ${
                  sellerFilter === "ALL"
                    ? "bg-brand-storefront font-semibold text-white"
                    : "text-ink-secondary hover:bg-canvas-subtle hover:text-brand-storefront"
                }`}
                onClick={() => onSellerFilterChange("ALL")}
              >
                全部
              </button>
              {visibleSellerOptions.map(([code, text]) => (
                <button
                  key={code}
                  type="button"
                  className={`rounded-md px-2.5 py-1 text-dense transition-colors ${
                    sellerFilter === code
                      ? "bg-brand-storefront font-semibold text-white"
                      : "text-ink-secondary hover:bg-canvas-subtle hover:text-brand-storefront"
                  }`}
                  onClick={() => onSellerFilterChange(code)}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 bg-canvas-subtle/60 px-4 py-2.5">
          <Tabs.Root
            value={scene}
            onValueChange={(val) => {
              if (
                val === "ALL" ||
                val === "WHOLESALE" ||
                val === "CLEARANCE"
              ) {
                onSceneChange(val);
              }
            }}
          >
            <Tabs.List className="flex items-center gap-1.5">
              <Tabs.Tab
                value="ALL"
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-dense font-semibold transition-colors ${
                  scene === "ALL"
                    ? "bg-brand-storefront text-white shadow-2xs"
                    : "bg-surface text-ink-secondary hover:text-brand-storefront"
                }`}
              >
                全部{" "}
                <em className="text-caption not-italic opacity-85">
                  {totalItemCount}
                </em>
              </Tabs.Tab>
              {capabilities.wholesaleEnabled && (
                <Tabs.Tab
                  value="WHOLESALE"
                  className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-dense font-semibold transition-colors ${
                    scene === "WHOLESALE"
                      ? "bg-brand-storefront text-white shadow-2xs"
                      : "bg-surface text-ink-secondary hover:text-brand-storefront"
                  }`}
                >
                  源头批发{" "}
                  <em className="text-caption not-italic opacity-85">
                    {wholesaleCount}
                  </em>
                </Tabs.Tab>
              )}
              {capabilities.clearanceEnabled && (
                <Tabs.Tab
                  value="CLEARANCE"
                  className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-dense font-semibold transition-colors ${
                    scene === "CLEARANCE"
                      ? "bg-status-crimson text-white shadow-2xs"
                      : "bg-surface text-ink-secondary hover:text-status-crimson"
                  }`}
                >
                  企业清仓{" "}
                  <em className="text-caption not-italic opacity-85">
                    {clearanceCount}
                  </em>
                </Tabs.Tab>
              )}
            </Tabs.List>
          </Tabs.Root>

          <div className="flex flex-wrap items-center gap-3">
            <div
              className="inline-flex overflow-hidden rounded-lg border border-line bg-surface"
              role="group"
              aria-label="排序方式"
            >
              {SORT_FILTER_OPTIONS.map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  className={`border-r border-line px-2.5 py-1 text-caption font-medium transition-colors last:border-r-0 ${
                    sortBy === code
                      ? "bg-brand-storefront-soft font-bold text-brand-storefront"
                      : "text-ink-secondary hover:bg-canvas-subtle"
                  }`}
                  onClick={() => onSortChange(code)}
                >
                  {label}
                </button>
              ))}
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 text-dense text-ink-secondary select-none">
              <StorefrontCheckbox
                checked={pickupOnly}
                onCheckedChange={onPickupOnlyChange}
                ariaLabel="支持到店自提"
              />
              <span>支持到店自提</span>
            </label>

            <span className="text-caption font-medium text-ink-muted">
              共 {filteredItemCount} 款
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
