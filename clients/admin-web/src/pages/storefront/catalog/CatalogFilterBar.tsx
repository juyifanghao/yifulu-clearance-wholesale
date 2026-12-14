import { useState } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { ArrowUpDown, ChevronDown, RotateCcw, X } from "lucide-react";
import type { CategoryOption, SellerType } from "../../../types";
import {
  ALL_SELLER_FILTER_OPTIONS,
  type SceneCounts,
} from "../app/storefrontCatalogRules";
import type { StorefrontSellerFilter } from "../app/storefrontFilterReducer";
import { SF_CONTAINER, StorefrontCheckbox } from "../StorefrontPrimitives";
import { categoryNameOf } from "../storefrontFormat";
import {
  isFactorySellerEnabled,
  isSelfOperatedOnly,
  type StorefrontCapabilities,
  type StorefrontScene,
  type StorefrontSort,
} from "../storefrontTypes";

const SORT_OPTIONS: Array<[StorefrontSort, string]> = [
  ["RECOMMENDED", "综合推荐"],
  ["PRICE_ASC", "价格从低到高"],
  ["PRICE_DESC", "价格从高到低"],
  ["MOQ_ASC", "起批量最低"],
];

export function CatalogFilterBar({
  capabilities,
  visibleCategories,
  sellerFilterOptions,
  scene,
  sceneCounts,
  selectedCategory,
  sellerFilter,
  appliedKeyword,
  pickupOnly,
  singleUnitOnly = false,
  sampleOnly = false,
  mixedBatchOnly = false,
  inspectionOnly = false,
  sortBy,
  filteredCount,
  hasAnyFilter,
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
}: {
  capabilities: StorefrontCapabilities;
  visibleCategories: CategoryOption[];
  sellerFilterOptions: ReadonlyArray<readonly [SellerType, string]>;
  scene: StorefrontScene;
  sceneCounts: SceneCounts;
  selectedCategory: string;
  sellerFilter: StorefrontSellerFilter;
  appliedKeyword: string;
  pickupOnly: boolean;
  singleUnitOnly?: boolean;
  sampleOnly?: boolean;
  mixedBatchOnly?: boolean;
  inspectionOnly?: boolean;
  sortBy: StorefrontSort;
  filteredCount: number;
  hasAnyFilter: boolean;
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
}) {
  const [moreCategoriesOpen, setMoreCategoriesOpen] = useState(false);
  const primaryCategories = visibleCategories.slice(0, 7);
  const overflowCategories = visibleCategories.slice(7);
  const activeOverflowCategory =
    overflowCategories.find((cat) => cat.code === selectedCategory) ?? null;

  const activeCategoryName = categoryNameOf(
    selectedCategory,
    visibleCategories,
  );
  const activeSellerName =
    sellerFilterOptions.find(([code]) => code === sellerFilter)?.[1] ??
    ALL_SELLER_FILTER_OPTIONS.find(([code]) => code === sellerFilter)?.[1] ??
    "优选商家";
  const factoryEnabled = isFactorySellerEnabled(capabilities);
  const selfOpOnly = isSelfOperatedOnly(capabilities);
  const wholesaleTabLabel = factoryEnabled
    ? "源头批发"
    : selfOpOnly
      ? "自营批发"
      : "精选批发";
  const showDualSceneTabs =
    capabilities.wholesaleEnabled && capabilities.clearanceEnabled;

  return (
    <section
      id="catalog-feed-anchor"
      aria-label="精选货源筛选导航"
      className="sticky top-[var(--sf-header-height,60px)] z-30 border-y border-line/80 bg-white/95 backdrop-blur-sm"
    >
      <div className={SF_CONTAINER}>
        {/* ⑤ 单行轻量吸顶文字栏：精选货源 | 频道 Tab + 垂类文本 Tab | 右侧自提勾选与轻量排序 */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1.5">
            <h2 className="shrink-0 text-[16px] font-extrabold tracking-tight text-ink-storefront">
              精选货源
            </h2>

            <span
              aria-hidden="true"
              className="hidden h-4 w-px bg-line-strong sm:inline-block"
            />

            {/* 保留 @base-ui/react/tabs (role="tab") 语义，轻量化为纯文字+橙色底线 */}
            <Tabs.Root
              value={scene}
              onValueChange={(value) => onSceneChange(value as StorefrontScene)}
            >
              <Tabs.List
                aria-label="交易频道"
                className="flex flex-wrap items-center gap-4"
              >
                <Tabs.Tab
                  value="ALL"
                  className="relative py-1 text-console font-medium text-ink-secondary transition-colors hover:text-brand-storefront data-[active]:font-bold data-[active]:text-brand-storefront after:absolute after:right-0 after:bottom-0 after:left-0 after:h-[2px] after:rounded-full after:bg-transparent data-[active]:after:bg-brand-storefront"
                >
                  全部
                </Tabs.Tab>
                {showDualSceneTabs && capabilities.wholesaleEnabled && (
                  <Tabs.Tab
                    value="WHOLESALE"
                    className="relative py-1 text-console font-medium text-ink-secondary transition-colors hover:text-brand-storefront data-[active]:font-bold data-[active]:text-brand-storefront after:absolute after:right-0 after:bottom-0 after:left-0 after:h-[2px] after:rounded-full after:bg-transparent data-[active]:after:bg-brand-storefront"
                  >
                    {wholesaleTabLabel}
                  </Tabs.Tab>
                )}
                {showDualSceneTabs && capabilities.clearanceEnabled && (
                  <Tabs.Tab
                    value="CLEARANCE"
                    className="relative py-1 text-console font-medium text-ink-secondary transition-colors hover:text-brand-storefront data-[active]:font-bold data-[active]:text-brand-storefront after:absolute after:right-0 after:bottom-0 after:left-0 after:h-[2px] after:rounded-full after:bg-transparent data-[active]:after:bg-brand-storefront"
                  >
                    企业清仓
                  </Tabs.Tab>
                )}
              </Tabs.List>
            </Tabs.Root>

            {visibleCategories.length > 0 && (
              <>
                <span
                  aria-hidden="true"
                  className="hidden h-3.5 w-px bg-line md:inline-block"
                />
                <div
                  role="group"
                  aria-label="垂类快捷切换"
                  className="flex max-w-full items-center gap-x-4 gap-y-1 overflow-x-auto md:flex-wrap md:overflow-visible"
                >
                  {primaryCategories.map((cat) => {
                    const active = selectedCategory === cat.code;
                    return (
                      <button
                        key={cat.code}
                        type="button"
                        className={`relative shrink-0 whitespace-nowrap py-1 text-console transition-colors ${
                          active
                            ? "font-bold text-brand-storefront after:absolute after:right-0 after:bottom-0 after:left-0 after:h-[2px] after:rounded-full after:bg-brand-storefront"
                            : "font-medium text-ink-body hover:text-brand-storefront"
                        }`}
                        onClick={() =>
                          onSelectCategory(active ? "ALL" : cat.code)
                        }
                      >
                        {cat.name}
                      </button>
                    );
                  })}
                  {overflowCategories.length > 0 && (
                    <button
                      type="button"
                      data-testid="catalog-more-categories-btn"
                      aria-expanded={moreCategoriesOpen}
                      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-caption font-medium transition-colors ${
                        activeOverflowCategory || moreCategoriesOpen
                          ? "border-brand-storefront bg-brand-storefront-soft text-brand-storefront"
                          : "border-line bg-canvas-subtle text-ink-secondary hover:border-brand-storefront-border hover:text-brand-storefront"
                      }`}
                      onClick={() => setMoreCategoriesOpen((prev) => !prev)}
                    >
                      <span>
                        {moreCategoriesOpen
                          ? "收起"
                          : activeOverflowCategory
                            ? `${activeOverflowCategory.name} · 更多类目 (${overflowCategories.length})`
                            : `更多类目 (${overflowCategories.length})`}
                      </span>
                      <ChevronDown
                        size={12}
                        className={`transition-transform duration-150 ${
                          moreCategoriesOpen ? "rotate-180" : ""
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          {/* 右侧轻量控制区：商品能力快捷胶囊 + 支持到店自提 + 轻量排序 */}
          <div className="flex flex-wrap shrink-0 items-center gap-2 text-dense">
            <div
              role="group"
              aria-label="商品能力快捷筛选"
              className="flex flex-wrap items-center gap-1.5"
            >
              <button
                type="button"
                aria-pressed={singleUnitOnly}
                data-testid="filter-pill-single-unit"
                className={`rounded-full border px-2.5 py-0.5 text-caption font-medium transition-colors ${
                  singleUnitOnly
                    ? "border-brand-storefront bg-brand-storefront-soft text-brand-storefront"
                    : "border-line bg-canvas-subtle text-ink-secondary hover:border-brand-storefront-border hover:text-brand-storefront"
                }`}
                onClick={() => onToggleSingleUnitOnly?.(!singleUnitOnly)}
              >
                一件起购
              </button>
              {capabilities.wholesaleEnabled && (
                <button
                  type="button"
                  aria-pressed={sampleOnly}
                  data-testid="filter-pill-sample"
                  className={`rounded-full border px-2.5 py-0.5 text-caption font-medium transition-colors ${
                    sampleOnly
                      ? "border-brand-storefront bg-brand-storefront-soft text-brand-storefront"
                      : "border-line bg-canvas-subtle text-ink-secondary hover:border-brand-storefront-border hover:text-brand-storefront"
                  }`}
                  onClick={() => onToggleSampleOnly?.(!sampleOnly)}
                >
                  支持拿样
                </button>
              )}
              {capabilities.wholesaleEnabled && (
                <button
                  type="button"
                  aria-pressed={mixedBatchOnly}
                  data-testid="filter-pill-mixed"
                  className={`rounded-full border px-2.5 py-0.5 text-caption font-medium transition-colors ${
                    mixedBatchOnly
                      ? "border-brand-storefront bg-brand-storefront-soft text-brand-storefront"
                      : "border-line bg-canvas-subtle text-ink-secondary hover:border-brand-storefront-border hover:text-brand-storefront"
                  }`}
                  onClick={() => onToggleMixedBatchOnly?.(!mixedBatchOnly)}
                >
                  可混批
                </button>
              )}
              {capabilities.clearanceEnabled && (
                <button
                  type="button"
                  aria-pressed={inspectionOnly}
                  data-testid="filter-pill-inspection"
                  className={`rounded-full border px-2.5 py-0.5 text-caption font-medium transition-colors ${
                    inspectionOnly
                      ? "border-brand-storefront bg-brand-storefront-soft text-brand-storefront"
                      : "border-line bg-canvas-subtle text-ink-secondary hover:border-brand-storefront-border hover:text-brand-storefront"
                  }`}
                  onClick={() => onToggleInspectionOnly?.(!inspectionOnly)}
                >
                  可看货
                </button>
              )}
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 text-dense font-medium text-ink-secondary select-none hover:text-brand-storefront">
              <StorefrontCheckbox
                checked={pickupOnly}
                onCheckedChange={onTogglePickupOnly}
                ariaLabel="支持到店自提"
              />
              <span>支持到店自提</span>
            </label>

            <label className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas-subtle px-2.5 py-1 text-dense text-ink-secondary transition-colors hover:border-brand-storefront-border">
              <ArrowUpDown size={13} className="text-ink-muted" />
              <select
                aria-label="商品排序方式"
                value={sortBy}
                onChange={(e) => onSortChange(e.target.value as StorefrontSort)}
                className="cursor-pointer bg-transparent pr-1 text-dense font-medium text-ink-storefront outline-none"
              >
                {SORT_OPTIONS.map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {moreCategoriesOpen && overflowCategories.length > 0 && (
          <div
            data-testid="catalog-more-categories-panel"
            role="group"
            aria-label="更多类目列表"
            className="flex flex-wrap items-center gap-2 border-t border-line/60 py-2"
          >
            <span className="text-caption font-medium text-ink-muted">
              更多类目：
            </span>
            {overflowCategories.map((cat) => {
              const active = selectedCategory === cat.code;
              return (
                <button
                  key={cat.code}
                  type="button"
                  className={`rounded-full border px-3 py-0.5 text-caption font-medium transition-colors ${
                    active
                      ? "border-brand-storefront bg-brand-storefront-soft font-semibold text-brand-storefront"
                      : "border-line bg-canvas-subtle text-ink-body hover:border-brand-storefront-border hover:text-brand-storefront"
                  }`}
                  onClick={() => {
                    onSelectCategory(active ? "ALL" : cat.code);
                    setMoreCategoriesOpen(false);
                  }}
                >
                  {cat.name}
                </button>
              );
            })}
          </div>
        )}

        {/* 仅在有筛选或搜索条件时展示轻量已选条件条（避免未筛选时制造多余白条） */}
        {hasAnyFilter && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 py-2 text-caption">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-ink-muted">已选条件：</span>
              {scene !== "ALL" && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-brand-storefront-border bg-brand-storefront-soft px-2.5 py-0.5 font-medium text-brand-storefront"
                  onClick={() => onSceneChange("ALL")}
                >
                  频道：{scene === "WHOLESALE" ? wholesaleTabLabel : "企业清仓"}
                  <X size={11} />
                </button>
              )}
              {selectedCategory !== "ALL" && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-brand-storefront-border bg-brand-storefront-soft px-2.5 py-0.5 font-medium text-brand-storefront"
                  onClick={() => onSelectCategory("ALL")}
                >
                  类目：{activeCategoryName}
                  <X size={11} />
                </button>
              )}
              {sellerFilter !== "ALL" && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-brand-storefront-border bg-brand-storefront-soft px-2.5 py-0.5 font-medium text-brand-storefront"
                  onClick={() => onSellerFilterChange("ALL")}
                >
                  卖家：{activeSellerName}
                  <X size={11} />
                </button>
              )}
              {appliedKeyword && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-brand-storefront-border bg-brand-storefront-soft px-2.5 py-0.5 font-medium text-brand-storefront"
                  onClick={onClearKeyword}
                >
                  搜索：{appliedKeyword}
                  <X size={11} />
                </button>
              )}
              {pickupOnly && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-brand-storefront-border bg-brand-storefront-soft px-2.5 py-0.5 font-medium text-brand-storefront"
                  onClick={() => onTogglePickupOnly(false)}
                >
                  支持到店自提
                  <X size={11} />
                </button>
              )}
              {singleUnitOnly && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-brand-storefront-border bg-brand-storefront-soft px-2.5 py-0.5 font-medium text-brand-storefront"
                  onClick={() => onToggleSingleUnitOnly?.(false)}
                >
                  一件起购
                  <X size={11} />
                </button>
              )}
              {sampleOnly && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-brand-storefront-border bg-brand-storefront-soft px-2.5 py-0.5 font-medium text-brand-storefront"
                  onClick={() => onToggleSampleOnly?.(false)}
                >
                  支持拿样
                  <X size={11} />
                </button>
              )}
              {mixedBatchOnly && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-brand-storefront-border bg-brand-storefront-soft px-2.5 py-0.5 font-medium text-brand-storefront"
                  onClick={() => onToggleMixedBatchOnly?.(false)}
                >
                  可混批
                  <X size={11} />
                </button>
              )}
              {inspectionOnly && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-brand-storefront-border bg-brand-storefront-soft px-2.5 py-0.5 font-medium text-brand-storefront"
                  onClick={() => onToggleInspectionOnly?.(false)}
                >
                  可看货
                  <X size={11} />
                </button>
              )}
            </div>

            <div className="flex items-center gap-3 text-ink-muted">
              <span>
                共 <strong className="text-ink-storefront">{filteredCount}</strong>{" "}
                款{scene === "ALL" && sceneCounts.all !== filteredCount ? "" : ""}
              </span>
              <button
                type="button"
                className="inline-flex items-center gap-1 font-semibold text-brand-storefront hover:underline"
                onClick={onResetFilters}
              >
                <RotateCcw size={11} />
                清空筛选
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
