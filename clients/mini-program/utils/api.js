const config = require("../config");
const commands = require("../generated/commands");
const errors = require("./errors");
const SESSION = "market.session.v2";
const LOW_STAKES_PENDING_PREFIX = "market.pending.v2.";
const HIGH_STAKES_PENDING_PREFIX = "market.tx.pending.v1.";
const TAB_PAGES = [
  "/pages/home/index",
  "/pages/clearance/index",
  "/pages/wholesale/index",
  "/pages/cart/index",
  "/pages/orders/index",
];

let sessionEpoch = 0;
const orderMediaTempCache = new Map();
const memoryHighStakesByUser = new Map();
const inFlightCommands = new Map();
let highStakesStorageDegraded = false;

function session() {
  return wx.getStorageSync(SESSION) || null;
}
function setSession(value) {
  sessionEpoch += 1;
  inFlightCommands.clear();
  wx.setStorageSync(SESSION, value);
}

/**
 * Auth session expiry (HTTP 401): clears auth token, ephemeral caches and PII
 * drafts, but NEVER deletes durable userId-partitioned transaction credentials
 * (market.tx.pending.v1.<userId> or market.pending.checkout.v1.<userId>).
 */
function expireSession() {
  sessionEpoch += 1;
  const prev = session();
  orderMediaTempCache.clear();
  inFlightCommands.clear();
  if (prev && prev.userId) {
    try {
      wx.removeStorageSync("market.checkout.contact." + prev.userId);
    } catch (ignored) {}
  }
  wx.removeStorageSync(SESSION);
  for (const key of [
    "market.checkout.contact",
    "market.checkout.selections",
    "market.checkout.fromCart",
    "market.search.history",
  ]) {
    try {
      wx.removeStorageSync(key);
    } catch (ignored) {}
  }
}

/**
 * Explicit user logout: wipes auth session, PII drafts, and low-stakes legacy
 * pending entries (market.pending.v2.<userId>), while PRESERVING unconfirmed
 * high-stakes transaction credentials (market.tx.pending.v1.<userId> and
 * market.pending.checkout.v1.<userId>) strictly partitioned by userId so
 * re-login as the same actor can still recover committed/unknown transactions.
 */
function clearSession() {
  sessionEpoch += 1;
  const prev = session();
  orderMediaTempCache.clear();
  inFlightCommands.clear();
  if (prev && prev.userId) {
    for (const userKey of [
      LOW_STAKES_PENDING_PREFIX + prev.userId,
      "market.checkout.contact." + prev.userId,
    ]) {
      try {
        wx.removeStorageSync(userKey);
      } catch (ignored) {}
    }
  }
  wx.removeStorageSync(SESSION);
  for (const key of [
    "market.checkout.contact",
    "market.checkout.selections",
    "market.checkout.fromCart",
    "market.search.history",
  ]) {
    try {
      wx.removeStorageSync(key);
    } catch (ignored) {}
  }
}

function url(path) {
  return config.apiBase.replace(/\/$/, "") + path;
}
function isTabPage(targetUrl) {
  const clean = String(targetUrl || "").split("?")[0];
  return TAB_PAGES.includes(clean);
}
/* 微信小程序跳转到 tabBar 页面必须使用 wx.switchTab，不能调用 navigateTo / redirectTo。 */
function go(targetUrl, options = {}) {
  const clean = String(targetUrl || "").split("?")[0];
  if (isTabPage(clean)) {
    if (typeof wx.switchTab === "function") {
      return wx.switchTab({ url: clean });
    }
    return wx.navigateTo({ url: clean });
  }
  if (options.redirect && typeof wx.redirectTo === "function") {
    return wx.redirectTo({ url: targetUrl });
  }
  return wx.navigateTo({ url: targetUrl });
}
function isSessionCurrent(reqEpoch, reqToken) {
  if (!reqToken) return true;
  const latest = session();
  const latestToken = latest && latest.token ? String(latest.token) : "";
  return reqEpoch === sessionEpoch && latestToken === reqToken;
}
function staleSessionError(status) {
  const e = new Error(errors.message("STALE_SESSION", status || 401));
  e.code = "STALE_SESSION";
  e.status = status;
  e.staleSession = true;
  e.outcomeUnknown = false;
  return e;
}
function isStaleSessionError(e) {
  return Boolean(
    e &&
      typeof e === "object" &&
      (e.staleSession === true || e.code === "STALE_SESSION"),
  );
}
function malformedResponseError(status) {
  const e = new Error(errors.message("MALFORMED_RESPONSE", status || 200));
  e.code = "MALFORMED_RESPONSE";
  e.status = status;
  e.outcomeUnknown = true;
  e.hasStructuredCode = false;
  return e;
}
function pendingTxCapacityError() {
  const e = new Error(errors.message("PENDING_TX_CAPACITY_EXCEEDED", 422));
  e.code = "PENDING_TX_CAPACITY_EXCEEDED";
  e.outcomeUnknown = false;
  e.hasStructuredCode = false;
  return e;
}

const PENDING_TTL_MS = 30 * 60 * 1000;
const HIGH_STAKES_PENDING_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_LOW_STAKES_PENDING = 60;
const MAX_HIGH_STAKES_PENDING = 60;

const HIGH_STAKES_COMMANDS = new Set([
  "order.place",
  "payment.create",
  "payment.voucher",
  "refund.request",
  "aftersales.open",
  "invoice.request",
  "shipment.receive",
]);
const RECEIPT_ID_REQUIRED_COMMANDS = new Set([
  "order.place",
  "payment.create",
  "refund.request",
  "aftersales.open",
  "invoice.request",
]);
const ALWAYS_UNKNOWN_CODES = new Set([
  "IDEMPOTENCY_CONFLICT",
  "IDEMPOTENCY_TYPE_CONFLICT",
  "VERSION_CONFLICT",
  "UNIQUE_CLAIM_CONFLICT",
  "DUPLICATE_KEY",
  "DATABASE_RETRYABLE_CONFLICT",
  "DB_LOCK_TIMEOUT",
  "INTERNAL_ERROR",
  "RATE_LIMITED",
  "UNAUTHORIZED",
  "REQUEST_TIMEOUT",
  "TEMPORARY_UNAVAILABLE",
  "MALFORMED_RESPONSE",
]);
const PRE_RECEIPT_GUARD_422_CODES = new Set([
  "SCENE_NOT_ENABLED",
  "SELLER_TYPE_NOT_ENABLED",
  "MERCHANT_NOT_ACTIVE",
  "INVALID_MERCHANT_STATE",
  "CATEGORY_NOT_ALLOWED",
  "QUOTE_NOT_OWNED",
  "INVALID_IDEMPOTENCY_KEY",
  "MISSING_IDEMPOTENCY_KEY",
  "INVALID_CREDENTIALS",
  "INVALID_REQUEST",
  "INVALID_INSTANT",
  "INVALID_JSON",
]);
const ACTION_PROVEN_NON_COMMIT_409_CODES = new Set([
  "OUT_OF_STOCK",
  "CHECKOUT_CHANGED_REPREVIEW",
  "CONTENT_VERSION_CONFLICT",
  "ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
  "LAST_ADMIN_CANNOT_BE_REMOVED",
  "MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
]);
const ACTION_PROVEN_NON_COMMIT_422_CODES = new Set([
  "CHECKOUT_QUOTE_EXPIRED",
  "QUOTE_EXPIRED_OR_UNAVAILABLE",
  "QUOTE_ALREADY_USED",
  "QUOTE_SCOPE_MISMATCH",
  "INVALID_QUOTE_STATE",
  "NEGOTIATION_DISABLED",
  "WHOLESALE_QUOTATION_NOT_SUPPORTED",
  "QUOTE_BELOW_MIN_UNIT_PRICE",
  "CLEARANCE_DIRECT_BUY_ONLY",
  "LISTING_EXPIRED",
  "LISTING_NOT_PUBLISHED",
  "INVALID_LISTING_STATE",
  "LOT_ALREADY_SOLD",
  "BELOW_MINIMUM",
  "INVALID_PURCHASE_STEP",
  "INVALID_QUANTITY",
  "INVALID_AMOUNT",
  "MIXED_THRESHOLD_NOT_MET",
  "MIXED_GROUP_MISMATCH",
  "ONE_MERCHANT_PER_ORDER",
  "ONE_SCENE_PER_ORDER",
  "ONE_CLEARANCE_LOT_PER_ORDER",
  "TAKE_ALL_REQUIRES_ONE_LOT",
  "DUPLICATE_SELECTION",
  "INVALID_SELECTIONS",
  "MISSING_DELIVERY",
  "INVALID_DELIVERY",
  "INVALID_RECEIVER",
  "INVALID_PHONE",
  "INVALID_ADDRESS",
  "DELIVERY_NOT_SUPPORTED",
  "DROPSHIP_PICKUP_NOT_SUPPORTED",
  "PICKUP_POINT_REQUIRED",
  "PICKUP_POINT_DISABLED",
  "INVALID_PICKUP_POINT",
  "PICKUP_POINT_NOT_FOUND",
  "PICKUP_POINT_MERCHANT_MISMATCH",
  "PICKUP_POINT_MISMATCH",
  "ORDER_NOT_PAYABLE",
  "ORDER_NOT_PAID",
  "ORDER_ALREADY_PAID",
  "ORDER_NOT_CANCELLABLE",
  "PAYMENT_CHANNEL_ALREADY_SELECTED",
  "BANK_CHANNEL_DISABLED",
  "BANK_SELF_OPERATED_ONLY",
  "BANK_PAYMENT_NOT_PENDING",
  "TEST_CHANNEL_DISABLED",
  "WRONG_EVIDENCE_PURPOSE",
  "EVIDENCE_REQUIRED",
  "EMPTY_REFUND",
  "INVALID_AFTERSALES_TYPE",
  "INVALID_AFTERSALES_STATE",
  "AFTERSALES_CANNOT_WITHDRAW",
  "AFTERSALES_NOT_APPROVED",
  "MISSING_AFTERSALES_REASON",
  "INVALID_AFTERSALES_REASON",
  "MISSING_DISPUTE_REASON",
  "INVALID_DISPUTE_REASON",
  "DISPUTE_WINDOW_EXPIRED",
  "REFUND_QUANTITY_EXCEEDED",
  "REFUND_AMOUNT_EXCEEDED",
  "RETURN_QUANTITY_EXCEEDS_RECEIPT",
  "NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS",
  "FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER",
  "FREIGHT_ALREADY_REFUNDED",
  "AFTERSALES_BLOCKS_NEW_SHIPMENT",
  "AFTERSALES_BLOCKS_HANDOVER",
  "REFUND_CANCEL_STATE_CONFLICT",
  "REFUND_APPROVAL_REQUIRED",
  "REFUND_NOT_REQUESTED",
  "INVOICE_SELF_OPERATED_ONLY",
  "ORDER_NOT_INVOICABLE",
  "REFUND_IN_PROGRESS_BLOCKS_INVOICE",
  "INVOICE_AMOUNT_INVALID",
  "INVOICE_AMOUNT_STALE",
  "INVOICE_PROFILE_DELETED",
  "INVALID_INVOICE_TYPE",
  "INVALID_INVOICE_BUYER_KIND",
  "SPECIAL_INVOICE_REQUIRES_ENTERPRISE",
  "INVALID_TAX_ID",
  "INVALID_INVOICE_EMAIL",
  "SPECIAL_INVOICE_FIELDS_REQUIRED",
  "INVALID_INVOICE_STATE",
  "INVOICE_ALREADY_ISSUED",
  "INVOICE_ALREADY_EXISTS",
  "RED_FLUSH_INVOICE_NO_DUPLICATE",
  "INVALID_PICKUP_CODE",
  "PICKUP_CODE_EXPIRED",
  "PICKUP_CODE_UNAVAILABLE",
  "PICKUP_ALREADY_USED_OR_UNAVAILABLE",
  "PICKUP_REQUIRES_HANDOVER",
  "TRACKING_CORRECTION_LIMIT_REACHED",
  "MISSING_CARRIER",
  "INVALID_CARRIER",
  "MISSING_TRACKING",
  "INVALID_TRACKING",
  "INVALID_TRACKING_NO",
  "INVALID_CONFIRMATION",
  "INVALID_REASON",
  "INVALID_MESSAGE",
  "INVALID_APPOINTMENT_TIME",
  "APPOINTMENT_ALREADY_REPLIED",
  "HISTORICAL_SHIPMENT_REVIEW_REQUIRED",
  "HISTORICAL_REFUND_SOURCE_REQUIRED",
  "HISTORICAL_REFUND_TARGET_UNRESOLVED",
  "REFUND_SHIPMENT_REQUIRED",
  "AFTERSALES_POOL_REQUIRED",
  "LEGACY_FULFILLMENT_REVIEW_REQUIRED",
  "LEGACY_STOCK_REVIEW_REQUIRED",
  "CART_LIMIT",
  "INVALID_CART_BATCH",
  "INVALID_CART_MUTATION",
  "FILE_SIZE_LIMIT",
  "UNSUPPORTED_FILE_TYPE",
]);

function isActionProvenFieldError(code) {
  if (PRE_RECEIPT_GUARD_422_CODES.has(code)) return false;
  return code.startsWith("INVALID_") || code.startsWith("MISSING_");
}

function classifyCommandError(e, options = {}) {
  if (isStaleSessionError(e)) {
    return { outcome: "STALE_SESSION", shouldReleaseKey: false };
  }
  if (!e || typeof e !== "object") {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (e.network || e.code === "MALFORMED_RESPONSE") {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  const code = typeof e.code === "string" ? e.code.trim() : "";
  if (code && ALWAYS_UNKNOWN_CODES.has(code)) {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  const status = e.status;
  if (typeof status !== "number") {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (status === 401 || status === 408 || status === 429 || status >= 500) {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (e.hasStructuredCode !== true || !code) {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  const isReplay = Boolean(options && options.isRecoveryReplay);
  if (status === 409) {
    if (ACTION_PROVEN_NON_COMMIT_409_CODES.has(code)) {
      return { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
    }
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (status === 400 || status === 403 || status === 404) {
    return isReplay
      ? { outcome: "UNKNOWN", shouldReleaseKey: false }
      : { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
  }
  if (status === 422) {
    if (PRE_RECEIPT_GUARD_422_CODES.has(code)) {
      return isReplay
        ? { outcome: "UNKNOWN", shouldReleaseKey: false }
        : { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
    }
    if (
      ACTION_PROVEN_NON_COMMIT_422_CODES.has(code) ||
      isActionProvenFieldError(code)
    ) {
      return { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
    }
    return isReplay
      ? { outcome: "UNKNOWN", shouldReleaseKey: false }
      : { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
  }
  return { outcome: "UNKNOWN", shouldReleaseKey: false };
}

function request(path, method = "GET", data, headers = {}, reqOpts = {}) {
  return new Promise((resolve, reject) => {
    const s = session();
    const reqEpoch = sessionEpoch;
    const reqToken = s && s.token ? String(s.token) : "";
    const header = Object.assign(
      { "content-type": "application/json" },
      headers,
    );
    if (reqToken) header.Authorization = "Bearer " + reqToken;
    wx.request({
      url: url(path),
      method,
      data,
      header,
      timeout: 20000,
      success(r) {
        if (reqToken && !isSessionCurrent(reqEpoch, reqToken)) {
          return reject(staleSessionError(r && r.statusCode));
        }
        if (r.statusCode >= 200 && r.statusCode < 300) {
          if (r.statusCode === 204) {
            return reject(malformedResponseError(204));
          }
          if (
            !r.data ||
            typeof r.data !== "object" ||
            Array.isArray(r.data) ||
            r.data.ok === false ||
            !Object.prototype.hasOwnProperty.call(r.data, "data") ||
            r.data.data === undefined
          ) {
            return reject(malformedResponseError(r.statusCode));
          }
          return resolve(r.data.data);
        }
        if (
          path === "/api/health" &&
          r.statusCode === 503 &&
          r.data &&
          r.data.data &&
          typeof r.data.data === "object"
        )
          return resolve(r.data.data);
        const hasStructuredCode = Boolean(
          r.data &&
            typeof r.data === "object" &&
            !Array.isArray(r.data) &&
            typeof r.data.code === "string" &&
            r.data.code.trim().length > 0,
        );
        const error = errors.fromResponse(r.statusCode, r.data);
        error.hasStructuredCode = hasStructuredCode;
        error.outcomeUnknown =
          classifyCommandError(error, {
            isRecoveryReplay: Boolean(reqOpts && reqOpts.isRecoveryReplay),
          }).outcome === "UNKNOWN";
        if (r.statusCode === 401 && reqToken) {
          if (isSessionCurrent(reqEpoch, reqToken)) {
            expireSession();
          }
        }
        reject(error);
      },
      fail(err) {
        if (reqToken && !isSessionCurrent(reqEpoch, reqToken)) {
          return reject(staleSessionError());
        }
        const raw = String((err && err.errMsg) || "");
        const isDomainBlocked = /domain list|合法域名/i.test(raw);
        const msg = isDomainBlocked
          ? config.allowDevelopmentPassword
            ? "请求被微信域名校验拦截，请在开发者工具右上角「详情→本地设置」勾选「不校验合法域名」后重试"
            : "网络请求受限，请稍后重试"
          : "网络超时，请重试";
        const e = new Error(msg);
        e.network = true;
        e.outcomeUnknown = true;
        reject(e);
      },
    });
  });
}
function uid() {
  return (
    Date.now().toString(36) +
    "-" +
    Math.random().toString(36).slice(2) +
    "-" +
    Math.random().toString(36).slice(2)
  );
}
function loginRequired() {
  const e = new Error(errors.message("LOGIN_REQUIRED", 401));
  e.code = "LOGIN_REQUIRED";
  e.status = 401;
  e.ref = "";
  e.loginRequired = true;
  return e;
}
function fingerprintPayload(body) {
  if (body && typeof body === "object" && typeof body.base64 === "string") {
    const b64 = body.base64;
    const summary =
      "[b64:" +
      b64.length +
      ":" +
      b64.slice(0, 32) +
      ":" +
      b64.slice(-32) +
      "]";
    return JSON.stringify(Object.assign({}, body, { base64: summary }));
  }
  return JSON.stringify(body);
}
function safeSaveLowStakes(storage, list) {
  try {
    wx.setStorageSync(storage, list);
  } catch (ignored) {
    try {
      wx.setStorageSync(storage, list.slice(-20));
    } catch (ignored2) {}
  }
}
function loadHighStakesList(userId) {
  const storageKey = HIGH_STAKES_PENDING_PREFIX + userId;
  const legacyKey = LOW_STAKES_PENDING_PREFIX + userId;
  const now = Date.now();
  const byKey = new Map();

  let diskList = [];
  try {
    const raw = wx.getStorageSync(storageKey);
    if (Array.isArray(raw)) diskList = raw;
  } catch (ignored) {}
  for (const item of diskList) {
    if (item && item.key) byKey.set(item.key, item);
  }

  // Migrate any legacy high-stakes entries stored in market.pending.v2.<userId>
  let legacyList = [];
  let legacyChanged = false;
  try {
    const rawLegacy = wx.getStorageSync(legacyKey);
    if (Array.isArray(rawLegacy)) legacyList = rawLegacy;
  } catch (ignored) {}
  const keptLegacy = [];
  for (const item of legacyList) {
    if (item && item.key && HIGH_STAKES_COMMANDS.has(item.name || "")) {
      if (!byKey.has(item.key)) byKey.set(item.key, item);
      legacyChanged = true;
    } else if (item) {
      keptLegacy.push(item);
    }
  }
  if (legacyChanged) {
    safeSaveLowStakes(legacyKey, keptLegacy);
  }

  // Merge in-memory mirror so QuotaExceededError never causes stale storage to overwrite newer keys
  const memList = memoryHighStakesByUser.get(userId) || [];
  for (const item of memList) {
    if (!item || !item.key) continue;
    const prev = byKey.get(item.key);
    if (!prev || (item.updatedAt || item.createdAt || 0) >= (prev.updatedAt || prev.createdAt || 0)) {
      byKey.set(item.key, item);
    }
  }

  const merged = [];
  for (const item of byKey.values()) {
    // High-stakes UNKNOWN records are NEVER silently deleted by 8h TTL
    if (item.createdAt && now - item.createdAt >= HIGH_STAKES_PENDING_TTL_MS) {
      merged.push(Object.assign({}, item, { staleWarning: true }));
    } else {
      merged.push(item);
    }
  }
  memoryHighStakesByUser.set(userId, merged);
  if (legacyChanged) {
    saveHighStakesList(userId, merged);
  }
  return merged;
}
function saveHighStakesList(userId, list) {
  memoryHighStakesByUser.set(userId, list);
  const storageKey = HIGH_STAKES_PENDING_PREFIX + userId;
  try {
    if (list.length === 0) {
      wx.removeStorageSync(storageKey);
    } else {
      wx.setStorageSync(storageKey, list);
    }
    highStakesStorageDegraded = false;
    return true;
  } catch (ignored) {
    // Reclaim space ONLY from low-stakes storage, NEVER slice/evict high-stakes records!
    try {
      wx.removeStorageSync(LOW_STAKES_PENDING_PREFIX + userId);
      if (list.length === 0) {
        wx.removeStorageSync(storageKey);
      } else {
        wx.setStorageSync(storageKey, list);
      }
      highStakesStorageDegraded = false;
      return true;
    } catch (ignored2) {
      highStakesStorageDegraded = true;
      return false;
    }
  }
}
function removeHighStakesEntry(userId, entryKey) {
  const next = loadHighStakesList(userId).filter((x) => x && x.key !== entryKey);
  saveHighStakesList(userId, next);
}

function command(name, body, scope = name, options = {}) {
  if (!commands.ALL.includes(name)) {
    return Promise.reject(new Error("暂不支持此操作，请刷新重试"));
  }
  const s = session();
  if (!s) return Promise.reject(loginRequired());
  const reqEpoch = sessionEpoch;
  const reqToken = s.token ? String(s.token) : "";
  const reqUserId = String(s.userId || "");
  const highStakes = HIGH_STAKES_COMMANDS.has(name);
  const fingerprint = fingerprintPayload(body);
  const explicitKey =
    options && typeof options.idempotencyKey === "string"
      ? options.idempotencyKey.trim()
      : "";

  const inFlightKey = reqEpoch + "::" + reqUserId + "::" + scope + "::" + name + "::" + fingerprint + "::" + explicitKey;
  if (inFlightCommands.has(inFlightKey)) {
    return inFlightCommands.get(inFlightKey);
  }

  const now = Date.now();
  let entry = null;
  let reusedExisting = false;
  const lowStorage = LOW_STAKES_PENDING_PREFIX + reqUserId;

  if (!explicitKey) {
    if (highStakes) {
      const list = loadHighStakesList(reqUserId);
      const idx = list.findIndex(
        (x) =>
          x &&
          x.scope === scope &&
          x.name === name &&
          x.fingerprint === fingerprint,
      );
      if (idx >= 0) {
        reusedExisting = true;
        entry = Object.assign({}, list[idx], {
          attempts: (list[idx].attempts || 1) + 1,
          updatedAt: now,
        });
        list[idx] = entry;
        saveHighStakesList(reqUserId, list);
      } else {
        if (list.length >= MAX_HIGH_STAKES_PENDING) {
          return Promise.reject(pendingTxCapacityError());
        }
        entry = {
          scope,
          name,
          fingerprint,
          key: uid(),
          highStakes: true,
          attempts: 1,
          createdAt: now,
          updatedAt: now,
        };
        list.push(entry);
        saveHighStakesList(reqUserId, list);
      }
    } else {
      let list = (wx.getStorageSync(lowStorage) || []).filter(
        (x) => x && (!x.createdAt || now - x.createdAt < PENDING_TTL_MS),
      );
      entry = list.find(
        (x) =>
          x.scope === scope && x.name === name && x.fingerprint === fingerprint,
      );
      if (entry) {
        reusedExisting = true;
      } else {
        if (list.length >= MAX_LOW_STAKES_PENDING)
          return Promise.reject(new Error("待确认操作较多，请先刷新核对订单记录"));
        entry = { scope, name, fingerprint, key: uid(), createdAt: now };
        list.push(entry);
        safeSaveLowStakes(lowStorage, list);
      }
    }
  }

  const keyToSend = explicitKey || entry.key;
  const effectiveIsRecoveryReplay = Boolean(
    (options && options.isRecoveryReplay) || reusedExisting,
  );

  const task = request(
    "/api/commands/" + name,
    "POST",
    body,
    { "Idempotency-Key": keyToSend },
    { isRecoveryReplay: effectiveIsRecoveryReplay },
  )
    .then((result) => {
      if (
        RECEIPT_ID_REQUIRED_COMMANDS.has(name) &&
        (!result ||
          typeof result !== "object" ||
          typeof result.id !== "string" ||
          !result.id.trim())
      ) {
        throw malformedResponseError(200);
      }
      if (!explicitKey && isSessionCurrent(reqEpoch, reqToken)) {
        if (highStakes) {
          removeHighStakesEntry(reqUserId, entry.key);
        } else {
          const next = (wx.getStorageSync(lowStorage) || []).filter(
            (x) => x && x.key !== entry.key,
          );
          safeSaveLowStakes(lowStorage, next);
        }
      }
      return result;
    })
    .catch((e) => {
      const classified = classifyCommandError(e, {
        isRecoveryReplay: effectiveIsRecoveryReplay,
      });
      if (
        !explicitKey &&
        classified.shouldReleaseKey &&
        isSessionCurrent(reqEpoch, reqToken)
      ) {
        if (highStakes) {
          removeHighStakesEntry(reqUserId, entry.key);
        } else {
          const next = (wx.getStorageSync(lowStorage) || []).filter(
            (x) => x && x.key !== entry.key,
          );
          safeSaveLowStakes(lowStorage, next);
        }
      }
      throw e;
    })
    .finally(() => {
      if (inFlightCommands.get(inFlightKey) === task) {
        inFlightCommands.delete(inFlightKey);
      }
    });

  inFlightCommands.set(inFlightKey, task);
  return task;
}
function requireLogin() {
  if (session()) return true;
  go("/pages/login/index");
  return false;
}
async function page(view, extra = {}) {
  const query = Object.assign({ view, scope: "buyer" }, extra);
  const qs = Object.keys(query)
    .filter((k) => query[k] !== undefined && query[k] !== null && query[k] !== "")
    .map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(query[k]))
    .join("&");
  const res = await request("/api/query?" + qs);
  return {
    items: Array.isArray(res && res.items) ? res.items : [],
    nextCursor: (res && res.nextCursor) || "",
  };
}
async function all(view, extra = {}) {
  let cursor = "";
  const items = [];
  for (let n = 0; n < 20; n++) {
    const p = await page(view, Object.assign({}, extra, cursor ? { cursor } : {}));
    items.push(...p.items);
    if (!p.nextCursor) return items;
    cursor = p.nextCursor;
  }
  throw new Error("记录较多，仅展示近期记录");
}
async function upload(purpose) {
  const chosen = await new Promise((resolve, reject) =>
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sizeType: ["compressed"],
      success: resolve,
      fail: reject,
    }),
  );
  const file = chosen.tempFiles[0];
  if (file.size > 2 * 1024 * 1024)
    throw new Error("单张图片不能超过 2MB，请压缩后上传");
  const bytes = wx.getFileSystemManager().readFileSync(file.tempFilePath);
  const data = new Uint8Array(bytes);
  let mediaType;
  if (data[0] === 0x89 && data[1] === 0x50) mediaType = "image/png";
  else if (data[0] === 0xff && data[1] === 0xd8) mediaType = "image/jpeg";
  else throw new Error("仅支持上传 JPG 或 PNG 格式图片");
  const uploaded = await command(
    "evidence.upload",
    { mediaType, base64: wx.arrayBufferToBase64(bytes), purpose },
    "upload." + uid(),
  );
  return Object.assign({}, uploaded, { tempFilePath: file.tempFilePath || "" });
}
function cachedOrderMedia(orderId, evidenceId) {
  if (!orderId || !evidenceId) return "";
  return orderMediaTempCache.get(orderId + ":" + evidenceId) || "";
}
async function downloadOrderMedia(orderId, evidenceId) {
  if (!orderId || !evidenceId) return "";
  const cacheKey = orderId + ":" + evidenceId;
  const hit = orderMediaTempCache.get(cacheKey);
  if (hit) return hit;
  const s = session();
  if (!s || !s.token || typeof wx === "undefined" || typeof wx.downloadFile !== "function") {
    return "";
  }
  const reqEpoch = sessionEpoch;
  const reqToken = String(s.token);
  const downloaded = await new Promise((resolve, reject) =>
    wx.downloadFile({
      url: url(
        "/api/order-media/" +
          encodeURIComponent(orderId) +
          "/" +
          encodeURIComponent(evidenceId),
      ),
      header: { Authorization: "Bearer " + reqToken },
      success: resolve,
      fail: reject,
    }),
  );
  if (!isSessionCurrent(reqEpoch, reqToken)) {
    return "";
  }
  if (!downloaded || downloaded.statusCode !== 200 || !downloaded.tempFilePath) {
    return "";
  }
  if (orderMediaTempCache.size >= 120) {
    const oldest = orderMediaTempCache.keys().next().value;
    if (oldest) orderMediaTempCache.delete(oldest);
  }
  orderMediaTempCache.set(cacheKey, downloaded.tempFilePath);
  return downloaded.tempFilePath;
}
function shipmentTracking(shipmentId) {
  return request("/api/shipments/" + encodeURIComponent(shipmentId) + "/tracking");
}
async function openEvidencePdf(evidenceId) {
  const s = session();
  if (!s) throw loginRequired();
  const reqEpoch = sessionEpoch;
  const reqToken = String(s.token || "");
  const downloaded = await new Promise((resolve, reject) =>
    wx.downloadFile({
      url: url("/api/evidence/" + encodeURIComponent(evidenceId)),
      header: { Authorization: "Bearer " + reqToken },
      success: resolve,
      fail: reject,
    }),
  );
  if (reqToken && !isSessionCurrent(reqEpoch, reqToken)) {
    throw staleSessionError(downloaded && downloaded.statusCode);
  }
  if (downloaded.statusCode !== 200) {
    throw new Error("电子发票文件下载失败，请稍后重试");
  }
  await new Promise((resolve, reject) =>
    wx.openDocument({
      filePath: downloaded.tempFilePath,
      fileType: "pdf",
      showMenu: true,
      success: resolve,
      fail: reject,
    }),
  );
  return downloaded.tempFilePath;
}
function isHighStakesStorageDegraded() {
  return highStakesStorageDegraded;
}
module.exports = {
  TAB_PAGES,
  isTabPage,
  go,
  request,
  command,
  session,
  setSession,
  expireSession,
  clearSession,
  requireLogin,
  loginRequired,
  page,
  all,
  upload,
  url,
  cachedOrderMedia,
  downloadOrderMedia,
  shipmentTracking,
  openEvidencePdf,
  classifyCommandError,
  isStaleSessionError,
  isHighStakesStorageDegraded,
  uid,
  HIGH_STAKES_PENDING_TTL_MS,
};
