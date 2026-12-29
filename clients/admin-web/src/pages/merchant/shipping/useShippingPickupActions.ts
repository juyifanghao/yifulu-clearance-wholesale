import { useCallback, useRef, useState } from "react";
import { isOrderCompleted } from "../../../domain/orderModel";
import {
  formatMerchantClientError,
  lookupPickupCode,
  useShipMerchantOrderMutation,
  useVerifyMerchantPickupMutation,
  type MerchantShipment,
} from "../../../queries/merchantQueries";
import type { Order, ToastMessage } from "../../../types";
import {
  availableToShip,
  shouldApplyAutoTabAfterRefresh,
  tabForOrder,
  warehouseLines,
  type ShippingTab,
} from "./shippingHelpers";
import {
  INITIAL_QUICK_STATE,
  INITIAL_STATION_STATE,
  isShippingOrderAfterSalesBlocked,
  resolveQuickPickupFallbackLocation,
  type PickupLookupScope,
  type PickupStationState,
  type ShippingQuickState,
} from "./shippingPageModel";

export interface UseShippingPickupActionsOptions {
  liveUserId?: string;
  effectiveMerchantId: string;
  canShip: boolean;
  canVerifyPickup: boolean;
  mergedOrders: Order[];
  allShipments: MerchantShipment[];
  merchantIdRef: { readonly current: string };
  tabEpochRef: { readonly current: number };
  clearDrawerSelection: () => void;
  syncUpdatedOrder: (updated: Order) => void;
  applyAutoTab: (nextTab: ShippingTab) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function useShippingPickupActions({
  liveUserId,
  effectiveMerchantId,
  canShip,
  canVerifyPickup,
  mergedOrders,
  allShipments,
  merchantIdRef,
  tabEpochRef,
  clearDrawerSelection,
  syncUpdatedOrder,
  applyAutoTab,
  onNotify,
}: UseShippingPickupActionsOptions) {
  const [quick, setQuick] = useState<ShippingQuickState>(INITIAL_QUICK_STATE);
  const [station, setStation] =
    useState<PickupStationState>(INITIAL_STATION_STATE);

  const stationRef = useRef<HTMLDivElement | null>(null);
  const stationLookupBusyRef = useRef(false);

  const quickShipMutation = useShipMerchantOrderMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const verifyPickupMutation = useVerifyMerchantPickupMutation(
    liveUserId,
    effectiveMerchantId,
  );

  const resetPickupState = useCallback(() => {
    setQuick(INITIAL_QUICK_STATE);
    setStation(INITIAL_STATION_STATE);
  }, []);

  const handleStationLookup = useCallback(
    async (
      rawCode = station.code,
      scope: PickupLookupScope = { kind: "station" },
    ) => {
      const cleanCode = rawCode.replace(/\s+/g, "");
      if (
        !canVerifyPickup ||
        !effectiveMerchantId ||
        !/^\d{8}$/.test(cleanCode)
      ) {
        if (stationLookupBusyRef.current || verifyPickupMutation.isPending) {
          return;
        }
        setStation((prev) => ({
          ...prev,
          preview: null,
          verifiedCode: "",
          code: cleanCode,
          error: !canVerifyPickup
            ? "当前岗位无提货码核销权限"
            : !effectiveMerchantId
              ? "未识别当前店铺身份，请刷新后重试"
              : "请输入买家出示的 8 位数字自提核销码",
        }));
        clearDrawerSelection();
        stationRef.current?.scrollIntoView?.({ block: "start" });
        return;
      }
      if (stationLookupBusyRef.current || verifyPickupMutation.isPending) {
        return;
      }
      stationLookupBusyRef.current = true;
      const capturedMerchant = effectiveMerchantId;
      setStation((prev) => ({
        ...prev,
        preview: null,
        verifiedCode: "",
        code: cleanCode,
        error: "",
        lookupBusy: true,
      }));
      clearDrawerSelection();
      stationRef.current?.scrollIntoView?.({ block: "start" });
      try {
        const preview = await lookupPickupCode(capturedMerchant, cleanCode);
        if (capturedMerchant !== merchantIdRef.current) return;
        if (scope.kind === "order" && preview.orderId !== scope.orderId) {
          setStation((prev) => ({
            ...prev,
            error: "提货码不属于当前订单，请重新核对",
          }));
          return;
        }
        if (
          scope.kind === "shipment" &&
          preview.shipmentId !== scope.shipmentId
        ) {
          setStation((prev) => ({
            ...prev,
            error: "提货码与所选包裹不符，请重新核对",
          }));
          return;
        }
        setStation((prev) => ({
          ...prev,
          preview,
          verifiedCode: cleanCode,
        }));
        if (scope.kind === "order" || scope.kind === "shipment") {
          setQuick((prev) => ({
            ...prev,
            rowPickupCodes: { ...prev.rowPickupCodes, [scope.orderId]: "" },
          }));
        }
      } catch (cause) {
        if (capturedMerchant !== merchantIdRef.current) return;
        const msg = formatMerchantClientError(cause, "核查提货码失败");
        setStation((prev) => ({ ...prev, error: msg }));
        onNotify(msg, "warning");
      } finally {
        stationLookupBusyRef.current = false;
        setStation((prev) => ({ ...prev, lookupBusy: false }));
      }
    },
    [
      canVerifyPickup,
      clearDrawerSelection,
      effectiveMerchantId,
      merchantIdRef,
      onNotify,
      station.code,
      verifyPickupMutation.isPending,
    ],
  );

  const handleStationConfirmHandover = async () => {
    const currentPreview = station.preview;
    const currentCode = station.verifiedCode;
    if (!currentPreview || !currentCode) return;
    if (!canVerifyPickup) {
      setStation((prev) => ({ ...prev, error: "当前岗位无提货码核销权限" }));
      return;
    }
    const capturedMerchant = effectiveMerchantId;
    const tabEpochAtHandover = tabEpochRef.current;
    setStation((prev) => ({ ...prev, error: "", verifyBusy: true }));
    try {
      const fallbackOrder = mergedOrders.find(
        (o) => o.id === currentPreview.orderId,
      );
      const outcome = await verifyPickupMutation.submitAsync({
        shipmentId: currentPreview.shipmentId,
        code: currentCode,
        orderId: currentPreview.orderId,
        fallbackOrder,
      });
      if (!outcome.executed || capturedMerchant !== merchantIdRef.current) {
        return;
      }
      setStation(INITIAL_STATION_STATE);
      if (outcome.data.order) {
        syncUpdatedOrder(outcome.data.order);
        const completedWhole =
          outcome.data.order.state === "COMPLETED" ||
          isOrderCompleted(outcome.data.order);
        const returnedShipmentStillReady =
          outcome.data.shipment?.method === "PICKUP" &&
          outcome.data.shipment?.state === "READY";
        const hasOtherReadyPickup = allShipments.some(
          (s) =>
            s.orderId === currentPreview.orderId &&
            s.id !== currentPreview.shipmentId &&
            s.method === "PICKUP" &&
            s.state === "READY",
        );
        const stillHasReadyPickup =
          !completedWhole &&
          !isShippingOrderAfterSalesBlocked(outcome.data.order) &&
          (returnedShipmentStillReady || hasOtherReadyPickup);
        if (
          shouldApplyAutoTabAfterRefresh(
            tabEpochAtHandover,
            tabEpochRef.current,
          )
        ) {
          applyAutoTab(
            completedWhole
              ? "DONE"
              : stillHasReadyPickup
                ? "PICKUP_WAIT"
                : tabForOrder(outcome.data.order),
          );
        }
        onNotify(
          completedWhole
            ? "核销成功 · 整单已完成"
            : "本批提货核销成功 · 订单仍有剩余明细待交付",
          "success",
        );
      } else {
        onNotify("自提核销交接已完成", "success");
      }
    } catch (cause) {
      if (capturedMerchant !== merchantIdRef.current) return;
      const msg = formatMerchantClientError(cause, "确认当面交付核销失败");
      setStation((prev) => ({ ...prev, error: msg }));
      onNotify(msg, "warning");
    } finally {
      setStation((prev) => ({ ...prev, verifyBusy: false }));
    }
  };

  const quickReadyPickup = async (order: Order) => {
    if (!canShip) {
      onNotify("当前岗位无发货备货权限", "warning");
      return;
    }
    const active = Object.fromEntries(
      warehouseLines(order)
        .map((line) => [line.id, availableToShip(line)])
        .filter(([, qty]) => Number(qty) > 0),
    );
    if (Object.keys(active).length === 0) {
      onNotify("该订单商品已全部备妥", "info");
      return;
    }
    if (quickShipMutation.isPending) return;
    const fallbackLoc = resolveQuickPickupFallbackLocation(order);
    const expiresIso = new Date(Date.now() + 7 * 86400_000).toISOString();
    const capturedMerchant = effectiveMerchantId;
    const tabEpochAtAction = tabEpochRef.current;
    setQuick((prev) => ({ ...prev, busyOrderId: order.id }));
    try {
      const outcome = await quickShipMutation.submitAsync({
        order,
        quantities: active,
        carrier: "",
        carrierCode: "",
        trackingNo: "",
        pickupLocation: fallbackLoc,
        pickupExpiresAt: expiresIso,
      });
      if (!outcome.executed || capturedMerchant !== merchantIdRef.current) {
        return;
      }
      syncUpdatedOrder(outcome.data);
      if (
        shouldApplyAutoTabAfterRefresh(tabEpochAtAction, tabEpochRef.current)
      ) {
        applyAutoTab("PICKUP_WAIT");
      }
      onNotify("已备妥并通知买家到店自提（7天内有效）", "success");
    } catch (cause) {
      if (capturedMerchant !== merchantIdRef.current) return;
      onNotify(
        formatMerchantClientError(cause, "自提备货提交失败"),
        "warning",
      );
    } finally {
      setQuick((prev) => ({ ...prev, busyOrderId: null }));
    }
  };

  return {
    quick,
    setQuick,
    station,
    setStation,
    stationRef,
    resetPickupState,
    handleStationLookup,
    handleStationConfirmHandover,
    quickReadyPickup,
  };
}
