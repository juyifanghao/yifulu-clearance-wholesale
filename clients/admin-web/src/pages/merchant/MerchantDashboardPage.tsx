import { useMemo, useState } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import { CopyId, EmptyState, Icon, canSeeSection } from "../../components/ui";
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

const sameDay = (left: Date, right: Date) =>
  left.getFullYear() === right.getFullYear() &&
  left.getMonth() === right.getMonth() &&
  left.getDate() === right.getDate();

const parseOrderDate = (value: string) => {
  const normalized = value.replace(" ", "T");
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const dailySeries = (orders: Order[], days: number) => {
  const today = new Date();
  const points = Array.from({ length: days }, (_, index) => {
    const date = new Date(today);
    date.setHours(0, 0, 0, 0);
    date.setDate(today.getDate() - (days - index - 1));
    return {
      date,
      label: `${String(date.getMonth() + 1).padStart(2, "0")}-${String(
        date.getDate(),
      ).padStart(2, "0")}`,
      value: 0,
    };
  });
  orders.forEach((order) => {
    const created = parseOrderDate(order.createdAt);
    if (!created) return;
    const point = points.find((item) => sameDay(item.date, created));
    if (point) point.value += order.amount;
  });
  return points;
};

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
  permissions,
  userName,
  merchantName,
  loading = false,
  onRefresh,
  onNavigate,
}: {
  products: Product[];
  orders: Order[];
  quotes: Quote[];
  afterSales: AfterSalesItem[];
  summary?: DashboardSummary | null;
  permissions?: string[];
  userName?: string;
  merchantName?: string;
  loading?: boolean;
  onRefresh?: () => void;
  onNavigate: (section: Section) => void;
}) {
  const [range, setRange] = useState<TrendRange>(7);
  const [refreshedAt, setRefreshedAt] = useState<string>(() =>
    new Date().toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    }),
  );
  const canQuotes = canSeeSection("merchant", "quotes", permissions);
  const canOrders = canSeeSection("merchant", "orders", permissions);
  const canAfterSales = canSeeSection("merchant", "aftersales", permissions);
  const canInventory = canSeeSection("merchant", "inventory", permissions);
  const pendingQuotes = quotes.filter((quote) => quote.status === "待回复");
  const pendingShipments = orders.filter(
    (order) => order.status === "待发货" || order.status === "部分发货",
  );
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
  const today = new Date();
  const todaySales = orders
    .filter((order) => {
      const date = parseOrderDate(order.createdAt);
      return date ? sameDay(date, today) : false;
    })
    .reduce((sum, order) => sum + order.amount, 0);
  const windowSales = summary
    ? summary.paidGmvCents / 100
    : orders.reduce((sum, order) => sum + order.amount, 0);
  const series = useMemo(() => dailySeries(orders, range), [orders, range]);
  const chart = chartPath(series);
  const lowStockThreshold = api.isLive() ? 5 : 1000;
  const lowStockProducts = canInventory
    ? products
        .filter((product) => product.stock <= lowStockThreshold)
        .sort((left, right) => left.stock - right.stock)
        .slice(0, 5)
    : [];
  const completed = orders.filter((order) => order.status === "已完成").length;
  const active = orders.filter((order) =>
    ["待发货", "部分发货", "已发货", "配送中", "待收货"].includes(
      order.status,
    ),
  ).length;
  const pending = orders.filter((order) => order.status === "待付款").length;
  const other = Math.max(0, orders.length - completed - active - pending);
  const distributionTotal = orders.length;
  const segments = [
    {
      label: "已完成",
      value: completed,
      color: "#31b779",
      tone: "green",
      count: completed,
    },
    {
      label: "发货中",
      value: active,
      color: "#3f83f8",
      tone: "blue",
      count: active,
    },
    {
      label: "待买家付款",
      value: pending,
      color: "#f4bc32",
      tone: "yellow",
      count: pending,
    },
    {
      label: "其他状态",
      value: other,
      color: "#d9dee7",
      tone: "gray",
      count: other,
    },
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
  const currentDate = `${today.getFullYear()}年${today.getMonth() + 1}月${today.getDate()}日`;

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
          </section>
          <div className="dashboard-main-grid">
            <section className="supplier-dashboard-panel sales-trend-panel">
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
            </section>
            <section className="supplier-dashboard-panel distribution-panel">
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
            </section>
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
                {orders.slice(0, 5).map((order) => {
                  const firstLine = order.lines?.[0];
                  const product = products.find(
                    (item) =>
                      item.id === firstLine?.stockId ||
                      item.id === firstLine?.listingId ||
                      item.listingId === firstLine?.listingId,
                  );
                  const visualProduct: Product = product
                    ? {
                        ...product,
                        imageUrl:
                          order.imageUrl ??
                          firstLine?.imageUrl ??
                          product.imageUrl,
                      }
                    : {
                        id: firstLine?.listingId ?? firstLine?.stockId ?? order.id,
                        title: firstLine?.title ?? order.item,
                        mode: order.mode,
                        category: "日用百货",
                        merchantName: order.merchant,
                        merchantId: order.merchantId ?? "m-001",
                        price: order.amount,
                        stock: 1,
                        sold: 1,
                        updatedAt: order.createdAt,
                        cover: "品",
                        accent: order.mode === "clearance" ? "orange" : "blue",
                        status: "PUBLISHED",
                        imageUrl: order.imageUrl ?? firstLine?.imageUrl,
                      };
                  return (
                    <div className="dashboard-mini-row" key={order.id}>
                      <span>
                        <CopyId id={order.id} />
                      </span>
                      <span>
                        <MerchantProductVisual product={visualProduct} />
                        <span>
                          <b>{order.item}</b>
                          <small>{order.buyer}</small>
                        </span>
                      </span>
                      <b>{price(order.amount)}</b>
                      <span>
                        <i
                          className={`supplier-status-pill ${
                            order.status === "部分发货"
                              ? "tone-blue"
                              : order.status === "待发货"
                                ? "tone-orange"
                                : "tone-green"
                          }`}
                        >
                          {order.status}
                        </i>
                      </span>
                      <button
                        type="button"
                        disabled={!canOrders}
                        onClick={() => onNavigate("orders")}
                      >
                        {order.status === "待发货" ? "去发货" : "查看"}
                      </button>
                    </div>
                  );
                })}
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
                <h2>库存预警 ({lowStockProducts.length})</h2>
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
                {lowStockProducts.map((product) => (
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
                {lowStockProducts.length === 0 && (
                  <EmptyState
                    title={canInventory ? "库存充足" : "无库存读取权限"}
                    desc={
                      canInventory
                        ? "当前没有低于预警线的商品"
                        : "当前岗位未授权读取库存信息"
                    }
                  />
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
