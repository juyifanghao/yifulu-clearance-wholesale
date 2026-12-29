import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  resolveCheckoutPrimaryAction,
  stripNegotiatedQuotations,
} from "../../../domain/checkoutQuoteFallback";
import {
  isListingUnavailableError,
  resolveCommercialDisclosures,
  resolveListingUnavailableMessage,
} from "../../../domain/listingAvailability";
import type { BuyerCheckoutContextResponseDTOLineSummaryDTO } from "../../../generated/contracts";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import { queryKeys } from "../../../queries/queryKeys";
import type { HealthStatus, LiveUser } from "../../../types";
import {
  addressFingerprint,
  isValidContactPhone,
  MAX_SAVED_ADDRESSES,
} from "../address-book/addressBookFormModel";
import {
  SF_BTN_GHOST,
  SF_BTN_OUTLINE,
  SF_BTN_PRIMARY,
  SF_SPINNER,
  SF_STATE_BOX,
} from "../StorefrontPrimitives";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import type {
  BuyerOrder,
  CartView,
  CheckoutSelection,
  PickupPointItem,
  SavedBuyerAddress,
  ShopDetail,
} from "../storefrontTypes";
import { CheckoutDeliverySection } from "./CheckoutDeliverySection";
import { CheckoutNoticesAndSummary } from "./CheckoutNoticesAndSummary";
import {
  loadCheckoutBootstrap,
  type CheckoutBootstrapResult,
} from "./checkoutBootstrap";
import {
  buildSelectionsDraftKey,
  clearCheckoutDeliveryDraft,
  readCheckoutDeliveryDraft,
  saveCheckoutDeliveryDraft,
} from "./checkoutDraftStorage";
import type { CheckoutContactInput } from "./checkoutQuotePricing";
import { useCheckoutOrderSubmission } from "./useCheckoutOrderSubmission";
import { useCheckoutQuotePreview } from "./useCheckoutQuotePreview";

interface CheckoutInitState {
  loading: boolean;
  lines: BuyerCheckoutContextResponseDTOLineSummaryDTO[];
  allowShip: boolean;
  allowPickup: boolean;
  deliveryConflict: boolean;
  pickupPoints: PickupPointItem[];
  requiresDisclosureAck: boolean;
  blockedUnavailableMessage: string;
  loadError: string;
}

interface CheckoutDeliveryFormState {
  method: "SHIP" | "PICKUP";
  pickupPointId: string;
  addressBook: SavedBuyerAddress[];
  selectedAddressId: string;
  receiver: string;
  phone: string;
  address: string;
}

const UNAVAILABLE_REASON_PATTERN =
  /(下架|不可售|不可交易|已过期|不存在|暂不可购买)/;

function isCheckoutContextUnavailable(res: CheckoutBootstrapResult): boolean {
  if (res.lines.length === 0) return true;
  if (res.lines.some((line) => line.availability === "UNAVAILABLE")) return true;
  if (res.lines.every((line) => !line.available)) return true;
  if (Boolean(res.blockedReason) && UNAVAILABLE_REASON_PATTERN.test(res.blockedReason)) return true;
  if (res.deliveryConflict) return false;
  return !res.allowShip && !res.allowPickup;
}

const INITIAL_INIT_STATE: CheckoutInitState = {
  loading: true,
  lines: [],
  allowShip: true,
  allowPickup: false,
  deliveryConflict: false,
  pickupPoints: [],
  requiresDisclosureAck: false,
  blockedUnavailableMessage: "",
  loadError: "",
};

export interface CheckoutConfirmStepProps {
  user: LiveUser | null;
  selections?: CheckoutSelection[];
  fromCart: boolean;
  health: HealthStatus | null;
  shop: ShopDetail | null;
  onShopLoaded: (shop: ShopDetail | null) => void;
  onFallbackSellerType: (sellerType: string | undefined) => void;
  onMethodSync: (method: "SHIP" | "PICKUP") => void;
  onClose: () => void;
  onCartSynced?: (cart: CartView) => void;
  onListingUnavailable?: () => void;
  onReturnToMarket?: () => void;
  onReturnToCart?: (message: string) => void;
  onOrderCommitted: (order: BuyerOrder, removedCartListingIds: string[]) => void;
  onViewOrderInCenter: (orderId: string) => void;
  onBusyChange?: (busy: boolean) => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}

export function CheckoutConfirmStep({
  user,
  selections,
  fromCart,
  health,
  shop,
  onShopLoaded,
  onFallbackSellerType,
  onMethodSync,
  onClose,
  onCartSynced,
  onListingUnavailable,
  onReturnToMarket,
  onReturnToCart,
  onOrderCommitted,
  onViewOrderInCenter,
  onBusyChange,
  onNotify,
}: CheckoutConfirmStepProps) {
  const queryClient = useAppQueryClient();
  const [activeSelections, setActiveSelections] = useState<CheckoutSelection[]>(
    () => selections ?? [],
  );
  const [initState, setInitState] = useState<CheckoutInitState>(INITIAL_INIT_STATE);
  const [delivery, setDelivery] = useState<CheckoutDeliveryFormState>({
    method: "SHIP",
    pickupPointId: "",
    addressBook: [],
    selectedAddressId: "NEW",
    receiver: "",
    phone: "",
    address: "",
  });
  const [purchasePurpose, setPurchasePurpose] = useState<
    "PERSONAL_USE" | "STORE_RESTOCK" | "ENTERPRISE_PROCUREMENT"
  >("ENTERPRISE_PROCUREMENT");
  const [disclosureAcknowledged, setDisclosureAcknowledged] = useState(false);
  const [error, setError] = useState("");

  const activeSelectionsRef = useRef<CheckoutSelection[]>(selections ?? []);
  const contextLinesRef = useRef<BuyerCheckoutContextResponseDTOLineSummaryDTO[]>([]);
  const contactRef = useRef<CheckoutContactInput>({
    receiver: "",
    phone: "",
    address: "",
  });
  const addressBookRef = useRef<SavedBuyerAddress[]>([]);
  const resetQuoteStateRef = useRef<() => void>(() => undefined);
  const receiverInputRef = useRef<HTMLInputElement | null>(null);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);
  const addressInputRef = useRef<HTMLInputElement | null>(null);
  const callbacksRef = useRef({
    onShopLoaded,
    onFallbackSellerType,
    onListingUnavailable,
  });

  useEffect(() => {
    callbacksRef.current = {
      onShopLoaded,
      onFallbackSellerType,
      onListingUnavailable,
    };
  }, [onFallbackSellerType, onListingUnavailable, onShopLoaded]);

  useEffect(() => {
    onMethodSync(delivery.method);
  }, [delivery.method, onMethodSync]);

  const contact = useMemo<CheckoutContactInput>(
    () => ({
      receiver: delivery.receiver,
      phone: delivery.phone,
      address: delivery.address,
    }),
    [delivery.address, delivery.phone, delivery.receiver],
  );
  useEffect(() => {
    contactRef.current = contact;
  }, [contact]);
  useEffect(() => {
    contextLinesRef.current = initState.lines;
  }, [initState.lines]);
  useEffect(() => {
    addressBookRef.current = delivery.addressBook;
  }, [delivery.addressBook]);

  const handleListingUnavailableBlocked = useCallback((msg: string) => {
    setInitState((prev) => ({ ...prev, blockedUnavailableMessage: msg }));
    setError(msg);
    callbacksRef.current.onListingUnavailable?.();
  }, []);

  const canShip = initState.allowShip;
  const canPickup = initState.allowPickup;
  const deliveryConflict = initState.deliveryConflict;
  const pickupPoints = initState.pickupPoints;

  useEffect(() => {
    if (!selections || selections.length === 0) return;
    let cancelled = false;
    activeSelectionsRef.current = selections;
    setActiveSelections(selections);
    setInitState(INITIAL_INIT_STATE);
    callbacksRef.current.onShopLoaded(null);
    callbacksRef.current.onFallbackSellerType(undefined);
    setError("");
    resetQuoteStateRef.current();

    loadCheckoutBootstrap(selections, fromCart)
      .then((res) => {
        if (cancelled) return;
        callbacksRef.current.onFallbackSellerType(res.shop.sellerType);
        callbacksRef.current.onShopLoaded(res.shop);

        const unavailable = isCheckoutContextUnavailable(res);
        const blockedUnavailableMessage = unavailable
          ? res.blockedReason || res.pickupUnavailableReason || "商品已下架或暂不可售"
          : "";
        if (unavailable) {
          setInitState({
            loading: false,
            lines: res.lines,
            allowShip: res.allowShip,
            allowPickup: res.allowPickup,
            deliveryConflict: res.deliveryConflict,
            pickupPoints: res.pickupPoints,
            requiresDisclosureAck: res.requiresDisclosureAck,
            blockedUnavailableMessage,
            loadError: "",
          });
          setError(blockedUnavailableMessage);
          callbacksRef.current.onListingUnavailable?.();
          return;
        }

        const draft = res.deliveryConflict
          ? null
          : readCheckoutDeliveryDraft(user?.id, selections);
        const restoredMethod =
          draft &&
          ((draft.method === "SHIP" && res.allowShip) ||
            (draft.method === "PICKUP" && res.allowPickup))
            ? draft.method
            : res.method;
        const restoredSelectedId = draft
          ? draft.selectedAddressId === "NEW" ||
            res.addressBook.some((a) => a.id === draft.selectedAddressId)
            ? draft.selectedAddressId
            : "NEW"
          : res.selectedAddressId;
        const restoredReceiver = draft ? draft.receiver : res.receiver;
        const restoredPhone = draft ? draft.phone : res.phone;
        const restoredAddress = draft ? draft.address : res.address;
        const restoredPickupId =
          draft &&
          draft.pickupPointId &&
          res.pickupPoints.some((p) => p.id === draft.pickupPointId)
            ? draft.pickupPointId
            : res.pickupPointId;

        contactRef.current = {
          receiver: restoredReceiver,
          phone: restoredPhone,
          address: restoredAddress,
        };
        addressBookRef.current = res.addressBook;
        contextLinesRef.current = res.lines;

        setInitState({
          loading: false,
          lines: res.lines,
          allowShip: res.allowShip,
          allowPickup: res.allowPickup,
          deliveryConflict: res.deliveryConflict,
          pickupPoints: res.pickupPoints,
          requiresDisclosureAck: res.requiresDisclosureAck,
          blockedUnavailableMessage: "",
          loadError: "",
        });
        setDelivery({
          method: restoredMethod,
          pickupPointId: restoredPickupId,
          addressBook: res.addressBook,
          selectedAddressId: restoredSelectedId,
          receiver: restoredReceiver,
          phone: restoredPhone,
          address: restoredAddress,
        });
        if (res.blockedReason && !res.deliveryConflict) {
          setError(res.blockedReason);
        }
      })
      .catch((cause) => {
        if (cancelled) return;
        if (isListingUnavailableError(cause)) {
          const msg = resolveListingUnavailableMessage(cause);
          setInitState((prev) => ({
            ...prev,
            loading: false,
            blockedUnavailableMessage: msg,
          }));
          setError(msg);
          callbacksRef.current.onListingUnavailable?.();
        } else {
          const msg = translateStorefrontError(cause, "结算商品信息读取失败");
          setInitState((prev) => ({
            ...prev,
            loading: false,
            loadError: msg,
          }));
          setError(msg);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [fromCart, selections, user?.id]);

  const preview = useCheckoutQuotePreview({
    step: "confirm",
    fromCart,
    initLoading: initState.loading,
    blockedUnavailableMessage: initState.blockedUnavailableMessage,
    initLoadError: initState.loadError,
    deliveryConflict,
    activeSelections,
    activeSelectionsRef,
    setActiveSelections,
    contextLines: initState.lines,
    contextLinesRef,
    shopPickupAddress: shop?.pickupAddress,
    method: delivery.method,
    pickupPointId: delivery.pickupPointId,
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
    resetQuoteStateRef.current = preview.resetQuoteState;
  }, [preview.resetQuoteState]);

  const quoteDisclosureDigest = preview.quote?.disclosureSummaryDigest ?? "";
  const effectiveRequiresDisclosureAck = Boolean(
    preview.quote?.requiresDisclosureAck ?? initState.requiresDisclosureAck,
  );
  useEffect(() => {
    setDisclosureAcknowledged(false);
  }, [quoteDisclosureDigest, effectiveRequiresDisclosureAck]);

  const { fallbackToListingPrice } = preview;
  const handleFallbackToListingPrice = useCallback(async () => {
    const plainSelections = stripNegotiatedQuotations(
      activeSelectionsRef.current,
    );
    await fallbackToListingPrice(plainSelections, {
      receiver: delivery.receiver.trim(),
      phone: delivery.phone.trim(),
      address: delivery.address.trim(),
    });
  }, [
    delivery.address,
    delivery.phone,
    delivery.receiver,
    fallbackToListingPrice,
  ]);

  const handlePersistShipAddress = useCallback(
    (cleanContact: CheckoutContactInput) => {
      const userId = user?.id?.trim();
      if (!userId) return;
      const current = addressBookRef.current;
      if (current.length >= MAX_SAVED_ADDRESSES) return;
      const fp = addressFingerprint(cleanContact);
      if (current.some((item) => addressFingerprint(item) === fp)) return;

      const isDefault = current.length === 0;
      void storefrontApi
        .saveBuyerAddress({
          id: "",
          receiver: cleanContact.receiver,
          phone: cleanContact.phone,
          address: cleanContact.address,
          isDefault,
        })
        .then(() =>
          queryClient.invalidateQueries({
            queryKey: queryKeys.buyer.resource(userId, "addresses"),
          }),
        )
        .catch(() => undefined);
    },
    [queryClient, user?.id],
  );

  const handleOrderCommittedWithCleanup = useCallback(
    (order: BuyerOrder, removedCartListingIds: string[]) => {
      clearCheckoutDeliveryDraft();
      onOrderCommitted(order, removedCartListingIds);
    },
    [onOrderCommitted],
  );

  const focusFirstMissingDeliveryInput = useCallback(() => {
    const cleanReceiver = delivery.receiver.trim();
    const cleanPhone = delivery.phone.trim();
    const cleanAddress = delivery.address.trim();
    if (!cleanReceiver || cleanReceiver.length > 80) {
      receiverInputRef.current?.focus();
      return;
    }
    if (
      !cleanPhone ||
      cleanPhone.length > 40 ||
      !isValidContactPhone(cleanPhone)
    ) {
      phoneInputRef.current?.focus();
      return;
    }
    if (
      delivery.method === "SHIP" &&
      (!cleanAddress || cleanAddress.length > 500)
    ) {
      addressInputRef.current?.focus();
    }
  }, [
    delivery.address,
    delivery.method,
    delivery.phone,
    delivery.receiver,
  ]);

  const submission = useCheckoutOrderSubmission({
    user,
    fromCart,
    method: delivery.method,
    pickupPointCount: pickupPoints.length,
    pickupPointId: delivery.pickupPointId,
    contact,
    purchasePurpose,
    disclosureAcknowledged,
    activeSelectionsRef,
    quote: preview.quote,
    estimatedGoodsCents: preview.estimatedGoodsCents,
    quotedSignature: preview.quotedSignature,
    currentSignature: preview.currentSignature,
    negotiatedQuoteFailure: preview.negotiatedQuoteFailure,
    requestServerPreview: preview.requestServerPreview,
    syncFromLatestCartAndRePreview: preview.syncFromLatestCartAndRePreview,
    onFallbackToListingPrice: handleFallbackToListingPrice,
    clearQuote: preview.clearQuote,
    clearDiffNotices: preview.clearDiffNotices,
    setError,
    onInvalidDeliveryInput: focusFirstMissingDeliveryInput,
    onListingUnavailableBlocked: handleListingUnavailableBlocked,
    onPersistShipAddress: handlePersistShipAddress,
    onOrderCommitted: handleOrderCommittedWithCleanup,
    onViewOrderInCenter,
    onNotify,
  });

  const isBusy = submission.submitting || submission.verifyingPending;
  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  useEffect(() => {
    if (
      initState.loading ||
      deliveryConflict ||
      !user?.id ||
      activeSelections.length === 0
    )
      return;
    if (
      !delivery.receiver &&
      !delivery.phone &&
      !delivery.address &&
      delivery.method === "SHIP"
    )
      return;
    saveCheckoutDeliveryDraft({
      userId: user.id,
      selectionsKey: buildSelectionsDraftKey(activeSelections),
      method: delivery.method,
      pickupPointId: delivery.pickupPointId,
      selectedAddressId: delivery.selectedAddressId,
      receiver: delivery.receiver,
      phone: delivery.phone,
      address: delivery.address,
      savedAt: Date.now(),
    });
  }, [
    activeSelections,
    delivery.address,
    delivery.method,
    delivery.phone,
    delivery.pickupPointId,
    delivery.receiver,
    delivery.selectedAddressId,
    deliveryConflict,
    initState.loading,
    user?.id,
  ]);

  const handleSelectSavedAddress = (item: SavedBuyerAddress) => {
    setDelivery((prev) => ({
      ...prev,
      selectedAddressId: item.id,
      receiver: item.receiver,
      phone: item.phone,
      address: item.address,
    }));
    setError("");
    void preview.requestServerPreview(
      { receiver: item.receiver, phone: item.phone, address: item.address },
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
    setDelivery((prev) => ({ ...prev, selectedAddressId: "NEW", ...sample }));
    setError("");
    void preview.requestServerPreview(sample, false, "ifShown");
  };

  const commercialDisclosures = useMemo(() => {
    const chosenStore = pickupPoints.find((p) => p.id === delivery.pickupPointId);
    const sourceModes =
      preview.quote && preview.quote.lines.length > 0
        ? preview.quote.lines.map((l) => l.fulfillmentMode)
        : [];
    return resolveCommercialDisclosures({
      shopSellerType: shop?.sellerType,
      shopLegalName: shop?.legalName,
      shopName: shop?.shopName,
      method: delivery.method,
      chosenPickupStoreName: chosenStore?.name,
      fulfillmentModes: sourceModes,
      displayFreightCents: preview.displayFreightCents,
      freightMode: preview.quote?.freightMode,
      freightSettlement: preview.quote?.freightSettlement,
      freightPendingConfirmation: preview.quote?.freightPendingConfirmation,
      estimatedFreightMinCents: preview.quote?.estimatedFreightMinCents,
      estimatedFreightMaxCents: preview.quote?.estimatedFreightMaxCents,
      freightNote: preview.quote?.freightNote,
      handlingTerms: preview.quote?.handlingTerms,
    });
  }, [
    delivery.method,
    delivery.pickupPointId,
    preview.displayFreightCents,
    pickupPoints,
    preview.quote,
    shop?.legalName,
    shop?.sellerType,
    shop?.shopName,
  ]);

  const primaryAction = resolveCheckoutPrimaryAction({
    submitting: submission.submitting,
    previewLoading: preview.previewLoading,
    hasQuote: Boolean(preview.quote),
    hasError: Boolean(error),
    negotiatedQuoteFailed: Boolean(preview.negotiatedQuoteFailure),
    hasCartChangeNotice: Boolean(preview.cartChangeNotice),
    hasPriceDiffNotice: Boolean(preview.priceDiffNotice),
    hasPendingHandle: Boolean(submission.pendingHandle),
  });

  if (initState.loading) {
    return (
      <div className="flex-1 overflow-y-auto p-5">
        <div className={SF_STATE_BOX}>
          <div className={SF_SPINNER} />
          <p className="text-console text-ink-muted">正在加载结算信息…</p>
        </div>
      </div>
    );
  }

  if (
    initState.blockedUnavailableMessage ||
    (initState.loadError && initState.lines.length === 0)
  ) {
    return (
      <div className="flex-1 overflow-y-auto p-5">
        <div
          className={`${SF_STATE_BOX} border-red-200 bg-status-danger-soft/30`}
          role="alert"
          data-testid="checkout-unavailable-state"
        >
          <h3 className="text-base font-bold text-ink-storefront">
            {initState.blockedUnavailableMessage
              ? "当前商品已下架或不可购买"
              : "结算商品信息加载失败"}
          </h3>
          <p className="text-console text-status-danger">
            {initState.blockedUnavailableMessage || initState.loadError}
          </p>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
            {fromCart && onReturnToCart && (
              <button
                type="button"
                className={SF_BTN_OUTLINE}
                onClick={() =>
                  onReturnToCart(
                    initState.blockedUnavailableMessage ||
                      "请返回进货单调整商品后再发起结算",
                  )
                }
              >
                返回进货单
              </button>
            )}
            <button
              type="button"
              className={SF_BTN_PRIMARY}
              onClick={() =>
                onReturnToMarket ? onReturnToMarket() : onClose()
              }
            >
              返回商城首页
            </button>
            <button type="button" className={SF_BTN_GHOST} onClick={onClose}>
              关闭窗口
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 space-y-4 overflow-y-auto px-5 pt-5 pb-0">
      <CheckoutDeliverySection
        canShip={canShip}
        canPickup={canPickup}
        deliveryConflict={deliveryConflict}
        method={delivery.method}
        pickupPoints={pickupPoints}
        pickupPointId={delivery.pickupPointId}
        shopPickupAddress={shop?.pickupAddress}
        addressBook={delivery.addressBook}
        selectedAddressId={delivery.selectedAddressId}
        receiver={delivery.receiver}
        phone={delivery.phone}
        address={delivery.address}
        isDemoEnv={health?.liveMode === false}
        receiverInputRef={receiverInputRef}
        phoneInputRef={phoneInputRef}
        addressInputRef={addressInputRef}
        onMethodChange={(next) => {
          if (next === delivery.method) return;
          setError("");
          preview.resetDeliveryComparison();
          setDelivery((prev) => ({ ...prev, method: next }));
        }}
        onPickupPointChange={(next) => {
          if (next === delivery.pickupPointId) return;
          setError("");
          preview.resetDeliveryComparison();
          setDelivery((prev) => ({ ...prev, pickupPointId: next }));
        }}
        onSelectSavedAddress={handleSelectSavedAddress}
        onResetNewAddress={() => {
          setError("");
          setDelivery((prev) => ({
            ...prev,
            selectedAddressId: "NEW",
            receiver: "",
            phone: "",
            address: "",
          }));
        }}
        onFillDemoAddress={handleFillDemoAddress}
        onReceiverChange={(next) => {
          setError("");
          setDelivery((prev) => ({ ...prev, receiver: next }));
        }}
        onPhoneChange={(next) => {
          setError("");
          setDelivery((prev) => ({ ...prev, phone: next }));
        }}
        onAddressChange={(next) => {
          setError("");
          setDelivery((prev) => ({ ...prev, address: next }));
        }}
        onBlurPreview={preview.triggerBlurPreview}
        onReturnToCart={onReturnToCart}
        onClose={onClose}
      />

      <CheckoutNoticesAndSummary
        shop={shop}
        contextLines={initState.lines}
        contextRequiresDisclosureAck={initState.requiresDisclosureAck}
        activeSelections={activeSelections}
        quote={preview.quote}
        pricingLines={preview.pricingLines}
        method={delivery.method}
        fromCart={fromCart}
        deliveryConflict={deliveryConflict}
        previewLoading={preview.previewLoading}
        submitting={submission.submitting}
        verifyingPending={submission.verifyingPending}
        negotiatedQuoteFailure={preview.negotiatedQuoteFailure}
        commercialDisclosures={commercialDisclosures}
        cartChangeNotice={preview.cartChangeNotice}
        priceDiffNotice={preview.priceDiffNotice}
        pendingHandle={submission.pendingHandle}
        canReplayActiveHandle={submission.canReplayActiveHandle}
        canUnlockActiveHandle={submission.canUnlockActiveHandle}
        error={error}
        displayGoodsCents={preview.displayGoodsCents}
        displayFreightCents={preview.displayFreightCents}
        displayTotalCents={preview.displayTotalCents}
        purchasePurpose={purchasePurpose}
        disclosureAcknowledged={disclosureAcknowledged}
        onPurchasePurposeChange={(next) => {
          setPurchasePurpose(next);
          setError("");
        }}
        onDisclosureAcknowledgedChange={(checked) => {
          setDisclosureAcknowledged(checked);
          setError("");
        }}
        primaryAction={primaryAction}
        onReturnToCart={onReturnToCart}
        onVerifyPendingOrder={() => void submission.handleVerifyPendingOrder()}
        onReplayActiveHandle={() => void submission.handleReplayActiveHandle()}
        onUnlockPendingHandle={submission.handleUnlockPendingHandle}
        onFallbackToListingPrice={() => void handleFallbackToListingPrice()}
        onPlaceOrder={() => {
          if (!deliveryConflict) void submission.handlePlaceOrder();
        }}
        onClose={onClose}
      />
    </div>
  );
}
