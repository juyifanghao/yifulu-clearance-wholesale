import { useState } from "react";
import {
  ClockCircleOutlined,
  EditOutlined,
  FileTextOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import { Button, Descriptions, Drawer, Space, Table, type TableProps } from "antd";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import {
  OrderExtendDeadlineModal,
  OrderUpdateAddressModal,
  canExtendOrderPaymentDeadline,
  canUpdateOrderShippingAddress,
} from "../../../components/console/OrderFirefightingModals";
import { OrderProcurementDocumentModal } from "../../../components/OrderProcurementDocumentModal";
import { CopyId } from "../../../components/primitives";
import { ProductThumb } from "../../../components/ProductThumb";
import { resolveOrderStatusCode } from "../../../domain/orderModel";
import type { Order, OrderLineItem, Product, ToastMessage } from "../../../types";
import { modeLabel, money } from "../../../utils/format";
import {
  resolveOrderPaymentStateLabel,
  resolveOrderRawStateLabel,
} from "./ordersPageModel";

export interface OrderDetailDrawerProps {
  detailOrder: Order | null;
  refreshingDetail: boolean;
  resolveThumbProduct: (order: Order, line?: OrderLineItem) => Product;
  onRefresh: () => Promise<void>;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

/** 订单详情抽屉子组件（Ant Design v6 Drawer + Descriptions + Table） */
export function OrderDetailDrawer({
  detailOrder,
  refreshingDetail,
  resolveThumbProduct,
  onRefresh,
  onNotify,
  onClose,
}: OrderDetailDrawerProps) {
  const [docOrderId, setDocOrderId] = useState<string | null>(null);
  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const [extendModalOpen, setExtendModalOpen] = useState(false);
  const canEditAddress = canUpdateOrderShippingAddress(detailOrder);
  const canExtendDeadline = canExtendOrderPaymentDeadline(detailOrder);
  const lineColumns: TableProps<OrderLineItem>["columns"] = detailOrder
    ? [
        {
          title: "商品信息",
          key: "product",
          render: (_, line) => (
            <div className="flex items-center gap-2.5">
              <ProductThumb product={resolveThumbProduct(detailOrder, line)} />
              <div className="min-w-0">
                <div className="text-console font-medium text-ink-primary">
                  {line.title}
                </div>
                {line.listingId && (
                  <div className="mt-0.5 text-caption text-ink-muted">
                    <CopyId id={line.listingId} />
                  </div>
                )}
              </div>
            </div>
          ),
        },
        {
          title: "下单数",
          dataIndex: "quantity",
          key: "quantity",
          align: "right",
          render: (qty: number) => <strong>{qty}</strong>,
        },
        {
          title: "已发 / 已收",
          key: "progress",
          render: (_, line) => (
            <span className="text-dense text-ink-secondary">
              已发 <strong>{line.shipped}</strong> / 已收{" "}
              <strong>{line.received}</strong>
            </span>
          ),
        },
        {
          title: "行小计",
          dataIndex: "amount",
          key: "amount",
          align: "right",
          render: (amount: number) => (
            <strong className="font-semibold text-ink-primary">
              {money(amount)}
            </strong>
          ),
        },
      ]
    : [];

  return (
    <Drawer
      open={Boolean(detailOrder)}
      size="large"
      destroyOnHidden
      title="订单详情"
      extra={
        detailOrder ? (
          <ConsoleStatusTag
            domain="order"
            code={resolveOrderStatusCode(detailOrder)}
            labelOverride={detailOrder.status}
          />
        ) : null
      }
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-2">
          {detailOrder ? (
            <Space size={8} wrap>
              <Button
                icon={<ReloadOutlined />}
                loading={refreshingDetail}
                onClick={() => void onRefresh()}
              >
                刷新最新状态
              </Button>
              <Button
                icon={<FileTextOutlined />}
                onClick={() => setDocOrderId(detailOrder.id)}
              >
                采购确认单
              </Button>
              {canEditAddress && (
                <Button
                  icon={<EditOutlined />}
                  onClick={() => setAddressModalOpen(true)}
                >
                  修改收货地址
                </Button>
              )}
              {canExtendDeadline && (
                <Button
                  icon={<ClockCircleOutlined />}
                  onClick={() => setExtendModalOpen(true)}
                >
                  延长付款时限
                </Button>
              )}
            </Space>
          ) : (
            <span />
          )}
          <Button onClick={onClose}>关闭</Button>
        </div>
      }
    >
      {detailOrder && (
        <div className="space-y-5">
          <div className="text-dense text-ink-muted">
            {modeLabel[detailOrder.mode]} · 所属店铺：{detailOrder.merchant} ·
            下单于 {detailOrder.createdAt}
          </div>

          <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
            <Descriptions.Item label="订单编号">
              <CopyId id={detailOrder.id} />
            </Descriptions.Item>
            <Descriptions.Item label="所属店铺">
              {detailOrder.merchant}
            </Descriptions.Item>
            <Descriptions.Item label="订单阶段">
              {resolveOrderRawStateLabel(detailOrder)}
            </Descriptions.Item>
            <Descriptions.Item label="资金状态">
              {resolveOrderPaymentStateLabel(detailOrder)}
            </Descriptions.Item>
            <Descriptions.Item label="应付总额">
              <strong className="text-ink-primary">
                {money(detailOrder.amount)}
              </strong>
            </Descriptions.Item>
            <Descriptions.Item label="交付方式">
              {detailOrder.delivery === "自提" ? "门店自提" : "快递物流配送"}
            </Descriptions.Item>
            <Descriptions.Item label="收货人与联系电话">
              {detailOrder.deliveryInfo?.receiver || detailOrder.buyer}
              {detailOrder.deliveryInfo?.phone &&
              detailOrder.deliveryInfo.phone !== "—"
                ? ` · ${detailOrder.deliveryInfo.phone}`
                : ""}
            </Descriptions.Item>
            <Descriptions.Item
              label={
                detailOrder.delivery === "自提"
                  ? "自提门店与地址"
                  : "收货详细地址"
              }
            >
              {detailOrder.deliveryInfo?.pickupPointName
                ? `${detailOrder.deliveryInfo.pickupPointName} · ${detailOrder.deliveryInfo.address}`
                : detailOrder.deliveryInfo?.address || "—"}
            </Descriptions.Item>
            {detailOrder.deliveryInfo?.pickupPointHours && (
              <Descriptions.Item label="门店营业时间与电话" span={2}>
                {detailOrder.deliveryInfo.pickupPointHours}
                {detailOrder.deliveryInfo.pickupPointPhone
                  ? ` · ${detailOrder.deliveryInfo.pickupPointPhone}`
                  : ""}
              </Descriptions.Item>
            )}
          </Descriptions>

          <div className="space-y-2.5">
            <div className="text-console font-semibold text-ink-primary">
              订单商品明细（{detailOrder.lines?.length ?? 1} 项）
            </div>
            {detailOrder.lines && detailOrder.lines.length > 0 ? (
              <div className="overflow-hidden rounded-lg border border-line">
                <Table<OrderLineItem>
                  columns={lineColumns}
                  dataSource={detailOrder.lines}
                  rowKey="id"
                  size="small"
                  pagination={false}
                  scroll={{ x: "max-content" }}
                  footer={() => (
                    <div className="flex items-center justify-between text-console">
                      <span className="text-ink-secondary">
                        订单实付/应付合计
                      </span>
                      <strong className="text-base font-bold text-ink-primary">
                        {money(detailOrder.amount)}
                      </strong>
                    </div>
                  )}
                />
              </div>
            ) : (
              <Descriptions bordered size="small" column={1}>
                <Descriptions.Item label="采购商品">
                  {detailOrder.item}
                </Descriptions.Item>
              </Descriptions>
            )}
          </div>
        </div>
      )}
      <OrderProcurementDocumentModal
        orderId={docOrderId}
        surface="platform"
        onClose={() => setDocOrderId(null)}
      />
      <OrderUpdateAddressModal
        open={addressModalOpen}
        order={detailOrder}
        surface="platform"
        onClose={() => setAddressModalOpen(false)}
        onUpdated={onRefresh}
        onNotify={onNotify}
      />
      <OrderExtendDeadlineModal
        open={extendModalOpen}
        order={detailOrder}
        surface="platform"
        onClose={() => setExtendModalOpen(false)}
        onUpdated={onRefresh}
        onNotify={onNotify}
      />
    </Drawer>
  );
}
