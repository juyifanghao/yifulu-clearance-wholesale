import type { FormEvent } from "react";
import { ArrowRightOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Input,
  InputNumber,
  Modal,
  Segmented,
  Space,
  Tag,
} from "antd";
import { CopyId } from "../../../components/primitives";
import type { Product, ToastMessage } from "../../../types";
import {
  STOCK_REASON_PRESETS,
  computeInventoryAdjustPreview,
  defaultAdjustDirForProduct,
  defaultAdjustQtyForProduct,
  defaultAdjustReasonForDir,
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

/** 库存调整弹窗子组件（Ant Design v6 Modal + Segmented + InputNumber） */
export function InventoryAdjustModal({
  adjustTarget: controlledTarget,
  target: legacyTarget,
  adjustDir: controlledDir,
  adjustQty: controlledQty,
  adjustReason: controlledReason,
  adjustBusy = false,
  adjustError = "",
  previewStock: controlledPreviewStock,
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
  const previewStock =
    controlledPreviewStock ??
    (adjustTarget
      ? computeInventoryAdjustPreview(adjustTarget.stock, adjustDir, adjustQty)
          .previewStock
      : 0);
  const subDisabled = adjustTarget
    ? isInventoryAdjustSubDisabled(adjustTarget)
    : false;

  return (
    <Modal
      open={Boolean(adjustTarget)}
      title={adjustTarget ? `调整商品库存 · ${adjustTarget.title}` : "调整库存"}
      onCancel={() => !adjustBusy && onClose()}
      footer={null}
      destroyOnHidden
    >
      {adjustTarget && (
        <form
          className="space-y-4"
          onSubmit={(event) => void onSubmit?.(event)}
        >
          <div className="text-dense text-ink-muted">
            库存编号 <CopyId id={adjustTarget.stockId ?? adjustTarget.id} /> ·
            当前可售 <strong>{adjustTarget.stock}</strong>{" "}
            {adjustTarget.unit ?? "件"}
          </div>

          <Segmented<InventoryAdjustDirection>
            block
            value={adjustDir}
            options={[
              { label: "+ 入库增加", value: "add" },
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
                step={1}
                precision={0}
                value={adjustQty ? Number(adjustQty) : null}
                onChange={(val) =>
                  onChangeQty?.(val == null ? "" : String(val))
                }
                className="w-full"
              />
            </div>
            <div>
              <div className="mb-1 text-console font-medium text-ink-primary">
                调整后预计可售库存
              </div>
              <div className="flex h-8 items-center gap-2 rounded-md border border-line bg-canvas-subtle px-3 text-console">
                <span className="text-ink-muted">{adjustTarget.stock}</span>
                <ArrowRightOutlined className="text-2xs text-ink-muted" />
                <strong className="text-ink-primary">{previewStock}</strong>
                <span className="text-caption text-ink-muted">
                  {adjustTarget.unit ?? "件"}
                </span>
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
                onChange={(event) => onChangeReason?.(event.target.value)}
                placeholder="例如：日常到货入库补货"
              />
            </div>
          </div>

          {adjustError && <Alert type="error" showIcon title={adjustError} />}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button disabled={adjustBusy} onClick={onClose}>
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
