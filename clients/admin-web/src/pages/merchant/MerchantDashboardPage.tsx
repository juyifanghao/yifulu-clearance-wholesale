import { SHANGHAI_TIME_ZONE } from "../../domain/dateTime";
import { centsToYuan } from "../../domain/money";
import { type AccessContext, ANONYMOUS_ACCESS, hasPermission } from "../../domain/accessControl";
import {
  resolveDashboardOrderVisualProduct,
  resolveMerchantStockAlertState,
} from "../../domain/merchantStockAlert";
import {
  getOrderStatusTone,
  isOrderAwaitingShipment,
  isOrderCompleted,
  isOrderInFulfillment,
  isOrderPendingPayment,
  isOrderClosed,
  isOrderToShip,
} from "../../domain/orderModel";
import { useMemo, useState } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import { CopyId, EmptyState, Icon, canSeeSection } from "../../components/ui";
import { dashboardSales } from "../dashboardSales";
import { api } from "../../services/api";
import type {
  AfterSalesItem,
  DashboardSummary,
  Order,
  Product,
  Quote,
  Section,
} from "../../types";
import { price } from "./shared";

type TrendRange = 7 | 30;

const chartPath = (points: Array<{ value: number }>, width = 620, height = 190) => {
  if (points.length === 0)
    return { line: "", area: "", coordinates: [] as Array<{ x: number; y: number }> };
  const max = Math.max(...points.map((point) => point.value), 1);
  const minY = 20;
  const plotHeight = height - 42;
  const step = points.length > 1 ? width / (points.length - 1) : width;
  const coordinates = points.map((point, index) => ({
    x: index * step,
    y: minY + plotHeight - (point.value / max) * plotHeight,
  }));
  const line = coordinates
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`)
    .join(" ");
  return {
    line,
    area: `${line} L${width} ${height - 18} L0 ${height - 18} Z`,
    coordinates,
  };
};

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
}: {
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
  onRefresh?: () => void;
  onNavigate: (section: Section) => void;
}) {
  const [demoRange, setDemoRange] = useState<TrendRange>(7);
  const live = api.isLive();
  const range = live ? (windowValue === "30d" ? 30 : 7) : demoRange;
  const setRange = (days: TrendRange) => live ? onWindowChange?.(days === 30 ? "30d" : "7d") : setDemoRange(days);
  const showMoney = live ? (hasPermission(access, "merchant.order.read")) && summary?.window === windowValue && summary?.paidByDay != null
    : hasPermission(access, "merchant.order.read");
  const [refreshedAt, setRefreshedAt] = useState<string>(() =>
    new Date().toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: SHANGHAI_TIME_ZONE,
    }),
  );
  const canQuotes = canSeeSection("merchant", "quotes", access);
  const canOrders = canSeeSection("merchant", "orders", access);
  const canAfterSales = canSeeSection("merchant", "aftersales", access);
  const canInventory = canSeeSection("merchant", "inventory", access);
  const pendingQuotes = quotes.filter((quote) => quote.status === "待回复");
  const pendingShipments = orders.filter(isOrderAwaitingShipment);
  const pendingAfterSales = afterSales.filter(
    (item) => item.status === "待处理" || item.status === "处理中",
  );
  const pendingQuoteCount = summary
    ? Number(summary.pendingQuotes ?? pendingQuotes.length)
    : pendingQuotes.length;
  const pendingShipmentCount = summary
    ? Number(summary.pendingShipments ?? pendingShipments.length)
    : pendingShipments.length;
  const pendingAfterSalesCount = summary
    ? Number(summary.pendingAfterSales ?? pendingAfterSales.length)
    : pendingAfterSales.length;
  const series = useMemo(() => dashboardSales(summary, range, live ? [] : orders)
    .map(point => ({ label: point.label, value: point.gmv })), [summary, range, live, orders]);
  const todaySales = series[series.length - 1]?.value ?? 0;
  const windowSales = live ? centsToYuan(summary?.paidGmvCents) : series.reduce((sum, point) => sum + point.value, 0);
  const chart = chartPath(series);
  const stockAlert = resolveMerchantStockAlertState({
    live,
    canInventory,
    products,
    summaryLowStockItems: summary?.lowStockItems,
    hasMoreProducts,
    canLoadMoreProducts: Boolean(onLoadMoreProducts),
  });
  const distribution = live ? summary?.ordersByState : undefined;
  const completed = live ? distribution?.COMPLETED ?? 0 : orders.filter(isOrderCompleted).length;
  const active = live ? distribution?.ACTIVE ?? 0 : orders.filter(isOrderInFulfillment).length;
  const pending = live ? distribution?.PENDING_PAYMENT ?? 0 : orders.filter(isOrderPendingPayment).length;
  const cancelled = live ? distribution?.CANCELLED ?? 0 : orders.filter(isOrderClosed).length;
  const distributionTotal = live ? Object.values(distribution ?? {}).reduce((sum, count) => sum + count, 0) : orders.length;
  const other = distributionTotal - completed - active - pending - cancelled;
  const segments = [
    { label: "已完成", value: completed, color: "#31b779", tone: "green", count: completed },
    { label: "发货中", value: active, color: "#3f83f8", tone: "blue", count: active },
    { label: "待买家付款", value: pending, color: "#f4bc32", tone: "yellow", count: pending },
    { label: "已取消", value: cancelled, color: "#a8aeb8", tone: "gray", count: cancelled },
    { label: "其他状态", value: other, color: "#d9dee7", tone: "gray", count: other },
  ];
  const donutArcs = (() => {
    const circumference = 2 * Math.PI * 54;
    let offset = 0;
    return segments
      .filter((segment) => segment.value > 0)
      .map((segment) => {
        const length =
          (segment.value / Math.max(distributionTotal, 1)) * circumference;
        const arc = {
          label: segment.label,
          color: segment.color,
          dashArray: `${length} ${Math.max(0, circumference - length)}`,
          dashOffset: -offset,
        };
        offset += length;
        return arc;
      });
  })();
  const currentDate = new Intl.DateTimeFormat("zh-CN", {
    year: "numeric", month: "long", day: "numeric", timeZone: SHANGHAI_TIME_ZONE,
  }).format(new Date(summary?.generatedAt ?? Date.now()));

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
              onClick={() => {
                setRefreshedAt(
                  new Date().toLocaleTimeString("zh-CN", {
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: SHANGHAI_TIME_ZONE,
                  }),
                );
                onRefresh?.();
              }}
              aria-label="刷新工作台"
            >
              <Icon name="refresh" size={15} />
            </button>
          </p>
        </div>
        <span className="dashboard-date">{currentDate}</span>
      </div>
      {loading ? (
        <DashboardSkeleton />
      ) : (
        <>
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
            {showMoney && <div className="dashboard-sales-card">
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
            </div>}
          </section>
          <div className="dashboard-main-grid">
            {showMoney && <section className="supplier-dashboard-panel sales-trend-panel">
              <div className="dashboard-panel-head">
                <h2>成交额趋势</h2>
                <div className="dashboard-range-toggle">
                  <button
                    type="button"
                    className={range === 7 ? "is-active" : ""}
                    onClick={() => setRange(7)}
                  >
                    近7天
                  </button>
                  <button
                    type="button"
                    className={range === 30 ? "is-active" : ""}
                    onClick={() => setRange(30)}
                  >
                    近30天
                  </button>
                </div>
              </div>
              <div className="dashboard-chart-wrap">
                <div className="chart-y-labels">
                  <span>{Math.ceil(Math.max(...series.map((p) => p.value), 1)).toLocaleString()}</span>
                  <span>{Math.ceil(Math.max(...series.map((p) => p.value), 1) / 2).toLocaleString()}</span>
                  <span>0</span>
                </div>
                <div className="dashboard-line-chart">
                  <svg
                    viewBox="0 0 620 210"
                    preserveAspectRatio="none"
                    role="img"
                    aria-label={`近${range}天成交额趋势`}
                  >
                    <defs>
                      <linearGradient
                        id="supplierRevenueFill"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop offset="0" stopColor="#f26a18" stopOpacity=".2" />
                        <stop offset="1" stopColor="#f26a18" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    {[28, 83, 138, 193].map((y) => (
                      <line
                        key={y}
                        x1="0"
                        x2="620"
                        y1={y}
                        y2={y}
                        stroke="#edf0f5"
                        strokeWidth="1"
                      />
                    ))}
                    <path d={chart.area} fill="url(#supplierRevenueFill)" />
                    <path
                      d={chart.line}
                      fill="none"
                      stroke="#f26a18"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    {chart.coordinates?.slice(-1).map((point) => (
                      <g key={`${point.x}-${point.y}`}>
                        <circle
                          cx={point.x}
                          cy={point.y}
                          r="5"
                          fill="#fff"
                          stroke="#f26a18"
                          strokeWidth="2.5"
                        />
                        <rect
                          x={Math.min(point.x - 54, 532)}
                          y={Math.max(point.y - 36, 4)}
                          width="108"
                          height="25"
                          rx="5"
                          fill="#f26a18"
                        />
                        <text
                          x={Math.min(point.x + 0, 586)}
                          y={Math.max(point.y - 19, 21)}
                          textAnchor="middle"
                          fill="#fff"
                          fontSize="12"
                          fontWeight="700"
                        >
                          {price(series[series.length - 1]?.value ?? 0)}
                        </text>
                      </g>
                    ))}
                  </svg>
                  <div className="chart-x-labels">
                    {series
                      .filter(
                        (_, index) =>
                          range === 7 ||
                          index % 5 === 0 ||
                          index === series.length - 1,
                      )
                      .map((point) => (
                        <span key={point.label}>{point.label}</span>
                      ))}
                  </div>
                </div>
              </div>
            </section>}
            {(!live || distribution) && <section className="supplier-dashboard-panel distribution-panel">
              <div className="dashboard-panel-head">
                <h2>订单状态分布</h2>
              </div>
              <div className="order-distribution">
                <div className="order-donut">
                  <svg
                    className="order-donut-svg"
                    viewBox="0 0 140 140"
                    aria-hidden="true"
                  >
                    <circle
                      cx="70"
                      cy="70"
                      r="54"
                      fill="none"
                      stroke="#edf0f5"
                      strokeWidth="16"
                    />
                    {donutArcs.map((arc) => (
                      <circle
                        key={arc.label}
                        cx="70"
                        cy="70"
                        r="54"
                        fill="none"
                        stroke={arc.color}
                        strokeWidth="16"
                        strokeDasharray={arc.dashArray}
                        strokeDashoffset={arc.dashOffset}
                        transform="rotate(-90 70 70)"
                      />
                    ))}
                  </svg>
                  <div>
                    <span>全部订单</span>
                    <b>{distributionTotal}</b>
                    <small>单</small>
                  </div>
                </div>
                <div className="distribution-legend">
                  {segments.map((segment) => (
                    <div key={segment.label}>
                      <i className={`legend-dot is-${segment.tone}`} />
                      <span>{segment.label}</span>
                      <b>{segment.count} 单</b>
                      <em>
                        {distributionTotal
                          ? `${((segment.count / distributionTotal) * 100).toFixed(
                              1,
                            )}%`
                          : "0%"}
                      </em>
                    </div>
                  ))}
                </div>
              </div>
            </section>}
          </div>
          <div className="dashboard-bottom-grid">
            <section className="supplier-dashboard-panel recent-orders-panel">
              <div className="dashboard-panel-head">
                <h2>最近订单</h2>
                <button
                  type="button"
                  disabled={!canOrders}
                  title={canOrders ? undefined : "当前岗位无订单访问权限"}
                  onClick={() => onNavigate("orders")}
                >
                  全部订单 <Icon name="chevron" size={14} />
                </button>
              </div>
              <div className="dashboard-mini-table">
                <div className="dashboard-mini-head">
                  <span>订单编号</span>
                  <span>商品信息</span>
                  <span>金额</span>
                  <span>状态</span>
                  <span>操作</span>
                </div>
                {orders.slice(0, 5).map((order) => (
                  <div className="dashboard-mini-row" key={order.id}>
                    <span>
                      <CopyId id={order.id} />
                    </span>
                    <span>
                      <MerchantProductVisual
                        product={resolveDashboardOrderVisualProduct(order, products)}
                      />
                      <span>
                        <b>{order.item}</b>
                        <small>{order.buyer}</small>
                      </span>
                    </span>
                    <b>{price(order.amount)}</b>
                    <span>
                      <i
                        className={`supplier-status-pill tone-${getOrderStatusTone(order)}`}
                      >
                        {order.status}
                      </i>
                    </span>
                    <button
                      type="button"
                      disabled={!canOrders}
                      onClick={() => onNavigate("orders")}
                    >
                      {isOrderToShip(order) ? "去发货" : "查看"}
                    </button>
                  </div>
                ))}
                {orders.length === 0 && (
                  <EmptyState
                    title={canOrders ? "暂无订单" : "无订单读取权限"}
                    desc={
                      canOrders
                        ? "订单生成后会展示在这里"
                        : "当前岗位未授权读取订单列表"
                    }
                  />
                )}
              </div>
            </section>
            <section className="supplier-dashboard-panel dashboard-quotes-panel">
              <div className="dashboard-panel-head">
                <h2>
                  待处理询价 <em>({pendingQuoteCount})</em>
                </h2>
                <button
                  type="button"
                  disabled={!canQuotes}
                  title={canQuotes ? undefined : "当前岗位无询盘访问权限"}
                  onClick={() => onNavigate("quotes")}
                >
                  全部询盘 <Icon name="chevron" size={14} />
                </button>
              </div>
              <div className="dashboard-quote-list">
                {pendingQuotes.slice(0, 4).map((quote) => (
                  <button
                    type="button"
                    key={quote.id}
                    disabled={!canQuotes}
                    onClick={() => onNavigate("quotes")}
                  >
                    <span>
                      <b>{quote.product}</b>
                      <small>{quote.buyer}</small>
                    </span>
                    <span>
                      <small>截止</small>
                      <b>{quote.expires}</b>
                    </span>
                    <em>去报价</em>
                  </button>
                ))}
                {pendingQuotes.length === 0 && (
                  <EmptyState
                    title={canQuotes ? "暂无待处理询价" : "无询盘读取权限"}
                    desc={
                      canQuotes
                        ? "新的客户询价会显示在这里"
                        : "当前岗位未授权读取客户询盘"
                    }
                  />
                )}
              </div>
            </section>
            <section className="supplier-dashboard-panel stock-alert-panel">
              <div className="dashboard-panel-head">
                <h2>库存预警 ({stockAlert.headerCount})</h2>
                <button
                  type="button"
                  disabled={!canInventory}
                  title={canInventory ? undefined : "当前岗位无库存访问权限"}
                  onClick={() => onNavigate("inventory")}
                >
                  库存明细 <Icon name="chevron" size={14} />
                </button>
              </div>
              <div className="dashboard-stock-list">
                {stockAlert.items.map((product) => (
                  <button
                    type="button"
                    key={product.id}
                    disabled={!canInventory}
                    onClick={() => onNavigate("inventory")}
                  >
                    <MerchantProductVisual product={product} />
                    <span>
                      <b>{product.title}</b>
                      <small>
                        当前可售{" "}
                        <em>{product.stock.toLocaleString()}</em>{" "}
                        {product.unit ?? "件"}
                      </small>
                    </span>
                    <strong>补货</strong>
                  </button>
                ))}
                {stockAlert.kind === "list" && stockAlert.desc && (
                  <div className="dashboard-stock-more">
                    <small>{stockAlert.desc}</small>
                    {stockAlert.primaryAction === "load_more" && onLoadMoreProducts && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-xs"
                        disabled={loadingMoreProducts}
                        onClick={onLoadMoreProducts}
                      >
                        {loadingMoreProducts ? "正在加载…" : "立即加载更多商品"}
                      </button>
                    )}
                  </div>
                )}
                {stockAlert.kind !== "list" && stockAlert.primaryAction === null && (
                  <EmptyState title={stockAlert.title} desc={stockAlert.desc} />
                )}
                {stockAlert.kind !== "list" && stockAlert.primaryAction !== null && (
                  <div className="empty-state">
                    <div className="empty-illustration">
                      <Icon name="box" size={28} strokeWidth={1.5} />
                    </div>
                    <b>{stockAlert.title}</b>
                    <span>{stockAlert.desc}</span>
                    {stockAlert.primaryAction === "load_more" && onLoadMoreProducts ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-xs"
                        disabled={loadingMoreProducts}
                        onClick={onLoadMoreProducts}
                      >
                        {loadingMoreProducts ? "正在加载…" : "立即加载更多商品"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-secondary btn-xs"
                        onClick={() => onNavigate("inventory")}
                      >
                        前往库存明细
                      </button>
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function ActionStat({
  title,
  value,
  suffix,
  tone,
  icon,
  action,
  disabled = false,
  disabledHint,
  onClick,
}: {
  title: string;
  value: number;
  suffix: string;
  tone: "orange" | "blue" | "purple";
  icon: string;
  action: string;
  disabled?: boolean;
  disabledHint?: string;
  onClick: () => void;
}) {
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

function DashboardSkeleton() {
  return (
    <div className="dashboard-skeleton" aria-label="工作台数据加载中">
      <div className="dashboard-skeleton-stats">
        {Array.from({ length: 4 }, (_, index) => (
          <span key={index} />
        ))}
      </div>
      <div className="dashboard-skeleton-main">
        <span />
        <span />
      </div>
      <div className="dashboard-skeleton-bottom">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}
