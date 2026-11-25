import { useEffect, useMemo, useState } from "react";
import { api } from "../services/api";
import type {
  AfterSalesItem,
  DashboardSummary,
  Merchant,
  Order,
  PlatformSection,
  Product,
  Quote,
  Section,
} from "../types";
import { ProductThumb } from "../components/ProductThumb";
import {
  CopyId,
  EmptyState,
  Icon,
  PageTitle,
  Panel,
  StatCard,
  StatusBadge,
  canSeeSection,
  compactMoney,
  formatCategory,
  money,
} from "../components/ui";

const sameDay = (left: Date, right: Date) =>
  left.getFullYear() === right.getFullYear() &&
  left.getMonth() === right.getMonth() &&
  left.getDate() === right.getDate();

const parseOrderDate = (value: string) => {
  const normalized = value.replace(" ", "T");
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

interface DailyBucket {
  label: string;
  gmv: number;
  count: number;
}

const isPaidOrder = (order: Order): boolean =>
  order.paymentState
    ? order.paymentState === "PAID"
    : order.status !== "待付款" && order.status !== "已关闭";

const buildPlatformSeries = (orders: Order[], days: number): DailyBucket[] => {
  const today = new Date();
  const buckets = Array.from({ length: days }, (_, idx) => {
    const d = new Date(today);
    d.setHours(0, 0, 0, 0);
    d.setDate(today.getDate() - (days - idx - 1));
    return {
      date: d,
      label: `${String(d.getMonth() + 1).padStart(2, "0")}/${String(
        d.getDate(),
      ).padStart(2, "0")}`,
      gmv: 0,
      count: 0,
    };
  });
  for (const order of orders) {
    if (!isPaidOrder(order)) continue;
    const dt = parseOrderDate(order.createdAt);
    if (!dt) continue;
    const hit = buckets.find((b) => sameDay(b.date, dt));
    if (hit) {
      hit.gmv += order.amount;
      hit.count += 1;
    }
  }
  return buckets.map(({ label, gmv, count }) => ({ label, gmv, count }));
};

function PlatformComboChart({
  series,
}: {
  series: DailyBucket[];
}) {
  const width = 660;
  const height = 186;
  const plotTop = 24;
  const plotBottom = 158;
  const plotHeight = plotBottom - plotTop;
  const maxGmv = Math.max(...series.map((s) => s.gmv), 1);
  const count = Math.max(series.length, 1);
  const slotWidth = width / count;
  const barWidth = Math.min(28, Math.max(8, slotWidth * 0.42));

  const coords = series.map((item, idx) => {
    const cx = slotWidth * idx + slotWidth / 2;
    const barH = item.gmv > 0 ? Math.max(8, (item.gmv / maxGmv) * plotHeight) : 3;
    const y = plotBottom - barH;
    return { cx, y, barH, item };
  });

  const linePath = coords
    .map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.cx.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ");

  const labelIndices =
    series.length <= 7
      ? series.map((_, i) => i)
      : series
          .map((_, i) => i)
          .filter((i) => i % 5 === 0 || i === series.length - 1);

  return (
    <div className="platform-combo-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="成交金额与订单趋势图"
      >
        <defs>
          <linearGradient id="platBarGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3b82f6" stopOpacity="0.88" />
            <stop offset="1" stopColor="#93c5fd" stopOpacity="0.38" />
          </linearGradient>
        </defs>
        {[plotTop, plotTop + plotHeight / 2, plotBottom].map((gy) => (
          <line
            key={gy}
            x1="0"
            x2={width}
            y1={gy}
            y2={gy}
            stroke="#eef2f7"
            strokeWidth="1"
          />
        ))}
        {coords.map(({ cx, y, barH, item }) => (
          <g key={item.label}>
            <rect
              x={cx - barWidth / 2}
              y={y}
              width={barWidth}
              height={barH}
              rx="4"
              fill={item.gmv > 0 ? "url(#platBarGrad)" : "#edf2f7"}
            />
            {item.gmv > 0 && series.length <= 7 && (
              <text
                x={cx}
                y={Math.max(14, y - 7)}
                textAnchor="middle"
                fill="#1e3a8a"
                fontSize="10.5"
                fontWeight="700"
              >
                {compactMoney(item.gmv)}
              </text>
            )}
          </g>
        ))}
        {coords.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke="#1d4ed8"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {coords.map(({ cx, y, item }) =>
          item.count > 0 ? (
            <circle
              key={`dot-${item.label}`}
              cx={cx}
              cy={y}
              r="3.6"
              fill="#ffffff"
              stroke="#1d4ed8"
              strokeWidth="2.2"
            />
          ) : null,
        )}
      </svg>
      <div className="chart-labels">
        {labelIndices.map((idx) => (
          <span key={series[idx].label}>
            {series[idx].label}
            {series.length <= 7 && series[idx].count > 0
              ? ` (${series[idx].count}单)`
              : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

export function PlatformDashboard({
  products,
  orders,
  merchants,
  afterSales,
  summary,
  permissions,
  windowValue = "7d",
  onWindowChange,
  onNavigate,
}: {
  products: Product[];
  orders: Order[];
  merchants: Merchant[];
  afterSales: AfterSalesItem[];
  summary?: DashboardSummary | null;
  permissions?: string[];
  windowValue?: "7d" | "30d";
  onWindowChange?: (next: "7d" | "30d") => void;
  onNavigate: (section: PlatformSection) => void;
}) {
  const canMerchants = canSeeSection("platform", "merchants", permissions);
  const canClearance = canSeeSection("platform", "clearance", permissions);
  const canProducts = canSeeSection("platform", "products", permissions);
  const canOrders = canSeeSection("platform", "orders", permissions);
  const canAfterSales = canSeeSection("platform", "aftersales", permissions);
  const canFinance = canSeeSection("platform", "finance", permissions);

  const pendingMerchantsCount = summary
    ? Number(summary.pendingMerchantReviews ?? 0)
    : merchants.filter((item) => item.status === "PENDING").length;
  const pendingProductsCount = summary
    ? Number(summary.pendingListingReviews ?? 0)
    : products.filter((item) => item.status === "PENDING_REVIEW").length;
  const paidOrders = orders.filter(isPaidOrder);
  const paidOrdersCount = summary
    ? Number(summary.paidOrders ?? 0)
    : paidOrders.length;
  const paidAmount = summary
    ? Number(summary.paidGmvCents ?? 0) / 100
    : paidOrders.reduce((sum, item) => sum + item.amount, 0);
  const clearanceCount = summary
    ? Number(summary.publishedClearanceListings ?? 0) +
      Number(summary.pendingClearanceReviews ?? 0)
    : products.filter((item) => item.mode === "clearance").length;
  const wholesaleCount = summary
    ? Number(summary.publishedWholesaleListings ?? 0) +
      Number(summary.pendingWholesaleReviews ?? 0)
    : products.filter((item) => item.mode === "wholesale").length;
  const disputedAfterSales = summary
    ? Number(summary.disputedAfterSales ?? 0)
    : afterSales.filter((item) => item.status === "平台介入").length;
  const payableOrders = canOrders
    ? orders.filter((item) => item.status === "待付款").length
    : Math.max(0, Number(summary?.ordersCreated ?? 0) - paidOrdersCount);

  const days = windowValue === "30d" ? 30 : 7;
  const series = useMemo(
    () => buildPlatformSeries(orders, days),
    [orders, days],
  );

  const categoryBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { label: string; clearance: number; wholesale: number; total: number }
    >();
    for (const p of products) {
      const label = formatCategory(p.category);
      const prev = map.get(label) ?? {
        label,
        clearance: 0,
        wholesale: 0,
        total: 0,
      };
      if (p.mode === "clearance") prev.clearance += 1;
      else prev.wholesale += 1;
      prev.total += 1;
      map.set(label, prev);
    }
    return Array.from(map.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);
  }, [products]);

  const maxCatTotal = Math.max(
    1,
    ...categoryBreakdown.map((item) => item.total),
  );

  return (
    <div className="dashboard-page">
      <PageTitle
        title="经营概览"
        action={
          canMerchants ? (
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
      <div className="stat-grid">
        <StatCard
          label={windowValue === "30d" ? "近 30 天成交额" : "近 7 天成交额"}
          value={money(paidAmount)}
          delta={`${paidOrdersCount} 笔已付订单`}
          icon="chart"
          tone="blue"
          disabled={!canOrders}
          title={canOrders ? undefined : "当前角色无订单访问权限"}
          onClick={canOrders ? () => onNavigate("orders") : undefined}
        />
        <StatCard
          label="已支付订单"
          value={String(paidOrdersCount)}
          delta={`在售商品 ${clearanceCount + wholesaleCount} 款`}
          icon="clipboard"
          tone="purple"
          disabled={!canOrders}
          title={canOrders ? undefined : "当前角色无订单访问权限"}
          onClick={canOrders ? () => onNavigate("orders") : undefined}
        />
        <StatCard
          label="待审核商家"
          value={String(pendingMerchantsCount)}
          delta={`营业中商家 ${merchants.filter((m) => m.status === "ACTIVE").length} 家`}
          icon="shop"
          tone="orange"
          disabled={!canMerchants}
          title={canMerchants ? undefined : "当前角色无商家审核权限"}
          onClick={canMerchants ? () => onNavigate("merchants") : undefined}
        />
        <StatCard
          label="待审核商品"
          value={String(pendingProductsCount)}
          delta={`清仓 ${clearanceCount} · 批发 ${wholesaleCount}`}
          icon="box"
          tone="green"
          disabled={!canClearance}
          title={canClearance ? undefined : "当前角色无商品审核权限"}
          onClick={canClearance ? () => onNavigate("clearance") : undefined}
        />
      </div>
      <div className="dashboard-grid">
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
              <strong>{money(paidAmount)}</strong>
              <em>{paidOrdersCount} 笔成交</em>
            </div>
            <div>
              <span>已退款金额</span>
              <strong>{money(Number(summary?.refundedCents ?? 0) / 100)}</strong>
              <em>{windowValue === "30d" ? "近 30 天汇总" : "近 7 天汇总"}</em>
            </div>
          </div>
          <PlatformComboChart series={series} />
        </Panel>
        <Panel
          title="待办工作"
          action={
            <button
              className="link-button"
              disabled={!canMerchants}
              title={canMerchants ? undefined : "当前角色无商家审核权限"}
              onClick={() => onNavigate("merchants")}
            >
              进入审核台 <Icon name="arrow" size={14} />
            </button>
          }
        >
          <div className="todo-list">
            <button
              disabled={!canMerchants}
              title={canMerchants ? undefined : "当前角色无商家审核权限"}
              onClick={() => onNavigate("merchants")}
            >
              <span className="todo-icon todo-orange">
                <Icon name="shop" size={17} />
              </span>
              <span>
                <b>商家入驻审核</b>
                <small>
                  {pendingMerchantsCount > 0
                    ? `${pendingMerchantsCount} 家新申请待核准`
                    : "全部入驻申请已处理"}
                </small>
              </span>
              <strong>{pendingMerchantsCount}</strong>
              <Icon name="chevron" size={15} />
            </button>
            <button
              disabled={!canClearance}
              title={canClearance ? undefined : "当前角色无商品审核权限"}
              onClick={() => onNavigate("clearance")}
            >
              <span className="todo-icon todo-blue">
                <Icon name="box" size={17} />
              </span>
              <span>
                <b>商品上架审核</b>
                <small>
                  {pendingProductsCount > 0
                    ? `${pendingProductsCount} 款商品待上架审核`
                    : "全部提审商品已审核"}
                </small>
              </span>
              <strong>{pendingProductsCount}</strong>
              <Icon name="chevron" size={15} />
            </button>
            <button
              disabled={!canAfterSales}
              title={canAfterSales ? undefined : "当前角色无售后裁决权限"}
              onClick={() => onNavigate("aftersales")}
            >
              <span className="todo-icon todo-red">
                <Icon name="shield" size={17} />
              </span>
              <span>
                <b>争议售后裁决</b>
                <small>
                  {disputedAfterSales > 0
                    ? `${disputedAfterSales} 笔纠纷申请平台介入`
                    : "当前无争议纠纷案件"}
                </small>
              </span>
              <strong>{disputedAfterSales}</strong>
              <Icon name="chevron" size={15} />
            </button>
            <button
              disabled={!canFinance && !canOrders}
              title={
                canFinance || canOrders
                  ? undefined
                  : "当前角色无财务与订单访问权限"
              }
              onClick={() => onNavigate(canFinance ? "finance" : "orders")}
            >
              <span className="todo-icon todo-green">
                <Icon name={canFinance ? "coins" : "truck"} size={17} />
              </span>
              <span>
                <b>{canFinance ? "收款与退款处理" : "待付款订单跟进"}</b>
                <small>
                  {payableOrders > 0
                    ? `${payableOrders} 笔订单待付款确认`
                    : "无待核验银行转账"}
                </small>
              </span>
              <strong>{payableOrders}</strong>
              <Icon name="chevron" size={15} />
            </button>
          </div>
        </Panel>
      </div>
      <div className="dashboard-grid bottom-grid">
        <Panel
          title="最新成交订单"
          action={
            <button
              className="link-button"
              disabled={!canOrders}
              title={canOrders ? undefined : "当前角色无订单访问权限"}
              onClick={() => onNavigate("orders")}
            >
              全部订单 <Icon name="arrow" size={14} />
            </button>
          }
        >
          {canOrders ? (
            <OrderMiniTable orders={orders.slice(0, 5)} products={products} />
          ) : (
            <div className="empty-inline">当前岗位暂无订单明细查看权限</div>
          )}
        </Panel>
        <Panel
          title="双板块与热门类目分布"
          action={
            <button
              className="link-button"
              disabled={!canProducts}
              title={canProducts ? undefined : "当前角色无商品访问权限"}
              onClick={() => onNavigate("products")}
            >
              管理类目与商品 <Icon name="arrow" size={14} />
            </button>
          }
        >
          <div className="board-split-pills">
            <div className="board-pill is-clearance">
              <span>企业清仓</span>
              <b>{clearanceCount} 款</b>
            </div>
            <div className="board-pill is-wholesale">
              <span>批发市场</span>
              <b>{wholesaleCount} 款</b>
            </div>
            <div className="board-pill is-pending">
              <span>待审商品</span>
              <b>{pendingProductsCount} 款</b>
            </div>
          </div>
          {categoryBreakdown.length > 0 ? (
            <div className="mini-bars">
              {categoryBreakdown.map((cat) => (
                <div className="bar-row" key={cat.label}>
                  <span>{cat.label}</span>
                  <progress
                    className="mini-progress"
                    value={cat.total}
                    max={maxCatTotal}
                  />
                  <b>{cat.total} 款</b>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-inline">商品上架后将自动统计类目分布</div>
          )}
        </Panel>
      </div>
    </div>
  );
}

export function MerchantDashboard({
  products,
  orders,
  quotes,
  afterSales,
  merchantId = "m-001",
  merchantName = "华东商用设备仓",
  onNavigate,
}: {
  products: Product[];
  orders: Order[];
  quotes: Quote[];
  afterSales: AfterSalesItem[];
  merchantId?: string;
  merchantName?: string;
  onNavigate: (section: Section) => void;
}) {
  const merchantProducts = products.filter(
    (item) => item.merchantId === merchantId,
  );
  const merchantOrders = orders.filter(
    (item) => item.merchant === merchantName,
  );
  const pendingQuotes = quotes.filter((item) => item.status === "待回复");
  const paidOrders = merchantOrders.filter(isPaidOrder);
  const paidAmount = paidOrders.reduce((sum, item) => sum + item.amount, 0);
  const pendingShipments = merchantOrders.filter(
    (item) => item.status === "待发货",
  ).length;
  const lowStock = merchantProducts.filter(
    (item) => !item.stockRestricted && item.stock < 10,
  ).length;
  const pendingAfterSales = afterSales.filter(
    (item) => item.status === "待处理" || item.status === "处理中",
  ).length;
  return (
    <div className="dashboard-page">
      <PageTitle
        title={`欢迎回来，${merchantName}`}
        action={
          <button
            className="btn btn-primary"
            onClick={() => onNavigate("clearance")}
          >
            <Icon name="plus" size={16} />
            发布商品
          </button>
        }
      />
      <div className="stat-grid">
        <StatCard
          label="成交额"
          value={money(paidAmount)}
          icon="chart"
          tone="blue"
          onClick={() => onNavigate("orders")}
        />
        <StatCard
          label="支付订单"
          value={String(paidOrders.length)}
          icon="clipboard"
          tone="purple"
          onClick={() => onNavigate("orders")}
        />
        <StatCard
          label="待发货"
          value={String(pendingShipments)}
          icon="truck"
          tone="orange"
          onClick={() => onNavigate("orders")}
        />
        <StatCard
          label="库存预警"
          value={String(lowStock)}
          icon="box"
          tone="red"
          onClick={() => onNavigate("inventory")}
        />
      </div>
      <div className="dashboard-grid">
        <Panel title="待办事项">
          <div className="todo-list">
            <button onClick={() => onNavigate("orders")}>
              <span className="todo-icon todo-orange">
                <Icon name="truck" size={17} />
              </span>
              <span>
                <b>待发货订单</b>
                <small>{pendingShipments} 笔订单等待发货</small>
              </span>
              <strong>{pendingShipments}</strong>
              <Icon name="chevron" size={15} />
            </button>
            <button onClick={() => onNavigate("quotes")}>
              <span className="todo-icon todo-blue">
                <Icon name="clipboard" size={17} />
              </span>
              <span>
                <b>询价待回复</b>
                <small>{pendingQuotes.length} 个买家等待报价</small>
              </span>
              <strong>{pendingQuotes.length}</strong>
              <Icon name="chevron" size={15} />
            </button>
            <button onClick={() => onNavigate("aftersales")}>
              <span className="todo-icon todo-red">
                <Icon name="shield" size={17} />
              </span>
              <span>
                <b>售后待处理</b>
                <small>{pendingAfterSales} 笔售后待处理</small>
              </span>
              <strong>{pendingAfterSales}</strong>
              <Icon name="chevron" size={15} />
            </button>
          </div>
        </Panel>
        <Panel title="商品表现">
          <div className="product-performance">
            {merchantProducts.slice(0, 4).map((product) => (
              <div className="performance-row" key={product.id}>
                <div className="product-cell">
                  <ProductThumb product={product} />
                  <span>{product.title}</span>
                </div>
                <b>{product.sold}</b>
                <strong>{compactMoney(product.sold * product.price)}</strong>
              </div>
            ))}
            {merchantProducts.length === 0 && (
              <EmptyState title="暂无商品" desc="发布商品后可在此查看销量" />
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}

const resolveOrderThumbProduct = (
  order: Order,
  products: Product[],
): Product => {
  const firstLine = order.lines?.[0];
  const matched = products.find(
    (p) =>
      (firstLine?.listingId && p.listingId === firstLine.listingId) ||
      (firstLine?.stockId && p.id === firstLine.stockId) ||
      (firstLine?.title && p.title === firstLine.title),
  );
  if (matched) {
    return order.imageUrl && !matched.imageUrl
      ? { ...matched, imageUrl: order.imageUrl }
      : matched;
  }
  return {
    id: order.id,
    title: firstLine?.title ?? order.item,
    mode: order.mode,
    status: "PUBLISHED",
    merchantId: order.merchantId ?? "",
    merchantName: order.merchant,
    category: "GENERAL",
    price: order.amount,
    stock: 1,
    sold: 0,
    updatedAt: order.createdAt,
    cover: (firstLine?.title ?? order.item).slice(0, 1) || "品",
    accent: order.mode === "wholesale" ? "blue" : "orange",
    imageUrl: order.imageUrl,
  };
};

export function OrderMiniTable({
  orders,
  products = [],
}: {
  orders: Order[];
  products?: Product[];
}) {
  const [lazyThumbs, setLazyThumbs] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!api.isLive() || orders.length === 0) return;
    let cancelled = false;
    for (const order of orders.slice(0, 5)) {
      if (!order.evidenceId || order.imageUrl) continue;
      const firstLine = order.lines?.[0];
      const matched = products.find(
        (p) =>
          (firstLine?.listingId && p.listingId === firstLine.listingId) ||
          (firstLine?.stockId && p.id === firstLine.stockId) ||
          (firstLine?.title && p.title === firstLine.title),
      );
      if (matched?.imageUrl) continue;
      if (lazyThumbs[order.id]) continue;
      void api
        .fetchOrderMediaObjectUrl(order.id, order.evidenceId)
        .then((url) => {
          if (!cancelled && url) {
            setLazyThumbs((prev) => ({ ...prev, [order.id]: url }));
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [orders, products, lazyThumbs]);

  return (
    <div className="mini-order-table">
      <div className="table-head">
        <span>商品与单号</span>
        <span>收货客户</span>
        <span>金额</span>
        <span>状态</span>
      </div>
      {orders.map((order) => {
        const orderWithLazy = lazyThumbs[order.id]
          ? { ...order, imageUrl: order.imageUrl ?? lazyThumbs[order.id] }
          : order;
        const thumbProduct = resolveOrderThumbProduct(orderWithLazy, products);
        return (
          <div className="table-row" key={order.id}>
            <span className="mini-order-product">
              <ProductThumb product={thumbProduct} />
              <span>
                <b>{order.lines?.[0]?.title ?? order.item}</b>
                <CopyId id={order.id} />
              </span>
            </span>
            <span className="mini-order-buyer">{order.buyer}</span>
            <strong>{money(order.amount)}</strong>
            <StatusBadge status={order.status} />
          </div>
        );
      })}
      {orders.length === 0 && (
        <div className="empty-inline">暂无成交订单记录</div>
      )}
    </div>
  );
}
