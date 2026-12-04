import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CatalogDetail,
  CatalogItem,
  CheckoutSelection,
  PickupPointItem,
  SiblingSkuItem,
} from "../storefrontTypes";
import {
  computeNextTierHint,
  formatClearanceDeadline,
  formatTierColumns,
  matchWholesaleTier,
  snapQuantity,
  stepQuantityByDelta,
  validateQuantity,
} from "../storefrontFormat";
import { translateStorefrontError } from "../storefrontApi";
import {
  isListingUnavailableError,
  resolveListingUnavailableMessage,
} from "../../../domain/listingAvailability";
import {
  computeProductDetailMatrix,
  computeSnappedMatrixQty,
  computeSteppedMatrixQty,
  defaultInitialQty,
  isSkuMinWaived,
  resolveAddCartEntries,
  resolveBatchIdemKey,
  resolveBuyNowSelections,
} from "./productDetailMatrix";
import {
  ProductDetailDeliveryRow,
  ProductDetailPriceBanner,
} from "./ProductDetailPriceBanner";
import { ProductSkuMatrixPanel } from "./ProductSkuMatrixPanel";
import { ProductSingleQtyPanel } from "./ProductSingleQtyPanel";
import { ProductDetailActionBar } from "./ProductDetailActionBar";

interface ProductDetailTradePanelProps {
  initialItem: Pick<CatalogItem, "id" | "minOrderQty">;
  activeId: string;
  detail: CatalogDetail;
  loading: boolean;
  loadError: string;
  unavailableReason: string;
  itemResetSeq: number;
  loadedSeq: number;
  isClearance: boolean;
  isTakeAll: boolean;
  unit: string;
  minQty: number;
  stepQty: number;
  qtyText: string;
  parsedQty: number;
  safeQty: number;
  estTotalCents: number;
  activeUnitCents: number;
  mixedBanner: string;
  deadlineInfo: ReturnType<typeof formatClearanceDeadline>;
  pickupStores: PickupPointItem[];
  isLoggedIn: boolean;
  onQtyTextChange: (value: string) => void;
  onSelectActiveSku: (listingId: string) => void;
  onClearLoadError: () => void;
  onBuyNow: (selections: CheckoutSelection[]) => void;
  onAddBatchToCart: (
    entries: Array<{ listingId: string; quantity: number }>,
    idempotencyKey?: string,
  ) => Promise<void>;
  onListingUnavailable: (listingId: string, message?: string) => void;
  onRequireLogin: (afterLogin: () => void) => void;
  onOpenBid: () => void;
  onOpenVisit: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}

export function ProductDetailTradePanel({
  initialItem,
  activeId,
  detail,
  loading,
  loadError,
  unavailableReason,
  itemResetSeq,
  loadedSeq,
  isClearance,
  isTakeAll,
  unit,
  minQty,
  stepQty,
  qtyText,
  parsedQty,
  safeQty,
  estTotalCents,
  activeUnitCents,
  mixedBanner,
  deadlineInfo,
  pickupStores,
  isLoggedIn,
  onQtyTextChange,
  onSelectActiveSku,
  onClearLoadError,
  onBuyNow,
  onAddBatchToCart,
  onListingUnavailable,
  onRequireLogin,
  onOpenBid,
  onOpenVisit,
  onNotify,
}: ProductDetailTradePanelProps) {
  const pendingBatchIdemKeyRef = useRef<{
    signature: string;
    key: string;
  } | null>(null);
  const cartInFlightRef = useRef(false);
  const activeRef = useRef(true);
  const itemResetSeqRef = useRef(itemResetSeq);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  useEffect(() => {
    itemResetSeqRef.current = itemResetSeq;
  }, [itemResetSeq]);

  const [skuDrafts, setSkuDrafts] = useState<Record<string, string>>(() => ({
    [initialItem.id]: String(Math.max(1, initialItem.minOrderQty || 1)),
  }));
  const [cartBusy, setCartBusy] = useState(false);
  const [inlineError, setInlineError] = useState("");

  useEffect(() => {
    if (itemResetSeq === 0) return;
    pendingBatchIdemKeyRef.current = null;
    setSkuDrafts({
      [initialItem.id]: String(Math.max(1, initialItem.minOrderQty || 1)),
    });
  }, [itemResetSeq, initialItem.id, initialItem.minOrderQty]);

  useEffect(() => {
    setInlineError("");
  }, [activeId]);

  useEffect(() => {
    if (loadedSeq === 0) return;
    const defaultQty = defaultInitialQty(detail);
    setSkuDrafts((prev) =>
      Object.keys(prev).length > 0 ? prev : { [detail.id]: String(defaultQty) },
    );
  }, [loadedSeq, detail]);

  const clearErrors = () => {
    setInlineError("");
    if (loadError) onClearLoadError();
  };

  const siblings = useMemo(() => detail.siblingSkus ?? [], [detail.siblingSkus]);
  const isMultiSku = !isClearance && siblings.length >= 2;

  const qtyValidationMsg = isMultiSku
    ? ""
    : isTakeAll
      ? detail.available > 0
        ? ""
        : "该整批货源已售罄"
      : validateQuantity(parsedQty, minQty, stepQty, detail.available, unit);

  const tierCols = useMemo(
    () =>
      !isClearance
        ? formatTierColumns(detail.tiers, detail.minOrderQty, unit)
        : [],
    [detail.tiers, detail.minOrderQty, isClearance, unit],
  );
  const matchedTier = useMemo(
    () => (!isClearance ? matchWholesaleTier(detail.tiers, safeQty) : null),
    [detail.tiers, isClearance, safeQty],
  );
  const nextTierHint = useMemo(
    () =>
      !isClearance && !isMultiSku
        ? computeNextTierHint(
            detail.tiers,
            safeQty,
            minQty,
            stepQty,
            detail.available,
          )
        : null,
    [detail.available, detail.tiers, isClearance, isMultiSku, minQty, safeQty, stepQty],
  );
  const matrixSummary = useMemo(
    () =>
      computeProductDetailMatrix({
        isMultiSku,
        siblings,
        skuDrafts,
        mixedPolicy: detail.mixedPolicy,
        unit,
      }),
    [detail.mixedPolicy, isMultiSku, siblings, skuDrafts, unit],
  );

  const handleSelectTierThreshold = (threshold: number) => {
    if (isMultiSku) {
      const targetSku =
        siblings.find((s) => s.listingId === activeId) ?? siblings[0];
      if (targetSku && targetSku.available > 0) {
        const snapped = snapQuantity(
          Math.max(targetSku.minOrderQty || 1, threshold),
          targetSku.minOrderQty || 1,
          targetSku.purchaseStep || 1,
          targetSku.available,
        );
        setSkuDrafts((prev) => ({ ...prev, [targetSku.listingId]: String(snapped) }));
      }
    } else if (detail.available > 0) {
      const snapped = snapQuantity(
        Math.max(minQty, threshold),
        minQty,
        stepQty,
        detail.available,
      );
      onQtyTextChange(String(snapped));
      clearErrors();
    }
  };

  const stepSingleQty = (delta: number) => {
    if (isTakeAll) return;
    onQtyTextChange(
      String(
        stepQuantityByDelta(parsedQty || minQty, delta, minQty, stepQty, detail.available),
      ),
    );
    clearErrors();
  };

  const handleSingleBlur = () => {
    if (isTakeAll) {
      onQtyTextChange("1");
      return;
    }
    onQtyTextChange(
      String(snapQuantity(parsedQty || minQty, minQty, stepQty, detail.available)),
    );
  };

  const stepMatrixSku = (sku: SiblingSkuItem, delta: number) => {
    const next = computeSteppedMatrixQty(
      sku,
      skuDrafts[sku.listingId],
      delta,
      isSkuMinWaived(sku, matrixSummary, detail.mixedPolicy),
    );
    if (next === null) return;
    setSkuDrafts((prev) => ({ ...prev, [sku.listingId]: String(next) }));
    clearErrors();
  };

  const snapMatrixSkuBlur = (sku: SiblingSkuItem) => {
    const snapped = computeSnappedMatrixQty(
      sku,
      skuDrafts[sku.listingId],
      isSkuMinWaived(sku, matrixSummary, detail.mixedPolicy),
    );
    setSkuDrafts((prev) => ({ ...prev, [sku.listingId]: String(snapped) }));
  };

  const triggerBuyNow = () => {
    if (unavailableReason) return;
    const resolved = resolveBuyNowSelections({
      isMultiSku,
      isTakeAll,
      detail,
      parsedQty,
      minQty,
      stepQty,
      unit,
      matrixSummary,
    });
    if (!resolved.ok) {
      setInlineError(resolved.error);
      return;
    }
    clearErrors();
    onBuyNow(resolved.selections);
  };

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
    });
    if (!resolved.ok) {
      setInlineError(resolved.error);
      return;
    }
    const { entries: entriesToAdd, signature } = resolved;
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

  return (
    <div className="sf-detail-trade">
      <ProductDetailPriceBanner
        detail={detail}
        isClearance={isClearance}
        isTakeAll={isTakeAll}
        isMultiSku={isMultiSku}
        loading={loading}
        unit={unit}
        tierCols={tierCols}
        matchedTier={matchedTier}
        mixedBanner={mixedBanner}
        deadlineInfo={deadlineInfo}
        onSelectTierThreshold={handleSelectTierThreshold}
      />

      <div className="sf-detail-meta-rows">
        <ProductDetailDeliveryRow detail={detail} pickupStores={pickupStores} />

        {isMultiSku ? (
          <ProductSkuMatrixPanel
            activeId={activeId}
            detail={detail}
            siblings={siblings}
            skuDrafts={skuDrafts}
            onSelectActiveSku={onSelectActiveSku}
            onChangeSkuDraft={(listingId, value) => {
              setSkuDrafts((prev) => ({ ...prev, [listingId]: value }));
              clearErrors();
            }}
            onStepSku={stepMatrixSku}
            onBlurSku={snapMatrixSkuBlur}
          />
        ) : (
          <ProductSingleQtyPanel
            detail={detail}
            isClearance={isClearance}
            isTakeAll={isTakeAll}
            qtyText={qtyText}
            safeQty={safeQty}
            minQty={minQty}
            stepQty={stepQty}
            unit={unit}
            nextTierHint={nextTierHint}
            onChangeQtyText={(value) => {
              onQtyTextChange(value);
              clearErrors();
            }}
            onStepQty={stepSingleQty}
            onBlurQty={handleSingleBlur}
          />
        )}
      </div>

      <ProductDetailActionBar
        detail={detail}
        isClearance={isClearance}
        isMultiSku={isMultiSku}
        unit={unit}
        activeUnitCents={activeUnitCents}
        estTotalCents={estTotalCents}
        matrixSummary={matrixSummary}
        inlineError={inlineError || loadError}
        qtyValidationMsg={qtyValidationMsg}
        cartBusy={cartBusy}
        onBuyNow={triggerBuyNow}
        onAddCart={() => void triggerAddCart()}
        onOpenBid={onOpenBid}
        onOpenVisit={onOpenVisit}
      />
    </div>
  );
}
