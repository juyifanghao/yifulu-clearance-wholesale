import { Card, Col, Row, Segmented, Tag } from "antd";
import { formatMoneyYuan } from "../../../domain/money";
import {
  CHART_CAPSULE_WIDTH,
  CHART_GRID_Y,
  CHART_VIEWBOX_HEIGHT,
  CHART_VIEWBOX_WIDTH,
  MERCHANT_CHART_COLORS,
  computeChartCapsuleCoords,
  type ChartPathResult,
  type OrderDistributionViewModel,
  type SalesSeriesPoint,
  type TrendRange,
} from "./merchantDashboardModel";

const TONE_TAG_COLOR: Readonly<
  Record<"green" | "blue" | "yellow" | "gray", "success" | "processing" | "warning" | "default">
> = {
  green: "success",
  blue: "processing",
  yellow: "warning",
  gray: "default",
};

export interface MerchantDashboardChartCardProps {
  showMoney: boolean;
  range: TrendRange;
  transitioning?: boolean;
  onRangeChange: (days: TrendRange) => void;
  series: SalesSeriesPoint[];
  xAxisLabels: string[];
  yAxisMaxLabel: string;
  yAxisMidLabel: string;
  chart: ChartPathResult;
  distribution: OrderDistributionViewModel;
}

/** 商家经营看板主图表区域：包含成交额趋势折线图与订单状态环形分布图（Ant Design v6 Card + Segmented + Row/Col）。 */
export function MerchantDashboardChartCard({
  showMoney,
  range,
  transitioning = false,
  onRangeChange,
  series,
  xAxisLabels,
  yAxisMaxLabel,
  yAxisMidLabel,
  chart,
  distribution,
}: MerchantDashboardChartCardProps) {
  if (!showMoney && !distribution.visible) {
    return null;
  }

  return (
    <Row gutter={[16, 16]}>
      {showMoney && (
        <Col xs={24} xl={distribution.visible ? 16 : 24}>
          <Card
            title="成交额趋势"
            className="h-full border-line shadow-card"
            extra={
              <div className="flex items-center gap-2">
                {transitioning && (
                  <Tag color="processing" variant="filled" className="m-0 text-2xs">
                    更新中…
                  </Tag>
                )}
                <Segmented<TrendRange>
                  size="small"
                  value={range}
                  options={[
                    { label: "近 7 天", value: 7 },
                    { label: "近 30 天", value: 30 },
                  ]}
                  onChange={(val) => onRangeChange(val)}
                />
              </div>
            }
          >
            <div
              className={`flex gap-3 transition-opacity ${transitioning ? "opacity-70" : ""}`.trim()}
            >
              <div className="flex flex-col justify-between py-2 text-right text-caption text-ink-muted">
                <span>{yAxisMaxLabel}</span>
                <span>{yAxisMidLabel}</span>
                <span>0</span>
              </div>
              <div className="min-w-0 flex-1">
                <svg
                  viewBox={`0 0 ${CHART_VIEWBOX_WIDTH} ${CHART_VIEWBOX_HEIGHT}`}
                  preserveAspectRatio="none"
                  className="h-52 w-full"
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
                        stopOpacity=".22"
                      />
                      <stop
                        offset="1"
                        stopColor={MERCHANT_CHART_COLORS.revenueAccent}
                        stopOpacity="0"
                      />
                    </linearGradient>
                  </defs>
                  {CHART_GRID_Y.map((y) => (
                    <line
                      key={y}
                      x1="0"
                      x2={CHART_VIEWBOX_WIDTH}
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
                  {chart.coordinates?.slice(-1).map((point) => {
                    const capsule = computeChartCapsuleCoords(point);
                    return (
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
                          x={capsule.rectX}
                          y={capsule.rectY}
                          width={CHART_CAPSULE_WIDTH}
                          height="25"
                          rx="5"
                          fill={MERCHANT_CHART_COLORS.revenueAccent}
                        />
                        <text
                          x={capsule.textX}
                          y={capsule.textY}
                          textAnchor="middle"
                          fill={MERCHANT_CHART_COLORS.surfaceWhite}
                          fontSize="12"
                          fontWeight="700"
                        >
                          {formatMoneyYuan(series[series.length - 1]?.value ?? 0)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
                <div className="mt-2 flex items-center justify-between text-caption text-ink-muted">
                  {xAxisLabels.map((label) => (
                    <span key={label}>{label}</span>
                  ))}
                </div>
              </div>
            </div>
          </Card>
        </Col>
      )}

      {distribution.visible && (
        <Col xs={24} xl={showMoney ? 8 : 24}>
          <Card title="订单状态分布" className="h-full border-line shadow-card">
            <div className="flex flex-col items-center gap-4 sm:flex-row xl:flex-col">
              <div className="relative flex h-36 w-36 shrink-0 items-center justify-center">
                <svg
                  className="h-full w-full"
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
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-caption text-ink-muted">全部订单</span>
                  <strong className="text-lg font-bold text-ink-primary">
                    {distribution.total}
                  </strong>
                  <span className="text-2xs text-ink-muted">单</span>
                </div>
              </div>

              <div className="w-full flex-1 space-y-2">
                {distribution.segments.map((segment) => (
                  <div
                    key={segment.label}
                    className="flex items-center justify-between gap-2 text-dense"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: segment.color }}
                      />
                      <span className="text-ink-secondary">{segment.label}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <strong className="font-semibold text-ink-primary">
                        {segment.count} 单
                      </strong>
                      <Tag
                        color={TONE_TAG_COLOR[segment.tone]}
                        variant="filled"
                        className="m-0 min-w-12 text-center text-caption"
                      >
                        {distribution.total
                          ? `${((segment.count / distribution.total) * 100).toFixed(1)}%`
                          : "0%"}
                      </Tag>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </Card>
        </Col>
      )}
    </Row>
  );
}
