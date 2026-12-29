"use strict";

/**
 * @typedef {"REFUND_ONLY" | "RETURN_REFUND"} AfterSalesType
 * @typedef {Record<string, number>} Quantities
 * @typedef {{
 *   wholeRemaining: number, received: number, postReceiptAvailable: number,
 *   postReceiptOccupied: number, unshippedAvailable: number, inTransitByShipment: Quantities,
 *   preReceiptAutoAvailable: number, requiresPoolSelection: boolean,
 *   requiresShipmentSelection: boolean, blockedCode: string
 * }} AfterSalesLinePool
 * @typedef {{ orderId: string, lines: Record<string, AfterSalesLinePool> }} AfterSalesPoolsSnapshot
 * @typedef {{
 *   id: string, orderId: string, method: string, quantities?: Quantities,
 *   received?: Quantities, inTransitRefunded?: Quantities, carrier?: string, trackingNo?: string
 * }} ShipmentCapLike
 */

module.exports = require("../generated/afterSalesPoolCap");
