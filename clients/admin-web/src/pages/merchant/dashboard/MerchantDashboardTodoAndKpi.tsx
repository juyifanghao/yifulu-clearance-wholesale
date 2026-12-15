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
  value: number | null;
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
  const displayPlaceholder = disabled || value === null;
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
              value={displayPlaceholder ? "—" : value}
              suffix={
                displayPlaceholder ? undefined : (
                  <span className="text-dense font-normal text-ink-muted">
                    {suffix}
                  </span>
                )
              }
            />
          </div>
          <Button
            type="primary"
            size="small"
            disabled={disabled}
            title={disabled ? disabledHint : undefined}
            className={disabled ? "!cursor-not-allowed" : undefined}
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
  pendingQuoteCount: number | null;
  pendingAppointmentCount?: number | null;
  pendingShipmentCount: number | null;
  pendingFreightQuoteCount?: number | null;
  pendingFreightConfirmCount?: number | null;
  pendingAfterSalesCount: number | null;
  clearanceEnabled?: boolean;
  canQuotes: boolean;
  canAppointments?: boolean;
  canOrders: boolean;
  canShipOrders?: boolean;
  canAfterSales: boolean;
  showMoney: boolean;
  todaySales: number;
  windowSales: number;
  range: TrendRange;
  onNavigate: (
    section: Section,
    navIntent?: {
      inquiryScene?: "quotes" | "appointments";
      appointmentTab?: string;
    },
  ) => void;
}

/** 商家经营看板顶部待办统计与今日成交额卡片区。 */
export function MerchantDashboardTodoAndKpi({
  pendingQuoteCount,
  pendingAppointmentCount = null,
  pendingShipmentCount,
  pendingFreightQuoteCount = null,
  pendingFreightConfirmCount = null,
  pendingAfterSalesCount,
  clearanceEnabled = true,
  canQuotes,
  canAppointments = false,
  canOrders,
  canShipOrders = true,
  canAfterSales,
  showMoney,
  todaySales,
  windowSales,
  range,
  onNavigate,
}: MerchantDashboardTodoAndKpiProps) {
  const cardCount = (clearanceEnabled ? 3 : 2) + (showMoney ? 1 : 0);
  const colSpanXl = Math.floor(24 / cardCount);
  const showFreightQuoteReminder =
    canOrders &&
    pendingFreightQuoteCount !== null &&
    pendingFreightQuoteCount > 0;
  const showAppointmentReminder =
    clearanceEnabled &&
    canAppointments &&
    pendingAppointmentCount !== null &&
    pendingAppointmentCount > 0;
  const appointmentTarget: Section = "quotes";

  return (
    <div className="space-y-3">
      <Row gutter={[16, 16]}>
        {clearanceEnabled && (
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
        )}
        <ActionStat
          title="待发货"
          value={pendingShipmentCount}
          suffix="单"
          tone="blue"
          icon="truck"
          action={canShipOrders ? "去发货" : "查看"}
          colSpanXl={colSpanXl}
          disabled={!canOrders}
          disabledHint="当前岗位无订单访问权限"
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
          <Col xs={24} sm={12} xl={colSpanXl}>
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

      {showFreightQuoteReminder && (
        <div
          data-testid="merchant-freight-quote-reminder"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-status-warning-soft px-3.5 py-2.5 text-dense"
        >
          <div className="flex flex-wrap items-center gap-2 text-ink-primary">
            <Tag color="warning" variant="filled" className="m-0 font-medium">
              待核定运费
            </Tag>
            <span>
              当前有 <strong>{pendingFreightQuoteCount}</strong>{" "}
              笔协商运费订单等待核定运费，请及时录入运费以免超时释放锁库库存
              {pendingFreightConfirmCount != null &&
              pendingFreightConfirmCount > 0
                ? `（另有 ${pendingFreightConfirmCount} 笔待买家确认运费）`
                : ""}
            </span>
          </div>
          <Button
            type="link"
            size="small"
            className="h-auto p-0 font-medium"
            onClick={() => onNavigate("orders")}
          >
            前往核定运费 <ArrowRightOutlined className="text-2xs" />
          </Button>
        </div>
      )}

      {showAppointmentReminder && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand-merchant-border bg-brand-merchant-soft px-3.5 py-2.5 text-dense">
          <div className="flex items-center gap-2 text-ink-primary">
            <Tag color="orange" variant="filled" className="m-0 font-medium">
              实地看货预约
            </Tag>
            <span>
              当前有 <strong>{pendingAppointmentCount}</strong> 条待确认看货预约，请及时回复采购商安排接待
            </span>
          </div>
          <Button
            type="link"
            size="small"
            className="h-auto p-0 font-medium"
            onClick={() =>
              onNavigate(appointmentTarget, {
                inquiryScene: "appointments",
                appointmentTab: "REQUESTED",
              })
            }
          >
            前往处理看货预约 <ArrowRightOutlined className="text-2xs" />
          </Button>
        </div>
      )}
    </div>
  );
}
