import { storefrontApi } from "../storefrontApi";
import {
  formatDateTime,
  formatYuan,
  invoiceStateLabelOf,
  orderHeldRefundCents,
  orderRefundedCents,
  orderStatusInfo,
  shortDocNo,
} from "../storefrontFormat";
import {
  OrderPhoto,
  PriceDisplay,
  SellerBadge,
  SfIcon,
} from "../StorefrontIcons";
import { InlinePopconfirm } from "../StorefrontWidgets";
import type {
  BuyerOrder,
  BuyerPayment,
  BuyerShipment,
  BuyerVoucher,
  InvoiceRequestItem,
  ShopDetail,
} from "../storefrontTypes";
import type { InvoiceModalTarget } from "./buyerCenterModels";
import { BuyerOrderShipmentStrip } from "./BuyerOrderShipmentStrip";

export function BuyerOrderCard({
  order,
  orderPayment,
  latestVoucher,
  shop,
  orderShipments,
  existingInv,
  highlighted,
  pickupCodes,
  quoteNowMs,
  actionBusyId,
  onOpenShop,
  onOpenProductById,
  onCopyText,
  onPickupCodeLoaded,
  onPickupCodeError,
  onOpenTracking,
  onConfirmReceive,
  onReorder,
  onCancelOrder,
  onPayOrder,
  onOpenInvoiceModal,
  onOpenAfterSales,
}: {
  order: BuyerOrder;
  orderPayment: BuyerPayment | undefined;
  latestVoucher: BuyerVoucher | undefined;
  shop: ShopDetail | undefined;
  orderShipments: BuyerShipment[];
  existingInv: InvoiceRequestItem | undefined;
  highlighted: boolean;
  pickupCodes: Record<string, string>;
  quoteNowMs: number;
  actionBusyId: string;
  onOpenShop: (merchantId: string) => void;
  onOpenProductById: (listingId: string) => void;
  onCopyText: (value: string, label: string) => void;
  onPickupCodeLoaded: (shipmentId: string, code: string) => void;
  onPickupCodeError: (message: string) => void;
  onOpenTracking: (shipment: BuyerShipment) => void;
  onConfirmReceive: (
    shipment: BuyerShipment,
    cumulative: Record<string, number>,
  ) => void;
  onReorder: (order: BuyerOrder) => void;
  onCancelOrder: (orderId: string) => void;
  onPayOrder: (order: BuyerOrder) => void;
  onOpenInvoiceModal: (target: InvoiceModalTarget) => void;
  onOpenAfterSales: (order: BuyerOrder) => void;
}) {
  const status = orderStatusInfo(order, orderPayment);
  const shopName = shop?.shopName || "认证源头商家";
  const isSelfOperated =
    (order.sellerType || shop?.sellerType) === "SELF_OPERATED";
  const isPickup = order.delivery?.method === "PICKUP";
  const invStatus = existingInv ? invoiceStateLabelOf(existingInv.state) : null;
  const refundedCents = orderRefundedCents(order);
  const heldRefundCents = orderHeldRefundCents(order);
  const netPaidCents = Math.max(0, order.totalCents - refundedCents);
  const canResubmitRedFlushed =
    existingInv?.state === "RED_FLUSHED" &&
    !existingInv.redAmountVerificationRequired &&
    netPaidCents > 0 &&
    heldRefundCents === 0;
  const redFlushedBadgeLabel = existingInv?.redAmountVerificationRequired
    ? "红冲金额待核"
    : existingInv?.state === "RED_FLUSHED"
      ? canResubmitRedFlushed
        ? "已红冲 · 可重开"
        : netPaidCents > 0 && heldRefundCents > 0
          ? "已红冲 · 售后完结后可重开"
          : "已红冲"
      : null;

  const voucherPending =
    (order.state === "PENDING_PAYMENT" || order.state === "CLOSING") &&
    order.paymentState === "UNPAID" &&
    latestVoucher?.state === "SUBMITTED";
  const voucherRejected =
    order.paymentState !== "PAID" &&
    order.state === "PENDING_PAYMENT" &&
    latestVoucher?.state === "REJECTED";
  const voucherRejectReason = voucherRejected
    ? (latestVoucher?.bankReference ?? "")
        .replace(/^REJECT:\s*/i, "")
        .trim() || "请核实转账流水后重新上传清晰回单"
    : "";

  const stepLabels = [
    "提交订单",
    "付款确认",
    isPickup ? "门店备货" : "商家发货",
    "签收完结",
  ];
  const existingIssuedEvidenceId =
    existingInv?.state === "ISSUED" ? existingInv.evidenceId : undefined;

  return (
    <article className={`sf-order-card ${highlighted ? "is-highlighted" : ""}`}>
      <div className="sf-order-card-head">
        <div className="sf-order-head-left">
          <button
            type="button"
            className="sf-order-shop-btn"
            onClick={() => onOpenShop(order.merchantId)}
          >
            <SellerBadge sellerType={shop?.sellerType} short />
            <b>{shopName}</b>
            <span>&gt;</span>
          </button>
          <span className="sf-order-no">
            订单号 <b>{shortDocNo(order.id)}</b>
            <button
              type="button"
              className="sf-copy-mini"
              onClick={() => onCopyText(order.id, "订单编号")}
              title="复制完整订单编号"
            >
              <SfIcon name="copy" size={12} />
              复制
            </button>
          </span>
          <span className="sf-order-time">
            {formatDateTime(order.createdAt)}
          </span>
        </div>
        <div className="sf-order-head-badges">
          {voucherPending && (
            <span className="sf-order-status sf-tone-blue">水单审核中</span>
          )}
          {voucherRejected && (
            <span className="sf-order-status sf-tone-red">水单已驳回</span>
          )}
          {status.secondaryBadge && (
            <span
              className={`sf-order-status sf-tone-${status.secondaryBadge.tone}`}
            >
              {status.secondaryBadge.label}
            </span>
          )}
          <span className={`sf-order-status sf-tone-${status.tone}`}>
            {status.label}
          </span>
        </div>
      </div>

      {voucherRejected && (
        <div className="sf-inline-alert sf-order-exception-banner">
          水单已驳回：{voucherRejectReason}
          （请点击下方「重新上传水单」重新提交）
        </div>
      )}

      {status.paymentNotice && (
        <div
          className={`sf-order-exception-banner ${
            status.paymentNotice.tone === "alert"
              ? "sf-inline-alert"
              : status.paymentNotice.tone === "success"
                ? "sf-inline-success"
                : "sf-inline-notice"
          }`}
        >
          {status.paymentNotice.text}
        </div>
      )}

      {status.showStepper && (
        <div className="sf-order-stepper" aria-label="订单进度">
          {stepLabels.map((lbl, idx) => {
            const done = idx < status.stepIndex || order.state === "COMPLETED";
            const current =
              idx === status.stepIndex && order.state !== "COMPLETED";
            return (
              <div
                key={lbl}
                className={`sf-order-step-item ${done ? "is-done" : ""} ${current ? "is-current" : ""}`}
              >
                <span className="sf-order-step-dot">{done ? "✓" : idx + 1}</span>
                <span className="sf-order-step-label">{lbl}</span>
              </div>
            );
          })}
        </div>
      )}

      <div className="sf-order-card-body">
        <div className="sf-order-lines">
          {order.lines.map((line) => (
            <div key={line.lineId} className="sf-order-line-row">
              <OrderPhoto
                orderId={order.id}
                listingId={line.listingId}
                disclosureSnapshot={line.disclosureSnapshot}
                title={line.title}
              />
              <div className="sf-order-line-title">
                <button
                  type="button"
                  onClick={() => onOpenProductById(line.listingId)}
                >
                  {line.title}
                </button>
                <small>数量 × {line.quantity}</small>
              </div>
              <div className="sf-order-line-subtotal">
                ¥{formatYuan(line.goodsCents)}
              </div>
            </div>
          ))}
        </div>

        <div className="sf-order-total-col">
          <PriceDisplay cents={order.totalCents} size="md" />
          <small>
            {order.freightCents === 0
              ? "免运费"
              : `含运费 ¥${formatYuan(order.freightCents)}`}
          </small>
          {status.isPaymentException && (
            <small>已实收 ¥{formatYuan(status.capturedAmountCents)}</small>
          )}
          {status.isRefundedException && (
            <small>已退回 ¥{formatYuan(status.refundedAmountCents)}</small>
          )}
          <span className="sf-delivery-chip">
            {isPickup ? "门店自提" : "快递寄送"}
          </span>
        </div>
      </div>

      <div className="sf-order-delivery-bar">
        <SfIcon name={isPickup ? "location" : "truck"} size={15} />
        {isPickup ? (
          <span>
            自提门店：
            <b>{order.delivery?.pickupPointName || "指定自提点"}</b>
            {order.delivery?.address ? ` · ${order.delivery.address}` : ""}
            {order.delivery?.pickupPointHours
              ? `（营业 ${order.delivery.pickupPointHours}）`
              : ""}
          </span>
        ) : (
          <span>
            收货人：{order.delivery?.receiver}（{order.delivery?.phone}） ·{" "}
            {order.delivery?.address}
          </span>
        )}
      </div>

      {orderShipments.map((sh) => (
        <BuyerOrderShipmentStrip
          key={sh.id}
          order={order}
          orderShipments={orderShipments}
          shipment={sh}
          heldRefundCents={heldRefundCents}
          pickupCode={pickupCodes[sh.id]}
          quoteNowMs={quoteNowMs}
          actionBusyId={actionBusyId}
          onCopyText={onCopyText}
          onPickupCodeLoaded={onPickupCodeLoaded}
          onPickupCodeError={onPickupCodeError}
          onOpenTracking={onOpenTracking}
          onConfirmReceive={onConfirmReceive}
        />
      ))}

      {isPickup &&
        order.paymentState === "PAID" &&
        orderShipments.length === 0 &&
        order.state === "ACTIVE" && (
          <div className="sf-pickup-waiting-bar">
            <SfIcon name="clock" size={15} />
            <span>待门店备货，完成后显示提货码</span>
          </div>
        )}

      <div className="sf-order-card-foot">
        <div className="sf-order-foot-left">
          {existingInv && invStatus && (
            <span
              className={`sf-inv-status-pill sf-tone-${canResubmitRedFlushed ? "orange" : invStatus.tone}`}
            >
              <SfIcon name="invoice" size={13} />
              {redFlushedBadgeLabel ?? invStatus.label}
              {existingInv.invoiceNo
                ? ` · ${existingInv.state === "RED_FLUSHED" ? "原票号" : "发票号"} ${existingInv.invoiceNo}`
                : ""}
            </span>
          )}
        </div>

        <div className="sf-order-foot-actions">
          {order.scene === "WHOLESALE" && (
            <button
              type="button"
              className="sf-btn sf-btn-outline sf-btn-sm"
              disabled={actionBusyId === `reorder_${order.id}`}
              onClick={() => onReorder(order)}
            >
              <SfIcon name="cart" size={14} />
              {actionBusyId === `reorder_${order.id}` ? "正在加购…" : "再次采购"}
            </button>
          )}

          {order.state === "PENDING_PAYMENT" && order.paymentState !== "PAID" && (
            <>
              <InlinePopconfirm
                prompt="确认取消？"
                disabled={actionBusyId === order.id}
                triggerClassName="sf-btn sf-btn-ghost sf-btn-sm"
                onConfirm={() => onCancelOrder(order.id)}
              >
                取消订单
              </InlinePopconfirm>
              <button
                type="button"
                className="sf-btn sf-btn-primary sf-btn-sm"
                onClick={() => onPayOrder(order)}
              >
                {voucherRejected
                  ? "重新上传水单"
                  : voucherPending
                    ? "查看收银台"
                    : "立即付款"}
              </button>
            </>
          )}

          {order.paymentState === "PAID" &&
            order.state !== "CANCELLED" &&
            order.state !== "CLOSED" && (
              <>
                {isSelfOperated &&
                  (existingIssuedEvidenceId && existingInv ? (
                    <button
                      type="button"
                      className="sf-btn sf-btn-outline sf-btn-sm"
                      onClick={() =>
                        void storefrontApi.downloadEvidenceFile(
                          existingIssuedEvidenceId,
                          `电子发票-${existingInv.invoiceNo || shortDocNo(order.id)}.pdf`,
                        )
                      }
                    >
                      下载电子发票
                    </button>
                  ) : canResubmitRedFlushed ? (
                    <button
                      type="button"
                      className="sf-btn sf-btn-outline sf-btn-sm"
                      onClick={() =>
                        onOpenInvoiceModal({
                          order,
                          existingInvoice: existingInv,
                        })
                      }
                    >
                      重新开票
                    </button>
                  ) : !existingInv || existingInv.state === "REJECTED" ? (
                    <button
                      type="button"
                      className="sf-btn sf-btn-outline sf-btn-sm"
                      onClick={() =>
                        onOpenInvoiceModal({
                          order,
                          existingInvoice: existingInv ?? null,
                        })
                      }
                    >
                      {existingInv?.state === "REJECTED"
                        ? "重新申请开票"
                        : "申请开票"}
                    </button>
                  ) : null)}

                <button
                  type="button"
                  className="sf-btn sf-btn-ghost sf-btn-sm"
                  onClick={() => onOpenAfterSales(order)}
                >
                  申请售后
                </button>
              </>
            )}
        </div>
      </div>
    </article>
  );
}
