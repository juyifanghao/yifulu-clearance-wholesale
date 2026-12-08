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
import { useShopLogoRef } from "./product-detail/useShopLogoRef";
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
  const lastValidIdRef = useRef<string>(initialItem.id);
  const loadSourceRef = useRef<"initial" | "sibling">("initial");
  const skipFetchIdRef = useRef<string | null>(null);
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

  const [delistedSiblingIds, setDelistedSiblingIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [siblingNotice, setSiblingNotice] = useState("");
  const [qtyText, setQtyText] = useState(() =>
    String(defaultInitialQty(initialItem)),
  );
  const [panelState, setPanelState] = useState<{
    mode: ProductInquiryDrawerMode;
    openToken: number;
  }>(() => ({
    mode:
      initialAction === "bid" &&
      initialItem.negotiable &&
      initialItem.available > 0
        ? "bid"
        : "none",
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
    loadSourceRef.current = "initial";
    lastValidIdRef.current = initialItem.id;
    skipFetchIdRef.current = null;
    activeIdRef.current = initialItem.id;
    setActiveId(initialItem.id);
    setDelistedSiblingIds(new Set());
    setSiblingNotice("");
    setDetailView((prev) => ({
      ...prev,
      detail: initialItem,
      itemResetSeq: prev.itemResetSeq + 1,
    }));
    setPanelState((prev) => ({
      ...prev,
      mode:
        initialAction === "bid" &&
        initialItem.negotiable &&
        initialItem.available > 0
          ? "bid"
          : "none",
    }));
  }, [initialItem, initialAction]);

  useEffect(() => {
    if (skipFetchIdRef.current === activeId) {
      skipFetchIdRef.current = null;
      return;
    }
    let cancelled = false;
    const targetId = activeId;
    const isSiblingSwitch = loadSourceRef.current === "sibling";
    const rollbackId = lastValidIdRef.current;

    setDetailView((prev) => ({
      ...prev,
      loading: true,
      loadError: "",
      unavailableReason: isSiblingSwitch ? prev.unavailableReason : "",
    }));
    storefrontApi
      .loadCatalogDetail(targetId)
      .then((loaded) => {
        if (cancelled) return;
        loadSourceRef.current = "initial";
        lastValidIdRef.current = loaded.id;
        activeIdRef.current = loaded.id;
        setDetailView((prev) => ({
          ...prev,
          detail: loaded,
          unavailableReason: "",
          loadedSeq: prev.loadedSeq + 1,
        }));
        setQtyText(String(defaultInitialQty(loaded)));
        if (loaded.scene === "CLEARANCE" && loaded.available <= 0) {
          setPanelState((prev) =>
            prev.mode === "none" ? prev : { ...prev, mode: "none" },
          );
        }
        onActiveListingChangeRef.current?.(loaded);
      })
      .catch((err) => {
        if (cancelled) return;
        if (isListingUnavailableError(err)) {
          if (isSiblingSwitch && rollbackId && rollbackId !== targetId) {
            loadSourceRef.current = "initial";
            skipFetchIdRef.current = rollbackId;
            activeIdRef.current = rollbackId;
            setActiveId(rollbackId);
            setDelistedSiblingIds((prev) => {
              const next = new Set(prev);
              next.add(targetId);
              return next;
            });
            setSiblingNotice("所选规格已下架，请选购其他在售规格");
            onListingUnavailableRef.current?.(targetId);
            return;
          }
          setDetailView((prev) => ({
            ...prev,
            unavailableReason: resolveListingUnavailableMessage(err),
          }));
          setPanelState((prev) => ({ ...prev, mode: "none" }));
          onListingUnavailableRef.current?.(targetId);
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

  const shopLogoRef = useShopLogoRef(detail.merchantId);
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
              delistedSiblingIds={delistedSiblingIds}
              siblingNotice={siblingNotice}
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
                if (delistedSiblingIds.has(listingId)) {
                  setSiblingNotice("所选规格已下架，请选购其他在售规格");
                  return;
                }
                if (listingId !== activeId) {
                  loadSourceRef.current = "sibling";
                  setSiblingNotice("");
                  activeIdRef.current = listingId;
                  setActiveId(listingId);
                }
              }}
              onClearLoadError={clearLoadError}
              onBuyNow={onBuyNow}
              onAddBatchToCart={onAddBatchToCart}
              onListingUnavailable={handleUnavailableFromChild}
              onRequireLogin={onRequireLogin}
              onOpenBid={() => {
                if (isClearance && detail.available <= 0) return;
                setPanelState((prev) => ({
                  mode: "bid",
                  openToken: prev.openToken + 1,
                }));
              }}
              onOpenVisit={() => {
                if (isClearance && detail.available <= 0) return;
                setPanelState((prev) => ({
                  mode: "visit",
                  openToken: prev.openToken + 1,
                }));
              }}
              onNotify={onNotify}
            />

            <ProductDetailShopPanel
              detail={detail}
              shopLogoRef={shopLogoRef}
              isClearance={isClearance}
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
