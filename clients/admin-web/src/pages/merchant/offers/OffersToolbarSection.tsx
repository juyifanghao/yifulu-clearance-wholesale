import { Icon, formatCategory } from "../../../components/ui";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import { SupplierKpiStrip, SupplierPageHeading } from "../shared";
import type { OfferStatusCounts, QuoteTab } from "./offerHelpers";
import {
  ALL_CATEGORIES_FILTER,
  ALL_STOCK_SOURCES_FILTER,
  STOCK_FILTER_DROPSHIP,
  STOCK_FILTER_OWN,
} from "./offersCatalogModel";

export interface OffersToolbarSectionProps {
  tab: QuoteTab;
  query: string;
  categoryFilter: string;
  stockFilter: string;
  categories: ReadonlyArray<string>;
  categoryLabelMap: ReadonlyMap<string, string>;
  counts: OfferStatusCounts;
  loadError: QueryErrorInfo | null;
  isTableLoading: boolean;
  mixedPoliciesCount: number;
  canCreate: boolean;
  isMerchantActive: boolean;
  onRefresh: () => void;
  onOpenMixedDrawer: () => void;
  onOpenCreateDrawer: () => void;
  onSelectTab: (tab: QuoteTab) => void;
  onQueryChange: (value: string) => void;
  onCategoryFilterChange: (value: string) => void;
  onStockFilterChange: (value: string) => void;
  onResetFilters: () => void;
}

/** 批发商品页头部操作栏、状态统计 KPI 条与多维筛选栏。 */
export function OffersToolbarSection({
  tab,
  query,
  categoryFilter,
  stockFilter,
  categories,
  categoryLabelMap,
  counts,
  loadError,
  isTableLoading,
  mixedPoliciesCount,
  canCreate,
  isMerchantActive,
  onRefresh,
  onOpenMixedDrawer,
  onOpenCreateDrawer,
  onSelectTab,
  onQueryChange,
  onCategoryFilterChange,
  onStockFilterChange,
  onResetFilters,
}: OffersToolbarSectionProps) {
  const hasActiveFilter = Boolean(
    query ||
      categoryFilter !== ALL_CATEGORIES_FILTER ||
      stockFilter !== ALL_STOCK_SOURCES_FILTER,
  );

  return (
    <>
      <SupplierPageHeading
        title="商品与报价"
        action={
          <>
            <button
              type="button"
              className="supplier-outline-button"
              disabled={isTableLoading}
              onClick={onRefresh}
            >
              <Icon name="refresh" size={15} />
              刷新
            </button>
            <button
              type="button"
              className="supplier-outline-button"
              onClick={onOpenMixedDrawer}
            >
              <Icon name="grid" size={15} />
              混批规则设置
              {mixedPoliciesCount > 0 && ` (${mixedPoliciesCount})`}
            </button>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={!canCreate || !isMerchantActive}
              title={
                !canCreate
                  ? "当前岗位无发布批发商品权限"
                  : !isMerchantActive
                    ? "店铺审核通过后即可发布商品"
                    : undefined
              }
              onClick={onOpenCreateDrawer}
            >
              <Icon name="plus" size={16} />
              发布批发商品
            </button>
          </>
        }
      />
      <SupplierKpiStrip
        className="offers-kpis"
        items={[
          {
            label: "全部商品",
            value: loadError ? "—" : counts.all,
            active: tab === "all",
            onClick: () => onSelectTab("all"),
          },
          {
            label: "在售中",
            value: loadError ? "—" : counts.published,
            dot: "green",
            active: tab === "published",
            onClick: () => onSelectTab("published"),
          },
          {
            label: "已下架",
            value: loadError ? "—" : counts.suspended,
            dot: "gray",
            active: tab === "suspended",
            onClick: () => onSelectTab("suspended"),
          },
          {
            label: "待审核",
            value: loadError ? "—" : counts.pending,
            dot: "orange",
            active: tab === "pending",
            onClick: () => onSelectTab("pending"),
          },
          {
            label: "驳回 / 需处理",
            value: loadError ? "—" : counts.abnormal,
            dot: "red",
            active: tab === "abnormal",
            onClick: () => onSelectTab("abnormal"),
          },
        ]}
      />
      <div className="supplier-filter-row offers-filter">
        <label className="supplier-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="搜索商品名称 / 货号 / 规格 / 代发厂家"
            aria-label="搜索报价商品"
          />
        </label>
        <select
          value={categoryFilter}
          onChange={(event) => onCategoryFilterChange(event.target.value)}
          aria-label="商品分类"
        >
          <option value={ALL_CATEGORIES_FILTER}>{ALL_CATEGORIES_FILTER}</option>
          {categories.map((item) => (
            <option key={item} value={item}>
              {categoryLabelMap.get(item) ?? formatCategory(item)}
            </option>
          ))}
        </select>
        <select
          value={stockFilter}
          onChange={(event) => onStockFilterChange(event.target.value)}
          aria-label="库存来源"
        >
          <option value={ALL_STOCK_SOURCES_FILTER}>全部货源模式</option>
          <option value={STOCK_FILTER_OWN}>自有仓现货</option>
          <option value={STOCK_FILTER_DROPSHIP}>厂家代发</option>
        </select>
        {hasActiveFilter && (
          <button
            type="button"
            className="supplier-outline-button"
            onClick={onResetFilters}
          >
            重置筛选
          </button>
        )}
      </div>
    </>
  );
}
