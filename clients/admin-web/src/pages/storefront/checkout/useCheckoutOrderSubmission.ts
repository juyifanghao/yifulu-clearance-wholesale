import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { CommandPayloads } from "../../../generated/contracts";
import type { LiveUser } from "../../../types";
import type {
  BuyerOrder,
  CheckoutQuoteView,
  CheckoutSelection,
} from "../storefrontTypes";
import { shouldOverwriteRepreviewError } from "../../../domain/checkoutQuoteFallback";
import {
  isListingUnavailableError,
  resolveListingUnavailableMessage,
} from "../../../domain/listingAvailability";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import { executeCheckoutSubmit } from "../checkoutTxController";
import {
  readPendingCheckoutHandle,
  reconcilePendingCheckoutHandle,
  removeTxHandle,
  subscribeTxHandles,
  type TxRecoveryHandle,
} from "../../../services/txRecoveryStore";
import {
  isCheckoutQuoteExpired,
  validateCheckoutDeliveryInput,
  type CheckoutContactInput,
  type CheckoutDeliveryMethod,
  type CheckoutPreviewResult,
  type NegotiatedQuoteFailure,
} from "./checkoutQuotePricing";
import type { PriceDiffDetectionMode } from "./useCheckoutQuotePreview";

interface PendingTxState {
  handle: TxRecoveryHandle | null;
  canReplay: boolean;
  canUnlock: boolean;
}

function buildPlaceOrderPayload(
  activeQuote: CheckoutQuoteView,
  isFromCart: boolean,
  expectedPreviewId: string = activeQuote.id,
  purchasePurpose:
    | "PERSONAL_USE"
    | "STORE_RESTOCK"
    | "ENTERPRISE_PROCUREMENT" = "ENTERPRISE_PROCUREMENT",
  disclosureAcknowledged?: boolean,
): CommandPayloads["order.place"] {
  const deliveryMethod =
    activeQuote.delivery.method === "PICKUP" ? "PICKUP" : "SHIP";
  return {
    selections: activeQuote.lines.map((line) => ({
      listingId: line.listingId,
      quantity: line.quantity,
      ...(line.quotationId ? { quotationId: line.quotationId } : {}),
    })),
    delivery: {
      method: deliveryMethod,
      receiver: activeQuote.delivery.receiver,
      phone: activeQuote.delivery.phone,
      address: activeQuote.delivery.address ?? null,
      pickupPointId: activeQuote.delivery.pickupPointId ?? null,
      pickupPointName: activeQuote.delivery.pickupPointName ?? null,
      pickupPointPhone: activeQuote.delivery.pickupPointPhone ?? null,
      pickupPointHours: activeQuote.delivery.pickupPointHours ?? null,
    },
    pickupPointId: activeQuote.delivery.pickupPointId || null,
    fromCart: isFromCart,
    expectedTotalCents: activeQuote.totalCents,
    expectedPreviewId,
    purchasePurpose,
    disclosureAcknowledged: activeQuote.requiresDisclosureAck
      ? Boolean(disclosureAcknowledged)
      : disclosureAcknowledged ?? null,
  };
}

export interface UseCheckoutOrderSubmissionParams {
  user: LiveUser | null;
  fromCart: boolean;
  method: CheckoutDeliveryMethod;
  pickupPointCount: number;
  pickupPointId: string;
  contact: CheckoutContactInput;
  purchasePurpose?:
    | "PERSONAL_USE"
    | "STORE_RESTOCK"
    | "ENTERPRISE_PROCUREMENT";
  disclosureAcknowledged?: boolean;
  activeSelectionsRef: MutableRefObject<CheckoutSelection[]>;
  quote: CheckoutQuoteView | null;
  estimatedGoodsCents?: number;
  quotedSignature: string;
  currentSignature: string;
  negotiatedQuoteFailure: NegotiatedQuoteFailure | null;
  requestServerPreview: (
    overrideContact?: CheckoutContactInput,
    silentIfIncomplete?: boolean,
    detectPriceDiff?: PriceDiffDetectionMode,
  ) => Promise<CheckoutPreviewResult>;
  syncFromLatestCartAndRePreview: (
    contactInput?: CheckoutContactInput,
  ) => Promise<void>;
  onFallbackToListingPrice: () => Promise<void>;
  clearQuote: () => void;
  clearDiffNotices: () => void;
  setError: (message: string) => void;
  onInvalidDeliveryInput?: () => void;
  onListingUnavailableBlocked: (message: string) => void;
  onPersistShipAddress: (contact: CheckoutContactInput) => void;
  onOrderCommitted: (order: BuyerOrder, removedCartListingIds: string[]) => void;
  onViewOrderInCenter: (orderId: string) => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}

export function useCheckoutOrderSubmission({
  user,
  fromCart,
  method,
  pickupPointCount,
  pickupPointId,
  contact,
  purchasePurpose = "ENTERPRISE_PROCUREMENT",
  disclosureAcknowledged = false,
  activeSelectionsRef,
  quote,
  estimatedGoodsCents,
  quotedSignature,
  currentSignature,
  negotiatedQuoteFailure,
  requestServerPreview,
  syncFromLatestCartAndRePreview,
  onFallbackToListingPrice,
  clearQuote,
  clearDiffNotices,
  setError,
  onInvalidDeliveryInput,
  onListingUnavailableBlocked,
  onPersistShipAddress,
  onOrderCommitted,
  onViewOrderInCenter,
  onNotify,
}: UseCheckoutOrderSubmissionParams) {
  const [submitting, setSubmitting] = useState(false);
  const [verifyingPending, setVerifyingPending] = useState(false);
  const [pendingTx, setPendingTx] = useState<PendingTxState>(() => ({
    handle: readPendingCheckoutHandle(user?.id),
    canReplay: false,
    canUnlock: false,
  }));

  const submittingRef = useRef(false);
  const verifyingPendingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const syncPending = () => {
      const next = readPendingCheckoutHandle(user?.id);
      setPendingTx((prev) => {
        if (!next) {
          return { handle: null, canReplay: false, canUnlock: false };
        }
        const sameKey = prev.handle?.key === next.key;
        return {
          handle: next,
          canReplay: sameKey ? prev.canReplay : false,
          canUnlock: sameKey ? prev.canUnlock : false,
        };
      });
    };
    syncPending();
    return subscribeTxHandles(user?.id, syncPending);
  }, [user?.id]);

  const handleOrderRejected = async (
    cause: unknown,
    contactInput: CheckoutContactInput,
  ) => {
    const code = (cause as { code?: string })?.code;
    if (code === "CART_CHANGED_REPREVIEW") {
      await syncFromLatestCartAndRePreview(contactInput);
    } else if (
      code === "CHECKOUT_QUOTE_EXPIRED" ||
      code === "CHECKOUT_CHANGED_REPREVIEW" ||
      code === "PRICE_CHANGED"
    ) {
      const refreshed = await requestServerPreview(contactInput, true, true);
      if (shouldOverwriteRepreviewError(refreshed)) {
        setError(
          translateStorefrontError(cause, "结算价格已更新，请核对后重新提交"),
        );
      }
    } else if (isListingUnavailableError(cause)) {
      const msg = resolveListingUnavailableMessage(cause);
      clearQuote();
      onListingUnavailableBlocked(msg);
    } else {
      setError(translateStorefrontError(cause, "提交订单失败"));
    }
  };

  const handleVerifyPendingOrder = async () => {
    const activeHandle = pendingTx.handle;
    if (
      !user?.id ||
      !activeHandle ||
      verifyingPendingRef.current ||
      submittingRef.current
    ) {
      return;
    }
    verifyingPendingRef.current = true;
    setVerifyingPending(true);
    setError("");
    try {
      const result = await reconcilePendingCheckoutHandle(
        user.id,
        activeHandle,
        {
          queryCommandReceipt: storefrontApi.queryCommandReceipt,
          loadOrderDetail: storefrontApi.loadOrderDetail,
        },
      );
      if (!mountedRef.current) return;
      if (result.outcome === "COMMITTED") {
        setPendingTx({ handle: null, canReplay: false, canUnlock: false });
        const removedIds = activeHandle.fromCart
          ? activeSelectionsRef.current.map((s) => s.listingId)
          : [];
        onNotify("已核对确认：订单已创建成功", "success");
        onOrderCommitted(result.order, removedIds);
      } else if (result.outcome === "EXPIRED_UNCLAIMED") {
        setPendingTx({ handle: null, canReplay: false, canUnlock: false });
        onNotify("原结算单已过期且未生成订单，已解除锁定", "info");
        void requestServerPreview(undefined, true, true);
      } else if (result.outcome === "CLAIMED_OTHER") {
        setPendingTx({ handle: null, canReplay: false, canUnlock: false });
        onNotify("原结算单已生成订单，请前往订单中心核对", "warning");
        onViewOrderInCenter("");
      } else if (
        result.outcome === "NOT_FOUND_UNCOMMITTED" ||
        result.outcome === "ACTIVE_UNCOMMITTED"
      ) {
        setPendingTx({
          handle: result.handle,
          canReplay: true,
          canUnlock: true,
        });
        setError(
          "暂未查到该笔订单的提交记录，您可以直接重新提交，或解除锁定后重新确认价格下单。",
        );
      } else {
        setPendingTx((prev) => ({
          handle: result.handle,
          canReplay: prev.canReplay,
          canUnlock: prev.canUnlock,
        }));
        setError(
          result.error
            ? translateStorefrontError(result.error, "查询提交结果失败，请稍后重试")
            : "暂无法确认提交结果，请稍后再次查询（请勿重复下单）",
        );
      }
    } finally {
      verifyingPendingRef.current = false;
      if (mountedRef.current) setVerifyingPending(false);
    }
  };

  const handleUnlockPendingHandle = () => {
    const activeHandle = pendingTx.handle;
    if (
      !user?.id ||
      !activeHandle ||
      submittingRef.current ||
      verifyingPendingRef.current
    ) {
      return;
    }
    removeTxHandle(user.id, activeHandle.key);
    setPendingTx({ handle: null, canReplay: false, canUnlock: false });
    setError("");
    onNotify("已解除锁定，请确认价格后重新下单", "info");
    void requestServerPreview(undefined, true, true);
  };

  const handleReplayActiveHandle = async () => {
    const activeHandle = pendingTx.handle;
    if (
      !user?.id ||
      !activeHandle ||
      submittingRef.current ||
      verifyingPendingRef.current
    ) {
      return;
    }
    if (!quote) {
      setError("当前价格试算已失效，请点击「解除锁定，重新结算」重新核价后下单");
      return;
    }
    const replayPayload = buildPlaceOrderPayload(
      quote,
      Boolean(activeHandle.fromCart),
      activeHandle.quoteId || quote.id,
      purchasePurpose,
      disclosureAcknowledged,
    );
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      const outcome = await executeCheckoutSubmit({
        userId: user.id,
        quoteId: activeHandle.quoteId || quote.id,
        quoteExpiresAt: activeHandle.quoteExpiresAt,
        fromCart: activeHandle.fromCart,
        summary: activeHandle.summary,
        existingHandle: activeHandle,
        placeOrder: (_quoteId, idempotencyKey) =>
          storefrontApi.placeOrder(replayPayload, idempotencyKey),
      });
      if (!mountedRef.current) return;
      if (outcome.outcome === "COMMITTED") {
        setPendingTx({ handle: null, canReplay: false, canUnlock: false });
        const removedIds = activeHandle.fromCart
          ? activeSelectionsRef.current.map((s) => s.listingId)
          : [];
        onOrderCommitted(outcome.order, removedIds);
      } else if (outcome.outcome === "REJECTED") {
        setPendingTx({ handle: null, canReplay: false, canUnlock: false });
        await handleOrderRejected(outcome.error, {
          receiver: contact.receiver.trim(),
          phone: contact.phone.trim(),
          address: contact.address.trim(),
        });
      } else if (outcome.outcome === "UNKNOWN") {
        setPendingTx({
          handle: outcome.handle,
          canReplay: false,
          canUnlock: false,
        });
        setError(
          "网络或服务响应异常，订单提交结果尚待确认，请点击「查询提交结果」确认状态。",
        );
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handlePlaceOrder = async () => {
    if (pendingTx.handle) {
      setError(
        "存在尚未确认结果的订单提交，请先点击「查询提交结果」，切勿重复下单",
      );
      return;
    }
    const validation = validateCheckoutDeliveryInput({
      contact,
      method,
      pickupPointCount,
      pickupPointId,
    });
    if (!validation.ok) {
      setError(validation.message);
      onInvalidDeliveryInput?.();
      return;
    }
    const cleanContact = validation.contact;

    if (submittingRef.current || verifyingPendingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      let activeQuote: CheckoutQuoteView;
      if (!quote) {
        if (negotiatedQuoteFailure) {
          await onFallbackToListingPrice();
          return;
        }
        const previewOut = await requestServerPreview(
          cleanContact,
          false,
          "ifShown",
        );
        if (!mountedRef.current) return;
        if (
          !previewOut.quote ||
          previewOut.priceChanged ||
          previewOut.cartChanged
        ) {
          return;
        }
        if (previewOut.quote.requiresDisclosureAck && !disclosureAcknowledged) {
          setError(
            "请先阅读并勾选确认清仓商品成色、瑕疵及交接售后披露条款后再提交订单",
          );
          return;
        }
        if (
          previewOut.quote.totalCents !== estimatedGoodsCents ||
          previewOut.quote.freightMode === "NEGOTIATED_FREIGHT"
        ) {
          onNotify("运费与应付总额已核定，请确认金额后提交订单", "info");
          return;
        }
        activeQuote = previewOut.quote;
      } else {
        activeQuote = quote;
        const quoteExpired = isCheckoutQuoteExpired(activeQuote);

        if (quotedSignature !== currentSignature || quoteExpired) {
          const previewOut = await requestServerPreview(
            cleanContact,
            false,
            true,
          );
          if (
            !previewOut.quote ||
            previewOut.priceChanged ||
            previewOut.cartChanged
          ) {
            return;
          }
          activeQuote = previewOut.quote;
        }
        if (!mountedRef.current) return;

        if (activeQuote.requiresDisclosureAck && !disclosureAcknowledged) {
          setError(
            "请先阅读并勾选确认清仓商品成色、瑕疵及交接售后披露条款后再提交订单",
          );
          return;
        }
      }

      clearDiffNotices();
      const placePayload = buildPlaceOrderPayload(
        activeQuote,
        fromCart,
        activeQuote.id,
        purchasePurpose,
        disclosureAcknowledged,
      );
      const outcome = await executeCheckoutSubmit({
        userId: user?.id ?? "",
        quoteId: activeQuote.id,
        quoteExpiresAt: activeQuote.expiresAt,
        fromCart,
        summary: `${activeSelectionsRef.current.length || activeQuote.lines.length} 款商品`,
        placeOrder: (_quoteId, idempotencyKey) =>
          storefrontApi.placeOrder(placePayload, idempotencyKey),
      });

      if (!mountedRef.current) return;
      if (outcome.outcome === "BLOCKED_BY_PENDING") {
        setPendingTx({
          handle: outcome.pendingHandle,
          canReplay: false,
          canUnlock: false,
        });
        setError(
          "存在尚未确认结果的订单提交，请先点击「查询提交结果」，切勿重复下单",
        );
        return;
      }
      if (outcome.outcome === "COMMITTED") {
        if (method === "SHIP") onPersistShipAddress(cleanContact);
        setPendingTx({ handle: null, canReplay: false, canUnlock: false });
        const removedIds = fromCart
          ? activeSelectionsRef.current.map((s) => s.listingId)
          : [];
        // Backend order.place atomically deducts ordered items from Cart inside the same transaction when fromCart === true.
        onOrderCommitted(outcome.order, removedIds);
        return;
      }
      if (outcome.outcome === "REJECTED") {
        await handleOrderRejected(outcome.error, cleanContact);
        return;
      }
      // UNKNOWN: keep persisted handle locked and require server-side verification
      setPendingTx({
        handle: outcome.handle,
        canReplay: false,
        canUnlock: false,
      });
      setError(
        "网络或服务响应异常，本次下单结果尚未确认。系统已暂停重复提交，请点击「查询提交结果」。",
      );
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  return {
    submitting,
    verifyingPending,
    pendingHandle: pendingTx.handle,
    canReplayActiveHandle: pendingTx.canReplay,
    canUnlockActiveHandle: pendingTx.canUnlock,
    handleVerifyPendingOrder,
    handleReplayActiveHandle,
    handleUnlockPendingHandle,
    handlePlaceOrder,
  };
}
