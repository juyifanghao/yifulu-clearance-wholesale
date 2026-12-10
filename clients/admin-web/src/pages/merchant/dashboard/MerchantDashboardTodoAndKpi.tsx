import { ArrowRightOutlined } from "@ant-design/icons";
import { Button, Card, Col, Row, Statistic, Tag } from "antd";
import { Icon } from "../../../components/primitives";
import { formatMoneyYuan } from "../../../domain/money";
import type { Section } from "../../../types";
import type { TrendRange } from "./merchantDashboardModel";

const TONE_ICON_BOX: Readonly<Record<"orange" | "blue" | "purple", string>> = {
  orange: "bg-brand-merchant-soft text-brand-merchant",
  blue: "bg-brand-platform-soft text-brand-platform",
  purple: "bg-indigo-50 text-status-purple",
};

interface ActionStatProps {
  title: string;
  value: number;
  suffix: string;
  tone: "orange" | "blue" | "purple";
  icon: string;
  action: string;
  colSpanXl: number;
  disabled?: boolean;
  disabledHint?: string;
  onClick: () => void;
}

/** 单个快捷待办 KPI 卡片（Ant Design v6 Card + Statistic）。 */
export function ActionStat({
  title,
  value,
  suffix,
  tone,
  icon,
  action,
  colSpanXl,
  disabled = false,
  disabledHint,
  onClick,
}: ActionStatProps) {
  return (
    <Col xs={24} sm={12} xl={colSpanXl}>
      <Card
        size="small"
        className="h-full border-line shadow-card"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${TONE_ICON_BOX[tone]}`}
            >
              <Icon name={icon} size={22} />
            </span>
            <Statistic
              title={
                <span className="text-dense font-medium text-ink-muted">
                  {title}
                </span>
              }
              value={value}
              suffix={
                <span className="text-dense font-normal text-ink-muted">
                  {suffix}
                </span>
              }
            />
          </div>
          <Button
            type="primary"
            size="small"
            disabled={disabled}
            title={disabled ? disabledHint : undefined}
            onClick={onClick}
          >
            {action} <ArrowRightOutlined className="text-2xs" />
          </Button>
        </div>
      </Card>
    </Col>
  );
}

export interface MerchantDashboardTodoAndKpiProps {
  pendingQuoteCount: number;
  pendingShipmentCount: number;
  pendingAfterSalesCount: number;
  canQuotes: boolean;
  canOrders: boolean;
  canAfterSales: boolean;
  showMoney: boolean;
  todaySales: number;
  windowSales: number;
  range: TrendRange;
  onNavigate: (section: Section) => void;
}

/** 商家经营看板顶部待办统计与今日成交额卡片区。 */
export function MerchantDashboardTodoAndKpi({
  pendingQuoteCount,
  pendingShipmentCount,
  pendingAfterSalesCount,
  canQuotes,
  canOrders,
  canAfterSales,
  showMoney,
  todaySales,
  windowSales,
  range,
  onNavigate,
}: MerchantDashboardTodoAndKpiProps) {
  const colSpanXl = showMoney ? 6 : 8;

  return (
    <Row gutter={[16, 16]}>
      <ActionStat
        title="待报价"
        value={pendingQuoteCount}
        suffix="单"
        tone="orange"
        icon="inquiry"
        action="去报价"
        colSpanXl={colSpanXl}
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
        colSpanXl={colSpanXl}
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
        colSpanXl={colSpanXl}
        disabled={!canAfterSales}
        disabledHint="当前岗位无售后服务权限"
        onClick={() => onNavigate("aftersales")}
      />
      {showMoney && (
        <Col xs={24} sm={12} xl={6}>
          <Card size="small" className="h-full border-line shadow-card">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-3 min-w-0">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-status-success-soft text-status-success">
                  <Icon name="coins" size={22} />
                </span>
                <Statistic
                  title={
                    <span className="text-dense font-medium text-ink-muted">
                      今日成交额
                    </span>
                  }
                  value={formatMoneyYuan(todaySales)}
                />
              </div>
              <Tag color="orange" variant="filled" className="m-0 font-medium">
                {range === 7 ? "近 7 天" : "近 30 天"}{" "}
                {formatMoneyYuan(windowSales)}
              </Tag>
            </div>
          </Card>
        </Col>
      )}
    </Row>
  );
}
