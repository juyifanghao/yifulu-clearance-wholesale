import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { HealthStatus, LiveUser } from "../../types";
import type {
  BuyerOrder,
  BuyerPayment,
  CartView,
  CatalogDetail,
  CheckoutCartChangeNotice,
  CheckoutPriceDiffNotice,
  CheckoutPriceSnapshot,
  CheckoutQuoteView,
  CheckoutSelection,
  PickupPointItem,
  SavedBuyerAddress,
  ShopDetail,
} from "./storefrontTypes";
import {
  formatCartCheckoutDiffEntry,
  reconcileCheckoutSelectionsWithCart,
} from "../../domain/checkoutCartSync";
import { formatShanghaiDateTime } from "../../domain/dateTime";
import {
  isNegotiatedQuoteInvalidCode,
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
  formatCountdownText,
  formatYuan,
  matchWholesaleTier,
  shortDocNo,
  sortPickupPoints,
  supportsPickup,
  supportsShipping,
} from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { executeCheckoutSubmit } from "./checkoutTxController";
import {
  readPendingCheckoutHandle,
  reconcilePendingCheckoutHandle,
  subscribeTxHandles,
  type TxRecoveryHandle,
} from "../../services/txRecoveryStore";
import {
  OrderPhoto,
  PriceDisplay,
  ProductPhoto,
  SellerBadge,
  SfIcon,
} from "./StorefrontIcons";
import { SingleImageUploadCard } from "./StorefrontWidgets";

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

  const [quote, setQuote] = useState<CheckoutQuoteView | null>(null);
  const [quotedSignature, setQuotedSignature] = useState("");
  const [priceDiffNotice, setPriceDiffNotice] =
    useState<CheckoutPriceDiffNotice | null>(null);
  const [cartChangeNotice, setCartChangeNotice] =
    useState<CheckoutCartChangeNotice | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verifyingPending, setVerifyingPending] = useState(false);
  const [pendingHandle, setPendingHandle] = useState<TxRecoveryHandle | null>(
    () => (initialOrder ? null : readPendingCheckoutHandle(user?.id)),
  );
  const [canReplayActiveHandle, setCanReplayActiveHandle] = useState(false);
  const [negotiatedQuoteFailure, setNegotiatedQuoteFailure] = useState<{
    code: string;
    message: string;
  } | null>(null);
  const [error, setError] = useState("");

  const [placedOrder, setPlacedOrder] = useState<BuyerOrder | null>(
    initialOrder,
  );
  const [existingPayment, setExistingPayment] = useState<BuyerPayment | null>(
    null,
  );
  const [showVoucherForm, setShowVoucherForm] = useState(false);
  const [voucherFile, setVoucherFile] = useState<File | null>(null);
  const [voucherNote, setVoucherNote] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

  const previewSeqRef = useRef(0);
  const submittingRef = useRef(false);
  const negotiatedQuoteFailedRef = useRef(false);
  const activeSelectionsRef = useRef<CheckoutSelection[]>(selections ?? []);
  const detailsRef = useRef<CatalogDetail[]>([]);
  const contactRef = useRef({ receiver: "", phone: "", address: "" });
  const shownSnapshotRef = useRef<CheckoutPriceSnapshot | null>(null);
  const callbacksRef = useRef({
    onClose,
    onCartSynced,
    onReturnToCart,
    onNotify,
  });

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

  useEffect(() => {
    contactRef.current = { receiver, phone, address };
  }, [receiver, phone, address]);

  useEffect(() => {
    detailsRef.current = details;
  }, [details]);

  useEffect(() => {
    callbacksRef.current = {
      onClose,
      onCartSynced,
      onReturnToCart,
      onNotify,
    };
  }, [onCartSynced, onClose, onNotify, onReturnToCart]);

  useEffect(() => {
    storefrontApi
      .health()
      .then((h) => {
        setHealth(h);
        const sim =
          h.liveMode !== true &&
          Boolean(h.wechatPaySimulator || h.wechatPayMode === "SIMULATOR");
        if (!sim && h.bankTransfer) {
          setShowVoucherForm(true);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (step !== "pay" || !placedOrder?.expiresAt) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [step, placedOrder?.expiresAt]);

  useEffect(() => {
    if (!initialOrder) return;
    storefrontApi
      .loadBuyerPayments()
      .then((list) => {
        const found = list.find((p) => p.orderId === initialOrder.id) ?? null;
        setExistingPayment(found);
        if (found?.channel === "BANK") {
          setShowVoucherForm(true);
        }
      })
      .catch(() => undefined);
    if (initialOrder.merchantId) {
      storefrontApi
        .loadShop(initialOrder.merchantId)
        .then(setShop)
        .catch(() => undefined);
    }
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
    setQuote(null);
    setQuotedSignature("");
    setPriceDiffNotice(null);
    setCartChangeNotice(null);
    negotiatedQuoteFailedRef.current = false;
    setNegotiatedQuoteFailure(null);
    shownSnapshotRef.current = null;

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

  const currentSignature = useMemo(() => {
    const selKey = activeSelections
      .map((s) => `${s.listingId}:${s.quantity}:${s.quotationId || ""}`)
      .join(",");
    return `${selKey}|${Boolean(fromCart)}|${method}|${pickupPointId}|${receiver.trim()}|${phone.trim()}|${address.trim()}`;
  }, [activeSelections, address, fromCart, method, phone, pickupPointId, receiver]);

  const localEstimate = useMemo(() => {
    let goodsCents = 0;
    const feeBySpu = new Map<string, number>();
    for (const sel of activeSelections) {
      const d = details.find((item) => item.id === sel.listingId);
      if (!d) continue;
      if (d.scene === "CLEARANCE") {
        const lineGoods =
          d.saleMode === "TAKE_ALL" ? d.priceCents : d.priceCents * sel.quantity;
        goodsCents += lineGoods;
        feeBySpu.set(d.id, d.deliveryFeeCents ?? 0);
      } else {
        const tier = matchWholesaleTier(d.tiers, sel.quantity);
        const unitCents = tier ? tier.unitPriceCents : d.priceCents;
        goodsCents += unitCents * sel.quantity;
        const spuKey = d.spuId || d.id;
        feeBySpu.set(
          spuKey,
          Math.max(feeBySpu.get(spuKey) ?? 0, d.deliveryFeeCents ?? 0),
        );
      }
    }
    const freightCents =
      method === "PICKUP"
        ? 0
        : Array.from(feeBySpu.values()).reduce((s, n) => s + n, 0);
    return {
      goodsCents,
      freightCents,
      totalCents: goodsCents + freightCents,
    };
  }, [activeSelections, details, method]);

  const runServerPreview = useCallback(
    async (
      overrideContact?: { receiver: string; phone: string; address: string },
      silentIfIncomplete = false,
      detectPriceDiff = false,
      overrideSelections?: CheckoutSelection[],
    ): Promise<{
      quote: CheckoutQuoteView | null;
      priceChanged: boolean;
      cartChanged: boolean;
      errorCode?: string;
    }> => {
      const effectiveSelections =
        overrideSelections ?? activeSelectionsRef.current;
      if (!effectiveSelections || effectiveSelections.length === 0) {
        return { quote: null, priceChanged: false, cartChanged: false };
      }
      const c = overrideContact ?? contactRef.current;
      const cleanReceiver = c.receiver.trim();
      const cleanPhone = c.phone.trim();
      const cleanAddress = c.address.trim();

      if (!cleanReceiver || !cleanPhone) {
        if (!silentIfIncomplete) {
          setError("请填写收货或提货联系人姓名与联系电话");
        }
        return { quote: null, priceChanged: false, cartChanged: false };
      }
      if (method === "SHIP" && !cleanAddress) {
        if (!silentIfIncomplete) {
          setError("请填写详细的快递收货地址");
        }
        return { quote: null, priceChanged: false, cartChanged: false };
      }
      if (method === "PICKUP" && pickupPoints.length > 0 && !pickupPointId) {
        if (!silentIfIncomplete) {
          setError("请选择自提门店");
        }
        return { quote: null, priceChanged: false, cartChanged: false };
      }

      const seq = ++previewSeqRef.current;
      const prevShown = shownSnapshotRef.current;
      setPreviewLoading(true);
      setError("");
      try {
        const selectedPointId =
          method === "PICKUP" && pickupPoints.length > 0 ? pickupPointId : "";
        const fallbackPickupAddress =
          method === "PICKUP" && pickupPoints.length === 0
            ? shop?.pickupAddress || "到店自提"
            : "";

        const selKey = effectiveSelections
          .map((s) => `${s.listingId}:${s.quantity}:${s.quotationId || ""}`)
          .join(",");
        const sig = `${selKey}|${Boolean(fromCart)}|${method}|${pickupPointId}|${cleanReceiver}|${cleanPhone}|${cleanAddress}`;

        const res = await storefrontApi.previewCheckout({
          fromCart: Boolean(fromCart),
          selections: effectiveSelections.map((s) => ({
            listingId: s.listingId,
            quantity: s.quantity,
            quotationId: s.quotationId || "",
          })),
          delivery: {
            method,
            receiver: cleanReceiver,
            phone: cleanPhone,
            address: method === "SHIP" ? cleanAddress : fallbackPickupAddress,
            pickupPointId: selectedPointId || undefined,
          },
          pickupPointId: selectedPointId || undefined,
        });

        let changed = false;
        if (seq === previewSeqRef.current) {
          if (
            detectPriceDiff &&
            prevShown &&
            (res.goodsCents !== prevShown.goodsCents ||
              res.freightCents !== prevShown.freightCents ||
              res.totalCents !== prevShown.totalCents)
          ) {
            changed = true;
            setPriceDiffNotice({
              prevGoodsCents: prevShown.goodsCents,
              prevFreightCents: prevShown.freightCents,
              prevTotalCents: prevShown.totalCents,
              nextGoodsCents: res.goodsCents,
              nextFreightCents: res.freightCents,
              nextTotalCents: res.totalCents,
            });
          } else if (!detectPriceDiff) {
            setPriceDiffNotice(null);
          }

          negotiatedQuoteFailedRef.current = false;
          setNegotiatedQuoteFailure(null);
          setQuote(res);
          setQuotedSignature(sig);
          shownSnapshotRef.current = {
            quoteId: res.id,
            goodsCents: res.goodsCents,
            freightCents: res.freightCents,
            totalCents: res.totalCents,
          };
        }
        return { quote: res, priceChanged: changed, cartChanged: false };
      } catch (cause) {
        const code = (cause as { code?: string })?.code;
        if (seq === previewSeqRef.current) {
          setQuote(null);
          setQuotedSignature("");
          if (fromCart && code === "CART_CHANGED_REPREVIEW") {
            return {
              quote: null,
              priceChanged: false,
              cartChanged: true,
              errorCode: code,
            };
          }
          if (isListingUnavailableError(cause)) {
            const msg = resolveListingUnavailableMessage(cause);
            negotiatedQuoteFailedRef.current = false;
            setNegotiatedQuoteFailure(null);
            setPriceDiffNotice(null);
            setBlockedUnavailableMessage(msg);
            setError(msg);
            onListingUnavailableRef.current?.();
            return {
              quote: null,
              priceChanged: false,
              cartChanged: false,
              errorCode: code,
            };
          }
          const translated = translateStorefrontError(cause, "获取最新价格失败");
          if (
            effectiveSelections.some((s) => Boolean(s.quotationId)) &&
            isNegotiatedQuoteInvalidCode(code)
          ) {
            negotiatedQuoteFailedRef.current = true;
            setNegotiatedQuoteFailure({
              code: code ?? "QUOTE_EXPIRED_OR_UNAVAILABLE",
              message: translated,
            });
            setPriceDiffNotice(null);
          } else {
            negotiatedQuoteFailedRef.current = false;
            setNegotiatedQuoteFailure(null);
          }
          setError(translated);
        }
        return {
          quote: null,
          priceChanged: false,
          cartChanged: false,
          errorCode: code,
        };
      } finally {
        if (seq === previewSeqRef.current) {
          setPreviewLoading(false);
        }
      }
    },
    [
      fromCart,
      method,
      pickupPointId,
      pickupPoints.length,
      shop?.pickupAddress,
    ],
  );

  const syncFromLatestCartAndRePreview = useCallback(
    async (overrideContact?: {
      receiver: string;
      phone: string;
      address: string;
    }): Promise<void> => {
      const prevShown = shownSnapshotRef.current;
      const initialSelections = activeSelectionsRef.current;

      for (let attempt = 0; attempt < 2; attempt += 1) {
        let latestCart: CartView;
        try {
          latestCart = await storefrontApi.loadCart();
        } catch (loadErr) {
          setQuote(null);
          setQuotedSignature("");
          setError(
            translateStorefrontError(
              loadErr,
              "购物车已变更，读取最新进货单失败，请返回进货单核对",
            ),
          );
          return;
        }
        callbacksRef.current.onCartSynced?.(latestCart);

        const titleById = new Map<string, string>();
        for (const d of detailsRef.current) {
          titleById.set(d.id, d.title);
        }
        for (const g of latestCart.merchantGroups ?? []) {
          for (const line of g.lines ?? []) {
            if (line.title) titleById.set(line.listingId, line.title);
          }
        }

        const reconciled = reconcileCheckoutSelectionsWithCart(
          initialSelections,
          latestCart.items ?? [],
          (listingId) => titleById.get(listingId),
        );

        if (reconciled.empty) {
          activeSelectionsRef.current = [];
          setActiveSelections([]);
          setQuote(null);
          setQuotedSignature("");
          setPriceDiffNotice(null);
          setCartChangeNotice(null);
          if (callbacksRef.current.onReturnToCart) {
            callbacksRef.current.onReturnToCart(reconciled.summaryText);
          } else {
            callbacksRef.current.onNotify(reconciled.summaryText, "warning");
            callbacksRef.current.onClose();
          }
          return;
        }

        const nextSelections: CheckoutSelection[] = reconciled.nextSelections.map(
          (item) => ({
            listingId: item.listingId,
            quantity: item.quantity,
            quotationId: item.quotationId || "",
          }),
        );
        activeSelectionsRef.current = nextSelections;
        setActiveSelections(nextSelections);
        setPriceDiffNotice(null);

        const previewOut = await runServerPreview(
          overrideContact ?? contactRef.current,
          false,
          false,
          nextSelections,
        );
        if (previewOut.cartChanged) {
          continue;
        }

        const changeLabels = reconciled.changes.map(formatCartCheckoutDiffEntry);
        if (previewOut.quote) {
          setCartChangeNotice({
            summaryText: reconciled.summaryText,
            changeLabels,
            prevGoodsCents: prevShown?.goodsCents ?? null,
            prevFreightCents: prevShown?.freightCents ?? null,
            prevTotalCents: prevShown?.totalCents ?? null,
            nextGoodsCents: previewOut.quote.goodsCents,
            nextFreightCents: previewOut.quote.freightCents,
            nextTotalCents: previewOut.quote.totalCents,
          });
          setError("");
        } else {
          setCartChangeNotice({
            summaryText:
              "购物车已变更，当前待结算商品暂不满足下单条件，请返回进货单调整",
            changeLabels,
            prevGoodsCents: prevShown?.goodsCents ?? null,
            prevFreightCents: prevShown?.freightCents ?? null,
            prevTotalCents: prevShown?.totalCents ?? null,
            nextGoodsCents: null,
            nextFreightCents: null,
            nextTotalCents: null,
          });
        }
        return;
      }

      setQuote(null);
      setQuotedSignature("");
      setCartChangeNotice({
        summaryText: "购物车刚刚再次变更，请返回进货单核对后再结算",
        changeLabels: [],
        prevGoodsCents: prevShown?.goodsCents ?? null,
        prevFreightCents: prevShown?.freightCents ?? null,
        prevTotalCents: prevShown?.totalCents ?? null,
        nextGoodsCents: null,
        nextFreightCents: null,
        nextTotalCents: null,
      });
      setError("购物车刚刚再次变更，请返回进货单核对后再结算");
    },
    [runServerPreview],
  );

  const requestServerPreview = useCallback(
    async (
      overrideContact?: { receiver: string; phone: string; address: string },
      silentIfIncomplete = false,
      detectPriceDiff = false,
      overrideSelections?: CheckoutSelection[],
    ): Promise<{
      quote: CheckoutQuoteView | null;
      priceChanged: boolean;
      cartChanged: boolean;
      errorCode?: string;
    }> => {
      if (!overrideSelections && negotiatedQuoteFailedRef.current) {
        return { quote: null, priceChanged: false, cartChanged: false };
      }
      const out = await runServerPreview(
        overrideContact,
        silentIfIncomplete,
        detectPriceDiff,
        overrideSelections,
      );
      if (out.cartChanged) {
        await syncFromLatestCartAndRePreview(overrideContact);
        return {
          quote: null,
          priceChanged: false,
          cartChanged: true,
          errorCode: out.errorCode,
        };
      }
      if (out.quote) {
        setCartChangeNotice(null);
      }
      return out;
    },
    [runServerPreview, syncFromLatestCartAndRePreview],
  );

  // Trigger preview when method, pickupPointId, or initLoading changes
  useEffect(() => {
    if (
      step !== "confirm" ||
      initLoading ||
      blockedUnavailableMessage ||
      initLoadError ||
      details.length === 0
    ) {
      return;
    }
    if (negotiatedQuoteFailedRef.current) return;
    const hadPreviousQuote = shownSnapshotRef.current !== null;
    void requestServerPreview(undefined, true, hadPreviousQuote);
  }, [
    step,
    initLoading,
    blockedUnavailableMessage,
    initLoadError,
    details.length,
    method,
    pickupPointId,
    requestServerPreview,
  ]);

  const handleFallbackToListingPrice = useCallback(async () => {
    const plainSelections = stripNegotiatedQuotations(
      activeSelectionsRef.current,
    );
    activeSelectionsRef.current = plainSelections;
    setActiveSelections(plainSelections);
    negotiatedQuoteFailedRef.current = false;
    setNegotiatedQuoteFailure(null);
    setPriceDiffNotice(null);
    setCartChangeNotice(null);
    setError("");
    shownSnapshotRef.current = null;
    await requestServerPreview(
      {
        receiver: receiver.trim(),
        phone: phone.trim(),
        address: address.trim(),
      },
      false,
      false,
      plainSelections,
    );
  }, [address, phone, receiver, requestServerPreview]);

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
      shownSnapshotRef.current !== null,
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
    void requestServerPreview(
      sample,
      false,
      shownSnapshotRef.current !== null,
    );
  };

  const handleVerifyPendingOrder = async () => {
    if (!user?.id || !pendingHandle || verifyingPending) return;
    setVerifyingPending(true);
    setError("");
    try {
      const result = await reconcilePendingCheckoutHandle(
        user.id,
        pendingHandle,
        {
          queryCommandReceipt: storefrontApi.queryCommandReceipt,
          loadOrderDetail: storefrontApi.loadOrderDetail,
        },
      );
      if (result.outcome === "COMMITTED") {
        setPendingHandle(null);
        setCanReplayActiveHandle(false);
        setPlacedOrder(result.order);
        const removedIds = pendingHandle.fromCart
          ? activeSelectionsRef.current.map((s) => s.listingId)
          : [];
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
        setError(
          "服务端暂未查到该次提交的成交记录，且原结算单仍在有效期内；可点击「按原结算单重试提交」或稍后再核对。",
        );
      } else {
        setPendingHandle(result.handle);
        setError(
          result.error
            ? translateStorefrontError(result.error, "核对提交结果失败，请稍后重试")
            : "暂无法确认提交结果，请稍后再次核对（请勿重复下单）",
        );
      }
    } finally {
      setVerifyingPending(false);
    }
  };

  const handleReplayActiveHandle = async () => {
    if (!user?.id || !pendingHandle?.quoteId || submittingRef.current) return;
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
      if (outcome.outcome === "COMMITTED") {
        setPendingHandle(null);
        setCanReplayActiveHandle(false);
        setPlacedOrder(outcome.order);
        const removedIds = pendingHandle.fromCart
          ? activeSelectionsRef.current.map((s) => s.listingId)
          : [];
        onOrderCreated?.(outcome.order, removedIds);
        setStep("pay");
      } else if (outcome.outcome === "REJECTED") {
        setPendingHandle(null);
        setCanReplayActiveHandle(false);
        const code = (outcome.error as { code?: string })?.code;
        if (code === "CART_CHANGED_REPREVIEW") {
          await syncFromLatestCartAndRePreview({
            receiver: receiver.trim(),
            phone: phone.trim(),
            address: address.trim(),
          });
        } else if (
          code === "CHECKOUT_QUOTE_EXPIRED" ||
          code === "CHECKOUT_CHANGED_REPREVIEW"
        ) {
          const refreshed = await requestServerPreview(
            {
              receiver: receiver.trim(),
              phone: phone.trim(),
              address: address.trim(),
            },
            true,
            true,
          );
          if (shouldOverwriteRepreviewError(refreshed)) {
            setError(
              translateStorefrontError(outcome.error, "结算价格已更新，请核对后重新提交"),
            );
          }
        } else if (isListingUnavailableError(outcome.error)) {
          const msg = resolveListingUnavailableMessage(outcome.error);
          setQuote(null);
          setQuotedSignature("");
          setBlockedUnavailableMessage(msg);
          setError(msg);
          onListingUnavailableRef.current?.();
        } else {
          setError(translateStorefrontError(outcome.error, "提交订单失败"));
        }
      } else if (outcome.outcome === "UNKNOWN") {
        setPendingHandle(outcome.handle);
        setCanReplayActiveHandle(false);
        setError(
          "网络或服务响应异常，订单提交结果尚待确认，请点击「只读核对提交结果」确认状态。",
        );
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handlePlaceOrder = async () => {
    if (pendingHandle) {
      setError("存在尚未确认结果的订单提交，请先点击「只读核对提交结果」，切勿重复下单");
      return;
    }
    const cleanReceiver = receiver.trim();
    const cleanPhone = phone.trim();
    const cleanAddress = address.trim();
    if (!cleanReceiver || !cleanPhone) {
      setError("请填写收货或提货联系人姓名与联系电话");
      return;
    }
    if (method === "SHIP" && !cleanAddress) {
      setError("请填写详细的快递收货地址");
      return;
    }
    if (method === "PICKUP" && pickupPoints.length > 0 && !pickupPointId) {
      setError("请选择自提门店");
      return;
    }

    // S1 -> S2: If there is no server-verified quote rendered on screen yet,
    // compute and display the quote FIRST — NEVER jump straight from no-quote to order.place!
    if (!quote) {
      if (negotiatedQuoteFailure) {
        await handleFallbackToListingPrice();
        return;
      }
      await requestServerPreview(
        {
          receiver: cleanReceiver,
          phone: cleanPhone,
          address: cleanAddress,
        },
        false,
        shownSnapshotRef.current !== null,
      );
      return;
    }

    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      let activeQuote = quote;
      const quoteExpired =
        Boolean(activeQuote.expiresAt) &&
        Date.parse(activeQuote.expiresAt) <= Date.now();

      if (quotedSignature !== currentSignature || quoteExpired) {
        const previewOut = await requestServerPreview(
          {
            receiver: cleanReceiver,
            phone: cleanPhone,
            address: cleanAddress,
          },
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

      setPriceDiffNotice(null);
      setCartChangeNotice(null);
      const outcome = await executeCheckoutSubmit({
        userId: user?.id ?? "",
        quoteId: activeQuote.id,
        quoteExpiresAt: activeQuote.expiresAt,
        fromCart,
        summary: `${activeSelectionsRef.current.length || activeQuote.lines.length} 款商品`,
        placeOrder: storefrontApi.placeOrder,
      });

      if (outcome.outcome === "BLOCKED_BY_PENDING") {
        setPendingHandle(outcome.pendingHandle);
        setCanReplayActiveHandle(false);
        setError("存在尚未确认结果的订单提交，请先点击「只读核对提交结果」，切勿重复下单");
        return;
      }

      if (outcome.outcome === "COMMITTED") {
        if (method === "SHIP") {
          setAddressBook((prev) =>
            persistUserAddress(
              user?.id,
              {
                receiver: cleanReceiver,
                phone: cleanPhone,
                address: cleanAddress,
              },
              prev,
            ),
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
        const code = (outcome.error as { code?: string })?.code;
        if (code === "CART_CHANGED_REPREVIEW") {
          await syncFromLatestCartAndRePreview({
            receiver: cleanReceiver,
            phone: cleanPhone,
            address: cleanAddress,
          });
        } else if (
          code === "CHECKOUT_QUOTE_EXPIRED" ||
          code === "CHECKOUT_CHANGED_REPREVIEW"
        ) {
          const refreshed = await requestServerPreview(
            {
              receiver: cleanReceiver,
              phone: cleanPhone,
              address: cleanAddress,
            },
            true,
            true,
          );
          if (shouldOverwriteRepreviewError(refreshed)) {
            setError(
              translateStorefrontError(outcome.error, "结算价格已更新，请核对后重新提交"),
            );
          }
        } else if (isListingUnavailableError(outcome.error)) {
          const msg = resolveListingUnavailableMessage(outcome.error);
          setQuote(null);
          setQuotedSignature("");
          setBlockedUnavailableMessage(msg);
          setError(msg);
          onListingUnavailableRef.current?.();
        } else {
          setError(translateStorefrontError(outcome.error, "提交订单失败"));
        }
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
      setSubmitting(false);
    }
  };

  const simulatorAllowed = Boolean(
    health &&
      health.liveMode !== true &&
      (health.wechatPaySimulator || health.wechatPayMode === "SIMULATOR"),
  );
  const liveWechatEnabled = Boolean(
    health?.wechatPayments && !simulatorAllowed,
  );
  const effectiveSellerType =
    placedOrder?.sellerType ||
    shop?.sellerType ||
    details[0]?.sellerType;
  const bankEnabled =
    Boolean(health?.bankTransfer) &&
    (existingPayment?.channel === "BANK" ||
      effectiveSellerType === "SELF_OPERATED");
  const isDemoEnv = health?.liveMode === false;
  const resolvedBankPayee =
    health?.bankPayee ??
    (isDemoEnv
      ? {
          accountName: "浙江易富路自营供应链有限公司（演示沙箱户）",
          bankBranch: "招商银行杭州萧山支行（模拟）",
          accountNo: "5719 0000 8888 0001",
          simulated: true,
        }
      : null);
  const canSimulateBankVoucher = Boolean(
    isDemoEnv && resolvedBankPayee && resolvedBankPayee.simulated !== false,
  );

  const handleSimulatedWechatPay = async () => {
    if (!placedOrder || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      await storefrontApi.payBySimulatedWechat(placedOrder.id, existingPayment);
      onOrderPaid?.(placedOrder.id);
      onNotify("微信支付已完成，订单进入备货流程", "success");
      setStep("done");
    } catch (cause) {
      setError(translateStorefrontError(cause, "微信支付未能完成"));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSyncLivePayment = async () => {
    if (!placedOrder) return;
    setSubmitting(true);
    setError("");
    try {
      if (existingPayment && existingPayment.channel === "WECHAT") {
        await storefrontApi
          .queryWechatPayment(existingPayment.id)
          .catch(() => undefined);
      }
      const latestOrder = await storefrontApi.loadOrderDetail(placedOrder.id);
      setPlacedOrder(latestOrder);
      if (latestOrder.paymentState === "PAID") {
        onOrderPaid?.(latestOrder.id);
        onNotify("已确认支付到账，订单进入备货流程", "success");
        setStep("done");
      } else {
        onNotify("暂未查询到支付完成回执，完成支付后可再次点击同步", "info");
      }
    } catch (cause) {
      setError(translateStorefrontError(cause, "同步支付状态失败"));
    } finally {
      setSubmitting(false);
    }
  };

  const createSandboxBankReceiptFile = async (
    orderId: string,
    totalCents: number,
  ): Promise<File> => {
    const canvas = document.createElement("canvas");
    canvas.width = 720;
    canvas.height = 420;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#fffdf8";
      ctx.fillRect(0, 0, 720, 420);
      ctx.strokeStyle = "#d97706";
      ctx.lineWidth = 4;
      ctx.strokeRect(18, 18, 684, 384);
      ctx.fillStyle = "#b45309";
      ctx.font = "bold 24px sans-serif";
      ctx.fillText("模拟沙箱银行电子回单（非真实资金凭证）", 44, 68);
      ctx.fillStyle = "#334155";
      ctx.font = "18px sans-serif";
      ctx.fillText(
        `收款户名：${resolvedBankPayee?.accountName ?? "浙江易富路自营供应链有限公司（演示沙箱户）"}`,
        44,
        128,
      );
      ctx.fillText(
        `收款开户行：${resolvedBankPayee?.bankBranch ?? "招商银行杭州萧山支行（模拟）"}`,
        44,
        168,
      );
      ctx.fillText(
        `收款账号：${resolvedBankPayee?.accountNo ?? "5719 0000 8888 0001"}`,
        44,
        208,
      );
      ctx.fillText(`关联订单号：${orderId}`, 44, 256);
      ctx.fillStyle = "#c2410c";
      ctx.font = "bold 24px sans-serif";
      ctx.fillText(`模拟汇款金额：¥${formatYuan(totalCents)}`, 44, 310);
      ctx.fillStyle = "#64748b";
      ctx.font = "15px sans-serif";
      ctx.fillText(
        `生成时间：${formatShanghaiDateTime(new Date().toISOString(), true)} (北京时间) · 仅供本地沙箱核验演练`,
        44,
        366,
      );
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (blob) {
        return new File([blob], `sandbox-voucher-${orderId.slice(-6)}.png`, {
          type: "image/png",
        });
      }
    }
    const fallbackBytes = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII=",
      ),
      (c) => c.charCodeAt(0),
    );
    return new File([fallbackBytes], `sandbox-voucher-${orderId.slice(-6)}.png`, {
      type: "image/png",
    });
  };

  const handleSandboxBankVoucher = async () => {
    if (!placedOrder || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      const sampleFile = await createSandboxBankReceiptFile(
        placedOrder.id,
        placedOrder.totalCents,
      );
      const note =
        voucherNote.trim() ||
        `[模拟沙箱] ${user?.login || "采购企业"}对公转账回单样本`;
      await storefrontApi.submitBankVoucher(
        placedOrder.id,
        sampleFile,
        note,
        existingPayment,
      );
      onOrderPaid?.(placedOrder.id);
      onNotify(
        "模拟对公电子回单已上传，库存已顺延保留 72 小时，待平台财务核验入账",
        "success",
      );
      onViewOrderInCenter(placedOrder.id);
    } catch (cause) {
      setError(translateStorefrontError(cause, "提交模拟银行水单失败"));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleVoucherSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!placedOrder || submittingRef.current) return;
    if (!voucherFile) {
      setError("请上传银行电子回单图片");
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      await storefrontApi.submitBankVoucher(
        placedOrder.id,
        voucherFile,
        voucherNote,
        existingPayment,
      );
      onOrderPaid?.(placedOrder.id);
      onNotify("转账水单已提交，待平台财务核验入账", "success");
      onViewOrderInCenter(placedOrder.id);
    } catch (cause) {
      setError(translateStorefrontError(cause, "提交银行水单失败"));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const pricingLines = quote?.pricing ?? quote?.pricingBreakdown ?? [];
  const displayGoodsCents = quote ? quote.goodsCents : localEstimate.goodsCents;
  const displayFreightCents = quote
    ? quote.freightCents
    : localEstimate.freightCents;
  const displayTotalCents = quote ? quote.totalCents : localEstimate.totalCents;
  const countdownText = placedOrder?.expiresAt
    ? formatCountdownText(placedOrder.expiresAt, nowMs)
    : "";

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
                          onBlur={() =>
                            void requestServerPreview(
                              undefined,
                              true,
                              shownSnapshotRef.current !== null,
                            )
                          }
                          placeholder="请输入提货人姓名"
                        />
                      </label>
                      <label>
                        <span>联系手机 *</span>
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          onBlur={() =>
                            void requestServerPreview(
                              undefined,
                              true,
                              shownSnapshotRef.current !== null,
                            )
                          }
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
                              onBlur={() =>
                                void requestServerPreview(
                                  undefined,
                                  true,
                                  shownSnapshotRef.current !== null,
                                )
                              }
                              placeholder="请输入收货人姓名"
                            />
                          </label>
                          <label>
                            <span>联系电话 *</span>
                            <input
                              type="tel"
                              value={phone}
                              onChange={(e) => setPhone(e.target.value)}
                              onBlur={() =>
                                void requestServerPreview(
                                  undefined,
                                  true,
                                  shownSnapshotRef.current !== null,
                                )
                              }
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
                            onBlur={() =>
                              void requestServerPreview(
                                undefined,
                                true,
                                shownSnapshotRef.current !== null,
                              )
                            }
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
                      const fallbackTier =
                        d && d.scene === "WHOLESALE"
                          ? matchWholesaleTier(d.tiers, sel.quantity)
                          : null;
                      const fallbackUnit = fallbackTier
                        ? fallbackTier.unitPriceCents
                        : (d?.priceCents ?? 0);
                      const fallbackSubtotal =
                        d?.scene === "CLEARANCE" && d.saleMode === "TAKE_ALL"
                          ? (d.priceCents ?? 0)
                          : fallbackUnit * sel.quantity;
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
          <div className="sf-checkout-body sf-cashier-body">
            <div className="sf-cashier-order-box">
              <div className="sf-cashier-status">
                <SfIcon name="check" size={22} />
                <div>
                  <h2>订单已生成，请完成付款</h2>
                  <p>
                    订单号 <b>{shortDocNo(placedOrder.id)}</b> ·{" "}
                    {placedOrder.delivery?.method === "PICKUP"
                      ? `门店自提：${placedOrder.delivery.pickupPointName || placedOrder.delivery.address || "指定自提门店"}`
                      : `快递收货：${placedOrder.delivery?.receiver ?? ""} ${placedOrder.delivery?.address ?? ""}`}
                  </p>
                  {countdownText && (
                    <small className="sf-cashier-countdown">
                      <SfIcon name="clock" size={13} />
                      库存锁定剩余时间：<b>{countdownText}</b>
                    </small>
                  )}
                </div>
              </div>
              <div className="sf-cashier-amount">
                <span>应付金额</span>
                <PriceDisplay cents={placedOrder.totalCents} size="xl" />
              </div>
            </div>

            <div className="sf-cashier-lines-preview">
              {placedOrder.lines.map((line) => (
                <div key={line.lineId} className="sf-cashier-mini-line">
                  <OrderPhoto
                    orderId={placedOrder.id}
                    listingId={line.listingId}
                    disclosureSnapshot={line.disclosureSnapshot}
                    title={line.title}
                  />
                  <span>
                    {line.title} × {line.quantity}
                  </span>
                  <b>¥{formatYuan(line.goodsCents)}</b>
                </div>
              ))}
            </div>

            {error && <div className="sf-inline-alert">{error}</div>}

            <div className="sf-cashier-channels">
              {simulatorAllowed ? (
                <div className="sf-wechat-pay-card">
                  <div className="sf-wechat-pay-head-row">
                    <h3>微信支付收银</h3>
                    <span className="sf-demo-pay-tag">
                      模拟通道 · 不产生真实扣款
                    </span>
                  </div>
                  <button
                    type="button"
                    className="sf-btn sf-btn-wechat-pay"
                    disabled={submitting}
                    onClick={() => void handleSimulatedWechatPay()}
                  >
                    <SfIcon name="wechat" size={20} />
                    {submitting
                      ? "正在确认支付结果…"
                      : `微信支付 ¥${formatYuan(placedOrder.totalCents)}（演示免扣款）`}
                  </button>
                </div>
              ) : liveWechatEnabled ? (
                <div className="sf-wechat-pay-card">
                  <div className="sf-wechat-pay-info">
                    <h3>微信支付收银</h3>
                    <p>
                      请使用微信扫码或打开「易富路」微信小程序进入“我的订单”完成支付，付款完成后点击下方按钮同步到账状态。
                    </p>
                  </div>
                  <button
                    type="button"
                    className="sf-btn sf-btn-wechat-pay"
                    disabled={submitting}
                    onClick={() => void handleSyncLivePayment()}
                  >
                    <SfIcon name="wechat" size={20} />
                    {submitting ? "正在同步支付结果…" : "我已完成微信支付 · 同步状态"}
                  </button>
                </div>
              ) : !bankEnabled ? (
                <div className="sf-inline-notice">
                  当前环境暂未开启在线收款通道，请在“我的订单”查看最新付款指引。
                </div>
              ) : null}

              {bankEnabled && (
                <div className="sf-bank-voucher-card">
                  <div className="sf-bank-guide-head">
                    <div>
                      <b>对公银行转账</b>
                      <p>上传回单后锁库 72 小时</p>
                    </div>
                    <button
                      type="button"
                      className="sf-link-btn"
                      onClick={() => setShowVoucherForm((prev) => !prev)}
                    >
                      {showVoucherForm ? "收起回单上传" : "上传电子回单 >"}
                    </button>
                  </div>
                  {showVoucherForm && (
                    <form
                      className="sf-voucher-form"
                      onSubmit={handleVoucherSubmit}
                    >
                      {resolvedBankPayee && (
                        <div className="sf-sandbox-bank-box">
                          <div className="sf-sandbox-bank-head">
                            <b>
                              {canSimulateBankVoucher
                                ? "模拟对公收款专户（沙箱演示，请勿真实汇款）"
                                : "官方对公收款专户（汇款请备注订单号）"}
                            </b>
                            <span>库存顺延锁库 72 小时</span>
                          </div>
                          <div className="sf-sandbox-bank-grid">
                            <span>收款户名：{resolvedBankPayee.accountName}</span>
                            <span>开户银行：{resolvedBankPayee.bankBranch}</span>
                            <span>收款账号：{resolvedBankPayee.accountNo}</span>
                          </div>
                          {canSimulateBankVoucher && (
                            <button
                              type="button"
                              className="sf-btn sf-btn-outline sf-btn-sm"
                              disabled={submitting}
                              onClick={() => void handleSandboxBankVoucher()}
                            >
                              {submitting
                                ? "正在生成并上传模拟回单…"
                                : "一键生成模拟回单并提交核验"}
                            </button>
                          )}
                        </div>
                      )}
                      <div className="sf-block-field">
                        <span>银行电子回单截图 *</span>
                        <SingleImageUploadCard
                          file={voucherFile}
                          cardClassName="sf-upload-card"
                          title="点击或拖拽上传银行转账回单截图"
                          hint="支持 JPG / PNG，不超过 2MB"
                          onFileChange={(f) => {
                            setVoucherFile(f);
                            setError("");
                          }}
                        />
                      </div>
                      <label className="sf-block-field">
                        <span>付款户名与转账备注</span>
                        <input
                          type="text"
                          value={voucherNote}
                          onChange={(e) => setVoucherNote(e.target.value)}
                          placeholder="如：杭州某某商贸有限公司对公汇款"
                        />
                      </label>
                      <button
                        type="submit"
                        className="sf-btn sf-btn-primary"
                        disabled={submitting}
                      >
                        {submitting ? "提交中…" : "提交回单"}
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>

            <div className="sf-cashier-foot">
              <button
                type="button"
                className="sf-btn sf-btn-ghost"
                onClick={() => onViewOrderInCenter(placedOrder.id)}
              >
                稍后付款，前往我的订单
              </button>
            </div>
          </div>
        )}

        {step === "done" && placedOrder && (
          <div className="sf-checkout-body sf-pay-success-body">
            <div className="sf-pay-success-icon">
              <SfIcon name="check" size={32} />
            </div>
            <h2>支付成功，订单已进入备货流程</h2>
            <p>
              订单号 <b>{shortDocNo(placedOrder.id)}</b> · 实付{" "}
              <b>¥{formatYuan(placedOrder.totalCents)}</b>
            </p>
            {placedOrder.delivery?.method === "PICKUP" && (
              <div className="sf-pickup-success-card">
                <SfIcon name="location" size={18} />
                <div>
                  <strong>
                    自提门店：
                    {placedOrder.delivery.pickupPointName || "指定自提点"}
                  </strong>
                  <p>{placedOrder.delivery.address}</p>
                  <small>
                    门店备货完成后将在“我的订单”显示 8 位自提码，凭码到店取货。
                  </small>
                </div>
              </div>
            )}
            <div className="sf-pay-success-actions">
              <button
                type="button"
                className="sf-btn sf-btn-primary"
                onClick={() => onViewOrderInCenter(placedOrder.id)}
              >
                {placedOrder.delivery?.method === "PICKUP"
                  ? "查看订单与自提码"
                  : "查看订单"}
              </button>
              <button
                type="button"
                className="sf-btn sf-btn-outline"
                onClick={onClose}
              >
                继续采购
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
