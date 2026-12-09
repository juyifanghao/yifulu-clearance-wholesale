const {
  formatCartCheckoutDiffEntry,
  reconcileCheckoutSelectionsWithCart,
} = require("./checkoutCartSync");
const { isNegotiatedQuoteInvalidCode } = require("./clearanceValidity");
const {
  buildCheckoutPreviewPayload,
  persistContactDraft,
} = require("./checkoutContext");
const {
  CHECKOUT_SELECTIONS_KEY,
  clearCheckoutDraftStorage,
} = require("./checkoutTx");

function projectCheckoutPreviewPatch({
  q,
  payload,
  data,
  prevShown,
  preserveCartNotice,
  uiHelper,
  buildDisclosureView,
}) {
  const { money } = uiHelper;
  const pricingMap = {};
  for (const p of q.pricingBreakdown || []) {
    pricingMap[p.lineId] = p;
  }
  const thumbMap = {};
  for (const p of data.previewItems || []) {
    if (p.thumb) thumbMap[p.listingId] = p.thumb;
  }
  const lines = (q.lines || []).map((x) => {
    const p = pricingMap[x.lineId] || null;
    return Object.assign({}, x, {
      thumb: thumbMap[x.listingId] || thumbMap[x.lineId] || "",
      goodsText: money(x.goodsCents),
      unitPriceText: p ? money(p.unitPriceCents) : "",
      explain: p ? uiHelper.humanizeExplain(p.explanation || p.explain) : "",
    });
  });
  const qDelivery = q.delivery || payload.delivery;
  let priceDiffNotice = null;
  if (
    !preserveCartNotice &&
    prevShown &&
    (Number(q.goodsCents) !== Number(prevShown.goodsCents) ||
      Number(q.freightCents) !== Number(prevShown.freightCents) ||
      Number(q.totalCents) !== Number(prevShown.totalCents))
  ) {
    priceDiffNotice = {
      prevGoodsText: money(prevShown.goodsCents),
      prevFreightText: money(prevShown.freightCents),
      prevTotalText: money(prevShown.totalCents),
      nextGoodsText: money(q.goodsCents),
      nextFreightText: money(q.freightCents),
      nextTotalText: money(q.totalCents),
    };
  }
  const decoratedQuote = Object.assign({}, q, {
    delivery: qDelivery,
    goodsText: money(q.goodsCents),
    freightText: money(q.freightCents),
    totalText: money(q.totalCents),
    expiresText: uiHelper.timeText(q.expiresAt),
    deliveryText:
      qDelivery.method === "PICKUP"
        ? "门店自提"
        : uiHelper.label("delivery", qDelivery.method || data.method),
    lines,
  });
  const disclosureView = buildDisclosureView({
    sellerType: data.sellerType,
    shopLegalName: data.shopLegalName,
    shopName: data.shopName,
    fulfillmentModes: data.fulfillmentModes,
    method: qDelivery.method || data.method,
    quote: decoratedQuote,
    hasValidItems:
      (data.previewItems || []).length > 0 &&
      !data.listingUnavailable &&
      !data.contextLoadFailed,
  });
  const lineById = {};
  for (const ql of lines) {
    if (ql.listingId) lineById[ql.listingId] = ql;
    if (ql.lineId) lineById[ql.lineId] = ql;
  }
  const prevItems = data.previewItems || [];
  const activeIds = new Set((data.selections || []).map((s) => s.listingId));
  const filteredPrevItems = prevItems.filter((pi) =>
    activeIds.has(pi.listingId),
  );
  const syncedPreviewItems = filteredPrevItems.length
    ? filteredPrevItems.map((pi) => {
        const ql = lineById[pi.listingId];
        if (!ql) return pi;
        return Object.assign({}, pi, {
          quantity: ql.quantity,
          lineEstText: ql.goodsText,
          unitPriceText: ql.unitPriceText || "",
          explain: ql.explain || "",
        });
      })
    : lines.map((ql) => ({
        listingId: ql.listingId || ql.lineId,
        title: ql.title,
        thumb: ql.thumb || "",
        specSummary: "",
        quantity: ql.quantity,
        unit: "件",
        lineEstText: ql.goodsText,
        unitPriceText: ql.unitPriceText || "",
        explain: ql.explain || "",
        negotiated: false,
      }));
  const patch = {
    quote: decoratedQuote,
    previewItems: syncedPreviewItems,
    lastShownQuote: {
      id: q.id,
      goodsCents: q.goodsCents,
      freightCents: q.freightCents,
      totalCents: q.totalCents,
    },
    quoteDirty: false,
    priceDiffNotice,
    disclosureView,
  };
  if (!preserveCartNotice) {
    patch.cartChangeNotice = null;
  }
  return patch;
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
  if (typeof wx.showToast === "function") {
    wx.showToast({ title, icon: "none" });
  }
}

async function runCheckoutPreview(page, options, deps) {
  const { api, ui, buildDisclosureView, isListingUnavailableError } = deps;
  if (
    page._unloaded ||
    page._submitting ||
    page.data.listingUnavailable ||
    page.data.deliveryConflict ||
    page.data.contextLoadFailed
  ) {
    return false;
  }
  if (page._previewTimer && typeof clearTimeout === "function") {
    clearTimeout(page._previewTimer);
    page._previewTimer = null;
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
    persistContactDraft(api, page.data.receiver, page.data.phone, page.data.address);
    let q;
    try {
      q = await api.command("checkout.preview", payload);
    } catch (e) {
      if (page._unloaded || reqSeq !== page._previewSeq) return false;
      if (isListingUnavailableError(e)) {
        page.enterUnavailableState(e);
        return false;
      }
      if (e && e.code === "CART_CHANGED_REPREVIEW" && page.data.fromCart && syncAttempt < 2) {
        cartChanged = true;
        return false;
      }
      const hasQuotedSel = (page.data.selections || []).some((s) => Boolean(s && s.quotationId));
      if (hasQuotedSel && isNegotiatedQuoteInvalidCode(e && e.code)) {
        page.setData({ quote: null, negotiatedQuoteFailed: true });
      }
      throw e;
    }
    if (page._unloaded || reqSeq !== page._previewSeq) return false;
    if (page.data.negotiatedQuoteFailed) {
      page.setData({ negotiatedQuoteFailed: false });
    }
    const patch = projectCheckoutPreviewPatch({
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
      authState: e && e.loginRequired ? "LOGIN_REQUIRED" : e && e.forbidden ? "FORBIDDEN" : "",
    });
    return false;
  } finally {
    releaseActivePreview(page, reqSeq);
  }
  if (cartChanged && !page._unloaded && !page._submitting && reqSeq === page._previewSeq) {
    return page.syncCartAndRePreview(prevShown, syncAttempt, reqSeq);
  }
  return Boolean(applied);
}

async function runSyncCartAndRePreview(page, shownBefore, attempt, expectedSeq, deps) {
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
  const isStale = () => page._unloaded || page._submitting || syncSeq !== page._previewSeq;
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
        : { quote: null, error: (err && err.message) || "购物车已变更，请返回进货车重新核对" },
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
  if (page._unloaded || page._submitting || page._previewSeq !== expectedNestedSeq) {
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
  } else if (page.data.selections && page.data.selections.length && !page.data.listingUnavailable) {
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

module.exports = {
  projectCheckoutPreviewPatch,
  collectCartTitleMap,
  buildReconciledPreviewItems,
  buildCartChangeNotice,
  runCheckoutPreview,
  runSyncCartAndRePreview,
};
