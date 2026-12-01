import type {
  BuyerCenterTab,
  BuyerOrder,
  BuyerPayment,
  BuyerShipment,
  BuyerVoucher,
  InvoiceRequestItem,
} from "./storefrontTypes";

export class TabCacheController {
  private readonly loaded = new Set<BuyerCenterTab>();

  shouldSkipLoad(tab: BuyerCenterTab, force = false): boolean {
    return !force && this.loaded.has(tab);
  }

  hasLoaded(tab: BuyerCenterTab): boolean {
    return this.loaded.has(tab);
  }

  markLoadResult(tab: BuyerCenterTab, succeeded: boolean): void {
    if (succeeded) {
      this.loaded.add(tab);
    } else {
      this.loaded.delete(tab);
    }
  }

  invalidate(tab?: BuyerCenterTab): void {
    if (tab) {
      this.loaded.delete(tab);
    } else {
      this.loaded.clear();
    }
  }

  reset(): void {
    this.loaded.clear();
  }
}

export function mergeUniqueById<T extends { id: string }>(
  existing: T[],
  incoming: T[],
): T[] {
  if (incoming.length === 0) return existing;
  const byId = new Map<string, T>();
  for (const item of existing) {
    byId.set(item.id, item);
  }
  for (const item of incoming) {
    byId.set(item.id, item);
  }
  return Array.from(byId.values());
}

export interface OrderAssociationHydrationInput {
  orders: BuyerOrder[];
  existingShipments: BuyerShipment[];
  existingPayments: BuyerPayment[];
  existingVouchers: BuyerVoucher[];
  existingInvoices: InvoiceRequestItem[];
  shipmentsNextCursor?: string | null;
  paymentsNextCursor?: string | null;
  invoicesNextCursor?: string | null;
  vouchersNextCursor?: string | null;
  forceHydrateAll?: boolean;
  batchSize?: number;
  maxVoucherPages?: number;
  fetchShipmentsByOrder: (
    orderId: string,
  ) => Promise<{ items: BuyerShipment[]; nextCursor: string | null }>;
  fetchPaymentsByOrder: (
    orderId: string,
  ) => Promise<{ items: BuyerPayment[]; nextCursor: string | null }>;
  fetchInvoicesByOrder: (
    orderId: string,
  ) => Promise<{ items: InvoiceRequestItem[]; nextCursor: string | null }>;
  fetchVouchersPage: (
    cursor: string,
  ) => Promise<{ items: BuyerVoucher[]; nextCursor: string | null }>;
}

export interface OrderAssociationHydrationResult {
  shipments: BuyerShipment[];
  newShipments: BuyerShipment[];
  payments: BuyerPayment[];
  vouchers: BuyerVoucher[];
  invoices: InvoiceRequestItem[];
  vouchersNextCursor: string | null;
  vouchersIncomplete: boolean;
  hadAssociationError: boolean;
}

export async function hydrateOrderAssociations(
  input: OrderAssociationHydrationInput,
): Promise<OrderAssociationHydrationResult> {
  const targetOrders = input.orders;
  const batchSize = Math.max(1, input.batchSize ?? 5);
  const maxVoucherPages = Math.max(0, input.maxVoucherPages ?? 5);
  const needShipments = Boolean(input.forceHydrateAll || input.shipmentsNextCursor);
  const needPayments = Boolean(input.forceHydrateAll || input.paymentsNextCursor);
  const needInvoices = Boolean(input.forceHydrateAll || input.invoicesNextCursor);

  const fetchedShipments: BuyerShipment[] = [];
  const fetchedPayments: BuyerPayment[] = [];
  const fetchedInvoices: InvoiceRequestItem[] = [];
  let hadAssociationError = false;

  if (targetOrders.length > 0 && (needShipments || needPayments || needInvoices)) {
    for (let i = 0; i < targetOrders.length; i += batchSize) {
      const slice = targetOrders.slice(i, i + batchSize);
      const tasks: Array<Promise<void>> = [];
      for (const order of slice) {
        if (needShipments) {
          tasks.push(
            input
              .fetchShipmentsByOrder(order.id)
              .then((page) => {
                fetchedShipments.push(...page.items);
              })
              .catch(() => {
                hadAssociationError = true;
              }),
          );
        }
        if (needPayments) {
          tasks.push(
            input
              .fetchPaymentsByOrder(order.id)
              .then((page) => {
                fetchedPayments.push(...page.items);
              })
              .catch(() => {
                hadAssociationError = true;
              }),
          );
        }
        if (needInvoices) {
          tasks.push(
            input
              .fetchInvoicesByOrder(order.id)
              .then((page) => {
                fetchedInvoices.push(...page.items);
              })
              .catch(() => {
                hadAssociationError = true;
              }),
          );
        }
      }
      await Promise.all(tasks);
    }
  }

  const mergedShipments = mergeUniqueById(
    input.existingShipments,
    fetchedShipments,
  );
  const mergedPayments = mergeUniqueById(
    input.existingPayments,
    fetchedPayments,
  );
  const mergedInvoices = mergeUniqueById(
    input.existingInvoices,
    fetchedInvoices,
  );

  let mergedVouchers = [...input.existingVouchers];
  let vouchersNextCursor = input.vouchersNextCursor ?? null;

  const targetOrderIds = new Set(targetOrders.map((o) => o.id));
  const bankPaymentIds = new Set(
    mergedPayments
      .filter((p) => targetOrderIds.has(p.orderId) && p.channel === "BANK")
      .map((p) => p.id),
  );

  const hasUnmatchedBankPayment = (): boolean => {
    if (bankPaymentIds.size === 0) return false;
    const matched = new Set(mergedVouchers.map((v) => v.paymentId));
    for (const pid of bankPaymentIds) {
      if (!matched.has(pid)) return true;
    }
    return false;
  };

  let voucherPagesFetched = 0;
  let voucherFetchFailed = false;
  while (
    vouchersNextCursor &&
    hasUnmatchedBankPayment() &&
    voucherPagesFetched < maxVoucherPages
  ) {
    voucherPagesFetched += 1;
    try {
      const page = await input.fetchVouchersPage(vouchersNextCursor);
      mergedVouchers = mergeUniqueById(mergedVouchers, page.items);
      vouchersNextCursor = page.nextCursor;
    } catch {
      voucherFetchFailed = true;
      hadAssociationError = true;
      break;
    }
  }

  const vouchersIncomplete =
    (Boolean(vouchersNextCursor) || voucherFetchFailed) &&
    hasUnmatchedBankPayment();

  return {
    shipments: mergedShipments,
    newShipments: fetchedShipments,
    payments: mergedPayments,
    vouchers: mergedVouchers,
    invoices: mergedInvoices,
    vouchersNextCursor,
    vouchersIncomplete,
    hadAssociationError,
  };
}
