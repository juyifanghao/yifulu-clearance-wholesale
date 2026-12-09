const {
  ORDER_PLACE_COMMAND,
  PENDING_TX_MESSAGES,
  createOrderPlaceTxKey,
  buildOrderPlaceTxHandleInput,
  decidePendingReceiptOutcome,
  decideRetryPendingFailure,
  decideSubmitOrderFailure,
  removePendingTxHandle,
  clearCheckoutDraftStorage,
} = require("./checkoutTx");

async function runVerifyPendingOrder(page, deps) {
  const { api, ui } = deps;
  const pending = page.data.pendingTx || page.syncPendingTx();
  const s = api && typeof api.session === "function" ? api.session() : null;
  if (
    page._unloaded ||
    !pending ||
    !s ||
    !s.userId ||
    page.data.verifyingPending ||
    !api ||
    typeof api.queryCommandReceipt !== "function"
  ) {
    return;
  }
  page.setData({ verifyingPending: true, error: "" });
  try {
    const receipt = await api.queryCommandReceipt(
      ORDER_PLACE_COMMAND,
      pending.key,
      pending.quoteId,
    );
    const decision = decidePendingReceiptOutcome(receipt);
    if (decision.removeHandle) {
      removePendingTxHandle(api, s.userId, pending.key);
    }
    if (decision.clearCheckoutStorage) {
      clearCheckoutDraftStorage();
    }
    if (page._unloaded) {
      return;
    }
    page.setData(decision.patch);
    if (decision.navigateUrl) {
      ui.go(
        decision.navigateUrl,
        decision.redirect ? { redirect: true } : undefined,
      );
    }
  } catch (e) {
    if (page._unloaded) {
      return;
    }
    page.setData({
      error: (e && e.message) || PENDING_TX_MESSAGES.VERIFY_FAILED_FALLBACK,
    });
  } finally {
    if (!page._unloaded) {
      page.setData({ verifyingPending: false });
    }
  }
}

async function runRetryPendingOrder(page, deps) {
  const { api, ui, run } = deps;
  const pending = page.data.pendingTx;
  const s = api && typeof api.session === "function" ? api.session() : null;
  if (
    page._unloaded ||
    page._submitting ||
    !pending ||
    !pending.quoteId ||
    !s ||
    !s.userId ||
    page.data.busy
  ) {
    return;
  }
  page._submitting = true;
  try {
    await run(page, async () => {
      try {
        const result = await api.command(
          "order.place",
          { checkoutQuoteId: pending.quoteId },
          "place." + pending.quoteId,
          pending.key,
        );
        removePendingTxHandle(api, s.userId, pending.key);
        clearCheckoutDraftStorage();
        if (page._unloaded) {
          return;
        }
        page.setData({
          pendingTx: null,
          canReplayPending: false,
          priceDiffNotice: null,
          cartChangeNotice: null,
        });
        ui.go("/pages/order/index?id=" + encodeURIComponent(result.id), {
          redirect: true,
        });
      } catch (e) {
        const decision = decideRetryPendingFailure(api, e);
        if (decision.removeHandle) {
          removePendingTxHandle(api, s.userId, pending.key);
        }
        if (page._unloaded) {
          return;
        }
        page.setData(decision.patch);
        if (decision.enterUnavailable) {
          page.enterUnavailableState(e);
          return;
        }
        throw e;
      }
    });
  } finally {
    page._submitting = false;
  }
}

async function runCheckoutSubmit(page, deps) {
  const { api, ui, run } = deps;
  if (
    page._unloaded ||
    page._submitting ||
    page.data.busy ||
    page.data.listingUnavailable ||
    page.data.deliveryConflict ||
    page.data.contextLoading ||
    page.data.contextLoadFailed ||
    page.data.detailLoadError
  ) {
    return;
  }
  const blocking = page.data.pendingTx || page.syncPendingTx();
  if (blocking) {
    page.setData({
      error: PENDING_TX_MESSAGES.BLOCKING_SUBMIT,
    });
    return;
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
    const blockingAfter = page.data.pendingTx || page.syncPendingTx();
    if (blockingAfter) {
      page.setData({ error: PENDING_TX_MESSAGES.BLOCKING_SUBMIT });
      return;
    }
  }
  const shownBeforePlace = page.data.lastShownQuote || {
    id: page.data.quote.id,
    goodsCents: Number(page.data.quote.goodsCents || 0),
    freightCents: Number(page.data.quote.freightCents || 0),
    totalCents: Number(page.data.quote.totalCents || 0),
  };
  const s = api && typeof api.session === "function" ? api.session() : null;
  const txKey = createOrderPlaceTxKey(api);
  let savedHandle = null;
  if (s && s.userId && api && typeof api.saveTxHandle === "function") {
    savedHandle = api.saveTxHandle(
      buildOrderPlaceTxHandleInput({
        userId: s.userId,
        txKey,
        quote: page.data.quote,
        fromCart: Boolean(page.data.fromCart),
      }),
    );
  }
  let staleQuote = false;
  let cartChanged = false;
  page._submitting = true;
  try {
    await run(page, async () => {
      try {
        const result = await api.command(
          "order.place",
          { checkoutQuoteId: page.data.quote.id },
          "place." + page.data.quote.id,
          txKey,
        );
        removePendingTxHandle(api, s && s.userId, txKey);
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
          pendingTx: null,
          canReplayPending: false,
        });
        ui.go("/pages/order/index?id=" + encodeURIComponent(result.id), {
          redirect: true,
        });
      } catch (e) {
        const decision = decideSubmitOrderFailure({
          apiClient: api,
          err: e,
          fromCart: Boolean(page.data.fromCart),
          hasSelections: Boolean(
            page.data.selections && page.data.selections.length,
          ),
          savedHandle,
        });
        if (decision.removeHandle) {
          removePendingTxHandle(api, s && s.userId, txKey);
        }
        if (page._unloaded) {
          return;
        }
        if (decision.patch) {
          page.setData(decision.patch);
        }
        if (decision.recovery === "UNAVAILABLE") {
          page.enterUnavailableState(e);
          return;
        }
        if (decision.recovery === "SYNC_CART") {
          cartChanged = true;
          return;
        }
        if (decision.recovery === "REPREVIEW") {
          staleQuote = true;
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
  if (cartChanged && !page._unloaded) {
    await page.syncCartAndRePreview(shownBeforePlace, 0);
    return;
  }
  if (staleQuote && !page._unloaded) {
    page.setData({ quote: null, lastShownQuote: shownBeforePlace });
    const refreshed = await page.preview();
    if (
      refreshed &&
      !page._unloaded &&
      page.data.quote &&
      !page.data.error &&
      !page.data.cartChangeNotice &&
      typeof wx.showToast === "function"
    ) {
      wx.showToast({
        title: page.data.priceDiffNotice
          ? "价格已变动，请确认后提交"
          : "价格已刷新，请确认提交",
        icon: "none",
      });
    }
  }
}

module.exports = {
  runVerifyPendingOrder,
  runRetryPendingOrder,
  runCheckoutSubmit,
};
