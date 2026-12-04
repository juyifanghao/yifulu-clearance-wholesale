import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CategoryOption } from "../../types";
import type {
  BuyerInquirySubTab,
  CatalogDetail,
  CatalogItem,
  CheckoutSelection,
  SiblingSkuItem,
} from "./storefrontTypes";
import {
  availabilityLabelOf,
  catalogImageIds,
  categoryNameOf,
  computeNextTierHint,
  conditionLabelOf,
  formatClearanceDeadline,
  formatMixedPolicyBanner,
  formatSpecSummary,
  formatTierColumns,
  formatYuan,
  fulfillmentModeInfo,
  itemUnitLabel,
  matchWholesaleTier,
  saleModeLabelOf,
  snapQuantity,
  sortPickupPoints,
  stepQuantityByDelta,
  supportsPickup,
  supportsShipping,
  validateQuantity,
} from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import {
  isListingUnavailableError,
  resolveListingUnavailableMessage,
} from "../../domain/listingAvailability";
import {
  PriceDisplay,
  ProductPhoto,
  SellerBadge,
  SfIcon,
} from "./StorefrontIcons";
import {
  computeProductDetailMatrix,
  computeSnappedMatrixQty,
  computeSteppedMatrixQty,
  defaultInitialQty,
  skuLabelOf,
} from "./product-detail/productDetailMatrix";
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
  const pendingBatchIdemKeyRef = useRef<{
    signature: string;
    key: string;
  } | null>(null);

  useEffect(() => {
    onActiveListingChangeRef.current = onActiveListingChange;
  }, [onActiveListingChange]);
  useEffect(() => {
    onListingUnavailableRef.current = onListingUnavailable;
  }, [onListingUnavailable]);
  const [detailView, setDetailView] = useState<{
    detail: CatalogDetail;
    loading: boolean;
    unavailableReason: string;
    itemResetSeq: number;
  }>(() => ({
    detail: initialItem,
    loading: true,
    unavailableReason: "",
    itemResetSeq: 0,
  }));
  const { detail, loading, unavailableReason, itemResetSeq } = detailView;
  const [activeImageIdx, setActiveImageIdx] = useState(0);

  // Single-SKU / Clearance quantity
  const [qtyText, setQtyText] = useState(() =>
    String(defaultInitialQty(initialItem)),
  );

  // Multi-SKU Batch Purchase Matrix quantities: listingId -> string
  const [skuDrafts, setSkuDrafts] = useState<Record<string, string>>(() => ({
    [initialItem.id]: String(Math.max(1, initialItem.minOrderQty || 1)),
  }));

  const [cartBusy, setCartBusy] = useState(false);

  // Slide / Popover Drawer mode for Bid & Viewing Appointment
  const [panelState, setPanelState] = useState<{
    mode: ProductInquiryDrawerMode;
    openToken: number;
  }>(() => ({
    mode: initialAction === "bid" && initialItem.negotiable ? "bid" : "none",
    openToken: 0,
  }));
  const [inlineError, setInlineError] = useState("");

  const closeInquiryDrawer = useCallback(() => {
    setPanelState((prev) => ({ ...prev, mode: "none" }));
  }, []);

  const handleDrawerUnavailable = useCallback(
    (listingId: string, message: string) => {
      setDetailView((prev) => ({ ...prev, unavailableReason: message }));
      setPanelState((prev) => ({ ...prev, mode: "none" }));
      onListingUnavailableRef.current?.(listingId);
    },
    [],
  );

  useEffect(() => {
    if (initialItem.id === activeIdRef.current) {
      return;
    }
    activeIdRef.current = initialItem.id;
    pendingBatchIdemKeyRef.current = null;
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
    setSkuDrafts({
      [initialItem.id]: String(Math.max(1, initialItem.minOrderQty || 1)),
    });
  }, [initialItem, initialAction]);

  useEffect(() => {
    let cancelled = false;
    setDetailView((prev) => ({ ...prev, loading: true, unavailableReason: "" }));
    setInlineError("");
    storefrontApi
      .loadCatalogDetail(activeId)
      .then((loaded) => {
        if (cancelled) return;
        activeIdRef.current = loaded.id;
        setDetailView((prev) => ({
          ...prev,
          detail: loaded,
          unavailableReason: "",
        }));
        setActiveImageIdx(0);
        const defaultQty = defaultInitialQty(loaded);
        setQtyText(String(defaultQty));
        setSkuDrafts((prev) => {
          if (Object.keys(prev).length > 0) return prev;
          return { [loaded.id]: String(defaultQty) };
        });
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
        setInlineError(translateStorefrontError(err, "商品详情加载失败"));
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
  const siblings = useMemo(() => detail.siblingSkus ?? [], [detail.siblingSkus]);
  const isMultiSku = !isClearance && siblings.length >= 2;

  const unit = itemUnitLabel(detail);
  const minQty = isTakeAll ? 1 : Math.max(1, detail.minOrderQty || 1);
  const stepQty = isTakeAll ? 1 : Math.max(1, detail.purchaseStep || 1);
  const parsedQty = Number(qtyText);
  const safeQty =
    Number.isInteger(parsedQty) && parsedQty > 0 ? parsedQty : minQty;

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

  const activeUnitCents = matchedTier
    ? matchedTier.unitPriceCents
    : detail.priceCents;
  const estTotalCents = activeUnitCents * (isTakeAll ? 1 : safeQty);

  // Multi-SKU live matrix summary & validation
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

  const pickupStores = useMemo(() => {
    if (!supportsPickup(detail)) return [];
    return sortPickupPoints(detail.pickupPoints);
  }, [detail]);

  const mixedBanner = useMemo(
    () =>
      !isClearance ? formatMixedPolicyBanner(detail.mixedPolicy, unit) : "",
    [detail.mixedPolicy, isClearance, unit],
  );

  const deadlineInfo = useMemo(
    () => (isClearance ? formatClearanceDeadline(detail.expiresAt) : null),
    [detail.expiresAt, isClearance],
  );

  const stepSingleQty = (delta: number) => {
    if (isTakeAll) return;
    const next = stepQuantityByDelta(
      parsedQty || minQty,
      delta,
      minQty,
      stepQty,
      detail.available,
    );
    setQtyText(String(next));
    setInlineError("");
  };

  const handleSingleBlur = () => {
    if (isTakeAll) {
      setQtyText("1");
      return;
    }
    const snapped = snapQuantity(
      parsedQty || minQty,
      minQty,
      stepQty,
      detail.available,
    );
    setQtyText(String(snapped));
  };

  const stepMatrixSku = (sku: SiblingSkuItem, delta: number) => {
    const next = computeSteppedMatrixQty(
      sku,
      skuDrafts[sku.listingId],
      delta,
      matrixSummary.waiveMin,
    );
    if (next === null) return;
    setSkuDrafts((prev) => ({ ...prev, [sku.listingId]: String(next) }));
    setInlineError("");
  };

  const snapMatrixSkuBlur = (sku: SiblingSkuItem) => {
    const snapped = computeSnappedMatrixQty(
      sku,
      skuDrafts[sku.listingId],
      matrixSummary.waiveMin,
    );
    setSkuDrafts((prev) => ({ ...prev, [sku.listingId]: String(snapped) }));
  };

  const triggerBuyNow = () => {
    if (unavailableReason) return;
    if (isMultiSku) {
      if (matrixSummary.buyNowError) {
        setInlineError(matrixSummary.buyNowError);
        return;
      }
      setInlineError("");
      onBuyNow(
        matrixSummary.entries.map((e) => ({
          listingId: e.sku.listingId,
          quantity: e.qty,
          quotationId: "",
        })),
      );
      return;
    }

    const finalQty = isTakeAll
      ? 1
      : snapQuantity(parsedQty || minQty, minQty, stepQty, detail.available);
    const err = isTakeAll
      ? detail.available > 0
        ? ""
        : "该批次已售罄"
      : validateQuantity(finalQty, minQty, stepQty, detail.available, unit);
    if (err) {
      setInlineError(err);
      return;
    }
    setInlineError("");
    onBuyNow([{ listingId: detail.id, quantity: finalQty, quotationId: "" }]);
  };

  const triggerAddCart = async () => {
    if (unavailableReason) return;
    let entriesToAdd: Array<{ listingId: string; quantity: number }> = [];
    if (isMultiSku) {
      if (matrixSummary.addCartError) {
        setInlineError(matrixSummary.addCartError);
        return;
      }
      entriesToAdd = matrixSummary.entries.map((e) => ({
        listingId: e.sku.listingId,
        quantity: e.qty,
      }));
    } else {
      const finalQty = snapQuantity(
        parsedQty || minQty,
        minQty,
        stepQty,
        detail.available,
      );
      const err = validateQuantity(
        finalQty,
        minQty,
        stepQty,
        detail.available,
        unit,
      );
      if (err) {
        setInlineError(err);
        return;
      }
      entriesToAdd = [{ listingId: detail.id, quantity: finalQty }];
    }

    const signature = entriesToAdd
      .map((e) => `${e.listingId}:${e.quantity}`)
      .join(",");
    if (pendingBatchIdemKeyRef.current?.signature !== signature) {
      const nextKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      pendingBatchIdemKeyRef.current = { signature, key: nextKey };
    }
    const idemKey = pendingBatchIdemKeyRef.current.key;

    const execute = async () => {
      setCartBusy(true);
      setInlineError("");
      try {
        await onAddBatchToCart(entriesToAdd, idemKey);
        pendingBatchIdemKeyRef.current = null;
      } catch (cause) {
        if (isListingUnavailableError(cause)) {
          const unavailableMsg = resolveListingUnavailableMessage(cause);
          const singleActiveListing =
            entriesToAdd.length === 1 && entriesToAdd[0].listingId === detail.id;
          if (singleActiveListing) {
            setDetailView((prev) => ({
              ...prev,
              unavailableReason: unavailableMsg,
            }));
            setPanelState((prev) => ({ ...prev, mode: "none" }));
            onListingUnavailableRef.current?.(detail.id);
          } else {
            setInlineError(unavailableMsg);
            onListingUnavailableRef.current?.("");
          }
          onNotify(unavailableMsg, "warning");
          return;
        }
        const msg = translateStorefrontError(cause, "加入进货单失败");
        setInlineError(msg);
        onNotify(msg, "warning");
      } finally {
        setCartBusy(false);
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
          <button
            type="button"
            onClick={() => onSelectCategory(detail.category)}
          >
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
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              onClick={onGoHome}
            >
              返回商城首页
            </button>
            <button
              type="button"
              className="sf-btn sf-btn-outline"
              onClick={onClose}
            >
              返回商品列表
            </button>
          </div>
        </div>
      ) : (
        <>
      <section className="sf-detail-card">
        <div className="sf-detail-main-grid">
          <div className="sf-detail-gallery">
            <ProductPhoto
              listingId={detail.id}
              imageId={images[activeImageIdx] ?? images[0]}
              category={detail.category}
              title={detail.title}
              className="sf-detail-main-photo"
              eager
            />
            {images.length > 1 && (
              <div className="sf-detail-thumbs">
                {images.map((imgId, idx) => (
                  <button
                    key={imgId}
                    type="button"
                    className={`sf-detail-thumb-btn ${idx === activeImageIdx ? "is-active" : ""}`}
                    onClick={() => setActiveImageIdx(idx)}
                    aria-label={`查看第 ${idx + 1} 张实物图`}
                  >
                    <ProductPhoto
                      listingId={detail.id}
                      imageId={imgId}
                      category={detail.category}
                      title={detail.title}
                      className="sf-detail-thumb-photo"
                      eager
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="sf-detail-trade">
            <div className="sf-detail-badges">
              <SellerBadge sellerType={detail.sellerType} />
              <span
                className={`sf-scene-pill ${isClearance ? "is-clearance" : "is-wholesale"}`}
              >
                {isClearance
                  ? saleModeLabelOf(detail.saleMode)
                  : isMultiSku
                    ? "多规格源头批发"
                    : "源头阶梯批发"}
              </span>
              <span className="sf-stock-pill">
                {availabilityLabelOf(detail.availability)}
              </span>
              {loading && (
                <span className="sf-syncing-pill">同步库存中…</span>
              )}
            </div>

            <h1 className="sf-detail-title">{detail.title}</h1>

            {isClearance ? (
              <div className="sf-tier-banner sf-tier-banner-clearance">
                <div className="sf-clearance-price-row">
                  <div>
                    <span className="sf-tier-label">
                      {isTakeAll ? "整批打包一口价" : "尾货清仓单价"}
                    </span>
                    <PriceDisplay
                      cents={detail.priceCents}
                      suffix={isTakeAll ? "（含清单全部实物）" : ` / ${unit}`}
                      size="xl"
                    />
                  </div>
                  {detail.negotiable && (
                    <span className="sf-clearance-neg-badge">支持在线议价</span>
                  )}
                </div>
                <div className="sf-clearance-meta-strip">
                  <span>成色：{conditionLabelOf(detail.disclosure?.condition)}</span>
                  {detail.disclosure?.manufactureYear ? (
                    <span>年份：{detail.disclosure.manufactureYear}年</span>
                  ) : null}
                  {detail.disclosure?.publicLocation ? (
                    <span>所在仓：{detail.disclosure.publicLocation}</span>
                  ) : null}
                  {deadlineInfo && (
                    <span
                      className={`sf-deadline-chip ${deadlineInfo.urgent ? "is-urgent" : ""}`}
                    >
                      <SfIcon name="clock" size={13} />
                      截止日期：{deadlineInfo.dateText}
                      {deadlineInfo.remainText ? `（${deadlineInfo.remainText}）` : ""}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="sf-tier-banner">
                <div className="sf-tier-columns">
                  {tierCols.map((col) => {
                    const active = !isMultiSku && matchedTier?.threshold === col.threshold;
                    return (
                      <button
                        key={col.threshold}
                        type="button"
                        className={`sf-tier-col sf-tier-col-btn ${active ? "is-active" : ""}`}
                        onClick={() => {
                          if (isMultiSku) {
                            const targetSku =
                              siblings.find((s) => s.listingId === activeId) ??
                              siblings[0];
                            if (targetSku && targetSku.available > 0) {
                              const snapped = snapQuantity(
                                Math.max(targetSku.minOrderQty || 1, col.threshold),
                                targetSku.minOrderQty || 1,
                                targetSku.purchaseStep || 1,
                                targetSku.available,
                              );
                              setSkuDrafts((prev) => ({
                                ...prev,
                                [targetSku.listingId]: String(snapped),
                              }));
                            }
                          } else if (detail.available > 0) {
                            const snapped = snapQuantity(
                              Math.max(minQty, col.threshold),
                              minQty,
                              stepQty,
                              detail.available,
                            );
                            setQtyText(String(snapped));
                            setInlineError("");
                          }
                        }}
                      >
                        <PriceDisplay cents={col.priceCents} size="lg" />
                        <span>
                          {col.rangeLabel}
                          {!isMultiSku ? " · 点击选用" : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {mixedBanner && (
                  <div className="sf-mixed-banner">
                    <SfIcon name="spark" size={14} />
                    <span>{mixedBanner}</span>
                  </div>
                )}
              </div>
            )}

            <div className="sf-detail-meta-rows">
              <div className="sf-meta-row">
                <span className="sf-meta-label">配送方式</span>
                <div className="sf-meta-val">
                  {supportsShipping(detail) && (
                    <span
                      className={`sf-fulfill-pill ${detail.fulfillmentMode === "SUPPLIER_DROPSHIP" ? "is-dropship" : "is-warehouse"}`}
                    >
                      {fulfillmentModeInfo(detail.fulfillmentMode).badge}
                    </span>
                  )}
                  {supportsShipping(detail) && (
                    <span>
                      快递物流（
                      {(detail.deliveryFeeCents ?? 0) > 0
                        ? `运费 ¥${formatYuan(detail.deliveryFeeCents)}`
                        : "包邮"}
                      ）
                    </span>
                  )}
                  {supportsPickup(detail) && (
                    <span className="sf-pickup-highlight">
                      {pickupStores.length > 0
                        ? `${pickupStores.length} 家自提门店免运费`
                        : "支持门店免费自提"}
                    </span>
                  )}
                </div>
              </div>

              {isMultiSku ? (
                <div className="sf-sku-matrix-box">
                  <div className="sf-sku-matrix-head">
                    <b>选择规格（{siblings.length} 款）</b>
                  </div>
                  <div className="sf-sku-matrix-scroll">
                    <table className="sf-sku-matrix-table">
                      <thead>
                        <tr>
                          <th>规格型号</th>
                          <th>阶梯批价</th>
                          <th>起批 / 步长</th>
                          <th>现货库存</th>
                          <th>采购数量</th>
                        </tr>
                      </thead>
                      <tbody>
                        {siblings.map((sku) => {
                          const rawQty = Math.max(
                            0,
                            Math.floor(
                              Number(skuDrafts[sku.listingId] ?? "0") || 0,
                            ),
                          );
                          const soldOut = sku.available <= 0;
                          const skuTiers = formatTierColumns(
                            sku.tiers,
                            sku.minOrderQty,
                            sku.unit,
                          );
                          const activeTier =
                            rawQty > 0
                              ? matchWholesaleTier(sku.tiers, rawQty)
                              : null;
                          const displayUnitCents = activeTier
                            ? activeTier.unitPriceCents
                            : sku.priceCents;

                          return (
                            <tr
                              key={sku.listingId}
                              className={`${rawQty > 0 ? "is-selected-row" : ""} ${sku.listingId === activeId ? "is-viewing-row" : ""}`}
                            >
                              <td>
                                <button
                                  type="button"
                                  className="sf-sku-row-name"
                                  onClick={() => {
                                    if (sku.listingId !== activeId) {
                                      activeIdRef.current = sku.listingId;
                                      setActiveId(sku.listingId);
                                    }
                                  }}
                                >
                                  <b>{skuLabelOf(sku)}</b>
                                  {sku.listingId === activeId && (
                                    <em>当前</em>
                                  )}
                                </button>
                                <div className="sf-sku-fulfill-row">
                                  <span
                                    className={`sf-sku-fulfill-badge ${sku.fulfillmentMode === "SUPPLIER_DROPSHIP" ? "is-dropship" : "is-warehouse"}`}
                                  >
                                    {
                                      fulfillmentModeInfo(
                                        sku.fulfillmentMode ??
                                          detail.fulfillmentMode,
                                      ).badge
                                    }
                                  </span>
                                  <small className="sf-sku-fee-note">
                                    {(sku.deliveryFeeCents ??
                                      detail.deliveryFeeCents ??
                                      0) > 0
                                      ? `运费 ¥${formatYuan(sku.deliveryFeeCents ?? detail.deliveryFeeCents)}`
                                      : "包邮"}
                                  </small>
                                </div>
                              </td>
                              <td>
                                <div className="sf-sku-row-tiers">
                                  <b className="sf-sku-active-price">
                                    ¥{formatYuan(displayUnitCents)}/{sku.unit}
                                  </b>
                                  {skuTiers.length >= 2 && (
                                    <div className="sf-sku-tier-mini-pills">
                                      {skuTiers.map((t) => (
                                        <button
                                          key={t.threshold}
                                          type="button"
                                          disabled={soldOut}
                                          className={`sf-sku-tier-chip ${activeTier?.threshold === t.threshold ? "is-hit" : ""}`}
                                          onClick={() => {
                                            const snapped = snapQuantity(
                                              Math.max(
                                                sku.minOrderQty || 1,
                                                t.threshold,
                                              ),
                                              sku.minOrderQty || 1,
                                              sku.purchaseStep || 1,
                                              sku.available,
                                            );
                                            setSkuDrafts((prev) => ({
                                              ...prev,
                                              [sku.listingId]: String(snapped),
                                            }));
                                            setInlineError("");
                                          }}
                                        >
                                          {t.rangeLabel} ¥{formatYuan(t.priceCents)}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </td>
                              <td>
                                <span className="sf-sku-rule-text">
                                  {sku.minOrderQty}
                                  {sku.unit}起
                                  {sku.purchaseStep > 1
                                    ? ` · +${sku.purchaseStep}${sku.unit}`
                                    : ""}
                                </span>
                              </td>
                              <td>
                                {soldOut ? (
                                  <span className="sf-sku-soldout">缺货</span>
                                ) : (
                                  <span className="sf-sku-stock">
                                    {sku.available} {sku.unit}
                                  </span>
                                )}
                              </td>
                              <td>
                                <div className="sf-stepper sf-stepper-sm">
                                  <button
                                    type="button"
                                    disabled={soldOut || rawQty <= 0}
                                    onClick={() => stepMatrixSku(sku, -1)}
                                    aria-label={`减少 ${skuLabelOf(sku)}`}
                                  >
                                    −
                                  </button>
                                  <input
                                    type="number"
                                    min={0}
                                    max={sku.available}
                                    disabled={soldOut}
                                    value={skuDrafts[sku.listingId] ?? "0"}
                                    onChange={(e) => {
                                      setSkuDrafts((prev) => ({
                                        ...prev,
                                        [sku.listingId]: e.target.value,
                                      }));
                                      setInlineError("");
                                    }}
                                    onBlur={() => snapMatrixSkuBlur(sku)}
                                    aria-label={`${skuLabelOf(sku)} 采购数量`}
                                  />
                                  <button
                                    type="button"
                                    disabled={
                                      soldOut ||
                                      rawQty + (sku.purchaseStep || 1) >
                                        sku.available
                                    }
                                    onClick={() => stepMatrixSku(sku, 1)}
                                    aria-label={`增加 ${skuLabelOf(sku)}`}
                                  >
                                    +
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <>
                  {!isClearance && formatSpecSummary(detail.specs) && (
                    <div className="sf-meta-row">
                      <span className="sf-meta-label">产品规格</span>
                      <div className="sf-meta-val">
                        {formatSpecSummary(detail.specs)}
                      </div>
                    </div>
                  )}

                  <div className="sf-meta-row sf-qty-row">
                    <span className="sf-meta-label">采购数量</span>
                    <div className="sf-qty-control-stack">
                      <div className="sf-qty-control-wrap">
                        {isTakeAll ? (
                          <div className="sf-takeall-fixed">
                            <b>1 整批</b>
                            <span>
                              （整批打包出售，含清单共{" "}
                              {detail.assets?.length ?? 1} 项实物）
                            </span>
                          </div>
                        ) : (
                          <>
                            <div className="sf-stepper">
                              <button
                                type="button"
                                disabled={safeQty <= minQty}
                                onClick={() => stepSingleQty(-1)}
                                aria-label="减少数量"
                              >
                                −
                              </button>
                              <input
                                type="number"
                                value={qtyText}
                                min={minQty}
                                step={stepQty}
                                onChange={(e) => {
                                  setQtyText(e.target.value);
                                  setInlineError("");
                                }}
                                onBlur={handleSingleBlur}
                                aria-label="采购数量"
                              />
                              <button
                                type="button"
                                disabled={safeQty + stepQty > detail.available}
                                onClick={() => stepSingleQty(1)}
                                aria-label="增加数量"
                              >
                                +
                              </button>
                            </div>
                            <span className="sf-qty-rule">
                              {minQty}
                              {unit}起批
                              {stepQty > 1 ? ` · 每次加减 ${stepQty}${unit}` : ""} ·
                              可售 {detail.available}
                              {unit}
                            </span>
                          </>
                        )}
                      </div>

                      {nextTierHint && (
                        <div className="sf-tier-upsell-bar">
                          <span>
                            再加 <b>{nextTierHint.addQty}</b> {unit}单价立降至{" "}
                            <b>
                              ¥{formatYuan(nextTierHint.nextUnitCents)}/{unit}
                            </b>
                            ，立省{" "}
                            <b>¥{formatYuan(nextTierHint.saveTotalCents)}</b>
                          </span>
                          <button
                            type="button"
                            className="sf-tier-upsell-btn"
                            onClick={() => {
                              setQtyText(String(nextTierHint.targetQty));
                              setInlineError("");
                            }}
                          >
                            一键凑够{nextTierHint.targetQty}
                            {unit}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            {isMultiSku ? (
              <div className="sf-live-calc-bar sf-batch-summary-bar">
                <div className="sf-batch-summary-stats">
                  <span>
                    已选 <b>{matrixSummary.selectedSkuCount}</b> 款规格 · 共{" "}
                    <b>{matrixSummary.totalQty}</b> {unit}
                  </span>
                  {detail.mixedPolicy?.enabled && (
                    <small
                      className={
                        matrixSummary.mixSatisfied
                          ? "sf-mix-tag-ok"
                          : "sf-mix-tag-pending"
                      }
                    >
                      {matrixSummary.mixSatisfied
                        ? "已满混批门槛"
                        : "可先加入进货单与本店其他商品凑混批"}
                    </small>
                  )}
                </div>
                <div className="sf-batch-summary-total">
                  <span>预计货款：</span>
                  <PriceDisplay cents={matrixSummary.totalCents} size="lg" />
                </div>
              </div>
            ) : (
              <div className="sf-live-calc-bar">
                <div>
                  <span>当前单价：</span>
                  <b>¥{formatYuan(activeUnitCents)}</b>
                  <small>/{unit}</small>
                </div>
                <div>
                  <span>预计货款：</span>
                  <PriceDisplay cents={estTotalCents} size="lg" />
                </div>
              </div>
            )}

            {(inlineError || qtyValidationMsg) && (
              <div className="sf-inline-alert">
                {inlineError || qtyValidationMsg}
              </div>
            )}

            <div className="sf-detail-cta-row">
              <button
                type="button"
                className="sf-btn sf-btn-buy-now"
                disabled={
                  isMultiSku
                    ? matrixSummary.selectedSkuCount === 0
                    : detail.available <= 0 || Boolean(qtyValidationMsg)
                }
                onClick={triggerBuyNow}
              >
                立即订购
              </button>

              {!isClearance && (
                <button
                  type="button"
                  className="sf-btn sf-btn-add-cart"
                  disabled={
                    cartBusy ||
                    (isMultiSku
                      ? matrixSummary.selectedSkuCount === 0
                      : detail.available <= 0 || Boolean(qtyValidationMsg))
                  }
                  onClick={() => void triggerAddCart()}
                >
                  <SfIcon name="cart" size={18} />
                  {cartBusy ? "正在加入…" : "加入进货单"}
                </button>
              )}

              {isClearance && detail.negotiable && (
                <button
                  type="button"
                  className="sf-btn sf-btn-add-cart"
                  onClick={() => {
                    setPanelState((prev) => ({
                      mode: "bid",
                      openToken: prev.openToken + 1,
                    }));
                  }}
                >
                  <SfIcon name="gavel" size={17} />
                  在线议价
                </button>
              )}

              {isClearance && (
                <button
                  type="button"
                  className="sf-btn sf-btn-outline"
                  onClick={() => {
                    setPanelState((prev) => ({
                      mode: "visit",
                      openToken: prev.openToken + 1,
                    }));
                  }}
                >
                  <SfIcon name="calendar" size={17} />
                  预约看货
                </button>
              )}
            </div>
          </div>

          <aside className="sf-detail-shop-panel">
            <div className="sf-shop-card-head">
              <div className="sf-shop-avatar">
                {detail.merchantName.slice(0, 1)}
              </div>
              <div>
                <SellerBadge sellerType={detail.sellerType} />
                <h3>{detail.merchantName}</h3>
              </div>
            </div>

            <button
              type="button"
              className="sf-btn sf-btn-outline sf-btn-block"
              onClick={() => onOpenShop(detail.merchantId)}
            >
              <SfIcon name="shop" size={16} />
              进入店铺主页
            </button>

            {pickupStores.length > 0 && (
              <div className="sf-shop-stores-box">
                <div className="sf-shop-stores-title">
                  <SfIcon name="location" size={15} />
                  <b>自提门店（{pickupStores.length} 家）</b>
                </div>
                <ul className="sf-shop-stores-list">
                  {pickupStores.map((pt) => (
                    <li key={pt.id}>
                      <strong>{pt.name}</strong>
                      <p>{pt.address}</p>
                      <small>
                        {pt.businessHours
                          ? `营业 ${pt.businessHours}`
                          : "支持预约自提"}
                        {pt.contactPhone ? ` · ${pt.contactPhone}` : ""}
                      </small>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="sf-shop-guarantees">
              <div>
                <SfIcon name="shield" size={14} />
                <span>实名认证企业</span>
              </div>
              <div>
                <SfIcon name="check" size={14} />
                <span>阶梯批价 · 下单锁库</span>
              </div>
            </div>
          </aside>
        </div>

        <ProductDetailLowerTabs
          detail={detail}
          isClearance={isClearance}
          unit={unit}
          minQty={minQty}
          stepQty={stepQty}
          mixedBanner={mixedBanner}
          deadlineInfo={deadlineInfo}
          resetSeq={itemResetSeq}
        />
      </section>
        </>
      )}

      <ProductInquiryDrawer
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
        onUnavailable={handleDrawerUnavailable}
        onNotify={onNotify}
      />
    </div>
  );
}
