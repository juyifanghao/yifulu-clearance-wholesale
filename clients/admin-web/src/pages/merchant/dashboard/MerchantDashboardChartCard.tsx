import { price } from "../shared";
import {
  MERCHANT_CHART_COLORS,
  type ChartPathResult,
  type OrderDistributionViewModel,
  type SalesSeriesPoint,
  type TrendRange,
} from "./merchantDashboardModel";

export interface MerchantDashboardChartCardProps {
  showMoney: boolean;
  range: TrendRange;
  onRangeChange: (days: TrendRange) => void;
  series: SalesSeriesPoint[];
  xAxisLabels: string[];
  yAxisMaxLabel: string;
  yAxisMidLabel: string;
  chart: ChartPathResult;
  distribution: OrderDistributionViewModel;
}

/** 商家经营看板主图表区域：包含成交额趋势折线图与订单状态环形分布图。 */
export function MerchantDashboardChartCard({
  showMoney,
  range,
  onRangeChange,
  series,
  xAxisLabels,
  yAxisMaxLabel,
  yAxisMidLabel,
  chart,
  distribution,
}: MerchantDashboardChartCardProps) {
  return (
    <div className="dashboard-main-grid">
      {showMoney && (
        <section className="supplier-dashboard-panel sales-trend-panel">
          <div className="dashboard-panel-head">
            <h2>成交额趋势</h2>
            <div className="dashboard-range-toggle">
              <button
                type="button"
                className={range === 7 ? "is-active" : ""}
                onClick={() => onRangeChange(7)}
              >
                近7天
              </button>
              <button
                type="button"
                className={range === 30 ? "is-active" : ""}
                onClick={() => onRangeChange(30)}
              >
                近30天
              </button>
            </div>
          </div>
          <div className="dashboard-chart-wrap">
            <div className="chart-y-labels">
              <span>{yAxisMaxLabel}</span>
              <span>{yAxisMidLabel}</span>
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
                    <stop
                      offset="0"
                      stopColor={MERCHANT_CHART_COLORS.revenueAccent}
                      stopOpacity=".2"
                    />
                    <stop
                      offset="1"
                      stopColor={MERCHANT_CHART_COLORS.revenueAccent}
                      stopOpacity="0"
                    />
                  </linearGradient>
                </defs>
                {[28, 83, 138, 193].map((y) => (
                  <line
                    key={y}
                    x1="0"
                    x2="620"
                    y1={y}
                    y2={y}
                    stroke={MERCHANT_CHART_COLORS.gridLine}
                    strokeWidth="1"
                  />
                ))}
                <path d={chart.area} fill="url(#supplierRevenueFill)" />
                <path
                  d={chart.line}
                  fill="none"
                  stroke={MERCHANT_CHART_COLORS.revenueAccent}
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
                      fill={MERCHANT_CHART_COLORS.surfaceWhite}
                      stroke={MERCHANT_CHART_COLORS.revenueAccent}
                      strokeWidth="2.5"
                    />
                    <rect
                      x={Math.min(point.x - 54, 532)}
                      y={Math.max(point.y - 36, 4)}
                      width="108"
                      height="25"
                      rx="5"
                      fill={MERCHANT_CHART_COLORS.revenueAccent}
                    />
                    <text
                      x={Math.min(point.x + 0, 586)}
                      y={Math.max(point.y - 19, 21)}
                      textAnchor="middle"
                      fill={MERCHANT_CHART_COLORS.surfaceWhite}
                      fontSize="12"
                      fontWeight="700"
                    >
                      {price(series[series.length - 1]?.value ?? 0)}
                    </text>
                  </g>
                ))}
              </svg>
              <div className="chart-x-labels">
                {xAxisLabels.map((label) => (
                  <span key={label}>{label}</span>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}
      {distribution.visible && (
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
                  stroke={MERCHANT_CHART_COLORS.donutTrack}
                  strokeWidth="16"
                />
                {distribution.donutArcs.map((arc) => (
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
                <b>{distribution.total}</b>
                <small>单</small>
              </div>
            </div>
            <div className="distribution-legend">
              {distribution.segments.map((segment) => (
                <div key={segment.label}>
                  <i className={`legend-dot is-${segment.tone}`} />
                  <span>{segment.label}</span>
                  <b>{segment.count} 单</b>
                  <em>
                    {distribution.total
                      ? `${((segment.count / distribution.total) * 100).toFixed(1)}%`
                      : "0%"}
                  </em>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
