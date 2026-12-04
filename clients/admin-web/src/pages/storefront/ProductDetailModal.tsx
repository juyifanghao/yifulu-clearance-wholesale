import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CategoryOption } from "../../types";
import type {
  BuyerInquirySubTab,
  CatalogDetail,
  CatalogItem,
  CheckoutSelection,
} from "./storefrontTypes";
import {
  catalogImageIds,
  categoryNameOf,
  formatClearanceDeadline,
  formatMixedPolicyBanner,
  itemUnitLabel,
  matchWholesaleTier,
  sortPickupPoints,
  supportsPickup,
} from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import {
  isListingUnavailableError,
  resolveListingUnavailableMessage,
} from "../../domain/listingAvailability";
import { SfIcon } from "./StorefrontIcons";
import { defaultInitialQty } from "./product-detail/productDetailMatrix";
import { ProductDetailGallery } from "./product-detail/ProductDetailGallery";
import { ProductDetailTradePanel } from "./product-detail/ProductDetailTradePanel";
import { ProductDetailShopPanel } from "./product-detail/ProductDetailShopPanel";
import { ProductDetailLowerTabs } from "./product-detail/ProductDetailLowerTabs";
import {
  ProductInquiryDrawer,
  type ProductInquiryDrawerMode,
} from "./product-detail/ProductInquiryDrawer";

export function ProductDetailModal({
  initialItem,
  initialAction,
  categories,
  isLoggedIn,
  onClose,
  onGoHome,
  onSelectCategory,
  onOpenShop,
  onBuyNow,
  onAddBatchToCart,
  onActiveListingChange,
  onListingUnavailable,
  onRequireLogin,
  onOpenMyQuotes,
  onNotify,
}: {
  initialItem: CatalogItem;
  initialAction?: "bid";
  categories: CategoryOption[];
  isLoggedIn: boolean;
  onClose: () => void;
  onGoHome: () => void;
  onSelectCategory: (code: string) => void;
  onOpenShop: (merchantId: string) => void;
  onBuyNow: (selections: CheckoutSelection[]) => void;
  onAddBatchToCart: (
    entries: Array<{ listingId: string; quantity: number }>,
    idempotencyKey?: string,
  ) => Promise<void>;
  onActiveListingChange?: (nextItem: CatalogItem) => void;
  onListingUnavailable?: (listingId: string) => void;
  onRequireLogin: (afterLogin: () => void) => void;
  onOpenMyQuotes: (subTab?: BuyerInquirySubTab) => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [activeId, setActiveId] = useState(initialItem.id);
  const activeIdRef = useRef(initialItem.id);
  const onActiveListingChangeRef = useRef(onActiveListingChange);
  const onListingUnavailableRef = useRef(onListingUnavailable);

  useEffect(() => {
    onActiveListingChangeRef.current = onActiveListingChange;
  }, [onActiveListingChange]);
  useEffect(() => {
    onListingUnavailableRef.current = onListingUnavailable;
  }, [onListingUnavailable]);

  const [detailView, setDetailView] = useState<{
    detail: CatalogDetail;
    loading: boolean;
    loadError: string;
    unavailableReason: string;
    itemResetSeq: number;
    loadedSeq: number;
  }>(() => ({
    detail: initialItem,
    loading: true,
    loadError: "",
    unavailableReason: "",
    itemResetSeq: 0,
    loadedSeq: 0,
  }));
  const {
    detail,
    loading,
    loadError,
    unavailableReason,
    itemResetSeq,
    loadedSeq,
  } = detailView;

  const [qtyText, setQtyText] = useState(() =>
    String(defaultInitialQty(initialItem)),
  );
  const [panelState, setPanelState] = useState<{
    mode: ProductInquiryDrawerMode;
    openToken: number;
  }>(() => ({
    mode: initialAction === "bid" && initialItem.negotiable ? "bid" : "none",
    openToken: 0,
  }));

  const closeInquiryDrawer = useCallback(() => {
    setPanelState((prev) => ({ ...prev, mode: "none" }));
  }, []);

  const handleUnavailableFromChild = useCallback(
    (listingId: string, message?: string) => {
      if (message) {
        setDetailView((prev) => ({ ...prev, unavailableReason: message }));
        setPanelState((prev) => ({ ...prev, mode: "none" }));
      }
      onListingUnavailableRef.current?.(listingId);
    },
    [],
  );

  const clearLoadError = useCallback(() => {
    setDetailView((prev) => (prev.loadError ? { ...prev, loadError: "" } : prev));
  }, []);

  useEffect(() => {
    if (initialItem.id === activeIdRef.current) return;
    activeIdRef.current = initialItem.id;
    setActiveId(initialItem.id);
    setDetailView((prev) => ({
      ...prev,
      detail: initialItem,
      itemResetSeq: prev.itemResetSeq + 1,
    }));
    setPanelState((prev) => ({
      ...prev,
      mode: initialAction === "bid" && initialItem.negotiable ? "bid" : "none",
    }));
  }, [initialItem, initialAction]);

  useEffect(() => {
    let cancelled = false;
    setDetailView((prev) => ({
      ...prev,
      loading: true,
      loadError: "",
      unavailableReason: "",
    }));
    storefrontApi
      .loadCatalogDetail(activeId)
      .then((loaded) => {
        if (cancelled) return;
        activeIdRef.current = loaded.id;
        setDetailView((prev) => ({
          ...prev,
          detail: loaded,
          unavailableReason: "",
          loadedSeq: prev.loadedSeq + 1,
        }));
        setQtyText(String(defaultInitialQty(loaded)));
        onActiveListingChangeRef.current?.(loaded);
      })
      .catch((err) => {
        if (cancelled) return;
        if (isListingUnavailableError(err)) {
          setDetailView((prev) => ({
            ...prev,
            unavailableReason: resolveListingUnavailableMessage(err),
          }));
          setPanelState((prev) => ({ ...prev, mode: "none" }));
          onListingUnavailableRef.current?.(activeId);
          return;
        }
        setDetailView((prev) => ({
          ...prev,
          loadError: translateStorefrontError(err, "商品详情加载失败"),
        }));
      })
      .finally(() => {
        if (!cancelled) {
          setDetailView((prev) => ({ ...prev, loading: false }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  const images = useMemo(() => catalogImageIds(detail), [detail]);
  const isClearance = detail.scene === "CLEARANCE";
  const isTakeAll = isClearance && detail.saleMode === "TAKE_ALL";
  const unit = itemUnitLabel(detail);
  const minQty = isTakeAll ? 1 : Math.max(1, detail.minOrderQty || 1);
  const stepQty = isTakeAll ? 1 : Math.max(1, detail.purchaseStep || 1);
  const parsedQty = Number(qtyText);
  const safeQty =
    Number.isInteger(parsedQty) && parsedQty > 0 ? parsedQty : minQty;

  const matchedTier = useMemo(
    () => (!isClearance ? matchWholesaleTier(detail.tiers, safeQty) : null),
    [detail.tiers, isClearance, safeQty],
  );
  const activeUnitCents = matchedTier
    ? matchedTier.unitPriceCents
    : detail.priceCents;
  const estTotalCents = activeUnitCents * (isTakeAll ? 1 : safeQty);

  const pickupStores = useMemo(
    () => (supportsPickup(detail) ? sortPickupPoints(detail.pickupPoints) : []),
    [detail],
  );
  const mixedBanner = useMemo(
    () => (!isClearance ? formatMixedPolicyBanner(detail.mixedPolicy, unit) : ""),
    [detail.mixedPolicy, isClearance, unit],
  );
  const deadlineInfo = useMemo(
    () => (isClearance ? formatClearanceDeadline(detail.expiresAt) : null),
    [detail.expiresAt, isClearance],
  );

  return (
    <div className="sf-detail-page sf-container">
      <div className="sf-detail-page-nav">
        <button type="button" className="sf-back-btn" onClick={onClose}>
          <SfIcon name="chevronLeft" size={18} />
          返回商品列表
        </button>

        <nav className="sf-detail-crumb" aria-label="商品面包屑路径">
          <button type="button" onClick={onGoHome}>
            商城首页
          </button>
          <span>&gt;</span>
          <button type="button" onClick={() => onSelectCategory(detail.category)}>
            {categoryNameOf(detail.category, categories)}
          </button>
          <span>&gt;</span>
          <span className="sf-crumb-current">{detail.title}</span>
        </nav>
      </div>

      {unavailableReason ? (
        <div
          className="sf-state-box sf-state-error"
          role="alert"
          data-testid="product-unavailable-state"
        >
          <h3>该商品已下架或不存在</h3>
          <p>{unavailableReason}</p>
          <p>当前商品状态已发生变更，商城货源目录已自动同步最新状态。</p>
          <div className="sf-foot-btn-pair">
            <button type="button" className="sf-btn sf-btn-primary" onClick={onGoHome}>
              返回商城首页
            </button>
            <button type="button" className="sf-btn sf-btn-outline" onClick={onClose}>
              返回商品列表
            </button>
          </div>
        </div>
      ) : (
        <section className="sf-detail-card">
          <div className="sf-detail-main-grid">
            <ProductDetailGallery
              listingId={detail.id}
              category={detail.category}
              title={detail.title}
              images={images}
              resetSeq={loadedSeq}
            />

            <ProductDetailTradePanel
              initialItem={initialItem}
              activeId={activeId}
              detail={detail}
              loading={loading}
              loadError={loadError}
              unavailableReason={unavailableReason}
              itemResetSeq={itemResetSeq}
              loadedSeq={loadedSeq}
              isClearance={isClearance}
              isTakeAll={isTakeAll}
              unit={unit}
              minQty={minQty}
              stepQty={stepQty}
              qtyText={qtyText}
              parsedQty={parsedQty}
              safeQty={safeQty}
              estTotalCents={estTotalCents}
              activeUnitCents={activeUnitCents}
              mixedBanner={mixedBanner}
              deadlineInfo={deadlineInfo}
              pickupStores={pickupStores}
              isLoggedIn={isLoggedIn}
              onQtyTextChange={setQtyText}
              onSelectActiveSku={(listingId) => {
                if (listingId !== activeId) {
                  activeIdRef.current = listingId;
                  setActiveId(listingId);
                }
              }}
              onClearLoadError={clearLoadError}
              onBuyNow={onBuyNow}
              onAddBatchToCart={onAddBatchToCart}
              onListingUnavailable={handleUnavailableFromChild}
              onRequireLogin={onRequireLogin}
              onOpenBid={() =>
                setPanelState((prev) => ({
                  mode: "bid",
                  openToken: prev.openToken + 1,
                }))
              }
              onOpenVisit={() =>
                setPanelState((prev) => ({
                  mode: "visit",
                  openToken: prev.openToken + 1,
                }))
              }
              onNotify={onNotify}
            />

            <ProductDetailShopPanel
              detail={detail}
              pickupStores={pickupStores}
              onOpenShop={onOpenShop}
            />
          </div>

          <ProductDetailLowerTabs
            key={itemResetSeq}
            detail={detail}
            isClearance={isClearance}
            unit={unit}
            minQty={minQty}
            stepQty={stepQty}
            mixedBanner={mixedBanner}
            deadlineInfo={deadlineInfo}
          />
        </section>
      )}

      <ProductInquiryDrawer
        key={`${activeId}:${itemResetSeq}`}
        mode={panelState.mode}
        openToken={panelState.openToken}
        hidden={Boolean(unavailableReason)}
        detail={detail}
        isTakeAll={isTakeAll}
        safeQty={safeQty}
        parsedQty={parsedQty}
        minQty={minQty}
        stepQty={stepQty}
        unit={unit}
        estTotalCents={estTotalCents}
        isLoggedIn={isLoggedIn}
        onClose={closeInquiryDrawer}
        onRequireLogin={onRequireLogin}
        onOpenMyQuotes={onOpenMyQuotes}
        onUnavailable={handleUnavailableFromChild}
        onNotify={onNotify}
      />
    </div>
  );
}
