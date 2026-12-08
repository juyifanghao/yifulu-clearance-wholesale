import { Icon } from "../../../components/ui";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import { SupplierKpiStrip, SupplierPageHeading } from "../shared";
import type { LotTab } from "./clearanceHelpers";
import {
  resolveAbnormalClearanceTab,
  type ClearanceLotCounts,
  type ClearanceLotInventorySummary,
  type ClearanceLotsFilterState,
  type ClearanceSaleModeFilter,
} from "./clearanceLotsModel";

export interface ClearanceLotsToolbarSectionProps {
  loading: boolean;
  canCreate: boolean;
  isMerchantActive: boolean;
  canReadInventory: boolean;
  loadError: QueryErrorInfo | null;
  counts: ClearanceLotCounts;
  inventorySummary: ClearanceLotInventorySummary;
  filters: ClearanceLotsFilterState;
  onReload: () => void;
  onOpenCreate: () => void;
  onSelectTab: (tab: LotTab) => void;
  onQueryChange: (query: string) => void;
  onSaleModeChange: (mode: ClearanceSaleModeFilter) => void;
  onResetFilters: () => void;
}

/** 清仓批次管理页顶部标题操作区、KPI 状态条与搜索筛选工具栏。 */
export function ClearanceLotsToolbarSection({
  loading,
  canCreate,
  isMerchantActive,
  canReadInventory,
  loadError,
  counts,
  inventorySummary,
  filters,
  onReload,
  onOpenCreate,
  onSelectTab,
  onQueryChange,
  onSaleModeChange,
  onResetFilters,
}: ClearanceLotsToolbarSectionProps) {
  const { tab, query, saleModeFilter } = filters;

  return (
    <>
      <SupplierPageHeading
        title="清仓批次管理"
        action={
          <>
            <button
              type="button"
              className="supplier-outline-button"
              disabled={loading}
              onClick={onReload}
            >
              <Icon name="refresh" size={15} />
              刷新
            </button>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={!canCreate || !isMerchantActive}
              title={
                !canCreate
                  ? "当前岗位无发布清仓批次权限"
                  : !isMerchantActive
                    ? "店铺激活后即可发布清仓商品"
                    : undefined
              }
              onClick={onOpenCreate}
            >
              <Icon name="plus" size={16} />
              发布清仓批次
            </button>
          </>
        }
      />
      <SupplierKpiStrip
        className="offers-kpis"
        items={[
          {
            label: "全部清仓批次",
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
            label: "待平台审核",
            value: loadError ? "—" : counts.pending,
            dot: "orange",
            active: tab === "pending",
            onClick: () => onSelectTab("pending"),
          },
          {
            label: "已过期 / 下架 / 驳回",
            value: loadError
              ? "—"
              : counts.expired + counts.suspended + counts.rejected,
            dot: "red",
            active:
              tab === "expired" || tab === "suspended" || tab === "rejected",
            onClick: () => onSelectTab(resolveAbnormalClearanceTab(counts)),
          },
          {
            label: "当前可售库存",
            value:
              loadError || !inventorySummary.anyInventoryKnown
                ? "—"
                : inventorySummary.totalAvailableUnits,
            helper: !canReadInventory ? "无库存权限" : undefined,
            dot: "blue",
          },
        ]}
      />
      <div className="supplier-filter-row">
        <label className="supplier-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="搜索清仓标题 / 物品名称 / 代发厂家"
            aria-label="搜索清仓批次"
          />
        </label>
        <select
          value={saleModeFilter}
          onChange={(e) =>
            onSaleModeChange(e.target.value as ClearanceSaleModeFilter)
          }
          aria-label="售卖模式筛选"
        >
          <option value="ALL">全部售卖方式</option>
          <option value="PIECE">按件销售</option>
          <option value="TAKE_ALL">整批打包</option>
        </select>
        {(query || saleModeFilter !== "ALL") && (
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
