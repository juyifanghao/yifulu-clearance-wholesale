import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../services/api";
import type { ToastMessage } from "../../../types";
import type { ClearanceLotRecord } from "../api/merchantClearanceApi";
import {
  adjustMerchantStock,
  resubmitMerchantListing,
  suspendMerchantListing,
} from "../api/merchantListingApi";
import { formatMerchantError } from "../merchantApi";
import {
  applyClearanceLotResubmitPatch,
  applyClearanceLotSuspendPatch,
} from "./clearanceLotsModel";

export interface UseClearanceLotActionsParams {
  effectiveMerchantId: string;
  canEdit: boolean;
  updateLot: (
    lotId: string,
    updater: (current: ClearanceLotRecord) => ClearanceLotRecord,
  ) => void;
  reload: () => Promise<void>;
  onRefreshProducts?: () => Promise<void> | void;
  onOpenRevise: (lot: ClearanceLotRecord) => void;
  onCloseDrawer: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 管理清仓批次下架、重新提审与实物返仓库存调整的权限校验、同步互斥锁、商户代际守卫与最新状态补丁。 */
export function useClearanceLotActions({
  effectiveMerchantId,
  canEdit,
  updateLot,
  reload,
  onRefreshProducts,
  onOpenRevise,
  onCloseDrawer,
  onNotify,
}: UseClearanceLotActionsParams) {
  const [busyLotId, setBusyLotId] = useState<string | null>(null);
  const busyLotIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const activeEpochRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeEpochRef.current += 1;
      busyLotIdRef.current = null;
    };
  }, []);

  useEffect(() => {
    activeEpochRef.current += 1;
    busyLotIdRef.current = null;
    setBusyLotId(null);
  }, [effectiveMerchantId]);

  const isActive = useCallback(
    (epoch: number) => mountedRef.current && activeEpochRef.current === epoch,
    [],
  );

  const handleSuspend = useCallback(
    async (lot: ClearanceLotRecord, openEditorAfter = false) => {
      if (!canEdit) {
        onNotify("当前岗位无清仓批次下架权限", "warning");
        return;
      }
      if (busyLotIdRef.current !== null) return;
      const epoch = activeEpochRef.current;
      busyLotIdRef.current = lot.lotId;
      setBusyLotId(lot.lotId);
      try {
        if (api.isLive()) {
          await suspendMerchantListing(lot.listingId, "商家下架调整清仓信息");
        }
        if (!isActive(epoch)) return;
        let nextLot = applyClearanceLotSuspendPatch(
          lot,
          "商家下架调整清仓信息",
        );
        updateLot(lot.lotId, (current) => {
          nextLot = applyClearanceLotSuspendPatch(
            current,
            "商家下架调整清仓信息",
          );
          return nextLot;
        });
        await onRefreshProducts?.();
        if (!isActive(epoch)) return;
        if (openEditorAfter) {
          onOpenRevise(nextLot);
          onNotify("批次已下架，现在可直接修改价格、图片与说明", "info");
        } else {
          onNotify("清仓批次已下架", "success");
        }
      } catch (error) {
        if (isActive(epoch)) {
          onNotify(formatMerchantError(error, "下架清仓批次失败"), "warning");
        }
      } finally {
        if (isActive(epoch)) {
          busyLotIdRef.current = null;
          setBusyLotId(null);
        }
      }
    },
    [canEdit, isActive, updateLot, onRefreshProducts, onOpenRevise, onNotify],
  );

  const handleResubmit = useCallback(
    async (lot: ClearanceLotRecord) => {
      if (!canEdit) {
        onNotify("当前岗位无清仓批次提审权限", "warning");
        return;
      }
      if (busyLotIdRef.current !== null) return;
      const epoch = activeEpochRef.current;
      busyLotIdRef.current = lot.lotId;
      setBusyLotId(lot.lotId);
      try {
        if (api.isLive()) {
          await resubmitMerchantListing(lot.listingId);
        }
        if (!isActive(epoch)) return;
        updateLot(lot.lotId, (current) =>
          applyClearanceLotResubmitPatch(current),
        );
        await onRefreshProducts?.();
        if (!isActive(epoch)) return;
        onNotify("清仓批次已重新提交平台审核", "success");
      } catch (error) {
        if (isActive(epoch)) {
          onNotify(formatMerchantError(error, "重新提审失败"), "warning");
        }
      } finally {
        if (isActive(epoch)) {
          busyLotIdRef.current = null;
          setBusyLotId(null);
        }
      }
    },
    [canEdit, isActive, updateLot, onRefreshProducts, onNotify],
  );

  const handleRestock = useCallback(
    async (lot: ClearanceLotRecord, quantity: number, reason: string) => {
      const epoch = activeEpochRef.current;
      await adjustMerchantStock({
        stockId: lot.stockId,
        expectedVersion: lot.inventoryVersion,
        delta: quantity,
        reason,
      });
      if (!isActive(epoch)) return;
      onCloseDrawer();
      await reload();
      if (!isActive(epoch)) return;
      await onRefreshProducts?.();
      if (!isActive(epoch)) return;
      onNotify("已登记清仓实物返仓", "success");
    },
    [isActive, onCloseDrawer, reload, onRefreshProducts, onNotify],
  );

  return {
    busyLotId,
    handleSuspend,
    handleResubmit,
    handleRestock,
  };
}
