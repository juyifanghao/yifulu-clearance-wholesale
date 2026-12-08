import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../../services/api";
import type { Product, ToastMessage } from "../../../types";
import { ModalDialog, PresetReasonPills } from "../../../components/Overlays";
import { CopyId, Icon } from "../../../components/ui";
import {
  canReduceInventoryStock,
  isQuotaOnlyRestock,
  validateInventoryAdjustment,
} from "../../../domain/managementConsole";

const STOCK_REASON_PRESETS = [
  "日常入库补货",
  "线下出库核减",
  "盘点损溢校准",
  "退货验收入库",
];

function defaultAdjustDirFor(product: Product | null): "add" | "sub" {
  if (!product) return "add";
  return isQuotaOnlyRestock(product) &&
    (product.refundRestockQuota ?? 0) <= 0 &&
    canReduceInventoryStock(product)
    ? "sub"
    : "add";
}

function defaultAdjustQtyFor(product: Product | null): string {
  return product?.mode === "clearance" ? "1" : "10";
}

function defaultAdjustReasonFor(dir: "add" | "sub"): string {
  return STOCK_REASON_PRESETS[dir === "sub" ? 1 : 0];
}

export function InventoryAdjustModal({
  target,
  onClose,
  onProductUpdated,
  onNotify,
}: {
  target: Product | null;
  onClose: () => void;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [adjustDir, setAdjustDir] = useState<"add" | "sub">(() =>
    defaultAdjustDirFor(target),
  );
  const [adjustQty, setAdjustQty] = useState(() => defaultAdjustQtyFor(target));
  const [adjustReason, setAdjustReason] = useState(() =>
    defaultAdjustReasonFor(defaultAdjustDirFor(target)),
  );
  const [adjustBusy, setAdjustBusy] = useState(false);
  const [adjustError, setAdjustError] = useState("");

  useEffect(() => {
    if (!target) return;
    const initialDir = defaultAdjustDirFor(target);
    setAdjustError("");
    setAdjustDir(initialDir);
    setAdjustQty(defaultAdjustQtyFor(target));
    setAdjustReason(defaultAdjustReasonFor(initialDir));
  }, [target]);

  const parsedQty = Math.max(0, Math.floor(Number(adjustQty) || 0));
  const signedDelta = adjustDir === "add" ? parsedQty : -parsedQty;
  const previewStock = target ? Math.max(0, target.stock + signedDelta) : 0;
  const defaultDir = defaultAdjustDirFor(target);
  const defaultReason = defaultAdjustReasonFor(defaultDir);

  const submitAdjustInventory = async (event: FormEvent) => {
    event.preventDefault();
    if (!target || adjustBusy) return;
    const validationError = validateInventoryAdjustment({
      product: target,
      direction: adjustDir,
      quantity: parsedQty,
      reason: adjustReason,
    });
    if (validationError) {
      setAdjustError(validationError);
      return;
    }
    setAdjustBusy(true);
    setAdjustError("");
    try {
      const updated = await api.adjustInventory(
        target,
        signedDelta,
        adjustReason,
      );
      onProductUpdated?.(updated);
      onNotify?.(
        `「${updated.title}」库存已${adjustDir === "add" ? `增加 ${parsedQty}` : `核减 ${parsedQty}`}，当前可售 ${updated.stock}`,
        "success",
      );
      onClose();
    } catch (cause) {
      setAdjustError(
        cause instanceof Error ? cause.message : "库存调整失败，请重试",
      );
    } finally {
      setAdjustBusy(false);
    }
  };

  return (
    <ModalDialog
      open={Boolean(target)}
      dirty={Boolean(
        target &&
          (adjustDir !== defaultDir ||
            adjustQty !== defaultAdjustQtyFor(target) ||
            adjustReason.trim() !== defaultReason),
      )}
      busy={adjustBusy}
      title={target ? `调整商品库存 · ${target.title}` : "调整库存"}
      subtitle={
        target ? (
          <span>
            库存编号 <CopyId id={target.stockId ?? target.id} /> · 当前可售{" "}
            <b>{target.stock}</b> {target.unit ?? "件"}
          </span>
        ) : undefined
      }
      onClose={() => !adjustBusy && onClose()}
    >
      {target && (
        <form onSubmit={submitAdjustInventory}>
          <div className="segmented modal-segmented">
            <button
              type="button"
              className={adjustDir === "add" ? "selected" : ""}
              onClick={() => {
                setAdjustDir("add");
                if (adjustReason === "线下出库核减") {
                  setAdjustReason("日常入库补货");
                }
              }}
            >
              + 入库增加
            </button>
            <button
              type="button"
              disabled={!canReduceInventoryStock(target)}
              title={
                !canReduceInventoryStock(target)
                  ? "整批买断清仓批次固定为 1 批，不支持出库核减"
                  : undefined
              }
              className={adjustDir === "sub" ? "selected" : ""}
              onClick={() => {
                setAdjustDir("sub");
                if (adjustReason === "日常入库补货") {
                  setAdjustReason("线下出库核减");
                }
              }}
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
                onChange={(e) => setAdjustQty(e.target.value)}
              />
            </label>
            <div className="form-field">
              <span>调整后预计可售库存</span>
              <div className="stock-preview-pill">
                <span>{target.stock}</span>
                <Icon name="arrow" size={14} />
                <strong>{previewStock}</strong>
                <small>{target.unit ?? "件"}</small>
              </div>
            </div>
          </div>

          <div className="mt-14">
            <PresetReasonPills
              options={STOCK_REASON_PRESETS}
              value={adjustReason}
              onSelect={setAdjustReason}
              label="盘点事由："
            />
            <label className="form-field mt-10">
              <span>
                调整原因说明 <em>*</em>
              </span>
              <input
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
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
