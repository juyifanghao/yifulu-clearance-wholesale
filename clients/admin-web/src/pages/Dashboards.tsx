import { useMemo } from "react";
import { ArrowRightOutlined, ShopOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Empty, Segmented, Statistic } from "antd";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  canSeeSection,
  type AccessContext,
} from "../domain/accessControl";
import { formatMoneyFromCents } from "../domain/money";
import {
  buildPlatformDashboardViewModel,
  type PlatformDashboardWindow,
} from "../domain/platformDashboardModel";
import { isForbiddenQueryError } from "../queries/financeQueries";
import { usePlatformProductsQuery } from "../queries/platform/platformCatalogQueries";
import { usePlatformDashboardSummaryQuery } from "../queries/platform/platformDashboardQueries";
import { usePlatformOrdersQuery } from "../queries/platform/platformOrdersQueries";
import { flattenInfinitePages } from "../queries/supplierQueries";
import type {
  AfterSalesItem,
  DashboardSummary,
  Merchant,
  Order,
  PlatformSection,
  Product,
} from "../types";
import { money } from "../utils/format";
import { dashboardSales } from "./dashboardSales";
import { OrderMiniTable } from "./dashboards/OrderMiniTable";
import { PlatformComboChart } from "./dashboards/PlatformComboChart";
import {
  PlatformCatalogPanel,
  PlatformStatCardsGrid,
  PlatformTodoPanel,
} from "./dashboards/PlatformDashboardPanels";

export { OrderMiniTable };

export interface PlatformDashboardProps {
  products?: Product[];
  orders?: Order[];
  merchants?: Merchant[];
  afterSales?: AfterSalesItem[];
  summary?: DashboardSummary | null;
  liveUserId?: string;
  access?: AccessContext;
  windowValue?: PlatformDashboardWindow;
  onWindowChange?: (next: PlatformDashboardWindow) => void;
  onNavigate: (section: PlatformSection) => void;
}

/**
 * 平台经营概览看板（Ant Design v6 Card + Statistic + Segmented + TanStack Query 自主订阅）：
 * 100% 保留 `dashboardSales.ts` 滚动窗口算法与岗位权限诚实裁剪语义。
 */
export function PlatformDashboard({
  products: propProducts,
  orders: propOrders,
  merchants: propMerchants,
  afterSales: propAfterSales,
  summary: propSummary,
  liveUserId,
  access = ANONYMOUS_ACCESS,
  windowValue = "7d",
  onWindowChange,
  onNavigate,
}: PlatformDashboardProps) {
  const canReadDashboard = canReadWorkspaceResource(access, "dashboard");
  const canOrdersSection = canSeeSection("platform", "orders", access);
  const canCatalog =
    canSeeSection("platform", "clearance", access) ||
    canSeeSection("platform", "wholesale", access);
  const canReadInventory = canReadWorkspaceResource(access, "inventory");

  const summaryQuery = usePlatformDashboardSummaryQuery(
    liveUserId,
    windowValue,
    propSummary === undefined && canReadDashboard,
  );
  const ordersQuery = usePlatformOrdersQuery(liveUserId, {
    enabled: propOrders === undefined && canOrdersSection,
  });
  const productsQuery = usePlatformProductsQuery(liveUserId, {
    enabled: propProducts === undefined && canCatalog,
    canReadInventory,
  });

  const summary =
    propSummary !== undefined ? propSummary : (summaryQuery.data ?? null);
  const orders = useMemo(
    () => propOrders ?? flattenInfinitePages(ordersQuery.data?.pages),
    [propOrders, ordersQuery.data?.pages],
  );
  const products = useMemo(
    () => propProducts ?? flattenInfinitePages(productsQuery.data?.pages),
    [propProducts, productsQuery.data?.pages],
  );

  const vm = useMemo(
    () =>
      buildPlatformDashboardViewModel({
        products,
        orders,
        merchants: propMerchants,
        afterSales: propAfterSales,
        summary,
        access,
        windowValue,
      }),
    [
      products,
      orders,
      propMerchants,
      propAfterSales,
      summary,
      access,
      windowValue,
    ],
  );

  const days = windowValue === "30d" ? 30 : 7;
  const series = useMemo(() => dashboardSales(summary, days), [summary, days]);

  const queryError = [
    summaryQuery.error,
    ordersQuery.error,
    productsQuery.error,
  ].find((err) => Boolean(err) && !isForbiddenQueryError(err));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">经营概览</h1>
          <p className="mt-0.5 mb-0 text-dense text-ink-muted">
            实时聚合平台交易趋势、准入提审队列与重点类目分布
          </p>
        </div>
        {vm.canMerchants && (
          <Button
            type="primary"
            icon={<ShopOutlined />}
            onClick={() => onNavigate("merchants")}
          >
            入驻商家管理
          </Button>
        )}
      </div>

      {Boolean(queryError) && (
        <Alert
          type="warning"
          showIcon
          title="部分看板统计读取异常"
          description={
            queryError instanceof Error
              ? queryError.message
              : "请检查网络连接或点击重试"
          }
          action={
            <Button
              size="small"
              onClick={() => {
                if (propSummary === undefined && canReadDashboard) {
                  void summaryQuery.refetch();
                }
                if (propOrders === undefined && canOrdersSection) {
                  void ordersQuery.refetch();
                }
                if (propProducts === undefined && canCatalog) {
                  void productsQuery.refetch();
                }
              }}
            >
              重新加载
            </Button>
          }
        />
      )}

      <PlatformStatCardsGrid statCards={vm.statCards} onNavigate={onNavigate} />

      <div
        className={
          vm.showMoney
            ? "grid grid-cols-1 gap-4 xl:grid-cols-3"
            : "grid grid-cols-1 gap-4"
        }
      >
        {vm.showMoney && (
          <Card
            title="交易额与订单趋势"
            className="border-line shadow-card xl:col-span-2"
            extra={
              <Segmented<"7d" | "30d">
                size="small"
                value={windowValue}
                disabled={!onWindowChange}
                options={[
                  { label: "近 7 天", value: "7d" },
                  { label: "近 30 天", value: "30d" },
                ]}
                onChange={(val) => onWindowChange?.(val)}
              />
            }
          >
            <div className="mb-4 grid grid-cols-1 gap-4 rounded-lg border border-line bg-canvas-subtle p-3.5 sm:grid-cols-2">
              <Statistic
                title={<span className="text-dense text-ink-muted">成交额</span>}
                value={money(vm.paidAmount)}
                suffix={
                  <span className="ml-1.5 text-dense font-normal text-ink-muted">
                    {vm.paidOrdersCount ?? 0} 笔成交
                  </span>
                }
              />
              <Statistic
                title={
                  <span className="text-dense text-ink-muted">已退款金额</span>
                }
                value={formatMoneyFromCents(vm.refundedCents)}
                suffix={
                  <span className="ml-1.5 text-dense font-normal text-ink-muted">
                    {windowValue === "30d" ? "近 30 天汇总" : "近 7 天汇总"}
                  </span>
                }
              />
            </div>
            <PlatformComboChart series={series} windowValue={windowValue} />
          </Card>
        )}

        <PlatformTodoPanel
          todoHeaderAction={vm.todoHeaderAction}
          todoItems={vm.todoItems}
          onNavigate={onNavigate}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card
          title="最新订单"
          className="border-line shadow-card xl:col-span-2"
          extra={
            vm.canOrdersSection ? (
              <Button
                type="link"
                size="small"
                onClick={() => onNavigate("orders")}
              >
                全部订单 <ArrowRightOutlined />
              </Button>
            ) : null
          }
        >
          {vm.canOrdersSection ? (
            <OrderMiniTable
              orders={orders.slice(0, 5)}
              products={products}
              loading={propOrders === undefined && ordersQuery.isPending}
            />
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="当前岗位暂无订单明细查看权限"
            />
          )}
        </Card>

        <PlatformCatalogPanel
          catalogPanel={vm.catalogPanel}
          onNavigate={onNavigate}
        />
      </div>
    </div>
  );
}
