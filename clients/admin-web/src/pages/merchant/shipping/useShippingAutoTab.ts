import { useEffect, type RefObject } from "react";
import type { ShippingTab } from "./shippingHelpers";

/** 仅当全店无待首次发货单（WAIT === 0）且存在部分发货自仓单（PARTIAL > 0）且用户尚未手动切页时，自动落位到 PARTIAL 页签（Issue #337 / #598）。 */
export function useShippingAutoTab({
  loading,
  loadError,
  hasManualTabRef,
  currentTab,
  waitCount,
  partialCount,
  applyAutoTab,
}: {
  loading: boolean;
  loadError: unknown;
  hasManualTabRef: RefObject<boolean>;
  currentTab: ShippingTab;
  waitCount: number;
  partialCount: number;
  applyAutoTab: (tab: ShippingTab) => void;
}) {
  useEffect(() => {
    if (
      !loading &&
      !loadError &&
      !hasManualTabRef.current &&
      currentTab === "WAIT" &&
      waitCount === 0 &&
      partialCount > 0
    ) {
      applyAutoTab("PARTIAL");
    }
  }, [
    applyAutoTab,
    currentTab,
    hasManualTabRef,
    loadError,
    loading,
    partialCount,
    waitCount,
  ]);
}
