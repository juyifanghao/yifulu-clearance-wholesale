import {
  buildPlatformChartLayout,
  type DailyBucket,
  type PlatformDashboardWindow,
} from "../../domain/platformDashboardModel";
import { compactMoney } from "../../utils/format";

/** 平台经营看板 SVG 复合图色板（全部复用 00-design-tokens.css 原语，像素零漂移）。 */
const PLATFORM_CHART_COLORS = {
  barGradStart: "var(--palette-blue-500)",
  barGradEnd: "var(--palette-blue-93c5fd)",
  gridLine: "var(--palette-blue-eef2f7)",
  emptyBar: "var(--palette-blue-edf2f7)",
  valueLabel: "var(--palette-blue-1e3a8a)",
  trendLine: "var(--palette-blue-700)",
  dotFill: "var(--palette-white)",
} as const;

export interface PlatformComboChartProps {
  series: DailyBucket[];
  windowValue: PlatformDashboardWindow;
  className?: string;
}

/** 平台经营看板 7d / 30d 成交金额柱状图与趋势折线复合 SVG 图表。 */
export function PlatformComboChart({
  series,
  windowValue,
  className,
}: PlatformComboChartProps) {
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
    <div className={["pt-1.5", className].filter(Boolean).join(" ")}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="成交金额与订单趋势图"
        className="block h-40 w-full overflow-visible"
      >
        <defs>
          <linearGradient id="platBarGrad" x1="0" y1="0" x2="0" y2="1">
            <stop
              offset="0"
              stopColor={PLATFORM_CHART_COLORS.barGradStart}
              stopOpacity="0.88"
            />
            <stop
              offset="1"
              stopColor={PLATFORM_CHART_COLORS.barGradEnd}
              stopOpacity="0.38"
            />
          </linearGradient>
        </defs>
        {[plotTop, plotTop + plotHeight / 2, plotBottom].map((gy) => (
          <line
            key={gy}
            x1="0"
            x2={width}
            y1={gy}
            y2={gy}
            stroke={PLATFORM_CHART_COLORS.gridLine}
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
              fill={
                item.gmv > 0
                  ? "url(#platBarGrad)"
                  : PLATFORM_CHART_COLORS.emptyBar
              }
            />
            {item.gmv > 0 && showBarValueLabels && (
              <text
                x={cx}
                y={Math.max(14, y - 7)}
                textAnchor="middle"
                fill={PLATFORM_CHART_COLORS.valueLabel}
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
            stroke={PLATFORM_CHART_COLORS.trendLine}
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
              fill={PLATFORM_CHART_COLORS.dotFill}
              stroke={PLATFORM_CHART_COLORS.trendLine}
              strokeWidth="2.2"
            />
          ) : null,
        )}
      </svg>
      <div
        className={
          isDetailedDaily
            ? "grid grid-flow-col auto-cols-fr gap-0.5 pt-1 text-caption text-ink-muted"
            : "flex items-center justify-between pt-1 text-caption text-ink-muted"
        }
      >
        {labelIndices.map((idx) => {
          const bucket = series[idx];
          if (!bucket) return null;
          return (
            <span
              key={bucket.label}
              className={
                isDetailedDaily
                  ? "flex flex-col items-center text-center leading-tight whitespace-nowrap"
                  : undefined
              }
            >
              <span>{bucket.label}</span>
              {showOrderCountInAxis && bucket.count > 0 ? (
                <small className="text-2xs font-semibold text-ink-muted">
                  ({bucket.count}单)
                </small>
              ) : null}
            </span>
          );
        })}
      </div>
    </div>
  );
}
