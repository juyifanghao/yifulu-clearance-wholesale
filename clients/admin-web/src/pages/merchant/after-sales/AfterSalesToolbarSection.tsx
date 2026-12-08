import { Icon } from "../../../components/ui";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import {
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTabs,
} from "../shared";
import type { AfterSalesTab, AfterSalesTabCounts } from "./afterSalesModel";

export interface AfterSalesHeaderAndKpisProps {
  counts: AfterSalesTabCounts;
  tab: AfterSalesTab;
  loading: boolean;
  loadError: QueryErrorInfo | null;
  onSelectTab: (nextTab: AfterSalesTab) => void;
  onReload: () => void;
}

/** 商家售后页顶部标题栏与 5 项 KPI 状态卡片条 */
export function AfterSalesHeaderAndKpis({
  counts,
  tab,
  loading,
  loadError,
  onSelectTab,
  onReload,
}: AfterSalesHeaderAndKpisProps) {
  return (
    <>
      <SupplierPageHeading
        title="售后服务处理"
        action={
          <button
            type="button"
            className="supplier-outline-button"
            disabled={loading}
            onClick={onReload}
          >
            <Icon name="refresh" size={15} />
            刷新
          </button>
        }
      />

      <SupplierKpiStrip
        className="offers-kpis"
        items={[
          {
            label: "全部售后单",
            value: loadError ? "—" : counts.ALL,
            active: tab === "ALL",
            onClick: () => onSelectTab("ALL"),
          },
          {
            label: "待初审 / 仲裁",
            value: loadError ? "—" : counts.PENDING,
            dot: !loadError && counts.PENDING > 0 ? "orange" : "gray",
            active: tab === "PENDING",
            onClick: () => onSelectTab("PENDING"),
          },
          {
            label: "退货处理中",
            value: loadError ? "—" : counts.RETURN,
            dot: "blue",
            active: tab === "RETURN",
            onClick: () => onSelectTab("RETURN"),
          },
          {
            label: "待发起退款",
            value: loadError ? "—" : counts.APPROVED,
            dot: !loadError && counts.APPROVED > 0 ? "red" : "gray",
            active: tab === "APPROVED",
            onClick: () => onSelectTab("APPROVED"),
          },
          {
            label: "退款中 / 已完结",
            value: loadError ? "—" : counts.REFUND + counts.DONE,
            dot: "green",
            active: tab === "REFUND" || tab === "DONE",
            onClick: () => onSelectTab(counts.REFUND > 0 ? "REFUND" : "DONE"),
          },
        ]}
      />
    </>
  );
}

export interface AfterSalesTabsAndSearchProps {
  counts: AfterSalesTabCounts;
  tab: AfterSalesTab;
  query: string;
  onTabChange: (nextTab: AfterSalesTab) => void;
  onQueryChange: (nextQuery: string) => void;
}

/** 商家售后列表状态页签栏与关键词搜索条 */
export function AfterSalesTabsAndSearch({
  counts,
  tab,
  query,
  onTabChange,
  onQueryChange,
}: AfterSalesTabsAndSearchProps) {
  return (
    <>
      <SupplierTabs
        value={tab}
        onChange={onTabChange}
        items={[
          { value: "ALL", label: "全部", count: counts.ALL },
          { value: "PENDING", label: "待初审", count: counts.PENDING },
          { value: "RETURN", label: "退货验货", count: counts.RETURN },
          { value: "APPROVED", label: "待发起退款", count: counts.APPROVED },
          { value: "REFUND", label: "退款中", count: counts.REFUND },
          { value: "DONE", label: "已完结", count: counts.DONE },
        ]}
      />
      <div className="shipping-filter-row">
        <label className="supplier-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="搜索售后单号 / 订单号 / 买家 / 商品 / 原因"
            aria-label="搜索售后单"
          />
        </label>
        {query && (
          <button
            type="button"
            className="supplier-outline-button"
            onClick={() => onQueryChange("")}
          >
            清空
          </button>
        )}
      </div>
    </>
  );
}
