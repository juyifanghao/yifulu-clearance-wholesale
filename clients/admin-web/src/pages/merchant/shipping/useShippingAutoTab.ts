import { useEffect, type RefObject } from "react";
import type { ShippingTab } from "./shippingHelpers";

/** 仅当全店无待首次发货单（WAIT === 0）且存在部分发货自仓单（PARTIAL > 0）且用户尚未手动切页时，自动落位到 PARTIAL 页签（Issue #337）。 */
export function useShippingAutoTab({
  loading,
  loadError,
  manualTabEpochRef,
  currentTab,
  waitCount,
  partialCount,
  applyAutoTab,
}: {
  loading: boolean;
  loadError: unknown;
  manualTabEpochRef: RefObject<number>;
  currentTab: ShippingTab;
  waitCount: number;
  partialCount: number;
  applyAutoTab: (tab: ShippingTab) => void;
}) {
  useEffect(() => {
    if (!loading && !loadError && manualTabEpochRef.current === 0 && currentTab === "WAIT" && waitCount === 0 && partialCount > 0) {
      applyAutoTab("PARTIAL");
    }
  }, [applyAutoTab, currentTab, loadError, loading, manualTabEpochRef, partialCount, waitCount]);
}
