import { isPickupShipmentExpired } from "../../../domain/pickupCodeValidity";
import { receiptQuantities } from "../../../domain/receiptQuantities";
import {
  SF_BTN_OUTLINE_SM,
  SF_BTN_PRIMARY_SM,
} from "../StorefrontPrimitives";
import { InlinePopconfirm } from "../StorefrontWidgets";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import { formatDateTime, shipmentStatusLabelOf } from "../storefrontFormat";
import type { BuyerOrder, BuyerShipment } from "../storefrontTypes";
import { formatSpacedCode } from "./buyerCenterModels";

export function BuyerOrderShipmentStrip({
  order,
  orderShipments,
  shipment,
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
  const pickupExpired = isPickupShipmentExpired(shipment, quoteNowMs);
  const receipt = receiptQuantities(order, orderShipments, shipment);
  const pickupQty =
    heldRefundCents > 0
      ? 0
      : Object.entries(receipt.cumulative).reduce(
          (sum, [line, qty]) => sum + qty - (shipment.received?.[line] ?? 0),
          0,
        );

  return (
    <div className="border-t border-line px-4 py-3">
      {shipment.method === "PICKUP" && shipment.state === "READY" ? (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 ${
            pickupExpired
              ? "border-red-200 bg-status-danger-soft/50"
              : "border-emerald-200 bg-status-success-soft/60"
          }`}
        >
          <div className="space-y-1">
            <span
              className={`inline-flex rounded px-2 py-0.5 text-2xs font-bold ${
                pickupExpired
                  ? "bg-status-danger text-white"
                  : "bg-status-success-emerald text-white"
              }`}
            >
              {pickupExpired
                ? "自提已过期"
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
            {!pickupExpired && receipt.blocked.length > 0 && (
              <small className="block text-caption text-status-warning-ink">
                其余待核实件数暂不可提
              </small>
            )}
            {shipment.pickupExpiresAt && (
              <small className="block text-caption text-ink-muted">
                {pickupExpired
                  ? `原提货截止 ${formatDateTime(shipment.pickupExpiresAt)} 已过，请联系商家延期后再到店核销`
                  : `请在 ${formatDateTime(shipment.pickupExpiresAt)} 前到店核销`}
              </small>
            )}
          </div>

          <div className="flex flex-col items-end gap-1.5">
            <span className="text-caption font-medium text-ink-muted">
              8位自提核销码
            </span>
            {pickupExpired ? (
              <span className="text-dense font-bold text-status-danger">
                提货码已失效
              </span>
            ) : pickupQty === 0 ? null : pickupCode ? (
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
                onClick={() =>
                  void storefrontApi
                    .loadPickupCode(shipment.id)
                    .then((c) => onPickupCodeLoaded(shipment.id, c))
                    .catch((cause) =>
                      onPickupCodeError(
                        translateStorefrontError(cause, "读取提货码失败"),
                      ),
                    )
                }
              >
                查看自提码
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 text-dense">
          <div className="text-ink-secondary">
            <b className="font-semibold text-ink-storefront">
              {shipmentStatusLabelOf(shipment.method, shipment.state)}
            </b>
            {shipment.method === "SHIP" && shipment.trackingNo && (
              <span>
                {" "}
                · {shipment.carrier}{" "}
                <span className="font-mono">{shipment.trackingNo}</span>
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
      )}
    </div>
  );
}
