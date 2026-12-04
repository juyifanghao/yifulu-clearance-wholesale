import { useState } from "react";
import { shortCode } from "../../../components/ui";
import { api } from "../../../services/api";
import type { HealthStatus, Order, Product, ToastMessage } from "../../../types";
import { formatMerchantError, resolveCarrierCode } from "../merchantApi";
import { correctMerchantShipmentTracking, shipMerchantOrder, type MerchantShipment } from "../api/merchantShippingApi";
import { SupplierDrawer, copyTextToClipboard } from "../shared";
import {
  availableToShip,
  formatReceiverCopyText,
  quantityToShip,
  resolveOrderShipmentValidation,
  warehouseLines,
  type DrawerMode,
} from "./shippingHelpers";
import {
  INITIAL_CORRECTION,
  INITIAL_EXTENSION,
  INITIAL_PICKUP_VERIFY,
  buildMockCorrectedShipment,
  buildMockPickupShipment,
  createInitialShipForm,
  validateShipQuantities,
  type OrderShipFormState,
  type PickupExtensionState,
  type PickupVerifyState,
  type ShipmentTrackingState,
  type TrackingCorrectionState,
} from "./orderDrawerModel";
import { OrderDetailSummary, OrderDrawerFooter } from "./OrderDetailSummary";
import { OrderShipForm } from "./OrderShipForm";
import { OrderShipmentList } from "./OrderShipmentList";

export function OrderDrawer({
  order,
  product,
  orderShipments,
  mode,
  canShip,
  canVerifyPickup,
  health,
  onModeChange,
  onShipmentCreated,
  onShipmentUpdated,
  onPickupLookup,
  onNotify,
  onClose,
}: {
  order: Order;
  product: Product;
  orderShipments: MerchantShipment[];
  mode: DrawerMode;
  canShip: boolean;
  canVerifyPickup: boolean;
  health?: HealthStatus | null;
  onModeChange: (mode: DrawerMode) => void;
  onShipmentCreated: (
    order: Order,
    mockPickupShipment?: MerchantShipment,
  ) => Promise<void> | void;
  onShipmentUpdated: (shipment: MerchantShipment) => Promise<void> | void;
  onPickupLookup: (shipment: MerchantShipment, code: string) => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}) {
  const lines = warehouseLines(order);
  const [shipForm, setShipForm] = useState<OrderShipFormState>(() =>
    createInitialShipForm(order, lines),
  );
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [extension, setExtension] =
    useState<PickupExtensionState>(INITIAL_EXTENSION);
  const [correction, setCorrection] =
    useState<TrackingCorrectionState>(INITIAL_CORRECTION);
  const [pickupVerify, setPickupVerify] =
    useState<PickupVerifyState>(INITIAL_PICKUP_VERIFY);
  const [trackingMap, setTrackingMap] = useState<
    Record<string, ShipmentTrackingState>
  >({});

  const patchShipForm = (patch: Partial<OrderShipFormState>) => {
    setShipForm((prev) => ({ ...prev, ...patch }));
  };

  const handleIssueWaybill = async () => {
    if (!canShip || !api.isLive() || !order.merchantId) return;
    const resolvedCode = resolveCarrierCode(shipForm.carrier.trim()) || "SF";
    patchShipForm({ error: "", waybillBusy: true });
    try {
      const res = await api.issueWaybill(
        {
          merchantId: order.merchantId,
          orderId: order.id,
          carrierCode: resolvedCode,
        },
        lines.reduce((total, line) => total + line.shipped, 0),
      );
      patchShipForm({ trackingNo: res.trackingNo, issuedWaybill: res });
      onNotify(
        res.provider === "SIMULATOR"
          ? `已生成模拟电子面单 ${res.trackingNo}`
          : `已获取电子面单 ${res.trackingNo}`,
        "success",
      );
    } catch (cause) {
      patchShipForm({
        error: formatMerchantError(cause, "获取电子面单失败，请手动输入运单号"),
      });
    } finally {
      patchShipForm({ waybillBusy: false });
    }
  };

  const handleLoadShipmentTracking = async (shipmentId: string) => {
    if (!api.isLive()) return;
    setTrackingMap((prev) => ({
      ...prev,
      [shipmentId]: { loading: true, error: "" },
    }));
    try {
      const res = await api.loadShipmentTracking(shipmentId);
      setTrackingMap((prev) => ({
        ...prev,
        [shipmentId]: {
          loading: false,
          error: "",
          provider: res?.provider,
          state: res?.state,
          events: Array.isArray(res?.events) ? res.events : [],
        },
      }));
    } catch (cause) {
      setTrackingMap((prev) => ({
        ...prev,
        [shipmentId]: {
          loading: false,
          error: formatMerchantError(cause, "当前环境暂未开通实时物流轨迹查询"),
        },
      }));
    }
  };

  const total = lines.reduce((sum, line) => sum + quantityToShip(line), 0);
  const shipped = lines.reduce((sum, line) => sum + line.shipped, 0);
  const remaining = lines.reduce((sum, line) => sum + availableToShip(line), 0);

  const dirty =
    (mode === "ship" && Boolean(shipForm.trackingNo.trim())) ||
    Boolean(correction.shipmentId && correction.reason.trim());

  const handleCopyReceiver = async () => {
    const ok = await copyTextToClipboard(formatReceiverCopyText(order));
    if (ok) {
      setCopiedAddr(true);
      window.setTimeout(() => setCopiedAddr(false), 1500);
      onNotify("收件人联系信息已复制", "success");
    } else {
      onNotify("当前环境不支持自动复制，请手动复制", "warning");
    }
  };

  const confirmShipment = async () => {
    if (!canShip) {
      patchShipForm({ error: "当前账号没有发货权限" });
      return;
    }
    const qtyCheck = validateShipQuantities(lines, shipForm.quantities);
    if (qtyCheck.error) {
      patchShipForm({ error: qtyCheck.error });
      return;
    }
    const shipmentCheck = resolveOrderShipmentValidation({
      delivery: order.delivery,
      carrier: shipForm.carrier,
      trackingNo: shipForm.trackingNo,
      pickupLocation: shipForm.pickupLocation,
      pickupExpiresAt: shipForm.pickupExpiresAt,
    });
    if (shipmentCheck.error) {
      patchShipForm({ error: shipmentCheck.error });
      return;
    }
    patchShipForm({ error: "", busy: true });
    try {
      const expiresIso = shipmentCheck.pickupExpiresIso;
      const resolvedCarrier = shipForm.carrier.trim();
      const resolvedCode = resolveCarrierCode(resolvedCarrier);
      const updated = await shipMerchantOrder(order, {
        quantities: qtyCheck.active,
        carrier: resolvedCarrier,
        carrierCode: resolvedCode,
        trackingNo: shipForm.trackingNo.trim(),
        pickupLocation: shipForm.pickupLocation.trim(),
        pickupExpiresAt: expiresIso,
      });
      const mockPickup =
        !api.isLive() && order.delivery === "自提"
          ? buildMockPickupShipment(
              order,
              qtyCheck.active,
              shipForm.pickupLocation,
              expiresIso,
            )
          : undefined;
      await onShipmentCreated(updated, mockPickup);
      onNotify(
        order.delivery === "自提"
          ? "已通知买家到店凭码自提"
          : "物流单号已录入并完成发货",
        "success",
      );
    } catch (cause) {
      patchShipForm({ error: formatMerchantError(cause, "发货提交失败，请重试") });
    } finally {
      patchShipForm({ busy: false });
    }
  };

  const handleConfirmExtension = async (shipment: MerchantShipment) => {
    patchShipForm({ busy: true });
    try {
      const expiresAt = new Date(extension.expiresAt).toISOString();
      await api.runCommand("shipment.extendPickup", {
        shipmentId: shipment.id,
        pickupExpiresAt: expiresAt,
        reason: extension.reason.trim(),
      });
      await onShipmentUpdated({ ...shipment, pickupExpiresAt: expiresAt });
      setExtension(INITIAL_EXTENSION);
      onNotify("自提期限已更新，原提货码继续有效", "success");
    } catch (cause) {
      onNotify(formatMerchantError(cause, "自提延期失败"), "warning");
    } finally {
      patchShipForm({ busy: false });
    }
  };

  const submitTrackingCorrection = async (shipment: MerchantShipment) => {
    if (!canShip) {
      setCorrection((prev) => ({ ...prev, error: "当前岗位无修改物流单号权限" }));
      return;
    }
    if (
      !correction.carrier.trim() ||
      !correction.trackingNo.trim() ||
      !correction.reason.trim()
    ) {
      setCorrection((prev) => ({
        ...prev,
        error: "请完整填写快递公司、新运单号及更正原因",
      }));
      return;
    }
    setCorrection((prev) => ({ ...prev, error: "", busy: true }));
    try {
      const resolvedCarrier = correction.carrier.trim();
      const resolvedCode = resolveCarrierCode(resolvedCarrier);
      const nextTrackingNo = correction.trackingNo.trim();
      const updatedShipment = api.isLive()
        ? await correctMerchantShipmentTracking({
            shipmentId: shipment.id,
            carrier: resolvedCarrier,
            carrierCode: resolvedCode,
            trackingNo: nextTrackingNo,
            reason: correction.reason.trim(),
          })
        : buildMockCorrectedShipment(
            shipment,
            resolvedCarrier,
            resolvedCode,
            nextTrackingNo,
          );
      await onShipmentUpdated(updatedShipment);
      setCorrection((prev) => ({ ...prev, shipmentId: null }));
      onNotify("物流运单号已更正", "success");
    } catch (cause) {
      setCorrection((prev) => ({
        ...prev,
        error: formatMerchantError(cause, "更正物流单号失败"),
      }));
    } finally {
      setCorrection((prev) => ({ ...prev, busy: false }));
    }
  };

  const handleVerifyPickup = async (shipment: MerchantShipment) => {
    if (!canVerifyPickup) {
      setPickupVerify((prev) => ({ ...prev, error: "当前岗位无核销提货码权限" }));
      return;
    }
    const code = (pickupVerify.codes[shipment.id] ?? "").trim();
    if (!code) {
      setPickupVerify((prev) => ({ ...prev, error: "请输入买家出示的自提核销码" }));
      return;
    }
    setPickupVerify((prev) => ({
      ...prev,
      error: "",
      verifyingShipmentId: shipment.id,
    }));
    try {
      await onPickupLookup(shipment, code);
    } catch (cause) {
      setPickupVerify((prev) => ({
        ...prev,
        error: formatMerchantError(cause, "提货码核销未通过"),
      }));
    } finally {
      setPickupVerify((prev) => ({ ...prev, verifyingShipmentId: null }));
    }
  };

  return (
    <SupplierDrawer
      title={mode === "detail" ? "订单详情" : "录单发货"}
      subtitle={`订单 #${shortCode(order.id)} · ${order.status}`}
      dirty={dirty}
      busy={
        shipForm.busy ||
        correction.busy ||
        pickupVerify.verifyingShipmentId !== null
      }
      onClose={onClose}
      className="order-drawer"
    >
      <div className="order-drawer-scroll">
        <OrderDetailSummary
          order={order}
          product={product}
          lines={lines}
          mode={mode}
          total={total}
          shipped={shipped}
          copiedAddr={copiedAddr}
          onCopyReceiver={() => void handleCopyReceiver()}
        />

        {mode === "detail" ? (
          <OrderShipmentList
            orderShipments={orderShipments}
            canShip={canShip}
            canVerifyPickup={canVerifyPickup}
            busy={shipForm.busy}
            trackingMap={trackingMap}
            extension={extension}
            correction={correction}
            pickupVerify={pickupVerify}
            onLoadTracking={(id) => void handleLoadShipmentTracking(id)}
            onExtensionChange={(patch) =>
              setExtension((prev) => ({ ...prev, ...patch }))
            }
            onConfirmExtension={(s) => void handleConfirmExtension(s)}
            onStartCorrection={(s) =>
              setCorrection({
                shipmentId: s.id,
                carrier: s.carrier,
                trackingNo: s.trackingNo,
                reason: "",
                busy: false,
                error: "",
              })
            }
            onCorrectionChange={(patch) =>
              setCorrection((prev) => ({ ...prev, ...patch }))
            }
            onCancelCorrection={() =>
              setCorrection((prev) => ({ ...prev, shipmentId: null }))
            }
            onSubmitCorrection={(s) => void submitTrackingCorrection(s)}
            onPickupCodeChange={(shipmentId, code) =>
              setPickupVerify((prev) => ({
                ...prev,
                error: "",
                codes: { ...prev.codes, [shipmentId]: code },
              }))
            }
            onVerifyPickup={(s) => void handleVerifyPickup(s)}
          />
        ) : (
          <OrderShipForm
            order={order}
            lines={lines}
            remaining={remaining}
            canShip={canShip}
            health={health}
            shipForm={shipForm}
            onPatchForm={patchShipForm}
            onToggleSplitShipping={() =>
              setShipForm((prev) => ({
                ...prev,
                splitShipping: !prev.splitShipping,
              }))
            }
            onQuantityChange={(lineId, value) =>
              setShipForm((prev) => ({
                ...prev,
                quantities: { ...prev.quantities, [lineId]: value },
              }))
            }
            onIssueWaybill={() => void handleIssueWaybill()}
          />
        )}
      </div>

      <OrderDrawerFooter
        order={order}
        mode={mode}
        canShip={canShip}
        busy={shipForm.busy}
        onModeChange={onModeChange}
        onConfirmShipment={() => void confirmShipment()}
        onClose={onClose}
      />
    </SupplierDrawer>
  );
}
