import { normalizePageResponse } from "../../services/apiBoundary";
import type { CommandReceiptResult } from "../../services/txRecoveryStore";
import { api } from "../../services/api";
import type { CommandName, CommandPayloads } from "../../generated/contracts";
import type { AfterSalesPoolsSnapshot } from "../../domain/afterSalesPoolCap";
import type {
  BuyerAfterSales,
  BuyerAppointment,
  BuyerOrder,
  BuyerPayment,
  BuyerQuote,
  BuyerShipment,
  BuyerVoucher,
  CartView,
  InvoiceProfileItem,
  InvoiceRequestItem,
} from "./storefrontTypes";

export interface NormalizedPage<T> {
  items: T[];
  nextCursor: string | null;
}

/** Bounded safety ceiling preventing infinite cursor loops while avoiding 5-page silent truncation. */
export const MAX_STOREFRONT_CURSOR_PAGES = 50;

export type RawStorefrontRequest = <T>(path: string, init?: RequestInit) => Promise<T>;

export type StorefrontRunCommand = <N extends CommandName, T = unknown>(
  name: N,
  payload: CommandPayloads[N],
  idempotencyKey?: string,
) => Promise<T>;

export async function collectCursorPages<T>(
  fetchPage: (cursor: string) => Promise<NormalizedPage<T>>,
  maxPages = MAX_STOREFRONT_CURSOR_PAGES,
): Promise<T[]> {
  const items: T[] = [];
  let cursor = "";
  const seenCursors = new Set<string>();
  const pageCap = Number.isFinite(maxPages) ? Math.max(1, Math.floor(maxPages)) : 1;
  for (let pageIdx = 0; pageIdx < pageCap; pageIdx += 1) {
    const page = await fetchPage(cursor);
    items.push(...page.items);
    const next = page.nextCursor ? page.nextCursor.trim() : "";
    if (!next || seenCursors.has(next)) break;
    seenCursors.add(next);
    cursor = next;
  }
  return items;
}

export function createStorefrontBuyerReads(
  rawRequest: RawStorefrontRequest,
  runCommand: StorefrontRunCommand,
) {
  async function loadBuyerPage<T>(
    view: string,
    options?: { state?: string; enrich?: boolean; cursor?: string },
  ): Promise<NormalizedPage<T>> {
    const qs = new URLSearchParams({ view, scope: "buyer" });
    if (options?.state) qs.set("state", options.state);
    if (options?.enrich) qs.set("enrich", "true");
    if (options?.cursor) qs.set("cursor", options.cursor);
    const raw = await rawRequest<unknown>(`/api/query?${qs.toString()}`);
    return normalizePageResponse<T>(raw);
  }

  async function loadBuyerView<T>(
    view: string,
    state?: string,
    options?: { enrich?: boolean; maxPages?: number },
  ): Promise<T[]> {
    return collectCursorPages<T>(
      (cursor) =>
        loadBuyerPage<T>(view, {
          state,
          enrich: options?.enrich,
          cursor,
        }),
      options?.maxPages,
    );
  }

  return {
    loadBuyerPage,
    loadBuyerView,

    loadBuyerOrders(state?: string): Promise<BuyerOrder[]> {
      return loadBuyerView<BuyerOrder>("orders", state);
    },

    loadOrderDetail(orderId: string): Promise<BuyerOrder> {
      return rawRequest<BuyerOrder>(`/api/resources/orders/${encodeURIComponent(orderId)}`);
    },

    loadAfterSalesPools(orderId: string): Promise<AfterSalesPoolsSnapshot> {
      return rawRequest<AfterSalesPoolsSnapshot>(
        `/api/orders/${encodeURIComponent(orderId)}/aftersales-pools`,
      );
    },

    loadBuyerShipments(): Promise<BuyerShipment[]> {
      return loadBuyerView<BuyerShipment>("shipments");
    },

    loadBuyerPayments(): Promise<BuyerPayment[]> {
      return loadBuyerView<BuyerPayment>("payments");
    },

    loadBuyerVouchers(): Promise<BuyerVoucher[]> {
      return loadBuyerView<BuyerVoucher>("vouchers");
    },

    loadBuyerQuotes(): Promise<BuyerQuote[]> {
      return loadBuyerView<BuyerQuote>("quotes", undefined, { enrich: true });
    },

    loadBuyerAppointments(): Promise<BuyerAppointment[]> {
      return loadBuyerView<BuyerAppointment>("appointments", undefined, { enrich: true });
    },

    loadBuyerAfterSales(): Promise<BuyerAfterSales[]> {
      return loadBuyerView<BuyerAfterSales>("aftersales");
    },

    async loadInvoiceProfiles(): Promise<InvoiceProfileItem[]> {
      const all = await loadBuyerView<InvoiceProfileItem>("invoiceProfiles");
      return all.filter((item) => item.state === "ACTIVE");
    },

    loadInvoiceDetail(id: string): Promise<InvoiceRequestItem> {
      return rawRequest<InvoiceRequestItem>(`/api/resources/invoices/${encodeURIComponent(id)}`);
    },

    loadBuyerInvoices(): Promise<InvoiceRequestItem[]> {
      return loadBuyerView<InvoiceRequestItem>("invoices");
    },

    async downloadEvidenceFile(evidenceId: string, filename: string): Promise<void> {
      const url = await api.fetchEvidenceObjectUrl(evidenceId);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    },

    uploadBuyerEvidence(file: File, purpose: string): Promise<{ id: string }> {
      return api.uploadEvidence(file, purpose);
    },

    queryCommandReceipt(
      command: string,
      key: string,
      quoteId?: string,
    ): Promise<CommandReceiptResult> {
      const qs = new URLSearchParams({ command, key });
      if (quoteId) qs.set("quoteId", quoteId);
      return rawRequest<CommandReceiptResult>(`/api/command-receipts?${qs.toString()}`);
    },

    async queryWechatPayment(paymentId: string): Promise<void> {
      await rawRequest("/api/wechat/query", {
        method: "POST",
        body: JSON.stringify({ paymentId }),
      });
    },

    async changeCartBatch(
      mutations: Array<{
        listingId: string;
        quantity?: number | null;
        delta?: number | null;
        selected?: boolean | null;
      }>,
      expectedVersion?: number | null,
      idempotencyKey?: string,
    ): Promise<CartView> {
      if (mutations.length === 0) return rawRequest<CartView>("/api/cart");
      await runCommand(
        "cart.batchChange",
        {
          expectedVersion: typeof expectedVersion === "number" ? expectedVersion : null,
          items: mutations.map((m) => ({
            listingId: m.listingId,
            ...(typeof m.delta === "number" ? { delta: m.delta } : { quantity: m.quantity ?? 0 }),
            ...(m.selected !== undefined ? { selected: m.selected } : {}),
          })),
        },
        idempotencyKey,
      );
      return rawRequest<CartView>("/api/cart");
    },

    async addItemsToCart(
      entries: Array<{ listingId: string; quantity: number }>,
      idempotencyKey?: string,
    ): Promise<CartView> {
      const validEntries = entries.filter((entry) => entry.quantity > 0);
      if (validEntries.length === 0) return rawRequest<CartView>("/api/cart");
      await runCommand(
        "cart.batchChange",
        {
          items: validEntries.map((entry) => ({
            listingId: entry.listingId,
            delta: entry.quantity,
            selected: true,
          })),
        },
        idempotencyKey,
      );
      return rawRequest<CartView>("/api/cart");
    },

    withdrawQuote(quotationId: string, idempotencyKey?: string): Promise<BuyerQuote> {
      return runCommand<"quotation.withdraw", BuyerQuote>(
        "quotation.withdraw",
        { quotationId },
        idempotencyKey,
      );
    },

    cancelAppointment(
      appointmentId: string,
      idempotencyKey?: string,
    ): Promise<BuyerAppointment> {
      return runCommand<"appointment.cancel", BuyerAppointment>(
        "appointment.cancel",
        { appointmentId },
        idempotencyKey,
      );
    },

    returnAfterSales(
      afterSalesId: string,
      carrier: string,
      trackingNo: string,
    ): Promise<BuyerAfterSales> {
      return runCommand<"aftersales.return", BuyerAfterSales>("aftersales.return", {
        afterSalesId,
        carrier,
        trackingNo,
      });
    },

    disputeAfterSales(afterSalesId: string, reason: string): Promise<BuyerAfterSales> {
      return runCommand<"aftersales.dispute", BuyerAfterSales>("aftersales.dispute", {
        afterSalesId,
        reason,
      });
    },

    confirmAfterSalesCounter(
      caseId: string,
      accept: boolean,
      note?: string,
    ): Promise<BuyerAfterSales> {
      return runCommand<"aftersales.confirmCounter", BuyerAfterSales>(
        "aftersales.confirmCounter",
        {
          caseId,
          accept,
          ...(note && note.trim() ? { note: note.trim() } : {}),
        },
      );
    },

    withdrawAfterSales(afterSalesId: string): Promise<BuyerAfterSales> {
      return runCommand<"aftersales.withdraw", BuyerAfterSales>("aftersales.withdraw", {
        afterSalesId,
      });
    },

    deleteInvoiceProfile(profileId: string): Promise<InvoiceProfileItem> {
      return runCommand<"invoice.profileDelete", InvoiceProfileItem>("invoice.profileDelete", {
        profileId,
      });
    },

    async deleteAccount(confirmation: string): Promise<void> {
      await runCommand("identity.deleteAccount", { confirmation });
      api.clearSession();
    },
  };
}
