import { centsToYuanInput } from "./money";

export const NEGOTIATED_QUOTE_INVALID_CODES: ReadonlySet<string> = new Set([
  "QUOTE_EXPIRED_OR_UNAVAILABLE",
  "QUOTE_SCOPE_MISMATCH",
  "QUOTE_ALREADY_USED",
  "QUOTE_NOT_OWNED",
  "INVALID_QUOTE_BINDING",
]);

export function isNegotiatedQuoteInvalidCode(
  code?: string | null,
): boolean {
  return Boolean(code && NEGOTIATED_QUOTE_INVALID_CODES.has(code));
}

export interface RepreviewOutcome {
  quote: unknown | null;
  priceChanged: boolean;
  cartChanged: boolean;
  errorCode?: string | null;
}

/**
 * Issue #139 Scenario B:
 * After `order.place` returns 409 CHECKOUT_CHANGED_REPREVIEW or CHECKOUT_QUOTE_EXPIRED and the client
 * triggers `checkout.preview`, only display the generic "please confirm updated price" wrapper when
 * re-preview SUCCEEDED (`quote != null`) with no price/cart diff notice.
 * When re-preview FAILED (`quote == null`, e.g. 422 QUOTE_EXPIRED_OR_UNAVAILABLE after merchant withdrawal),
 * preserve the real server error instead of overwriting it with generic 409 copy.
 */
export function shouldOverwriteRepreviewError(
  refreshed: RepreviewOutcome,
): boolean {
  return (
    Boolean(refreshed.quote) &&
    !refreshed.priceChanged &&
    !refreshed.cartChanged
  );
}

export interface CheckoutLineLabelInput {
  hasQuotationId: boolean;
  hasQuotedLine: boolean;
  negotiatedQuoteFailed: boolean;
  previewLoading: boolean;
  breakdownUnitPriceCents?: number | null;
  fallbackUnitCents?: number | null;
}

/**
 * Issue #139 Scenario A:
 * Never render "已锁定议价金额" unless the server actually returned a verified checkout quote line
 * for the negotiated quotation. When fallback listing price is rendered after quote invalidation,
 * honestly label it as expired/invalidated quotation with listing reference price.
 */
export function resolveCheckoutLineLabel(
  input: CheckoutLineLabelInput,
): string {
  if (input.hasQuotationId) {
    if (input.hasQuotedLine) {
      return input.breakdownUnitPriceCents != null
        ? ` · 已锁定议价（挂牌价 ¥${centsToYuanInput(input.breakdownUnitPriceCents)}）`
        : " · 已锁定议价金额";
    }
    if (input.negotiatedQuoteFailed) {
      return input.fallbackUnitCents && input.fallbackUnitCents > 0
        ? ` · 原议价已失效（挂牌参考单价 ¥${centsToYuanInput(input.fallbackUnitCents)}）`
        : " · 原议价已失效（当前展示挂牌参考价）";
    }
    return input.previewLoading
      ? " · 正在核验议价金额"
      : " · 挂牌参考价（待核验议价）";
  }

  if (input.breakdownUnitPriceCents != null) {
    return ` · 结算单价 ¥${centsToYuanInput(input.breakdownUnitPriceCents)}`;
  }
  if (input.fallbackUnitCents && input.fallbackUnitCents > 0) {
    return ` · 单价 ¥${centsToYuanInput(input.fallbackUnitCents)}`;
  }
  return "";
}

export interface CheckoutPrimaryActionInput {
  submitting: boolean;
  previewLoading: boolean;
  hasQuote: boolean;
  hasError: boolean;
  negotiatedQuoteFailed: boolean;
  hasCartChangeNotice: boolean;
  hasPriceDiffNotice: boolean;
  hasPendingHandle: boolean;
}

export type CheckoutPrimaryActionMode =
  | "PENDING_HANDLE"
  | "LOADING"
  | "FALLBACK_LISTING"
  | "REPREVIEW"
  | "SUBMIT";

export function resolveCheckoutPrimaryAction(
  input: CheckoutPrimaryActionInput,
): { mode: CheckoutPrimaryActionMode; label: string } {
  if (input.submitting) {
    return { mode: "LOADING", label: "提交中…" };
  }
  if (input.hasPendingHandle) {
    return { mode: "PENDING_HANDLE", label: "请先核对原订单" };
  }
  if (input.previewLoading) {
    return { mode: "LOADING", label: "核价中…" };
  }
  if (!input.hasQuote) {
    if (input.negotiatedQuoteFailed) {
      return {
        mode: "FALLBACK_LISTING",
        label: "改按挂牌原价重新结算",
      };
    }
    return {
      mode: "REPREVIEW",
      label: input.hasError ? "重新计算价格" : "计算结算价",
    };
  }
  if (input.hasCartChangeNotice) {
    return { mode: "SUBMIT", label: "确认变更并提交" };
  }
  if (input.hasPriceDiffNotice) {
    return { mode: "SUBMIT", label: "确认新价并提交" };
  }
  return { mode: "SUBMIT", label: "提交订单" };
}

export function stripNegotiatedQuotations<
  T extends { listingId: string; quantity: number; quotationId?: string },
>(selections: ReadonlyArray<T>): T[] {
  return selections.map((sel) => ({
    ...sel,
    quotationId: "",
  }));
}
