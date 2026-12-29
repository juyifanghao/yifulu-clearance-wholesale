import { Button, Card, Space, Tag } from "antd";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import { CopyId } from "../../../components/primitives";
import { formatMoneyFromCents, formatMoneyYuan } from "../../../domain/money";
import type { Order } from "../../../types";

export interface ShippingFreightPendingPanelProps {
  freightPendingOrders: Order[];
  hasMoreOrders: boolean;
  canQuoteFreight: boolean;
  onOpenDetail: (orderId: string) => void;
}

export function ShippingFreightPendingPanel({
  freightPendingOrders,
  hasMoreOrders,
  canQuoteFreight,
  onOpenDetail,
}: ShippingFreightPendingPanelProps) {
  if (freightPendingOrders.length === 0) {
    return null;
  }

  return (
    <Card
      size="small"
      className="border-brand-merchant-border bg-brand-merchant-soft/30 shadow-card"
      data-testid="merchant-freight-quote-panel"
      title={
        <Space size={8}>
          <span>大宗协商运费待核价订单</span>
          <Tag color="warning" className="m-0">
            {freightPendingOrders.length}
            {hasMoreOrders ? "+" : ""} 单
          </Tag>
        </Space>
      }
    >
      <div className="divide-y divide-line">
        {freightPendingOrders.map((ord) => (
          <div
            key={ord.id}
            className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <CopyId id={ord.id} />
                <ConsoleStatusTag domain="order" code={ord.state} />
                <span className="text-dense font-medium text-ink-primary">
                  {ord.buyer}
                </span>
              </div>
              <div className="text-dense text-ink-secondary">
                {ord.item} · 货款{" "}
                {typeof ord.goodsCents === "number"
                  ? formatMoneyFromCents(ord.goodsCents)
                  : formatMoneyYuan(ord.amount)}
                {ord.state === "AWAITING_FREIGHT_CONFIRM" &&
                typeof ord.freightCents === "number"
                  ? ` · 已报运费 ${formatMoneyFromCents(ord.freightCents)}`
                  : ""}
              </div>
              {ord.freightNote && (
                <div className="text-caption text-ink-muted">
                  条款/说明：{ord.freightNote}
                </div>
              )}
            </div>
            <Button
              size="small"
              type={canQuoteFreight ? "primary" : "default"}
              onClick={() => onOpenDetail(ord.id)}
            >
              {!canQuoteFreight
                ? "查看详情"
                : ord.state === "AWAITING_FREIGHT_CONFIRM"
                  ? "调整核定运费"
                  : "录入核定运费"}
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
}
