import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMerchantInventoryItemQuery } from "../../../queries/merchantQueries";
import { useAdjustInventoryMutation } from "../../../queries/platform/platformCatalogQueries";
import type { Product, ToastMessage } from "../../../types";
import {
  STOCK_REASON_PRESETS,
  computeInventoryAdjustPreview,
  defaultAdjustDirForProduct,
  defaultAdjustQtyForProduct,
  defaultAdjustReasonForDir,
  formatInventoryAdjustSuccessMessage,
  isInventoryAdjustAddDisabled,
  isInventoryAdjustDirty,
  isInventoryAdjustSubDisabled,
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
  liveInventoryLoading: boolean;
  previewStock: number;
  isDirty: boolean;
  openAdjustModal: (product: Product) => void;
  closeAdjustModal: () => void;
  changeAdjustDir: (nextDir: InventoryAdjustDirection) => void;
  setAdjustQty: (qty: string) => void;
  setAdjustReason: (reason: string) => void;
  submitAdjustInventory: (event: FormEvent) => void;
}

/** 封装库存调整弹窗草稿状态、实时库存快照同步、useCommandMutation 同步防双点锁与缓存失效 */
export function useInventoryPageActions({
  liveUserId,
  scope = "platform",
  merchantId,
  onProductUpdated,
  onNotify,
}: UseInventoryPageActionsOptions): InventoryPageActionsState {
  const [draft, setDraft] = useState<InventoryAdjustDraft | null>(null);
  const [adjustError, setAdjustError] = useState("");

  const rawTarget = draft?.target ?? null;
  const targetStockId = rawTarget ? (rawTarget.stockId ?? rawTarget.id) : "";
  const targetMerchantId = merchantId ?? rawTarget?.merchantId;

  const liveInventoryQuery = useMerchantInventoryItemQuery(
    liveUserId,
    targetMerchantId,
    targetStockId,
    Boolean(rawTarget && targetStockId),
  );

  const liveSnapshot = liveInventoryQuery.data ?? null;
  const adjustTarget = useMemo<Product | null>(() => {
    if (!rawTarget) return null;
    if (liveSnapshot) {
      return {
        ...rawTarget,
        onHand: liveSnapshot.onHand,
        reserved: liveSnapshot.reserved,
        stock: Math.max(0, liveSnapshot.onHand - liveSnapshot.reserved),
        sold: liveSnapshot.sold,
        refundRestockQuota: liveSnapshot.refundRestockQuota,
        replenishable: liveSnapshot.replenishable,
        inventoryVersion: liveSnapshot.version,
      };
    }
    const reserved = rawTarget.reserved ?? 0;
    return {
      ...rawTarget,
      onHand: rawTarget.onHand ?? rawTarget.stock + reserved,
      reserved,
    };
  }, [rawTarget, liveSnapshot]);

  const adjustDir = draft?.direction ?? "add";
  const adjustQty = draft?.qty ?? "10";
  const adjustReason = draft?.reason ?? STOCK_REASON_PRESETS[0];

  useEffect(() => {
    if (!adjustTarget || !draft) return;
    const addDisabled = isInventoryAdjustAddDisabled(adjustTarget);
    const subDisabled = isInventoryAdjustSubDisabled(adjustTarget);
    if (draft.direction === "add" && addDisabled && !subDisabled) {
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              direction: "sub",
              reason: resolveInventoryAdjustDirectionReason("sub", prev.reason),
            }
          : prev,
      );
    } else if (draft.direction === "sub" && subDisabled && !addDisabled) {
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              direction: "add",
              reason: resolveInventoryAdjustDirectionReason("add", prev.reason),
            }
          : prev,
      );
    }
  }, [adjustTarget, draft]);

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
      setAdjustError("");
      setDraft(null);
    },
    onError: (cause) => {
      setAdjustError(
        cause instanceof Error ? cause.message : "库存调整失败，请重试",
      );
    },
  });

  const adjustBusy = adjustMutation.isPending;
  const liveInventoryLoading =
    Boolean(rawTarget && targetStockId) &&
    liveInventoryQuery.isLoading &&
    !liveSnapshot;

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
      setAdjustError("");
      setDraft(null);
    }
  };

  const changeAdjustDir = (nextDir: InventoryAdjustDirection) => {
    setAdjustError("");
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
    setAdjustError("");
    setDraft((prev) => (prev ? { ...prev, qty } : prev));
  };

  const setAdjustReason = (reason: string) => {
    setAdjustError("");
    setDraft((prev) => (prev ? { ...prev, reason } : prev));
  };

  const submitAdjustInventory = (event: FormEvent) => {
    event.preventDefault();
    if (!draft || !adjustTarget) return;
    const validation = validateInventoryAdjustInput(
      adjustTarget,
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
      product: adjustTarget,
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
    liveInventoryLoading,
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
