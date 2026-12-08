import { Icon, PageTitle, money } from "../../../components/ui";
import { ORDER_SCENE_OPTIONS, type OrdersSummary } from "./ordersPageModel";

export interface OrdersToolbarSectionProps {
  isPlatform: boolean;
  visibleCount: number;
  summary: OrdersSummary;
  query: string;
  scene: string;
  onQueryChange: (query: string) => void;
  onSceneChange: (scene: string) => void;
  onExportCsv: () => void;
}

/** 订单页顶部标题、KPI 汇总与搜索筛选工具栏子组件 */
export function OrdersToolbarSection({
  isPlatform,
  visibleCount,
  summary,
  query,
  scene,
  onQueryChange,
  onSceneChange,
  onExportCsv,
}: OrdersToolbarSectionProps) {
  return (
    <>
      <PageTitle
        title={isPlatform ? "订单监管" : "交易订单"}
        action={
          <button
            type="button"
            className="btn btn-secondary"
            disabled={visibleCount === 0}
            title={visibleCount === 0 ? "当前没有可导出的订单" : undefined}
            onClick={onExportCsv}
          >
            <Icon name="download" size={16} />
            导出 CSV
          </button>
        }
      />
      <div className="order-summary">
        <div>
          <span>订单总数</span>
          <b>{summary.totalCount}</b>
        </div>
        <div>
          <span>待商家发货</span>
          <b>{summary.pendingShipments}</b>
        </div>
        <div>
          <span>已关闭 / 异常</span>
          <b>{summary.closedOrException}</b>
        </div>
        <div>
          <span>已付成交额</span>
          <b>{money(summary.paidAmount)}</b>
        </div>
      </div>
      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="搜索订单编号、店铺、收货人或商品名称"
          />
          {query && (
            <button
              type="button"
              className="quick-search-clear"
              onClick={() => onQueryChange("")}
              aria-label="清空搜索"
            >
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
        <select
          value={scene}
          onChange={(event) => onSceneChange(event.target.value)}
          aria-label="按板块筛选"
        >
          {ORDER_SCENE_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
    </>
  );
}
