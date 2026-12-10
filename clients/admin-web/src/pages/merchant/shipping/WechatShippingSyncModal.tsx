import { ReloadOutlined, WechatOutlined } from "@ant-design/icons";
import { Alert, Button, Empty, Modal, Space, Table, Tag, type TableProps } from "antd";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import { CopyId } from "../../../components/primitives";
import { formatShanghaiDateTime } from "../../../domain/dateTime";
import type { HealthStatus, WechatShippingSyncItem } from "../../../types";

export function WechatShippingSyncModal({
  open,
  items,
  loading,
  hasMore,
  loadingMore,
  health,
  onReload,
  onLoadMore,
  onClose,
}: {
  open: boolean;
  items: ReadonlyArray<WechatShippingSyncItem>;
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  health?: HealthStatus | null;
  onReload: () => void;
  onLoadMore: () => void;
  onClose: () => void;
}) {
  const columns: TableProps<WechatShippingSyncItem>["columns"] = [
    {
      title: "关联订单 / 包裹",
      key: "order",
      render: (_, row) => (
        <div className="space-y-0.5">
          <div>
            <CopyId id={row.orderId} />
          </div>
          <div className="text-caption text-ink-muted">
            包裹 <CopyId id={row.shipmentId} />
          </div>
        </div>
      ),
    },
    {
      title: "履约模式与运单",
      key: "logistics",
      render: (_, row) => (
        <div className="space-y-0.5">
          <div className="text-dense font-medium text-ink-primary">
            {row.logisticsType === 4
              ? "到店自提（logisticsType=4）"
              : `${row.expressCompany || "快递物流"} · ${row.trackingNo || "—"}`}
          </div>
          {row.transactionId && (
            <div className="text-caption text-ink-muted">
              微信支付单号 <CopyId id={row.transactionId} len={10} />
            </div>
          )}
        </div>
      ),
    },
    {
      title: "微信发货同步状态",
      key: "state",
      render: (_, row) => (
        <Space size={4} wrap>
          <ConsoleStatusTag domain="wechatShipping" code={row.state} />
          <Tag className="m-0 text-2xs">尝试 {row.attempts} 次</Tag>
        </Space>
      ),
    },
    {
      title: "同步时间 / 错误诊断",
      key: "detail",
      render: (_, row) => (
        <div className="max-w-xs space-y-0.5 text-caption">
          <div className="text-ink-secondary">
            {row.syncedAt
              ? `已同步：${formatShanghaiDateTime(row.syncedAt)}`
              : row.updatedAt
                ? `最近更新：${formatShanghaiDateTime(row.updatedAt)}`
                : "等待微信发货信息上报"}
          </div>
          {row.lastError && (
            <div className="break-words text-status-danger">
              失败原因：{row.lastError}
            </div>
          )}
        </div>
      ),
    },
  ];

  return (
    <Modal
      open={open}
      width={860}
      destroyOnHidden
      onCancel={onClose}
      title={
        <Space size={8}>
          <WechatOutlined className="text-wechat" />
          <span>微信小程序发货信息同步状态</span>
        </Space>
      }
      footer={
        <div className="flex items-center justify-between">
          <span className="text-caption text-ink-muted">
            已加载 {items.length} 条微信发货同步记录
          </span>
          <Space>
            {hasMore && (
              <Button loading={loadingMore} onClick={onLoadMore}>
                加载更多
              </Button>
            )}
            <Button icon={<ReloadOutlined />} loading={loading} onClick={onReload}>
              刷新同步状态
            </Button>
            <Button type="primary" onClick={onClose}>
              关闭
            </Button>
          </Space>
        </div>
      }
    >
      <div className="space-y-3">
        {health?.wechatShippingMode === "SIMULATOR" && (
          <Alert
            type="info"
            showIcon
            title="当前运行在微信发货信息管理沙箱模拟模式（SIMULATOR），上报记录仅用于联调校验。"
          />
        )}

        <Table<WechatShippingSyncItem>
          size="small"
          rowKey="id"
          columns={columns}
          dataSource={[...items]}
          loading={loading}
          pagination={false}
          scroll={{ x: "max-content" }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="当前暂无微信支付订单发货同步记录（对公转账订单无需上报微信发货管理）"
              />
            ),
          }}
        />
      </div>
    </Modal>
  );
}
