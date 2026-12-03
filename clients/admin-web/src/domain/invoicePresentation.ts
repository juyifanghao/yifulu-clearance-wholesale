import type { ReadResponsesInvoiceDocument } from "../generated/contracts";

export interface InvoiceSummaryInput {
  state: string;
  invoiceNo?: string | null;
  redFlushInvoiceNo?: string | null;
  redFlushReason?: string | null;
  redAmountVerificationRequired?: boolean;
  history?: ReadonlyArray<Pick<ReadResponsesInvoiceDocument, "number" | "blueInvoiceNo" | "amountCents">> | null;
}

export interface InvoiceDocumentSummary {
  currentBlueInvoiceNo: string;
  currentBlueLabel: string;
  redFlushInvoiceNo: string;
  isHistoricalRedFlush: boolean;
  redFlushTargetBlueInvoiceNo: string;
  /** Compact buyer summary tag for red-flush invoice, clearly distinguishing historical vs current. */
  buyerRedFlushSummary: string;
  /** Compact finance table tag for red-flush invoice. */
  financeRedFlushSummary: string;
  /** Finance detail modal definition term for red-flush invoice number. */
  financeRedFlushDetailTerm: string;
  /** Context-aware prefix for redFlushReason. */
  redFlushReasonLabel: string;
  /** Buyer-safe redFlushReason with internal refund flow IDs stripped. */
  buyerRedFlushReason: string;
  /** Context-aware finance prefix for redFlushReason. */
  financeRedFlushReasonLabel: string;
}

export interface InvoiceHistoryDocumentView {
  kind: "BLUE" | "RED";
  kindLabel: string;
  number: string;
  blueInvoiceNo: string;
  statusTag: string;
  relationTag: string;
  headline: string;
}

const HISTORICAL_RED_CARRY_STATES = new Set(["ISSUED", "REQUESTED", "REJECTED"]);

const ATTACHED_INTERNAL_REFUND_ID_RE = /(?:\s*[:：]\s*|\s+)refund_[A-Za-z0-9_-]*/gi;
const STANDALONE_INTERNAL_REFUND_ID_RE = /refund_[A-Za-z0-9_-]*/gi;

/**
 * Formats an invoice rejectReason or redFlushReason for buyer-facing storefront views.
 * Strips internal refund flow identifiers (e.g., `:refund_as_...` appended by backend
 * `AfterSalesRefundFlow`) and deduplicates repeated segments while preserving human-written
 * text verbatim. Finance backoffice views intentionally keep the raw reason for audit traceability.
 */
export function formatBuyerInvoiceReason(reason: string | null | undefined): string {
  const raw = (reason ?? "").trim();
  if (!raw) return "";
  const hadInternalRefundId = /refund_[A-Za-z0-9_-]*/i.test(raw);
  const parts = raw.split(/[;；]+/);
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const text = part
      .replace(ATTACHED_INTERNAL_REFUND_ID_RE, "")
      .replace(STANDALONE_INTERNAL_REFUND_ID_RE, "")
      .replace(/^[:：\s]+|[:：\s]+$/g, "")
      .trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    cleaned.push(text);
  }
  if (cleaned.length > 0) {
    return cleaned.join("；");
  }
  return hadInternalRefundId ? "订单退款触发" : "";
}

function findRedDocument(
  history: ReadonlyArray<Pick<ReadResponsesInvoiceDocument, "number" | "blueInvoiceNo">> | undefined | null,
  redFlushInvoiceNo: string,
): Pick<ReadResponsesInvoiceDocument, "number" | "blueInvoiceNo"> | undefined {
  if (!redFlushInvoiceNo || !Array.isArray(history)) return undefined;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const doc = history[i];
    if (doc && doc.number === redFlushInvoiceNo && doc.number !== doc.blueInvoiceNo) {
      return doc;
    }
  }
  return undefined;
}

/**
 * Authoritative projection separating the active blue invoice from any carried-over historical
 * red-flush invoice on InvoiceRequest (see InvoiceRequest.resubmit / InvoiceRequest.issue).
 */
export function describeInvoiceSummary(inv: InvoiceSummaryInput): InvoiceDocumentSummary {
  const state = (inv.state ?? "").trim();
  const currentBlueInvoiceNo = (inv.invoiceNo ?? "").trim();
  const redFlushInvoiceNo = (inv.redFlushInvoiceNo ?? "").trim();
  const matchedRedDoc = findRedDocument(inv.history, redFlushInvoiceNo);

  const isHistoricalRedFlush = Boolean(
    redFlushInvoiceNo &&
      (HISTORICAL_RED_CARRY_STATES.has(state) ||
        (matchedRedDoc && currentBlueInvoiceNo && matchedRedDoc.blueInvoiceNo !== currentBlueInvoiceNo)),
  );

  const redFlushTargetBlueInvoiceNo = redFlushInvoiceNo
    ? matchedRedDoc?.blueInvoiceNo?.trim() ||
      (!isHistoricalRedFlush ? currentBlueInvoiceNo : "")
    : "";

  const currentBlueLabel =
    state === "RED_FLUSHED" || state === "RED_FLUSH_PENDING_VERIFICATION"
      ? "原蓝票号"
      : state === "ISSUED" && isHistoricalRedFlush
        ? "当前有效发票号"
        : "发票号";

  const targetSuffix = redFlushTargetBlueInvoiceNo
    ? `（对应原蓝票 ${redFlushTargetBlueInvoiceNo}）`
    : "（对应已红冲原蓝票，详见票据历史）";

  const buyerRedFlushSummary = !redFlushInvoiceNo
    ? ""
    : isHistoricalRedFlush
      ? `历史红字票号 ${redFlushInvoiceNo}${targetSuffix}`
      : `红字票号 ${redFlushInvoiceNo}`;

  const financeRedFlushSummary = !redFlushInvoiceNo
    ? ""
    : isHistoricalRedFlush
      ? redFlushTargetBlueInvoiceNo
        ? `历史红字号：${redFlushInvoiceNo}（原蓝票 ${redFlushTargetBlueInvoiceNo}）`
        : `历史红字号：${redFlushInvoiceNo}`
      : `红字号：${redFlushInvoiceNo}`;

  const financeRedFlushDetailTerm = isHistoricalRedFlush
    ? redFlushTargetBlueInvoiceNo
      ? `历史红字发票号（对应原蓝票 ${redFlushTargetBlueInvoiceNo}）`
      : "历史红字发票号（对应已红冲原蓝票）"
    : "已归档红字发票号";

  const isPendingRedFlush =
    state === "RED_FLUSH_REQUIRED" ||
    state === "RED_FLUSH_PENDING" ||
    state === "RED_FLUSH_PENDING_VERIFICATION";

  const redFlushReasonLabel = isPendingRedFlush
    ? "待红冲说明"
    : isHistoricalRedFlush || HISTORICAL_RED_CARRY_STATES.has(state)
      ? "历史红冲说明"
      : "红冲说明";

  const financeRedFlushReasonLabel = isPendingRedFlush
    ? "待红冲"
    : isHistoricalRedFlush || HISTORICAL_RED_CARRY_STATES.has(state)
      ? "历史红冲事由"
      : "红冲事由";

  return {
    currentBlueInvoiceNo,
    currentBlueLabel,
    redFlushInvoiceNo,
    isHistoricalRedFlush,
    redFlushTargetBlueInvoiceNo,
    buyerRedFlushSummary,
    financeRedFlushSummary,
    financeRedFlushDetailTerm,
    redFlushReasonLabel,
    buyerRedFlushReason: formatBuyerInvoiceReason(inv.redFlushReason),
    financeRedFlushReasonLabel,
  };
}

/**
 * Formats an individual archived TaxInvoiceDocument so buyers and finance can immediately see:
 * - Which old blue invoice each red invoice reverses;
 * - Which blue invoice is currently active vs already red-flushed.
 */
export function describeInvoiceHistoryDocument(
  doc: Pick<ReadResponsesInvoiceDocument, "number" | "blueInvoiceNo">,
  allDocuments: ReadonlyArray<Pick<ReadResponsesInvoiceDocument, "number" | "blueInvoiceNo">>,
  current?: { state?: string | null; invoiceNo?: string | null },
): InvoiceHistoryDocumentView {
  const number = (doc.number ?? "").trim();
  const blueInvoiceNo = (doc.blueInvoiceNo ?? "").trim();
  const isRed = Boolean(number && blueInvoiceNo && number !== blueInvoiceNo);

  if (isRed) {
    const relationTag = `对应原蓝字票 ${blueInvoiceNo}`;
    return {
      kind: "RED",
      kindLabel: "红票",
      number,
      blueInvoiceNo,
      statusTag: "",
      relationTag,
      headline: `红票 ${number}（${relationTag}）`,
    };
  }

  const hasRedFlush = allDocuments.some(
    (candidate) =>
      candidate.number !== candidate.blueInvoiceNo && candidate.blueInvoiceNo === number,
  );
  const currentNo = (current?.invoiceNo ?? "").trim();
  const currentState = (current?.state ?? "").trim();
  const isCurrentActiveBlue =
    Boolean(number) &&
    number === currentNo &&
    currentState === "ISSUED" &&
    !hasRedFlush;

  const statusTag = hasRedFlush
    ? "已红冲"
    : isCurrentActiveBlue
      ? "当前有效"
      : "";

  return {
    kind: "BLUE",
    kindLabel: "蓝票",
    number,
    blueInvoiceNo: blueInvoiceNo || number,
    statusTag,
    relationTag: "",
    headline: statusTag ? `蓝票 ${number}（${statusTag}）` : `蓝票 ${number}`,
  };
}
