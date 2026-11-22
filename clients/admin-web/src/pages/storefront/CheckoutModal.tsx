import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { HealthStatus, LiveUser } from "../../types";
import type {
  BuyerOrder,
  BuyerPayment,
  CatalogDetail,
  CheckoutQuoteView,
  CheckoutSelection,
  PickupPointItem,
  ShopDetail,
} from "./storefrontTypes";
import {
  catalogImageIds,
  formatYuan,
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

const DELIVERY_STORAGE_KEY = "yifulu.buyer.delivery.v1";

interface SavedDeliveryPrefs {
  receiver: string;
  phone: string;
  address: string;
}

function loadSavedDelivery(user: LiveUser | null): SavedDeliveryPrefs {
  try {
    const raw = localStorage.getItem(DELIVERY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedDeliveryPrefs>;
      if (parsed.receiver && parsed.phone && parsed.address) {
        return {
          receiver: parsed.receiver,
          phone: parsed.phone,
          address: parsed.address,
        };
      }
    }
  } catch {
    // Ignore storage read failure
  }
  return {
    receiver: user?.login ? `${user.login}` : "陈采购",
    phone: "13857108800",
    address: "杭州市上城区解放路168号门店收货处",
  };
}

function saveDeliveryPrefs(prefs: SavedDeliveryPrefs): void {
  try {
    localStorage.setItem(DELIVERY_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage write failure
  }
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
  const initialPrefs = useMemo(() => loadSavedDelivery(user), [user]);

  const [step, setStep] = useState<"confirm" | "pay" | "done">(
    initialOrder ? "pay" : "confirm",
  );
  const [details, setDetails] = useState<CatalogDetail[]>([]);
  const [shop, setShop] = useState<ShopDetail | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [initLoading, setInitLoading] = useState(!initialOrder);

  const [method, setMethod] = useState<"SHIP" | "PICKUP">("SHIP");
  const [pickupPointId, setPickupPointId] = useState("");
  const [receiver, setReceiver] = useState(initialPrefs.receiver);
  const [phone, setPhone] = useState(initialPrefs.phone);
  const [address, setAddress] = useState(initialPrefs.address);

  const [quote, setQuote] = useState<CheckoutQuoteView | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const [placedOrder, setPlacedOrder] = useState<BuyerOrder | null>(initialOrder);
  const [existingPayment, setExistingPayment] = useState<BuyerPayment | null>(null);
  const [showVoucherForm, setShowVoucherForm] = useState(false);
  const [voucherFile, setVoucherFile] = useState<File | null>(null);
  const [voucherNote, setVoucherNote] = useState("");

  const previewSeqRef = useRef(0);

  useEffect(() => {
    storefrontApi
      .health()
      .then(setHealth)
      .catch(() => undefined);
  }, []);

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
    Promise.all(
      selections.map((sel) => storefrontApi.loadCatalogDetail(sel.listingId)),
    )
      .then(async (loadedDetails) => {
        if (cancelled) return;
        setDetails(loadedDetails);
        const merchantId = loadedDetails[0]?.merchantId;
        let loadedShop: ShopDetail | null = null;
        if (merchantId) {
          loadedShop = await storefrontApi.loadShop(merchantId).catch(() => null);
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
  }, [initialOrder, selections]);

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
    return sortPickupPoints(
      shop?.pickupPoints ?? details[0]?.pickupPoints,
    );
  }, [canPickup, details, shop]);

  const runPreview = useCallback(async () => {
    if (step !== "confirm" || initLoading || !selections || selections.length === 0) {
      return;
    }
    const cleanReceiver = receiver.trim();
    const cleanPhone = phone.trim();
    const cleanAddress = address.trim();
    if (!cleanReceiver || !cleanPhone) {
      setQuote(null);
      setError("请填写收货或提货联系人与联系电话");
      return;
    }
    if (method === "SHIP" && !cleanAddress) {
      setQuote(null);
      setError("请填写详细的快递收货地址");
      return;
    }
    if (method === "PICKUP" && pickupPoints.length > 0 && !pickupPointId) {
      setQuote(null);
      setError("请选择一家自提门店");
      return;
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
      if (seq !== previewSeqRef.current) return;
      setQuote(res);
      saveDeliveryPrefs({
        receiver: cleanReceiver,
        phone: cleanPhone,
        address: cleanAddress || initialPrefs.address,
      });
    } catch (cause) {
      if (seq !== previewSeqRef.current) return;
      setQuote(null);
      setError(translateStorefrontError(cause, "结算价格预览失败"));
    } finally {
      if (seq === previewSeqRef.current) {
        setPreviewLoading(false);
      }
    }
  }, [
    step,
    initLoading,
    selections,
    receiver,
    phone,
    address,
    method,
    pickupPoints.length,
    pickupPointId,
    shop?.pickupAddress,
    initialPrefs.address,
  ]);

  useEffect(() => {
    if (step !== "confirm" || initLoading) return;
    const timer = window.setTimeout(() => {
      void runPreview();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [runPreview, step, initLoading]);

  const handlePlaceOrder = async () => {
    if (!quote) {
      await runPreview();
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const created = await storefrontApi.placeOrder(quote.id);
      setPlacedOrder(created);
      const removedIds = fromCart
        ? (selections ?? []).map((s) => s.listingId)
        : [];
      if (fromCart && removedIds.length > 0) {
        try {
          let latestCart = await storefrontApi.loadCart();
          for (const lid of removedIds) {
            latestCart = await storefrontApi.changeCart({
              listingId: lid,
              quantity: 0,
              expectedVersion: latestCart.version,
            });
          }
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
        void runPreview();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const simulatorEnabled = Boolean(
    health?.wechatPaySimulator || health?.wechatPayMode === "SIMULATOR",
  );
  const bankEnabled = Boolean(health?.bankTransfer);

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
      setError("请先选择银行电子回单图片");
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
      onNotify("银行转账水单已提交，待平台财务核验入账", "success");
      onViewOrderInCenter(placedOrder.id);
    } catch (cause) {
      setError(translateStorefrontError(cause, "提交银行水单失败"));
    } finally {
      setSubmitting(false);
    }
  };

  const pricingLines = quote?.pricing ?? quote?.pricingBreakdown ?? [];

  return (
    <div className="sf-modal-backdrop" onClick={onClose}>
      <div
        className="sf-checkout-modal"
        role="dialog"
        aria-modal="true"
        aria-label={
          step === "confirm"
            ? "确认采购订单"
            : step === "pay"
              ? "订单收银台"
              : "付款完成"
        }
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-checkout-head">
          <div className="sf-checkout-steps">
            <span className={step === "confirm" ? "is-active" : "is-done"}>
              1. 确认交付与金额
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
                <p>正在核对商品实时库存与门店自提点…</p>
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
                          <small>送货上门 · 物流单号可查</small>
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
                          <small>立省运费 ¥0.00 · 凭码当面点货</small>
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
                          选择自提直营门店（共 {pickupPoints.length} 家可选，无需填写地址）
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
                                    : "支持全天自提"}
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
                          自提地址：{shop?.pickupAddress || "下单后凭自提码前往店铺仓库提货"}
                        </span>
                      </div>
                    )}

                    <div className="sf-contact-inline">
                      <label>
                        <span>提货联系人</span>
                        <input
                          type="text"
                          value={receiver}
                          onChange={(e) => setReceiver(e.target.value)}
                          placeholder="请输入提货人姓名"
                        />
                      </label>
                      <label>
                        <span>联系手机</span>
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
                    <span className="sf-section-label">收货人信息</span>
                    <div className="sf-contact-inline">
                      <label>
                        <span>收货人姓名</span>
                        <input
                          type="text"
                          value={receiver}
                          onChange={(e) => setReceiver(e.target.value)}
                          placeholder="请输入收货人姓名"
                        />
                      </label>
                      <label>
                        <span>联系电话</span>
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="请输入手机号或固话"
                        />
                      </label>
                    </div>
                    <label className="sf-address-full">
                      <span>详细收货地址</span>
                      <input
                        type="text"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="省/市/区/街道门牌号"
                      />
                    </label>
                  </div>
                )}

                <div className="sf-checkout-items-card">
                  <div className="sf-checkout-shop-bar">
                    <SellerBadge
                      sellerType={shop?.sellerType ?? details[0]?.sellerType}
                      short
                    />
                    <b>{shop?.shopName ?? details[0]?.merchantName ?? "源头店铺"}</b>
                  </div>

                  <div className="sf-checkout-lines">
                    {(selections ?? []).map((sel) => {
                      const d = details.find((item) => item.id === sel.listingId);
                      const imgs = catalogImageIds(d);
                      const quotedLine = quote?.lines.find(
                        (l) => l.listingId === sel.listingId,
                      );
                      const breakdown = pricingLines.find(
                        (p) => p.listingId === sel.listingId,
                      );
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
                                  ? ` · 已锁定议价金额（原挂牌价 ¥${formatYuan(breakdown.unitPriceCents)}）`
                                  : " · 已锁定议价金额"
                                : breakdown
                                  ? ` · 结算单价 ¥${formatYuan(breakdown.unitPriceCents)}`
                                  : ""}
                            </small>
                          </div>
                          <div className="sf-checkout-line-amount">
                            {quotedLine ? (
                              <PriceDisplay cents={quotedLine.goodsCents} size="sm" />
                            ) : (
                              <span>核算中…</span>
                            )}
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
                      <b>
                        {quote ? `¥${formatYuan(quote.goodsCents)}` : "核算中…"}
                      </b>
                    </span>
                    <span>
                      运费：
                      <b>
                        {quote
                          ? quote.freightCents === 0
                            ? "¥0.00（免运费）"
                            : `¥${formatYuan(quote.freightCents)}`
                          : "—"}
                      </b>
                    </span>
                  </div>

                  <div className="sf-summary-submit">
                    <div className="sf-payable-box">
                      <span>应付总额：</span>
                      {quote ? (
                        <PriceDisplay cents={quote.totalCents} size="xl" />
                      ) : (
                        <b>核算中…</b>
                      )}
                    </div>
                    <button
                      type="button"
                      className="sf-btn sf-btn-buy-now sf-btn-submit-order"
                      disabled={submitting || previewLoading || !quote}
                      onClick={() => void handlePlaceOrder()}
                    >
                      {submitting
                        ? "正在提交订单…"
                        : previewLoading
                          ? "正在核算金额…"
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
                  <div className="sf-wechat-pay-info">
                    <span className="sf-demo-pay-tag">演示模拟通道 · 不产生真实扣款</span>
                    <h3>微信支付快捷收银</h3>
                    <p>点击下方按钮即可一键完成演示支付入账，订单立即流转至备货/待自提状态。</p>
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
                  当前环境暂未开启在线快捷支付通道，您可稍后在“我的订单”查看待付单据。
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
                      ? "收起对公银行转账水单上传"
                      : "需要对公转账？点击上传银行回单凭证 >"}
                  </button>
                  {showVoucherForm && (
                    <form className="sf-voucher-form" onSubmit={handleVoucherSubmit}>
                      <label>
                        <span>银行转账回单截图（支持 JPG/PNG）</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) =>
                            setVoucherFile(e.target.files?.[0] ?? null)
                          }
                          required
                        />
                      </label>
                      <label>
                        <span>付款方户名与转账备注</span>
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
                        {submitting ? "正在提交水单…" : "提交转账水单待财务核验"}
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
                稍后付款，去我的订单查看
              </button>
            </div>
          </div>
        )}

        {step === "done" && placedOrder && (
          <div className="sf-checkout-body sf-pay-success-body">
            <div className="sf-pay-success-icon">
              <SfIcon name="check" size={32} />
            </div>
            <h2>支付成功！订单已进入备货流程</h2>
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
                    门店备妥货物后将在“我的订单”自动生成 8 位自提核销码，凭码到店提货。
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
                继续逛批发清仓商城
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
