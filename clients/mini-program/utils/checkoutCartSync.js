"use strict";

/** @module checkoutCartSync
 * Reconcile checkout selections against authoritative GET /api/cart snapshots.
 */

/**
 * @typedef {{ listingId: string, quantity: number, quotationId?: string }} CheckoutSelectionLike
 * @typedef {{ listingId: string, merchantId?: string, quantity: number, selected?: boolean | null }} CartItemLike
 * @typedef {{ listingId: string, title: string, kind: "REDUCED"|"INCREASED"|"REMOVED"|"UNSELECTED", prevQuantity: number, nextQuantity: number }} CartCheckoutDiffEntry
 */

module.exports = require("../generated/checkoutCartSync");
