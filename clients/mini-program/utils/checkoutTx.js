const { isListingUnavailableError } = require("./listingAvailability");

const CHECKOUT_SELECTIONS_KEY = "market.checkout.selections";
const CHECKOUT_FROM_CART_KEY = "market.checkout.fromCart";
const ORDER_PLACE_COMMAND = "order.place";

const PENDING_TX_MESSAGES = Object.freeze({
  BLOCKING_SUBMIT:
    "存在未确认结果的订单提交，请先点击「核对提交结果」，切勿重复下单",
  EXPIRED_UNCLAIMED:
    "服务端已确认原结算单过期且未生成订单，已解除锁定，请重新核价下单",
  ACTIVE_CAN_REPLAY:
    "服务端暂未查到成交记录且原结算单仍有效，可按原结算单重试提交或稍后再核对",
  UNKNOWN_KEEP_PENDING:
    "暂无法确认提交结果，请稍后再次核对（请勿重复下单）",
  VERIFY_FAILED_FALLBACK: "核对结果失败，请稍后重试",
});

/**
 * Resolve current user's pending order.place handle snapshot without mutating storage.
 * @param {any} apiClient
 * @param {boolean} prevCanReplay
 * @returns {{ supported: boolean, pending: any, patch: { pendingTx: any, canReplayPending: boolean } | null }}
 */
function resolvePendingTxSyncState(apiClient, prevCanReplay) {
  const s =
    apiClient && typeof apiClient.session === "function"
      ? apiClient.session()
      : null;
  if (
    !s ||
    !s.userId ||
    !apiClient ||
    typeof apiClient.listTxHandles !== "function"
  ) {
    return { supported: false, pending: null, patch: null };
  }
  const pending = apiClient.listTxHandles(s.userId, ORDER_PLACE_COMMAND)[0] || null;
  return {
    supported: true,
    pending,
    patch: {
      pendingTx: pending,
      canReplayPending: pending ? Boolean(prevCanReplay) : false,
    },
  };
}

/**
 * Generate an idempotency key for a new order.place submission.
 * @param {any} apiClient
 * @returns {string}
 */
function createOrderPlaceTxKey(apiClient) {
  return apiClient && typeof apiClient.uid === "function"
    ? apiClient.uid()
    : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}

/**
 * Build zero-PII pending transaction handle payload for order.place.
 * @param {{ userId: string, txKey: string, quote: any, fromCart: boolean }} params
 */
function buildOrderPlaceTxHandleInput(params) {
  return {
    userId: params.userId,
    command: ORDER_PLACE_COMMAND,
    key: params.txKey,
    quoteId: params.quote.id,
    quoteExpiresAt: params.quote.expiresAt || "",
    fromCart: Boolean(params.fromCart),
  };
}

/**
 * Determine whether an order.place error is server-confirmed REJECTED.
 * Never infers REJECTED when apiClient.classifyCommandOutcome is available.
 * @param {any} apiClient
 * @param {any} err
 * @param {boolean} allowLegacyRepreviewFallback
 * @returns {boolean}
 */
function isOrderPlaceRejected(apiClient, err, allowLegacyRepreviewFallback) {
  if (apiClient && typeof apiClient.classifyCommandOutcome === "function") {
    return apiClient.classifyCommandOutcome(err) === "REJECTED";
  }
  if (!err) return false;
  if (err.txOutcome === "REJECTED") return true;
  if (!allowLegacyRepreviewFallback || err.txOutcome !== undefined) {
    return false;
  }
  return (
    err.code === "CART_CHANGED_REPREVIEW" ||
    err.code === "CHECKOUT_QUOTE_EXPIRED" ||
    err.code === "CHECKOUT_CHANGED_REPREVIEW" ||
    isListingUnavailableError(err)
  );
}

/**
 * Decide next page action from read-only GET /api/command-receipts result.
 * Priority order: COMMITTED(+resultId) -> NOT_FOUND/EXPIRED_UNCLAIMED -> NOT_FOUND/CLAIMED -> NOT_FOUND/ACTIVE -> UNKNOWN.
 * @param {any} receipt
 * @returns {{
 *   outcome: "COMMITTED" | "EXPIRED_UNCLAIMED" | "CLAIMED" | "ACTIVE" | "UNKNOWN",
 *   removeHandle: boolean,
 *   clearCheckoutStorage: boolean,
 *   patch: Record<string, any>,
 *   navigateUrl: string,
 *   redirect: boolean,
 * }}
 */
function decidePendingReceiptOutcome(receipt) {
  if (receipt && receipt.status === "COMMITTED" && receipt.resultId) {
    return {
      outcome: "COMMITTED",
      removeHandle: true,
      clearCheckoutStorage: true,
      patch: { pendingTx: null, canReplayPending: false },
      navigateUrl: "/pages/order/index?id=" + encodeURIComponent(receipt.resultId),
      redirect: true,
    };
  }
  if (
    receipt &&
    receipt.status === "NOT_FOUND" &&
    receipt.quoteStatus === "EXPIRED_UNCLAIMED"
  ) {
    return {
      outcome: "EXPIRED_UNCLAIMED",
      removeHandle: true,
      clearCheckoutStorage: false,
      patch: {
        pendingTx: null,
        canReplayPending: false,
        error: PENDING_TX_MESSAGES.EXPIRED_UNCLAIMED,
      },
      navigateUrl: "",
      redirect: false,
    };
  }
  if (
    receipt &&
    receipt.status === "NOT_FOUND" &&
    receipt.quoteStatus === "CLAIMED"
  ) {
    return {
      outcome: "CLAIMED",
      removeHandle: true,
      clearCheckoutStorage: false,
      patch: { pendingTx: null, canReplayPending: false },
      navigateUrl: "/pages/orders/index",
      redirect: false,
    };
  }
  if (
    receipt &&
    receipt.status === "NOT_FOUND" &&
    receipt.quoteStatus === "ACTIVE"
  ) {
    return {
      outcome: "ACTIVE",
      removeHandle: false,
      clearCheckoutStorage: false,
      patch: {
        canReplayPending: true,
        error: PENDING_TX_MESSAGES.ACTIVE_CAN_REPLAY,
      },
      navigateUrl: "",
      redirect: false,
    };
  }
  return {
    outcome: "UNKNOWN",
    removeHandle: false,
    clearCheckoutStorage: false,
    patch: {
      error: PENDING_TX_MESSAGES.UNKNOWN_KEEP_PENDING,
    },
    navigateUrl: "",
    redirect: false,
  };
}

/**
 * Decide handle & state transition after retrying a pending order.place fails.
 * @param {any} apiClient
 * @param {any} err
 * @returns {{ outcome: "REJECTED" | "UNKNOWN", removeHandle: boolean, enterUnavailable: boolean, patch: Record<string, any> }}
 */
function decideRetryPendingFailure(apiClient, err) {
  if (isOrderPlaceRejected(apiClient, err, false)) {
    return {
      outcome: "REJECTED",
      removeHandle: true,
      enterUnavailable: isListingUnavailableError(err),
      patch: { pendingTx: null, canReplayPending: false },
    };
  }
  return {
    outcome: "UNKNOWN",
    removeHandle: false,
    enterUnavailable: false,
    patch: { canReplayPending: false },
  };
}

/**
 * Decide handle cleanup & recovery path after a fresh order.place submission fails.
 * Priority order on REJECTED: listing unavailable -> CART_CHANGED_REPREVIEW(fromCart) -> CHECKOUT_QUOTE_EXPIRED/CHECKOUT_CHANGED_REPREVIEW(hasSelections) -> rethrow.
 * @param {{ apiClient: any, err: any, fromCart: boolean, hasSelections: boolean, savedHandle: any }} params
 * @returns {{
 *   outcome: "LISTING_UNAVAILABLE" | "CART_CHANGED" | "STALE_QUOTE" | "REJECTED" | "UNKNOWN_PENDING" | "UNKNOWN",
 *   removeHandle: boolean,
 *   recovery: "UNAVAILABLE" | "SYNC_CART" | "REPREVIEW" | "NONE",
 *   rethrow: boolean,
 *   patch: Record<string, any> | null,
 * }}
 */
function decideSubmitOrderFailure(params) {
  const { apiClient, err, fromCart, hasSelections, savedHandle } = params;
  if (isOrderPlaceRejected(apiClient, err, true)) {
    if (isListingUnavailableError(err)) {
      return {
        outcome: "LISTING_UNAVAILABLE",
        removeHandle: true,
        recovery: "UNAVAILABLE",
        rethrow: false,
        patch: null,
      };
    }
    if (err && err.code === "CART_CHANGED_REPREVIEW" && fromCart) {
      return {
        outcome: "CART_CHANGED",
        removeHandle: true,
        recovery: "SYNC_CART",
        rethrow: false,
        patch: null,
      };
    }
    if (
      err &&
      (err.code === "CHECKOUT_QUOTE_EXPIRED" ||
        err.code === "CHECKOUT_CHANGED_REPREVIEW") &&
      hasSelections
    ) {
      return {
        outcome: "STALE_QUOTE",
        removeHandle: true,
        recovery: "REPREVIEW",
        rethrow: false,
        patch: null,
      };
    }
    return {
      outcome: "REJECTED",
      removeHandle: true,
      recovery: "NONE",
      rethrow: true,
      patch: null,
    };
  }
  if (savedHandle) {
    return {
      outcome: "UNKNOWN_PENDING",
      removeHandle: false,
      recovery: "NONE",
      rethrow: true,
      patch: { pendingTx: savedHandle, canReplayPending: false },
    };
  }
  return {
    outcome: "UNKNOWN",
    removeHandle: false,
    recovery: "NONE",
    rethrow: true,
    patch: null,
  };
}

/**
 * Remove a pending transaction handle for the user if supported by apiClient.
 * @param {any} apiClient
 * @param {string} userId
 * @param {string} txKey
 */
function removePendingTxHandle(apiClient, userId, txKey) {
  if (
    userId &&
    apiClient &&
    typeof apiClient.removeTxHandle === "function"
  ) {
    apiClient.removeTxHandle(userId, txKey);
  }
}

function clearCheckoutDraftStorage() {
  wx.removeStorageSync(CHECKOUT_SELECTIONS_KEY);
  wx.removeStorageSync(CHECKOUT_FROM_CART_KEY);
}

module.exports = {
  CHECKOUT_SELECTIONS_KEY,
  CHECKOUT_FROM_CART_KEY,
  ORDER_PLACE_COMMAND,
  PENDING_TX_MESSAGES,
  resolvePendingTxSyncState,
  createOrderPlaceTxKey,
  buildOrderPlaceTxHandleInput,
  isOrderPlaceRejected,
  decidePendingReceiptOutcome,
  decideRetryPendingFailure,
  decideSubmitOrderFailure,
  removePendingTxHandle,
  clearCheckoutDraftStorage,
};
