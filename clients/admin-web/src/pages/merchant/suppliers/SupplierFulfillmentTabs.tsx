import { Button, Empty, Table, Tag, type TableProps } from "antd";
import { CopyId } from "../../../components/primitives";
import { formatMoneyFromCents } from "../../../domain/money";
import { dispatchQuantity } from "../../../queries/merchantQueries";
import type {
  FulfillmentDispatchItem,
  SupplierReconciliationReport,
} from "../../../types";
import { formatBuyerContact } from "../../../utils/format";
import {
  dispatchStateText,
  dispatchTone,
  parseTrackingSummaryEntries,
} from "./supplierHelpers";

const DISPATCH_TONE_COLOR: Readonly<
  Record<string, "warning" | "processing" | "success" | "error" | "default">
> = {
  orange: "warning",
  blue: "processing",
  green: "success",
  red: "error",
  gray: "default",
};

export interface SupplierDispatchesTabProps {
  dispatches: ReadonlyArray<FulfillmentDispatchItem>;
  totalLoadedCount: number;
  supplierNames: ReadonlyMap<string, string>;
  hasMore: boolean;
  loading?: boolean;
  loadingMore: boolean;
  onLoadMore: () => Promise<void> | void;
}

export function SupplierDispatchesTab({
  dispatches,
  totalLoadedCount,
  supplierNames,
  hasMore,
  loading = false,
  loadingMore,
  onLoadMore,
}: SupplierDispatchesTabProps) {
  const columns: TableProps<FulfillmentDispatchItem>["columns"] = [
    {
      title: "派单 / 关联订单",
      key: "id",
      render: (_, d) => (
        <div className="space-y-0.5">
          <CopyId id={d.id} />
          <div className="text-caption text-ink-muted">
            订单 <CopyId id={d.orderId} />
          </div>
        </div>
      ),
    },
    {
      title: "代发供应商",
      key: "supplier",
      render: (_, d) => (
        <div className="space-y-0.5">
          <div className="text-dense font-semibold text-ink-primary">
            {supplierNames.get(d.supplierId) ?? "合作供应商"}
          </div>
          <div className="text-caption text-ink-muted">
            <CopyId id={d.supplierId} />
          </div>
        </div>
      ),
    },
    {
      title: "收件客户信息",
      key: "receiver",
      render: (_, d) => (
        <div className="max-w-xs space-y-0.5">
          <div className="text-dense font-medium text-ink-primary">
            {formatBuyerContact(d.receiver, d.phone, "收件客户")}
          </div>
          <div className="truncate text-caption text-ink-muted">
            {d.address || "—"}
          </div>
        </div>
      ),
    },
    {
      title: "商品明细与发货进度",
      key: "progress",
      render: (_, d) => {
        const totalQty = d.lines.reduce(
          (sum, l) => sum + dispatchQuantity(d, l),
          0,
        );
        const shippedQty = d.lines.reduce(
          (sum, l) => sum + (d.shipped?.[l.lineId] ?? 0),
          0,
        );
        const pendingAttr = Object.values(d.pendingAttributionQty ?? {}).reduce(
          (a, b) => a + b,
          0,
        );
        const shippable = Object.values(d.shippableQty ?? {}).reduce(
          (a, b) => a + b,
          0,
        );
        return (
          <div className="max-w-md space-y-0.5">
            <div className="text-dense font-semibold text-ink-primary">
              已发 {shippedQty} / 应发 {totalQty} 件 · 已付待核实 {pendingAttr}{" "}
              件 · 安全可发 {shippable} 件
            </div>
            <div className="truncate text-caption text-ink-muted">
              {d.lines
                .map((l) => `${l.title} × ${dispatchQuantity(d, l)}`)
                .join("；")}
            </div>
          </div>
        );
      },
    },
    {
      title: "状态",
      key: "state",
      render: (_, d) => {
        const tone = dispatchTone(d.state);
        return (
          <Tag color={DISPATCH_TONE_COLOR[tone] ?? "default"} className="m-0">
            {dispatchStateText[d.state] ?? d.state}
          </Tag>
        );
      },
    },
  ];

  return (
    <div>
      <Table<FulfillmentDispatchItem>
        columns={columns}
        dataSource={[...dispatches]}
        rowKey="id"
        loading={loading}
        pagination={false}
        scroll={{ x: "max-content" }}
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <div className="space-y-1 py-2">
                  <div className="text-console font-medium text-ink-secondary">
                    暂无代发派单记录
                  </div>
                  <div className="text-dense text-ink-muted">
                    买家购买代发商品并完成付款后，系统将自动按供应商拆分生成派单
                  </div>
                </div>
              }
            />
          ),
        }}
      />
      {hasMore && (
        <div className="flex items-center justify-between border-t border-line bg-canvas-subtle px-4 py-2.5 text-dense text-ink-muted">
          <span>已加载 {totalLoadedCount} 单派单</span>
          <Button
            size="small"
            loading={loadingMore}
            onClick={() => void onLoadMore()}
          >
            {loadingMore ? "加载中…" : "加载更多"}
          </Button>
        </div>
      )}
    </div>
  );
}

type ReconciliationRow = SupplierReconciliationReport["rows"][number];

export function SupplierReconciliationTab({
  report,
  query = "",
  loading = false,
}: {
  report: SupplierReconciliationReport | null | undefined;
  query?: string;
  loading?: boolean;
}) {
  const rows = report?.rows ?? [];
  const trimmedQuery = query.trim().toLowerCase();
  const filteredRows = trimmedQuery
    ? rows.filter((row) =>
        `${row.dispatchId ?? ""}\0${row.orderId ?? ""}\0${row.supplierName ?? ""}\0${row.title ?? ""}\0${row.supplierSkuCode ?? ""}\0${row.trackingSummary ?? ""}`
          .toLowerCase()
          .includes(trimmedQuery),
      )
    : rows;

  const columns: TableProps<ReconciliationRow>["columns"] = [
    {
      title: "订单 / 派单",
      key: "order",
      render: (_, row) => (
        <div className="space-y-0.5">
          <CopyId id={row.orderId} />
          <div className="text-caption text-ink-muted">
            派单 <CopyId id={row.dispatchId} />
          </div>
        </div>
      ),
    },
    {
      title: "供应商与代发商品",
      key: "supplier",
      render: (_, row) => (
        <div className="max-w-56 space-y-0.5">
          <div className="text-dense font-semibold text-ink-primary">
            {row.supplierName || "合作供应商"}
          </div>
          <div className="truncate text-caption text-ink-muted">
            {row.title}
            {row.supplierSkuCode ? ` (${row.supplierSkuCode})` : ""}
          </div>
        </div>
      ),
    },
    {
      title: "下单 / 已发 / 签收",
      key: "quantities",
      render: (_, row) => (
        <div className="space-y-0.5">
          <div className="whitespace-nowrap text-dense font-medium text-ink-primary">
            {row.orderedQty} / {row.shippedQty} / {row.receivedQty} ·{" "}
            <span className="font-normal text-ink-muted">
              {dispatchStateText[row.dispatchState] ?? row.dispatchState}
            </span>
          </div>
          <div className="whitespace-nowrap text-caption text-ink-muted">
            已付待核实 {row.pendingAttributionQty} · 安全可发 {row.shippableQty}
          </div>
        </div>
      ),
    },
    {
      title: "已发参考成本",
      key: "shippedCost",
      render: (_, row) => (
        <strong className="whitespace-nowrap text-dense text-ink-primary">
          {row.shippedCostCents != null
            ? formatMoneyFromCents(row.shippedCostCents)
            : "未设底价"}
        </strong>
      ),
    },
    {
      title: "签收参考成本",
      key: "receivedCost",
      render: (_, row) => (
        <strong className="whitespace-nowrap text-dense text-ink-primary">
          {row.receivedCostCents != null
            ? formatMoneyFromCents(row.receivedCostCents)
            : "未设底价"}
        </strong>
      ),
    },
    {
      title: "物流单号与退款标注",
      key: "tracking",
      width: 240,
      render: (_, row) => {
        const trackingEntries = parseTrackingSummaryEntries(
          row.trackingSummary,
        );
        return (
          <div className="space-y-1">
            {trackingEntries.length > 0 ? (
              trackingEntries.map((entry, idx) => (
                <div
                  key={`${entry.trackingNo}-${idx}`}
                  className="flex flex-wrap items-center gap-1.5 text-dense"
                >
                  <strong className="break-all font-mono text-ink-primary">
                    {entry.carrier && entry.trackingNo
                      ? `${entry.carrier} ${entry.trackingNo}`
                      : entry.carrier || entry.trackingNo || entry.displayText}
                  </strong>
                  {entry.sourceLabel && (
                    <Tag className="m-0 shrink-0 whitespace-nowrap text-2xs">
                      {entry.sourceLabel}
                    </Tag>
                  )}
                </div>
              ))
            ) : (
              <span className="text-dense text-ink-muted">待回传单号</span>
            )}
            {row.refundedQty > 0 && (
              <div className="text-caption text-status-danger">
                本行已退 {row.refundedQty} 件
              </div>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <Table<ReconciliationRow>
      columns={columns}
      dataSource={[...filteredRows]}
      rowKey={(row) => `${row.dispatchId}-${row.lineId}`}
      loading={loading}
      pagination={false}
      scroll={{ x: "max-content" }}
      locale={{
        emptyText: (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              trimmedQuery ? (
                <div className="space-y-1 py-2">
                  <div className="text-console font-medium text-ink-secondary">
                    未找到匹配“{query.trim()}”的对账明细
                  </div>
                  <div className="text-dense text-ink-muted">
                    可尝试清空或更换派单号、订单号、供应商、商品或运单号关键词
                  </div>
                </div>
              ) : (
                <div className="space-y-1 py-2">
                  <div className="text-console font-medium text-ink-secondary">
                    暂无代发结算对账明细
                  </div>
                  <div className="text-dense text-ink-muted">
                    产生代发订单后，可在此核对参考采购成本并一键导出 CSV 对账单
                  </div>
                </div>
              )
            }
          />
        ),
      }}
    />
  );
}
