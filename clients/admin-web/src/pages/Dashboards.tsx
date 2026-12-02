import { formatMoneyFromCents } from "../domain/money";
import { type AccessContext, ANONYMOUS_ACCESS } from "../domain/accessControl";
import {
  buildPlatformChartLayout,
  buildPlatformDashboardViewModel,
  type DailyBucket,
  type PlatformDashboardWindow,
} from "../domain/platformDashboardModel";
import { useEffect, useMemo, useState } from "react";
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
import { ProductThumb } from "../components/ProductThumb";
import {
  CopyId,
  Icon,
  PageTitle,
  Panel,
  StatCard,
  StatusBadge,
  compactMoney,
  money,
} from "../components/ui";

function PlatformComboChart({
  series,
  windowValue,
}: {
  series: DailyBucket[];
  windowValue: PlatformDashboardWindow;
}) {
  const {
    width,
    height,
    plotTop,
    plotBottom,
    plotHeight,
    barWidth,
    isDetailedDaily,
    showBarValueLabels,
    showOrderCountInAxis,
    coords,
    linePath,
    labelIndices,
  } = buildPlatformChartLayout(series, windowValue);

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
            {item.gmv > 0 && showBarValueLabels && (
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
      <div className={isDetailedDaily ? "chart-labels is-daily" : "chart-labels"}>
        {labelIndices.map((idx) => {
          const bucket = series[idx];
          return (
            <span
              key={bucket.label}
              className={isDetailedDaily ? "chart-label-item" : undefined}
            >
              <span>{bucket.label}</span>
              {showOrderCountInAxis && bucket.count > 0 ? (
                <small className="chart-label-count">({bucket.count}单)</small>
              ) : null}
            </span>
          );
        })}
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
  access = ANONYMOUS_ACCESS,
  windowValue = "7d",
  onWindowChange,
  onNavigate,
}: {
  products: Product[];
  orders: Order[];
  merchants: Merchant[];
  afterSales: AfterSalesItem[];
  summary?: DashboardSummary | null;
  access?: AccessContext;
  windowValue?: PlatformDashboardWindow;
  onWindowChange?: (next: PlatformDashboardWindow) => void;
  onNavigate: (section: PlatformSection) => void;
}) {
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
  const statGridClass =
    vm.statCards.length >= 1 && vm.statCards.length <= 3
      ? `stat-grid stat-grid-cols-${vm.statCards.length}`
      : "stat-grid";
  const todoHeaderAction = vm.todoHeaderAction;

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
      {vm.statCards.length > 0 && (
        <div className={statGridClass}>
          {vm.statCards.map((card) => {
            const target = card.targetSection;
            return (
              <StatCard
                key={card.key}
                label={card.label}
                value={card.value}
                delta={card.delta}
                icon={card.icon}
                tone={card.tone}
                disabled={card.disabled}
                title={card.title}
                onClick={target ? () => onNavigate(target) : undefined}
              />
            );
          })}
        </div>
      )}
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
            <PlatformComboChart series={series} windowValue={windowValue} />
          </Panel>
        )}
        <Panel
          title="待办工作"
          action={
            todoHeaderAction ? (
              <button
                className="link-button"
                onClick={() => onNavigate(todoHeaderAction.section)}
              >
                {todoHeaderAction.label} <Icon name="arrow" size={14} />
              </button>
            ) : null
          }
        >
          {vm.todoItems.length > 0 ? (
            <div className="todo-list">
              {vm.todoItems.map((item) => (
                <button
                  key={item.key}
                  onClick={() => onNavigate(item.targetSection)}
                >
                  <span className={`todo-icon ${item.tone}`}>
                    <Icon name={item.icon} size={17} />
                  </span>
                  <span>
                    <b>{item.title}</b>
                    <small>{item.subtitle}</small>
                  </span>
                  <strong>{item.countLabel}</strong>
                  <Icon name="chevron" size={15} />
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-inline">当前岗位暂无待办审核事项</div>
          )}
        </Panel>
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
        <Panel
          title="双板块与热门类目分布"
          action={
            vm.catalogPanel.canNavigateProducts ? (
              <button
                className="link-button"
                onClick={() => onNavigate("products")}
              >
                管理类目与商品 <Icon name="arrow" size={14} />
              </button>
            ) : null
          }
        >
          {vm.catalogPanel.authorized ? (
            <>
              {vm.catalogPanel.pills.length > 0 && (
                <div className="board-split-pills">
                  {vm.catalogPanel.pills.map((pill) => (
                    <div
                      key={pill.key}
                      className={`board-pill ${pill.className}`}
                    >
                      <span>{pill.label}</span>
                      <b>{pill.count} 款</b>
                    </div>
                  ))}
                </div>
              )}
              {vm.catalogPanel.categories.length > 0 ? (
                <div className="mini-bars">
                  {vm.catalogPanel.categories.map((cat) => (
                    <div className="bar-row" key={cat.label}>
                      <span>{cat.label}</span>
                      <progress
                        className="mini-progress"
                        value={cat.total}
                        max={vm.catalogPanel.maxCategoryTotal}
                      />
                      <b>{cat.total} 款</b>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-inline">
                  {vm.catalogPanel.emptyCategoriesMessage}
                </div>
              )}
            </>
          ) : (
            <div className="empty-inline">
              {vm.catalogPanel.unauthorizedMessage}
            </div>
          )}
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
