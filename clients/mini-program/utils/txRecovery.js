// @ts-check
/**
 * @module txRecovery
 * Zero-PII persistent recovery handle storage and authoritative command-receipt
 * reconciliation for mini-program `order.place` submissions.
 */

const routes = require("./routes");

const TX_HANDLE_STORAGE_PREFIX = "market.txHandle.v2.";
const TX_HANDLE_TTL_MS = 30 * 60 * 1000;
const PENDING_ORDER_CONFIRM_MESSAGE =
  "上一笔下单结果确认中，请检查网络后重试或前往订单列表核对";

const CHECKOUT_SELECTIONS_STORAGE_KEY = "market.checkout.selections";
const CHECKOUT_FROM_CART_STORAGE_KEY = "market.checkout.fromCart";
const SESSION_STORAGE_KEY = "market.session.v2";

/**
 * @typedef {Object} OrderPlaceRecoveryHandle
 * @property {2} v
 * @property {string} userId
 * @property {"order.place"} command
 * @property {string} key
 * @property {string} quoteId
 * @property {string} payloadFingerprint
 * @property {boolean} fromCart
 * @property {number} expectedTotalCents
 * @property {number} createdAt
 */

/**
 * @typedef {Object} SaveOrderPlaceHandleInput
 * @property {string} userId
 * @property {"order.place"} [command]
 * @property {string} key
 * @property {string} [quoteId]
 * @property {string} payloadFingerprint
 * @property {boolean} [fromCart]
 * @property {number} expectedTotalCents
 * @property {number} [createdAt]
 */

/**
 * @typedef {Object} CommandReceiptDto
 * @property {"COMMITTED"|"NOT_FOUND"|string} [status]
 * @property {string} [command]
 * @property {string} [idempotencyKey]
 * @property {string|null} [resultId]
 * @property {string|null} [resultType]
 * @property {string|null} [resultState]
 * @property {string|null} [committedAt]
 * @property {string} [serverNow]
 * @property {"ACTIVE"|"EXPIRED_UNCLAIMED"|"CLAIMED"|"UNKNOWN"|null} [quoteStatus]
 */

/**
 * @typedef {Object} ReconcileApiLike
 * @property {<T=any>(path: string, method?: WxMethod, data?: unknown) => Promise<T>} [request]
 * @property {() => ({ userId?: string, token?: string } | null)} [session]
 * @property {(targetUrl: string, options?: { redirect?: boolean }) => any} [go]
 */

/**
 * @typedef {Object} ReconcileUiLike
 * @property {(targetUrl: string, options?: { redirect?: boolean }) => any} [go]
 * @property {(cartOrCount: any) => any} [syncCartBadge]
 */

/**
 * @typedef {Object} ReconcileOrderPlaceOptions
 * @property {ReconcileUiLike} [ui]
 * @property {string} [currentPayloadFingerprint]
 * @property {boolean} [clearOnNotFound]
 * @property {boolean} [clearDraft]
 * @property {() => void} [onClearDraft]
 * @property {boolean} [navigate]
 * @property {() => boolean} [shouldNavigate]
 * @property {(orderId: string, receipt: CommandReceiptDto) => void} [onCommitted]
 * @property {number} [now]
 */

/**
 * @typedef {Object} ReconcileOrderPlaceResult
 * @property {"NONE"|"COMMITTED"|"NOT_FOUND"|"UNKNOWN"} outcome
 * @property {OrderPlaceRecoveryHandle|null} handle
 * @property {string} [resultId]
 * @property {string} [reusableKey]
 * @property {CommandReceiptDto} [receipt]
 * @property {any} [error]
 * @property {string} [message]
 */

/**
 * Memory fallback used ONLY when `wx` storage throws or is unavailable.
 * Disk (`wx.getStorageSync`) is always authoritative when readable.
 * @type {Map<string, OrderPlaceRecoveryHandle>}
 */
const memoryFallback = new Map();

/**
 * Compute 32-bit FNV-1a hash encoded in base-36 (matches `api.js` and Web `txRecoveryStore.ts`).
 * @param {unknown} input
 * @returns {string}
 */
function fnvHash(input) {
  let h = 0x811c9dc5;
  const text = String(input == null ? "" : input);
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/**
 * Resolve user-isolated storage key `market.txHandle.v2.<fnvHash(userId)>`.
 * @param {string | null | undefined} userId
 * @returns {string}
 */
function txHandleStorageKey(userId) {
  const cleanUser = typeof userId === "string" ? userId.trim() : "";
  if (!cleanUser) return "";
  return TX_HANDLE_STORAGE_PREFIX + fnvHash(cleanUser);
}

/**
 * Generate a fresh client idempotency key for `order.place`.
 * @returns {string}
 */
function generateTxKey() {
  return (
    Date.now().toString(36) +
    "-" +
    Math.random().toString(36).slice(2) +
    "-" +
    Math.random().toString(36).slice(2)
  );
}

/**
 * Authoritative client-side transaction outcome classifier.
 * Trusts ONLY server-declared `txOutcome === "REJECTED"`; all other failures fail closed as `"UNKNOWN"`.
 * @param {unknown} err
 * @returns {"REJECTED" | "UNKNOWN"}
 */
function classifyCommandOutcome(err) {
  if (
    err &&
    typeof err === "object" &&
    /** @type {{ txOutcome?: unknown }} */ (err).txOutcome === "REJECTED"
  ) {
    return "REJECTED";
  }
  return "UNKNOWN";
}

/**
 * Resolve current logged-in buyer `userId` from `api.session()` or `wx` storage fallback.
 * @param {ReconcileApiLike | null | undefined} api
 * @returns {string}
 */
function resolveSessionUserId(api) {
  if (api && typeof api.session === "function") {
    try {
      const s = api.session();
      if (s && typeof s.userId === "string" && s.userId.trim()) {
        return s.userId.trim();
      }
    } catch (ignored) {}
  }
  if (typeof wx !== "undefined" && typeof wx.getStorageSync === "function") {
    try {
      const s = wx.getStorageSync(SESSION_STORAGE_KEY);
      if (
        s &&
        typeof s === "object" &&
        typeof s.userId === "string" &&
        s.userId.trim()
      ) {
        return s.userId.trim();
      }
    } catch (ignored) {}
  }
  return "";
}

/**
 * Compute a deterministic zero-PII FNV-1a fingerprint of the `order.place` business intent.
 * @param {any} placePayload
 * @returns {string}
 */
function computeOrderPlaceFingerprint(placePayload) {
  const p =
    placePayload && typeof placePayload === "object" ? placePayload : {};
  const rawSelections = Array.isArray(p.selections) ? p.selections : [];
  const selections = rawSelections.map((s) => ({
    listingId: s && s.listingId ? String(s.listingId) : "",
    quantity: Number((s && s.quantity) || 0),
    quotationId: s && s.quotationId ? String(s.quotationId) : "",
  }));
  const d = p.delivery && typeof p.delivery === "object" ? p.delivery : {};
  const canonical = {
    selections,
    delivery: {
      method: d.method ? String(d.method) : "",
      receiver: d.receiver ? String(d.receiver) : "",
      phone: d.phone ? String(d.phone) : "",
      address: d.address != null ? String(d.address) : "",
      pickupPointId: d.pickupPointId != null ? String(d.pickupPointId) : "",
    },
    pickupPointId: p.pickupPointId != null ? String(p.pickupPointId) : "",
    fromCart: Boolean(p.fromCart),
    expectedTotalCents: Number(p.expectedTotalCents || 0),
  };
  return fnvHash(JSON.stringify(canonical));
}

/**
 * Strip all unknown/PII fields and validate zero-PII `OrderPlaceRecoveryHandle` schema.
 * @param {SaveOrderPlaceHandleInput | Record<string, any> | null | undefined} input
 * @returns {OrderPlaceRecoveryHandle | null}
 */
function sanitizeOrderPlaceHandle(input) {
  if (!input || typeof input !== "object") return null;
  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  const command =
    input.command === undefined || input.command === "order.place"
      ? "order.place"
      : "";
  const key = typeof input.key === "string" ? input.key.trim() : "";
  const payloadFingerprint =
    typeof input.payloadFingerprint === "string"
      ? input.payloadFingerprint.trim()
      : "";
  const expectedTotalCents = Number(input.expectedTotalCents);
  if (
    !userId ||
    command !== "order.place" ||
    !key ||
    !payloadFingerprint ||
    !Number.isInteger(expectedTotalCents) ||
    expectedTotalCents < 0
  ) {
    return null;
  }
  const quoteId =
    typeof input.quoteId === "string" && input.quoteId.trim()
      ? input.quoteId.trim().slice(0, 100)
      : "";
  const createdAt =
    typeof input.createdAt === "number" && Number.isFinite(input.createdAt)
      ? input.createdAt
      : Date.now();
  return {
    v: 2,
    userId,
    command: "order.place",
    key: key.slice(0, 128),
    quoteId,
    payloadFingerprint: payloadFingerprint.slice(0, 64),
    fromCart: Boolean(input.fromCart),
    expectedTotalCents,
    createdAt,
  };
}

/**
 * Parse raw storage payload (object or JSON string) into a verified handle for `expectedUserId`.
 * @param {unknown} raw
 * @param {string} expectedUserId
 * @returns {OrderPlaceRecoveryHandle | null}
 */
function parseStoredHandle(raw, expectedUserId) {
  if (!raw) return null;
  /** @type {any} */
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch (ignored) {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  if (parsed.v !== 2 || parsed.command !== "order.place") {
    return null;
  }
  if (parsed.userId !== expectedUserId) {
    return null;
  }
  return sanitizeOrderPlaceHandle(parsed);
}

/**
 * Check whether a persisted `order.place` handle has exceeded its TTL window (30 minutes).
 * Note: An expired handle MUST still be checked via `/api/command-receipts` before rotation;
 * only when server confirms `NOT_FOUND` (uncommitted) can it be rotated.
 * @param {OrderPlaceRecoveryHandle | null | undefined} handle
 * @param {number} [now]
 * @returns {boolean}
 */
function isOrderPlaceHandleExpired(handle, now) {
  if (!handle || typeof handle.createdAt !== "number") return true;
  const currentTs =
    typeof now === "number" && Number.isFinite(now) ? now : Date.now();
  return currentTs - handle.createdAt > TX_HANDLE_TTL_MS;
}

/**
 * Persist a zero-PII `order.place` recovery handle before issuing the write command.
 * @param {SaveOrderPlaceHandleInput} input
 * @returns {OrderPlaceRecoveryHandle | null}
 */
function saveOrderPlaceHandle(input) {
  const clean = sanitizeOrderPlaceHandle(input);
  if (!clean) return null;
  const sKey = txHandleStorageKey(clean.userId);
  if (!sKey) return null;
  if (typeof wx !== "undefined" && typeof wx.setStorageSync === "function") {
    try {
      wx.setStorageSync(sKey, Object.assign({}, clean));
      memoryFallback.delete(sKey);
      return Object.assign({}, clean);
    } catch (ignored) {
      // Fall back to memory map only if wx storage throws
    }
  }
  memoryFallback.set(sKey, Object.assign({}, clean));
  return Object.assign({}, clean);
}

/**
 * Read the persisted `order.place` recovery handle for `userId`.
 * Disk (`wx.getStorageSync`) is authoritative whenever readable.
 * @param {string | null | undefined} userId
 * @returns {OrderPlaceRecoveryHandle | null}
 */
function readOrderPlaceHandle(userId) {
  const cleanUser = typeof userId === "string" ? userId.trim() : "";
  if (!cleanUser) return null;
  const sKey = txHandleStorageKey(cleanUser);
  if (typeof wx !== "undefined" && typeof wx.getStorageSync === "function") {
    try {
      const raw = wx.getStorageSync(sKey);
      const parsed = parseStoredHandle(raw, cleanUser);
      return parsed ? Object.assign({}, parsed) : null;
    } catch (ignored) {
      // Storage read threw -> check memory fallback below
    }
  }
  const mem = memoryFallback.get(sKey);
  if (mem && mem.userId === cleanUser) {
    return Object.assign({}, mem);
  }
  return null;
}

/**
 * Remove a persisted `order.place` recovery handle for `userId`.
 * When `expectedKey` is provided, performs Compare-And-Swap removal so a stale completion
 * never deletes a newer handle.
 * @param {string | null | undefined} userId
 * @param {string} [expectedKey]
 * @returns {void}
 */
function removeOrderPlaceHandle(userId, expectedKey) {
  const cleanUser = typeof userId === "string" ? userId.trim() : "";
  if (!cleanUser) return;
  const sKey = txHandleStorageKey(cleanUser);
  const targetKey = typeof expectedKey === "string" ? expectedKey.trim() : "";
  if (targetKey) {
    const existing = readOrderPlaceHandle(cleanUser);
    if (existing && existing.key !== targetKey) {
      return;
    }
  }
  memoryFallback.delete(sKey);
  if (typeof wx !== "undefined" && typeof wx.removeStorageSync === "function") {
    try {
      wx.removeStorageSync(sKey);
    } catch (ignored) {}
  }
}

/**
 * Unconditionally clear the `order.place` recovery handle for `userId` (e.g. on logout / 401 session clear).
 * @param {string | null | undefined} userId
 * @returns {void}
 */
function clearOrderPlaceHandle(userId) {
  removeOrderPlaceHandle(userId);
}

/**
 * Default checkout draft cleanup (`market.checkout.selections` and `market.checkout.fromCart`).
 * @returns {void}
 */
function clearDefaultCheckoutDraft() {
  if (typeof wx !== "undefined" && typeof wx.removeStorageSync === "function") {
    try {
      wx.removeStorageSync(CHECKOUT_SELECTIONS_STORAGE_KEY);
    } catch (ignored) {}
    try {
      wx.removeStorageSync(CHECKOUT_FROM_CART_STORAGE_KEY);
    } catch (ignored) {}
  }
}

/**
 * Navigate to the recovered order detail page.
 * @param {string} orderId
 * @param {ReconcileApiLike | null | undefined} api
 * @param {ReconcileUiLike | undefined} ui
 * @returns {void}
 */
function navigateToRecoveredOrder(orderId, api, ui) {
  const targetUrl = routes.normalizeRoute(
    routes.ROUTES.ORDER + "?id=" + encodeURIComponent(orderId),
  );
  if (ui && typeof ui.go === "function") {
    ui.go(targetUrl, { redirect: true });
    return;
  }
  if (api && typeof api.go === "function") {
    api.go(targetUrl, { redirect: true });
    return;
  }
  if (typeof wx !== "undefined") {
    if (typeof wx.redirectTo === "function") {
      wx.redirectTo({ url: targetUrl });
    } else if (typeof wx.navigateTo === "function") {
      wx.navigateTo({ url: targetUrl });
    }
  }
}

/**
 * Authoritative read-only reconciliation for a pending `order.place` handle via
 * `GET /api/command-receipts?command=order.place&key=<key>&quoteId=<quoteId>`.
 *
 * - `COMMITTED` + `resultId`: clears recovery handle & checkout draft, refreshes cart badge if `fromCart`,
 *   and redirects to `/subpackages/trade/pages/order/index?id=<resultId>`.
 * - `NOT_FOUND`: proves previous request did not commit; reuses `handle.key` if unexpired and
 *   `currentPayloadFingerprint` matches, otherwise removes the handle for safe key rotation.
 * - `UNKNOWN` / network failure: preserves recovery handle and refuses blind re-submission.
 *
 * @param {ReconcileApiLike | null | undefined} api
 * @param {string | null | undefined} [userId]
 * @param {ReconcileOrderPlaceOptions} [options]
 * @returns {Promise<ReconcileOrderPlaceResult>}
 */
async function reconcilePendingOrderPlace(api, userId, options) {
  const opts = options && typeof options === "object" ? options : {};
  const cleanUser =
    typeof userId === "string" && userId.trim()
      ? userId.trim()
      : resolveSessionUserId(api);
  if (!cleanUser) {
    return { outcome: "NONE", handle: null };
  }
  const handle = readOrderPlaceHandle(cleanUser);
  if (!handle) {
    return { outcome: "NONE", handle: null };
  }
  if (!api || typeof api.request !== "function") {
    return {
      outcome: "UNKNOWN",
      handle,
      message: PENDING_ORDER_CONFIRM_MESSAGE,
    };
  }
  const receiptPath =
    "/api/command-receipts?command=order.place&key=" +
    encodeURIComponent(handle.key) +
    (handle.quoteId ? "&quoteId=" + encodeURIComponent(handle.quoteId) : "");
  try {
    /** @type {CommandReceiptDto | null | undefined} */
    const receipt = await api.request(receiptPath);
    if (
      receipt &&
      receipt.status === "COMMITTED" &&
      typeof receipt.resultId === "string" &&
      receipt.resultId.trim()
    ) {
      const orderId = receipt.resultId.trim();
      removeOrderPlaceHandle(cleanUser, handle.key);
      if (opts.clearDraft !== false) {
        if (typeof opts.onClearDraft === "function") {
          opts.onClearDraft();
        } else {
          clearDefaultCheckoutDraft();
        }
      }
      if (handle.fromCart && typeof api.request === "function") {
        Promise.resolve()
          .then(() => api.request("/api/cart"))
          .then((cart) => {
            if (cart && opts.ui && typeof opts.ui.syncCartBadge === "function") {
              opts.ui.syncCartBadge(cart);
            }
          })
          .catch(() => {});
      }
      if (typeof opts.onCommitted === "function") {
        opts.onCommitted(orderId, receipt);
      }
      const allowNavigate =
        opts.navigate !== false &&
        (typeof opts.shouldNavigate === "function"
          ? Boolean(opts.shouldNavigate())
          : true);
      if (allowNavigate) {
        navigateToRecoveredOrder(orderId, api, opts.ui);
      }
      return {
        outcome: "COMMITTED",
        handle,
        resultId: orderId,
        receipt,
      };
    }
    if (receipt && receipt.status === "NOT_FOUND") {
      const expired = isOrderPlaceHandleExpired(handle, opts.now);
      const quoteUnavailable =
        receipt.quoteStatus === "EXPIRED_UNCLAIMED" ||
        receipt.quoteStatus === "CLAIMED";
      const fpMatches = Boolean(
        opts.currentPayloadFingerprint &&
          opts.currentPayloadFingerprint === handle.payloadFingerprint,
      );
      if (!expired && !quoteUnavailable && fpMatches && !opts.clearOnNotFound) {
        return {
          outcome: "NOT_FOUND",
          handle,
          reusableKey: handle.key,
          receipt,
        };
      }
      removeOrderPlaceHandle(cleanUser, handle.key);
      return {
        outcome: "NOT_FOUND",
        handle,
        reusableKey: "",
        receipt,
      };
    }
    return {
      outcome: "UNKNOWN",
      handle,
      receipt: receipt || undefined,
      message: PENDING_ORDER_CONFIRM_MESSAGE,
    };
  } catch (error) {
    return {
      outcome: "UNKNOWN",
      handle,
      error,
      message: PENDING_ORDER_CONFIRM_MESSAGE,
    };
  }
}

module.exports = {
  TX_HANDLE_STORAGE_PREFIX,
  TX_HANDLE_TTL_MS,
  PENDING_ORDER_CONFIRM_MESSAGE,
  fnvHash,
  txHandleStorageKey,
  generateTxKey,
  classifyCommandOutcome,
  resolveSessionUserId,
  computeOrderPlaceFingerprint,
  isOrderPlaceHandleExpired,
  saveOrderPlaceHandle,
  readOrderPlaceHandle,
  removeOrderPlaceHandle,
  clearOrderPlaceHandle,
  reconcilePendingOrderPlace,
};
