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
  CatalogDetail,
  CheckoutQuoteView,
  CheckoutSelection,
  PickupPointItem,
  SavedBuyerAddress,
  ShopDetail,
} from "./storefrontTypes";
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
import {
  OrderPhoto,
  PriceDisplay,
  ProductPhoto,
  SellerBadge,
  SfIcon,
} from "./StorefrontIcons";
import { SingleImageUploadCard } from "./StorefrontWidgets";

function addressStorageKeyOf(userId: string): string {
  return `yifulu.buyer.addresses.${userId}`;
}

function addressFingerprint(a: {
  receiver: string;
  phone: string;
  address: string;
}): string {
  return `${a.receiver.trim()}|${a.phone.trim()}|${a.address.trim()}`;
}

function readUserAddressBook(userId: string | undefined): SavedBuyerAddress[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(addressStorageKeyOf(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is SavedBuyerAddress =>
          Boolean(
            x &&
              typeof x === "object" &&
              typeof (x as SavedBuyerAddress).receiver === "string" &&
              typeof (x as SavedBuyerAddress).phone === "string" &&
              typeof (x as SavedBuyerAddress).address === "string",
          ),
      )
      .slice(0, 6);
  } catch {
    return [];
  }
}

function persistUserAddress(
  userId: string | undefined,
  entry: { receiver: string; phone: string; address: string },
  existingList: SavedBuyerAddress[],
): SavedBuyerAddress[] {
  if (!userId) return existingList;
  const clean = {
    receiver: entry.receiver.trim(),
    phone: entry.phone.trim(),
    address: entry.address.trim(),
  };
  if (!clean.receiver || !clean.phone || !clean.address) return existingList;
  const fp = addressFingerprint(clean);
  const deduped = existingList.filter((item) => addressFingerprint(item) !== fp);
  const next: SavedBuyerAddress[] = [
    {
      id: `addr_${Date.now()}`,
      receiver: clean.receiver,
      phone: clean.phone,
      address: clean.address,
      isDefault: true,
      source: "saved" as const,
    },
    ...deduped.map((item) => ({ ...item, isDefault: false })),
  ].slice(0, 6);
  try {
    localStorage.setItem(addressStorageKeyOf(userId), JSON.stringify(next));
  } catch {
    // Ignore storage write failure
  }
  return next;
}

function mergeOrdersIntoAddresses(
  localList: SavedBuyerAddress[],
  orders: BuyerOrder[],
): SavedBuyerAddress[] {
  const seen = new Set(localList.map(addressFingerprint));
  const merged = [...localList];
  const sortedOrders = [...orders].sort((a, b) =>
    String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")),
  );
  for (const order of sortedOrders) {
    const d = order.delivery;
    if (
      d &&
      d.method === "SHIP" &&
      d.receiver?.trim() &&
      d.phone?.trim() &&
      d.address?.trim()
    ) {
      const candidate = {
        receiver: d.receiver.trim(),
        phone: d.phone.trim(),
        address: d.address.trim(),
      };
      const fp = addressFingerprint(candidate);
      if (!seen.has(fp)) {
        seen.add(fp);
        merged.push({
          id: `hist_${order.id}`,
          ...candidate,
          isDefault: merged.length === 0,
          source: "history",
        });
      }
    }
    if (merged.length >= 6) break;
  }
  return merged;
}

export function CheckoutModal({
  user,
  selections,
  fromCart = false,
  initialOrder = null,
  onClose,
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
  onOrderCreated?: (order: BuyerOrder, removedCartListingIds: string[]) => void;
  onOrderPaid?: (orderId: string) => void;
  onViewOrderInCenter: (orderId: string) => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [step, setStep] = useState<"confirm" | "pay" | "done">(
    initialOrder ? "pay" : "confirm",
  );
  const [details, setDetails] = useState<CatalogDetail[]>([]);
  const [shop, setShop] = useState<ShopDetail | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [initLoading, setInitLoading] = useState(!initialOrder);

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
  const [previewLoading, setPreviewLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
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
  const contactRef = useRef({ receiver: "", phone: "", address: "" });

  useEffect(() => {
    contactRef.current = { receiver, phone, address };
  }, [receiver, phone, address]);

  useEffect(() => {
    storefrontApi
      .health()
      .then(setHealth)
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
      })
      .catch(() => undefined);
  }, [initialOrder]);

  useEffect(() => {
    if (initialOrder || !selections || selections.length === 0) return;
    let cancelled = false;
    setInitLoading(true);
    setError("");
    setQuote(null);
    setQuotedSignature("");

    const localSaved = readUserAddressBook(user?.id);

    Promise.all([
      Promise.all(
        selections.map((sel) => storefrontApi.loadCatalogDetail(sel.listingId)),
      ),
      user ? storefrontApi.loadBuyerOrders().catch(() => [] as BuyerOrder[]) : Promise.resolve([] as BuyerOrder[]),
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
          setError(translateStorefrontError(cause, "结算商品信息读取失败"));
        }
      })
      .finally(() => {
        if (!cancelled) setInitLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialOrder, selections, user]);

  const canShip = useMemo(
    () => details.length === 0 || details.every((d) => supportsShipping(d)),
    [details],
  );
  const canPickup = useMemo(
    () => details.length > 0 && details.every((d) => supportsPickup(d)),
    [details],
  );
  const pickupPoints: PickupPointItem[] = useMemo(() => {
    if (!canPickup) return [];
    return sortPickupPoints(shop?.pickupPoints ?? details[0]?.pickupPoints);
  }, [canPickup, details, shop]);

  const currentSignature = useMemo(() => {
    const selKey = (selections ?? [])
      .map((s) => `${s.listingId}:${s.quantity}:${s.quotationId || ""}`)
      .join(",");
    return `${selKey}|${method}|${pickupPointId}|${receiver.trim()}|${phone.trim()}|${address.trim()}`;
  }, [address, method, phone, pickupPointId, receiver, selections]);

  // Client-side instant estimate when quote has not been fetched yet (e.g. brand-new user before filling address)
  const localEstimate = useMemo(() => {
    let goodsCents = 0;
    const feeBySpu = new Map<string, number>();
    for (const sel of selections ?? []) {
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
  }, [details, method, selections]);

  const requestServerPreview = useCallback(
    async (
      overrideContact?: { receiver: string; phone: string; address: string },
      silentIfIncomplete = false,
    ): Promise<CheckoutQuoteView | null> => {
      if (!selections || selections.length === 0) return null;
      const c = overrideContact ?? contactRef.current;
      const cleanReceiver = c.receiver.trim();
      const cleanPhone = c.phone.trim();
      const cleanAddress = c.address.trim();

      if (!cleanReceiver || !cleanPhone) {
        if (!silentIfIncomplete) {
          setError("请填写收货或提货联系人姓名与联系电话");
        }
        return null;
      }
      if (method === "SHIP" && !cleanAddress) {
        if (!silentIfIncomplete) {
          setError("请填写详细的快递收货地址");
        }
        return null;
      }
      if (method === "PICKUP" && pickupPoints.length > 0 && !pickupPointId) {
        if (!silentIfIncomplete) {
          setError("请选择一家到店自提直营门店");
        }
        return null;
      }

      const seq = ++previewSeqRef.current;
      setPreviewLoading(true);
      setError("");
      try {
        const selectedPointId =
          method === "PICKUP" && pickupPoints.length > 0 ? pickupPointId : "";
        const fallbackPickupAddress =
          method === "PICKUP" && pickupPoints.length === 0
            ? shop?.pickupAddress || "到店自提"
            : "";

        const selKey = selections
          .map((s) => `${s.listingId}:${s.quantity}:${s.quotationId || ""}`)
          .join(",");
        const sig = `${selKey}|${method}|${pickupPointId}|${cleanReceiver}|${cleanPhone}|${cleanAddress}`;

        const res = await storefrontApi.previewCheckout({
          selections: selections.map((s) => ({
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
        if (seq === previewSeqRef.current) {
          setQuote(res);
          setQuotedSignature(sig);
        }
        return res;
      } catch (cause) {
        if (seq === previewSeqRef.current) {
          setQuote(null);
          setQuotedSignature("");
          setError(translateStorefrontError(cause, "结算价格核算失败"));
        }
        return null;
      } finally {
        if (seq === previewSeqRef.current) {
          setPreviewLoading(false);
        }
      }
    },
    [method, pickupPointId, pickupPoints.length, selections, shop?.pickupAddress],
  );

  // Trigger preview ONLY when selections, method, pickupPointId, or initLoading changes (NEVER on keystrokes!)
  useEffect(() => {
    if (step !== "confirm" || initLoading) return;
    void requestServerPreview(undefined, true);
  }, [step, initLoading, method, pickupPointId, requestServerPreview]);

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
    );
  };

  const handleFillDemoAddress = () => {
    const sample = {
      receiver: user?.login || "张采购",
      phone: "13957106688",
      address: "杭州市滨江区江南大道588号企业集采收货处",
    };
    setSelectedAddressId("NEW");
    setReceiver(sample.receiver);
    setPhone(sample.phone);
    setAddress(sample.address);
    setError("");
    void requestServerPreview(sample, false);
  };

  const handlePlaceOrder = async () => {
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
      setError("请选择一家到店自提直营门店");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      let activeQuote = quote;
      if (!activeQuote || quotedSignature !== currentSignature) {
        activeQuote = await requestServerPreview(
          {
            receiver: cleanReceiver,
            phone: cleanPhone,
            address: cleanAddress,
          },
          false,
        );
      }
      if (!activeQuote) {
        return;
      }

      const created = await storefrontApi.placeOrder(activeQuote.id);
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

      setPlacedOrder(created);
      const removedIds = fromCart
        ? (selections ?? []).map((s) => s.listingId)
        : [];
      if (fromCart && removedIds.length > 0) {
        try {
          await storefrontApi.changeCartBatch(
            removedIds.map((lid) => ({ listingId: lid, quantity: 0 })),
          );
        } catch {
          // Non-blocking cart cleanup after order created
        }
      }
      onOrderCreated?.(created, removedIds);
      setStep("pay");
    } catch (cause) {
      const code = (cause as { code?: string })?.code;
      setError(translateStorefrontError(cause, "提交订单失败"));
      if (
        code === "CHECKOUT_QUOTE_EXPIRED" ||
        code === "CHECKOUT_CHANGED_REPREVIEW"
      ) {
        void requestServerPreview(undefined, true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const simulatorEnabled = Boolean(
    health?.wechatPaySimulator || health?.wechatPayMode === "SIMULATOR",
  );
  const bankEnabled = Boolean(health?.bankTransfer);
  const isDemoEnv = health?.liveMode === false;

  const handleWechatPay = async () => {
    if (!placedOrder) return;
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
      setSubmitting(false);
    }
  };

  const handleVoucherSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!placedOrder) return;
    if (!voucherFile) {
      setError("请上传银行电子回单图片");
      return;
    }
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
              3. 备货与提货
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
                <p>正在核对商品实时库存与自提网点…</p>
              </div>
            ) : (
              <>
                <div className="sf-delivery-toggle-wrap">
                  <span className="sf-section-label">选择交付方式</span>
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
                          <small>送货上门 · 运单轨迹可查</small>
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
                          <b>到店免费自提</b>
                          <small>免运费 · 凭提货码到店取货</small>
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
                          选择自提直营门店（共 {pickupPoints.length} 家可选）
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
                                  <span className="sf-store-idx">直营自提</span>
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
                          placeholder="请输入提货人姓名"
                        />
                      </label>
                      <label>
                        <span>联系手机 *</span>
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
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
                              placeholder="请输入收货人姓名"
                            />
                          </label>
                          <label>
                            <span>联系电话 *</span>
                            <input
                              type="tel"
                              value={phone}
                              onChange={(e) => setPhone(e.target.value)}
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
                    {(selections ?? []).map((sel) => {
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
                              {sel.quotationId
                                ? breakdown
                                  ? ` · 已锁定议价（挂牌价 ¥${formatYuan(breakdown.unitPriceCents)}）`
                                  : " · 已锁定议价金额"
                                : breakdown
                                  ? ` · 结算单价 ¥${formatYuan(breakdown.unitPriceCents)}`
                                  : fallbackUnit > 0
                                    ? ` · 单价 ¥${formatYuan(fallbackUnit)}`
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

                {error && <div className="sf-inline-alert">{error}</div>}

                <div className="sf-checkout-summary-bar">
                  <div className="sf-summary-breakdown">
                    <span>
                      货款总额：
                      <b>¥{formatYuan(displayGoodsCents)}</b>
                    </span>
                    <span>
                      运费：
                      <b>
                        {displayFreightCents === 0
                          ? "¥0.00（免运费）"
                          : `¥${formatYuan(displayFreightCents)}`}
                      </b>
                    </span>
                  </div>

                  <div className="sf-summary-submit">
                    <div className="sf-payable-box">
                      <span>应付总额：</span>
                      <PriceDisplay cents={displayTotalCents} size="xl" />
                    </div>
                    <button
                      type="button"
                      className="sf-btn sf-btn-buy-now sf-btn-submit-order"
                      disabled={submitting || previewLoading}
                      onClick={() => void handlePlaceOrder()}
                    >
                      {submitting
                        ? "正在提交订单…"
                        : previewLoading
                          ? "正在核价…"
                          : "提交订单"}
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
                      ? `门店自提：${placedOrder.delivery.pickupPointName || placedOrder.delivery.address || "直营门店"}`
                      : `快递收货：${placedOrder.delivery?.receiver ?? ""} ${placedOrder.delivery?.address ?? ""}`}
                  </p>
                  {countdownText && (
                    <small className="sf-cashier-countdown">
                      <SfIcon name="clock" size={13} />
                      支付剩余时间：<b>{countdownText}</b>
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
              {simulatorEnabled ? (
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
                    onClick={() => void handleWechatPay()}
                  >
                    <SfIcon name="wechat" size={20} />
                    {submitting
                      ? "正在确认支付结果…"
                      : `微信支付 ¥${formatYuan(placedOrder.totalCents)}（演示免扣款）`}
                  </button>
                </div>
              ) : (
                <div className="sf-inline-notice">
                  当前环境暂未开启在线快捷支付通道，可在“我的订单”查看单据状态。
                </div>
              )}

              {bankEnabled && (
                <div className="sf-bank-voucher-card">
                  <button
                    type="button"
                    className="sf-link-btn"
                    onClick={() => setShowVoucherForm((prev) => !prev)}
                  >
                    {showVoucherForm
                      ? "收起对公转账水单上传"
                      : "对公银行转账 · 上传回单凭证 >"}
                  </button>
                  {showVoucherForm && (
                    <form
                      className="sf-voucher-form"
                      onSubmit={handleVoucherSubmit}
                    >
                      <div className="sf-block-field">
                        <span>银行电子回单截图 *</span>
                        <SingleImageUploadCard
                          file={voucherFile}
                          cardClassName="sf-upload-card"
                          title="点击或拖拽上传银行转账回单截图"
                          hint="支持 JPG / PNG / WebP，不超过 2MB"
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
                          placeholder="如：杭州某某超市对公汇款"
                        />
                      </label>
                      <button
                        type="submit"
                        className="sf-btn sf-btn-outline"
                        disabled={submitting}
                      >
                        {submitting ? "正在提交水单…" : "提交回单待财务核验"}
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
                    门店备妥货物后将在“我的订单”生成 8 位自提码，凭码到店取货。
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
                查看我的订单与自提码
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
