import { Icon, QueryErrorBanner } from "../../../components/ui";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import {
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTabs,
} from "../shared";
import type { ShippingTab } from "./shippingHelpers";
import type { ShippingCounts, ShippingFilterState } from "./shippingPageModel";

export function ShippingHeaderAndKpis({
  loading,
  filteredCount,
  loadError,
  counts,
  tab,
  onExportCsv,
  onRetry,
  onSelectTab,
}: {
  loading: boolean;
  filteredCount: number;
  loadError: QueryErrorInfo | null;
  counts: ShippingCounts;
  tab: ShippingTab;
  onExportCsv: () => void;
  onRetry: () => void;
  onSelectTab: (nextTab: ShippingTab) => void;
}) {
  return (
    <>
      <SupplierPageHeading
        title="订单发货"
        action={
          <button
            type="button"
            className="supplier-outline-button"
            disabled={loading || filteredCount === 0}
            onClick={onExportCsv}
          >
            <Icon name="download" size={15} />
            导出订单 CSV
          </button>
        }
      />

      {loadError && (
        <QueryErrorBanner
          error={loadError}
          onRetry={onRetry}
          title="订单包裹状态同步失败"
        />
      )}

      <SupplierKpiStrip
        className="shipping-kpis"
        items={[
          {
            label: "待发货订单",
            value: counts.WAIT,
            dot: counts.WAIT > 0 ? "orange" : "gray",
            active: tab === "WAIT",
            onClick: () => onSelectTab("WAIT"),
          },
          {
            label: "部分发货",
            value: counts.PARTIAL,
            dot: "blue",
            active: tab === "PARTIAL",
            onClick: () => onSelectTab("PARTIAL"),
          },
          {
            label: "待自提核销",
            value: loadError ? "—" : counts.PICKUP_WAIT,
            dot: counts.PICKUP_WAIT > 0 ? "orange" : "gray",
            active: tab === "PICKUP_WAIT",
            onClick: () => onSelectTab("PICKUP_WAIT"),
          },
          {
            label: "已发 / 运输中",
            value: counts.SHIPPED,
            dot: "green",
            active: tab === "SHIPPED",
            onClick: () => onSelectTab("SHIPPED"),
          },
          {
            label: "已完成",
            value: counts.DONE,
            dot: "gray",
            active: tab === "DONE",
            onClick: () => onSelectTab("DONE"),
          },
        ]}
      />
    </>
  );
}

export function ShippingTabsAndFilters({
  filters,
  counts,
  warehouses,
  onSelectTab,
  onPatchFilters,
  onRefresh,
}: {
  filters: ShippingFilterState;
  counts: ShippingCounts;
  warehouses: string[];
  onSelectTab: (nextTab: ShippingTab) => void;
  onPatchFilters: (patch: Partial<ShippingFilterState>) => void;
  onRefresh: () => void;
}) {
  return (
    <>
      <SupplierTabs
        value={filters.tab}
        onChange={onSelectTab}
        items={[
          { value: "WAIT", label: "待发货", count: counts.WAIT },
          { value: "PARTIAL", label: "部分发货", count: counts.PARTIAL },
          {
            value: "PICKUP_WAIT",
            label: "待自提",
            count: counts.PICKUP_WAIT,
          },
          { value: "SHIPPED", label: "已发货", count: counts.SHIPPED },
          { value: "DONE", label: "已完成", count: counts.DONE },
        ]}
      />
      <div className="shipping-filter-row">
        <label className="supplier-search">
          <Icon name="search" size={17} />
          <input
            value={filters.query}
            onChange={(event) => onPatchFilters({ query: event.target.value })}
            placeholder="搜索订单号 / 收货联系人 / 商品名称"
            aria-label="搜索订单"
          />
        </label>
        <select
          value={filters.warehouse}
          onChange={(event) =>
            onPatchFilters({ warehouse: event.target.value })
          }
          aria-label="发货仓库"
        >
          <option>全部仓库</option>
          {warehouses.map((item) => (
            <option key={item}>{item}</option>
          ))}
        </select>
        <select
          value={filters.delivery}
          onChange={(event) => onPatchFilters({ delivery: event.target.value })}
          aria-label="发货方式"
        >
          <option value="全部方式">全部方式</option>
          <option value="物流">快递发货</option>
          <option value="自提">到店自提</option>
        </select>
        <button
          type="button"
          className="supplier-outline-button"
          onClick={onRefresh}
        >
          <Icon name="refresh" size={15} />
          刷新
        </button>
      </div>
    </>
  );
}
