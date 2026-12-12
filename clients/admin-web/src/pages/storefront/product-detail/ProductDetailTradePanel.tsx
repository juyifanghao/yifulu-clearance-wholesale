import { useEffect, useMemo, useState } from "react";
import {
  computeNextTierHint,
  formatClearanceDeadline,
  formatTierColumns,
  matchWholesaleTier,
  snapQuantity,
  stepQuantityByDelta,
} from "../storefrontFormat";
import type {
  CartView,
  CatalogDetail,
  CatalogItem,
  CheckoutSelection,
  PickupPointItem,
  SiblingSkuItem,
} from "../storefrontTypes";
import { ProductDetailActionBar } from "./ProductDetailActionBar";
import {
  ProductDetailDeliveryRow,
  ProductDetailPriceBanner,
} from "./ProductDetailPriceBanner";
import { ProductSingleQtyPanel } from "./ProductSingleQtyPanel";
import { ProductSkuMatrixPanel } from "./ProductSkuMatrixPanel";
import {
  computeProductDetailMatrix,
  computeSnappedMatrixQty,
  computeSteppedMatrixQty,
  evaluateSingleSkuQty,
  initialSkuDraftsForItem,
  isSkuMinWaived,
  isSkuMixedWaivedForCart,
  isWholesaleSkuPurchasable,
  resolveBuyNowSelections,
  sanitizeSkuDrafts,
  snapSingleSkuQty,
} from "./productDetailMatrix";
import { useProductDetailCartAction } from "./useProductDetailCartAction";

interface ProductDetailTradePanelProps {
  initialItem: Pick<
    CatalogItem,
    | "id"
    | "available"
    | "availability"
    | "minOrderQty"
    | "purchaseStep"
    | "mixedGroupId"
    | "mixedPolicy"
  >;
  activeId: string;
  detail: CatalogDetail;
  loading: boolean;
  loadError: string;
  unavailableReason: string;
  delistedSiblingIds?: ReadonlySet<string>;
  siblingNotice?: string;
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
  cart?: CartView | null;
  onQtyTextChange: (value: string) => void;
  onSelectActiveSku: (listingId: string) => void;
  onClearLoadError: () => void;
  onRetryLoadDetail?: () => void;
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
  delistedSiblingIds,
  siblingNotice,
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
  cart,
  onQtyTextChange,
  onSelectActiveSku,
  onClearLoadError,
  onRetryLoadDetail,
  onBuyNow,
  onAddBatchToCart,
  onListingUnavailable,
  onRequireLogin,
  onOpenBid,
  onOpenVisit,
  onNotify,
}: ProductDetailTradePanelProps) {
  const [skuDrafts, setSkuDrafts] = useState<Record<string, string>>(() =>
    initialSkuDraftsForItem(initialItem),
  );
  const [inlineError, setInlineError] = useState("");

  useEffect(() => {
    if (itemResetSeq === 0) return;
    setSkuDrafts(initialSkuDraftsForItem(initialItem));
  }, [itemResetSeq, initialItem]);

  useEffect(() => {
    setInlineError("");
  }, [activeId]);

  const clearErrors = () => {
    setInlineError("");
    if (loadError) onClearLoadError();
  };

  const siblings = useMemo(
    () => detail.siblingSkus ?? [],
    [detail.siblingSkus],
  );
  const isMultiSku = !isClearance && siblings.length >= 2;

  useEffect(() => {
    if (
      loadedSeq === 0 &&
      (!delistedSiblingIds || delistedSiblingIds.size === 0)
    ) {
      return;
    }
    setSkuDrafts((prev) =>
      sanitizeSkuDrafts(prev, detail, siblings, delistedSiblingIds),
    );
  }, [loadedSeq, detail, siblings, delistedSiblingIds]);

  const singleQtyEval = useMemo(
    () =>
      evaluateSingleSkuQty({
        detail,
        isClearance,
        isTakeAll,
        parsedQty,
        minQty,
        stepQty,
        unit,
      }),
    [detail, isClearance, isTakeAll, minQty, parsedQty, stepQty, unit],
  );
  const qtyValidationMsg = isMultiSku
    ? ""
    : isClearance
      ? singleQtyEval.buyNowError
      : singleQtyEval.addCartError;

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
    [
      detail.available,
      detail.tiers,
      isClearance,
      isMultiSku,
      minQty,
      safeQty,
      stepQty,
    ],
  );
  const matrixSummary = useMemo(
    () =>
      computeProductDetailMatrix({
        isMultiSku,
        siblings,
        skuDrafts,
        mixedPolicy: detail.mixedPolicy,
        unit,
        delistedSiblingIds,
      }),
    [
      delistedSiblingIds,
      detail.mixedPolicy,
      isMultiSku,
      siblings,
      skuDrafts,
      unit,
    ],
  );

  const handleSelectTierThreshold = (targetQty: number) => {
    if (isMultiSku) {
      const targetSku =
        siblings.find((s) => s.listingId === activeId) ?? siblings[0];
      if (
        targetSku &&
        isWholesaleSkuPurchasable(
          targetSku,
          detail.mixedPolicy,
          delistedSiblingIds,
        )
      ) {
        const snapped = snapQuantity(
          Math.max(targetSku.minOrderQty || 1, targetQty),
          targetSku.minOrderQty || 1,
          targetSku.purchaseStep || 1,
          targetSku.available,
          isSkuMixedWaivedForCart(targetSku, detail.mixedPolicy),
        );
        setSkuDrafts((prev) => ({
          ...prev,
          [targetSku.listingId]: String(snapped),
        }));
      }
    } else if (detail.available > 0) {
      const snapped = snapQuantity(
        Math.max(minQty, targetQty),
        minQty,
        stepQty,
        detail.available,
        singleQtyEval.singleWaiveMin,
      );
      onQtyTextChange(String(snapped));
      clearErrors();
    }
  };

  const stepSingleQty = (delta: number) => {
    if (isTakeAll) return;
    const floor = singleQtyEval.cartMinQty;
    const current =
      parsedQty || (singleQtyEval.singleWaiveMin ? floor : minQty);
    onQtyTextChange(
      String(
        stepQuantityByDelta(current, delta, floor, stepQty, detail.available),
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
      String(
        snapSingleSkuQty(
          parsedQty,
          singleQtyEval.cartMinQty,
          minQty,
          stepQty,
          detail.available,
          singleQtyEval.singleWaiveMin,
        ),
      ),
    );
  };

  const shouldWaiveMatrixSku = (sku: SiblingSkuItem) =>
    isSkuMinWaived(sku, matrixSummary, detail.mixedPolicy) ||
    (sku.available < Math.max(1, sku.minOrderQty || 1) &&
      isSkuMixedWaivedForCart(sku, detail.mixedPolicy));

  const stepMatrixSku = (sku: SiblingSkuItem, delta: number) => {
    const next = computeSteppedMatrixQty(
      sku,
      skuDrafts[sku.listingId],
      delta,
      shouldWaiveMatrixSku(sku),
    );
    if (next === null) return;
    setSkuDrafts((prev) => ({ ...prev, [sku.listingId]: String(next) }));
    clearErrors();
  };

  const snapMatrixSkuBlur = (sku: SiblingSkuItem) => {
    const snapped = computeSnappedMatrixQty(
      sku,
      skuDrafts[sku.listingId],
      shouldWaiveMatrixSku(sku),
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
      singleWaiveMin: singleQtyEval.singleWaiveMin,
    });
    if (!resolved.ok) {
      setInlineError(resolved.error);
      return;
    }
    clearErrors();
    onBuyNow(resolved.selections);
  };

  const { cartBusy, triggerAddCart } = useProductDetailCartAction({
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
    singleWaiveMin: singleQtyEval.singleWaiveMin,
    cartMinQty: singleQtyEval.cartMinQty,
    isLoggedIn,
    clearErrors,
    setInlineError,
    onAddBatchToCart,
    onListingUnavailable,
    onRequireLogin,
    onNotify,
  });

  return (
    <div className="flex flex-col justify-between gap-4">
      <div className="space-y-4">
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

        <div className="space-y-3">
          <ProductDetailDeliveryRow
            detail={detail}
            pickupStores={pickupStores}
          />

          {isMultiSku ? (
            <ProductSkuMatrixPanel
              activeId={activeId}
              detail={detail}
              siblings={siblings}
              skuDrafts={skuDrafts}
              delistedSiblingIds={delistedSiblingIds}
              siblingNotice={siblingNotice}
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
              inputMinQty={singleQtyEval.cartMinQty}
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
        loadError={loadError}
        onRetryLoadDetail={onRetryLoadDetail}
        qtyValidationMsg={qtyValidationMsg}
        waiveCartHint={isMultiSku ? "" : singleQtyEval.waiveCartHint}
        canBuyNowSingle={singleQtyEval.canBuyNow}
        canAddCartSingle={singleQtyEval.canAddCart}
        cartBusy={cartBusy}
        onBuyNow={triggerBuyNow}
        onAddCart={() => void triggerAddCart()}
        onOpenBid={onOpenBid}
        onOpenVisit={onOpenVisit}
      />
    </div>
  );
}
