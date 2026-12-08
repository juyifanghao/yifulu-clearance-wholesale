import type { FormEvent } from "react";
import { ModalDialog, PresetReasonPills } from "../../../components/Overlays";
import { CopyId, Icon } from "../../../components/ui";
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

/** 库存调整无状态弹窗子组件（兼容受控模式与独立 target 渲染） */
export function InventoryAdjustModal({
  adjustTarget: controlledTarget,
  target: legacyTarget,
  adjustDir: controlledDir,
  adjustQty: controlledQty,
  adjustReason: controlledReason,
  adjustBusy = false,
  adjustError = "",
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
  const previewStock =
    controlledPreviewStock ??
    (adjustTarget
      ? computeInventoryAdjustPreview(adjustTarget.stock, adjustDir, adjustQty)
          .previewStock
      : 0);

  return (
    <ModalDialog
      open={Boolean(adjustTarget)}
      dirty={isDirty}
      busy={adjustBusy}
      title={
        adjustTarget ? `调整商品库存 · ${adjustTarget.title}` : "调整库存"
      }
      subtitle={
        adjustTarget ? (
          <span>
            库存编号 <CopyId id={adjustTarget.stockId ?? adjustTarget.id} /> ·
            当前可售 <b>{adjustTarget.stock}</b> {adjustTarget.unit ?? "件"}
          </span>
        ) : undefined
      }
      onClose={onClose}
    >
      {adjustTarget && (
        <form onSubmit={(event) => void onSubmit?.(event)}>
          <div className="segmented modal-segmented">
            <button
              type="button"
              className={adjustDir === "add" ? "selected" : ""}
              onClick={() => onChangeDir?.("add")}
            >
              + 入库增加
            </button>
            <button
              type="button"
              disabled={isInventoryAdjustSubDisabled(adjustTarget)}
              title={
                isInventoryAdjustSubDisabled(adjustTarget)
                  ? "整批买断清仓批次固定为 1 批，不支持出库核减"
                  : undefined
              }
              className={adjustDir === "sub" ? "selected" : ""}
              onClick={() => onChangeDir?.("sub")}
            >
              - 出库核减
            </button>
          </div>

          <div className="form-grid mt-14">
            <label className="form-field">
              <span>
                {adjustDir === "add" ? "入库增加数量" : "出库核减数量"}{" "}
                <em>*</em>
              </span>
              <input
                type="number"
                min={1}
                step={1}
                value={adjustQty}
                onChange={(event) => onChangeQty?.(event.target.value)}
              />
            </label>
            <div className="form-field">
              <span>调整后预计可售库存</span>
              <div className="stock-preview-pill">
                <span>{adjustTarget.stock}</span>
                <Icon name="arrow" size={14} />
                <strong>{previewStock}</strong>
                <small>{adjustTarget.unit ?? "件"}</small>
              </div>
            </div>
          </div>

          <div className="mt-14">
            <PresetReasonPills
              options={[...STOCK_REASON_PRESETS]}
              value={adjustReason}
              onSelect={(value) => onChangeReason?.(value)}
              label="盘点事由："
            />
            <label className="form-field mt-10">
              <span>
                调整原因说明 <em>*</em>
              </span>
              <input
                value={adjustReason}
                onChange={(event) => onChangeReason?.(event.target.value)}
                placeholder="例如：日常到货入库补货"
              />
            </label>
          </div>

          {adjustError && (
            <div className="form-error">
              <Icon name="alert" size={15} />
              <span>{adjustError}</span>
            </div>
          )}

          <div className="modal-form-actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={adjustBusy}
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={adjustBusy}
            >
              {adjustBusy ? "提交保存中…" : "确认更新库存"}
            </button>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}
