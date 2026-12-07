import { formatStorefrontYuan } from "./money";

export type BuyerOrderBucket =
  | "ALL"
  | "PENDING_PAY"
  | "PENDING_SHIP"
  | "PENDING_RECEIVE"
  | "PENDING_PICKUP"
  | "EXCEPTION"
  | "DONE";

export type BuyerOrderTone = "orange" | "blue" | "teal" | "green" | "crimson" | "muted";

export interface BuyerOrderRefundBudgetLike {
  held?: number;
  refunded?: number;
  heldCents?: Record<string, number>;
  paidCents?: Record<string, number>;
  freightHeld?: number;
  freightPaid?: number;
}

export interface BuyerOrderLike {
  state: string;
  paymentState: string;
  totalCents: number;
  delivery?: { method?: string };
  shipped?: Record<string, number>;
  refundBudget?: BuyerOrderRefundBudgetLike;
}

export interface BuyerPaymentLike {
  state?: string;
  amountCents?: number;
  refundedCents?: number;
  channel?: string;
}

export interface BuyerOrderStatusView {
  label: string;
  secondaryBadge?: {
    label: string;
    tone: BuyerOrderTone;
  };
  bucket: BuyerOrderBucket;
  tone: BuyerOrderTone;
  stepIndex: 0 | 1 | 2 | 3;
  showStepper: boolean;
  canPay: boolean;
  canCancel: boolean;
  isPaymentException: boolean;
  isRefundedException: boolean;
  capturedAmountCents: number;
  refundedAmountCents: number;
  heldRefundCents: number;
  paymentNotice?: {
    tone: "alert" | "notice" | "success";
    text: string;
  };
  amountTag: string;
}

export function orderRefundedCents(order: Pick<BuyerOrderLike, "refundBudget">): number {
  if (typeof order.refundBudget?.refunded === "number") {
    return order.refundBudget.refunded;
  }
  const paidLines = Object.values(order.refundBudget?.paidCents ?? {}).reduce(
    (sum, n) => sum + Number(n ?? 0),
    0,
  );
  return paidLines + Number(order.refundBudget?.freightPaid ?? 0);
}

export function orderHeldRefundCents(order: Pick<BuyerOrderLike, "refundBudget">): number {
  if (typeof order.refundBudget?.held === "number") {
    return order.refundBudget.held;
  }
  const heldLines = Object.values(order.refundBudget?.heldCents ?? {}).reduce(
    (sum, n) => sum + Number(n ?? 0),
    0,
  );
  return heldLines + Number(order.refundBudget?.freightHeld ?? 0);
}

/**
 * Authoritative buyer-side lifecycle projection for TradeOrder (state + paymentState + refundBudget).
 * Mirrors TradeOrder.java exhaustively:
 * - PENDING_PAYMENT (UNPAID) -> 待付款
 * - CLOSING (UNPAID) -> 关闭核实中 (NOT 待付款)
 * - PAYMENT_EXCEPTION (CAPTURED_EXCEPTION) -> 付款异常 (funds received, fulfillment paused)
 * - CANCELLED + REFUNDED_EXCEPTION -> 已取消 + 异常款已退回 (shows exact refunded amount)
 * - CANCELLED (UNPAID) -> 已取消
 * - CLOSED -> 已退款关闭
 * - ACTIVE (PAID) -> 待卖家发货/待门店备货 (PENDING_SHIP) or 已发货待收货 (PENDING_RECEIVE) / 已备妥待自提 (PENDING_PICKUP)
 * - COMPLETED (PAID) -> 交易完成
 * Never falls back to 待付款 for exception, closing, or unrecognized states.
 */
export function resolveBuyerOrderStatus(
  order: BuyerOrderLike,
  payment?: BuyerPaymentLike | null,
): BuyerOrderStatusView {
  const refundedBudget = orderRefundedCents(order);
  const heldRefundCents = orderHeldRefundCents(order);
  const capturedAmountCents =
    payment && typeof payment.amountCents === "number" && payment.amountCents > 0
      ? payment.amountCents
      : order.totalCents;
  const effectiveRefundedCents =
    refundedBudget > 0
      ? refundedBudget
      : payment && typeof payment.refundedCents === "number" && payment.refundedCents > 0
        ? payment.refundedCents
        : 0;

  if (order.state === "PAYMENT_EXCEPTION" || order.paymentState === "CAPTURED_EXCEPTION") {
    const reversalInProgress = heldRefundCents > 0;
    const capturedYuan = formatStorefrontYuan(capturedAmountCents);
    const heldYuan = formatStorefrontYuan(heldRefundCents);
    return {
      label: "付款异常",
      secondaryBadge: reversalInProgress
        ? { label: "冲正退款中", tone: "orange" }
        : { label: "款已收到 · 待退回", tone: "crimson" },
      bucket: "EXCEPTION",
      tone: "crimson",
      stepIndex: 0,
      showStepper: false,
      canPay: false,
      canCancel: false,
      isPaymentException: true,
      isRefundedException: false,
      capturedAmountCents,
      refundedAmountCents: effectiveRefundedCents,
      heldRefundCents,
      paymentNotice: {
        tone: "alert",
        text: reversalInProgress
          ? `付款异常：款项 ¥${capturedYuan} 已收到，因订单已超期关闭，订单暂停履约；财务已发起全额冲正退款（¥${heldYuan}），请等待退款到账确认，切勿重复付款。`
          : `付款异常：款项 ¥${capturedYuan} 已收到，因订单已超期关闭，订单暂停履约，无需再次付款。请联系平台财务核实并办理原路退回。`,
      },
      amountTag: "异常实收",
    };
  }

  if (order.state === "CANCELLED" && order.paymentState === "REFUNDED_EXCEPTION") {
    const refundedCents = effectiveRefundedCents > 0 ? effectiveRefundedCents : order.totalCents;
    const refundedYuan = formatStorefrontYuan(refundedCents);
    return {
      label: "已取消",
      secondaryBadge: { label: "异常款已退回", tone: "green" },
      bucket: "DONE",
      tone: "muted",
      stepIndex: 0,
      showStepper: false,
      canPay: false,
      canCancel: false,
      isPaymentException: false,
      isRefundedException: true,
      capturedAmountCents,
      refundedAmountCents: refundedCents,
      heldRefundCents,
      paymentNotice: {
        tone: "success",
        text: `异常收款已冲正退回：款项 ¥${refundedYuan} 已全额退回，原订单已关闭，无需再次付款。`,
      },
      amountTag: "已退回",
    };
  }

  if (order.state === "CANCELLED") {
    return {
      label: "已取消",
      bucket: "DONE",
      tone: "muted",
      stepIndex: 0,
      showStepper: false,
      canPay: false,
      canCancel: false,
      isPaymentException: false,
      isRefundedException: false,
      capturedAmountCents: 0,
      refundedAmountCents: effectiveRefundedCents,
      heldRefundCents,
      amountTag: "订单总额",
    };
  }

  if (order.state === "CLOSING") {
    return {
      label: "关闭核实中",
      bucket: "EXCEPTION",
      tone: "blue",
      stepIndex: 0,
      showStepper: false,
      canPay: false,
      canCancel: false,
      isPaymentException: false,
      isRefundedException: false,
      capturedAmountCents: 0,
      refundedAmountCents: effectiveRefundedCents,
      heldRefundCents,
      paymentNotice: {
        tone: "notice",
        text: "付款期限已过，平台财务正在核实对公转账或渠道支付状态，核实期间订单暂停履约，请勿重复付款。",
      },
      amountTag: "核实金额",
    };
  }

  if (order.state === "CLOSED") {
    const refundedCents = effectiveRefundedCents > 0 ? effectiveRefundedCents : order.totalCents;
    return {
      label: "已退款关闭",
      bucket: "DONE",
      tone: "muted",
      stepIndex: 1,
      showStepper: false,
      canPay: false,
      canCancel: false,
      isPaymentException: false,
      isRefundedException: false,
      capturedAmountCents,
      refundedAmountCents: refundedCents,
      heldRefundCents,
      paymentNotice:
        refundedCents > 0
          ? {
              tone: "notice",
              text: `订单已全额退款关闭，累计已退 ¥${formatStorefrontYuan(refundedCents)}。`,
            }
          : undefined,
      amountTag: "已退回",
    };
  }

  if (order.state === "COMPLETED") {
    return {
      label: "交易完成",
      bucket: "DONE",
      tone: "green",
      stepIndex: 3,
      showStepper: true,
      canPay: false,
      canCancel: false,
      isPaymentException: false,
      isRefundedException: false,
      capturedAmountCents,
      refundedAmountCents: effectiveRefundedCents,
      heldRefundCents,
      amountTag: "实付",
    };
  }

  if (order.state === "PENDING_PAYMENT" && order.paymentState !== "PAID") {
    return {
      label: "待付款",
      bucket: "PENDING_PAY",
      tone: "orange",
      stepIndex: 0,
      showStepper: true,
      canPay: true,
      canCancel: true,
      isPaymentException: false,
      isRefundedException: false,
      capturedAmountCents: 0,
      refundedAmountCents: effectiveRefundedCents,
      heldRefundCents,
      amountTag: "应付",
    };
  }

  if (order.state === "ACTIVE" && order.paymentState === "PAID") {
    const isPickup = order.delivery?.method === "PICKUP";
    const shippedQty = Object.values(order.shipped ?? {}).reduce(
      (sum, n) => sum + Number(n ?? 0),
      0,
    );
    if (shippedQty === 0) {
      return {
        label: isPickup ? "待门店备货" : "待卖家发货",
        bucket: "PENDING_SHIP",
        tone: "blue",
        stepIndex: 1,
        showStepper: true,
        canPay: false,
        canCancel: false,
        isPaymentException: false,
        isRefundedException: false,
        capturedAmountCents,
        refundedAmountCents: effectiveRefundedCents,
        heldRefundCents,
        amountTag: "实付",
      };
    }
    return {
      label: isPickup ? "已备妥待自提" : "已发货待收货",
      bucket: isPickup ? "PENDING_PICKUP" : "PENDING_RECEIVE",
      tone: "teal",
      stepIndex: 2,
      showStepper: true,
      canPay: false,
      canCancel: false,
      isPaymentException: false,
      isRefundedException: false,
      capturedAmountCents,
      refundedAmountCents: effectiveRefundedCents,
      heldRefundCents,
      amountTag: "实付",
    };
  }

  // Fail-safe: unrecognized future backend states must never mislead buyers into paying again.
  return {
    label: "状态更新中",
    bucket: "DONE",
    tone: "muted",
    stepIndex: 0,
    showStepper: false,
    canPay: false,
    canCancel: false,
    isPaymentException: false,
    isRefundedException: false,
    capturedAmountCents: 0,
    refundedAmountCents: effectiveRefundedCents,
    heldRefundCents,
    amountTag: "订单总额",
  };
}

export interface BuyerOrderKpiSummary {
  pendingPay: number;
  pendingReceive: number;
  pendingPickup: number;
}

/**
 * Single source of truth for homepage buyer KPI counters, aligned 1:1 with BuyerOrderBucket:
 * - pendingPay     === PENDING_PAY
 * - pendingReceive === PENDING_RECEIVE (express shipped awaiting receipt only)
 * - pendingPickup  === PENDING_PICKUP  (store pickup prepared & ready only; excludes PENDING_SHIP)
 */
export function summarizeBuyerOrderStats(
  orders: readonly BuyerOrderLike[],
): BuyerOrderKpiSummary {
  let pendingPay = 0;
  let pendingReceive = 0;
  let pendingPickup = 0;
  for (const order of orders) {
    const { bucket } = resolveBuyerOrderStatus(order);
    if (bucket === "PENDING_PAY") pendingPay += 1;
    else if (bucket === "PENDING_RECEIVE") pendingReceive += 1;
    else if (bucket === "PENDING_PICKUP") pendingPickup += 1;
  }
  return { pendingPay, pendingReceive, pendingPickup };
}
