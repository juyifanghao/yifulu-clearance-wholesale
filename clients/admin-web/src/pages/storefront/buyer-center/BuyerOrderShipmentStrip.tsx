import { isPickupShipmentExpired } from "../../../domain/pickupCodeValidity";
import { receiptQuantities } from "../../../domain/receiptQuantities";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import { formatDateTime, shipmentStatusLabelOf } from "../storefrontFormat";
import { InlinePopconfirm } from "../StorefrontWidgets";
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
    <div className="sf-shipment-strip">
      {shipment.method === "PICKUP" && shipment.state === "READY" ? (
        <div
          className={`sf-pickup-code-card${pickupExpired ? " sf-pickup-code-card-expired" : ""}`}
        >
          <div className="sf-pickup-code-left">
            <span
              className={`sf-pickup-code-badge${pickupExpired ? " sf-pickup-code-badge-expired" : ""}`}
            >
              {pickupExpired
                ? "自提已过期"
                : pickupCode && pickupQty > 0
                  ? `本次可提 ${pickupQty} 件`
                  : pickupQty > 0
                    ? "取码核实本次可提数量"
                    : "当前暂无可提数量"}
            </span>
            <p>
              提货点：
              {shipment.pickupLocation ||
                order.delivery?.pickupPointName ||
                order.delivery?.address}
            </p>
            {!pickupExpired && receipt.blocked.length > 0 && (
              <small>其余待核实件数暂不可提</small>
            )}
            {shipment.pickupExpiresAt && (
              <small>
                {pickupExpired
                  ? `原提货截止 ${formatDateTime(shipment.pickupExpiresAt)} 已过，请联系商家延期后再到店核销`
                  : `请在 ${formatDateTime(shipment.pickupExpiresAt)} 前到店核销`}
              </small>
            )}
          </div>
          <div className="sf-pickup-code-right">
            <span className="sf-pickup-code-label">8位自提核销码</span>
            {pickupExpired ? (
              <span className="sf-pickup-expired-note">提货码已失效</span>
            ) : pickupQty === 0 ? null : pickupCode ? (
              <div className="sf-pickup-digits">
                <strong>{formatSpacedCode(pickupCode)}</strong>
                <button
                  type="button"
                  className="sf-btn sf-btn-outline sf-btn-sm"
                  onClick={() => onCopyText(pickupCode, "8位自提码")}
                >
                  复制提货码
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="sf-btn sf-btn-primary sf-btn-sm"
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
        <div className="sf-ship-row">
          <div>
            <b>{shipmentStatusLabelOf(shipment.method, shipment.state)}</b>
            {shipment.method === "SHIP" && shipment.trackingNo && (
              <span>
                {" "}
                · {shipment.carrier} {shipment.trackingNo}
              </span>
            )}
          </div>
          <div className="sf-ship-row-actions">
            {shipment.method === "SHIP" && (
              <button
                type="button"
                className="sf-btn sf-btn-outline sf-btn-sm"
                onClick={() => onOpenTracking(shipment)}
              >
                物流轨迹
              </button>
            )}
            {receipt.blocked.length > 0 && (
              <small>部分商品的历史退款正在核实包裹归属</small>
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
                  triggerClassName="sf-btn sf-btn-primary sf-btn-sm"
                  onConfirm={() => onConfirmReceive(shipment, receipt.cumulative)}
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
