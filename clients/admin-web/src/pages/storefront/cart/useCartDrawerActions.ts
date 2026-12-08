import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CartLineView,
  CartMerchantGroup,
  CartView,
  CheckoutSelection,
} from "../storefrontTypes";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  buildClearInvalidPatch,
  buildGroupCheckoutSelections,
  buildInitialDraftQtys,
  buildRemoveSelectedPatch,
  buildToggleShopAllPatch,
  collectInvalidCartLines,
  computeNextSteppedQty,
  computeSnappedDraftQty,
  isVersionConflictError,
} from "./cartDrawerModel";

export interface UseCartDrawerActionsOptions {
  open: boolean;
  cart: CartView | null;
  onCartUpdated: (next: CartView) => void;
  onReloadCart: () => Promise<void>;
  onCheckoutGroup: (merchantId: string, selections: CheckoutSelection[]) => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}

/**
 * 封装进货单抽屉的数量防抖步进、批量勾选/移除、失效清理与乐观锁版本冲突自动同步逻辑。
 */
export function useCartDrawerActions({
  open,
  cart,
  onCartUpdated,
  onReloadCart,
  onCheckoutGroup,
  onNotify,
}: UseCartDrawerActionsOptions) {
  const [busyListingId, setBusyListingId] = useState("");
  const [batchBusy, setBatchBusy] = useState(false);
  const [imageMap, setImageMap] = useState<Record<string, string>>({});
  const [drawerError, setDrawerError] = useState("");
  const [draftQtys, setDraftQtys] = useState<Record<string, string>>({});
  const stepTimersRef = useRef<Record<string, number>>({});
  const latestCartRef = useRef<CartView | null>(cart);

  useEffect(() => {
    latestCartRef.current = cart;
    setDraftQtys(buildInitialDraftQtys(cart));
  }, [cart]);

  useEffect(() => {
    const timers = stepTimersRef.current;
    return () => {
      for (const timerId of Object.values(timers)) {
        window.clearTimeout(timerId);
      }
    };
  }, []);

  useEffect(() => {
    if (!open || !cart) return;
    const ids = cart.merchantGroups.flatMap((g) =>
      g.lines.map((l) => l.listingId),
    );
    if (ids.length === 0) return;
    let cancelled = false;
    storefrontApi
      .ensureListingImages(ids)
      .then((map) => {
        if (!cancelled) setImageMap(map);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, cart]);

  const invalidLines = useMemo(() => collectInvalidCartLines(cart), [cart]);

  const handleWriteError = async (cause: unknown, fallbackMessage: string) => {
    if (isVersionConflictError(cause)) {
      await onReloadCart();
      onNotify("进货单已在其他窗口更新，已为您同步最新状态", "info");
      setDrawerError("");
      return;
    }
    setDrawerError(translateStorefrontError(cause, fallbackMessage));
  };

  const updateLine = async (
    listingId: string,
    quantity: number,
    selected?: boolean,
  ) => {
    const activeCart = latestCartRef.current;
    if (!activeCart) return;
    setBusyListingId(listingId);
    setDrawerError("");
    try {
      const updated = await storefrontApi.changeCart({
        listingId,
        quantity,
        expectedVersion: activeCart.version,
        selected: selected ?? null,
      });
      onCartUpdated(updated);
      if (quantity === 0) {
        onNotify("已从进货单移除", "info");
      }
    } catch (cause) {
      await handleWriteError(cause, "更新进货单数量失败");
    } finally {
      setBusyListingId("");
    }
  };

  const setDraftQty = (listingId: string, value: string) => {
    setDraftQtys((prev) => ({ ...prev, [listingId]: value }));
  };

  const stepCartLineDebounced = (
    group: CartMerchantGroup,
    line: CartLineView,
    delta: number,
  ) => {
    const next = computeNextSteppedQty(
      group,
      line,
      draftQtys[line.listingId],
      delta,
    );
    setDraftQty(line.listingId, String(next));

    const prevTimer = stepTimersRef.current[line.listingId];
    if (prevTimer) {
      window.clearTimeout(prevTimer);
    }
    stepTimersRef.current[line.listingId] = window.setTimeout(() => {
      delete stepTimersRef.current[line.listingId];
      if (next !== line.quantity) {
        void updateLine(line.listingId, next, line.selected);
      }
    }, 220);
  };

  const commitDraftQty = (group: CartMerchantGroup, line: CartLineView) => {
    const prevTimer = stepTimersRef.current[line.listingId];
    if (prevTimer) {
      window.clearTimeout(prevTimer);
      delete stepTimersRef.current[line.listingId];
    }
    const snapped = computeSnappedDraftQty(
      group,
      line,
      draftQtys[line.listingId],
    );
    setDraftQty(line.listingId, String(snapped));
    if (snapped !== line.quantity) {
      void updateLine(line.listingId, snapped, line.selected);
    }
  };

  const handleToggleShopAll = async (
    group: CartMerchantGroup,
    targetSelected: boolean,
  ) => {
    if (!cart || batchBusy) return;
    const patch = buildToggleShopAllPatch(group, targetSelected);
    if (patch.length === 0) return;
    setBatchBusy(true);
    setDrawerError("");
    try {
      const updated = await storefrontApi.changeCartBatch(patch, cart.version);
      onCartUpdated(updated);
    } catch (cause) {
      await handleWriteError(cause, "批量勾选失败");
    } finally {
      setBatchBusy(false);
    }
  };

  const handleRemoveSelectedInShop = async (group: CartMerchantGroup) => {
    if (!cart || batchBusy) return;
    const patch = buildRemoveSelectedPatch(group);
    if (patch.length === 0) return;
    setBatchBusy(true);
    setDrawerError("");
    try {
      const updated = await storefrontApi.changeCartBatch(patch, cart.version);
      onCartUpdated(updated);
      onNotify(`已从进货单移除 ${patch.length} 款商品`, "info");
    } catch (cause) {
      await handleWriteError(cause, "批量移除失败");
    } finally {
      setBatchBusy(false);
    }
  };

  const handleClearInvalidLines = async () => {
    if (!cart || invalidLines.length === 0 || batchBusy) return;
    const patch = buildClearInvalidPatch(invalidLines);
    setBatchBusy(true);
    setDrawerError("");
    try {
      const updated = await storefrontApi.changeCartBatch(patch, cart.version);
      onCartUpdated(updated);
      onNotify(`已清理 ${invalidLines.length} 款失效商品`, "info");
    } catch (cause) {
      await handleWriteError(cause, "清理失效商品失败");
    } finally {
      setBatchBusy(false);
    }
  };

  const handleGroupCheckout = (group: CartMerchantGroup) => {
    const selections = buildGroupCheckoutSelections(group);
    if (selections.length === 0) return;
    onCheckoutGroup(group.merchantId, selections);
  };

  return {
    busyListingId,
    batchBusy,
    imageMap,
    drawerError,
    draftQtys,
    invalidLines,
    updateLine,
    setDraftQty,
    stepCartLineDebounced,
    commitDraftQty,
    handleToggleShopAll,
    handleRemoveSelectedInShop,
    handleClearInvalidLines,
    handleGroupCheckout,
  };
}
