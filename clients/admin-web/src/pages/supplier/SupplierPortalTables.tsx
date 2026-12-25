import { SearchOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Select,
  Space,
  Tabs,
  Tag,
  Timeline,
  type TableColumnsType,
} from "antd";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { CopyId, formatBuyerContact } from "../../components/ui";
import { formatShanghaiDateTime } from "../../domain/dateTime";
import type { TrackingResultResponseDTO } from "../../generated/contracts";
import type { FulfillmentDispatchItem, SupplierShipmentItem } from "../../types";
import type { QueryErrorInfo } from "../../utils/queryError";
import { dispatchQuantity } from "../../constants/trackingSources";
import type { DispatchFilter, PortalTab, PortalViewState } from "./supplierPortalModel";

const TRACKING_STATE_LABELS: Readonly<Record<string, string>> = {
  CREATED: "待揽收",
  COLLECTED: "已揽收",
  PICKED_UP: "已揽收",
  IN_TRANSIT: "运输中",
  OUT_FOR_DELIVERY: "派送中",
  DELIVERED: "已签收",
  SIGNED: "已签收",
  EXCEPTION: "物流异常",
  RETURNED: "已退回",
  UNKNOWN: "轨迹更新中",
};

function formatTrackingStateLabel(state: string): string {
  const normalized = state.trim().toUpperCase();
  return TRACKING_STATE_LABELS[normalized] ?? state;
}

const DISPATCH_FILTER_OPTIONS: Array<{ label: string; value: DispatchFilter }> = [
  { label: "全部派单状态", value: "ALL" },
  { label: "待发货", value: "PENDING" },
  { label: "部分发货", value: "PARTIAL" },
  { label: "已发完", value: "SHIPPED" },
  { label: "已取消（退款）", value: "CANCELLED" },
];

export function SupplierPortalContentCard({
  view,
  loading,
  loadingMoreDispatches,
  loadingMoreShipments,
  loadError,
  dispatches,
  filteredDispatches,
  shipments,
  filteredShipments,
  hasMoreDispatches,
  hasMoreShipments,
  trackingTarget,
  trackingData,
  trackingLoading,
  trackingError,
  onPatchView,
  onRetry,
  onCopyAddress,
  onOpenShipModal,
  onOpenCorrectModal,
  onOpenTrackingDrawer,
  onCloseTrackingDrawer,
  onLoadMoreDispatches,
  onLoadMoreShipments,
}: {
  view: PortalViewState;
  loading: boolean;
  loadingMoreDispatches: boolean;
  loadingMoreShipments: boolean;
  loadError: QueryErrorInfo | null;
  dispatches: FulfillmentDispatchItem[];
  filteredDispatches: FulfillmentDispatchItem[];
  shipments: SupplierShipmentItem[];
  filteredShipments: SupplierShipmentItem[];
  hasMoreDispatches: boolean;
  hasMoreShipments: boolean;
  trackingTarget: SupplierShipmentItem | null;
  trackingData?: TrackingResultResponseDTO;
  trackingLoading: boolean;
  trackingError: string;
  onPatchView: (patch: Partial<PortalViewState>) => void;
  onRetry: () => void;
  onCopyAddress: (d: FulfillmentDispatchItem) => void;
  onOpenShipModal: (d: FulfillmentDispatchItem) => void;
  onOpenCorrectModal: (sh: SupplierShipmentItem) => void;
  onOpenTrackingDrawer: (sh: SupplierShipmentItem) => void;
  onCloseTrackingDrawer: () => void;
  onLoadMoreDispatches: () => void;
  onLoadMoreShipments: () => void;
}) {
  const dispatchColumns: TableColumnsType<FulfillmentDispatchItem> = [
    {
      title: "派单 / 订单",
      key: "ids",
      width: 190,
      render: (_, d) => (
        <div className="space-y-1">
          <div><CopyId id={d.id} /></div>
          <div className="text-dense text-ink-muted">订单 <CopyId id={d.orderId} /></div>
        </div>
      ),
    },
    {
      title: "收件信息",
      key: "receiver",
      width: 240,
      render: (_, d) => (
        <div className="space-y-0.5">
          <div className="font-semibold text-ink-primary">
            {formatBuyerContact(d.receiver, d.phone, "收件客户")}
          </div>
          <div className="text-dense text-ink-muted">{d.address || "—"}</div>
        </div>
      ),
    },
    {
      title: "待发商品明细",
      key: "lines",
      render: (_, d) => (
        <div className="space-y-1.5">
          {d.lines.map((line) => (
            <div key={line.lineId} className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-ink-primary">{line.title}</span>
                {line.supplierSkuCode && (
                  <Tag variant="filled" className="m-0 text-dense">货号 {line.supplierSkuCode}</Tag>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-dense text-ink-muted">
                <span>
                  应发 {dispatchQuantity(d, line)} · 已发{" "}
                  {d.shipped?.[line.lineId] ?? 0} · 待发{" "}
                  <strong className="font-semibold text-ink-primary">
                    {d.shippableQty?.[line.lineId] ?? 0}
                  </strong>
                </span>
                {(d.pendingAttributionQty?.[line.lineId] ?? 0) > 0 && (
                  <Tag color="warning" variant="filled" className="m-0 text-dense">
                    另有 {d.pendingAttributionQty?.[line.lineId] ?? 0} 件退款核实中
                  </Tag>
                )}
              </div>
            </div>
          ))}
        </div>
      ),
    },
    {
      title: "状态",
      key: "state",
      width: 130,
      render: (_, d) => <ConsoleStatusTag domain="dispatch" code={d.state} />,
    },
    {
      title: "操作",
      key: "actions",
      width: 210,
      fixed: "right",
      render: (_, d) => {
        const isPartial = d.state === "PARTIALLY_SHIPPED" || d.state === "PARTIAL";
        const isCancelled = d.state === "CANCELLED";
        const canShip = !isCancelled && (d.state === "PENDING" || isPartial);
        return (
          <Space wrap size={6}>
            <Button size="small" onClick={() => onCopyAddress(d)}>
              {view.copiedId === d.id ? "已复制" : "复制收件信息"}
            </Button>
            {canShip ? (
              <Button type="primary" size="small" onClick={() => onOpenShipModal(d)}>
                {isPartial ? "继续发货" : "录单发货"}
              </Button>
            ) : (
              <span className="text-dense text-ink-muted">{isCancelled ? "—" : "已发完"}</span>
            )}
          </Space>
        );
      },
    },
  ];

  const sumValues = (map?: Record<string, number>) =>
    Object.values(map ?? {}).reduce((a, b) => a + b, 0);

  const shipmentColumns: TableColumnsType<SupplierShipmentItem> = [
    {
      title: "包裹 / 订单",
      key: "ids",
      width: 190,
      render: (_, sh) => (
        <div className="space-y-1">
          <div><CopyId id={sh.id} /></div>
          <div className="text-dense text-ink-muted">订单 <CopyId id={sh.orderId} /></div>
        </div>
      ),
    },
    {
      title: "快递公司与运单号",
      key: "tracking",
      render: (_, sh) => (
        <div className="space-y-0.5">
          <div className="font-semibold text-ink-primary">{sh.carrier} · {sh.trackingNo}</div>
          {sh.previousTrackingNo && (
            <div className="text-dense text-ink-muted">更正前原单号：{sh.previousTrackingNo}</div>
          )}
        </div>
      ),
    },
    {
      title: "录入来源",
      key: "source",
      width: 150,
      render: (_, sh) => (
        <ConsoleStatusTag domain="trackingSource" code={sh.trackingSource ?? "SUPPLIER_PORTAL"} />
      ),
    },
    {
      title: "发货 / 签收件数",
      key: "quantities",
      width: 170,
      render: (_, sh) => (
        <span className="font-medium text-ink-primary">
          已发 {sumValues(sh.quantities)} 件 / 签收 {sumValues(sh.received)} 件
        </span>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 220,
      fixed: "right",
      render: (_, sh) => {
        const totalReceived = sumValues(sh.received);
        const canCorrect = totalReceived === 0 && (sh.trackingCorrectionCount ?? 0) < 1;
        return (
          <Space wrap size={6}>
            <Button size="small" onClick={() => onOpenTrackingDrawer(sh)}>物流轨迹</Button>
            {canCorrect ? (
              <Button size="small" onClick={() => onOpenCorrectModal(sh)}>更正单号</Button>
            ) : (
              <span className="text-dense text-ink-muted">
                {totalReceived > 0 ? "买家已签收" : "已更正过单号"}
              </span>
            )}
          </Space>
        );
      },
    },
  ];

  const headerTabs = (
    <Tabs
      activeKey={view.tab}
      onChange={(next) => onPatchView({ tab: next as PortalTab })}
      items={[
        {
          key: "dispatches",
          label: `代发派单${loadError ? "" : ` (${dispatches.length}${hasMoreDispatches ? "+" : ""})`}`,
        },
        {
          key: "shipments",
          label: `已发包裹${loadError ? "" : ` (${shipments.length}${hasMoreShipments ? "+" : ""})`}`,
        },
      ]}
    />
  );

  const filterToolbar = (
    <>
      <Input
        allowClear
        prefix={<SearchOutlined className="text-ink-placeholder" />}
        value={view.query}
        title={view.query || undefined}
        onChange={(e) => onPatchView({ query: e.target.value })}
        aria-label="搜索代发记录"
        placeholder={
          view.tab === "dispatches"
            ? "搜索派单号 / 订单号 / 收件人 / 商品 / 厂家货号"
            : "搜索包裹号 / 订单号 / 快递公司 / 运单号"
        }
        className="w-80 max-w-full [&_input]:text-ellipsis"
      />
      {view.tab === "dispatches" && (
        <Select<DispatchFilter>
          aria-label="筛选派单状态"
          value={view.dispatchFilter}
          onChange={(dispatchFilter) => onPatchView({ dispatchFilter })}
          options={DISPATCH_FILTER_OPTIONS}
          className="w-40"
        />
      )}
      {(view.query || view.dispatchFilter !== "ALL") && (
        <Button onClick={() => onPatchView({ query: "", dispatchFilter: "ALL" })}>重置筛选</Button>
      )}
    </>
  );

  const errorBanner = loadError ? (
    <Alert
      type="error"
      showIcon
      title="无法读取当前供应商数据"
      description={loadError.message}
      action={<Button size="small" onClick={onRetry}>重试</Button>}
      className="mb-3"
    />
  ) : null;

  return (
    <>
      {view.tab === "dispatches" ? (
        <ConsoleTableCard<FulfillmentDispatchItem>
          header={headerTabs}
          toolbar={filterToolbar}
          banner={errorBanner}
          columns={dispatchColumns}
          dataSource={loadError ? [] : filteredDispatches}
          rowKey="id"
          loading={loading}
          hasMore={hasMoreDispatches}
          loadingMore={loadingMoreDispatches}
          onLoadMore={onLoadMoreDispatches}
          loadedSummary={`已加载 ${dispatches.length} 单派单`}
          loadMoreText="加载更多"
          emptyTitle="暂无匹配的代发派单"
          emptyDescription="分配到当前供应商的订单付款后会自动推送至此"
        />
      ) : (
        <ConsoleTableCard<SupplierShipmentItem>
          header={headerTabs}
          toolbar={filterToolbar}
          banner={errorBanner}
          columns={shipmentColumns}
          dataSource={loadError ? [] : filteredShipments}
          rowKey="id"
          loading={loading}
          hasMore={hasMoreShipments}
          loadingMore={loadingMoreShipments}
          onLoadMore={onLoadMoreShipments}
          loadedSummary={`已加载 ${shipments.length} 个包裹`}
          loadMoreText="加载更多"
          emptyTitle="暂无已发包裹"
          emptyDescription="发货后显示包裹记录"
        />
      )}

      <Drawer
        open={Boolean(trackingTarget)}
        size="default"
        destroyOnHidden
        title="包裹物流轨迹"
        onClose={onCloseTrackingDrawer}
      >
        {trackingTarget && (
          <div className="space-y-4">
            {trackingData?.provider === "SIMULATOR" && (
              <Alert
                type="warning"
                showIcon
                title="模拟物流沙箱轨迹（SIMULATOR）· 非真实快递数据"
              />
            )}
            <Descriptions
              size="small"
              column={1}
              bordered
              items={[
                { key: "shipment", label: "包裹编号", children: <CopyId id={trackingTarget.id} /> },
                { key: "order", label: "关联订单", children: <CopyId id={trackingTarget.orderId} /> },
                {
                  key: "carrier",
                  label: "承运快递",
                  children: `${trackingTarget.carrier} · ${trackingTarget.trackingNo}`,
                },
                ...(trackingData?.state
                  ? [
                      {
                        key: "state",
                        label: "轨迹状态",
                        children: formatTrackingStateLabel(trackingData.state),
                      },
                    ]
                  : []),
              ]}
            />
            {trackingError ? (
              <Alert type="warning" showIcon title={trackingError} />
            ) : trackingLoading ? (
              <div className="py-6 text-center text-dense text-ink-muted">正在查询实时物流轨迹…</div>
            ) : trackingData?.events && trackingData.events.length > 0 ? (
              <Timeline
                items={trackingData.events.map((ev, idx) => ({
                  key: `${ev.time ?? idx}-${idx}`,
                  content: (
                    <div>
                      <div className="text-console text-ink-primary">
                        {ev.location ? `[${ev.location}] ` : ""}
                        {ev.description}
                      </div>
                      {ev.time && (
                        <div className="text-dense text-ink-muted">
                          {formatShanghaiDateTime(ev.time, true)}
                        </div>
                      )}
                    </div>
                  ),
                }))}
              />
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="暂无物流轨迹节点，待承运商揽收后更新"
              />
            )}
          </div>
        )}
      </Drawer>
    </>
  );
}
