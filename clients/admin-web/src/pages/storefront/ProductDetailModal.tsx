import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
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

function defaultVisitDate(): string {
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
  const y = tomorrow.getFullYear();
  const m = String(tomorrow.getMonth() + 1).padStart(2, "0");
  const d = String(tomorrow.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function skuLabelOf(sku: SiblingSkuItem): string {
  const specStr = Object.values(sku.specs ?? {})
    .filter(Boolean)
    .join(" · ");
  return specStr || sku.title || sku.skuCode;
}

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
  const [detail, setDetail] = useState<CatalogDetail>(initialItem);
  const [loading, setLoading] = useState(true);
  const [unavailableReason, setUnavailableReason] = useState("");
  const [activeImageIdx, setActiveImageIdx] = useState(0);

  // Single-SKU / Clearance quantity
  const [qtyText, setQtyText] = useState(() =>
    String(
      initialItem.scene === "CLEARANCE" && initialItem.saleMode === "TAKE_ALL"
        ? 1
        : Math.max(1, initialItem.minOrderQty || 1),
    ),
  );

  // Multi-SKU Batch Purchase Matrix quantities: listingId -> string
  const [skuDrafts, setSkuDrafts] = useState<Record<string, string>>(() => ({
    [initialItem.id]: String(Math.max(1, initialItem.minOrderQty || 1)),
  }));

  const [cartBusy, setCartBusy] = useState(false);

  // Lower detail tabs
  const [clearanceTab, setClearanceTab] = useState<
    "manifest" | "condition" | "guarantee"
  >("manifest");
  const [wholesaleTab, setWholesaleTab] = useState<"detail" | "guide">("detail");

  // Slide / Popover Drawer for Bid & Viewing Appointment
  const [panelMode, setPanelMode] = useState<"none" | "bid" | "visit">(() =>
    initialAction === "bid" && initialItem.negotiable ? "bid" : "none",
  );
  const [bidPriceYuan, setBidPriceYuan] = useState("");
  const [bidNote, setBidNote] = useState("");
  const [visitDate, setVisitDate] = useState(defaultVisitDate);
  const [visitTime, setVisitTime] = useState("10:00");
  const [visitNote, setVisitNote] = useState("");
  const [submittingAction, setSubmittingAction] = useState(false);
  const [inlineError, setInlineError] = useState("");
  const [drawerError, setDrawerError] = useState("");

  useEffect(() => {
    if (initialItem.id === activeIdRef.current) {
      return;
    }
    activeIdRef.current = initialItem.id;
    pendingBatchIdemKeyRef.current = null;
    setActiveId(initialItem.id);
    setDetail(initialItem);
    setClearanceTab("manifest");
    setWholesaleTab("detail");
    setPanelMode(
      initialAction === "bid" && initialItem.negotiable ? "bid" : "none",
    );
    setSkuDrafts({
      [initialItem.id]: String(Math.max(1, initialItem.minOrderQty || 1)),
    });
  }, [initialItem, initialAction]);

  useEffect(() => {
    if (panelMode === "none") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPanelMode("none");
        setDrawerError("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panelMode]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setInlineError("");
    setUnavailableReason("");
    storefrontApi
      .loadCatalogDetail(activeId)
      .then((loaded) => {
        if (cancelled) return;
        activeIdRef.current = loaded.id;
        setDetail(loaded);
        setUnavailableReason("");
        setActiveImageIdx(0);
        const defaultQty =
          loaded.scene === "CLEARANCE" && loaded.saleMode === "TAKE_ALL"
            ? 1
            : Math.max(1, loaded.minOrderQty || 1);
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
          setUnavailableReason(resolveListingUnavailableMessage(err));
          setPanelMode("none");
          setDrawerError("");
          onListingUnavailableRef.current?.(activeId);
          return;
        }
        setInlineError(translateStorefrontError(err, "商品详情加载失败"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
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
  const matrixSummary = useMemo(() => {
    if (!isMultiSku) {
      return {
        entries: [] as Array<{
          sku: SiblingSkuItem;
          qty: number;
          unitCents: number;
          subtotalCents: number;
        }>,
        selectedSkuCount: 0,
        totalQty: 0,
        totalCents: 0,
        mixSatisfied: false,
        waiveMin: false,
        buyNowError: "",
        addCartError: "",
      };
    }

    const entries: Array<{
      sku: SiblingSkuItem;
      qty: number;
      unitCents: number;
      subtotalCents: number;
    }> = [];
    for (const sku of siblings) {
      const raw = Number(skuDrafts[sku.listingId] ?? "0");
      const qty = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
      if (qty > 0) {
        const hit = matchWholesaleTier(sku.tiers, qty);
        const unitCents = hit ? hit.unitPriceCents : sku.priceCents;
        entries.push({
          sku,
          qty,
          unitCents,
          subtotalCents: unitCents * qty,
        });
      }
    }

    const totalQty = entries.reduce((s, e) => s + e.qty, 0);
    const totalCents = entries.reduce((s, e) => s + e.subtotalCents, 0);

    const policy = detail.mixedPolicy;
    let mixSatisfied = false;
    let waiveMin = false;
    if (policy?.enabled) {
      const metric =
        policy.thresholdType === "QUANTITY" ? totalQty : totalCents;
      mixSatisfied = metric >= policy.minimum;
      waiveMin = mixSatisfied && policy.waiveSkuMinimum && entries.length >= 2;
    }

    let addCartError = "";
    let buyNowError = "";
    if (entries.length === 0) {
      addCartError = "请在规格表中至少选择 1 款规格的采购数量";
      buyNowError = addCartError;
    } else {
      for (const e of entries) {
        if (e.qty > e.sku.available) {
          const msg = `规格「${skuLabelOf(e.sku)}」库存仅剩 ${e.sku.available}${e.sku.unit}`;
          addCartError = addCartError || msg;
          buyNowError = buyNowError || msg;
        }
        const step = Math.max(1, e.sku.purchaseStep || 1);
        const min = Math.max(1, e.sku.minOrderQty || 1);
        if (waiveMin) {
          if (e.qty % step !== 0) {
            const msg = `规格「${skuLabelOf(e.sku)}」需按 ${step}${e.sku.unit} 的整数倍采购`;
            addCartError = addCartError || msg;
            buyNowError = buyNowError || msg;
          }
        } else {
          if (e.qty < min) {
            const msg = `规格「${skuLabelOf(e.sku)}」最低 ${min}${e.sku.unit} 起批`;
            buyNowError = buyNowError || msg;
            if (!policy?.enabled || !policy.waiveSkuMinimum) {
              addCartError = addCartError || msg;
            } else if (e.qty % step !== 0) {
              addCartError =
                addCartError ||
                `规格「${skuLabelOf(e.sku)}」加入进货单需按 ${step}${e.sku.unit} 的整数倍采购`;
            }
          } else if ((e.qty - min) % step !== 0) {
            const msg = `规格「${skuLabelOf(e.sku)}」需从 ${min}${e.sku.unit} 起按 ${step}${e.sku.unit} 递增`;
            addCartError = addCartError || msg;
            buyNowError = buyNowError || msg;
          }
        }
      }
      if (!buyNowError && policy?.enabled && !mixSatisfied) {
        if (policy.thresholdType === "QUANTITY") {
          const u = policy.quantityUnit || unit;
          buyNowError = `立即订购需满同店混批门槛 ${policy.minimum}${u}（当前共 ${totalQty}${u}，或先加入进货单与其他商品凑单）`;
        } else {
          buyNowError = `立即订购需满混批金额 ¥${formatYuan(policy.minimum)}（或先加入进货单凑单）`;
        }
      }
    }

    return {
      entries,
      selectedSkuCount: entries.length,
      totalQty,
      totalCents,
      mixSatisfied,
      waiveMin,
      buyNowError,
      addCartError,
    };
  }, [detail.mixedPolicy, isMultiSku, siblings, skuDrafts, unit]);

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
    if (sku.available <= 0) return;
    const step = Math.max(1, sku.purchaseStep || 1);
    const min = matrixSummary.waiveMin
      ? step
      : Math.max(1, sku.minOrderQty || 1);
    const current = Math.max(
      0,
      Math.floor(Number(skuDrafts[sku.listingId] ?? "0") || 0),
    );
    let next = current;
    if (delta > 0) {
      next = current === 0 ? Math.min(sku.available, min) : Math.min(sku.available, current + step);
    } else {
      next = current - step < min ? 0 : current - step;
    }
    setSkuDrafts((prev) => ({ ...prev, [sku.listingId]: String(next) }));
    setInlineError("");
  };

  const snapMatrixSkuBlur = (sku: SiblingSkuItem) => {
    const raw = Number(skuDrafts[sku.listingId] ?? "0");
    if (!Number.isFinite(raw) || raw <= 0 || sku.available <= 0) {
      setSkuDrafts((prev) => ({ ...prev, [sku.listingId]: "0" }));
      return;
    }
    const step = Math.max(1, sku.purchaseStep || 1);
    const min = matrixSummary.waiveMin
      ? step
      : Math.max(1, sku.minOrderQty || 1);
    const snapped = snapQuantity(raw, min, step, sku.available);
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
            setUnavailableReason(unavailableMsg);
            setPanelMode("none");
            setDrawerError("");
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

  const submitBid = async (event: FormEvent) => {
    event.preventDefault();
    if (unavailableReason) return;
    const qty = isTakeAll
      ? 1
      : snapQuantity(parsedQty || minQty, minQty, stepQty, detail.available);
    const priceHint = bidPriceYuan.trim()
      ? `意向总价 ¥${bidPriceYuan.trim()}；`
      : "";
    const message = `${priceHint}${bidNote.trim() || "诚意采购，申请优惠报价"}`;

    const runBid = async () => {
      setSubmittingAction(true);
      setDrawerError("");
      try {
        await storefrontApi.requestQuotation(detail.id, qty, message);
        onNotify("议价单已提交，可在“议价与看货”跟踪商家报价", "success");
        setPanelMode("none");
        setBidPriceYuan("");
        setBidNote("");
      } catch (cause) {
        if (isListingUnavailableError(cause)) {
          const unavailableMsg = resolveListingUnavailableMessage(cause);
          setUnavailableReason(unavailableMsg);
          setPanelMode("none");
          setDrawerError("");
          onListingUnavailableRef.current?.(detail.id);
          onNotify(unavailableMsg, "warning");
          return;
        }
        setDrawerError(translateStorefrontError(cause, "提交议价失败"));
      } finally {
        setSubmittingAction(false);
      }
    };

    if (!isLoggedIn) {
      onRequireLogin(() => {
        void runBid();
      });
      return;
    }
    await runBid();
  };

  const submitVisit = async (event: FormEvent) => {
    event.preventDefault();
    if (unavailableReason) return;
    const dt = new Date(`${visitDate}T${visitTime || "10:00"}:00+08:00`);
    if (!Number.isFinite(dt.getTime())) {
      setDrawerError("请选择有效的预约看货日期与时间");
      return;
    }
    const runVisit = async () => {
      setSubmittingAction(true);
      setDrawerError("");
      try {
        await storefrontApi.requestAppointment(
          detail.id,
          dt.toISOString(),
          visitNote.trim() || "预约到仓现场验货",
        );
        onNotify("看货预约已提交，可在“议价与看货”查看接待回复", "success");
        setPanelMode("none");
        setVisitNote("");
      } catch (cause) {
        if (isListingUnavailableError(cause)) {
          const unavailableMsg = resolveListingUnavailableMessage(cause);
          setUnavailableReason(unavailableMsg);
          setPanelMode("none");
          setDrawerError("");
          onListingUnavailableRef.current?.(detail.id);
          onNotify(unavailableMsg, "warning");
          return;
        }
        setDrawerError(translateStorefrontError(cause, "预约看货提交失败"));
      } finally {
        setSubmittingAction(false);
      }
    };

    if (!isLoggedIn) {
      onRequireLogin(() => {
        void runVisit();
      });
      return;
    }
    await runVisit();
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
                    setDrawerError("");
                    setPanelMode("bid");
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
                    setDrawerError("");
                    setPanelMode("visit");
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

        <div className="sf-detail-bottom">
          {isClearance ? (
            <>
              <div className="sf-detail-section-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={clearanceTab === "manifest"}
                  className={clearanceTab === "manifest" ? "is-active" : ""}
                  onClick={() => setClearanceTab("manifest")}
                >
                  实物交接清单
                  {Array.isArray(detail.assets) && detail.assets.length > 0
                    ? ` (${detail.assets.length})`
                    : ""}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={clearanceTab === "condition"}
                  className={clearanceTab === "condition" ? "is-active" : ""}
                  onClick={() => setClearanceTab("condition")}
                >
                  成色与验货说明
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={clearanceTab === "guarantee"}
                  className={clearanceTab === "guarantee" ? "is-active" : ""}
                  onClick={() => setClearanceTab("guarantee")}
                >
                  提货与交易保障
                </button>
              </div>

              {clearanceTab === "manifest" && (
                <div className="sf-detail-panel">
                  <table className="sf-manifest-table">
                    <thead>
                      <tr>
                        <th>序号</th>
                        <th>物品名称与规格</th>
                        <th>数量</th>
                        <th>单位</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(detail.assets ?? []).map((asset, index) => (
                        <tr key={`${asset.name}-${index}`}>
                          <td>{index + 1}</td>
                          <td>{asset.name}</td>
                          <td>{asset.quantity}</td>
                          <td>{asset.unit}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {clearanceTab === "condition" && (
                <div className="sf-detail-panel">
                  <dl className="sf-disclosure-dl">
                    <div>
                      <dt>实物成色</dt>
                      <dd>{conditionLabelOf(detail.disclosure?.condition)}</dd>
                    </div>
                    {detail.disclosure?.manufactureYear ? (
                      <div>
                        <dt>购置年份</dt>
                        <dd>{detail.disclosure.manufactureYear} 年</dd>
                      </div>
                    ) : null}
                    {detail.disclosure?.publicLocation && (
                      <div>
                        <dt>存放仓库</dt>
                        <dd>{detail.disclosure.publicLocation}</dd>
                      </div>
                    )}
                    <div>
                      <dt>实况说明</dt>
                      <dd>
                        {detail.disclosure?.defects ||
                          "现场实物完好，支持预约到仓实地通电查验。"}
                      </dd>
                    </div>
                  </dl>
                </div>
              )}

              {clearanceTab === "guarantee" && (
                <div className="sf-detail-panel">
                  <dl className="sf-disclosure-dl">
                    <div>
                      <dt>交接与提货</dt>
                      <dd>
                        {detail.disclosure?.handoverTerms ||
                          "支持快递或门店自提当面验货。"}
                      </dd>
                    </div>
                    <div>
                      <dt>售后约定</dt>
                      <dd>
                        {detail.disclosure?.afterSalesTerms ||
                          "按披露清单与实拍成色交接，签收异常可凭实拍照片发起售后处理。"}
                      </dd>
                    </div>
                    {deadlineInfo && (
                      <div>
                        <dt>清仓有效期</dt>
                        <dd>
                          截止 {deadlineInfo.dateText}
                          {deadlineInfo.remainText
                            ? `（${deadlineInfo.remainText}）`
                            : ""}
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="sf-detail-section-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={wholesaleTab === "detail"}
                  className={wholesaleTab === "detail" ? "is-active" : ""}
                  onClick={() => setWholesaleTab("detail")}
                >
                  商品详情与参数
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={wholesaleTab === "guide"}
                  className={wholesaleTab === "guide" ? "is-active" : ""}
                  onClick={() => setWholesaleTab("guide")}
                >
                  采购说明
                </button>
              </div>

              {wholesaleTab === "detail" ? (
                <div className="sf-detail-panel">
                  <p className="sf-wholesale-desc">
                    {detail.description || "源头现货直供，按量享阶梯批价。"}
                  </p>
                  <div className="sf-spec-kv-grid">
                    <div>
                      <span>计价单位</span>
                      <b>{unit}</b>
                    </div>
                    <div>
                      <span>最低起批量</span>
                      <b>
                        {minQty} {unit}
                      </b>
                    </div>
                    <div>
                      <span>加购步长</span>
                      <b>
                        {stepQty} {unit}
                      </b>
                    </div>
                    <div>
                      <span>当前现货库存</span>
                      <b>
                        {detail.available} {unit}
                      </b>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="sf-detail-panel">
                  <dl className="sf-disclosure-dl">
                    <div>
                      <dt>阶梯价</dt>
                      <dd>达对应数量自动享阶梯价，支持同店多款合并结算。</dd>
                    </div>
                    {mixedBanner && (
                      <div>
                        <dt>同店混批</dt>
                        <dd>{mixedBanner}</dd>
                      </div>
                    )}
                    <div>
                      <dt>配送方式</dt>
                      <dd>
                        {supportsPickup(detail)
                          ? "支持快递寄送与门店免费自提。"
                          : "快递发货，物流轨迹可查。"}
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            </>
          )}
        </div>
      </section>

      {panelMode === "bid" && detail.negotiable && (
        <div
          className="sf-modal-backdrop"
          onClick={() => {
            setPanelMode("none");
            setDrawerError("");
          }}
        >
          <div
            className="sf-compact-modal"
            role="dialog"
            aria-modal="true"
            aria-label="在线议价"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sf-compact-modal-head">
              <h3>在线出价议价</h3>
              <button
                type="button"
                className="sf-modal-close"
                onClick={() => {
                  setPanelMode("none");
                  setDrawerError("");
                }}
                aria-label="关闭议价窗口"
              >
                <SfIcon name="close" size={18} />
              </button>
            </div>
            <form className="sf-compact-modal-body" onSubmit={submitBid}>
              <div className="sf-drawer-item-brief">
                <b>{detail.title}</b>
                <small>
                  当前挂牌价 ¥{formatYuan(estTotalCents)} · 数量{" "}
                  {isTakeAll ? "1 整批" : `${safeQty} ${unit}`}
                </small>
              </div>

              <label className="sf-block-field">
                <span>意向目标总价（元，选填）</span>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  value={bidPriceYuan}
                  onChange={(e) => setBidPriceYuan(e.target.value)}
                  placeholder={`挂牌价 ¥${formatYuan(estTotalCents)}`}
                />
              </label>

              <label className="sf-block-field">
                <span>采购与提货说明</span>
                <input
                  type="text"
                  value={bidNote}
                  onChange={(e) => setBidNote(e.target.value)}
                  placeholder="如：本周可安排车辆自提，诚意求整批底价"
                />
              </label>

              {drawerError && (
                <div className="sf-inline-alert">{drawerError}</div>
              )}

              <div className="sf-compact-modal-foot sf-compact-foot-between">
                <button
                  type="button"
                  className="sf-link-btn"
                  onClick={() => {
                    setPanelMode("none");
                    onOpenMyQuotes("quotes");
                  }}
                >
                  查看我的议价单 &gt;
                </button>
                <div className="sf-foot-btn-pair">
                  <button
                    type="button"
                    className="sf-btn sf-btn-ghost"
                    onClick={() => setPanelMode("none")}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="sf-btn sf-btn-primary"
                    disabled={submittingAction}
                  >
                    {submittingAction ? "正在提交…" : "提交议价申请"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {panelMode === "visit" && (
        <div
          className="sf-modal-backdrop"
          onClick={() => {
            setPanelMode("none");
            setDrawerError("");
          }}
        >
          <div
            className="sf-compact-modal"
            role="dialog"
            aria-modal="true"
            aria-label="预约看货"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sf-compact-modal-head">
              <h3>预约现场看货</h3>
              <button
                type="button"
                className="sf-modal-close"
                onClick={() => {
                  setPanelMode("none");
                  setDrawerError("");
                }}
                aria-label="关闭预约看货窗口"
              >
                <SfIcon name="close" size={18} />
              </button>
            </div>
            <form className="sf-compact-modal-body" onSubmit={submitVisit}>
              <div className="sf-drawer-item-brief">
                <b>免费预约到仓验货，满意再下单</b>
                <small>
                  看货地址：
                  {detail.disclosure?.publicLocation ||
                    detail.merchantName + " 现货仓库"}
                </small>
              </div>

              <div className="sf-form-row-2">
                <label className="sf-block-field">
                  <span>预约日期 *</span>
                  <input
                    type="date"
                    value={visitDate}
                    onChange={(e) => setVisitDate(e.target.value)}
                    required
                  />
                </label>
                <label className="sf-block-field">
                  <span>预计到场时间 *</span>
                  <input
                    type="time"
                    value={visitTime}
                    onChange={(e) => setVisitTime(e.target.value)}
                    required
                  />
                </label>
              </div>

              <label className="sf-block-field">
                <span>到场人数与验货需求</span>
                <input
                  type="text"
                  value={visitNote}
                  onChange={(e) => setVisitNote(e.target.value)}
                  placeholder="如：2人到场核点层板数量与设备通电状态"
                />
              </label>

              {drawerError && (
                <div className="sf-inline-alert">{drawerError}</div>
              )}

              <div className="sf-compact-modal-foot sf-compact-foot-between">
                <button
                  type="button"
                  className="sf-link-btn"
                  onClick={() => {
                    setPanelMode("none");
                    onOpenMyQuotes("appointments");
                  }}
                >
                  查看预约看货记录 &gt;
                </button>
                <div className="sf-foot-btn-pair">
                  <button
                    type="button"
                    className="sf-btn sf-btn-ghost"
                    onClick={() => setPanelMode("none")}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="sf-btn sf-btn-primary"
                    disabled={submittingAction}
                  >
                    {submittingAction ? "正在预约…" : "确认预约看货"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
