import { useEffect, useRef, type Dispatch } from "react";
import {
  listSelectableInTransitShipments,
  summarizeOrderAfterSalesPools,
  type AfterSalesType,
} from "../../../domain/afterSalesPoolCap";
import { useStorefrontAfterSalesPoolsQuery } from "../../../queries/storefrontQueries";
import { translateStorefrontError } from "../storefrontApi";
import type { BuyerOrder, BuyerShipment } from "../storefrontTypes";
import {
  computeOrderLineCaps,
  type AfterSalesDraftAction,
} from "./afterSalesOpenModel";

export function useAfterSalesPools(
  userId: string | null | undefined,
  order: BuyerOrder | null,
  shipments: BuyerShipment[],
  dispatchDraft: Dispatch<AfterSalesDraftAction>,
) {
  const poolsQuery = useStorefrontAfterSalesPoolsQuery(userId, order?.id);
  const appliedOrderKeyRef = useRef("");

  useEffect(() => {
    if (!order) {
      appliedOrderKeyRef.current = "";
      return;
    }
    if (!poolsQuery.data) return;
    const key = `${order.id}:${poolsQuery.dataUpdatedAt}`;
    if (appliedOrderKeyRef.current === key) return;
    appliedOrderKeyRef.current = key;
    dispatchDraft({
      type: "APPLY_INITIAL_POOLS",
      order,
      snapshot: poolsQuery.data,
    });
  }, [dispatchDraft, order, poolsQuery.data, poolsQuery.dataUpdatedAt]);

  const reloadPools = () => {
    appliedOrderKeyRef.current = "";
    void poolsQuery.refetch();
  };

  const refreshPoolsAfterError = async (
    currentType: AfterSalesType,
    currentTarget: string,
  ) => {
    if (!order) return;
    try {
      const refetched = await poolsQuery.refetch();
      const fresh = refetched.data;
      if (!fresh) return;
      appliedOrderKeyRef.current = `${order.id}:${refetched.dataUpdatedAt}`;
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

  const pools = order ? (poolsQuery.data ?? null) : null;
  const poolsLoading = Boolean(order && poolsQuery.isPending);
  const poolsError =
    order && poolsQuery.error
      ? translateStorefrontError(
          poolsQuery.error,
          "获取各来源池可退上限失败，请重试",
        )
      : "";

  return {
    pools,
    poolsLoading,
    poolsError,
    reloadPools,
    refreshPoolsAfterError,
  };
}
