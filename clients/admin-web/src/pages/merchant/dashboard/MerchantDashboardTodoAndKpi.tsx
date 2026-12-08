import { Icon } from "../../../components/ui";
import type { Section } from "../../../types";
import { price } from "../shared";
import type { TrendRange } from "./merchantDashboardModel";

interface ActionStatProps {
  title: string;
  value: number;
  suffix: string;
  tone: "orange" | "blue" | "purple";
  icon: string;
  action: string;
  disabled?: boolean;
  disabledHint?: string;
  onClick: () => void;
}

/** 单个快捷待办 KPI 卡片。 */
export function ActionStat({
  title,
  value,
  suffix,
  tone,
  icon,
  action,
  disabled = false,
  disabledHint,
  onClick,
}: ActionStatProps) {
  return (
    <div className="dashboard-action-card">
      <span className={`dashboard-stat-icon is-${tone}`}>
        <Icon name={icon} size={25} />
      </span>
      <div>
        <small>{title}</small>
        <b>
          {value}
          <em>{suffix}</em>
        </b>
      </div>
      <button
        type="button"
        className="is-primary"
        disabled={disabled}
        title={disabled ? disabledHint : undefined}
        onClick={onClick}
      >
        {action} <Icon name="chevron" size={13} />
      </button>
    </div>
  );
}

export interface MerchantDashboardTodoAndKpiProps {
  pendingQuoteCount: number;
  pendingShipmentCount: number;
  pendingAfterSalesCount: number;
  canQuotes: boolean;
  canOrders: boolean;
  canAfterSales: boolean;
  showMoney: boolean;
  todaySales: number;
  windowSales: number;
  range: TrendRange;
  onNavigate: (section: Section) => void;
}

/** 商家经营看板顶部待办统计与今日成交额卡片区。 */
export function MerchantDashboardTodoAndKpi({
  pendingQuoteCount,
  pendingShipmentCount,
  pendingAfterSalesCount,
  canQuotes,
  canOrders,
  canAfterSales,
  showMoney,
  todaySales,
  windowSales,
  range,
  onNavigate,
}: MerchantDashboardTodoAndKpiProps) {
  return (
    <section className="dashboard-action-stats">
      <ActionStat
        title="待报价"
        value={pendingQuoteCount}
        suffix="单"
        tone="orange"
        icon="inquiry"
        action="去报价"
        disabled={!canQuotes}
        disabledHint="当前岗位无询盘访问权限"
        onClick={() => onNavigate("quotes")}
      />
      <ActionStat
        title="待发货"
        value={pendingShipmentCount}
        suffix="单"
        tone="blue"
        icon="truck"
        action="去发货"
        disabled={!canOrders}
        disabledHint="当前岗位无订单发货权限"
        onClick={() => onNavigate("orders")}
      />
      <ActionStat
        title="待处理售后"
        value={pendingAfterSalesCount}
        suffix="单"
        tone="purple"
        icon="shield"
        action="去处理"
        disabled={!canAfterSales}
        disabledHint="当前岗位无售后服务权限"
        onClick={() => onNavigate("aftersales")}
      />
      {showMoney && (
        <div className="dashboard-sales-card">
          <div>
            <span className="dashboard-stat-icon is-green">
              <Icon name="coins" size={25} />
            </span>
            <span>
              <small>今日成交额</small>
              <b>{price(todaySales)}</b>
            </span>
          </div>
          <em>
            <Icon name="chart" size={14} />
            {range === 7 ? "近 7 天" : "近 30 天"} {price(windowSales)}
          </em>
        </div>
      )}
    </section>
  );
}
