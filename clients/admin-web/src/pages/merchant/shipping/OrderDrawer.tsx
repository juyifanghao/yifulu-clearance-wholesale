import { useCallback, useEffect, useRef, useState } from "react";
import { ClockCircleOutlined, EditOutlined } from "@ant-design/icons";
import { Alert, Button, Space } from "antd";
import { OrderProcurementDocumentModal } from "../../../components/OrderProcurementDocumentModal";
import { ConsoleDrawer } from "../../../components/console/ConsoleDrawer";
import {
  OrderExtendDeadlineModal,
  OrderUpdateAddressModal,
  canExtendOrderPaymentDeadline,
  canUpdateOrderShippingAddress,
} from "../../../components/console/OrderFirefightingModals";
import {
  fetchMerchantShipmentTracking,
  formatMerchantClientError,
  resolveCarrierCode,
  useCorrectMerchantTrackingMutation,
  useExtendMerchantPickupMutation,
  useIssueMerchantWaybillMutation,
  useShipMerchantOrderMutation,
  type MerchantShipment,
} from "../../../queries/merchantQueries";
import type {
  HealthStatus,
  Order,
  Product,
  ToastMessage,
  WechatShippingSyncItem,
} from "../../../types";
import {
  isOrderAfterSalesBlocked,
  isOrderAwaitingFreight,
  resolveOrderStatusCode,
} from "../../../domain/orderModel";
import { copyTextToClipboard } from "../../../utils/clipboard";
import { shortCode } from "../../../utils/format";
import { OrderDetailSummary, OrderDrawerFooter } from "./OrderDetailSummary";
import { OrderFreightQuoteCard } from "./OrderFreightQuoteCard";
import { OrderShipForm } from "./OrderShipForm";
import { OrderShipmentList } from "./OrderShipmentList";
import {
  INITIAL_CORRECTION,
  INITIAL_EXTENSION,
  INITIAL_PICKUP_VERIFY,
  createInitialShipForm,
  isOrderDrawerDirty,
  validatePickupExtension,
  validateShipQuantities,
  type OrderShipFormState,
  type PickupExtensionState,
  type PickupVerifyState,
  type ShipmentTrackingState,
  type TrackingCorrectionState,
} from "./orderDrawerModel";
import {
  availableToShip,
  formatReceiverCopyText,
  quantityToShip,
  resolveOrderShipmentValidation,
  resolveShippingOrderStatusDisplay,
  warehouseLines,
  type DrawerMode,
} from "./shippingHelpers";

export function OrderDrawer({
  liveUserId,
  merchantId,
  order,
  product,
  orderShipments,
  wechatSyncByShipment,
  mode,
  canShip,
  canQuoteFreight,
  canVerifyPickup,
  health,
  onModeChange,
  onFreightQuoted,
  onShipmentCreated,
  onShipmentUpdated,
  onPickupLookup,
  onOrderMutated,
  onNotify,
  onClose,
}: {
  liveUserId?: string;
  merchantId?: string;
  order: Order;
  product: Product;
  orderShipments: ReadonlyArray<MerchantShipment>;
  wechatSyncByShipment?: ReadonlyMap<string, WechatShippingSyncItem>;
  mode: DrawerMode;
  canShip: boolean;
  canQuoteFreight?: boolean;
  canVerifyPickup: boolean;
  health?: HealthStatus | null;
  onModeChange: (mode: DrawerMode) => void;
  onFreightQuoted?: (order: Order) => Promise<void> | void;
  onShipmentCreated: (order: Order) => Promise<void> | void;
  onShipmentUpdated: (shipment: MerchantShipment) => Promise<void> | void;
  onPickupLookup: (shipment: MerchantShipment, code: string) => Promise<void>;
  onOrderMutated?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}) {
  const effectiveMerchantId = merchantId || order.merchantId || "";
  const lines = warehouseLines(order);
  const [initialShipForm] = useState<OrderShipFormState>(() =>
    createInitialShipForm(order, lines),
  );
  const [shipForm, setShipForm] = useState<OrderShipFormState>(
    () => initialShipForm,
  );
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [docOrderId, setDocOrderId] = useState<string | null>(null);
  const [freightCardState, setFreightCardState] = useState({
    busy: false,
    dirty: false,
  });
  const [extension, setExtension] =
    useState<PickupExtensionState>(INITIAL_EXTENSION);
  const [correction, setCorrection] =
    useState<TrackingCorrectionState>(INITIAL_CORRECTION);
  const [pickupVerify, setPickupVerify] =
    useState<PickupVerifyState>(INITIAL_PICKUP_VERIFY);
  const [trackingMap, setTrackingMap] = useState<
    Record<string, ShipmentTrackingState>
  >({});
  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const [extendModalOpen, setExtendModalOpen] = useState(false);
  const canEditAddress = canShip && canUpdateOrderShippingAddress(order);
  const canExtendDeadline = canShip && canExtendOrderPaymentDeadline(order);

  const mountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);
  const trackingInFlightRef = useRef(new Set<string>());

  const handleFreightCardStateChange = useCallback(
    (next: { busy: boolean; dirty: boolean }) => {
      setFreightCardState((prev) =>
        prev.busy === next.busy && prev.dirty === next.dirty ? prev : next,
      );
    },
    [],
  );

  const shipMutation = useShipMerchantOrderMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const waybillMutation = useIssueMerchantWaybillMutation();
  const correctMutation = useCorrectMerchantTrackingMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const extendMutation = useExtendMerchantPickupMutation(
    liveUserId,
    effectiveMerchantId,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setShipForm((prev) => (prev.error ? { ...prev, error: "" } : prev));
  }, [mode]);

  const patchShipForm = (patch: Partial<OrderShipFormState>) => {
    setShipForm((prev) => ({ ...prev, ...patch }));
  };

  const handleModeChange = (nextMode: DrawerMode) => {
    setShipForm((prev) => (prev.error ? { ...prev, error: "" } : prev));
    onModeChange(nextMode);
  };

  const handleIssueWaybill = async () => {
    if (!canShip || !effectiveMerchantId) return;
    if (waybillMutation.isPending || shipMutation.isPending) return;
    const resolvedCode = resolveCarrierCode(shipForm.carrier.trim()) || "SF";
    patchShipForm({ error: "", waybillBusy: true });
    try {
      const outcome = await waybillMutation.submitAsync({
        merchantId: effectiveMerchantId,
        orderId: order.id,
        carrierCode: resolvedCode,
        shippedQuantity: lines.reduce((sum, line) => sum + line.shipped, 0),
      });
      if (!outcome.executed || !mountedRef.current) return;
      const res = outcome.data;
      patchShipForm({ trackingNo: res.trackingNo, issuedWaybill: res });
      onNotify(
        res.provider === "SIMULATOR"
          ? `已生成模拟电子面单 ${res.trackingNo}`
          : `已获取电子面单 ${res.trackingNo}`,
        "success",
      );
    } catch (cause) {
      if (!mountedRef.current) return;
      patchShipForm({
        error: formatMerchantClientError(
          cause,
          "获取电子面单失败，请手动输入运单号",
        ),
      });
    } finally {
      if (mountedRef.current) patchShipForm({ waybillBusy: false });
    }
  };

  const handleLoadShipmentTracking = async (shipmentId: string) => {
    if (trackingInFlightRef.current.has(shipmentId)) return;
    trackingInFlightRef.current.add(shipmentId);
    setTrackingMap((prev) => ({
      ...prev,
      [shipmentId]: { loading: true, error: "" },
    }));
    try {
      const res = await fetchMerchantShipmentTracking(shipmentId);
      if (!mountedRef.current) return;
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
      if (!mountedRef.current) return;
      setTrackingMap((prev) => ({
        ...prev,
        [shipmentId]: {
          loading: false,
          error: formatMerchantClientError(
            cause,
            "当前环境暂未开通实时物流轨迹查询",
          ),
        },
      }));
    } finally {
      trackingInFlightRef.current.delete(shipmentId);
    }
  };

  const total = lines.reduce((sum, line) => sum + quantityToShip(line), 0);
  const shipped = lines.reduce((sum, line) => sum + line.shipped, 0);
  const remaining = lines.reduce((sum, line) => sum + availableToShip(line), 0);
  const afterSalesBlocked =
    resolveOrderStatusCode(order) === "AFTER_SALES" ||
    isOrderAfterSalesBlocked(order);
  const hasReadyPickup = orderShipments.some(
    (s) => s.method === "PICKUP" && s.state === "READY",
  );
  const statusDisplay = resolveShippingOrderStatusDisplay(
    order,
    hasReadyPickup,
  );

  const correctingShipment = correction.shipmentId
    ? (orderShipments.find((item) => item.id === correction.shipmentId) ?? null)
    : null;

  const dirty =
    freightCardState.dirty ||
    isOrderDrawerDirty({
      mode,
      shipForm,
      initialShipForm,
      extension,
      correction,
      correctionBaseline: correctingShipment
        ? {
            carrier: correctingShipment.carrier,
            trackingNo: correctingShipment.trackingNo,
          }
        : null,
      pickupVerify,
    });

  const anyBusy =
    shipForm.busy ||
    shipMutation.isPending ||
    waybillMutation.isPending ||
    correctMutation.isPending ||
    extendMutation.isPending ||
    correction.busy ||
    pickupVerify.verifyingShipmentId !== null ||
    freightCardState.busy;

  const handleCopyReceiver = async () => {
    const ok = await copyTextToClipboard(formatReceiverCopyText(order));
    if (!mountedRef.current) return;
    if (ok) {
      setCopiedAddr(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        if (mountedRef.current) setCopiedAddr(false);
      }, 1500);
      onNotify("收件人联系信息已复制", "success");
    } else {
      onNotify("当前环境不支持自动复制，请手动复制", "warning");
    }
  };

  const reportShipError = (message: string) => {
    patchShipForm({ error: message });
    onNotify(message, "warning");
  };

  const confirmShipment = async () => {
    if (shipMutation.isPending || waybillMutation.isPending) return;
    if (!canShip) {
      reportShipError("当前账号没有发货权限");
      return;
    }
    if (afterSalesBlocked) {
      reportShipError("该订单存在售后退款冻结，请先完成售后处置后再发货");
      return;
    }
    const qtyCheck = validateShipQuantities(lines, shipForm.quantities);
    if (qtyCheck.error) {
      reportShipError(qtyCheck.error);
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
      reportShipError(shipmentCheck.error);
      return;
    }
    patchShipForm({ error: "", busy: true });
    try {
      const resolvedCarrier = shipForm.carrier.trim();
      const resolvedCode = resolveCarrierCode(resolvedCarrier);
      const outcome = await shipMutation.submitAsync({
        order,
        quantities: qtyCheck.active,
        carrier: resolvedCarrier,
        carrierCode: resolvedCode,
        trackingNo: shipForm.trackingNo.trim(),
        pickupLocation: shipForm.pickupLocation.trim(),
        pickupExpiresAt: shipmentCheck.pickupExpiresIso,
      });
      if (!outcome.executed || !mountedRef.current) return;
      await onShipmentCreated(outcome.data);
      if (!mountedRef.current) return;
      onNotify(
        order.delivery === "自提"
          ? "已通知买家到店凭码自提"
          : "物流单号已录入并完成发货",
        "success",
      );
    } catch (cause) {
      if (!mountedRef.current) return;
      reportShipError(
        formatMerchantClientError(cause, "发货提交失败，请重试"),
      );
    } finally {
      if (mountedRef.current) patchShipForm({ busy: false });
    }
  };

  const handleConfirmExtension = async (shipment: MerchantShipment) => {
    if (extendMutation.isPending || shipMutation.isPending) return;
    const check = validatePickupExtension(
      extension.expiresAt,
      extension.reason,
    );
    if (check.error || !check.expiresIso) {
      onNotify(check.error || "自提延期时间无效", "warning");
      return;
    }
    patchShipForm({ busy: true });
    try {
      const outcome = await extendMutation.submitAsync({
        shipmentId: shipment.id,
        pickupExpiresAt: check.expiresIso,
        reason: extension.reason.trim(),
      });
      if (!outcome.executed || !mountedRef.current) return;
      await onShipmentUpdated({
        ...shipment,
        pickupExpiresAt: check.expiresIso,
      });
      if (!mountedRef.current) return;
      setExtension(INITIAL_EXTENSION);
      onNotify("自提期限已更新，原提货码继续有效", "success");
    } catch (cause) {
      if (!mountedRef.current) return;
      onNotify(formatMerchantClientError(cause, "自提延期失败"), "warning");
    } finally {
      if (mountedRef.current) patchShipForm({ busy: false });
    }
  };

  const submitTrackingCorrection = async (shipment: MerchantShipment) => {
    if (correctMutation.isPending) return;
    if (!canShip) {
      setCorrection((prev) => ({
        ...prev,
        error: "当前岗位无修改物流单号权限",
      }));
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
      const outcome = await correctMutation.submitAsync({
        shipmentId: shipment.id,
        carrier: resolvedCarrier,
        carrierCode: resolvedCode,
        trackingNo: correction.trackingNo.trim(),
        reason: correction.reason.trim(),
      });
      if (!outcome.executed || !mountedRef.current) return;
      await onShipmentUpdated(outcome.data);
      if (!mountedRef.current) return;
      setCorrection((prev) => ({ ...prev, shipmentId: null }));
      onNotify("物流运单号已更正", "success");
    } catch (cause) {
      if (!mountedRef.current) return;
      setCorrection((prev) => ({
        ...prev,
        error: formatMerchantClientError(cause, "更正物流单号失败"),
      }));
    } finally {
      if (mountedRef.current) {
        setCorrection((prev) => ({ ...prev, busy: false }));
      }
    }
  };

  const setPickupVerifyError = (shipmentId: string, message: string) => {
    setPickupVerify((prev) => ({
      ...prev,
      errors: { ...prev.errors, [shipmentId]: message },
    }));
  };

  const handleVerifyPickup = async (shipment: MerchantShipment) => {
    if (pickupVerify.verifyingShipmentId !== null) return;
    if (!canVerifyPickup) {
      setPickupVerifyError(shipment.id, "当前岗位无核销提货码权限");
      return;
    }
    if (afterSalesBlocked) {
      setPickupVerifyError(
        shipment.id,
        "订单存在处理中的售后申请，暂不可核销提货",
      );
      return;
    }
    const code = (pickupVerify.codes[shipment.id] ?? "").trim();
    if (!code) {
      setPickupVerifyError(shipment.id, "请输入买家出示的自提核销码");
      return;
    }
    setPickupVerify((prev) => {
      const nextErrors = { ...prev.errors };
      delete nextErrors[shipment.id];
      return {
        ...prev,
        errors: nextErrors,
        verifyingShipmentId: shipment.id,
      };
    });
    try {
      await onPickupLookup(shipment, code);
    } catch (cause) {
      if (!mountedRef.current) return;
      setPickupVerifyError(
        shipment.id,
        formatMerchantClientError(cause, "提货码核销未通过"),
      );
    } finally {
      if (mountedRef.current) {
        setPickupVerify((prev) => ({ ...prev, verifyingShipmentId: null }));
      }
    }
  };

  return (
    <ConsoleDrawer
      open
      size="large"
      destroyOnHidden
      dirty={dirty}
      busy={anyBusy}
      dirtyConfirmTitle="当前有尚未提交保存的编辑内容，确认放弃并关闭吗？"
      dirtyConfirmDescription="关闭后尚未提交的运单、核价、延期或核销录入内容将被丢弃。"
      onClose={onClose}
      title={
        <div>
          <div className="text-base font-semibold text-ink-primary">
            {mode === "detail"
              ? "订单详情"
              : order.delivery === "自提"
                ? "自提备货设置"
                : "录单发货"}
          </div>
          <div className="text-caption font-normal text-ink-muted">
            订单 #{shortCode(order.id)} · {statusDisplay.label}
          </div>
        </div>
      }
      footer={(controls) => (
        <OrderDrawerFooter
          order={order}
          mode={mode}
          canShip={canShip}
          afterSalesBlocked={afterSalesBlocked}
          remaining={remaining}
          busy={anyBusy}
          submitBusy={shipForm.busy || shipMutation.isPending}
          onModeChange={handleModeChange}
          onOpenDocument={() => setDocOrderId(order.id)}
          onConfirmShipment={() => void confirmShipment()}
          onClose={controls.requestClose}
        />
      )}
    >
      <div className="space-y-4">
        {afterSalesBlocked && (
          <Alert
            type="warning"
            showIcon
            title="该订单存在进行中的售后退款冻结，已暂停发货与自提核销"
            description="为避免触发后端售后冻结拦截，请先前往「售后服务」完成处置后再安排发货或自提核销。"
          />
        )}
        {mode === "detail" && shipForm.error && (
          <Alert type="error" showIcon title={shipForm.error} />
        )}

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

        {mode === "detail" && (canEditAddress || canExtendDeadline) && (
          <Space wrap size={8}>
            {canEditAddress && (
              <Button
                size="small"
                icon={<EditOutlined />}
                onClick={() => setAddressModalOpen(true)}
              >
                修改收货地址
              </Button>
            )}
            {canExtendDeadline && (
              <Button
                size="small"
                icon={<ClockCircleOutlined />}
                onClick={() => setExtendModalOpen(true)}
              >
                延长付款时限
              </Button>
            )}
          </Space>
        )}

        {mode === "detail" ? (
          isOrderAwaitingFreight(order) ? (
            <OrderFreightQuoteCard
              liveUserId={liveUserId}
              merchantId={effectiveMerchantId}
              order={order}
              canQuoteFreight={canQuoteFreight ?? canShip}
              onStateChange={handleFreightCardStateChange}
              onFreightQuoted={onFreightQuoted}
              onNotify={onNotify}
            />
          ) : (
            <OrderShipmentList
              orderShipments={orderShipments}
              wechatSyncByShipment={wechatSyncByShipment}
              canShip={canShip}
              canVerifyPickup={canVerifyPickup}
              afterSalesBlocked={afterSalesBlocked}
              busy={shipForm.busy || extendMutation.isPending}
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
                setPickupVerify((prev) => {
                  const nextErrors = { ...prev.errors };
                  delete nextErrors[shipmentId];
                  return {
                    ...prev,
                    errors: nextErrors,
                    codes: { ...prev.codes, [shipmentId]: code },
                  };
                })
              }
              onVerifyPickup={(s) => void handleVerifyPickup(s)}
            />
          )
        ) : (
          <OrderShipForm
            order={order}
            lines={lines}
            remaining={remaining}
            canShip={canShip}
            afterSalesBlocked={afterSalesBlocked}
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

      <OrderProcurementDocumentModal
        orderId={docOrderId}
        surface="merchant"
        onClose={() => setDocOrderId(null)}
        onNotify={onNotify}
      />
      <OrderUpdateAddressModal
        open={addressModalOpen}
        order={order}
        surface="merchant"
        onClose={() => setAddressModalOpen(false)}
        onUpdated={async () => {
          await onOrderMutated?.();
        }}
        onNotify={onNotify}
      />
      <OrderExtendDeadlineModal
        open={extendModalOpen}
        order={order}
        surface="merchant"
        onClose={() => setExtendModalOpen(false)}
        onUpdated={async () => {
          await onOrderMutated?.();
        }}
        onNotify={onNotify}
      />
    </ConsoleDrawer>
  );
}
