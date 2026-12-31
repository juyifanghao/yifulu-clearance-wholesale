import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft } from "lucide-react";
import type { FlawHotspotDTO } from "../../generated/contracts";
import {
  isListingUnavailableError,
  resolveListingUnavailableMessage,
} from "../../domain/listingAvailability";
import type { CategoryOption } from "../../types";
import {
  SF_BTN_OUTLINE,
  SF_BTN_PRIMARY,
  SF_CONTAINER,
  SF_STATE_BOX,
} from "./StorefrontPrimitives";
import { ProductDetailGallery } from "./product-detail/ProductDetailGallery";
import { ProductDetailLowerTabs } from "./product-detail/ProductDetailLowerTabs";
import { ProductDetailShopPanel } from "./product-detail/ProductDetailShopPanel";
import { ProductDetailTradePanel } from "./product-detail/ProductDetailTradePanel";
import {
  ProductInquiryDrawer,
  type ProductInquiryDrawerMode,
} from "./product-detail/ProductInquiryDrawer";
import { defaultInitialQty } from "./product-detail/productDetailMatrix";
import {
  useShopLogoRef,
  useShopTaxPolicy,
} from "./product-detail/useShopLogoRef";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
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
import type {
  BuyerInquirySubTab,
  CartView,
  CatalogDetail,
  CatalogItem,
  CheckoutSelection,
} from "./storefrontTypes";

export function ProductDetailModal({
  initialItem,
  hydratedListingId,
  hydratedDataUpdatedAt,
  initialAction,
  categories,
  isLoggedIn,
  cart,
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
  hydratedListingId?: string;
  hydratedDataUpdatedAt?: number;
  initialAction?: "bid";
  categories: CategoryOption[];
  isLoggedIn: boolean;
  cart?: CartView | null;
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
  const consumedHydratedIdRef = useRef<string | null>(null);
  const lastAppliedHydratedUpdatedAtRef = useRef<number | undefined>(
    hydratedDataUpdatedAt,
  );
  const hydratedListingIdRef = useRef(hydratedListingId);
  const hydratedDataUpdatedAtRef = useRef(hydratedDataUpdatedAt);
  const onActiveListingChangeRef = useRef(onActiveListingChange);
  const onListingUnavailableRef = useRef(onListingUnavailable);

  useEffect(() => {
    hydratedListingIdRef.current = hydratedListingId;
  }, [hydratedListingId]);
  useEffect(() => {
    hydratedDataUpdatedAtRef.current = hydratedDataUpdatedAt;
  }, [hydratedDataUpdatedAt]);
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
    loading: hydratedListingId !== initialItem.id,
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
  const [retrySeq, setRetrySeq] = useState(0);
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
    setDetailView((prev) =>
      prev.loadError ? { ...prev, loadError: "" } : prev,
    );
  }, []);

  const retryLoadDetail = useCallback(() => {
    loadSourceRef.current = "initial";
    setSiblingNotice("");
    setDetailView((prev) => ({ ...prev, loadError: "" }));
    setRetrySeq((n) => n + 1);
  }, []);

  useEffect(() => {
    if (initialItem.id === activeIdRef.current) return;
    loadSourceRef.current = "initial";
    lastValidIdRef.current = initialItem.id;
    skipFetchIdRef.current = null;
    activeIdRef.current = initialItem.id;
    lastAppliedHydratedUpdatedAtRef.current = hydratedDataUpdatedAtRef.current;
    setActiveId(initialItem.id);
    setDelistedSiblingIds(new Set());
    setSiblingNotice("");
    setQtyText(String(defaultInitialQty(initialItem)));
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
    if (
      !hydratedListingId ||
      hydratedListingId !== activeIdRef.current ||
      initialItem.id !== activeIdRef.current ||
      !hydratedDataUpdatedAt ||
      hydratedDataUpdatedAt === lastAppliedHydratedUpdatedAtRef.current
    ) {
      return;
    }
    lastAppliedHydratedUpdatedAtRef.current = hydratedDataUpdatedAt;
    setDetailView((prev) => ({
      ...prev,
      detail: initialItem,
      loading: false,
      unavailableReason: "",
      loadedSeq: prev.loadedSeq + 1,
    }));
    if (initialItem.scene === "CLEARANCE" && initialItem.available <= 0) {
      setPanelState((prev) =>
        prev.mode === "none" ? prev : { ...prev, mode: "none" },
      );
    }
  }, [hydratedDataUpdatedAt, hydratedListingId, initialItem]);

  useEffect(() => {
    if (skipFetchIdRef.current === activeId) {
      skipFetchIdRef.current = null;
      return;
    }
    if (
      retrySeq === 0 &&
      hydratedListingIdRef.current &&
      hydratedListingIdRef.current === activeId &&
      consumedHydratedIdRef.current !== activeId
    ) {
      consumedHydratedIdRef.current = activeId;
      setDetailView((prev) =>
        prev.loading ? { ...prev, loading: false } : prev,
      );
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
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
      .loadCatalogDetail(targetId, controller.signal)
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
        if (cancelled || controller.signal.aborted) return;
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
        if (isSiblingSwitch && rollbackId && rollbackId !== targetId) {
          loadSourceRef.current = "initial";
          skipFetchIdRef.current = rollbackId;
          activeIdRef.current = rollbackId;
          setActiveId(rollbackId);
          setSiblingNotice("规格详情加载失败，请重试");
          return;
        }
        setDetailView((prev) => ({
          ...prev,
          loadError: translateStorefrontError(err, "商品详情加载失败，请重试"),
        }));
      })
      .finally(() => {
        if (!cancelled) {
          setDetailView((prev) => ({ ...prev, loading: false }));
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeId, retrySeq]);

  const shopLogoRef = useShopLogoRef(detail.merchantId);
  const shopTaxPolicy = useShopTaxPolicy(detail.merchantId);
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
    () =>
      !isClearance ? formatMixedPolicyBanner(detail.mixedPolicy, unit) : "",
    [detail.mixedPolicy, isClearance, unit],
  );
  const deadlineInfo = useMemo(
    () => (isClearance ? formatClearanceDeadline(detail.expiresAt) : null),
    [detail.expiresAt, isClearance],
  );
  const clearanceFlawHotspots = useMemo(
    () =>
      isClearance
        ? ((
            detail.disclosure as
              | { flawHotspots?: ReadonlyArray<FlawHotspotDTO> | null }
              | undefined
          )?.flawHotspots ?? undefined)
        : undefined,
    [detail.disclosure, isClearance],
  );

  return (
    <div className={`${SF_CONTAINER} space-y-4 pt-3`}>
      <div
        className="sticky z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface/95 px-4 py-2.5 backdrop-blur-xs"
        style={{ top: "var(--sf-header-height, 0px)" }}
      >
        <button
          type="button"
          className="inline-flex items-center gap-1 text-console font-semibold text-ink-storefront hover:text-brand-storefront"
          onClick={onClose}
        >
          <ChevronLeft size={18} />
          返回商品列表
        </button>

        <nav
          className="flex flex-wrap items-center gap-1.5 text-dense text-ink-muted"
          aria-label="商品面包屑路径"
        >
          <button
            type="button"
            className="hover:text-brand-storefront"
            onClick={onGoHome}
          >
            商城首页
          </button>
          <span>&gt;</span>
          <button
            type="button"
            className="hover:text-brand-storefront"
            onClick={() => onSelectCategory(detail.category)}
          >
            {categoryNameOf(detail.category, categories)}
          </button>
          <span>&gt;</span>
          <span className="max-w-[260px] truncate font-medium text-ink-storefront">
            {detail.title}
          </span>
        </nav>
      </div>

      {unavailableReason ? (
        <div
          className={`${SF_STATE_BOX} border-red-200`}
          role="alert"
          data-testid="product-unavailable-state"
        >
          <h3 className="text-lg font-bold text-ink-storefront">
            该商品已下架或不存在
          </h3>
          <p className="text-console font-medium text-status-danger">
            {unavailableReason}
          </p>
          <p className="text-dense text-ink-muted">
            当前商品状态已发生变更，商城货源目录已自动同步最新状态。
          </p>
          <div className="mt-2 flex items-center gap-3">
            <button type="button" className={SF_BTN_PRIMARY} onClick={onGoHome}>
              返回商城首页
            </button>
            <button type="button" className={SF_BTN_OUTLINE} onClick={onClose}>
              返回商品列表
            </button>
          </div>
        </div>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
          <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-[340px_minmax(0,1fr)] xl:grid-cols-[360px_minmax(0,1fr)_244px]">
            <ProductDetailGallery
              listingId={detail.id}
              category={detail.category}
              title={detail.title}
              images={images}
              resetSeq={loadedSeq}
              flawHotspots={clearanceFlawHotspots}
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
              cart={cart}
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
              onRetryLoadDetail={retryLoadDetail}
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

            <div className="lg:col-span-2 xl:col-span-1 [&>aside]:h-full">
              <ProductDetailShopPanel
                detail={detail}
                shopLogoRef={shopLogoRef}
                taxPolicy={shopTaxPolicy}
                isClearance={isClearance}
                pickupStores={pickupStores}
                onOpenShop={onOpenShop}
              />
            </div>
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
