import { SHANGHAI_TIME_ZONE } from "../../../domain/dateTime";
import { centsToYuan } from "../../../domain/money";
import {
  type AccessContext,
  canSeeSection,
  hasAnyPermission,
  hasPermission,
} from "../../../domain/accessControl";
import { isClearanceSceneEnabled } from "../../../domain/navigation";
import {
  resolveMerchantStockAlertState,
  type MerchantStockAlertState,
} from "../../../domain/merchantStockAlert";
import { isOrderMerchantPendingShipment } from "../../../domain/orderModel";
import { dashboardSales } from "../../dashboardSales";
import type {
  AfterSalesItem,
  DashboardSummary,
  MarketScene,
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
  clearanceEnabled: boolean;
  canQuotes: boolean;
  canAppointments: boolean;
  canOrders: boolean;
  canShipOrders: boolean;
  canAfterSales: boolean;
  canInventory: boolean;
  canAdjustInventory: boolean;
  pendingQuotes: Quote[];
  pendingQuoteCount: number | null;
  pendingAppointmentCount: number | null;
  pendingShipmentCount: number | null;
  pendingFreightQuoteCount: number | null;
  pendingFreightConfirmCount: number | null;
  pendingAfterSalesCount: number | null;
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
  enabledScenes?: readonly MarketScene[];
  summaryTransitioning?: boolean;
  range: TrendRange;
  windowValue?: "7d" | "30d";
  hasMoreProducts: boolean;
  canLoadMoreProducts: boolean;
  nowMs?: number;
}

/**
 * 商家经营看板 SVG 图表色板映射（精确色值常量，保证视觉像素零漂移）。
 */
export const MERCHANT_CHART_COLORS = {
  revenueAccent: "#f26a18",
  gridLine: "#edf0f5",
  surfaceWhite: "#ffffff",
  donutTrack: "#edf0f5",
  donutCompleted: "#31b779",
  donutActive: "#3f83f8",
  donutFreightQuote: "#f26a18",
  donutFreightConfirm: "#8b5cf6",
  donutPending: "#f4bc32",
  donutCancelled: "#a8aeb8",
  donutOther: "#d9dee7",
} as const;

const DONUT_RADIUS = 54;

export const CHART_VIEWBOX_WIDTH = 620;
export const CHART_VIEWBOX_HEIGHT = 210;
export const CHART_GRID_Y = [28, 83, 138, 193] as const;
export const CHART_TOP_Y = CHART_GRID_Y[0];
export const CHART_BASELINE_Y = CHART_GRID_Y[CHART_GRID_Y.length - 1];
export const CHART_CAPSULE_WIDTH = 108;

/** 计算折线图 Y 轴递增不重复刻度（全零序列返回 100 / 50 / 0，杜绝 1 / 1 / 0）。 */
export function computeChartYAxisScale(
  points: ReadonlyArray<{ value: number }>,
): { max: number; mid: number; maxLabel: string; midLabel: string } {
  const rawMax = Math.max(0, ...points.map((point) => point.value));
  if (rawMax <= 0) {
    return {
      max: 100,
      mid: 50,
      maxLabel: "100",
      midLabel: "50",
    };
  }
  const ceiled = Math.max(2, Math.ceil(rawMax));
  const evenMax = ceiled % 2 === 0 ? ceiled : ceiled + 1;
  const mid = evenMax / 2;
  return {
    max: evenMax,
    mid,
    maxLabel: evenMax.toLocaleString(),
    midLabel: mid.toLocaleString(),
  };
}

/** 计算末端金额胶囊的 SVG 坐标，严格限制在 620×210 视图内防止右端溢出（#491）。 */
export function computeChartCapsuleCoords(point: ChartCoordinate): {
  rectX: number;
  rectY: number;
  textX: number;
  textY: number;
} {
  const rectX = Math.min(Math.max(point.x - 54, 4), 508);
  const rectY = Math.max(point.y - 36, 4);
  return {
    rectX,
    rectY,
    textX: rectX + CHART_CAPSULE_WIDTH / 2,
    textY: rectY + 17,
  };
}

/** 格式化工作台「待处理询价」卡片的时间与买家副标题（REQUESTED 态展示提交时间而非「截止 —」）。 */
export function formatDashboardQuoteMeta(
  quote: Pick<Quote, "buyer" | "status" | "rawState" | "expires" | "createdAt">,
): string {
  const isRequested =
    quote.rawState === "REQUESTED" || quote.status === "待回复";
  if (!isRequested && quote.expires && quote.expires !== "—") {
    return `${quote.buyer} · 截止 ${quote.expires}`;
  }
  const created = quote.createdAt?.trim();
  if (created && created !== "—" && created !== "近期提交") {
    return `${quote.buyer} · 提交于 ${created}`;
  }
  return `${quote.buyer} · 近期提交`;
}

/** 计算成交额折线图路径、面积闭合路径与坐标点集合（0 基准线与 y=193 网格线严格对齐）。 */
export function chartPath(
  points: ReadonlyArray<{ value: number }>,
  width = CHART_VIEWBOX_WIDTH,
  height = CHART_VIEWBOX_HEIGHT,
  maxValue?: number,
): ChartPathResult {
  if (points.length === 0) {
    return { line: "", area: "", coordinates: [] };
  }
  const max = Math.max(
    maxValue ?? 0,
    ...points.map((point) => point.value),
    1,
  );
  const minY = CHART_TOP_Y;
  const baselineY =
    height === CHART_VIEWBOX_HEIGHT ? CHART_BASELINE_Y : Math.max(minY + 1, height - 17);
  const plotHeight = baselineY - minY;
  const step = points.length > 1 ? width / (points.length - 1) : width;
  const coordinates = points.map((point, index) => ({
    x: index * step,
    y: minY + plotHeight - (point.value / max) * plotHeight,
  }));
  const line = coordinates
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`)
    .join(" ");
  const lastX = coordinates[coordinates.length - 1]?.x ?? width;
  return {
    line,
    area: `${line} L${lastX} ${baselineY} L0 ${baselineY} Z`,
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
  summary: DashboardSummary | null | undefined,
): OrderDistributionViewModel {
  const distribution = summary?.ordersByState;
  const completed = distribution?.COMPLETED ?? 0;
  const active = distribution?.ACTIVE ?? 0;
  const awaitingFreightQuote = distribution?.AWAITING_FREIGHT_QUOTE ?? 0;
  const awaitingFreightConfirm = distribution?.AWAITING_FREIGHT_CONFIRM ?? 0;
  const pending = distribution?.PENDING_PAYMENT ?? 0;
  const cancelled = distribution?.CANCELLED ?? 0;
  const total = Object.values(distribution ?? {}).reduce((sum, count) => sum + count, 0);
  const other = Math.max(
    0,
    total -
      completed -
      active -
      awaitingFreightQuote -
      awaitingFreightConfirm -
      pending -
      cancelled,
  );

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
      label: "待核定运费",
      value: awaitingFreightQuote,
      color: MERCHANT_CHART_COLORS.donutFreightQuote,
      tone: "yellow",
      count: awaitingFreightQuote,
    },
    {
      label: "待确认运费",
      value: awaitingFreightConfirm,
      color: MERCHANT_CHART_COLORS.donutFreightConfirm,
      tone: "blue",
      count: awaitingFreightConfirm,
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
    visible: Boolean(distribution),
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
  enabledScenes,
  summaryTransitioning = false,
  range,
  windowValue,
  hasMoreProducts,
  canLoadMoreProducts,
  nowMs = Date.now(),
}: MerchantDashboardModelInput): MerchantDashboardViewModel {
  const clearanceEnabled = isClearanceSceneEnabled(enabledScenes);
  const showMoney =
    hasPermission(access, "merchant.order.read") &&
    (summary?.window === windowValue || summaryTransitioning) &&
    summary?.paidByDay != null;

  const canQuotes = canSeeSection("merchant", "quotes", access);
  const canAppointments = hasAnyPermission(access, [
    "merchant.quote.read",
    "merchant.quote.reply",
    "merchant.clearance.edit",
  ]);
  const canOrders = canSeeSection("merchant", "orders", access);
  const canShipOrders = hasPermission(access, "merchant.order.ship");
  const canAfterSales = canSeeSection("merchant", "aftersales", access);
  const canInventory = canSeeSection("merchant", "inventory", access);
  const canAdjustInventory = hasPermission(access, "merchant.inventory.adjust");

  const pendingQuotes =
    canQuotes && clearanceEnabled
      ? quotes.filter((quote) => quote.status === "待回复")
      : [];
  const pendingShipments = canOrders
    ? orders.filter(isOrderMerchantPendingShipment)
    : [];
  const pendingAfterSales = canAfterSales
    ? afterSales.filter(
        (item) => item.status === "待处理" || item.status === "处理中",
      )
    : [];

  const pendingQuoteCount: number | null =
    !canQuotes || !clearanceEnabled
      ? null
      : summary?.pendingQuotes != null
        ? Number(summary.pendingQuotes)
        : pendingQuotes.length;
  const pendingAppointmentCount: number | null =
    !canAppointments || !clearanceEnabled
      ? null
      : summary?.pendingAppointments != null
        ? Number(summary.pendingAppointments)
        : null;
  const pendingShipmentCount: number | null = !canOrders
    ? null
    : summary?.pendingShipments != null
      ? Number(summary.pendingShipments)
      : pendingShipments.length;
  const pendingFreightQuoteCount: number | null = !canOrders
    ? null
    : summary?.ordersByState != null
      ? Number(summary.ordersByState.AWAITING_FREIGHT_QUOTE ?? 0)
      : orders.filter((ord) => ord.state === "AWAITING_FREIGHT_QUOTE").length;
  const pendingFreightConfirmCount: number | null = !canOrders
    ? null
    : summary?.ordersByState != null
      ? Number(summary.ordersByState.AWAITING_FREIGHT_CONFIRM ?? 0)
      : orders.filter((ord) => ord.state === "AWAITING_FREIGHT_CONFIRM").length;
  const pendingAfterSalesCount: number | null = !canAfterSales
    ? null
    : summary?.pendingAfterSales != null
      ? Number(summary.pendingAfterSales)
      : pendingAfterSales.length;

  const seriesRange: TrendRange =
    summary?.window === "30d" ? 30 : summary?.window === "7d" ? 7 : range;
  const series: SalesSeriesPoint[] = dashboardSales(
    summary,
    seriesRange,
  ).map((point) => ({ label: point.label, value: point.gmv }));

  const yAxisScale = computeChartYAxisScale(series);
  const todaySales = series[series.length - 1]?.value ?? 0;
  const windowSales = centsToYuan(summary?.paidGmvCents);

  const stockAlert = resolveMerchantStockAlertState({
    canInventory,
    products,
    summaryLowStockItems: summary?.lowStockItems,
    hasMoreProducts,
    canLoadMoreProducts,
    nowMs,
  });

  return {
    showMoney,
    clearanceEnabled,
    canQuotes,
    canAppointments,
    canOrders,
    canShipOrders,
    canAfterSales,
    canInventory,
    canAdjustInventory,
    pendingQuotes,
    pendingQuoteCount,
    pendingAppointmentCount,
    pendingShipmentCount,
    pendingFreightQuoteCount,
    pendingFreightConfirmCount,
    pendingAfterSalesCount,
    series,
    xAxisLabels: selectTrendXAxisLabels(series, seriesRange),
    yAxisMaxLabel: yAxisScale.maxLabel,
    yAxisMidLabel: yAxisScale.midLabel,
    todaySales,
    windowSales,
    chart: chartPath(
      series,
      CHART_VIEWBOX_WIDTH,
      CHART_VIEWBOX_HEIGHT,
      yAxisScale.max,
    ),
    stockAlert,
    distribution: buildOrderDistribution(summary),
    currentDate: formatMerchantDashboardDate(summary?.generatedAt ?? nowMs),
  };
}
