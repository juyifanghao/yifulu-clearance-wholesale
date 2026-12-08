import { type AccessContext, ANONYMOUS_ACCESS } from "../../domain/accessControl";
import { Icon } from "../../components/ui";
import type {
  AfterSalesItem,
  DashboardSummary,
  Order,
  Product,
  Quote,
  Section,
} from "../../types";
import { DashboardSkeleton } from "./dashboard/DashboardSkeleton";
import { MerchantDashboardBottomPanels } from "./dashboard/MerchantDashboardBottomPanels";
import { MerchantDashboardChartCard } from "./dashboard/MerchantDashboardChartCard";
import { MerchantDashboardTodoAndKpi } from "./dashboard/MerchantDashboardTodoAndKpi";
import { useMerchantDashboardData } from "./dashboard/useMerchantDashboardData";

export interface MerchantDashboardPageProps {
  products: Product[];
  orders: Order[];
  quotes: Quote[];
  afterSales: AfterSalesItem[];
  summary?: DashboardSummary | null;
  access?: AccessContext;
  userName?: string;
  merchantName?: string;
  loading?: boolean;
  hasMoreProducts?: boolean;
  loadingMoreProducts?: boolean;
  onLoadMoreProducts?: () => void;
  windowValue?: "7d" | "30d";
  onWindowChange?: (next: "7d" | "30d") => void;
  onRefresh?: () => Promise<void> | void;
  onNavigate: (section: Section) => void;
}

/** 商家工作台经营总览瘦入口协调组件。 */
export function MerchantDashboardPage({
  products,
  orders,
  quotes,
  afterSales,
  summary,
  access = ANONYMOUS_ACCESS,
  userName,
  merchantName,
  loading = false,
  hasMoreProducts = false,
  loadingMoreProducts = false,
  onLoadMoreProducts,
  windowValue,
  onWindowChange,
  onRefresh,
  onNavigate,
}: MerchantDashboardPageProps) {
  const {
    range,
    setRange,
    refreshedAt,
    handleRefresh,
    viewModel,
  } = useMerchantDashboardData({
    products,
    orders,
    quotes,
    afterSales,
    summary,
    access,
    merchantName,
    hasMoreProducts,
    onLoadMoreProducts,
    windowValue,
    onWindowChange,
    onRefresh,
  });

  return (
    <div className="supplier-dashboard-page">
      <div className="supplier-dashboard-heading">
        <div>
          <h1>工作台总览</h1>
          <p>
            欢迎回来，{merchantName || userName || "商家伙伴"}
            <i />
            更新于 {refreshedAt}
            <button
              type="button"
              className="dashboard-refresh"
              onClick={handleRefresh}
              aria-label="刷新工作台"
            >
              <Icon name="refresh" size={15} />
            </button>
          </p>
        </div>
        <span className="dashboard-date">{viewModel.currentDate}</span>
      </div>
      {loading ? (
        <DashboardSkeleton />
      ) : (
        <>
          <MerchantDashboardTodoAndKpi
            pendingQuoteCount={viewModel.pendingQuoteCount}
            pendingShipmentCount={viewModel.pendingShipmentCount}
            pendingAfterSalesCount={viewModel.pendingAfterSalesCount}
            canQuotes={viewModel.canQuotes}
            canOrders={viewModel.canOrders}
            canAfterSales={viewModel.canAfterSales}
            showMoney={viewModel.showMoney}
            todaySales={viewModel.todaySales}
            windowSales={viewModel.windowSales}
            range={range}
            onNavigate={onNavigate}
          />
          <MerchantDashboardChartCard
            showMoney={viewModel.showMoney}
            range={range}
            onRangeChange={setRange}
            series={viewModel.series}
            xAxisLabels={viewModel.xAxisLabels}
            yAxisMaxLabel={viewModel.yAxisMaxLabel}
            yAxisMidLabel={viewModel.yAxisMidLabel}
            chart={viewModel.chart}
            distribution={viewModel.distribution}
          />
          <MerchantDashboardBottomPanels
            products={products}
            orders={orders}
            pendingQuotes={viewModel.pendingQuotes}
            pendingQuoteCount={viewModel.pendingQuoteCount}
            stockAlert={viewModel.stockAlert}
            canOrders={viewModel.canOrders}
            canQuotes={viewModel.canQuotes}
            canInventory={viewModel.canInventory}
            loadingMoreProducts={loadingMoreProducts}
            onLoadMoreProducts={onLoadMoreProducts}
            onNavigate={onNavigate}
          />
        </>
      )}
    </div>
  );
}
