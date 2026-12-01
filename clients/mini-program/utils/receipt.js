/**
 * @typedef {Record<string, number>} Quantities
 * @typedef {{id: string, quantities?: Quantities | null, received?: Quantities, inTransitRefunded?: Quantities}} ReceiptShipment
 * @typedef {{shipped?: Quantities, refundBudget?: {inTransitRefundedQty?: Quantities, frozenByShipment?: Record<string, Quantities>}}} ReceiptOrder
 */

/**
 * @param {ReceiptOrder | null | undefined} order
 * @param {readonly ReceiptShipment[] | null | undefined} parcels
 * @param {ReceiptShipment | null | undefined} parcel
 * @returns {{cumulative: Quantities, blocked: string[]}}
 */
function receiptQuantities(order, parcels, parcel) {
  /** @type {Quantities} */
  const cumulative = {};
  /** @type {string[]} */
  const blocked = [];
  if (!parcel) return { cumulative, blocked };
  /** @type {readonly ReceiptShipment[]} */
  const shipments = Array.isArray(parcels) ? parcels : [];
  for (const [line, sent] of Object.entries(parcel.quantities ?? {})) {
    let net = sent - (parcel.inTransitRefunded?.[line] ?? 0);
    if (net <= (parcel.received?.[line] ?? 0)) continue;
    const historicTotal = order?.refundBudget?.inTransitRefundedQty?.[line] ?? 0;
    if (historicTotal > 0) {
      const assigned = shipments.reduce((sum, p) => sum + (p.inTransitRefunded?.[line] ?? 0), 0);
      const missing = historicTotal - assigned;
      if (missing > 0) {
        const sentTotal = shipments.reduce((sum, p) => sum + (p.quantities?.[line] ?? 0), 0);
        const candidates = shipments.filter(p => (p.quantities?.[line] ?? 0) >
          (p.received?.[line] ?? 0) + (p.inTransitRefunded?.[line] ?? 0));
        if (candidates.length !== 1 || sentTotal !== order?.shipped?.[line]) {
          blocked.push(line);
          continue;
        }
        net -= missing;
      }
    }
    const frozen = order?.refundBudget?.frozenByShipment?.[parcel.id]?.[line] ?? 0;
    if (frozen > 0) {
      blocked.push(line);
      net -= frozen;
    }
    if (net > (parcel.received?.[line] ?? 0)) cumulative[line] = net;
  }
  return { cumulative, blocked };
}

module.exports = { receiptQuantities };
