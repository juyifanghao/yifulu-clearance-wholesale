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
  sortPickupPoints,
  supportsPickup,
  supportsShipping,
} from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { executeCheckoutSubmit } from "./checkoutTxController";
import {
  isCheckoutQuoteExpired,
  validateCheckoutDeliveryInput,
  type CheckoutContactInput,
} from "./checkout/checkoutQuotePricing";
import { useCheckoutQuotePreview } from "./checkout/useCheckoutQuotePreview";
import { CheckoutDeliverySection } from "./checkout/CheckoutDeliverySection";
import { CheckoutDoneStep } from "./checkout/CheckoutDoneStep";
import { CheckoutNoticesAndSummary } from "./checkout/CheckoutNoticesAndSummary";
import { CheckoutPaymentStep } from "./checkout/CheckoutPaymentStep";
import {
  readPendingCheckoutHandle,
  reconcilePendingCheckoutHandle,
  subscribeTxHandles,
  type TxRecoveryHandle,
} from "../../services/txRecoveryStore";
import { SfIcon } from "./StorefrontIcons";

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
                <CheckoutDeliverySection
                  canShip={canShip}
                  canPickup={canPickup}
                  method={method}
                  pickupPoints={pickupPoints}
                  pickupPointId={pickupPointId}
                  shopPickupAddress={shop?.pickupAddress}
                  addressBook={addressBook}
                  selectedAddressId={selectedAddressId}
                  receiver={receiver}
                  phone={phone}
                  address={address}
                  isDemoEnv={isDemoEnv}
                  onMethodChange={setMethod}
                  onPickupPointChange={setPickupPointId}
                  onSelectSavedAddress={handleSelectSavedAddress}
                  onResetNewAddress={() => {
                    setSelectedAddressId("NEW");
                    setReceiver("");
                    setPhone("");
                    setAddress("");
                  }}
                  onFillDemoAddress={handleFillDemoAddress}
                  onReceiverChange={setReceiver}
                  onPhoneChange={setPhone}
                  onAddressChange={setAddress}
                  onBlurPreview={triggerBlurPreview}
                />

                <CheckoutNoticesAndSummary
                  shop={shop}
                  details={details}
                  activeSelections={activeSelections}
                  quote={quote}
                  pricingLines={pricingLines}
                  method={method}
                  fromCart={fromCart}
                  previewLoading={previewLoading}
                  submitting={submitting}
                  verifyingPending={verifyingPending}
                  negotiatedQuoteFailure={negotiatedQuoteFailure}
                  commercialDisclosures={commercialDisclosures}
                  cartChangeNotice={cartChangeNotice}
                  priceDiffNotice={priceDiffNotice}
                  pendingHandle={pendingHandle}
                  canReplayActiveHandle={canReplayActiveHandle}
                  error={error}
                  displayGoodsCents={displayGoodsCents}
                  displayFreightCents={displayFreightCents}
                  displayTotalCents={displayTotalCents}
                  primaryAction={primaryAction}
                  onReturnToCart={onReturnToCart}
                  onVerifyPendingOrder={() => void handleVerifyPendingOrder()}
                  onReplayActiveHandle={() => void handleReplayActiveHandle()}
                  onFallbackToListingPrice={() => void handleFallbackToListingPrice()}
                  onPlaceOrder={() => void handlePlaceOrder()}
                  onClose={onClose}
                />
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
