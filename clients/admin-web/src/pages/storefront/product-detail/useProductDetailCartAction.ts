import { useEffect, useRef, useState } from "react";
import type { CartView, CatalogDetail } from "../storefrontTypes";
import { translateStorefrontError } from "../storefrontApi";
import {
  isListingUnavailableError,
  resolveListingUnavailableMessage,
} from "../../../domain/listingAvailability";
import { alignDetailEntriesAgainstCart } from "../cart/cartAddAlignment";
import {
  type ProductDetailMatrixSummary,
  resolveAddCartEntries,
  resolveBatchIdemKey,
} from "./productDetailMatrix";

interface UseProductDetailCartActionParams {
  detail: CatalogDetail;
  cart?: CartView | null;
  unavailableReason: string;
  itemResetSeq: number;
  isMultiSku: boolean;
  parsedQty: number;
  minQty: number;
  stepQty: number;
  unit: string;
  matrixSummary: ProductDetailMatrixSummary;
  singleWaiveMin: boolean;
  cartMinQty: number;
  isLoggedIn: boolean;
  clearErrors: () => void;
  setInlineError: (msg: string) => void;
  onAddBatchToCart: (
    entries: Array<{ listingId: string; quantity: number }>,
    idempotencyKey?: string,
  ) => Promise<void>;
  onListingUnavailable: (listingId: string, message?: string) => void;
  onRequireLogin: (afterLogin: () => void) => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}

export function useProductDetailCartAction({
  detail,
  cart,
  unavailableReason,
  itemResetSeq,
  isMultiSku,
  parsedQty,
  minQty,
  stepQty,
  unit,
  matrixSummary,
  singleWaiveMin,
  cartMinQty,
  isLoggedIn,
  clearErrors,
  setInlineError,
  onAddBatchToCart,
  onListingUnavailable,
  onRequireLogin,
  onNotify,
}: UseProductDetailCartActionParams) {
  const pendingBatchIdemKeyRef = useRef<{ signature: string; key: string } | null>(null);
  const cartInFlightRef = useRef(false);
  const activeRef = useRef(true);
  const itemResetSeqRef = useRef(itemResetSeq);
  const [cartBusy, setCartBusy] = useState(false);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  useEffect(() => {
    itemResetSeqRef.current = itemResetSeq;
    if (itemResetSeq !== 0) {
      pendingBatchIdemKeyRef.current = null;
    }
  }, [itemResetSeq]);

  const triggerAddCart = async () => {
    if (unavailableReason || cartInFlightRef.current) return;
    const resolved = resolveAddCartEntries({
      isMultiSku,
      detail,
      parsedQty,
      minQty,
      stepQty,
      unit,
      matrixSummary,
      singleWaiveMin,
      cartMinQty,
    });
    if (!resolved.ok) {
      setInlineError(resolved.error);
      return;
    }
    const aligned = alignDetailEntriesAgainstCart(
      cart,
      resolved.entries,
      detail,
      isMultiSku,
      singleWaiveMin,
    );
    if (aligned.entries.length === 0) {
      if (aligned.cappedCount > 0) {
        onNotify("进货单中商品已达当前可订现货上限", "warning");
      }
      return;
    }
    const entriesToAdd = aligned.entries;
    const signature = entriesToAdd
      .map((e) => `${e.listingId}:${e.quantity}`)
      .join(",");
    pendingBatchIdemKeyRef.current = resolveBatchIdemKey(
      pendingBatchIdemKeyRef.current,
      signature,
    );
    const idemKey = pendingBatchIdemKeyRef.current.key;
    const requestResetSeq = itemResetSeqRef.current;

    const execute = async () => {
      if (
        cartInFlightRef.current ||
        !activeRef.current ||
        itemResetSeqRef.current !== requestResetSeq
      ) {
        return;
      }
      cartInFlightRef.current = true;
      setCartBusy(true);
      clearErrors();
      try {
        await onAddBatchToCart(entriesToAdd, idemKey);
        if (itemResetSeqRef.current === requestResetSeq) {
          pendingBatchIdemKeyRef.current = null;
        }
      } catch (cause) {
        if (!activeRef.current || itemResetSeqRef.current !== requestResetSeq) {
          return;
        }
        if (isListingUnavailableError(cause)) {
          const unavailableMsg = resolveListingUnavailableMessage(cause);
          const singleActiveListing =
            entriesToAdd.length === 1 && entriesToAdd[0].listingId === detail.id;
          if (singleActiveListing) {
            onListingUnavailable(detail.id, unavailableMsg);
          } else {
            setInlineError(unavailableMsg);
            onListingUnavailable("");
          }
          onNotify(unavailableMsg, "warning");
          return;
        }
        const msg = translateStorefrontError(cause, "加入进货单失败");
        setInlineError(msg);
        onNotify(msg, "warning");
      } finally {
        cartInFlightRef.current = false;
        if (activeRef.current) {
          setCartBusy(false);
        }
      }
    };

    if (!isLoggedIn) {
      onRequireLogin(() => {
        void execute();
      });
      return;
    }
    await execute();
  };

  return { cartBusy, triggerAddCart };
}
