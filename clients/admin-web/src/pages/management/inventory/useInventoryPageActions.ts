import { useState, type FormEvent } from "react";
import { api } from "../../../services/api";
import type { Product, ToastMessage } from "../../../types";
import {
  STOCK_REASON_PRESETS,
  computeInventoryAdjustPreview,
  defaultAdjustDirForProduct,
  defaultAdjustQtyForProduct,
  defaultAdjustReasonForDir,
  formatInventoryAdjustSuccessMessage,
  isInventoryAdjustDirty,
  resolveInventoryAdjustDirectionReason,
  validateInventoryAdjustInput,
  type InventoryAdjustDirection,
} from "./inventoryPageModel";

interface InventoryAdjustDraft {
  target: Product;
  direction: InventoryAdjustDirection;
  qty: string;
  reason: string;
}

export interface UseInventoryPageActionsOptions {
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}

export interface InventoryPageActionsState {
  adjustTarget: Product | null;
  adjustDir: InventoryAdjustDirection;
  adjustQty: string;
  adjustReason: string;
  adjustBusy: boolean;
  adjustError: string;
  previewStock: number;
  isDirty: boolean;
  openAdjustModal: (product: Product) => void;
  closeAdjustModal: () => void;
  changeAdjustDir: (nextDir: InventoryAdjustDirection) => void;
  setAdjustQty: (qty: string) => void;
  setAdjustReason: (reason: string) => void;
  submitAdjustInventory: (event: FormEvent) => Promise<void>;
}

/** 封装库存调整弹窗草稿状态、提交忙态锁与回调刷新 */
export function useInventoryPageActions({
  onProductUpdated,
  onNotify,
}: UseInventoryPageActionsOptions): InventoryPageActionsState {
  const [draft, setDraft] = useState<InventoryAdjustDraft | null>(null);
  const [adjustBusy, setAdjustBusy] = useState(false);
  const [adjustError, setAdjustError] = useState("");

  const adjustTarget = draft?.target ?? null;
  const adjustDir = draft?.direction ?? "add";
  const adjustQty = draft?.qty ?? "10";
  const adjustReason = draft?.reason ?? STOCK_REASON_PRESETS[0];

  const previewStock = adjustTarget
    ? computeInventoryAdjustPreview(adjustTarget.stock, adjustDir, adjustQty)
        .previewStock
    : 0;
  const isDirty = isInventoryAdjustDirty(
    adjustTarget,
    adjustQty,
    adjustReason,
    adjustDir,
  );

  const openAdjustModal = (product: Product) => {
    const initialDir = defaultAdjustDirForProduct(product);
    setAdjustError("");
    setDraft({
      target: product,
      direction: initialDir,
      qty: defaultAdjustQtyForProduct(product),
      reason: defaultAdjustReasonForDir(initialDir),
    });
  };

  const closeAdjustModal = () => {
    if (!adjustBusy) {
      setDraft(null);
    }
  };

  const changeAdjustDir = (nextDir: InventoryAdjustDirection) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            direction: nextDir,
            reason: resolveInventoryAdjustDirectionReason(nextDir, prev.reason),
          }
        : prev,
    );
  };

  const setAdjustQty = (qty: string) => {
    setDraft((prev) => (prev ? { ...prev, qty } : prev));
  };

  const setAdjustReason = (reason: string) => {
    setDraft((prev) => (prev ? { ...prev, reason } : prev));
  };

  const submitAdjustInventory = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || adjustBusy) return;
    const validation = validateInventoryAdjustInput(
      draft.target,
      draft.direction,
      draft.qty,
      draft.reason,
    );
    if (!validation.valid) {
      setAdjustError(validation.error);
      return;
    }

    setAdjustBusy(true);
    setAdjustError("");
    try {
      const updated = await api.adjustInventory(
        draft.target,
        validation.signedDelta,
        validation.reason,
      );
      onProductUpdated?.(updated);
      onNotify?.(
        formatInventoryAdjustSuccessMessage(
          updated,
          draft.direction,
          validation.parsedQty,
        ),
        "success",
      );
      setDraft(null);
    } catch (cause) {
      setAdjustError(
        cause instanceof Error ? cause.message : "库存调整失败，请重试",
      );
    } finally {
      setAdjustBusy(false);
    }
  };

  return {
    adjustTarget,
    adjustDir,
    adjustQty,
    adjustReason,
    adjustBusy,
    adjustError,
    previewStock,
    isDirty,
    openAdjustModal,
    closeAdjustModal,
    changeAdjustDir,
    setAdjustQty,
    setAdjustReason,
    submitAdjustInventory,
  };
}
