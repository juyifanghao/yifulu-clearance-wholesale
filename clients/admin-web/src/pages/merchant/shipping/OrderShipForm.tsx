import { BarcodeOutlined } from "@ant-design/icons";
import { Alert, Button, Form, Input, InputNumber, Space, Tag } from "antd";
import { WaybillPreviewCard } from "../../../components/console/WaybillPreviewCard";
import type { HealthStatus, Order, OrderLineItem } from "../../../types";
import {
  CARRIER_PILLS,
  sanitizeSplitQuantity,
  type OrderShipFormState,
} from "./orderDrawerModel";
import { availableToShip } from "./shippingHelpers";

export function OrderShipForm({
  order,
  lines,
  remaining,
  canShip,
  afterSalesBlocked = false,
  health,
  shipForm,
  onPatchForm,
  onToggleSplitShipping,
  onQuantityChange,
  onIssueWaybill,
}: {
  order: Order;
  lines: OrderLineItem[];
  remaining: number;
  canShip: boolean;
  afterSalesBlocked?: boolean;
  health?: HealthStatus | null;
  shipForm: OrderShipFormState;
  onPatchForm: (patch: Partial<OrderShipFormState>) => void;
  onToggleSplitShipping: () => void;
  onQuantityChange: (lineId: string, value: number) => void;
  onIssueWaybill: () => void;
}) {
  return (
    <Form
      layout="vertical"
      component="div"
      disabled={afterSalesBlocked}
      className="space-y-4"
    >
      {order.delivery === "物流" ? (
        <div className="space-y-3 rounded-lg border border-line bg-surface p-3.5">
          <div className="space-y-2">
            <div className="text-dense font-semibold text-ink-primary">
              常用承运物流快捷选择
            </div>
            <Space size={[6, 6]} wrap>
              {CARRIER_PILLS.map((pill) => (
                <Tag
                  key={pill}
                  color={shipForm.carrier === pill ? "orange" : "default"}
                  className="m-0 cursor-pointer select-none"
                  onClick={() => onPatchForm({ carrier: pill })}
                >
                  {pill}
                </Tag>
              ))}
            </Space>
          </div>

          <Form.Item label="快递物流公司" required className="mb-0">
            <Input
              value={shipForm.carrier}
              maxLength={80}
              onChange={(event) => onPatchForm({ carrier: event.target.value })}
              placeholder="输入快递或快运公司名称"
              aria-label="快递物流公司"
            />
          </Form.Item>

          <Form.Item label="物流运单号" required className="mb-0">
            <Input
              value={shipForm.trackingNo}
              maxLength={100}
              onChange={(event) =>
                onPatchForm({ trackingNo: event.target.value })
              }
              placeholder="请填写真实物流单号"
              aria-label="物流运单号"
            />
          </Form.Item>

          {health?.waybillConfigured && canShip && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-canvas-subtle px-3 py-2">
              <span className="text-caption text-ink-secondary">
                {health.waybillProvider === "SIMULATOR"
                  ? "模拟电子面单沙箱（支持自动生成测试运单号）"
                  : "在线电子面单直连取号"}
              </span>
              <Button
                size="small"
                icon={<BarcodeOutlined />}
                loading={shipForm.waybillBusy}
                disabled={shipForm.busy}
                onClick={onIssueWaybill}
              >
                {shipForm.waybillBusy
                  ? "取号中…"
                  : health.waybillProvider === "SIMULATOR"
                    ? "一键获取模拟电子面单"
                    : "一键获取电子面单"}
              </Button>
            </div>
          )}

          {shipForm.issuedWaybill && (
            <WaybillPreviewCard waybill={shipForm.issuedWaybill} />
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 rounded-lg border border-line bg-surface p-3.5 sm:grid-cols-2">
          <Form.Item label="自提门店地点" required className="mb-0">
            <Input
              value={shipForm.pickupLocation}
              maxLength={500}
              onChange={(event) =>
                onPatchForm({ pickupLocation: event.target.value })
              }
              aria-label="自提门店地点"
            />
          </Form.Item>
          <Form.Item label="自提有效期（默认7天）" required className="mb-0">
            <Input
              type="datetime-local"
              value={shipForm.pickupExpiresAt}
              onChange={(event) =>
                onPatchForm({ pickupExpiresAt: event.target.value })
              }
              aria-label="自提有效期"
            />
          </Form.Item>
        </div>
      )}

      <div className="space-y-3 rounded-lg border border-line bg-canvas-subtle p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-dense text-ink-primary">
            本次可发：共 <strong>{remaining.toLocaleString()}</strong> 件
          </span>
          <Button
            size="small"
            type="link"
            className="h-auto p-0"
            onClick={onToggleSplitShipping}
          >
            {shipForm.splitShipping
              ? "收起分批设置"
              : order.delivery === "自提"
                ? "拆单分批备货"
                : "拆单分批发货"}
          </Button>
        </div>

        {shipForm.splitShipping && (
          <div className="space-y-2 border-t border-line pt-2.5">
            {lines.map((line) => {
              const max = availableToShip(line);
              return (
                <div
                  key={line.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-surface px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-dense font-medium text-ink-primary">
                      {line.title}
                    </div>
                    <div className="text-caption text-ink-muted">
                      待发 {max.toLocaleString()} 件
                    </div>
                  </div>
                  <Space size={6}>
                    <InputNumber
                      min={0}
                      max={max}
                      precision={0}
                      value={
                        Number.isFinite(shipForm.quantities[line.id])
                          ? shipForm.quantities[line.id]
                          : 0
                      }
                      aria-label={`${line.title}本次发货数量`}
                      onChange={(val) =>
                        onQuantityChange(line.id, sanitizeSplitQuantity(val, max))
                      }
                    />
                    <span className="text-caption text-ink-muted">件</span>
                  </Space>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {shipForm.error && (
        <Alert type="error" showIcon title={shipForm.error} />
      )}
    </Form>
  );
}
