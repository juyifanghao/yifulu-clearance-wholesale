import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { isOrderCompleted } from "../../../domain/orderModel";
import { api } from "../../../services/api";
import type { Order, ToastMessage } from "../../../types";
import { formatMerchantError } from "../merchantApi";
import {
  loadMerchantOrderById,
  loadMerchantShipmentsPage,
  lookupPickupCode,
  verifyMerchantPickupCode,
  type MerchantShipment,
} from "../api/merchantShippingApi";
import {
  applyMockPickupDelta,
  shouldApplyAutoTabAfterRefresh,
  tabForOrder,
  type ShippingTab,
} from "./shippingHelpers";
import {
  INITIAL_STATION_STATE,
  applyMockStationHandover,
  type PickupStationState,
  type ShippingDataState,
  type ShippingQuickState,
} from "./shippingPageModel";

export function usePickupVerificationStation({
  effectiveMerchantId,
  canVerifyPickup,
  shipments,
  mergedOrders,
  manualTabEpochRef,
  setData,
  setQuick,
  onClearDrawerSelection,
  onApplyAutoTab,
  syncUpdatedOrder,
  onNotify,
}: {
  effectiveMerchantId: string;
  canVerifyPickup: boolean;
  shipments: MerchantShipment[];
  mergedOrders: Order[];
  manualTabEpochRef: MutableRefObject<number>;
  setData: Dispatch<SetStateAction<ShippingDataState>>;
  setQuick: Dispatch<SetStateAction<ShippingQuickState>>;
  onClearDrawerSelection: () => void;
  onApplyAutoTab: (tab: ShippingTab) => void;
  syncUpdatedOrder: (order: Order) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [station, setStation] = useState<PickupStationState>(INITIAL_STATION_STATE);
  const stationRef = useRef<HTMLElement>(null);

  const patchStation = useCallback(
    (patch: Partial<PickupStationState>) =>
      setStation((prev) => ({ ...prev, ...patch })),
    [],
  );

  useEffect(() => {
    setStation(INITIAL_STATION_STATE);
  }, [effectiveMerchantId]);

  const syncVerifiedPickupAuthoritative = useCallback(
    async (
      targetOrderId: string,
      verifiedShipment: MerchantShipment,
      deltaByLine: Record<string, number>,
      fallbackOrder?: Order,
      capturedTabEpoch = manualTabEpochRef.current,
    ) => {
      const replaceShipment = (list: MerchantShipment[]) =>
        list.map((s) => (s.id === verifiedShipment.id ? verifiedShipment : s));
      if (api.isLive()) {
        const [authoritativeOrder, freshShipments] = await Promise.all([
          loadMerchantOrderById(targetOrderId, fallbackOrder, fallbackOrder?.merchant),
          effectiveMerchantId ? loadMerchantShipmentsPage(effectiveMerchantId) : Promise.resolve(null),
        ]);
        setData((prev) => ({
          ...prev,
          shipments: freshShipments ? freshShipments.items : replaceShipment(prev.shipments),
          shipmentsNextCursor: freshShipments ? freshShipments.nextCursor : prev.shipmentsNextCursor,
        }));
        syncUpdatedOrder(authoritativeOrder);
        const completedWhole =
          authoritativeOrder.state === "COMPLETED" || isOrderCompleted(authoritativeOrder);
        if (shouldApplyAutoTabAfterRefresh(capturedTabEpoch, manualTabEpochRef.current)) {
          onApplyAutoTab(completedWhole ? "DONE" : tabForOrder(authoritativeOrder));
        }
        onNotify(
          completedWhole ? "核销成功 · 整单已完成" : "本批提货核销成功 · 订单仍有剩余明细待交付",
          "success",
        );
        return;
      }

      setData((prev) => ({ ...prev, shipments: replaceShipment(prev.shipments) }));
      if (fallbackOrder) {
        const nextOrder = applyMockPickupDelta(fallbackOrder, deltaByLine);
        syncUpdatedOrder(nextOrder);
        const completedWhole = nextOrder.state === "COMPLETED";
        if (shouldApplyAutoTabAfterRefresh(capturedTabEpoch, manualTabEpochRef.current)) {
          onApplyAutoTab(completedWhole ? "DONE" : tabForOrder(nextOrder));
        }
        onNotify(
          completedWhole ? "核销成功 · 整单已完成" : "本批提货核销成功 · 订单仍有剩余明细待交付",
          "success",
        );
      } else {
        onNotify("本批提货核销成功", "success");
      }
    },
    [effectiveMerchantId, manualTabEpochRef, onApplyAutoTab, onNotify, setData, syncUpdatedOrder],
  );

  const handleStationLookup = async (rawCode = station.code, shipment?: MerchantShipment) => {
    if (station.lookupBusy || station.verifyBusy) return;
    const cleanCode = rawCode.replace(/\s+/g, "");
    patchStation({ preview: null, verifiedCode: "", code: cleanCode });
    onClearDrawerSelection();
    stationRef.current?.scrollIntoView({ block: "start" });
    if (!canVerifyPickup || !effectiveMerchantId || !/^\d{8}$/.test(cleanCode)) {
      patchStation({
        error: !canVerifyPickup
          ? "当前岗位无提货码核销权限"
          : !effectiveMerchantId
            ? "未识别当前店铺身份，请刷新后重试"
            : "请输入买家出示的 8 位数字自提核销码",
      });
      return;
    }
    patchStation({ error: "", lookupBusy: true });
    try {
      const preview = await lookupPickupCode(effectiveMerchantId, cleanCode, {
        shipments: shipment ? [shipment] : shipments,
        orders: mergedOrders,
      });
      if (shipment && preview.shipmentId !== shipment.id) {
        patchStation({ error: "提货码与所选包裹不符，请重新核对" });
        return;
      }
      patchStation({ preview, verifiedCode: cleanCode });
      if (shipment) {
        setQuick((prev) => ({ ...prev, rowPickupCodes: { ...prev.rowPickupCodes, [shipment.id]: "" } }));
      }
    } catch (cause) {
      const msg = formatMerchantError(cause, "核查提货码失败");
      patchStation({ error: msg });
      onNotify(msg, "warning");
    } finally {
      patchStation({ lookupBusy: false });
    }
  };

  const handleStationConfirmHandover = async () => {
    if (!station.preview || !station.verifiedCode) return;
    if (!canVerifyPickup) {
      patchStation({ error: "当前岗位无提货码核销权限" });
      return;
    }
    patchStation({ error: "", verifyBusy: true });
    const tabEpochAtHandover = manualTabEpochRef.current;
    try {
      const existingShipment = shipments.find((s) => s.id === station.preview?.shipmentId);
      const fallbackOrder = mergedOrders.find((o) => o.id === station.preview?.orderId);
      const delta = Object.fromEntries(station.preview.lines.map((line) => [line.lineId, line.shipmentQty]));
      let verified: MerchantShipment;
      if (api.isLive()) {
        verified = await verifyMerchantPickupCode(station.preview.shipmentId, station.verifiedCode);
      } else {
        if (!existingShipment) throw new Error("包裹已变更，请重新查码");
        verified = applyMockStationHandover(existingShipment, delta);
      }
      patchStation({ preview: null, verifiedCode: "", code: "" });
      await syncVerifiedPickupAuthoritative(
        station.preview.orderId,
        verified,
        delta,
        fallbackOrder,
        tabEpochAtHandover,
      );
    } catch (cause) {
      const msg = formatMerchantError(cause, "确认当面交付核销失败");
      patchStation({ error: msg });
      onNotify(msg, "warning");
    } finally {
      patchStation({ verifyBusy: false });
    }
  };

  const handleCodeChange = (value: string) =>
    setStation((prev) => ({
      ...prev,
      code: value,
      preview: null,
      verifiedCode: "",
      error: prev.error ? "" : prev.error,
    }));

  const handleResetPreview = () =>
    patchStation({ preview: null, verifiedCode: "", error: "" });

  return {
    station,
    stationRef,
    handleCodeChange,
    handleResetPreview,
    handleStationLookup,
    handleStationConfirmHandover,
  };
}
