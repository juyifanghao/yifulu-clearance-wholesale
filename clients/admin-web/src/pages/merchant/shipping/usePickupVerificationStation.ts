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
  type ShippingWriteGate,
} from "./shippingPageModel";

export function usePickupVerificationStation({
  effectiveMerchantId,
  canVerifyPickup,
  shipments,
  mergedOrders,
  manualTabEpochRef,
  getGate,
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
  getGate: () => ShippingWriteGate;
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
      isCurrentOp: () => boolean = () => true,
    ) => {
      const replaceShipment = (list: MerchantShipment[]) =>
        list.map((s) => (s.id === verifiedShipment.id ? verifiedShipment : s));
      if (api.isLive()) {
        const [authoritativeOrder, freshShipments] = await Promise.all([
          loadMerchantOrderById(targetOrderId, fallbackOrder, fallbackOrder?.merchant),
          effectiveMerchantId ? loadMerchantShipmentsPage(effectiveMerchantId) : Promise.resolve(null),
        ]);
        if (!isCurrentOp()) return;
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

      if (!isCurrentOp()) return;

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
    const cleanCode = rawCode.replace(/\s+/g, "");
    if (!canVerifyPickup || !effectiveMerchantId || !/^\d{8}$/.test(cleanCode)) {
      if (station.lookupBusy || station.verifyBusy) return;
      patchStation({
        preview: null,
        verifiedCode: "",
        code: cleanCode,
        error: !canVerifyPickup
          ? "当前岗位无提货码核销权限"
          : !effectiveMerchantId
            ? "未识别当前店铺身份，请刷新后重试"
            : "请输入买家出示的 8 位数字自提核销码",
      });
      onClearDrawerSelection();
      stationRef.current?.scrollIntoView({ block: "start" });
      return;
    }
    const guard = getGate().beginStationOp(effectiveMerchantId);
    if (!guard) return;
    patchStation({ preview: null, verifiedCode: "", code: cleanCode, error: "", lookupBusy: true });
    onClearDrawerSelection();
    stationRef.current?.scrollIntoView({ block: "start" });
    try {
      const preview = await lookupPickupCode(effectiveMerchantId, cleanCode, {
        shipments: shipment ? [shipment] : shipments,
        orders: mergedOrders,
      });
      if (!guard.isCurrent()) return;
      if (shipment && preview.shipmentId !== shipment.id) {
        patchStation({ error: "提货码与所选包裹不符，请重新核对" });
        return;
      }
      patchStation({ preview, verifiedCode: cleanCode });
      if (shipment) {
        setQuick((prev) => ({ ...prev, rowPickupCodes: { ...prev.rowPickupCodes, [shipment.id]: "" } }));
      }
    } catch (cause) {
      if (!guard.isCurrent()) return;
      const msg = formatMerchantError(cause, "核查提货码失败");
      patchStation({ error: msg });
      onNotify(msg, "warning");
    } finally {
      guard.finish(() => patchStation({ lookupBusy: false }));
    }
  };

  const handleStationConfirmHandover = async () => {
    const currentPreview = station.preview;
    const currentCode = station.verifiedCode;
    if (!currentPreview || !currentCode) return;
    if (!canVerifyPickup) {
      patchStation({ error: "当前岗位无提货码核销权限" });
      return;
    }
    const guard = getGate().beginStationOp(effectiveMerchantId);
    if (!guard) return;
    patchStation({ error: "", verifyBusy: true });
    const tabEpochAtHandover = manualTabEpochRef.current;
    try {
      const existingShipment = shipments.find((s) => s.id === currentPreview.shipmentId);
      const fallbackOrder = mergedOrders.find((o) => o.id === currentPreview.orderId);
      const delta = Object.fromEntries(currentPreview.lines.map((line) => [line.lineId, line.shipmentQty]));
      let verified: MerchantShipment;
      if (api.isLive()) {
        verified = await verifyMerchantPickupCode(currentPreview.shipmentId, currentCode);
      } else {
        if (!existingShipment) throw new Error("包裹已变更，请重新查码");
        verified = applyMockStationHandover(existingShipment, delta);
      }
      if (!guard.isCurrent()) return;
      patchStation({ preview: null, verifiedCode: "", code: "" });
      await syncVerifiedPickupAuthoritative(
        currentPreview.orderId,
        verified,
        delta,
        fallbackOrder,
        tabEpochAtHandover,
        guard.isCurrent,
      );
    } catch (cause) {
      if (!guard.isCurrent()) return;
      const msg = formatMerchantError(cause, "确认当面交付核销失败");
      patchStation({ error: msg });
      onNotify(msg, "warning");
    } finally {
      guard.finish(() => patchStation({ verifyBusy: false }));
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
