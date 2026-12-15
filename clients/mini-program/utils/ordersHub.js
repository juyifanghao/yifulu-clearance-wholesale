// @ts-check
/**
 * @module ordersHub
 * Buyer order center summary aggregation, badge state mapping, monotonic request-generation
 * guard (`listReqSeq` / `summaryReqSeq`), and reach-bottom cursor deduplication.
 */

const BUYER_DASHBOARD_SUMMARY_PATH = "/api/dashboard?scope=buyer&window=all";
const DEFAULT_QUOTE_URL = "/pages/quotes/index";
const APPOINTMENTS_QUOTE_URL = "/pages/quotes/index?tab=appointments";

/**
 * @typedef {Object} BuyerDashboardPayload
 * @property {Record<string, number | undefined> | null} [ordersByState]
 * @property {number | null} [ordersCreated]
 * @property {number | null} [pendingQuotes]
 * @property {number | null} [pendingAppointments]
 * @property {number | null} [pendingAfterSales]
 */

/**
 * @typedef {Object} OrdersHubPatch
 * @property {{PENDING_PAYMENT?: number, ACTIVE?: number}} tabCounts
 * @property {number} quoteBadge
 * @property {string} quoteTargetUrl
 * @property {number} aftersalesBadge
 */

/**
 * @typedef {Object} ListLoadToken
 * @property {number} seq
 * @property {string} userId
 * @property {string} stateFilter
 * @property {boolean} more
 * @property {string} cursor
 */

/**
 * @typedef {Object} SummaryLoadToken
 * @property {number} seq
 * @property {string} userId
 */

/**
 * @typedef {Object} OrdersLoadGuardSnapshot
 * @property {string} activeUserId
 * @property {number} listReqSeq
 * @property {number} summaryReqSeq
 * @property {string} inFlightCursor
 * @property {boolean} inFlightFirstPage
 */

/**
 * @param {unknown} raw
 * @returns {number}
 */
function toNonNegativeCount(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

/**
 * @returns {OrdersHubPatch}
 */
function emptyOrdersHubPatch() {
  return {
    tabCounts: {},
    quoteBadge: 0,
    quoteTargetUrl: DEFAULT_QUOTE_URL,
    aftersalesBadge: 0,
  };
}

/**
 * Map `GET /api/dashboard?scope=buyer&window=all` response to mini-program order center badges & tab counts.
 * @param {BuyerDashboardPayload | null | undefined} dashboard
 * @returns {OrdersHubPatch}
 */
function mapBuyerDashboardToHubPatch(dashboard) {
  const src = dashboard && typeof dashboard === "object" ? dashboard : {};
  const byState =
    src.ordersByState && typeof src.ordersByState === "object"
      ? src.ordersByState
      : {};
  const pendingPayment =
    toNonNegativeCount(byState.PENDING_PAYMENT) +
    toNonNegativeCount(byState.AWAITING_FREIGHT_QUOTE) +
    toNonNegativeCount(byState.AWAITING_FREIGHT_CONFIRM);
  const activeOrders = toNonNegativeCount(byState.ACTIVE);
  const pendingQuotes = toNonNegativeCount(src.pendingQuotes);
  const pendingAppointments = toNonNegativeCount(src.pendingAppointments);
  const pendingAfterSales = toNonNegativeCount(src.pendingAfterSales);
  const quoteBadge = pendingQuotes + pendingAppointments;
  const quoteTargetUrl =
    pendingQuotes === 0 && pendingAppointments > 0
      ? APPOINTMENTS_QUOTE_URL
      : DEFAULT_QUOTE_URL;

  return {
    tabCounts: {
      PENDING_PAYMENT: pendingPayment,
      ACTIVE: activeOrders,
    },
    quoteBadge,
    quoteTargetUrl,
    aftersalesBadge: pendingAfterSales,
  };
}

/**
 * Fetch buyer summary via single O(1) CQRS dashboard endpoint and convert to hub state patch.
 * @param {{request?: (path: string) => Promise<BuyerDashboardPayload>} | null | undefined} apiClient
 * @returns {Promise<OrdersHubPatch>}
 */
async function fetchBuyerOrdersHubSummary(apiClient) {
  if (!apiClient || typeof apiClient.request !== "function") {
    return emptyOrdersHubPatch();
  }
  const dashboard = await apiClient.request(BUYER_DASHBOARD_SUMMARY_PATH);
  return mapBuyerDashboardToHubPatch(dashboard);
}

/**
 * Concatenate paginated order rows while deduplicating by order `id` so repeated cursors never duplicate cards.
 * @template {{id?: string}} T
 * @param {T[] | null | undefined} existingItems
 * @param {T[] | null | undefined} incomingItems
 * @returns {T[]}
 */
function appendUniqueOrders(existingItems, incomingItems) {
  const base = Array.isArray(existingItems) ? existingItems.slice() : [];
  const next = Array.isArray(incomingItems) ? incomingItems : [];
  if (!next.length) return base;
  const seenIds = new Set();
  for (const row of base) {
    if (row && row.id) seenIds.add(String(row.id));
  }
  for (const row of next) {
    const id = row && row.id ? String(row.id) : "";
    if (id) {
      if (seenIds.has(id)) continue;
      seenIds.add(id);
    }
    base.push(row);
  }
  return base;
}

/**
 * Create a monotonic request-generation and cursor-deduplication coordinator for an orders page instance.
 */
function createOrdersLoadGuard() {
  let activeUserId = "";
  let listReqSeq = 0;
  let summaryReqSeq = 0;
  let inFlightCursor = "";
  let inFlightFirstPage = false;

  /**
   * Synchronize current authenticated user; bumps both generations if the user changed.
   * @param {string | null | undefined} userId
   * @returns {boolean} True when switching from a previous non-empty user to a different user.
   */
  function syncActor(userId) {
    const uid = String(userId || "");
    if (uid === activeUserId) {
      return false;
    }
    const switchedFromExisting = Boolean(activeUserId) && activeUserId !== uid;
    activeUserId = uid;
    listReqSeq += 1;
    summaryReqSeq += 1;
    inFlightCursor = "";
    inFlightFirstPage = false;
    return switchedFromExisting;
  }

  /**
   * Invalidate all in-flight list and summary requests (e.g., on logout).
   * @param {string | null | undefined} [nextUserId]
   */
  function invalidateAll(nextUserId) {
    activeUserId = String(nextUserId || "");
    listReqSeq += 1;
    summaryReqSeq += 1;
    inFlightCursor = "";
    inFlightFirstPage = false;
  }

  /**
   * Invalidate any in-flight order list request (e.g., on `pickTab` before issuing the new tab query).
   */
  function invalidateList() {
    listReqSeq += 1;
    inFlightCursor = "";
    inFlightFirstPage = false;
  }

  /**
   * Attempt to start an order list request; returns `null` when a reach-bottom cursor is already in-flight.
   * @param {{userId?: string, stateFilter?: string, more?: boolean, cursor?: string}} options
   * @returns {ListLoadToken | null}
   */
  function beginListLoad(options) {
    const uid = String((options && options.userId) || "");
    if (!uid) return null;
    if (activeUserId !== uid) {
      syncActor(uid);
    }
    const stateFilter = String((options && options.stateFilter) || "");
    const more = Boolean(options && options.more);
    if (more) {
      const reqCursor = String((options && options.cursor) || "");
      if (!reqCursor || inFlightFirstPage || inFlightCursor) {
        return null;
      }
      listReqSeq += 1;
      inFlightCursor = reqCursor;
      return {
        seq: listReqSeq,
        userId: uid,
        stateFilter,
        more: true,
        cursor: reqCursor,
      };
    }
    listReqSeq += 1;
    inFlightCursor = "";
    inFlightFirstPage = true;
    return {
      seq: listReqSeq,
      userId: uid,
      stateFilter,
      more: false,
      cursor: "",
    };
  }

  /**
   * @param {ListLoadToken | null | undefined} token
   * @returns {boolean}
   */
  function isCurrentList(token) {
    return Boolean(
      token && token.seq === listReqSeq && token.userId === activeUserId,
    );
  }

  /**
   * Release in-flight locks for the completed current list token.
   * @param {ListLoadToken | null | undefined} token
   */
  function finishListLoad(token) {
    if (!isCurrentList(token)) return;
    if (token && token.more) {
      if (inFlightCursor === token.cursor) {
        inFlightCursor = "";
      }
    } else {
      inFlightFirstPage = false;
    }
  }

  /**
   * Start a new summary/badge request generation.
   * @param {string | null | undefined} userId
   * @returns {SummaryLoadToken | null}
   */
  function beginSummaryLoad(userId) {
    const uid = String(userId || "");
    if (!uid) return null;
    if (activeUserId !== uid) {
      syncActor(uid);
    }
    summaryReqSeq += 1;
    return {
      seq: summaryReqSeq,
      userId: uid,
    };
  }

  /**
   * @param {SummaryLoadToken | null | undefined} token
   * @returns {boolean}
   */
  function isCurrentSummary(token) {
    return Boolean(
      token && token.seq === summaryReqSeq && token.userId === activeUserId,
    );
  }

  /**
   * @returns {OrdersLoadGuardSnapshot}
   */
  function snapshot() {
    return {
      activeUserId,
      listReqSeq,
      summaryReqSeq,
      inFlightCursor,
      inFlightFirstPage,
    };
  }

  return {
    syncActor,
    invalidateAll,
    invalidateList,
    beginListLoad,
    isCurrentList,
    finishListLoad,
    beginSummaryLoad,
    isCurrentSummary,
    snapshot,
  };
}

module.exports = {
  BUYER_DASHBOARD_SUMMARY_PATH,
  DEFAULT_QUOTE_URL,
  APPOINTMENTS_QUOTE_URL,
  emptyOrdersHubPatch,
  mapBuyerDashboardToHubPatch,
  fetchBuyerOrdersHubSummary,
  appendUniqueOrders,
  createOrdersLoadGuard,
};
