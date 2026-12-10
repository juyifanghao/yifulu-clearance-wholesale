import { useState, type FormEvent } from "react";
import { useAdjustInventoryMutation } from "../../../queries/platform/platformCatalogQueries";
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
  liveUserId?: string;
  scope?: "platform" | "merchant";
  merchantId?: string;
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
  submitAdjustInventory: (event: FormEvent) => void;
}

/** 封装库存调整弹窗草稿状态、useCommandMutation 同步防双点锁与缓存失效 */
export function useInventoryPageActions({
  liveUserId,
  scope = "platform",
  merchantId,
  onProductUpdated,
  onNotify,
}: UseInventoryPageActionsOptions): InventoryPageActionsState {
  const [draft, setDraft] = useState<InventoryAdjustDraft | null>(null);
  const [adjustError, setAdjustError] = useState("");

  const adjustTarget = draft?.target ?? null;
  const adjustDir = draft?.direction ?? "add";
  const adjustQty = draft?.qty ?? "10";
  const adjustReason = draft?.reason ?? STOCK_REASON_PRESETS[0];

  const adjustMutation = useAdjustInventoryMutation(liveUserId, {
    onSuccess: (updated, vars) => {
      onProductUpdated?.(updated);
      onNotify?.(
        formatInventoryAdjustSuccessMessage(
          updated,
          vars.signedDelta >= 0 ? "add" : "sub",
          Math.abs(vars.signedDelta),
        ),
        "success",
      );
      setDraft(null);
    },
    onError: (cause) => {
      setAdjustError(
        cause instanceof Error ? cause.message : "库存调整失败，请重试",
      );
    },
  });

  const adjustBusy = adjustMutation.isPending;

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

  const submitAdjustInventory = (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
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
    setAdjustError("");
    adjustMutation.submit({
      product: draft.target,
      signedDelta: validation.signedDelta,
      reason: validation.reason,
      scope,
      merchantId,
    });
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
