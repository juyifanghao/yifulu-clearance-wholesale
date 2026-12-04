import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { HealthStatus, LiveUser } from "../../types";
import type {
  BuyerOrder,
  CartView,
  CatalogDetail,
  CheckoutSelection,
  PickupPointItem,
  SavedBuyerAddress,
  ShopDetail,
} from "./storefrontTypes";
import {
  resolveCheckoutLineLabel,
  resolveCheckoutPrimaryAction,
  shouldOverwriteRepreviewError,
  stripNegotiatedQuotations,
} from "../../domain/checkoutQuoteFallback";
import {
  isListingUnavailableError,
  resolveCommercialDisclosures,
  resolveListingUnavailableMessage,
} from "../../domain/listingAvailability";
import {
  mergeOrdersIntoAddresses,
  persistUserAddress,
  readUserAddressBook,
} from "./buyerAddressBook";
import {
  catalogImageIds,
  formatYuan,
  sortPickupPoints,
  supportsPickup,
  supportsShipping,
} from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { executeCheckoutSubmit } from "./checkoutTxController";
import {
  computeCheckoutLineFallbackPricing,
  isCheckoutQuoteExpired,
  validateCheckoutDeliveryInput,
  type CheckoutContactInput,
} from "./checkout/checkoutQuotePricing";
import { useCheckoutQuotePreview } from "./checkout/useCheckoutQuotePreview";
import { CheckoutDoneStep } from "./checkout/CheckoutDoneStep";
import { CheckoutPaymentStep } from "./checkout/CheckoutPaymentStep";
import {
  readPendingCheckoutHandle,
  reconcilePendingCheckoutHandle,
  subscribeTxHandles,
  type TxRecoveryHandle,
} from "../../services/txRecoveryStore";
import {
  PriceDisplay,
  ProductPhoto,
  SellerBadge,
  SfIcon,
} from "./StorefrontIcons";

export function CheckoutModal({
  user,
  selections,
  fromCart = false,
  initialOrder = null,
  onClose,
  onCartSynced,
  onListingUnavailable,
  onReturnToMarket,
  onReturnToCart,
  onOrderCreated,
  onOrderPaid,
  onViewOrderInCenter,
  onNotify,
}: {
  user: LiveUser | null;
  selections?: CheckoutSelection[];
  fromCart?: boolean;
  initialOrder?: BuyerOrder | null;
  onClose: () => void;
  onCartSynced?: (cart: CartView) => void;
  onListingUnavailable?: () => void;
  onReturnToMarket?: () => void;
  onReturnToCart?: (message: string) => void;
  onOrderCreated?: (order: BuyerOrder, removedCartListingIds: string[]) => void;
  onOrderPaid?: (orderId: string) => void;
  onViewOrderInCenter: (orderId: string) => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [step, setStep] = useState<"confirm" | "pay" | "done">(
    initialOrder ? "pay" : "confirm",
  );
  const [activeSelections, setActiveSelections] = useState<CheckoutSelection[]>(
    () => selections ?? [],
  );
  const [details, setDetails] = useState<CatalogDetail[]>([]);
  const [shop, setShop] = useState<ShopDetail | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [initLoading, setInitLoading] = useState(!initialOrder);
  const [blockedUnavailableMessage, setBlockedUnavailableMessage] =
    useState("");
  const [initLoadError, setInitLoadError] = useState("");
  const onListingUnavailableRef = useRef(onListingUnavailable);
  useEffect(() => {
    onListingUnavailableRef.current = onListingUnavailable;
  }, [onListingUnavailable]);

  // User-scoped address book
  const [addressBook, setAddressBook] = useState<SavedBuyerAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>("NEW");

  const [method, setMethod] = useState<"SHIP" | "PICKUP">("SHIP");
  const [pickupPointId, setPickupPointId] = useState("");
  const [receiver, setReceiver] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [verifyingPending, setVerifyingPending] = useState(false);
  const [pendingHandle, setPendingHandle] = useState<TxRecoveryHandle | null>(
    () => (initialOrder ? null : readPendingCheckoutHandle(user?.id)),
  );
  const [canReplayActiveHandle, setCanReplayActiveHandle] = useState(false);
  const [error, setError] = useState("");

  const [placedOrder, setPlacedOrder] = useState<BuyerOrder | null>(
    initialOrder,
  );

  const submittingRef = useRef(false);
  const verifyingPendingRef = useRef(false);
  const mountedRef = useRef(true);
  const activeSelectionsRef = useRef<CheckoutSelection[]>(selections ?? []);
  const detailsRef = useRef<CatalogDetail[]>([]);
  const contactRef = useRef<CheckoutContactInput>({ receiver: "", phone: "", address: "" });
  const contact = useMemo(() => ({ receiver, phone, address }), [address, phone, receiver]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleListingUnavailableBlocked = useCallback((msg: string) => {
    setBlockedUnavailableMessage(msg);
    setError(msg);
    onListingUnavailableRef.current?.();
  }, []);

  const activeDetails = useMemo(() => {
    const activeIds = new Set(activeSelections.map((s) => s.listingId));
    const filtered = details.filter((d) => activeIds.has(d.id));
    return filtered.length > 0 ? filtered : details;
  }, [activeSelections, details]);

  const canShip = useMemo(
    () =>
      activeDetails.length === 0 ||
      activeDetails.every((d) => supportsShipping(d)),
    [activeDetails],
  );
  const canPickup = useMemo(
    () =>
      activeDetails.length > 0 &&
      activeDetails.every((d) => supportsPickup(d)),
    [activeDetails],
  );
  const pickupPoints: PickupPointItem[] = useMemo(() => {
    if (!canPickup) return [];
    return sortPickupPoints(
      shop?.pickupPoints ?? activeDetails[0]?.pickupPoints,
    );
  }, [activeDetails, canPickup, shop]);

  const resetQuoteStateRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (initialOrder) {
      setPendingHandle(null);
      setCanReplayActiveHandle(false);
      return;
    }
    const syncPending = () => {
      const next = readPendingCheckoutHandle(user?.id);
      setPendingHandle(next);
      if (!next) {
        setCanReplayActiveHandle(false);
      }
    };
    syncPending();
    return subscribeTxHandles(user?.id, syncPending);
  }, [initialOrder, user?.id]);

  useEffect(() => { contactRef.current = contact; }, [contact]);
  useEffect(() => { detailsRef.current = details; }, [details]);

  useEffect(() => {
    let cancelled = false;
    storefrontApi.health().then((h) => {
      if (!cancelled) setHealth(h);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!initialOrder) return;
    setPlacedOrder(initialOrder);
    setStep("pay");
    setShop(null);
    setError("");
  }, [initialOrder]);

  useEffect(() => {
    if (initialOrder || !selections || selections.length === 0) return;
    let cancelled = false;
    activeSelectionsRef.current = selections;
    setActiveSelections(selections);
    setInitLoading(true);
    setBlockedUnavailableMessage("");
    setInitLoadError("");
    setDetails([]);
    setShop(null);
    setError("");
    resetQuoteStateRef.current();

    const localSaved = readUserAddressBook(user?.id);

    Promise.all([
      Promise.all(
        selections.map((sel) => storefrontApi.loadCatalogDetail(sel.listingId)),
      ),
      user
        ? storefrontApi.loadBuyerOrders().catch(() => [] as BuyerOrder[])
        : Promise.resolve([] as BuyerOrder[]),
    ])
      .then(async ([loadedDetails, histOrders]) => {
        if (cancelled) return;
        setDetails(loadedDetails);

        const mergedBook = mergeOrdersIntoAddresses(localSaved, histOrders);
        setAddressBook(mergedBook);
        if (mergedBook.length > 0) {
          const primary =
            mergedBook.find((item) => item.isDefault) ?? mergedBook[0];
          setSelectedAddressId(primary.id);
          setReceiver(primary.receiver);
          setPhone(primary.phone);
          setAddress(primary.address);
          contactRef.current = {
            receiver: primary.receiver,
            phone: primary.phone,
            address: primary.address,
          };
        } else {
          setSelectedAddressId("NEW");
          setReceiver("");
          setPhone("");
          setAddress("");
          contactRef.current = { receiver: "", phone: "", address: "" };
        }

        const merchantId = loadedDetails[0]?.merchantId;
        let loadedShop: ShopDetail | null = null;
        if (merchantId) {
          loadedShop = await storefrontApi
            .loadShop(merchantId)
            .catch(() => null);
        }
        if (cancelled) return;
        setShop(loadedShop);

        const allCanShip = loadedDetails.every((d) => supportsShipping(d));
        const allCanPickup = loadedDetails.every((d) => supportsPickup(d));
        const points = sortPickupPoints(
          loadedShop?.pickupPoints ?? loadedDetails[0]?.pickupPoints,
        );
        if (!allCanShip && allCanPickup) {
          setMethod("PICKUP");
        } else {
          setMethod("SHIP");
        }
        if (points.length > 0) {
          setPickupPointId(points[0].id);
        } else {
          setPickupPointId("");
        }
      })
      .catch((cause) => {
        if (!cancelled) {
          if (isListingUnavailableError(cause)) {
            const msg = resolveListingUnavailableMessage(cause);
            setBlockedUnavailableMessage(msg);
            setError(msg);
            onListingUnavailableRef.current?.();
          } else {
            const msg = translateStorefrontError(cause, "结算商品信息读取失败");
            setInitLoadError(msg);
            setError(msg);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setInitLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialOrder, selections, user]);

  const {
    quote,
    quotedSignature,
    currentSignature,
    priceDiffNotice,
    cartChangeNotice,
    previewLoading,
    negotiatedQuoteFailure,
    pricingLines,
    displayGoodsCents,
    displayFreightCents,
    displayTotalCents,
    requestServerPreview,
    syncFromLatestCartAndRePreview,
    fallbackToListingPrice,
    triggerBlurPreview,
    clearQuote,
    clearDiffNotices,
    resetQuoteState,
  } = useCheckoutQuotePreview({
    step,
    fromCart,
    initLoading,
    blockedUnavailableMessage,
    initLoadError,
    activeSelections,
    activeSelectionsRef,
    setActiveSelections,
    details,
    detailsRef,
    shopPickupAddress: shop?.pickupAddress,
    method,
    pickupPointId,
    pickupPointCount: pickupPoints.length,
    contact,
    contactRef,
    setError,
    onListingUnavailableBlocked: handleListingUnavailableBlocked,
    onCartSynced,
    onReturnToCart,
    onNotify,
    onClose,
  });

  useEffect(() => {
    resetQuoteStateRef.current = resetQuoteState;
  }, [resetQuoteState]);

  const handleFallbackToListingPrice = useCallback(async () => {
    const plainSelections = stripNegotiatedQuotations(
      activeSelectionsRef.current,
    );
    await fallbackToListingPrice(plainSelections, {
      receiver: receiver.trim(),
      phone: phone.trim(),
      address: address.trim(),
    });
  }, [address, fallbackToListingPrice, phone, receiver]);

  const handleSelectSavedAddress = (item: SavedBuyerAddress) => {
    setSelectedAddressId(item.id);
    setReceiver(item.receiver);
    setPhone(item.phone);
    setAddress(item.address);
    setError("");
    void requestServerPreview(
      {
        receiver: item.receiver,
        phone: item.phone,
        address: item.address,
      },
      true,
      "ifShown",
    );
  };

  const handleFillDemoAddress = () => {
    const sample = {
      receiver: user?.login || "王采购",
      phone: "13957106688",
      address: "杭州市滨江区江南大道588号企业集采收货处",
    };
    setSelectedAddressId("NEW");
    setReceiver(sample.receiver);
    setPhone(sample.phone);
    setAddress(sample.address);
    setError("");
    void requestServerPreview(sample, false, "ifShown");
  };

  const handleVerifyPendingOrder = async () => {
    if (!user?.id || !pendingHandle || verifyingPendingRef.current || submittingRef.current) return;
    verifyingPendingRef.current = true;
    setVerifyingPending(true);
    setError("");
    try {
      const result = await reconcilePendingCheckoutHandle(user.id, pendingHandle, {
        queryCommandReceipt: storefrontApi.queryCommandReceipt,
        loadOrderDetail: storefrontApi.loadOrderDetail,
      });
      if (!mountedRef.current) return;
      if (result.outcome === "COMMITTED") {
        setPendingHandle(null);
        setCanReplayActiveHandle(false);
        setPlacedOrder(result.order);
        const removedIds = pendingHandle.fromCart ? activeSelectionsRef.current.map((s) => s.listingId) : [];
        onOrderCreated?.(result.order, removedIds);
        onNotify("已核对确认：订单已创建成功", "success");
        setStep("pay");
      } else if (result.outcome === "EXPIRED_UNCLAIMED") {
        setPendingHandle(null);
        setCanReplayActiveHandle(false);
        onNotify("服务端已确认原结算单过期且未生成订单，已解除锁定", "info");
        void requestServerPreview(undefined, true, true);
      } else if (result.outcome === "CLAIMED_OTHER") {
        setPendingHandle(null);
        setCanReplayActiveHandle(false);
        onNotify("原结算单已生成订单，请前往订单中心核对", "warning");
        onViewOrderInCenter("");
      } else if (result.outcome === "ACTIVE_UNCOMMITTED") {
        setPendingHandle(result.handle);
        setCanReplayActiveHandle(true);
        setError("服务端暂未查到该次提交的成交记录，且原结算单仍在有效期内；可点击「按原结算单重试提交」或稍后再核对。");
      } else {
        setPendingHandle(result.handle);
        setError(result.error ? translateStorefrontError(result.error, "核对提交结果失败，请稍后重试") : "暂无法确认提交结果，请稍后再次核对（请勿重复下单）");
      }
    } finally {
      verifyingPendingRef.current = false;
      if (mountedRef.current) setVerifyingPending(false);
    }
  };

  const handleOrderRejected = async (
    cause: unknown,
    contactInput: CheckoutContactInput,
  ) => {
    const code = (cause as { code?: string })?.code;
    if (code === "CART_CHANGED_REPREVIEW") {
      await syncFromLatestCartAndRePreview(contactInput);
    } else if (
      code === "CHECKOUT_QUOTE_EXPIRED" ||
      code === "CHECKOUT_CHANGED_REPREVIEW"
    ) {
      const refreshed = await requestServerPreview(contactInput, true, true);
      if (shouldOverwriteRepreviewError(refreshed)) {
        setError(
          translateStorefrontError(cause, "结算价格已更新，请核对后重新提交"),
        );
      }
    } else if (isListingUnavailableError(cause)) {
      const msg = resolveListingUnavailableMessage(cause);
      clearQuote();
      handleListingUnavailableBlocked(msg);
    } else {
      setError(translateStorefrontError(cause, "提交订单失败"));
    }
  };

  const handleReplayActiveHandle = async () => {
    if (!user?.id || !pendingHandle?.quoteId || submittingRef.current || verifyingPendingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      const outcome = await executeCheckoutSubmit({
        userId: user.id,
        quoteId: pendingHandle.quoteId,
        quoteExpiresAt: pendingHandle.quoteExpiresAt,
        fromCart: pendingHandle.fromCart,
        summary: pendingHandle.summary,
        existingHandle: pendingHandle,
        placeOrder: storefrontApi.placeOrder,
      });
      if (!mountedRef.current) return;
      if (outcome.outcome === "COMMITTED") {
        setPendingHandle(null);
        setCanReplayActiveHandle(false);
        setPlacedOrder(outcome.order);
        const removedIds = pendingHandle.fromCart ? activeSelectionsRef.current.map((s) => s.listingId) : [];
        onOrderCreated?.(outcome.order, removedIds);
        setStep("pay");
      } else if (outcome.outcome === "REJECTED") {
        setPendingHandle(null);
        setCanReplayActiveHandle(false);
        await handleOrderRejected(outcome.error, { receiver: receiver.trim(), phone: phone.trim(), address: address.trim() });
      } else if (outcome.outcome === "UNKNOWN") {
        setPendingHandle(outcome.handle);
        setCanReplayActiveHandle(false);
        setError("网络或服务响应异常，订单提交结果尚待确认，请点击「只读核对提交结果」确认状态。");
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handlePlaceOrder = async () => {
    if (pendingHandle) {
      setError("存在尚未确认结果的订单提交，请先点击「只读核对提交结果」，切勿重复下单");
      return;
    }
    const validation = validateCheckoutDeliveryInput({
      contact: { receiver, phone, address },
      method,
      pickupPointCount: pickupPoints.length,
      pickupPointId,
    });
    if (!validation.ok) {
      setError(validation.message);
      return;
    }
    const cleanContact = validation.contact;

    // S1 -> S2: If there is no server-verified quote rendered on screen yet,
    // compute and display the quote FIRST — NEVER jump straight from no-quote to order.place!
    if (!quote) {
      if (negotiatedQuoteFailure) {
        await handleFallbackToListingPrice();
        return;
      }
      await requestServerPreview(cleanContact, false, "ifShown");
      return;
    }

    if (submittingRef.current || verifyingPendingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      let activeQuote = quote;
      const quoteExpired = isCheckoutQuoteExpired(activeQuote);

      if (quotedSignature !== currentSignature || quoteExpired) {
        const previewOut = await requestServerPreview(
          cleanContact,
          false,
          true,
        );
        if (!previewOut.quote) {
          return;
        }
        if (previewOut.priceChanged) {
          return;
        }
        activeQuote = previewOut.quote;
      }
      if (!mountedRef.current) return;

      clearDiffNotices();
      const outcome = await executeCheckoutSubmit({
        userId: user?.id ?? "",
        quoteId: activeQuote.id,
        quoteExpiresAt: activeQuote.expiresAt,
        fromCart,
        summary: `${activeSelectionsRef.current.length || activeQuote.lines.length} 款商品`,
        placeOrder: storefrontApi.placeOrder,
      });

      if (!mountedRef.current) return;
      if (outcome.outcome === "BLOCKED_BY_PENDING") {
        setPendingHandle(outcome.pendingHandle);
        setCanReplayActiveHandle(false);
        setError("存在尚未确认结果的订单提交，请先点击「只读核对提交结果」，切勿重复下单");
        return;
      }

      if (outcome.outcome === "COMMITTED") {
        if (method === "SHIP") {
          setAddressBook((prev) =>
            persistUserAddress(user?.id, cleanContact, prev),
          );
        }
        setPendingHandle(null);
        setCanReplayActiveHandle(false);
        setPlacedOrder(outcome.order);
        const removedIds = fromCart
          ? activeSelectionsRef.current.map((s) => s.listingId)
          : [];
        // Backend order.place atomically deducts ordered items from Cart inside the same transaction when fromCart === true.
        onOrderCreated?.(outcome.order, removedIds);
        setStep("pay");
        return;
      }

      if (outcome.outcome === "REJECTED") {
        await handleOrderRejected(outcome.error, cleanContact);
        return;
      }

      // UNKNOWN: keep persisted handle locked and require server-side verification
      setPendingHandle(outcome.handle);
      setCanReplayActiveHandle(false);
      setError(
        "网络或服务响应异常，本次下单结果尚未确认。系统已暂停重复提交，请点击「只读核对提交结果」。",
      );
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const isDemoEnv = health?.liveMode === false;

  // 4 Mandatory Commercial Disclosures
  const commercialDisclosures = useMemo(() => {
    const chosenStore = pickupPoints.find((p) => p.id === pickupPointId);
    const sourceModes =
      quote && quote.lines.length > 0
        ? quote.lines.map((l) => l.fulfillmentMode)
        : activeDetails.map((d) => d.fulfillmentMode);
    return resolveCommercialDisclosures({
      shopSellerType: shop?.sellerType,
      detailSellerType: activeDetails[0]?.sellerType,
      shopLegalName: shop?.legalName,
      shopName: shop?.shopName,
      detailMerchantName: activeDetails[0]?.merchantName,
      method,
      chosenPickupStoreName: chosenStore?.name,
      fulfillmentModes: sourceModes,
      displayFreightCents,
    });
  }, [
    activeDetails,
    displayFreightCents,
    method,
    pickupPointId,
    pickupPoints,
    quote,
    shop?.legalName,
    shop?.sellerType,
    shop?.shopName,
  ]);

  const primaryAction = resolveCheckoutPrimaryAction({
    submitting,
    previewLoading,
    hasQuote: Boolean(quote),
    hasError: Boolean(error),
    negotiatedQuoteFailed: Boolean(negotiatedQuoteFailure),
    hasCartChangeNotice: Boolean(cartChangeNotice),
    hasPriceDiffNotice: Boolean(priceDiffNotice),
    hasPendingHandle: Boolean(pendingHandle),
  });

  return (
    <div className="sf-modal-backdrop" onClick={onClose}>
      <div
        className="sf-checkout-modal"
        role="dialog"
        aria-modal="true"
        aria-label={
          step === "confirm"
            ? "确认订单"
            : step === "pay"
              ? "订单收银台"
              : "付款完成"
        }
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-checkout-head">
          <div className="sf-checkout-steps">
            <span className={step === "confirm" ? "is-active" : "is-done"}>
              1. 确认订单
            </span>
            <i>→</i>
            <span
              className={
                step === "pay" ? "is-active" : step === "done" ? "is-done" : ""
              }
            >
              2. 在线收银台
            </span>
            <i>→</i>
            <span className={step === "done" ? "is-active" : ""}>
              3.{" "}
              {(placedOrder?.delivery?.method ?? method) === "PICKUP"
                ? "到店提货"
                : "等待发货"}
            </span>
          </div>
          <button
            type="button"
            className="sf-modal-close"
            onClick={onClose}
            aria-label="关闭结算弹窗"
          >
            <SfIcon name="close" size={20} />
          </button>
        </div>

        {step === "confirm" && (
          <div className="sf-checkout-body">
            {initLoading ? (
              <div className="sf-state-box">
                <div className="sf-spinner" />
                <p>正在加载结算信息…</p>
              </div>
            ) : blockedUnavailableMessage ||
              (initLoadError && details.length === 0) ? (
              <div
                className="sf-state-box sf-state-error"
                role="alert"
                data-testid="checkout-unavailable-state"
              >
                <h3>
                  {blockedUnavailableMessage
                    ? "当前商品已下架或不可购买"
                    : "结算商品信息加载失败"}
                </h3>
                <p>{blockedUnavailableMessage || initLoadError}</p>
                <div className="sf-foot-btn-pair">
                  {fromCart && onReturnToCart && (
                    <button
                      type="button"
                      className="sf-btn sf-btn-outline"
                      onClick={() =>
                        onReturnToCart(
                          blockedUnavailableMessage ||
                            "请返回进货单调整商品后再发起结算",
                        )
                      }
                    >
                      返回进货单
                    </button>
                  )}
                  <button
                    type="button"
                    className="sf-btn sf-btn-primary"
                    onClick={() =>
                      onReturnToMarket ? onReturnToMarket() : onClose()
                    }
                  >
                    返回商城首页
                  </button>
                  <button
                    type="button"
                    className="sf-btn sf-btn-ghost"
                    onClick={onClose}
                  >
                    关闭窗口
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="sf-delivery-toggle-wrap">
                  <span className="sf-section-label">配送方式</span>
                  <div className="sf-delivery-toggle" role="tablist">
                    {canShip && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={method === "SHIP"}
                        className={`sf-delivery-tab ${method === "SHIP" ? "is-active" : ""}`}
                        onClick={() => setMethod("SHIP")}
                      >
                        <SfIcon name="truck" size={18} />
                        <div>
                          <b>快递寄送</b>
                          <small>送货上门 · 物流可查</small>
                        </div>
                      </button>
                    )}
                    {canPickup && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={method === "PICKUP"}
                        className={`sf-delivery-tab ${method === "PICKUP" ? "is-active" : ""}`}
                        onClick={() => setMethod("PICKUP")}
                      >
                        <SfIcon name="location" size={18} />
                        <div>
                          <b>门店自提</b>
                          <small>凭提货码到店取货</small>
                        </div>
                        <em className="sf-free-badge">免运费</em>
                      </button>
                    )}
                  </div>
                </div>

                {method === "PICKUP" ? (
                  <div className="sf-pickup-selector">
                    {pickupPoints.length > 0 ? (
                      <>
                        <span className="sf-section-label">
                          选择自提门店（{pickupPoints.length} 家）
                        </span>
                        <div className="sf-store-cards">
                          {pickupPoints.map((pt) => {
                            const selected = pickupPointId === pt.id;
                            return (
                              <button
                                key={pt.id}
                                type="button"
                                className={`sf-store-card ${selected ? "is-selected" : ""}`}
                                onClick={() => setPickupPointId(pt.id)}
                              >
                                <div className="sf-store-card-top">
                                  <span className="sf-store-idx">自提点</span>
                                  <b>{pt.name}</b>
                                  {selected && (
                                    <span className="sf-store-check">
                                      <SfIcon name="check" size={14} />
                                    </span>
                                  )}
                                </div>
                                <p>{pt.address}</p>
                                <small>
                                  {pt.businessHours
                                    ? `营业 ${pt.businessHours}`
                                    : "支持预约自提"}
                                  {pt.contactPhone ? ` · ${pt.contactPhone}` : ""}
                                </small>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <div className="sf-legacy-pickup-note">
                        <SfIcon name="location" size={16} />
                        <span>
                          自提地址：
                          {shop?.pickupAddress ||
                            "下单后凭提货码前往店铺仓库提货"}
                        </span>
                      </div>
                    )}

                    <div className="sf-address-section-head">
                      <span className="sf-section-label">提货联系人</span>
                      {!receiver && !phone && isDemoEnv && (
                        <button
                          type="button"
                          className="sf-demo-fill-chip"
                          onClick={handleFillDemoAddress}
                        >
                          填入示例提货人
                        </button>
                      )}
                    </div>

                    <div className="sf-contact-inline">
                      <label>
                        <span>提货人姓名 *</span>
                        <input
                          type="text"
                          value={receiver}
                          onChange={(e) => setReceiver(e.target.value)}
                          onBlur={triggerBlurPreview}
                          placeholder="请输入提货人姓名"
                        />
                      </label>
                      <label>
                        <span>联系手机 *</span>
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          onBlur={triggerBlurPreview}
                          placeholder="用于接收备货通知"
                        />
                      </label>
                    </div>
                  </div>
                ) : (
                  <div className="sf-ship-address-box">
                    <div className="sf-address-section-head">
                      <span className="sf-section-label">收货地址</span>
                      <div className="sf-address-head-actions">
                        {addressBook.length > 0 && selectedAddressId !== "NEW" && (
                          <button
                            type="button"
                            className="sf-link-btn"
                            onClick={() => {
                              setSelectedAddressId("NEW");
                              setReceiver("");
                              setPhone("");
                              setAddress("");
                            }}
                          >
                            + 使用新地址
                          </button>
                        )}
                        {addressBook.length === 0 && isDemoEnv && (
                          <button
                            type="button"
                            className="sf-demo-fill-chip"
                            onClick={handleFillDemoAddress}
                          >
                            填入示例收货地址
                          </button>
                        )}
                      </div>
                    </div>

                    {addressBook.length > 0 && (
                      <div className="sf-saved-addr-grid">
                        {addressBook.map((item) => {
                          const active = selectedAddressId === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              className={`sf-saved-addr-card ${active ? "is-selected" : ""}`}
                              onClick={() => handleSelectSavedAddress(item)}
                            >
                              <div className="sf-saved-addr-top">
                                <b>{item.receiver}</b>
                                <span>{item.phone}</span>
                                {item.isDefault && <em>默认</em>}
                              </div>
                              <p>{item.address}</p>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {(addressBook.length === 0 || selectedAddressId === "NEW") && (
                      <div className="sf-new-addr-fields">
                        <div className="sf-contact-inline">
                          <label>
                            <span>收货人姓名 *</span>
                            <input
                              type="text"
                              value={receiver}
                              onChange={(e) => setReceiver(e.target.value)}
                              onBlur={triggerBlurPreview}
                              placeholder="请输入收货人姓名"
                            />
                          </label>
                          <label>
                            <span>联系电话 *</span>
                            <input
                              type="tel"
                              value={phone}
                              onChange={(e) => setPhone(e.target.value)}
                              onBlur={triggerBlurPreview}
                              placeholder="请输入手机或固话号码"
                            />
                          </label>
                        </div>
                        <label className="sf-address-full">
                          <span>详细收货地址 *</span>
                          <input
                            type="text"
                            value={address}
                            onChange={(e) => setAddress(e.target.value)}
                            onBlur={triggerBlurPreview}
                            placeholder="省 / 市 / 区 / 街道门牌号"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}

                <div className="sf-checkout-items-card">
                  <div className="sf-checkout-shop-bar">
                    <SellerBadge
                      sellerType={shop?.sellerType ?? details[0]?.sellerType}
                      short
                    />
                    <b>
                      {shop?.shopName ?? details[0]?.merchantName ?? "源头店铺"}
                    </b>
                  </div>

                  <div className="sf-checkout-lines">
                    {activeSelections.map((sel) => {
                      const d = details.find(
                        (item) => item.id === sel.listingId,
                      );
                      const imgs = catalogImageIds(d);
                      const quotedLine = quote?.lines.find(
                        (l) => l.listingId === sel.listingId,
                      );
                      const breakdown = pricingLines.find(
                        (p) => p.listingId === sel.listingId,
                      );
                      const {
                        unitCents: fallbackUnit,
                        subtotalCents: fallbackSubtotal,
                      } = computeCheckoutLineFallbackPricing(d, sel.quantity);
                      const lineFulfillMode =
                        quotedLine?.fulfillmentMode ?? d?.fulfillmentMode;

                      return (
                        <div key={sel.listingId} className="sf-checkout-line">
                          <ProductPhoto
                            listingId={sel.listingId}
                            imageId={imgs[0]}
                            category={d?.category}
                            title={d?.title ?? "采购商品"}
                            className="sf-checkout-thumb"
                          />
                          <div className="sf-checkout-line-info">
                            <b>{d?.title ?? quotedLine?.title ?? "采购商品"}</b>
                            <small>
                              数量 × {sel.quantity}
                              {resolveCheckoutLineLabel({
                                hasQuotationId: Boolean(sel.quotationId),
                                hasQuotedLine: Boolean(quotedLine),
                                negotiatedQuoteFailed: Boolean(
                                  negotiatedQuoteFailure,
                                ),
                                previewLoading,
                                breakdownUnitPriceCents:
                                  breakdown?.unitPriceCents,
                                fallbackUnitCents: fallbackUnit,
                              })}
                              {method === "SHIP"
                                ? lineFulfillMode === "SUPPLIER_DROPSHIP"
                                  ? " · 厂家直发"
                                  : " · 自有仓直发"
                                : ""}
                            </small>
                          </div>
                          <div className="sf-checkout-line-amount">
                            <PriceDisplay
                              cents={
                                quotedLine
                                  ? quotedLine.goodsCents
                                  : fallbackSubtotal
                              }
                              size="sm"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <section
                  className="sf-commercial-disclosure-card"
                  aria-label="交易主体与履约开票说明"
                >
                  <div className="sf-commercial-disclosure-head">
                    <SfIcon name="shield" size={15} />
                    <b>交易主体与履约开票说明</b>
                  </div>
                  <dl className="sf-commercial-disclosure-list">
                    <div>
                      <dt>销售与收款主体</dt>
                      <dd>
                        <SellerBadge
                          sellerType={commercialDisclosures.effectiveSellerType}
                          short
                        />
                        <span>{commercialDisclosures.sellerAndPayeeText}</span>
                      </dd>
                    </div>
                    <div>
                      <dt>履约发货方</dt>
                      <dd
                        className={
                          commercialDisclosures.mixedFulfillment
                            ? "is-mixed-warn"
                            : ""
                        }
                      >
                        {commercialDisclosures.fulfillmentText}
                      </dd>
                    </div>
                    <div>
                      <dt>运费计价规则</dt>
                      <dd>{commercialDisclosures.freightRuleText}</dd>
                    </div>
                    <div>
                      <dt>发票开具规则</dt>
                      <dd>{commercialDisclosures.invoiceRuleText}</dd>
                    </div>
                  </dl>
                </section>

                {cartChangeNotice && (
                  <div className="sf-price-diff-banner" role="alert">
                    <div className="sf-price-diff-title">
                      <SfIcon name="spark" size={16} />
                      <strong>{cartChangeNotice.summaryText}</strong>
                    </div>
                    {cartChangeNotice.changeLabels.length > 0 && (
                      <p>
                        明细变动：{cartChangeNotice.changeLabels.join("；")}
                      </p>
                    )}
                    {cartChangeNotice.prevTotalCents !== null &&
                      cartChangeNotice.nextTotalCents !== null &&
                      cartChangeNotice.prevGoodsCents !== null &&
                      cartChangeNotice.nextGoodsCents !== null &&
                      cartChangeNotice.prevFreightCents !== null &&
                      cartChangeNotice.nextFreightCents !== null && (
                        <div className="sf-price-diff-grid">
                          <span>
                            商品小计：¥
                            {formatYuan(cartChangeNotice.prevGoodsCents)} →{" "}
                            <b>
                              ¥{formatYuan(cartChangeNotice.nextGoodsCents)}
                            </b>
                          </span>
                          <span>
                            运费：¥
                            {formatYuan(cartChangeNotice.prevFreightCents)} →{" "}
                            <b>
                              ¥{formatYuan(cartChangeNotice.nextFreightCents)}
                            </b>
                          </span>
                          <span>
                            应付总额：¥
                            {formatYuan(cartChangeNotice.prevTotalCents)} →{" "}
                            <b>
                              ¥{formatYuan(cartChangeNotice.nextTotalCents)}
                            </b>
                          </span>
                        </div>
                      )}
                    {!quote && fromCart && onReturnToCart && (
                      <div>
                        <button
                          type="button"
                          className="sf-btn sf-btn-ghost sf-btn-sm"
                          onClick={() =>
                            onReturnToCart(
                              "已返回进货单，请调整商品后再发起结算",
                            )
                          }
                        >
                          返回进货单
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {priceDiffNotice && (
                  <div className="sf-price-diff-banner" role="alert">
                    <div className="sf-price-diff-title">
                      <SfIcon name="spark" size={16} />
                      <strong>
                        应付总额由 ¥{formatYuan(priceDiffNotice.prevTotalCents)}{" "}
                        变更为 ¥{formatYuan(priceDiffNotice.nextTotalCents)}
                        ，请核对后再次点击「确认新价并提交」
                      </strong>
                    </div>
                    <div className="sf-price-diff-grid">
                      <span>
                        商品小计：¥{formatYuan(priceDiffNotice.prevGoodsCents)} →{" "}
                        <b>¥{formatYuan(priceDiffNotice.nextGoodsCents)}</b>
                      </span>
                      <span>
                        运费：¥{formatYuan(priceDiffNotice.prevFreightCents)} →{" "}
                        <b>¥{formatYuan(priceDiffNotice.nextFreightCents)}</b>
                      </span>
                      <span>
                        应付总额：¥{formatYuan(priceDiffNotice.prevTotalCents)} →{" "}
                        <b>¥{formatYuan(priceDiffNotice.nextTotalCents)}</b>
                      </span>
                    </div>
                  </div>
                )}

                {pendingHandle && !submitting && (
                  <div
                    className="sf-checkout-unknown-panel"
                    data-testid="checkout-unknown-panel"
                  >
                    <div className="sf-checkout-unknown-head">
                      <strong>订单提交结果待确认（已启用防重复下单保护）</strong>
                      <span>
                        为避免重复锁库存与重复下单，请先向服务端只读核对原幂等凭证状态。
                      </span>
                    </div>
                    <div className="sf-checkout-unknown-actions">
                      <button
                        type="button"
                        className="sf-btn sf-btn-buy-now"
                        data-testid="checkout-verify-btn"
                        disabled={verifyingPending || submitting}
                        onClick={() => void handleVerifyPendingOrder()}
                      >
                        {verifyingPending ? "核对中…" : "只读核对提交结果"}
                      </button>
                      {canReplayActiveHandle && pendingHandle.quoteId && (
                        <button
                          type="button"
                          className="sf-btn sf-btn-ghost"
                          data-testid="checkout-replay-btn"
                          disabled={verifyingPending || submitting}
                          onClick={() => void handleReplayActiveHandle()}
                        >
                          按原结算单重试提交
                        </button>
                      )}
                      <button
                        type="button"
                        className="sf-btn sf-btn-ghost"
                        onClick={onClose}
                      >
                        暂时收起（保留待确认状态）
                      </button>
                    </div>
                  </div>
                )}

                {negotiatedQuoteFailure && !quote ? (
                  <div
                    className="sf-inline-alert"
                    role="alert"
                    data-testid="checkout-quote-invalid-alert"
                  >
                    <div>
                      <strong>{negotiatedQuoteFailure.message}</strong>
                      <p>
                        当前议价单已无法用于锁价下单，下方参考金额已回落为商品挂牌价。您可以关闭返回重新议价，或主动切换为按挂牌原价重新结算。
                      </p>
                    </div>
                  </div>
                ) : (
                  error && <div className="sf-inline-alert">{error}</div>
                )}

                <div className="sf-checkout-summary-bar">
                  <div className="sf-summary-breakdown">
                    <span>
                      {quote
                        ? "货款总额："
                        : negotiatedQuoteFailure
                          ? "挂牌参考货款："
                          : "预计货款："}
                      <b>¥{formatYuan(displayGoodsCents)}</b>
                    </span>
                    <span>
                      运费：
                      <b>
                        {displayFreightCents === 0
                          ? "¥0.00（包邮/免运费）"
                          : `¥${formatYuan(displayFreightCents)}`}
                      </b>
                    </span>
                  </div>

                  <div className="sf-summary-submit">
                    <div className="sf-payable-box">
                      <span>
                        {quote
                          ? "应付总额："
                          : negotiatedQuoteFailure
                            ? "挂牌参考总额："
                            : "预计总额："}
                      </span>
                      <PriceDisplay cents={displayTotalCents} size="xl" />
                    </div>
                    {primaryAction.mode === "FALLBACK_LISTING" && (
                      <button
                        type="button"
                        className="sf-btn sf-btn-ghost"
                        disabled={submitting || previewLoading}
                        onClick={onClose}
                      >
                        关闭并返回
                      </button>
                    )}
                    <button
                      type="button"
                      className="sf-btn sf-btn-buy-now sf-btn-submit-order"
                      disabled={
                        submitting || previewLoading || Boolean(pendingHandle)
                      }
                      onClick={() =>
                        void (primaryAction.mode === "FALLBACK_LISTING"
                          ? handleFallbackToListingPrice()
                          : handlePlaceOrder())
                      }
                    >
                      {primaryAction.label}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {step === "pay" && placedOrder && (
          <CheckoutPaymentStep
            user={user}
            initialOrder={initialOrder}
            placedOrder={placedOrder}
            health={health}
            shop={shop}
            fallbackSellerType={details[0]?.sellerType}
            onShopLoaded={setShop}
            onOrderUpdated={setPlacedOrder}
            onOrderPaid={onOrderPaid}
            onPaymentCompleted={() => setStep("done")}
            onViewOrderInCenter={onViewOrderInCenter}
            onNotify={onNotify}
          />
        )}

        {step === "done" && placedOrder && (
          <CheckoutDoneStep
            placedOrder={placedOrder}
            onViewOrderInCenter={onViewOrderInCenter}
            onClose={onClose}
          />
        )}
      </div>
    </div>
  );
}
