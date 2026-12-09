import { DownloadOutlined } from "@ant-design/icons";
import { Button, Card, Statistic } from "antd";
import { money } from "../../../utils/format";
import type { OrdersSummary } from "./ordersPageModel";

export interface OrdersToolbarSectionProps {
  isPlatform: boolean;
  visibleCount: number;
  summary: OrdersSummary;
  onExportCsv: () => void;
}

/** 订单页顶部标题与 KPI 汇总卡片（Ant Design v6 Card + Statistic） */
export function OrdersToolbarSection({
  isPlatform,
  visibleCount,
  summary,
  onExportCsv,
}: OrdersToolbarSectionProps) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">
            {isPlatform ? "订单监管" : "交易订单"}
          </h1>
          <p className="mt-0.5 mb-0 text-dense text-ink-muted">
            全链路跟踪清仓与批发订单支付状态、商家发货进度与交付异常
          </p>
        </div>
        <Button
          icon={<DownloadOutlined />}
          disabled={visibleCount === 0}
          title={visibleCount === 0 ? "当前没有可导出的订单" : undefined}
          onClick={onExportCsv}
        >
          导出 CSV
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <Card size="small" className="border-line shadow-card">
          <Statistic title="订单总数" value={summary.totalCount} />
        </Card>
        <Card size="small" className="border-line shadow-card">
          <Statistic title="待商家发货" value={summary.pendingShipments} />
        </Card>
        <Card size="small" className="border-line shadow-card">
          <Statistic title="已关闭 / 异常" value={summary.closedOrException} />
        </Card>
        <Card size="small" className="border-line shadow-card">
          <Statistic title="已付成交额" value={money(summary.paidAmount)} />
        </Card>
      </div>
    </div>
  );
}
