import { CopyOutlined } from "@ant-design/icons";
import { Button, Descriptions, Progress, Space, Tag } from "antd";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { CopyId } from "../../../components/primitives";
import {
  FREIGHT_MODE_LABEL,
  PURCHASE_PURPOSE_LABEL,
} from "../../../constants/domainLabels";
import { formatMoneyFromCents, formatMoneyYuan } from "../../../domain/money";
import {
  isOrderAwaitingShipment,
  isOrderPartiallyShipped,
} from "../../../domain/orderModel";
import type { Order, OrderLineItem, Product } from "../../../types";
import {
  deliveryDisplayLabel,
  quantityToShip,
  type DrawerMode,
} from "./shippingHelpers";

export function OrderDetailSummary({
  order,
  product,
  lines,
  mode,
  total,
  shipped,
  copiedAddr,
  onCopyReceiver,
}: {
  order: Order;
  product: Product;
  lines: OrderLineItem[];
  mode: DrawerMode;
  total: number;
  shipped: number;
  copiedAddr: boolean;
  onCopyReceiver: () => void;
}) {
  const receiverAddress = order.deliveryInfo?.pickupPointName
    ? `${order.deliveryInfo.pickupPointName} · ${order.deliveryInfo.address}`
    : (order.deliveryInfo?.address ?? "—");
  const receiverContact = `${order.deliveryInfo?.receiver || order.buyer}${
    order.deliveryInfo?.phone && order.deliveryInfo.phone !== "—"
      ? ` · ${order.deliveryInfo.phone}`
      : ""
  }`;
  const percent = total > 0 ? Math.min(100, Math.round((shipped / total) * 100)) : 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-lg border border-line bg-canvas-subtle p-3">
        <MerchantProductVisual product={product} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="truncate text-console font-semibold text-ink-primary">
            {lines[0]?.title ?? order.item}
          </div>
          <div className="truncate text-dense text-ink-secondary">
            {receiverAddress}
          </div>
          <div className="text-caption text-ink-muted">
            应发 {total.toLocaleString()} 件 · 已发 {shipped.toLocaleString()} 件
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-console font-semibold text-ink-primary">
          收件与交付信息
        </span>
        <Button
          size="small"
          icon={<CopyOutlined />}
          onClick={onCopyReceiver}
        >
          {copiedAddr ? "已复制收件信息" : "复制收件信息"}
        </Button>
      </div>

      {mode === "detail" ? (
        <Descriptions
          size="small"
          bordered
          column={1}
          items={[
            {
              key: "orderId",
              label: "订单编号",
              children: <CopyId id={order.id} />,
            },
            {
              key: "receiver",
              label: "收货联系人",
              children: receiverContact,
            },
            {
              key: "address",
              label: "收货 / 自提地址",
              children: receiverAddress,
            },
            {
              key: "delivery",
              label: "交付方式",
              children: deliveryDisplayLabel(order.delivery),
            },
            {
              key: "amount",
              label: "订单总额",
              children: (
                <strong className="text-brand-merchant">
                  {formatMoneyYuan(order.amount)}
                </strong>
              ),
            },
            ...(order.freightMode
              ? [
                  {
                    key: "freightMode",
                    label: "运费模式与说明",
                    children: (
                      <span>
                        {FREIGHT_MODE_LABEL[order.freightMode] ??
                          order.freightMode}
                        {typeof order.freightCents === "number"
                          ? `（线上运费 ${formatMoneyFromCents(order.freightCents)}）`
                          : ""}
                        {order.freightNote ? ` · ${order.freightNote}` : ""}
                      </span>
                    ),
                  },
                ]
              : []),
            ...(order.purchasePurpose &&
            PURCHASE_PURPOSE_LABEL[order.purchasePurpose]
              ? [
                  {
                    key: "purchasePurpose",
                    label: "采购用途声明",
                    children: PURCHASE_PURPOSE_LABEL[order.purchasePurpose],
                  },
                ]
              : []),
          ]}
        />
      ) : (
        <Descriptions
          size="small"
          bordered
          column={1}
          items={[
            {
              key: "receiver",
              label: "收货联系人",
              children: receiverContact,
            },
            {
              key: "address",
              label: "详细地址",
              children: order.deliveryInfo?.address ?? "—",
            },
          ]}
        />
      )}

      <div className="rounded-lg border border-line bg-canvas-subtle px-3.5 py-2.5">
        <div className="mb-1 flex items-center justify-between text-dense">
          <span className="text-ink-secondary">商品发货进度</span>
          <strong className="text-ink-primary">
            {shipped.toLocaleString()} / {total.toLocaleString()} 件
          </strong>
        </div>
        <Progress
          percent={percent}
          showInfo={false}
          strokeColor="#ff5000"
          size="small"
        />
      </div>

      {mode === "detail" && (
        <div className="space-y-2">
          <div className="text-console font-semibold text-ink-primary">
            商品明细
          </div>
          <div className="divide-y divide-line rounded-lg border border-line bg-surface">
            {lines.map((line) => (
              <div
                key={line.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
              >
                <div className="space-y-0.5">
                  <div className="text-dense font-medium text-ink-primary">
                    {line.title}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-caption text-ink-muted">
                    <span>
                      应发 {quantityToShip(line).toLocaleString()} · 已发{" "}
                      {line.shipped.toLocaleString()}
                      {line.received > 0
                        ? ` · 已签收 ${line.received.toLocaleString()}`
                        : ""}
                    </span>
                    {(line.frozenUnshippedQty ?? 0) > 0 && (
                      <Tag color="warning" className="m-0 text-2xs">
                        待核实暂缓发货 {line.frozenUnshippedQty} 件
                      </Tag>
                    )}
                  </div>
                </div>
                <strong className="text-dense font-semibold text-ink-primary">
                  {formatMoneyYuan(line.amount)}
                </strong>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function OrderDrawerFooter({
  order,
  mode,
  canShip,
  afterSalesBlocked = false,
  remaining = 1,
  busy,
  submitBusy,
  onModeChange,
  onOpenDocument,
  onConfirmShipment,
  onClose,
}: {
  order: Order;
  mode: DrawerMode;
  canShip: boolean;
  afterSalesBlocked?: boolean;
  remaining?: number;
  busy: boolean;
  submitBusy?: boolean;
  onModeChange: (mode: DrawerMode) => void;
  onOpenDocument?: () => void;
  onConfirmShipment: () => void;
  onClose: () => void;
}) {
  const isSubmitting = submitBusy ?? busy;
  const shipDisabled = !canShip || afterSalesBlocked || remaining <= 0;
  return (
    <div className="flex items-center justify-end gap-2">
      {mode === "detail" ? (
        <Space>
          <Button disabled={busy} onClick={onClose}>
            关闭
          </Button>
          {onOpenDocument && (
            <Button disabled={busy} onClick={onOpenDocument}>
              采购确认单
            </Button>
          )}
          {isOrderAwaitingShipment(order) &&
            (order.delivery === "自提" ? (
              <>
                <Button
                  disabled={shipDisabled || busy}
                  onClick={() => onModeChange("ship")}
                >
                  分批 / 改效期备货
                </Button>
                <Button
                  type="primary"
                  loading={isSubmitting}
                  disabled={shipDisabled || busy}
                  onClick={onConfirmShipment}
                >
                  {isSubmitting
                    ? "通知中…"
                    : afterSalesBlocked
                      ? "售后冻结禁发"
                      : canShip
                        ? isOrderPartiallyShipped(order)
                          ? "继续备货"
                          : "备妥通知自提"
                        : "无发货权限"}
                </Button>
              </>
            ) : (
              <Button
                type="primary"
                disabled={shipDisabled || busy}
                onClick={() => onModeChange("ship")}
              >
                {afterSalesBlocked
                  ? "售后冻结禁发"
                  : canShip
                    ? isOrderPartiallyShipped(order)
                      ? "继续发货"
                      : "去发货"
                    : "无发货权限"}
              </Button>
            ))}
        </Space>
      ) : (
        <Space>
          <Button disabled={busy} onClick={() => onModeChange("detail")}>
            返回详情
          </Button>
          <Button
            type="primary"
            loading={isSubmitting}
            disabled={shipDisabled || busy}
            onClick={onConfirmShipment}
          >
            {isSubmitting
              ? "提交中…"
              : afterSalesBlocked
                ? "售后冻结禁发"
                : order.delivery === "自提"
                  ? "确认备妥自提"
                  : "确认发货"}
          </Button>
        </Space>
      )}
    </div>
  );
}
