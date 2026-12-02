type Quantities = Readonly<Record<string, number>>;

export interface ReceiptOrderLike {
  shipped?: Quantities;
  refundBudget?: {
    inTransitRefundedQty?: Quantities;
    frozenByShipment?: Readonly<Record<string, Quantities>>;
  };
}

export interface ReceiptShipmentLike {
  id: string;
  quantities?: Quantities | null;
  received?: Quantities;
  inTransitRefunded?: Quantities;
}

export interface ReceiptQuantitiesResult {
  cumulative: Record<string, number>;
  blocked: string[];
}

export function receiptQuantities(
  order: ReceiptOrderLike | null | undefined,
  parcels: readonly ReceiptShipmentLike[] | null | undefined,
  parcel: ReceiptShipmentLike | null | undefined,
): ReceiptQuantitiesResult {
  const cumulative: Record<string, number> = {};
  const blocked: string[] = [];
  if (!parcel) return { cumulative, blocked };
  const shipments: readonly ReceiptShipmentLike[] = Array.isArray(parcels) ? parcels : [];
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
