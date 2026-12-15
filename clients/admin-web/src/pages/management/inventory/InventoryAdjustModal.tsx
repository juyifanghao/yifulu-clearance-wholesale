import { useEffect, useState, type FormEvent } from "react";
import { ArrowRightOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  InputNumber,
  Modal,
  Row,
  Segmented,
  Space,
  Statistic,
  Tag,
} from "antd";
import { CopyId } from "../../../components/primitives";
import type { Product, ToastMessage } from "../../../types";
import {
  INVENTORY_ADJUST_REASON_MAX_LENGTH,
  MAX_INVENTORY_ON_HAND,
  STOCK_REASON_PRESETS,
  computeInventoryAdjustPreview,
  defaultAdjustDirForProduct,
  defaultAdjustQtyForProduct,
  defaultAdjustReasonForDir,
  isInventoryAdjustAddDisabled,
  isInventoryAdjustSubDisabled,
  type InventoryAdjustDirection,
} from "./inventoryPageModel";

export interface InventoryAdjustModalProps {
  adjustTarget?: Product | null;
  target?: Product | null;
  adjustDir?: InventoryAdjustDirection;
  adjustQty?: string;
  adjustReason?: string;
  adjustBusy?: boolean;
  adjustError?: string;
  inventoryLoading?: boolean;
  previewStock?: number;
  isDirty?: boolean;
  onClose: () => void;
  onChangeDir?: (nextDir: InventoryAdjustDirection) => void;
  onChangeQty?: (qty: string) => void;
  onChangeReason?: (reason: string) => void;
  onSubmit?: (event: FormEvent) => Promise<void> | void;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 库存调整弹窗子组件（Ant Design v6 Modal + 实时实库快照 + 脏关闭守护） */
export function InventoryAdjustModal({
  adjustTarget: controlledTarget,
  target: legacyTarget,
  adjustDir: controlledDir,
  adjustQty: controlledQty,
  adjustReason: controlledReason,
  adjustBusy = false,
  adjustError = "",
  inventoryLoading = false,
  previewStock: controlledPreviewStock,
  isDirty = false,
  onClose,
  onChangeDir,
  onChangeQty,
  onChangeReason,
  onSubmit,
}: InventoryAdjustModalProps) {
  const adjustTarget = controlledTarget ?? legacyTarget ?? null;
  const adjustDir = controlledDir ?? defaultAdjustDirForProduct(adjustTarget);
  const adjustQty =
    controlledQty ??
    (adjustTarget ? defaultAdjustQtyForProduct(adjustTarget) : "10");
  const adjustReason = controlledReason ?? defaultAdjustReasonForDir(adjustDir);

  const reserved = adjustTarget?.reserved ?? 0;
  const onHand = adjustTarget
    ? (adjustTarget.onHand ?? adjustTarget.stock + reserved)
    : 0;
  const available = adjustTarget ? adjustTarget.stock : 0;
  const unit = adjustTarget?.unit ?? "件";

  const preview = computeInventoryAdjustPreview(
    available,
    adjustDir,
    adjustQty,
  );
  const previewStock = controlledPreviewStock ?? preview.previewStock;
  const previewOnHand = Math.max(0, onHand + preview.signedDelta);

  const addDisabled = adjustTarget
    ? isInventoryAdjustAddDisabled(adjustTarget)
    : false;
  const subDisabled = adjustTarget
    ? isInventoryAdjustSubDisabled(adjustTarget)
    : false;

  const [confirmingClose, setConfirmingClose] = useState(false);

  useEffect(() => {
    if ((!isDirty || !adjustTarget) && confirmingClose) {
      setConfirmingClose(false);
    }
  }, [isDirty, adjustTarget, confirmingClose]);

  const requestClose = () => {
    if (adjustBusy) return;
    if (isDirty) {
      setConfirmingClose(true);
      return;
    }
    setConfirmingClose(false);
    onClose();
  };

  const handleConfirmDiscard = () => {
    if (adjustBusy) return;
    setConfirmingClose(false);
    onClose();
  };

  return (
    <Modal
      open={Boolean(adjustTarget)}
      title={adjustTarget ? `调整商品库存 · ${adjustTarget.title}` : "调整库存"}
      closable={!adjustBusy}
      mask={{ closable: !adjustBusy }}
      keyboard={!adjustBusy}
      onCancel={requestClose}
      footer={null}
      destroyOnHidden
    >
      {adjustTarget && (
        <form
          className="space-y-4"
          onSubmit={(event) => void onSubmit?.(event)}
        >
          <div className="text-dense text-ink-muted">
            库存编号 <CopyId id={adjustTarget.stockId ?? adjustTarget.id} />
          </div>

          <Row gutter={[10, 10]}>
            <Col span={12}>
              <Card size="small" className="border-line bg-canvas-subtle">
                <Statistic
                  title={
                    <span className="text-caption text-ink-muted">实物在库</span>
                  }
                  value={inventoryLoading ? "…" : onHand}
                />
              </Card>
            </Col>
            <Col span={12}>
              <Card size="small" className="border-line bg-canvas-subtle">
                <Statistic
                  title={
                    <span className="text-caption text-ink-muted">锁定待发</span>
                  }
                  value={inventoryLoading ? "…" : reserved}
                />
              </Card>
            </Col>
            <Col span={12}>
              <Card size="small" className="border-line bg-canvas-subtle">
                <Statistic
                  title={
                    <span className="text-caption text-ink-muted">当前可售</span>
                  }
                  value={inventoryLoading ? "…" : available}
                />
              </Card>
            </Col>
            <Col span={12}>
              <Card
                size="small"
                className="border-brand-merchant-border bg-brand-merchant-soft"
              >
                <Statistic
                  title={
                    <span className="text-caption text-ink-secondary">
                      调整后预计可售
                    </span>
                  }
                  value={`${previewStock.toLocaleString()} ${unit}`}
                />
              </Card>
            </Col>
          </Row>

          <Segmented<InventoryAdjustDirection>
            block
            value={adjustDir}
            options={[
              {
                label: "+ 入库增加",
                value: "add",
                disabled: addDisabled,
              },
              {
                label: "- 出库核减",
                value: "sub",
                disabled: subDisabled,
              },
            ]}
            onChange={(val) => onChangeDir?.(val)}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 text-console font-medium text-ink-primary">
                {adjustDir === "add" ? "入库增加数量" : "出库核减数量"}{" "}
                <span className="text-status-danger">*</span>
              </div>
              <InputNumber
                min={1}
                max={MAX_INVENTORY_ON_HAND}
                step={1}
                precision={0}
                value={adjustQty ? Number(adjustQty) : null}
                onChange={(val) =>
                  onChangeQty?.(val == null ? "" : String(val))
                }
                aria-label={
                  adjustDir === "add" ? "入库增加数量" : "出库核减数量"
                }
                className="w-full"
              />
            </div>
            <div>
              <div className="mb-1 text-console font-medium text-ink-primary">
                调整后实物在库
              </div>
              <div className="flex h-8 items-center gap-2 rounded-md border border-line bg-canvas-subtle px-3 text-console">
                <span className="text-ink-muted">
                  {onHand.toLocaleString()}
                </span>
                <ArrowRightOutlined className="text-2xs text-ink-muted" />
                <strong className="text-ink-primary">
                  {previewOnHand.toLocaleString()}
                </strong>
                <span className="text-caption text-ink-muted">{unit}</span>
              </div>
              <div className="mt-1 text-caption text-ink-muted">
                实物在库上限 {MAX_INVENTORY_ON_HAND.toLocaleString()} {unit}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-dense text-ink-muted">盘点事由：</div>
            <Space size={[6, 6]} wrap>
              {STOCK_REASON_PRESETS.map((preset) => (
                <Tag
                  key={preset}
                  color={adjustReason.trim() === preset ? "blue" : "default"}
                  className="m-0 cursor-pointer"
                  onClick={() => onChangeReason?.(preset)}
                >
                  {preset}
                </Tag>
              ))}
            </Space>
            <div>
              <div className="mb-1 text-console font-medium text-ink-primary">
                调整原因说明 <span className="text-status-danger">*</span>
              </div>
              <Input
                value={adjustReason}
                maxLength={INVENTORY_ADJUST_REASON_MAX_LENGTH}
                showCount
                onChange={(event) => onChangeReason?.(event.target.value)}
                placeholder="例如：日常到货入库补货"
                aria-label="调整原因说明"
              />
            </div>
          </div>

          {adjustError && (
            <Alert type="error" showIcon role="alert" title={adjustError} />
          )}

          {confirmingClose && (
            <div
              role="alertdialog"
              aria-label="未保存修改关闭确认"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-warning bg-status-warning-soft px-3 py-2"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="text-console font-medium text-ink-primary">
                  当前表单有未保存的修改，确认放弃并关闭吗？
                </div>
                <div className="text-caption text-ink-secondary">
                  关闭后尚未提交的编辑内容将被丢弃。
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  size="small"
                  disabled={adjustBusy}
                  onClick={() => setConfirmingClose(false)}
                >
                  继续编辑
                </Button>
                <Button
                  size="small"
                  danger
                  type="primary"
                  disabled={adjustBusy}
                  onClick={handleConfirmDiscard}
                >
                  放弃修改并关闭
                </Button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button disabled={adjustBusy} onClick={requestClose}>
              取消
            </Button>
            <Button type="primary" htmlType="submit" loading={adjustBusy}>
              确认更新库存
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
