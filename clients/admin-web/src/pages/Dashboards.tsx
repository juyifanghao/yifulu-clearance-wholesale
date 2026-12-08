import { formatMoneyFromCents } from "../domain/money";
import { type AccessContext, ANONYMOUS_ACCESS } from "../domain/accessControl";
import {
  buildPlatformDashboardViewModel,
  type PlatformDashboardWindow,
} from "../domain/platformDashboardModel";
import { useMemo } from "react";
import { dashboardSales } from "./dashboardSales";
import { api } from "../services/api";
import type {
  AfterSalesItem,
  DashboardSummary,
  Merchant,
  Order,
  PlatformSection,
  Product,
} from "../types";
import { Icon, PageTitle, Panel, money } from "../components/ui";
import { OrderMiniTable } from "./dashboards/OrderMiniTable";
import { PlatformComboChart } from "./dashboards/PlatformComboChart";
import {
  PlatformCatalogPanel,
  PlatformStatCardsGrid,
  PlatformTodoPanel,
} from "./dashboards/PlatformDashboardPanels";

export { OrderMiniTable };

export interface PlatformDashboardProps {
  products: Product[];
  orders: Order[];
  merchants: Merchant[];
  afterSales: AfterSalesItem[];
  summary?: DashboardSummary | null;
  access?: AccessContext;
  windowValue?: PlatformDashboardWindow;
  onWindowChange?: (next: PlatformDashboardWindow) => void;
  onNavigate: (section: PlatformSection) => void;
}

/** 平台经营概览看板瘦入口协调组件（100% 保留原有导出与权限诚实性语义）。 */
export function PlatformDashboard({
  products,
  orders,
  merchants,
  afterSales,
  summary,
  access = ANONYMOUS_ACCESS,
  windowValue = "7d",
  onWindowChange,
  onNavigate,
}: PlatformDashboardProps) {
  const live = api.isLive();
  const vm = useMemo(
    () =>
      buildPlatformDashboardViewModel({
        products,
        orders,
        merchants,
        afterSales,
        summary,
        access,
        windowValue,
        isLive: live,
      }),
    [products, orders, merchants, afterSales, summary, access, windowValue, live],
  );
  const days = windowValue === "30d" ? 30 : 7;
  const series = useMemo(
    () => dashboardSales(summary, days, live ? [] : orders),
    [summary, days, live, orders],
  );

  return (
    <div className="dashboard-page">
      <PageTitle
        title="经营概览"
        action={
          vm.canMerchants ? (
            <button
              className="btn btn-primary"
              onClick={() => onNavigate("merchants")}
            >
              <Icon name="shop" size={16} />
              入驻商家管理
            </button>
          ) : null
        }
      />
      <PlatformStatCardsGrid statCards={vm.statCards} onNavigate={onNavigate} />
      <div
        className={
          vm.showMoney ? "dashboard-grid" : "dashboard-grid dashboard-grid-single"
        }
      >
        {vm.showMoney && (
          <Panel
            title="交易额与订单趋势"
            action={
              <div className="segmented">
                <button
                  type="button"
                  className={windowValue === "7d" ? "selected" : ""}
                  onClick={() => onWindowChange?.("7d")}
                >
                  近 7 天
                </button>
                <button
                  type="button"
                  className={windowValue === "30d" ? "selected" : ""}
                  disabled={!onWindowChange}
                  onClick={() => onWindowChange?.("30d")}
                >
                  近 30 天
                </button>
              </div>
            }
          >
            <div className="chart-summary">
              <div>
                <span>成交额</span>
                <strong>{money(vm.paidAmount)}</strong>
                <em>{vm.paidOrdersCount ?? 0} 笔成交</em>
              </div>
              <div>
                <span>已退款金额</span>
                <strong>{formatMoneyFromCents(vm.refundedCents)}</strong>
                <em>{windowValue === "30d" ? "近 30 天汇总" : "近 7 天汇总"}</em>
              </div>
            </div>
            <PlatformComboChart
              className="platform-combo-chart"
              series={series}
              windowValue={windowValue}
            />
          </Panel>
        )}
        <PlatformTodoPanel
          todoHeaderAction={vm.todoHeaderAction}
          todoItems={vm.todoItems}
          onNavigate={onNavigate}
        />
      </div>
      <div className="dashboard-grid bottom-grid">
        <Panel
          title="最新订单"
          action={
            vm.canOrdersSection ? (
              <button
                className="link-button"
                onClick={() => onNavigate("orders")}
              >
                全部订单 <Icon name="arrow" size={14} />
              </button>
            ) : null
          }
        >
          {vm.canOrdersSection ? (
            <OrderMiniTable orders={orders.slice(0, 5)} products={products} />
          ) : (
            <div className="empty-inline">当前岗位暂无订单明细查看权限</div>
          )}
        </Panel>
        <PlatformCatalogPanel
          catalogPanel={vm.catalogPanel}
          onNavigate={onNavigate}
        />
      </div>
    </div>
  );
}
