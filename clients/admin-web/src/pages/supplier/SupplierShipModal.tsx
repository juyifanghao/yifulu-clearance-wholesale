import type { FormEvent } from "react";
import { Alert, Button, Input, Modal, Space } from "antd";
import { shortCode } from "../../components/ui";
import type { FulfillmentDispatchItem, HealthStatus } from "../../types";
import { WaybillPreviewCard } from "../../components/console/WaybillPreviewCard";
import { CARRIER_PRESETS, type ShipModalState } from "./supplierPortalModel";

export function SupplierShipModal({
  shipState,
  shipDirty,
  busy,
  waybillBusy,
  modalError,
  copiedId,
  health,
  onPatch,
  onToggleSplitLines,
  onLineQtyChange,
  onCopyAddress,
  onIssueWaybill,
  onRequestClose,
  onDiscardClose,
  onSubmit,
}: {
  shipState: ShipModalState;
  shipDirty: boolean;
  busy: boolean;
  waybillBusy: boolean;
  modalError: string;
  copiedId: string | null;
  health: HealthStatus | null;
  onPatch: (patch: Partial<ShipModalState>) => void;
  onToggleSplitLines: () => void;
  onLineQtyChange: (lineId: string, value: string) => void;
  onCopyAddress: (d: FulfillmentDispatchItem) => void;
  onIssueWaybill: () => void;
  onRequestClose: () => void;
  onDiscardClose: () => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const shipModal = shipState.item;
  const remainingTotal = shipModal
    ? shipModal.lines.reduce((sum, l) => sum + (shipModal.shippableQty?.[l.lineId] ?? 0), 0)
    : 0;

  const anyBusy = busy || waybillBusy;

  return (
    <Modal
      open={Boolean(shipModal)}
      width={640}
      destroyOnHidden
      mask={{ closable: !anyBusy }}
      closable={!anyBusy}
      keyboard={!anyBusy}
      onCancel={onRequestClose}
      title={
        shipModal ? (
          <div>
            <div className="text-base font-semibold text-ink-primary">
              代发录单发货 · #{shortCode(shipModal.id)}
            </div>
            <div className="text-dense font-normal text-ink-muted">
              关联订单 #{shortCode(shipModal.orderId)}
            </div>
          </div>
        ) : null
      }
      footer={
        <div className="space-y-2.5">
          {shipDirty && shipState.dirtyConfirm && (
            <div
              role="alertdialog"
              aria-label="未保存修改关闭确认"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-warning bg-status-warning-soft px-3 py-2 text-left"
            >
              <span className="text-console font-medium text-ink-primary">
                运单号尚未提交发货，确认关闭并放弃填写内容吗？
              </span>
              <Space size={6}>
                <Button
                  size="small"
                  disabled={anyBusy}
                  onClick={() => onPatch({ dirtyConfirm: false })}
                >
                  继续填写
                </Button>
                <Button
                  size="small"
                  danger
                  type="primary"
                  disabled={anyBusy}
                  onClick={onDiscardClose}
                >
                  放弃关闭
                </Button>
              </Space>
            </div>
          )}
          <div className="flex justify-end">
            <Space>
              <Button disabled={anyBusy} onClick={onRequestClose}>取消</Button>
              <Button type="primary" htmlType="submit" form="supplier-ship-form" loading={busy}>
                {busy ? "提交中…" : "确认发货"}
              </Button>
            </Space>
          </div>
        </div>
      }
    >
      {shipModal && (
        <form id="supplier-ship-form" noValidate onSubmit={onSubmit} className="space-y-3.5 pt-1">

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-canvas-subtle px-3 py-2 text-console">
            <span className="text-ink-secondary">
              收件地址：{shipModal.receiver} {shipModal.phone} {shipModal.address}
            </span>
            <Button size="small" type="link" onClick={() => onCopyAddress(shipModal)}>
              {copiedId === shipModal.id ? "已复制" : "复制收件信息"}
            </Button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CARRIER_PRESETS.map((item) => (
              <Button
                key={item}
                size="small"
                type={shipState.carrier === item ? "primary" : "default"}
                onClick={() => onPatch({ carrier: item })}
              >
                {item}
              </Button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                快递物流公司 <em className="not-italic text-status-danger">*</em>
              </span>
              <Input
                value={shipState.carrier}
                onChange={(e) => onPatch({ carrier: e.target.value })}
                placeholder="选择或输入快递公司"
                aria-label="快递物流公司"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                快递运单号 <em className="not-italic text-status-danger">*</em>
              </span>
              <Input
                value={shipState.trackingNo}
                onChange={(e) => onPatch({ trackingNo: e.target.value })}
                placeholder="粘贴或扫码录入运单号"
                aria-label="快递运单号"
              />
            </label>
          </div>

          {health?.waybillConfigured && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-brand-merchant-border bg-brand-merchant-soft px-3 py-2 text-dense">
              <span className="font-medium text-ink-secondary">
                {health.waybillProvider === "SIMULATOR" ? "模拟电子面单沙箱" : "在线电子面单"}
              </span>
              <Button size="small" loading={waybillBusy} disabled={busy} onClick={onIssueWaybill}>
                {waybillBusy
                  ? "取号中…"
                  : health.waybillProvider === "SIMULATOR"
                    ? "一键获取模拟电子面单"
                    : "一键获取电子面单"}
              </Button>
            </div>
          )}

          {shipState.issuedWaybill && <WaybillPreviewCard waybill={shipState.issuedWaybill} />}

          <div className="rounded-lg border border-line bg-canvas-subtle p-3">
            <div className="flex items-center justify-between gap-2 text-console">
              <span>默认整单齐发：共 <b>{remainingTotal}</b> 件待发商品</span>
              <Button size="small" type="link" onClick={onToggleSplitLines}>
                {shipState.splitLines ? "收起分批明细" : "拆单分批发货"}
              </Button>
            </div>
            {shipState.splitLines && (
              <div className="mt-3 space-y-2 border-t border-line pt-2.5">
                {shipModal.lines.map((line) => {
                  const remaining = shipModal.shippableQty?.[line.lineId] ?? 0;
                  return (
                    <div key={line.lineId} className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-ink-primary">
                          {line.title}{line.supplierSkuCode ? ` (${line.supplierSkuCode})` : ""}
                        </div>
                        <div className="text-dense text-ink-muted">
                          已付待核实 {shipModal.pendingAttributionQty?.[line.lineId] ?? 0} 件（可能占未发{" "}
                          {shipModal.pendingUnshippedQty?.[line.lineId] ?? 0}） · 安全可发 {remaining} 件
                        </div>
                      </div>
                      <Input
                        type="number"
                        min={0}
                        max={remaining}
                        suffix="件"
                        value={shipState.lineQtys[line.lineId] ?? "0"}
                        onChange={(e) => onLineQtyChange(line.lineId, e.target.value)}
                        aria-label={`${line.title}发货数量`}
                        className="w-28 shrink-0"
                        style={{ width: 112 }}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {modalError && <Alert type="error" showIcon title={modalError} />}
        </form>
      )}
    </Modal>
  );
}
