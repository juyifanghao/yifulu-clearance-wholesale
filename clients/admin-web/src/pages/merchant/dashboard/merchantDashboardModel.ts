import { SHANGHAI_TIME_ZONE } from "../../../domain/dateTime";
import { centsToYuan } from "../../../domain/money";
import { type AccessContext, hasPermission } from "../../../domain/accessControl";
import {
  resolveMerchantStockAlertState,
  type MerchantStockAlertState,
} from "../../../domain/merchantStockAlert";
import {
  isOrderAwaitingShipment,
  isOrderClosed,
  isOrderCompleted,
  isOrderInFulfillment,
  isOrderPendingPayment,
} from "../../../domain/orderModel";
import { canSeeSection } from "../../../components/ui";
import { dashboardSales } from "../../dashboardSales";
import type {
  AfterSalesItem,
  DashboardSummary,
  Order,
  Product,
  Quote,
} from "../../../types";

export type TrendRange = 7 | 30;

export interface ChartCoordinate {
  x: number;
  y: number;
}

export interface ChartPathResult {
  line: string;
  area: string;
  coordinates: ChartCoordinate[];
}

export interface SalesSeriesPoint {
  label: string;
  value: number;
}

export interface OrderDistributionSegment {
  label: string;
  value: number;
  color: string;
  tone: "green" | "blue" | "yellow" | "gray";
  count: number;
}

export interface DonutArc {
  label: string;
  color: string;
  dashArray: string;
  dashOffset: number;
}

export interface OrderDistributionViewModel {
  visible: boolean;
  total: number;
  segments: OrderDistributionSegment[];
  donutArcs: DonutArc[];
}

export interface MerchantDashboardViewModel {
  showMoney: boolean;
  canQuotes: boolean;
  canOrders: boolean;
  canAfterSales: boolean;
  canInventory: boolean;
  pendingQuotes: Quote[];
  pendingQuoteCount: number;
  pendingShipmentCount: number;
  pendingAfterSalesCount: number;
  series: SalesSeriesPoint[];
  xAxisLabels: string[];
  yAxisMaxLabel: string;
  yAxisMidLabel: string;
  todaySales: number;
  windowSales: number;
  chart: ChartPathResult;
  stockAlert: MerchantStockAlertState;
  distribution: OrderDistributionViewModel;
  currentDate: string;
}

export interface MerchantDashboardModelInput {
  products: Product[];
  orders: Order[];
  quotes: Quote[];
  afterSales: AfterSalesItem[];
  summary?: DashboardSummary | null;
  access: AccessContext;
  live: boolean;
  range: TrendRange;
  windowValue?: "7d" | "30d";
  hasMoreProducts: boolean;
  canLoadMoreProducts: boolean;
  nowMs?: number;
}

/**
 * 商家经营看板 SVG 图表色板映射：
 * - 已有精确对应变量者统一复用 00-design-tokens.css 原语；
 * - 其余 3 处历史 SVG 专色（#f26a18 / #a8aeb8 / #d9dee7）原样保留，保证视觉像素零漂移。
 */
export const MERCHANT_CHART_COLORS = {
  revenueAccent: "#f26a18",
  gridLine: "var(--palette-cool-edf0f5)",
  surfaceWhite: "var(--palette-white)",
  donutTrack: "var(--palette-cool-edf0f5)",
  donutCompleted: "var(--palette-green-31b779)",
  donutActive: "var(--palette-blue-3f83f8)",
  donutPending: "var(--palette-amber-f4bc32)",
  donutCancelled: "#a8aeb8",
  donutOther: "#d9dee7",
} as const;

const DONUT_RADIUS = 54;

/** 计算成交额折线图路径、面积闭合路径与坐标点集合。 */
export function chartPath(
  points: ReadonlyArray<{ value: number }>,
  width = 620,
  height = 190,
): ChartPathResult {
  if (points.length === 0) {
    return { line: "", area: "", coordinates: [] };
  }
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
}

/** 格式化上海时区“时:分”刷新时间戳。 */
export function formatMerchantRefreshTime(now: Date = new Date()): string {
  return now.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: SHANGHAI_TIME_ZONE,
  });
}

/** 格式化上海时区完整年月日展示文本。 */
export function formatMerchantDashboardDate(timestamp: string | number): string {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: SHANGHAI_TIME_ZONE,
  }).format(new Date(timestamp));
}

/** 按时间窗口筛选 X 轴日期刻度标签（7 天全显，30 天每隔 5 天及末日显示）。 */
export function selectTrendXAxisLabels(
  series: readonly SalesSeriesPoint[],
  range: TrendRange,
): string[] {
  return series
    .filter(
      (_, index) =>
        range === 7 || index % 5 === 0 || index === series.length - 1,
    )
    .map((point) => point.label);
}

/** 计算订单状态分布分段数据与 SVG 环形图弧长参数。 */
export function buildOrderDistribution(
  orders: readonly Order[],
  summary: DashboardSummary | null | undefined,
  live: boolean,
): OrderDistributionViewModel {
  const distribution = live ? summary?.ordersByState : undefined;
  const completed = live
    ? (distribution?.COMPLETED ?? 0)
    : orders.filter(isOrderCompleted).length;
  const active = live
    ? (distribution?.ACTIVE ?? 0)
    : orders.filter(isOrderInFulfillment).length;
  const pending = live
    ? (distribution?.PENDING_PAYMENT ?? 0)
    : orders.filter(isOrderPendingPayment).length;
  const cancelled = live
    ? (distribution?.CANCELLED ?? 0)
    : orders.filter(isOrderClosed).length;
  const total = live
    ? Object.values(distribution ?? {}).reduce((sum, count) => sum + count, 0)
    : orders.length;
  const other = total - completed - active - pending - cancelled;

  const segments: OrderDistributionSegment[] = [
    {
      label: "已完成",
      value: completed,
      color: MERCHANT_CHART_COLORS.donutCompleted,
      tone: "green",
      count: completed,
    },
    {
      label: "发货中",
      value: active,
      color: MERCHANT_CHART_COLORS.donutActive,
      tone: "blue",
      count: active,
    },
    {
      label: "待买家付款",
      value: pending,
      color: MERCHANT_CHART_COLORS.donutPending,
      tone: "yellow",
      count: pending,
    },
    {
      label: "已取消",
      value: cancelled,
      color: MERCHANT_CHART_COLORS.donutCancelled,
      tone: "gray",
      count: cancelled,
    },
    {
      label: "其他状态",
      value: other,
      color: MERCHANT_CHART_COLORS.donutOther,
      tone: "gray",
      count: other,
    },
  ];

  const circumference = 2 * Math.PI * DONUT_RADIUS;
  let offset = 0;
  const donutArcs: DonutArc[] = segments
    .filter((segment) => segment.value > 0)
    .map((segment) => {
      const length = (segment.value / Math.max(total, 1)) * circumference;
      const arc: DonutArc = {
        label: segment.label,
        color: segment.color,
        dashArray: `${length} ${Math.max(0, circumference - length)}`,
        dashOffset: offset === 0 ? 0 : -offset,
      };
      offset += length;
      return arc;
    });

  return {
    visible: !live || Boolean(distribution),
    total,
    segments,
    donutArcs,
  };
}

/** 汇总商家工作台总览所需的全部只读视图模型。 */
export function buildMerchantDashboardViewModel({
  products,
  orders,
  quotes,
  afterSales,
  summary,
  access,
  live,
  range,
  windowValue,
  hasMoreProducts,
  canLoadMoreProducts,
  nowMs = Date.now(),
}: MerchantDashboardModelInput): MerchantDashboardViewModel {
  const showMoney = live
    ? hasPermission(access, "merchant.order.read") &&
      summary?.window === windowValue &&
      summary?.paidByDay != null
    : hasPermission(access, "merchant.order.read");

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

  const series: SalesSeriesPoint[] = dashboardSales(
    summary,
    range,
    live ? [] : orders,
  ).map((point) => ({ label: point.label, value: point.gmv }));

  const maxSeriesValue = Math.max(...series.map((point) => point.value), 1);
  const todaySales = series[series.length - 1]?.value ?? 0;
  const windowSales = live
    ? centsToYuan(summary?.paidGmvCents)
    : series.reduce((sum, point) => sum + point.value, 0);

  const stockAlert = resolveMerchantStockAlertState({
    live,
    canInventory,
    products,
    summaryLowStockItems: summary?.lowStockItems,
    hasMoreProducts,
    canLoadMoreProducts,
  });

  return {
    showMoney,
    canQuotes,
    canOrders,
    canAfterSales,
    canInventory,
    pendingQuotes,
    pendingQuoteCount,
    pendingShipmentCount,
    pendingAfterSalesCount,
    series,
    xAxisLabels: selectTrendXAxisLabels(series, range),
    yAxisMaxLabel: Math.ceil(maxSeriesValue).toLocaleString(),
    yAxisMidLabel: Math.ceil(maxSeriesValue / 2).toLocaleString(),
    todaySales,
    windowSales,
    chart: chartPath(series),
    stockAlert,
    distribution: buildOrderDistribution(orders, summary, live),
    currentDate: formatMerchantDashboardDate(summary?.generatedAt ?? nowMs),
  };
}
