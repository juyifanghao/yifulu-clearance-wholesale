import { lazy, Suspense, useRef, useState } from "react";
import {
  Clock,
  Copy,
  FileText,
  MapPin,
  ShoppingCart,
  Truck,
} from "lucide-react";
import { computeBuyerOrderFulfillmentQuantities } from "../../../domain/buyerOrderView";
import { PURCHASE_PURPOSE_LABEL } from "../../../constants/domainLabels";
import {
  OrderPhoto,
  PriceDisplay,
  SF_ALERT_ERROR,
  SF_ALERT_NOTICE,
  SF_ALERT_SUCCESS,
  SF_BTN_GHOST_SM,
  SF_BTN_OUTLINE_SM,
  SF_BTN_PRIMARY_SM,
  SellerBadge,
} from "../StorefrontPrimitives";
import { InlinePopconfirm } from "../StorefrontWidgets";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  computeBuyerOrderInvoiceableCents,
  formatDateTime,
  formatYuan,
  invoiceIssuerModeLabelOf,
  invoiceStateLabelOf,
  orderHeldRefundCents,
  orderRefundedCents,
  orderStatusInfo,
  shortDocNo,
} from "../storefrontFormat";
import type { BuyerOrder, BuyerShipment } from "../storefrontTypes";
import { BuyerOrderShipmentStrip } from "./BuyerOrderShipmentStrip";
import {
  storefrontToneBadgeClass,
  type InvoiceModalTarget,
} from "./buyerCenterModels";

const LazyOrderProcurementDocumentModal = lazy(() =>
  import("../../../components/OrderProcurementDocumentModal").then((mod) => ({
    default: mod.OrderProcurementDocumentModal,
  })),
);

export function BuyerOrderCard({
  order,
  highlighted,
  pickupCodes,
  quoteNowMs,
  actionBusyId,
  onNotify,
  onOpenShop,
  onOpenProductById,
  onCopyText,
  onPickupCodeLoaded,
  onPickupCodeError,
  onOpenTracking,
  onConfirmReceive,
  onReorder,
  onCancelOrder,
  onConfirmOrderFreight,
  onPayOrder,
  onOpenInvoiceModal,
  onOpenAfterSales,
}: {
  order: BuyerOrder;
  highlighted: boolean;
  pickupCodes: Record<string, string>;
  quoteNowMs: number;
  actionBusyId: string;
  onNotify?: (text: string, tone?: "success" | "info" | "warning") => void;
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
  onConfirmOrderFreight?: (order: BuyerOrder, accept: boolean) => void;
  onPayOrder: (order: BuyerOrder) => void;
  onOpenInvoiceModal: (target: InvoiceModalTarget) => void;
  onOpenAfterSales: (order: BuyerOrder) => void;
}) {
  const [docOrderId, setDocOrderId] = useState<string | null>(null);
  const [downloadingInvoice, setDownloadingInvoice] = useState(false);
  const downloadingInvoiceRef = useRef(false);
  const orderPayment = order._latestPayment ?? undefined;
  const latestVoucher = order._latestVoucher ?? undefined;
  const orderShipments = order._shipments ?? [];
  const existingInv = order._latestInvoice ?? undefined;
  const status = orderStatusInfo(order, orderPayment);
  const fulfillment = computeBuyerOrderFulfillmentQuantities(order);
  const shopName = order._shopName || "认证源头商家";
  const resolvedSellerType = order._sellerType ?? order.sellerType ?? undefined;
  const isSelfOperated = resolvedSellerType === "SELF_OPERATED";
  const effectiveTaxPolicy = order.taxPolicySnapshot ?? order._taxPolicy ?? null;
  const supportedInvoiceTypes = effectiveTaxPolicy?.supportedInvoiceTypes ?? [];
  const supportsOnlineInvoice =
    isSelfOperated || supportedInvoiceTypes.length > 0;
  const isPickup = order.delivery?.method === "PICKUP";
  const invStatus = existingInv
    ? invoiceStateLabelOf(existingInv.state, existingInv.issuerMode)
    : null;
  const invIssuerBadge = existingInv
    ? invoiceIssuerModeLabelOf(existingInv.issuerMode)
    : null;
  const refundedCents = orderRefundedCents(order);
  const heldRefundCents = orderHeldRefundCents(order);
  const refundBudget = order.refundBudget as
    | (NonNullable<BuyerOrder["refundBudget"]> & {
        unshippedRefundedQty?: Record<string, number>;
      })
    | undefined;
  const hasAfterSalesHold =
    !status.isPaymentException &&
    order.paymentState === "PAID" &&
    heldRefundCents > 0;
  const remainingRefundableQty =
    refundedCents + heldRefundCents >= order.totalCents && order.totalCents > 0
      ? 0
      : order.lines.reduce((sum, line) => {
          const held = Number(refundBudget?.heldQty?.[line.lineId] ?? 0);
          const paid = Math.max(
            Number(refundBudget?.paidQty?.[line.lineId] ?? 0),
            Number(refundBudget?.unshippedRefundedQty?.[line.lineId] ?? 0) +
              Number(refundBudget?.inTransitRefundedQty?.[line.lineId] ?? 0),
          );
          return sum + Math.max(0, Number(line.quantity ?? 0) - held - paid);
        }, 0);
  const showLineFulfillmentProgress =
    order.state === "ACTIVE" &&
    order.paymentState === "PAID" &&
    fulfillment.shippedQty > 0;
  const { invoiceableCents } = computeBuyerOrderInvoiceableCents(
    order,
    order._taxPolicy ?? undefined,
  );
  const canResubmitRedFlushed =
    existingInv?.state === "RED_FLUSHED" &&
    !existingInv.redAmountVerificationRequired &&
    invoiceableCents > 0 &&
    heldRefundCents === 0;
  const redFlushedBadgeLabel = existingInv?.redAmountVerificationRequired
    ? "红冲金额待核"
    : existingInv?.state === "RED_FLUSHED"
      ? canResubmitRedFlushed
        ? "已红冲 · 可重开"
        : invoiceableCents > 0 && heldRefundCents > 0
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
    <article
      className={`overflow-hidden rounded-2xl border bg-surface shadow-card transition-shadow ${
        highlighted
          ? "border-brand-storefront ring-2 ring-brand-storefront/20"
          : "border-line"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-canvas-subtle px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-3 text-dense">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 font-bold text-ink-storefront hover:text-brand-storefront"
            onClick={() => onOpenShop(order.merchantId)}
          >
            <SellerBadge sellerType={resolvedSellerType} short />
            <b>{shopName}</b>
            <span className="text-ink-muted">&gt;</span>
          </button>
          <span className="inline-flex items-center gap-1.5 text-ink-muted">
            订单号{" "}
            <b className="font-mono text-ink-secondary">
              {shortDocNo(order.id)}
            </b>
            <button
              type="button"
              className="inline-flex items-center gap-0.5 rounded border border-line bg-surface px-1.5 py-0.5 text-2xs text-ink-secondary hover:border-brand-storefront hover:text-brand-storefront"
              onClick={() => onCopyText(order.id, "订单编号")}
              title="复制完整订单编号"
            >
              <Copy size={11} />
              复制
            </button>
          </span>
          <span className="text-caption text-ink-muted tabular-nums">
            {formatDateTime(order.createdAt)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {voucherPending && (
            <span className={storefrontToneBadgeClass("blue")}>水单审核中</span>
          )}
          {voucherRejected && (
            <span className={storefrontToneBadgeClass("red")}>水单已驳回</span>
          )}
          {hasAfterSalesHold && (
            <span className={storefrontToneBadgeClass("orange")}>
              售后处理中 · 冻结 ¥{formatYuan(heldRefundCents)}
            </span>
          )}
          {status.secondaryBadge && (
            <span
              className={storefrontToneBadgeClass(status.secondaryBadge.tone)}
            >
              {status.secondaryBadge.label}
            </span>
          )}
          <span className={storefrontToneBadgeClass(status.tone)}>
            {status.label}
          </span>
        </div>
      </div>

      {voucherRejected && (
        <div className="px-4 pt-3">
          <div className={SF_ALERT_ERROR}>
            水单已驳回：{voucherRejectReason}
            （请点击下方「重新上传水单」重新提交）
          </div>
        </div>
      )}

      {hasAfterSalesHold && (
        <div className="px-4 pt-3">
          <div className={SF_ALERT_NOTICE}>
            {order.state === "ACTIVE"
              ? `售后处理中 · 暂冻结核销/收货（冻结 ¥${formatYuan(heldRefundCents)}）`
              : `售后处理中 · 退款审核中（冻结 ¥${formatYuan(heldRefundCents)}）`}
          </div>
        </div>
      )}

      {status.paymentNotice && (
        <div className="px-4 pt-3">
          <div
            className={
              status.paymentNotice.tone === "alert"
                ? SF_ALERT_ERROR
                : status.paymentNotice.tone === "success"
                  ? SF_ALERT_SUCCESS
                  : SF_ALERT_NOTICE
            }
          >
            {status.paymentNotice.text}
          </div>
        </div>
      )}

      {status.showStepper && (
        <div
          className="grid grid-cols-4 gap-2 border-b border-line bg-surface px-4 py-2.5"
          aria-label="订单进度"
        >
          {stepLabels.map((lbl, idx) => {
            const done = idx < status.stepIndex || order.state === "COMPLETED";
            const current =
              idx === status.stepIndex && order.state !== "COMPLETED";
            return (
              <div key={lbl} className="flex items-center gap-2 text-caption">
                <span
                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-2xs font-bold ${
                    done
                      ? "bg-status-success text-white"
                      : current
                        ? "bg-brand-storefront text-white"
                        : "bg-canvas-muted text-ink-muted"
                  }`}
                >
                  {done ? "✓" : idx + 1}
                </span>
                <span
                  className={`truncate ${
                    current
                      ? "font-bold text-brand-storefront"
                      : done
                        ? "font-medium text-ink-storefront"
                        : "text-ink-muted"
                  }`}
                >
                  {lbl}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-[minmax(0,1fr)_170px]">
        <div className="divide-y divide-line">
          {order.lines.map((line) => {
            const lineShipped = Math.max(
              0,
              Number(order.shipped?.[line.lineId] ?? 0),
            );
            const lineReceived = Math.max(
              0,
              Number(order.received?.[line.lineId] ?? 0),
            );
            const lineUnshippedRefunded = Math.max(
              0,
              Number(refundBudget?.unshippedRefundedQty?.[line.lineId] ?? 0),
            );
            const lineRemainingToShip = Math.max(
              0,
              line.quantity - lineShipped - lineUnshippedRefunded,
            );
            return (
              <div
                key={line.lineId}
                className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0"
              >
                <OrderPhoto
                  orderId={order.id}
                  listingId={line.listingId}
                  disclosureSnapshot={line.disclosureSnapshot}
                  fallbackImageId={order._lineImages?.[line.listingId]}
                  title={line.title}
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <button
                    type="button"
                    className="block truncate text-left text-console font-semibold text-ink-storefront hover:text-brand-storefront"
                    onClick={() => onOpenProductById(line.listingId)}
                  >
                    {line.title}
                  </button>
                  <div className="flex flex-wrap items-center gap-2 text-caption text-ink-muted">
                    <span>数量 × {line.quantity}</span>
                    {showLineFulfillmentProgress && (
                      <span className="rounded bg-canvas-storefront px-1.5 py-0.5 text-2xs font-medium text-ink-secondary">
                        {isPickup
                          ? `已备 ${lineShipped} / 已提 ${lineReceived}`
                          : `已发 ${lineShipped} / 已收 ${lineReceived}`}
                        {lineRemainingToShip > 0
                          ? isPickup
                            ? `（待备 ${lineRemainingToShip}）`
                            : `（待发 ${lineRemainingToShip}）`
                          : ""}
                      </span>
                    )}
                  </div>
                </div>
                <div className="shrink-0 text-dense font-semibold text-ink-secondary tabular-nums">
                  ¥{formatYuan(line.goodsCents)}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-row flex-wrap items-center justify-between gap-1.5 border-t border-line pt-3 md:flex-col md:items-end md:justify-center md:border-t-0 md:border-l md:pt-0 md:pl-4">
          <PriceDisplay cents={order.totalCents} size="md" />
          <small className="text-caption text-ink-muted">
            {order.freightSettlement === "COLLECT_ON_DELIVERY" ||
            order.freightMode === "FREIGHT_COLLECT"
              ? order.freightCents > 0
                ? `含线上运费 ¥${formatYuan(order.freightCents)} + 部分商品专线到付（线下付给物流商）`
                : "专线运费到付（线下付给物流商）"
              : order.state === "AWAITING_FREIGHT_QUOTE"
                ? "运费待商家核定"
                : order.state === "AWAITING_FREIGHT_CONFIRM"
                  ? `核定运费 ¥${formatYuan(order.freightCents)}（待确认）`
                  : order.freightCents === 0
                    ? "免运费"
                    : `含运费 ¥${formatYuan(order.freightCents)}`}
          </small>
          {order.purchasePurpose && PURCHASE_PURPOSE_LABEL[order.purchasePurpose] && (
            <small className="text-2xs text-ink-muted">
              用途：{PURCHASE_PURPOSE_LABEL[order.purchasePurpose]}
            </small>
          )}
          {order.disclosureAckAt && (
            <small className="text-2xs text-ink-muted">
              已签署清仓瑕疵知情确认
            </small>
          )}
          {status.isPaymentException && (
            <small className="text-caption font-medium text-status-warning-ink">
              已实收 ¥{formatYuan(status.capturedAmountCents)}
            </small>
          )}
          {status.isRefundedException && (
            <small className="text-caption font-medium text-status-success-ink">
              已退回 ¥{formatYuan(status.refundedAmountCents)}
            </small>
          )}
          <span className="rounded bg-canvas-storefront px-2 py-0.5 text-2xs font-semibold text-ink-secondary">
            {isPickup ? "门店自提" : "快递寄送"}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-line bg-canvas-subtle px-4 py-2 text-dense text-ink-secondary">
        {isPickup ? (
          <MapPin size={14} className="shrink-0 text-brand-storefront" />
        ) : (
          <Truck size={14} className="shrink-0 text-ink-muted" />
        )}
        {isPickup ? (
          <span className="min-w-0 flex-1">
            自提门店：
            <b className="text-ink-storefront">
              {order.delivery?.pickupPointName || "指定自提点"}
            </b>
            {order.delivery?.address ? ` · ${order.delivery.address}` : ""}
            {order.delivery?.pickupPointHours
              ? `（营业 ${order.delivery.pickupPointHours}）`
              : ""}
          </span>
        ) : (
          <span className="min-w-0 flex-1">
            收货人：{order.delivery?.receiver}（{order.delivery?.phone}） ·{" "}
            {order.delivery?.address}
          </span>
        )}
      </div>

      {orderShipments.map((sh, idx) => (
        <BuyerOrderShipmentStrip
          key={sh.id}
          order={order}
          orderShipments={orderShipments}
          shipment={sh}
          parcelIndex={idx + 1}
          parcelCount={orderShipments.length}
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
        fulfillment.shippedQty === 0 &&
        order.state === "ACTIVE" && (
          <div className="flex items-center gap-2 border-t border-line bg-status-warning-soft/60 px-4 py-2 text-dense text-status-warning-ink">
            <Clock size={14} className="shrink-0" />
            <span>待门店备货，完成后显示提货码</span>
          </div>
        )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {existingInv && invStatus && (
            <>
              {invIssuerBadge && (
                <span
                  className={storefrontToneBadgeClass(invIssuerBadge.tone)}
                >
                  {invIssuerBadge.label}
                </span>
              )}
              <span
                className={storefrontToneBadgeClass(
                  canResubmitRedFlushed ? "orange" : invStatus.tone,
                )}
              >
                <FileText size={12} />
                {redFlushedBadgeLabel ?? invStatus.label}
                {existingInv.invoiceNo
                  ? ` · ${existingInv.state === "RED_FLUSHED" ? "原票号" : "发票号"} ${existingInv.invoiceNo}`
                  : ""}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {order.scene === "WHOLESALE" && (
            <button
              type="button"
              className={SF_BTN_OUTLINE_SM}
              disabled={actionBusyId === `reorder_${order.id}`}
              onClick={() => onReorder(order)}
            >
              <ShoppingCart size={13} />
              {actionBusyId === `reorder_${order.id}`
                ? "正在加购…"
                : "再次采购"}
            </button>
          )}

          {order.state === "AWAITING_FREIGHT_QUOTE" &&
            order.paymentState !== "PAID" && (
              <InlinePopconfirm
                prompt="确认取消该待核定运费订单？取消后库存将释放。"
                disabled={actionBusyId === order.id}
                triggerClassName={SF_BTN_GHOST_SM}
                onConfirm={() => onCancelOrder(order.id)}
              >
                取消订单
              </InlinePopconfirm>
            )}

          {order.state === "AWAITING_FREIGHT_CONFIRM" &&
            order.paymentState !== "PAID" &&
            onConfirmOrderFreight && (
              <>
                <InlinePopconfirm
                  prompt="拒绝核定运费并取消订单？取消后预占库存将立即释放。"
                  disabled={actionBusyId === `freight_${order.id}`}
                  triggerClassName={SF_BTN_GHOST_SM}
                  onConfirm={() => onConfirmOrderFreight(order, false)}
                >
                  拒绝运费并取消
                </InlinePopconfirm>
                <button
                  type="button"
                  className={SF_BTN_PRIMARY_SM}
                  disabled={actionBusyId === `freight_${order.id}`}
                  onClick={() => onConfirmOrderFreight(order, true)}
                >
                  {actionBusyId === `freight_${order.id}`
                    ? "处理中…"
                    : "确认运费并去付款"}
                </button>
              </>
            )}

          {order.state === "PENDING_PAYMENT" &&
            order.paymentState !== "PAID" && (
              <>
                <InlinePopconfirm
                  prompt="确认取消？"
                  disabled={actionBusyId === order.id}
                  triggerClassName={SF_BTN_GHOST_SM}
                  onConfirm={() => onCancelOrder(order.id)}
                >
                  取消订单
                </InlinePopconfirm>
                <button
                  type="button"
                  className={SF_BTN_PRIMARY_SM}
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

          <button
            type="button"
            className={SF_BTN_GHOST_SM}
            onClick={() => setDocOrderId(order.id)}
          >
            <FileText size={13} />
            采购确认单
          </button>

          {order.paymentState === "PAID" &&
            order.state !== "CANCELLED" &&
            order.state !== "CLOSED" && (
              <>
                {supportsOnlineInvoice &&
                  (() => {
                    const redFlushEvidenceId =
                      existingInv?.state === "RED_FLUSHED" &&
                      existingInv.redFlushEvidenceId
                        ? existingInv.redFlushEvidenceId
                        : undefined;
                    const triggerEvidenceDownload = (
                      evidenceId: string,
                      filename: string,
                      fallbackMessage: string,
                    ) => {
                      if (downloadingInvoiceRef.current) return;
                      downloadingInvoiceRef.current = true;
                      setDownloadingInvoice(true);
                      void (async () => {
                        try {
                          await storefrontApi.downloadEvidenceFile(
                            evidenceId,
                            filename,
                          );
                        } catch (cause) {
                          onNotify?.(
                            translateStorefrontError(cause, fallbackMessage),
                            "warning",
                          );
                        } finally {
                          downloadingInvoiceRef.current = false;
                          setDownloadingInvoice(false);
                        }
                      })();
                    };
                    return (
                      <>
                        {redFlushEvidenceId && existingInv && (
                          <button
                            type="button"
                            className={SF_BTN_OUTLINE_SM}
                            disabled={downloadingInvoice}
                            onClick={() =>
                              triggerEvidenceDownload(
                                redFlushEvidenceId,
                                `红字发票-${existingInv.redFlushInvoiceNo || order.id}.pdf`,
                                "红字发票下载失败，请稍后重试",
                              )
                            }
                          >
                            {downloadingInvoice ? "下载中…" : "下载红字发票"}
                          </button>
                        )}
                        {existingIssuedEvidenceId && existingInv ? (
                          <button
                            type="button"
                            className={SF_BTN_OUTLINE_SM}
                            disabled={downloadingInvoice}
                            onClick={() =>
                              triggerEvidenceDownload(
                                existingIssuedEvidenceId,
                                `电子发票-${existingInv.invoiceNo || shortDocNo(order.id)}.pdf`,
                                "电子发票下载失败，请稍后重试",
                              )
                            }
                          >
                            {downloadingInvoice ? "下载中…" : "下载电子发票"}
                          </button>
                        ) : canResubmitRedFlushed ? (
                          <button
                            type="button"
                            className={SF_BTN_OUTLINE_SM}
                            onClick={() =>
                              onOpenInvoiceModal({
                                order,
                                existingInvoice: existingInv,
                              })
                            }
                          >
                            重新开票
                          </button>
                        ) : (!existingInv || existingInv.state === "REJECTED") &&
                          invoiceableCents > 0 ? (
                          <button
                            type="button"
                            className={SF_BTN_OUTLINE_SM}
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
                        ) : null}
                      </>
                    );
                  })()}

                {remainingRefundableQty > 0 && (
                  <button
                    type="button"
                    className={SF_BTN_GHOST_SM}
                    onClick={() => onOpenAfterSales(order)}
                  >
                    申请售后
                  </button>
                )}
              </>
            )}
        </div>
      </div>

      {docOrderId && (
        <Suspense fallback={null}>
          <LazyOrderProcurementDocumentModal
            orderId={docOrderId}
            surface="buyer"
            onClose={() => setDocOrderId(null)}
            onNotify={onNotify}
          />
        </Suspense>
      )}
    </article>
  );
}
