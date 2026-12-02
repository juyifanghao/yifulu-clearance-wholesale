/** @module checkoutCartSync
 * Reconcile checkout selections against authoritative GET /api/cart snapshots.
 */

/**
 * @typedef {{ listingId: string, quantity: number, quotationId?: string }} CheckoutSelectionLike
 * @typedef {{ listingId: string, merchantId?: string, quantity: number, selected?: boolean | null }} CartItemLike
 * @typedef {{ listingId: string, title: string, kind: "REDUCED"|"INCREASED"|"REMOVED"|"UNSELECTED", prevQuantity: number, nextQuantity: number }} CartCheckoutDiffEntry
 */

/**
 * @param {CartCheckoutDiffEntry} entry
 * @returns {string}
 */
function formatCartCheckoutDiffEntry(entry) {
  if (!entry) return "";
  if (entry.kind === "REMOVED") {
    return entry.title + "（已移除）";
  }
  if (entry.kind === "UNSELECTED") {
    return entry.title + "（已取消勾选）";
  }
  return entry.title + "（" + entry.prevQuantity + " → " + entry.nextQuantity + "）";
}

/**
 * @param {CheckoutSelectionLike[]} prevSelections
 * @param {CartItemLike[]} cartItems
 * @param {Record<string, string>} [titleById]
 * @returns {{ nextSelections: CheckoutSelectionLike[], changes: CartCheckoutDiffEntry[], changed: boolean, empty: boolean, summaryText: string }}
 */
function reconcileCheckoutSelectionsWithCart(prevSelections, cartItems, titleById) {
  const byId = Object.create(null);
  for (const item of Array.isArray(cartItems) ? cartItems : []) {
    if (item && typeof item.listingId === "string" && item.listingId) {
      byId[item.listingId] = item;
    }
  }
  const titles = titleById && typeof titleById === "object" ? titleById : Object.create(null);
  /** @type {CheckoutSelectionLike[]} */
  const nextSelections = [];
  /** @type {CartCheckoutDiffEntry[]} */
  const changes = [];

  for (const sel of Array.isArray(prevSelections) ? prevSelections : []) {
    if (!sel || !sel.listingId) continue;
    const item = byId[sel.listingId];
    const title = (titles[sel.listingId] && String(titles[sel.listingId]).trim()) || "结算商品";
    if (!item || Number(item.quantity || 0) <= 0) {
      changes.push({
        listingId: sel.listingId,
        title,
        kind: "REMOVED",
        prevQuantity: Number(sel.quantity || 0),
        nextQuantity: 0,
      });
      continue;
    }
    if (item.selected === false) {
      changes.push({
        listingId: sel.listingId,
        title,
        kind: "UNSELECTED",
        prevQuantity: Number(sel.quantity || 0),
        nextQuantity: 0,
      });
      continue;
    }
    const nextQty = Number(item.quantity);
    nextSelections.push({
      listingId: sel.listingId,
      quantity: nextQty,
      quotationId: sel.quotationId || "",
    });
    if (nextQty < Number(sel.quantity || 0)) {
      changes.push({
        listingId: sel.listingId,
        title,
        kind: "REDUCED",
        prevQuantity: Number(sel.quantity || 0),
        nextQuantity: nextQty,
      });
    } else if (nextQty > Number(sel.quantity || 0)) {
      changes.push({
        listingId: sel.listingId,
        title,
        kind: "INCREASED",
        prevQuantity: Number(sel.quantity || 0),
        nextQuantity: nextQty,
      });
    }
  }

  const empty = nextSelections.length === 0;
  let summaryText;
  if (empty) {
    const allUnselected =
      changes.length > 0 && changes.every((c) => c.kind === "UNSELECTED");
    const allRemoved =
      changes.length > 0 && changes.every((c) => c.kind === "REMOVED");
    summaryText = allUnselected
      ? "购物车已变更，原待结算商品已取消勾选，已返回进货单"
      : allRemoved
        ? "购物车已变更，原待结算商品已从进货单移除，已返回进货单"
        : "购物车已变更，原待结算商品已移除或取消勾选，已返回进货单";
  } else {
    summaryText = "购物车已变更，已按最新进货单刷新商品明细与应付金额，请核对后再次提交";
  }

  return {
    nextSelections,
    changes,
    changed: changes.length > 0,
    empty,
    summaryText,
  };
}

module.exports = {
  formatCartCheckoutDiffEntry,
  reconcileCheckoutSelectionsWithCart,
};
