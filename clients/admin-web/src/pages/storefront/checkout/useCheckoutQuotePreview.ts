import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import type { BuyerCheckoutContextResponseDTOLineSummaryDTO } from "../../../generated/contracts";
import type {
  CartView,
  CheckoutCartChangeNotice,
  CheckoutPriceDiffNotice,
  CheckoutPriceSnapshot,
  CheckoutQuoteView,
  CheckoutSelection,
} from "../storefrontTypes";
import {
  formatCartCheckoutDiffEntry,
  reconcileCheckoutSelectionsWithCart,
} from "../../../domain/checkoutCartSync";
import { isNegotiatedQuoteInvalidCode } from "../../../domain/checkoutQuoteFallback";
import {
  isListingUnavailableError,
  resolveListingUnavailableMessage,
} from "../../../domain/listingAvailability";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  buildCartChangeNotice,
  buildCartListingTitleMap,
  buildCheckoutQuoteSignature,
  buildPreviewCheckoutPayload,
  detectCheckoutPriceDiff,
  hasNegotiatedQuotation,
  toCheckoutPriceSnapshot,
  validateCheckoutDeliveryInput,
  type CheckoutContactInput,
  type CheckoutDeliveryMethod,
  type CheckoutPreviewResult,
  type NegotiatedQuoteFailure,
} from "./checkoutQuotePricing";

export type PriceDiffDetectionMode = boolean | "ifShown";

export interface UseCheckoutQuotePreviewParams {
  step: "confirm" | "pay" | "done";
  fromCart: boolean;
  initLoading: boolean;
  blockedUnavailableMessage: string;
  initLoadError: string;
  deliveryConflict?: boolean;
  activeSelections: CheckoutSelection[];
  activeSelectionsRef: MutableRefObject<CheckoutSelection[]>;
  setActiveSelections: (next: CheckoutSelection[]) => void;
  contextLines: BuyerCheckoutContextResponseDTOLineSummaryDTO[];
  contextLinesRef: MutableRefObject<BuyerCheckoutContextResponseDTOLineSummaryDTO[]>;
  shopPickupAddress?: string;
  method: CheckoutDeliveryMethod;
  pickupPointId: string;
  pickupPointCount: number;
  contact: CheckoutContactInput;
  contactRef: MutableRefObject<CheckoutContactInput>;
  setError: (message: string) => void;
  onListingUnavailableBlocked: (message: string) => void;
  onCartSynced?: (cart: CartView) => void;
  onReturnToCart?: (message: string) => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
  onClose: () => void;
}

/**
 * Owns checkout quote preview orchestration, stale-response sequence discarding,
 * cart-change reconciliation & re-preview, and negotiated-quote expiry fallback state.
 */
export function useCheckoutQuotePreview({
  step, fromCart, initLoading, blockedUnavailableMessage, initLoadError,
  deliveryConflict = false, activeSelections, activeSelectionsRef, setActiveSelections,
  contextLines, contextLinesRef, shopPickupAddress, method, pickupPointId, pickupPointCount,
  contact, contactRef, setError, onListingUnavailableBlocked, onCartSynced,
  onReturnToCart, onNotify, onClose,
}: UseCheckoutQuotePreviewParams) {
  const [quote, setQuote] = useState<CheckoutQuoteView | null>(null);
  const [quotedSignature, setQuotedSignature] = useState("");
  const [priceDiffNotice, setPriceDiffNotice] = useState<CheckoutPriceDiffNotice | null>(null);
  const [cartChangeNotice, setCartChangeNotice] = useState<CheckoutCartChangeNotice | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [negotiatedQuoteFailure, setNegotiatedQuoteFailure] = useState<NegotiatedQuoteFailure | null>(null);

  const previewSeqRef = useRef(0);
  const quotedSignatureRef = useRef("");
  const inFlightSignatureRef = useRef("");
  const negotiatedQuoteFailedRef = useRef(false);
  const shownSnapshotRef = useRef<CheckoutPriceSnapshot | null>(null);
  const prevDeliveryKeyRef = useRef<string | null>(null);
  const callbacksRef = useRef({
    setError,
    setActiveSelections,
    onListingUnavailableBlocked,
    onCartSynced,
    onReturnToCart,
    onNotify,
    onClose,
  });

  useEffect(() => {
    callbacksRef.current = {
      setError,
      setActiveSelections,
      onListingUnavailableBlocked,
      onCartSynced,
      onReturnToCart,
      onNotify,
      onClose,
    };
  }, [
    onCartSynced,
    onClose,
    onListingUnavailableBlocked,
    onNotify,
    onReturnToCart,
    setActiveSelections,
    setError,
  ]);

  useEffect(() => {
    contactRef.current = contact;
  }, [contact, contactRef]);

  useEffect(() => {
    contextLinesRef.current = contextLines;
  }, [contextLines, contextLinesRef]);

  const currentSignature = useMemo(
    () =>
      buildCheckoutQuoteSignature({
        selections: activeSelections,
        fromCart,
        method,
        pickupPointId,
        contact,
      }),
    [activeSelections, contact, fromCart, method, pickupPointId],
  );

  const estimatedGoodsCents = useMemo(
    () =>
      activeSelections.reduce((sum, sel) => {
        const line = contextLines.find((item) => item.listingId === sel.listingId);
        return sum + (line ? line.lineGoodsCents : 0);
      }, 0),
    [activeSelections, contextLines],
  );

  const runServerPreview = useCallback(
    async (
      overrideContact?: CheckoutContactInput,
      silentIfIncomplete = false,
      detectPriceDiff: PriceDiffDetectionMode = false,
      overrideSelections?: CheckoutSelection[],
    ): Promise<CheckoutPreviewResult> => {
      if (deliveryConflict) {
        return { quote: null, priceChanged: false, cartChanged: false };
      }
      const effectiveSelections =
        overrideSelections ?? activeSelectionsRef.current;
      if (!effectiveSelections || effectiveSelections.length === 0) {
        return { quote: null, priceChanged: false, cartChanged: false };
      }

      const validation = validateCheckoutDeliveryInput({
        contact: overrideContact ?? contactRef.current,
        method,
        pickupPointCount,
        pickupPointId,
      });
      if (!validation.ok) {
        if (!silentIfIncomplete) {
          callbacksRef.current.setError(validation.message);
        }
        return { quote: null, priceChanged: false, cartChanged: false };
      }

      const seq = ++previewSeqRef.current;
      const prevShown = shownSnapshotRef.current;
      const shouldDetectPriceDiff =
        detectPriceDiff === "ifShown" ? prevShown !== null : detectPriceDiff;

      setPreviewLoading(true);
      callbacksRef.current.setError("");
      let sig = "";
      try {
        sig = buildCheckoutQuoteSignature({
          selections: effectiveSelections,
          fromCart,
          method,
          pickupPointId,
          contact: validation.contact,
        });
        inFlightSignatureRef.current = sig;

        const res = await storefrontApi.previewCheckout(
          buildPreviewCheckoutPayload({
            fromCart,
            selections: effectiveSelections,
            method,
            contact: validation.contact,
            pickupPointId,
            pickupPointCount,
            shopPickupAddress,
          }),
        );

        if (seq !== previewSeqRef.current) {
          return {
            quote: null,
            priceChanged: false,
            cartChanged: false,
            stale: true,
          };
        }

        const priceDiff = shouldDetectPriceDiff
          ? detectCheckoutPriceDiff(prevShown, res)
          : null;
        let changed = false;
        if (priceDiff) {
          changed = true;
          setPriceDiffNotice(priceDiff);
        } else if (!shouldDetectPriceDiff) {
          setPriceDiffNotice(null);
        }

        negotiatedQuoteFailedRef.current = false;
        setNegotiatedQuoteFailure(null);
        setQuote(res);
        quotedSignatureRef.current = sig;
        setQuotedSignature(sig);
        shownSnapshotRef.current = toCheckoutPriceSnapshot(res);

        return { quote: res, priceChanged: changed, cartChanged: false };
      } catch (cause) {
        const code = (cause as { code?: string })?.code;
        if (seq !== previewSeqRef.current) {
          return {
            quote: null,
            priceChanged: false,
            cartChanged: false,
            errorCode: code,
            stale: true,
          };
        }

        setQuote(null);
        quotedSignatureRef.current = "";
        setQuotedSignature("");
        if (fromCart && code === "CART_CHANGED_REPREVIEW") {
          return {
            quote: null,
            priceChanged: false,
            cartChanged: true,
            errorCode: code,
          };
        }

        if (isListingUnavailableError(cause)) {
          const msg = resolveListingUnavailableMessage(cause);
          negotiatedQuoteFailedRef.current = false;
          setNegotiatedQuoteFailure(null);
          setPriceDiffNotice(null);
          callbacksRef.current.onListingUnavailableBlocked(msg);
          return {
            quote: null,
            priceChanged: false,
            cartChanged: false,
            errorCode: code,
          };
        }

        const translated = translateStorefrontError(cause, "获取最新价格失败");
        if (
          hasNegotiatedQuotation(effectiveSelections) &&
          isNegotiatedQuoteInvalidCode(code)
        ) {
          negotiatedQuoteFailedRef.current = true;
          setNegotiatedQuoteFailure({
            code: code ?? "QUOTE_EXPIRED_OR_UNAVAILABLE",
            message: translated,
          });
          setPriceDiffNotice(null);
        } else {
          negotiatedQuoteFailedRef.current = false;
          setNegotiatedQuoteFailure(null);
        }
        callbacksRef.current.setError(translated);
        return {
          quote: null,
          priceChanged: false,
          cartChanged: false,
          errorCode: code,
        };
      } finally {
        if (seq === previewSeqRef.current) {
          inFlightSignatureRef.current = "";
          setPreviewLoading(false);
        }
      }
    },
    [
      activeSelectionsRef,
      contactRef,
      deliveryConflict,
      fromCart,
      method,
      pickupPointCount,
      pickupPointId,
      shopPickupAddress,
    ],
  );

  const syncFromLatestCartAndRePreview = useCallback(
    async (overrideContact?: CheckoutContactInput): Promise<void> => {
      const prevShown = shownSnapshotRef.current;
      const initialSelections = activeSelectionsRef.current;

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const syncSeq = previewSeqRef.current;
        let latestCart: CartView;
        try {
          latestCart = await storefrontApi.loadCart();
        } catch (loadErr) {
          if (syncSeq !== previewSeqRef.current) return;
          setQuote(null);
          quotedSignatureRef.current = "";
          setQuotedSignature("");
          callbacksRef.current.setError(
            translateStorefrontError(
              loadErr,
              "购物车已变更，读取最新进货单失败，请返回进货单核对",
            ),
          );
          return;
        }
        if (syncSeq !== previewSeqRef.current) return;

        callbacksRef.current.onCartSynced?.(latestCart);
        const titleById = buildCartListingTitleMap(
          contextLinesRef.current,
          latestCart,
        );
        const reconciled = reconcileCheckoutSelectionsWithCart(
          initialSelections,
          latestCart.items ?? [],
          (listingId) => titleById.get(listingId),
        );

        if (reconciled.empty) {
          activeSelectionsRef.current = [];
          callbacksRef.current.setActiveSelections([]);
          setQuote(null);
          quotedSignatureRef.current = "";
          setQuotedSignature("");
          setPriceDiffNotice(null);
          setCartChangeNotice(null);
          if (callbacksRef.current.onReturnToCart) {
            callbacksRef.current.onReturnToCart(reconciled.summaryText);
          } else {
            callbacksRef.current.onNotify(reconciled.summaryText, "warning");
            callbacksRef.current.onClose();
          }
          return;
        }

        const nextSelections: CheckoutSelection[] =
          reconciled.nextSelections.map((item) => ({
            listingId: item.listingId,
            quantity: item.quantity,
            quotationId: item.quotationId || "",
          }));
        activeSelectionsRef.current = nextSelections;
        callbacksRef.current.setActiveSelections(nextSelections);
        setPriceDiffNotice(null);

        const previewOut = await runServerPreview(
          overrideContact ?? contactRef.current,
          false,
          false,
          nextSelections,
        );
        if (previewOut.stale) {
          return;
        }
        if (previewOut.cartChanged) {
          continue;
        }

        const changeLabels = reconciled.changes.map(
          formatCartCheckoutDiffEntry,
        );
        if (previewOut.quote) {
          setCartChangeNotice(
            buildCartChangeNotice({
              summaryText: reconciled.summaryText,
              changeLabels,
              prevShown,
              nextQuote: previewOut.quote,
            }),
          );
          callbacksRef.current.setError("");
        } else {
          setCartChangeNotice(
            buildCartChangeNotice({
              summaryText:
                "购物车已变更，当前待结算商品暂不满足下单条件，请返回进货单调整",
              changeLabels,
              prevShown,
              nextQuote: null,
            }),
          );
        }
        return;
      }

      setQuote(null);
      quotedSignatureRef.current = "";
      setQuotedSignature("");
      setCartChangeNotice(
        buildCartChangeNotice({
          summaryText: "购物车刚刚再次变更，请返回进货单核对后再结算",
          changeLabels: [],
          prevShown,
          nextQuote: null,
        }),
      );
      callbacksRef.current.setError(
        "购物车刚刚再次变更，请返回进货单核对后再结算",
      );
    },
    [activeSelectionsRef, contactRef, contextLinesRef, runServerPreview],
  );

  const requestServerPreview = useCallback(
    async (
      overrideContact?: CheckoutContactInput,
      silentIfIncomplete = false,
      detectPriceDiff: PriceDiffDetectionMode = false,
      overrideSelections?: CheckoutSelection[],
    ): Promise<CheckoutPreviewResult> => {
      if (!overrideSelections && negotiatedQuoteFailedRef.current) {
        return { quote: null, priceChanged: false, cartChanged: false };
      }
      const out = await runServerPreview(
        overrideContact,
        silentIfIncomplete,
        detectPriceDiff,
        overrideSelections,
      );
      if (out.stale) {
        return out;
      }
      if (out.cartChanged) {
        await syncFromLatestCartAndRePreview(overrideContact);
        return {
          quote: null,
          priceChanged: false,
          cartChanged: true,
          errorCode: out.errorCode,
        };
      }
      if (out.quote) {
        setCartChangeNotice(null);
      }
      return out;
    },
    [runServerPreview, syncFromLatestCartAndRePreview],
  );

  // Trigger preview when method, pickupPointId, or initLoading changes
  useEffect(() => {
    if (
      step !== "confirm" || initLoading || blockedUnavailableMessage ||
      initLoadError || deliveryConflict || contextLines.length === 0
    ) {
      return;
    }
    if (negotiatedQuoteFailedRef.current) return;
    const deliveryKey = `${method}|${pickupPointId}`;
    const deliverySwitched =
      prevDeliveryKeyRef.current !== null && prevDeliveryKeyRef.current !== deliveryKey;
    prevDeliveryKeyRef.current = deliveryKey;
    if (deliverySwitched) {
      shownSnapshotRef.current = null;
      setPriceDiffNotice(null);
    }
    void requestServerPreview(undefined, true, deliverySwitched ? false : "ifShown");
  }, [
    step, initLoading, blockedUnavailableMessage, initLoadError,
    deliveryConflict, contextLines.length, method, pickupPointId, requestServerPreview,
  ]);

  // Auto-debounced quote preview upon completing SHIP delivery inputs
  useEffect(() => {
    if (
      step !== "confirm" ||
      method !== "SHIP" ||
      initLoading ||
      blockedUnavailableMessage ||
      initLoadError ||
      deliveryConflict ||
      contextLines.length === 0 ||
      negotiatedQuoteFailedRef.current ||
      Boolean(negotiatedQuoteFailure)
    ) {
      return;
    }
    const validation = validateCheckoutDeliveryInput({
      contact,
      method,
      pickupPointCount,
      pickupPointId,
    });
    if (!validation.ok) return;
    if (
      quotedSignatureRef.current === currentSignature ||
      inFlightSignatureRef.current === currentSignature
    ) {
      return;
    }
    const timerId = window.setTimeout(() => {
      if (
        negotiatedQuoteFailedRef.current ||
        quotedSignatureRef.current === currentSignature ||
        inFlightSignatureRef.current === currentSignature
      ) {
        return;
      }
      void requestServerPreview(undefined, true, "ifShown");
    }, 350);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [
    blockedUnavailableMessage,
    contact,
    contextLines.length,
    currentSignature,
    deliveryConflict,
    initLoadError,
    initLoading,
    method,
    negotiatedQuoteFailure,
    pickupPointCount,
    pickupPointId,
    requestServerPreview,
    step,
  ]);

  const fallbackToListingPrice = useCallback(
    async (
      plainSelections: CheckoutSelection[],
      overrideContact?: CheckoutContactInput,
    ): Promise<CheckoutPreviewResult> => {
      activeSelectionsRef.current = plainSelections;
      callbacksRef.current.setActiveSelections(plainSelections);
      negotiatedQuoteFailedRef.current = false;
      setNegotiatedQuoteFailure(null);
      setPriceDiffNotice(null);
      setCartChangeNotice(null);
      callbacksRef.current.setError("");
      shownSnapshotRef.current = null;
      return requestServerPreview(
        overrideContact ?? contactRef.current,
        false,
        false,
        plainSelections,
      );
    },
    [activeSelectionsRef, contactRef, requestServerPreview],
  );

  const triggerBlurPreview = useCallback(() => {
    void requestServerPreview(undefined, true, "ifShown");
  }, [requestServerPreview]);

  const clearQuote = useCallback(() => {
    setQuote(null);
    quotedSignatureRef.current = "";
    setQuotedSignature("");
  }, []);

  const clearDiffNotices = useCallback(() => {
    setPriceDiffNotice(null);
    setCartChangeNotice(null);
  }, []);

  const resetDeliveryComparison = useCallback(() => {
    previewSeqRef.current += 1;
    shownSnapshotRef.current = null;
    setPriceDiffNotice(null);
  }, []);

  const resetQuoteState = useCallback(() => {
    previewSeqRef.current += 1;
    inFlightSignatureRef.current = "";
    setPreviewLoading(false);
    setQuote(null);
    quotedSignatureRef.current = "";
    setQuotedSignature("");
    setPriceDiffNotice(null);
    setCartChangeNotice(null);
    negotiatedQuoteFailedRef.current = false;
    setNegotiatedQuoteFailure(null);
    shownSnapshotRef.current = null;
    prevDeliveryKeyRef.current = null;
  }, []);

  const pricingLines = quote?.pricingBreakdown ?? [];
  const displayGoodsCents = quote ? quote.goodsCents : estimatedGoodsCents;
  const displayFreightCents = quote ? quote.freightCents : 0;
  const displayTotalCents = quote ? quote.totalCents : estimatedGoodsCents;

  return {
    quote, quotedSignature, currentSignature, priceDiffNotice, cartChangeNotice,
    previewLoading, negotiatedQuoteFailure, pricingLines, estimatedGoodsCents,
    displayGoodsCents, displayFreightCents, displayTotalCents,
    requestServerPreview, syncFromLatestCartAndRePreview, fallbackToListingPrice,
    triggerBlurPreview, clearQuote, clearDiffNotices, resetDeliveryComparison, resetQuoteState,
  };
}
