import { useEffect, useState, type Dispatch } from "react";
import type { BuyerOrder, BuyerShipment } from "../storefrontTypes";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  listSelectableInTransitShipments,
  summarizeOrderAfterSalesPools,
  type AfterSalesPoolsSnapshot,
  type AfterSalesType,
} from "../../../domain/afterSalesPoolCap";
import {
  computeOrderLineCaps,
  type AfterSalesDraftAction,
} from "./afterSalesOpenModel";

export function useAfterSalesPools(
  order: BuyerOrder | null,
  shipments: BuyerShipment[],
  dispatchDraft: Dispatch<AfterSalesDraftAction>,
) {
  const [pools, setPools] = useState<AfterSalesPoolsSnapshot | null>(null);
  const [poolsLoading, setPoolsLoading] = useState(false);
  const [poolsError, setPoolsError] = useState("");
  const [poolsReloadTick, setPoolsReloadTick] = useState(0);

  useEffect(() => {
    if (!order) return;
    let cancelled = false;
    setPools(null);
    setPoolsError("");
    setPoolsLoading(true);
    storefrontApi
      .loadAfterSalesPools(order.id)
      .then((snapshot) => {
        if (cancelled) return;
        setPools(snapshot);
        setPoolsLoading(false);
        dispatchDraft({ type: "APPLY_INITIAL_POOLS", order, snapshot });
      })
      .catch((cause) => {
        if (cancelled) return;
        setPoolsError(
          translateStorefrontError(cause, "获取各来源池可退上限失败，请重试"),
        );
        setPoolsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [order, poolsReloadTick, dispatchDraft]);

  const reloadPools = () => setPoolsReloadTick((n) => n + 1);

  const refreshPoolsAfterError = async (
    currentType: AfterSalesType,
    currentTarget: string,
  ) => {
    if (!order) return;
    try {
      const fresh = await storefrontApi.loadAfterSalesPools(order.id);
      setPools(fresh);
      const freshSummary = summarizeOrderAfterSalesPools(fresh);
      let nextType: AfterSalesType = currentType;
      if (
        nextType === "RETURN_REFUND" &&
        freshSummary.totalPostReceiptAvailable <= 0
      ) {
        nextType = "REFUND_ONLY";
      }
      const freshParcelIds = new Set(
        listSelectableInTransitShipments(order.id, shipments, fresh).map(
          (item) => item.shipment.id,
        ),
      );
      let nextTarget = currentTarget;
      if (
        nextTarget &&
        nextTarget !== "PRE_RECEIPT" &&
        nextTarget !== "POST_RECEIPT" &&
        !freshParcelIds.has(nextTarget)
      ) {
        nextTarget = "";
      }
      const freshCaps = computeOrderLineCaps(
        order,
        shipments,
        fresh,
        nextType,
        nextTarget,
      );
      const numericCaps: Record<string, number> = {};
      for (const line of order.lines) {
        numericCaps[line.lineId] = freshCaps[line.lineId]?.maxQty ?? 0;
      }
      dispatchDraft({
        type: "CLAMP_AFTER_REFRESH",
        afType: nextType,
        refundTarget: nextTarget,
        lineIds: order.lines.map((line) => line.lineId),
        numericCaps,
      });
    } catch {
      // Keep original submission error visible; user can still retry manually.
    }
  };

  return {
    pools,
    poolsLoading,
    poolsError,
    reloadPools,
    refreshPoolsAfterError,
  };
}
