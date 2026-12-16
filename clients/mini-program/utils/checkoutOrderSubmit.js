const {
  formatCartCheckoutDiffEntry,
  reconcileCheckoutSelectionsWithCart,
} = require("./checkoutCartSync");
const { isNegotiatedQuoteInvalidCode } = require("./clearanceValidity");
const { isListingUnavailableError } = require("./listingAvailability");
const {
  CHECKOUT_SELECTIONS_KEY,
  clearCheckoutDraftStorage,
  isValidContactPhone,
  isPickupSelectionBlocked,
  resolvePickupBlockedMessage,
  buildCheckoutPreviewPayload,
  buildPlaceOrderPayload,
  persistContactDraft,
  projectServerPreviewPatch,
} = require("./checkoutContext");
const {
  PENDING_ORDER_CONFIRM_MESSAGE,
  generateTxKey,
  classifyCommandOutcome,
  resolveSessionUserId,
  computeOrderPlaceFingerprint,
  saveOrderPlaceHandle,
  readOrderPlaceHandle,
  removeOrderPlaceHandle,
  reconcilePendingOrderPlace,
} = require("./txRecovery");

const DUPLICATE_PENDING_ORDER_MESSAGE =
  "您已有一笔相同商品与金额的待付款订单，请勿重复提交，请前往「我的订单」继续支付";

function fnv1aHex(input) {
  let h = 0x811c9dc5;
  const text = String(input == null ? "" : input);
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function collectCartTitleMap(previewItems, latestCart) {
  const titleById = Object.create(null);
  for (const pi of previewItems || []) {
    if (pi && pi.listingId && pi.title) titleById[pi.listingId] = pi.title;
  }
  for (const g of (latestCart && latestCart.merchantGroups) || []) {
    for (const line of (g && g.lines) || []) {
      if (line && line.listingId && line.title) {
        titleById[line.listingId] = line.title;
      }
    }
  }
  return titleById;
}

function buildReconciledPreviewItems(previewItems, nextSelections) {
  const nextQtyById = Object.create(null);
  for (const s of nextSelections || []) {
    nextQtyById[s.listingId] = s.quantity;
  }
  return (previewItems || [])
    .filter((pi) =>
      Object.prototype.hasOwnProperty.call(nextQtyById, pi.listingId),
    )
    .map((pi) =>
      Object.assign({}, pi, {
        quantity: nextQtyById[pi.listingId],
      }),
    );
}

function buildCartChangeNotice({
  reconciled,
  shownBefore,
  refreshedQuote,
  formatMoney,
}) {
  const changeText = reconciled.changes
    .map(formatCartCheckoutDiffEntry)
    .filter(Boolean)
    .join("；");
  if (refreshedQuote) {
    return {
      summaryText: reconciled.summaryText,
      changeText,
      prevGoodsText: shownBefore ? formatMoney(shownBefore.goodsCents) : "",
      prevFreightText: shownBefore ? formatMoney(shownBefore.freightCents) : "",
      prevTotalText: shownBefore ? formatMoney(shownBefore.totalCents) : "",
      nextGoodsText: formatMoney(refreshedQuote.goodsCents),
      nextFreightText: formatMoney(refreshedQuote.freightCents),
      nextTotalText: formatMoney(refreshedQuote.totalCents),
      hasAmountDiff: Boolean(shownBefore),
    };
  }
  return {
    summaryText:
      "购物车已变更，当前待结算商品暂不满足下单条件，请返回进货车调整",
    changeText,
    hasAmountDiff: false,
  };
}

function releaseActivePreview(page, seq, extraPatch) {
  if (page._unloaded || page._activePreviewSeq !== seq) return;
  page._activePreviewSeq = 0;
  page.setData(Object.assign({ busy: false }, extraPatch || {}));
}

function showNoticeToast(title) {
  if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
    wx.showToast({ title, icon: "none" });
  }
}

/**
 * Notify buyer clearly when server rejects `order.place` due to `PRICE_CHANGED`,
 * `CHECKOUT_CHANGED_REPREVIEW`, or `CHECKOUT_QUOTE_EXPIRED` and the latest authoritative
 * `checkout.preview` has been refreshed.
 * @param {{ prevTotalText?: string, nextTotalText: string, isPriceChanged: boolean, isCheckoutChanged?: boolean }} params
 */
function notifyPriceChangedModal(params) {
  const { prevTotalText, nextTotalText, isPriceChanged, isCheckoutChanged } =
    params;
  const changed = Boolean(prevTotalText && prevTotalText !== nextTotalText);
  if (isCheckoutChanged) {
    const title = "商品信息已更新";
    const content = changed
      ? `商品披露或交易条件已更新，请核对最新内容后重新提交（应付金额已由 ¥${prevTotalText} 更新为 ¥${nextTotalText}）。`
      : `商品披露或交易条件已更新，请核对最新内容后重新提交（当前应付金额 ¥${nextTotalText}）。`;
    if (typeof wx !== "undefined" && typeof wx.showModal === "function") {
      wx.showModal({
        title,
        content,
        showCancel: false,
        confirmText: "我知道了",
      });
      return;
    }
    showNoticeToast("商品披露或交易条件已更新，请核对最新内容后重新提交");
    return;
  }
  const title = isPriceChanged ? "商品价格已变动" : "结算金额已刷新";
  const content = changed
    ? `应付金额已由 ¥${prevTotalText} 更新为 ¥${nextTotalText}，请核对最新价格后重新点击提交订单。`
    : `已为您刷新最新服务端试算金额（¥${nextTotalText}），请确认无误后重新提交订单。`;
  if (typeof wx !== "undefined" && typeof wx.showModal === "function") {
    wx.showModal({
      title,
      content,
      showCancel: false,
      confirmText: "我知道了",
    });
    return;
  }
  showNoticeToast(
    changed
      ? `价格已更新为 ¥${nextTotalText}，请确认后提交`
      : "价格已刷新，请确认后提交",
  );
}

/**
 * Decide recovery path after `order.place` fails with `REJECTED`.
 * Priority: listing unavailable -> DUPLICATE_PENDING_ORDER -> CART_CHANGED_REPREVIEW(fromCart) -> PRICE_CHANGED -> CHECKOUT_CHANGED_REPREVIEW -> CHECKOUT_QUOTE_EXPIRED -> rethrow.
 * @param {{ err: any, fromCart: boolean, hasSelections: boolean }} params
 * @returns {{
 *   outcome: "LISTING_UNAVAILABLE" | "DUPLICATE_PENDING_ORDER" | "CART_CHANGED" | "PRICE_CHANGED" | "CHECKOUT_CHANGED" | "STALE_QUOTE" | "REJECTED",
 *   recovery: "UNAVAILABLE" | "DUPLICATE_PENDING_ORDER" | "SYNC_CART" | "REPREVIEW_PRICE_CHANGED" | "REPREVIEW_CHECKOUT_CHANGED" | "REPREVIEW" | "NONE",
 *   rethrow: boolean,
 * }}
 */
function decideSubmitOrderFailure(params) {
  const { err, fromCart, hasSelections } = params;
  if (isListingUnavailableError(err)) {
    return {
      outcome: "LISTING_UNAVAILABLE",
      recovery: "UNAVAILABLE",
      rethrow: false,
    };
  }
  if (err && err.code === "DUPLICATE_PENDING_ORDER") {
    return {
      outcome: "DUPLICATE_PENDING_ORDER",
      recovery: "DUPLICATE_PENDING_ORDER",
      rethrow: false,
    };
  }
  if (err && err.code === "CART_CHANGED_REPREVIEW" && fromCart) {
    return {
      outcome: "CART_CHANGED",
      recovery: "SYNC_CART",
      rethrow: false,
    };
  }
  if (err && err.code === "PRICE_CHANGED" && hasSelections) {
    return {
      outcome: "PRICE_CHANGED",
      recovery: "REPREVIEW_PRICE_CHANGED",
      rethrow: false,
    };
  }
  if (err && err.code === "CHECKOUT_CHANGED_REPREVIEW" && hasSelections) {
    return {
      outcome: "CHECKOUT_CHANGED",
      recovery: "REPREVIEW_CHECKOUT_CHANGED",
      rethrow: false,
    };
  }
  if (err && err.code === "CHECKOUT_QUOTE_EXPIRED" && hasSelections) {
    return {
      outcome: "STALE_QUOTE",
      recovery: "REPREVIEW",
      rethrow: false,
    };
  }
  return {
    outcome: "REJECTED",
    recovery: "NONE",
    rethrow: true,
  };
}

async function runCheckoutPreview(page, options, deps) {
  const { api, ui, buildDisclosureView } = deps;
  if (
    page._unloaded ||
    page._submitting ||
    page.data.listingUnavailable ||
    (page.data.deliveryConflict && !page.data.pickupBlocked) ||
    page.data.contextLoadFailed
  ) {
    return false;
  }
  if (page._previewTimer && typeof clearTimeout === "function") {
    clearTimeout(page._previewTimer);
    page._previewTimer = null;
  }
  if (page.data.pickupBlocked || isPickupSelectionBlocked(page.data)) {
    page.setData({
      error: resolvePickupBlockedMessage(page.data),
      errorRef: "",
      authState: "",
    });
    return false;
  }
  if (!isValidContactPhone(page.data.phone)) {
    page.setData({
      error: "请填写有效的联系手机或固话号码（至少 7 位数字）",
      errorRef: "",
      authState: "",
    });
    return false;
  }
  const opts = options && typeof options === "object" ? options : {};
  const preserveCartNotice = Boolean(opts.preserveCartNotice);
  const syncAttempt = Number(opts.syncAttempt || 0);
  const prevShown = page.data.lastShownQuote;
  const reqSeq = (page._previewSeq || 0) + 1;
  page._previewSeq = reqSeq;
  page._activePreviewSeq = reqSeq;
  let cartChanged = false;
  page.setData({ busy: true, error: "", errorRef: "", authState: "" });
  const executeAttempt = async () => {
    const payload = buildCheckoutPreviewPayload(page.data);
    persistContactDraft(
      api,
      page.data.receiver,
      page.data.phone,
      page.data.address,
    );
    let q;
    try {
      q = await api.command("checkout.preview", payload);
    } catch (e) {
      if (page._unloaded || reqSeq !== page._previewSeq) return false;
      if (isListingUnavailableError(e)) {
        page.enterUnavailableState(e);
        return false;
      }
      if (
        e &&
        e.code === "CART_CHANGED_REPREVIEW" &&
        page.data.fromCart &&
        syncAttempt < 2
      ) {
        cartChanged = true;
        return false;
      }
      const hasQuotedSel = (page.data.selections || []).some((s) =>
        Boolean(s && s.quotationId),
      );
      if (hasQuotedSel && isNegotiatedQuoteInvalidCode(e && e.code)) {
        page.setData({ quote: null, negotiatedQuoteFailed: true });
      }
      throw e;
    }
    if (page._unloaded || reqSeq !== page._previewSeq) return false;
    if (page.data.negotiatedQuoteFailed) {
      page.setData({ negotiatedQuoteFailed: false });
    }
    const patch = projectServerPreviewPatch({
      q,
      payload,
      data: page.data,
      prevShown,
      preserveCartNotice,
      uiHelper: ui,
      buildDisclosureView,
    });
    page.setData(patch);
    return true;
  };
  let applied = false;
  try {
    applied = await executeAttempt();
  } catch (e) {
    if (page._unloaded || reqSeq !== page._previewSeq) return false;
    page.setData({
      error: (e && (e.message || e.errMsg)) || "操作失败",
      errorRef: (e && e.ref) || "",
      authState:
        e && e.loginRequired
          ? "LOGIN_REQUIRED"
          : e && e.forbidden
            ? "FORBIDDEN"
            : "",
    });
    return false;
  } finally {
    releaseActivePreview(page, reqSeq);
  }
  if (
    cartChanged &&
    !page._unloaded &&
    !page._submitting &&
    reqSeq === page._previewSeq
  ) {
    return page.syncCartAndRePreview(prevShown, syncAttempt, reqSeq);
  }
  return Boolean(applied);
}

async function runSyncCartAndRePreview(
  page,
  shownBefore,
  attempt,
  expectedSeq,
  deps,
) {
  const { api, ui } = deps;
  const syncAttempt = Number(attempt || 0);
  if (page._unloaded || page._submitting) return false;
  let syncSeq;
  if (typeof expectedSeq === "number") {
    if (expectedSeq !== page._previewSeq) return false;
    syncSeq = expectedSeq;
  } else {
    syncSeq = (page._previewSeq || 0) + 1;
    page._previewSeq = syncSeq;
  }
  const isStale = () =>
    page._unloaded || page._submitting || syncSeq !== page._previewSeq;
  if (!api || typeof api.request !== "function") {
    page.setData({ quote: null, error: "购物车已变更，请返回进货车重新核对" });
    return false;
  }
  page._activePreviewSeq = syncSeq;
  page.setData({ busy: true, error: "" });
  let latestCart;
  try {
    latestCart = await api.request("/api/cart");
  } catch (err) {
    releaseActivePreview(
      page,
      syncSeq,
      isStale()
        ? null
        : {
            quote: null,
            error: (err && err.message) || "购物车已变更，请返回进货车重新核对",
          },
    );
    return false;
  }
  if (isStale()) {
    releaseActivePreview(page, syncSeq);
    return false;
  }
  if (latestCart && typeof ui.syncCartBadge === "function") {
    ui.syncCartBadge(latestCart);
  }
  const titleById = collectCartTitleMap(page.data.previewItems, latestCart);
  const reconciled = reconcileCheckoutSelectionsWithCart(
    page.data.selections || [],
    (latestCart && latestCart.items) || [],
    titleById,
  );
  if (reconciled.empty) {
    clearCheckoutDraftStorage();
    if (page._activePreviewSeq === syncSeq) page._activePreviewSeq = 0;
    page.setData({
      busy: false,
      selections: [],
      previewItems: [],
      quote: null,
      lastShownQuote: null,
      priceDiffNotice: null,
      cartChangeNotice: null,
      error: "",
    });
    showNoticeToast("购物车已变更，已返回进货单");
    page.backCart();
    return false;
  }
  wx.setStorageSync(CHECKOUT_SELECTIONS_KEY, reconciled.nextSelections);
  const nextPreviewItems = buildReconciledPreviewItems(
    page.data.previewItems,
    reconciled.nextSelections,
  );
  if (page._activePreviewSeq === syncSeq) page._activePreviewSeq = 0;
  page.setData({
    busy: false,
    selections: reconciled.nextSelections,
    previewItems: nextPreviewItems,
    quote: null,
    lastShownQuote: shownBefore || page.data.lastShownQuote,
    priceDiffNotice: null,
    error: "",
  });
  const expectedNestedSeq = syncSeq + 1;
  const repreviewApplied = await page.preview({
    preserveCartNotice: true,
    syncAttempt: syncAttempt + 1,
  });
  if (
    page._unloaded ||
    page._submitting ||
    page._previewSeq !== expectedNestedSeq
  ) {
    return false;
  }
  const refreshedQuote = page.data.quote;
  if (repreviewApplied && refreshedQuote && !page.data.error) {
    page.setData({
      cartChangeNotice: buildCartChangeNotice({
        reconciled,
        shownBefore,
        refreshedQuote,
        formatMoney: ui.money,
      }),
    });
    showNoticeToast("购物车已变更，请核对后提交");
  } else if (
    page.data.selections &&
    page.data.selections.length &&
    !page.data.listingUnavailable
  ) {
    page.setData({
      cartChangeNotice: buildCartChangeNotice({
        reconciled,
        shownBefore: null,
        refreshedQuote: null,
        formatMoney: ui.money,
      }),
    });
  }
  return false;
}

async function runCheckoutSubmit(page, deps) {
  const { api, ui, run } = deps;
  if (
    page._unloaded ||
    page._submitting ||
    page.data.busy ||
    page.data.listingUnavailable ||
    (page.data.deliveryConflict && !page.data.pickupBlocked) ||
    page.data.contextLoading ||
    page.data.contextLoadFailed ||
    page.data.detailLoadError
  ) {
    return;
  }
  if (page.data.pickupBlocked || isPickupSelectionBlocked(page.data)) {
    page.setData({
      error: resolvePickupBlockedMessage(page.data),
      errorRef: "",
      authState: "",
    });
    return;
  }
  if (page._reconcilePromise) {
    try {
      const inflight = await page._reconcilePromise;
      if (page._unloaded || (inflight && inflight.outcome === "COMMITTED")) {
        return;
      }
    } catch (ignored) {}
  }
  const initialUserId = resolveSessionUserId(api);
  if (!page.data.quote && initialUserId && readOrderPlaceHandle(initialUserId)) {
    let stopAfterReconcile = false;
    page._submitting = true;
    try {
      await run(page, async () => {
        const recon = await reconcilePendingOrderPlace(api, initialUserId, {
          ui,
          clearOnNotFound: true,
          onClearDraft: clearCheckoutDraftStorage,
          shouldNavigate: () => !page._unloaded,
          onCommitted: () => {
            if (!page._unloaded) {
              page.setData({ priceDiffNotice: null, cartChangeNotice: null });
            }
          },
        });
        if (recon.outcome === "COMMITTED") {
          stopAfterReconcile = true;
          return;
        }
        if (recon.outcome === "UNKNOWN") {
          stopAfterReconcile = true;
          if (
            recon.error &&
            (recon.error.loginRequired ||
              recon.error.status === 401 ||
              recon.error.code === "LOGIN_REQUIRED" ||
              recon.error.code === "UNAUTHORIZED")
          ) {
            throw recon.error;
          }
          showNoticeToast(PENDING_ORDER_CONFIRM_MESSAGE);
          throw new Error(PENDING_ORDER_CONFIRM_MESSAGE);
        }
      });
    } finally {
      page._submitting = false;
    }
    if (stopAfterReconcile || page._unloaded) {
      return;
    }
  }
  if (!page.data.quote) {
    if (
      !page.data.selections ||
      !page.data.selections.length ||
      !page.data.previewItems ||
      !page.data.previewItems.length
    ) {
      return;
    }
    await page.preview();
    return;
  }
  if (page.data.quoteDirty) {
    const applied = await page.preview();
    if (
      !applied ||
      page._unloaded ||
      page._submitting ||
      page.data.busy ||
      page.data.quoteDirty ||
      page.data.error ||
      !page.data.quote ||
      page.data.priceDiffNotice ||
      page.data.cartChangeNotice
    ) {
      return;
    }
  }
  const activeQuote = page.data.quote;
  if (activeQuote && activeQuote.requiresDisclosureAck && !page.data.disclosureAcknowledged) {
    page.setData({
      error: "请先阅读并勾选确认清仓商品成色、瑕疵及交接售后披露条款后再提交订单",
      errorRef: "",
      authState: "",
    });
    return;
  }
  const shownBeforePlace = page.data.lastShownQuote || {
    id: activeQuote.id || "",
    goodsCents: Number(activeQuote.goodsCents || 0),
    freightCents: Number(activeQuote.freightCents || 0),
    totalCents: Number(activeQuote.totalCents || 0),
  };
  /** @type {any} */
  let placePayload;
  try {
    placePayload = buildPlaceOrderPayload(
      activeQuote,
      page.data.selections,
      Boolean(page.data.fromCart),
      {
        purchasePurpose: page.data.purchasePurpose || "ENTERPRISE_PROCUREMENT",
        disclosureAcknowledged: activeQuote.requiresDisclosureAck
          ? Boolean(page.data.disclosureAcknowledged)
          : page.data.disclosureAcknowledged
            ? true
            : null,
      },
    );
  } catch (err) {
    page.setData({
      error: (err && err.message) || "试算金额异常，请刷新价格后重试",
      errorRef: "",
    });
    return;
  }
  if (
    activeQuote &&
    typeof activeQuote.id === "string" &&
    activeQuote.id.trim()
  ) {
    placePayload.expectedPreviewId = activeQuote.id.trim();
  }
  const deliveryPhone =
    placePayload && placePayload.delivery ? placePayload.delivery.phone : "";
  if (!isValidContactPhone(deliveryPhone)) {
    page.setData({
      error: "请填写有效的联系手机或固话号码（至少 7 位数字）",
      errorRef: "",
      authState: "",
    });
    return;
  }
  const placeDelivery =
    placePayload && placePayload.delivery ? placePayload.delivery : null;
  if (
    placeDelivery &&
    placeDelivery.method === "PICKUP" &&
    (page.data.pickupBlocked ||
      page.data.pickupUnavailable ||
      page.data.allowPickup === false ||
      (!placeDelivery.pickupPointId &&
        (page.data.shopHasActivePickupPoints ||
          page.data.hasPickupWhitelist ||
          page.data.isTakeAllClearance ||
          page.data.pickupPointsRestricted ||
          (Array.isArray(page.data.pickupPoints) &&
            page.data.pickupPoints.length > 0))))
  ) {
    page.setData({
      error: resolvePickupBlockedMessage(page.data),
      errorRef: "",
      authState: "",
    });
    return;
  }
  let repreviewMode = "";
  let cartChanged = false;
  let duplicatePending = false;
  let duplicatePendingRef = "";
  page._submitting = true;
  try {
    await run(page, async () => {
      const userId = resolveSessionUserId(api);
      const payloadFingerprint = computeOrderPlaceFingerprint(placePayload);
      let idemKey = "";
      let handleCreatedAt = Date.now();
      if (userId && readOrderPlaceHandle(userId)) {
        const recon = await reconcilePendingOrderPlace(api, userId, {
          ui,
          currentPayloadFingerprint: payloadFingerprint,
          onClearDraft: clearCheckoutDraftStorage,
          shouldNavigate: () => !page._unloaded,
          onCommitted: () => {
            if (!page._unloaded) {
              page.setData({
                priceDiffNotice: null,
                cartChangeNotice: null,
              });
            }
          },
        });
        if (recon.outcome === "COMMITTED") {
          return;
        }
        if (recon.outcome === "UNKNOWN") {
          if (
            recon.error &&
            (recon.error.loginRequired ||
              recon.error.status === 401 ||
              recon.error.code === "LOGIN_REQUIRED" ||
              recon.error.code === "UNAUTHORIZED")
          ) {
            throw recon.error;
          }
          showNoticeToast(PENDING_ORDER_CONFIRM_MESSAGE);
          throw new Error(PENDING_ORDER_CONFIRM_MESSAGE);
        }
        if (recon.outcome === "NOT_FOUND" && recon.reusableKey) {
          idemKey = recon.reusableKey;
          if (recon.handle && typeof recon.handle.createdAt === "number") {
            handleCreatedAt = recon.handle.createdAt;
          }
        }
      }
      if (!idemKey) {
        const expectedPreviewId =
          placePayload && typeof placePayload.expectedPreviewId === "string"
            ? placePayload.expectedPreviewId.trim()
            : "";
        if (userId && expectedPreviewId) {
          idemKey = "ord_" + fnv1aHex(userId + ":" + expectedPreviewId);
        } else {
          idemKey =
            api && typeof api.uid === "function" ? api.uid() : generateTxKey();
        }
      }
      if (userId) {
        saveOrderPlaceHandle({
          userId,
          command: "order.place",
          key: idemKey,
          quoteId: placePayload.expectedPreviewId || "",
          payloadFingerprint,
          fromCart: Boolean(page.data.fromCart),
          expectedTotalCents: placePayload.expectedTotalCents,
          createdAt: handleCreatedAt,
        });
      }
      try {
        const result = await api.command(
          "order.place",
          placePayload,
          "place",
          idemKey,
        );
        if (userId) {
          removeOrderPlaceHandle(userId, idemKey);
        }
        const placedFromCart = Boolean(page.data.fromCart);
        clearCheckoutDraftStorage();
        if (placedFromCart && api && typeof api.request === "function") {
          Promise.resolve()
            .then(() => api.request("/api/cart"))
            .then((c) => {
              if (c) ui.syncCartBadge(c);
            })
            .catch(() => {});
        }
        if (page._unloaded) {
          return;
        }
        page.setData({
          priceDiffNotice: null,
          cartChangeNotice: null,
        });
        ui.go("/pages/order/index?id=" + encodeURIComponent(result.id), {
          redirect: true,
        });
      } catch (e) {
        const txOutcome =
          api && typeof api.classifyCommandOutcome === "function"
            ? api.classifyCommandOutcome(e)
            : classifyCommandOutcome(e);
        if (txOutcome === "REJECTED" || (e && e.code === "DUPLICATE_PENDING_ORDER")) {
          if (userId) {
            removeOrderPlaceHandle(userId, idemKey);
          }
        } else {
          throw e;
        }
        const decision = decideSubmitOrderFailure({
          err: e,
          fromCart: Boolean(page.data.fromCart),
          hasSelections: Boolean(
            page.data.selections && page.data.selections.length,
          ),
        });
        if (page._unloaded) {
          return;
        }
        if (decision.recovery === "UNAVAILABLE") {
          page.enterUnavailableState(e);
          return;
        }
        if (decision.recovery === "DUPLICATE_PENDING_ORDER") {
          duplicatePending = true;
          duplicatePendingRef = (e && e.ref) || "";
          return;
        }
        if (decision.recovery === "SYNC_CART") {
          cartChanged = true;
          return;
        }
        if (
          decision.recovery === "REPREVIEW_PRICE_CHANGED" ||
          decision.recovery === "REPREVIEW_CHECKOUT_CHANGED" ||
          decision.recovery === "REPREVIEW"
        ) {
          repreviewMode = decision.recovery;
          return;
        }
        if (decision.rethrow) {
          throw e;
        }
      }
    });
  } finally {
    page._submitting = false;
  }
  if (duplicatePending && !page._unloaded) {
    page.setData({
      error: DUPLICATE_PENDING_ORDER_MESSAGE,
      errorRef: duplicatePendingRef,
      authState: "",
    });
    if (typeof wx !== "undefined" && typeof wx.showModal === "function") {
      wx.showModal({
        title: "存在待付款订单",
        content: DUPLICATE_PENDING_ORDER_MESSAGE,
        confirmText: "去我的订单",
        cancelText: "留在此页",
        success: (res) => {
          if (res && res.confirm && ui && typeof ui.go === "function") {
            ui.go("/pages/orders/index");
          }
        },
      });
    } else {
      showNoticeToast(DUPLICATE_PENDING_ORDER_MESSAGE);
    }
    return;
  }
  if (cartChanged && !page._unloaded) {
    await page.syncCartAndRePreview(shownBeforePlace, 0);
    return;
  }
  if (repreviewMode && !page._unloaded) {
    page.setData({ quote: null, lastShownQuote: shownBeforePlace });
    const refreshed = await page.preview();
    if (
      refreshed &&
      !page._unloaded &&
      page.data.quote &&
      !page.data.error &&
      !page.data.cartChangeNotice
    ) {
      const prevTotalText = ui.money(shownBeforePlace.totalCents);
      const nextTotalText =
        page.data.quote.totalText || ui.money(page.data.quote.totalCents);
      notifyPriceChangedModal({
        prevTotalText,
        nextTotalText,
        isPriceChanged: repreviewMode === "REPREVIEW_PRICE_CHANGED",
        isCheckoutChanged: repreviewMode === "REPREVIEW_CHECKOUT_CHANGED",
      });
    }
  }
}

module.exports = {
  collectCartTitleMap,
  buildReconciledPreviewItems,
  buildCartChangeNotice,
  notifyPriceChangedModal,
  decideSubmitOrderFailure,
  runCheckoutPreview,
  runSyncCartAndRePreview,
  runCheckoutSubmit,
};
