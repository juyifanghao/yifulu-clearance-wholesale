import { useRef, useState } from "react";
import { Copy } from "lucide-react";
import { isPickupShipmentExpired } from "../../../domain/pickupCodeValidity";
import { receiptQuantities } from "../../../domain/receiptQuantities";
import {
  SF_BTN_OUTLINE_SM,
  SF_BTN_PRIMARY_SM,
} from "../StorefrontPrimitives";
import { InlinePopconfirm } from "../StorefrontWidgets";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  formatDateTime,
  shipmentStatusLabelOf,
  shortDocNo,
} from "../storefrontFormat";
import type { BuyerOrder, BuyerShipment } from "../storefrontTypes";
import { formatSpacedCode } from "./buyerCenterModels";

type ShipmentWithHistory = BuyerShipment & {
  trackingCorrectionCount?: number;
  previousCarrier?: string;
  previousTrackingNo?: string;
};

function buildParcelItems(order: BuyerOrder, shipment: BuyerShipment) {
  const seen = new Set<string>();
  const items: Array<{ lineId: string; title: string; quantity: number }> = [];
  for (const line of order.lines ?? []) {
    const qty = Number(shipment.quantities?.[line.lineId] ?? 0);
    if (qty > 0) {
      seen.add(line.lineId);
      items.push({ lineId: line.lineId, title: line.title, quantity: qty });
    }
  }
  for (const [lineId, rawQty] of Object.entries(shipment.quantities ?? {})) {
    if (seen.has(lineId)) continue;
    const qty = Number(rawQty ?? 0);
    if (qty > 0) {
      items.push({
        lineId,
        title: `商品 ${shortDocNo(lineId)}`,
        quantity: qty,
      });
    }
  }
  return items;
}

export function BuyerOrderShipmentStrip({
  order,
  orderShipments,
  shipment,
  parcelIndex,
  heldRefundCents,
  pickupCode,
  quoteNowMs,
  actionBusyId,
  onCopyText,
  onPickupCodeLoaded,
  onPickupCodeError,
  onOpenTracking,
  onConfirmReceive,
}: {
  order: BuyerOrder;
  orderShipments: BuyerShipment[];
  shipment: BuyerShipment;
  parcelIndex?: number;
  parcelCount?: number;
  heldRefundCents: number;
  pickupCode: string | undefined;
  quoteNowMs: number;
  actionBusyId: string;
  onCopyText: (value: string, label: string) => void;
  onPickupCodeLoaded: (shipmentId: string, code: string) => void;
  onPickupCodeError: (message: string) => void;
  onOpenTracking: (shipment: BuyerShipment) => void;
  onConfirmReceive: (
    shipment: BuyerShipment,
    cumulative: Record<string, number>,
  ) => void;
}) {
  const [loadingPickupCodes, setLoadingPickupCodes] = useState<
    Record<string, boolean>
  >({});
  const loadingPickupCodeRef = useRef<Set<string>>(new Set());
  const isLoadingPickupCode = Boolean(loadingPickupCodes[shipment.id]);
  const shipmentWithHistory = shipment as ShipmentWithHistory;
  const pickupExpired = isPickupShipmentExpired(shipment, quoteNowMs);
  const afterSalesFrozen = heldRefundCents > 0;
  const receipt = receiptQuantities(order, orderShipments, shipment);
  const pickupQty = afterSalesFrozen
    ? 0
    : Object.entries(receipt.cumulative).reduce(
        (sum, [line, qty]) => sum + qty - (shipment.received?.[line] ?? 0),
        0,
      );
  const resolvedParcelIndex =
    parcelIndex ??
    (orderShipments.findIndex((s) => s.id === shipment.id) + 1 || 1);
  const parcelItems = buildParcelItems(order, shipment);
  const parcelTotalQty = parcelItems.reduce((sum, item) => sum + item.quantity, 0);
  const isDropship = shipment.fulfillmentMode === "SUPPLIER_DROPSHIP";
  const hasCorrectedTracking =
    ((shipmentWithHistory.trackingCorrectionCount ?? 0) > 0 ||
      Boolean(shipmentWithHistory.previousTrackingNo)) &&
    Boolean(shipmentWithHistory.previousTrackingNo);

  return (
    <div className="border-t border-line px-4 py-3">
      {shipment.method === "PICKUP" && shipment.state === "READY" ? (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 ${
            pickupExpired
              ? "border-red-200 bg-status-danger-soft/50"
              : afterSalesFrozen
                ? "border-amber-200 bg-status-warning-soft/60"
                : "border-emerald-200 bg-status-success-soft/60"
          }`}
        >
          <div className="space-y-1">
            <span
              className={`inline-flex rounded px-2 py-0.5 text-2xs font-bold ${
                pickupExpired
                  ? "bg-status-danger text-white"
                  : afterSalesFrozen
                    ? "bg-status-warning-orange text-white"
                    : "bg-status-success-emerald text-white"
              }`}
            >
              {pickupExpired
                ? "自提已过期"
                : afterSalesFrozen
                  ? "售后冻结 · 暂停自提"
                  : pickupCode && pickupQty > 0
                    ? `本次可提 ${pickupQty} 件`
                    : pickupQty > 0
                      ? "取码核实本次可提数量"
                      : "当前暂无可提数量"}
            </span>
            <p className="text-dense font-medium text-ink-storefront">
              提货点：
              {shipment.pickupLocation ||
                order.delivery?.pickupPointName ||
                order.delivery?.address}
            </p>
            {parcelItems.length > 0 && (
              <p className="text-caption text-ink-secondary">
                备货明细：
                {parcelItems
                  .map((item) => `${item.title} ×${item.quantity}`)
                  .join("、")}
              </p>
            )}
            {!pickupExpired && !afterSalesFrozen && receipt.blocked.length > 0 && (
              <small className="block text-caption text-status-warning-ink">
                其余待核实件数暂不可提
              </small>
            )}
            {pickupExpired && shipment.pickupExpiresAt ? (
              <small className="block text-caption text-ink-muted">
                原提货截止 {formatDateTime(shipment.pickupExpiresAt)} 已过，请联系商家延期后再到店核销
              </small>
            ) : afterSalesFrozen ? (
              <small className="block text-caption text-status-warning-ink">
                当前存在进行中售后申请，待售后完结后恢复自提核销
              </small>
            ) : shipment.pickupExpiresAt ? (
              <small className="block text-caption text-ink-muted">
                请在 {formatDateTime(shipment.pickupExpiresAt)} 前到店核销
              </small>
            ) : null}
          </div>

          <div className="flex flex-col items-end gap-1.5">
            <span className="text-caption font-medium text-ink-muted">
              8位自提核销码
            </span>
            {pickupExpired ? (
              <span className="text-dense font-bold text-status-danger">
                提货码已失效
              </span>
            ) : afterSalesFrozen ? (
              <span className="text-dense font-semibold text-status-warning-ink">
                售后处理中，核销码暂停出示
              </span>
            ) : pickupQty === 0 ? (
              <span className="text-dense font-medium text-ink-muted">
                待核实可提数量后出示
              </span>
            ) : pickupCode ? (
              <div className="flex items-center gap-2">
                <strong className="rounded-lg border border-emerald-300 bg-surface px-3 py-1 font-mono text-base font-extrabold tracking-widest text-status-success-ink">
                  {formatSpacedCode(pickupCode)}
                </strong>
                <button
                  type="button"
                  className={SF_BTN_OUTLINE_SM}
                  onClick={() => onCopyText(pickupCode, "8位自提码")}
                >
                  复制提货码
                </button>
              </div>
            ) : (
              <button
                type="button"
                className={SF_BTN_PRIMARY_SM}
                disabled={isLoadingPickupCode}
                onClick={() => {
                  const targetId = shipment.id;
                  if (!targetId || loadingPickupCodeRef.current.has(targetId)) {
                    return;
                  }
                  loadingPickupCodeRef.current.add(targetId);
                  setLoadingPickupCodes((prev) => ({
                    ...prev,
                    [targetId]: true,
                  }));
                  void storefrontApi
                    .loadPickupCode(targetId)
                    .then((c) => onPickupCodeLoaded(targetId, c))
                    .catch((cause) =>
                      onPickupCodeError(
                        translateStorefrontError(cause, "读取提货码失败"),
                      ),
                    )
                    .finally(() => {
                      loadingPickupCodeRef.current.delete(targetId);
                      setLoadingPickupCodes((prev) => {
                        if (!prev[targetId]) return prev;
                        const next = { ...prev };
                        delete next[targetId];
                        return next;
                      });
                    });
                }}
              >
                {isLoadingPickupCode ? "获取中…" : "查看自提码"}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-1.5 text-dense">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-ink-secondary">
              <span className="rounded bg-canvas-storefront px-1.5 py-0.5 text-2xs font-bold text-ink-secondary">
                包裹 {resolvedParcelIndex}
              </span>
              {shipment.method === "SHIP" && (
                <span
                  className={`rounded px-1.5 py-0.5 text-2xs font-semibold ${
                    isDropship
                      ? "bg-amber-100 text-status-warning-ink"
                      : "bg-status-info-soft text-status-info"
                  }`}
                >
                  {isDropship ? "厂家直发" : "中心仓"}
                </span>
              )}
              <b className="font-semibold text-ink-storefront">
                {shipmentStatusLabelOf(shipment.method, shipment.state)}
              </b>
              {shipment.method === "SHIP" && shipment.trackingNo && (
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <span>
                    · {shipment.carrier}{" "}
                    <span className="font-mono">{shipment.trackingNo}</span>
                  </span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-0.5 rounded border border-line bg-surface px-1.5 py-0.5 text-2xs text-ink-secondary hover:border-brand-storefront hover:text-brand-storefront"
                    onClick={() =>
                      onCopyText(shipment.trackingNo ?? "", "快递运单号")
                    }
                    title="复制快递运单号"
                  >
                    <Copy size={11} />
                    复制单号
                  </button>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {shipment.method === "SHIP" && (
                <button
                  type="button"
                  className={SF_BTN_OUTLINE_SM}
                  onClick={() => onOpenTracking(shipment)}
                >
                  物流轨迹
                </button>
              )}
              {receipt.blocked.length > 0 && (
                <small className="text-caption text-status-warning-ink">
                  部分商品的历史退款正在核实包裹归属
                </small>
              )}
              {shipment.method === "SHIP" &&
                Object.keys(receipt.cumulative).length > 0 && (
                  <InlinePopconfirm
                    prompt={
                      receipt.blocked.length
                        ? "仅确认无争议商品已验收？"
                        : "确认已验收无误？"
                    }
                    disabled={actionBusyId === shipment.id}
                    triggerClassName={SF_BTN_PRIMARY_SM}
                    onConfirm={() =>
                      onConfirmReceive(shipment, receipt.cumulative)
                    }
                  >
                    {actionBusyId === shipment.id ? "确认中…" : "确认收货"}
                  </InlinePopconfirm>
                )}
            </div>
          </div>

          {parcelItems.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-caption text-ink-secondary">
              <span className="text-ink-muted">本包商品：</span>
              {parcelItems.map((item) => (
                <span
                  key={item.lineId}
                  className="rounded border border-line bg-canvas-subtle px-2 py-0.5 text-ink-storefront"
                >
                  {item.title} ×{item.quantity}
                </span>
              ))}
              {parcelItems.length > 1 && (
                <span className="text-ink-muted">（共 {parcelTotalQty} 件）</span>
              )}
            </div>
          )}

          {hasCorrectedTracking && (
            <div className="text-caption text-ink-muted">
              原单号：
              {[
                shipmentWithHistory.previousCarrier,
                shipmentWithHistory.previousTrackingNo,
              ]
                .filter(Boolean)
                .join(" ")}
              （运单号已更正）
            </div>
          )}
        </div>
      )}
    </div>
  );
}
