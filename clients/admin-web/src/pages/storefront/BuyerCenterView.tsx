import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  BuyerAfterSales,
  BuyerCenterTab,
  BuyerOrder,
  BuyerQuote,
  BuyerShipment,
  CheckoutSelection,
  InvoiceProfileItem,
  InvoiceRequestItem,
  ShopDetail,
  TrackingResultView,
} from "./storefrontTypes";
import {
  afterSalesStateLabelOf,
  afterSalesTypeLabelOf,
  formatDateTime,
  formatYuan,
  invoiceStateLabelOf,
  orderStatusInfo,
  quoteStateLabelOf,
  shipmentStatusLabelOf,
  shortDocNo,
} from "./storefrontFormat";
import {
  getCachedListingImage,
  getCachedListingMeta,
  storefrontApi,
  translateStorefrontError,
} from "./storefrontApi";
import {
  OrderPhoto,
  PriceDisplay,
  ProductPhoto,
  SellerBadge,
  SfIcon,
} from "./StorefrontIcons";

function formatSpacedCode(code: string): string {
  const clean = code.trim();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)} ${clean.slice(4)}`;
  }
  return clean;
}

function allocationYuan(af: BuyerAfterSales): string {
  const lineSum = Object.values(af.allocation?.cents ?? {}).reduce(
    (s, n) => s + Number(n ?? 0),
    0,
  );
  const total = lineSum + Number(af.allocation?.freightCents ?? 0);
  return formatYuan(total);
}

export function BuyerCenterView({
  activeTab,
  highlightOrderId,
  onTabChange,
  onBackToMarket,
  onOpenShop,
  onOpenProductById,
  onPayOrder,
  onCheckoutWithQuote,
  onNotify,
}: {
  activeTab: BuyerCenterTab;
  highlightOrderId?: string;
  onTabChange: (next: BuyerCenterTab) => void;
  onBackToMarket: () => void;
  onOpenShop: (merchantId: string) => void;
  onOpenProductById: (listingId: string) => void;
  onPayOrder: (order: BuyerOrder) => void;
  onCheckoutWithQuote: (selections: CheckoutSelection[]) => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [orders, setOrders] = useState<BuyerOrder[]>([]);
  const [shipments, setShipments] = useState<BuyerShipment[]>([]);
  const [quotes, setQuotes] = useState<BuyerQuote[]>([]);
  const [afterSales, setAfterSales] = useState<BuyerAfterSales[]>([]);
  const [profiles, setProfiles] = useState<InvoiceProfileItem[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRequestItem[]>([]);
  const [shopsById, setShopsById] = useState<Record<string, ShopDetail>>({});
  const [pickupCodes, setPickupCodes] = useState<Record<string, string>>({});

  const [orderBucket, setOrderBucket] = useState<
    "ALL" | "PENDING_PAY" | "PENDING_SHIP" | "PENDING_RECEIVE" | "DONE"
  >("ALL");
  const [actionBusyId, setActionBusyId] = useState("");

  // Tracking modal state
  const [trackingTarget, setTrackingTarget] = useState<BuyerShipment | null>(null);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingData, setTrackingData] = useState<TrackingResultView | null>(null);
  const [trackingNotice, setTrackingNotice] = useState("");

  // Invoice request modal state
  const [invoiceOrder, setInvoiceOrder] = useState<BuyerOrder | null>(null);
  const [selectedProfileId, setSelectedProfileId] = useState("NEW");
  const [invType, setInvType] = useState<"NORMAL" | "SPECIAL">("NORMAL");
  const [invBuyerKind, setInvBuyerKind] = useState<"ENTERPRISE" | "PERSONAL">(
    "ENTERPRISE",
  );
  const [invTitle, setInvTitle] = useState("");
  const [invTaxId, setInvTaxId] = useState("");
  const [invEmail, setInvEmail] = useState("");
  const [invBankName, setInvBankName] = useState("");
  const [invBankAccount, setInvBankAccount] = useState("");
  const [invRegAddress, setInvRegAddress] = useState("");
  const [invRegPhone, setInvRegPhone] = useState("");
  const [invModalError, setInvModalError] = useState("");
  const [invSubmitting, setInvSubmitting] = useState(false);

  // After-sales open modal state
  const [afOrder, setAfOrder] = useState<BuyerOrder | null>(null);
  const [afType, setAfType] = useState<"REFUND_ONLY" | "RETURN_REFUND">(
    "REFUND_ONLY",
  );
  const [afReason, setAfReason] = useState("");
  const [afQtys, setAfQtys] = useState<Record<string, string>>({});
  const [afFile, setAfFile] = useState<File | null>(null);
  const [afModalError, setAfModalError] = useState("");
  const [afSubmitting, setAfSubmitting] = useState(false);

  // After-sales follow-up state (return goods / dispute)
  const [returnTargetId, setReturnTargetId] = useState("");
  const [returnCarrier, setReturnCarrier] = useState("顺丰速运");
  const [returnTracking, setReturnTracking] = useState("");
  const [disputeTargetId, setDisputeTargetId] = useState("");
  const [disputeReason, setDisputeReason] = useState("");

  // Standalone profile form in invoices tab
  const [showProfileCreator, setShowProfileCreator] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [ordRes, shipRes, quoRes, afRes, profRes, invRes] =
        await Promise.allSettled([
          storefrontApi.loadBuyerOrders(),
          storefrontApi.loadBuyerShipments(),
          storefrontApi.loadBuyerQuotes(),
          storefrontApi.loadBuyerAfterSales(),
          storefrontApi.loadInvoiceProfiles(),
          storefrontApi.loadBuyerInvoices(),
        ]);

      const loadedOrders = ordRes.status === "fulfilled" ? ordRes.value : [];
      const loadedShipments = shipRes.status === "fulfilled" ? shipRes.value : [];
      const loadedQuotes = quoRes.status === "fulfilled" ? quoRes.value : [];
      const loadedAf = afRes.status === "fulfilled" ? afRes.value : [];
      const loadedProfiles = profRes.status === "fulfilled" ? profRes.value : [];
      const loadedInvoices = invRes.status === "fulfilled" ? invRes.value : [];

      setOrders(loadedOrders);
      setShipments(loadedShipments);
      setQuotes(loadedQuotes);
      setAfterSales(loadedAf);
      setProfiles(loadedProfiles);
      setInvoices(loadedInvoices);

      // Enrich shops
      const merchantIds = Array.from(
        new Set([
          ...loadedOrders.map((o) => o.merchantId),
          ...loadedQuotes.map((q) => q.merchantId),
          ...loadedAf.map((a) => a.merchantId),
        ]),
      ).filter(Boolean);

      if (merchantIds.length > 0) {
        const shopEntries = await Promise.allSettled(
          merchantIds.map(async (id) => [id, await storefrontApi.loadShop(id)] as const),
        );
        const map: Record<string, ShopDetail> = {};
        for (const entry of shopEntries) {
          if (entry.status === "fulfilled") {
            map[entry.value[0]] = entry.value[1];
          }
        }
        setShopsById(map);
      }

      // Enrich quote lot titles/photos
      const lotIds = Array.from(new Set(loadedQuotes.map((q) => q.lotId))).filter(
        Boolean,
      );
      if (lotIds.length > 0) {
        await storefrontApi.ensureListingImages(lotIds);
      }

      // Auto-fetch pickup codes for READY pickup shipments
      const readyPickupShipments = loadedShipments.filter(
        (s) => s.method === "PICKUP" && s.state === "READY",
      );
      if (readyPickupShipments.length > 0) {
        const codeEntries = await Promise.allSettled(
          readyPickupShipments.map(
            async (s) => [s.id, await storefrontApi.loadPickupCode(s.id)] as const,
          ),
        );
        const codeMap: Record<string, string> = {};
        for (const entry of codeEntries) {
          if (entry.status === "fulfilled" && entry.value[1]) {
            codeMap[entry.value[0]] = entry.value[1];
          }
        }
        setPickupCodes((prev) => ({ ...prev, ...codeMap }));
      }
    } catch (cause) {
      setError(translateStorefrontError(cause, "采购单据加载失败"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const copyText = (value: string, label: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value);
    }
    onNotify(`${label}已复制到剪贴板`, "success");
  };

  const filteredOrders = useMemo(() => {
    const sorted = [...orders].sort((a, b) =>
      String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")),
    );
    if (orderBucket === "ALL") return sorted;
    return sorted.filter((o) => orderStatusInfo(o).bucket === orderBucket);
  }, [orders, orderBucket]);

  const invoicesByOrder = useMemo(() => {
    const map = new Map<string, InvoiceRequestItem>();
    for (const inv of invoices) {
      map.set(inv.orderId, inv);
    }
    return map;
  }, [invoices]);

  const handleCancelOrder = async (orderId: string) => {
    setActionBusyId(orderId);
    try {
      await storefrontApi.cancelOrder(orderId);
      onNotify("订单已取消，冻结库存已释放", "info");
      await loadAll();
    } catch (cause) {
      onNotify(translateStorefrontError(cause, "取消订单失败"), "warning");
    } finally {
      setActionBusyId("");
    }
  };

  const handleConfirmReceive = async (shipment: BuyerShipment) => {
    setActionBusyId(shipment.id);
    try {
      await storefrontApi.receiveShipment(shipment.id, shipment.quantities);
      onNotify("已确认收货，交易完成", "success");
      await loadAll();
    } catch (cause) {
      onNotify(translateStorefrontError(cause, "确认收货失败"), "warning");
    } finally {
      setActionBusyId("");
    }
  };

  const openTrackingModal = async (shipment: BuyerShipment) => {
    setTrackingTarget(shipment);
    setTrackingData(null);
    setTrackingNotice("");
    setTrackingLoading(true);
    try {
      const result = await storefrontApi.loadTracking(shipment.id);
      setTrackingData(result);
    } catch (cause) {
      setTrackingNotice(
        translateStorefrontError(
          cause,
          "包裹已由承运商揽收发出，可凭上方运单号查询实时物流动态",
        ),
      );
    } finally {
      setTrackingLoading(false);
    }
  };

  const openInvoiceRequestModal = (order: BuyerOrder) => {
    setInvoiceOrder(order);
    setInvModalError("");
    if (profiles.length > 0) {
      setSelectedProfileId(profiles[0].id);
    } else {
      setSelectedProfileId("NEW");
    }
  };

  const submitInvoiceRequest = async (event: FormEvent) => {
    event.preventDefault();
    if (!invoiceOrder) return;
    setInvSubmitting(true);
    setInvModalError("");
    try {
      if (selectedProfileId !== "NEW") {
        await storefrontApi.requestInvoice({
          orderId: invoiceOrder.id,
          profileId: selectedProfileId,
        });
      } else {
        const savedProfile = await storefrontApi.saveInvoiceProfile({
          invoiceType: invType,
          buyerKind: invType === "SPECIAL" ? "ENTERPRISE" : invBuyerKind,
          title: invTitle.trim(),
          taxId: invTaxId.trim(),
          email: invEmail.trim(),
          bankName: invBankName.trim(),
          bankAccount: invBankAccount.trim(),
          registerAddress: invRegAddress.trim(),
          registerPhone: invRegPhone.trim(),
        });
        await storefrontApi.requestInvoice({
          orderId: invoiceOrder.id,
          profileId: savedProfile.id,
        });
      }
      onNotify("电子发票申请已提交，财务开具后可直接下载 PDF", "success");
      setInvoiceOrder(null);
      await loadAll();
    } catch (cause) {
      setInvModalError(translateStorefrontError(cause, "提交开票申请失败"));
    } finally {
      setInvSubmitting(false);
    }
  };

  const submitSaveStandaloneProfile = async (event: FormEvent) => {
    event.preventDefault();
    setInvSubmitting(true);
    setInvModalError("");
    try {
      await storefrontApi.saveInvoiceProfile({
        invoiceType: invType,
        buyerKind: invType === "SPECIAL" ? "ENTERPRISE" : invBuyerKind,
        title: invTitle.trim(),
        taxId: invTaxId.trim(),
        email: invEmail.trim(),
        bankName: invBankName.trim(),
        bankAccount: invBankAccount.trim(),
        registerAddress: invRegAddress.trim(),
        registerPhone: invRegPhone.trim(),
      });
      onNotify("开票抬头已保存", "success");
      setShowProfileCreator(false);
      setInvTitle("");
      setInvTaxId("");
      setInvEmail("");
      await loadAll();
    } catch (cause) {
      setInvModalError(translateStorefrontError(cause, "保存开票抬头失败"));
    } finally {
      setInvSubmitting(false);
    }
  };

  const openAfterSalesModal = (order: BuyerOrder) => {
    setAfOrder(order);
    setAfType("REFUND_ONLY");
    setAfReason("");
    setAfFile(null);
    setAfModalError("");
    const defaults: Record<string, string> = {};
    for (const line of order.lines) {
      defaults[line.lineId] = String(line.quantity);
    }
    setAfQtys(defaults);
  };

  const submitOpenAfterSales = async (event: FormEvent) => {
    event.preventDefault();
    if (!afOrder) return;
    if (!afReason.trim()) {
      setAfModalError("请简要填写申请退款或售后的原因");
      return;
    }
    const quantities: Record<string, number> = {};
    for (const line of afOrder.lines) {
      const n = Number(afQtys[line.lineId] ?? 0);
      if (Number.isInteger(n) && n > 0) {
        quantities[line.lineId] = Math.min(line.quantity, n);
      }
    }
    if (Object.keys(quantities).length === 0) {
      setAfModalError("请至少为一项商品填写大于 0 的售后数量");
      return;
    }
    setAfSubmitting(true);
    setAfModalError("");
    try {
      const evidenceIds: string[] = [];
      if (afFile) {
        const up = await storefrontApi.uploadBuyerEvidence(afFile, "AFTERSALES");
        evidenceIds.push(up.id);
      }
      await storefrontApi.openAfterSales({
        orderId: afOrder.id,
        type: afType,
        quantities,
        includeFreight: false,
        reason: afReason.trim(),
        evidenceIds,
      });
      onNotify("售后申请已提交，等待卖家处理", "success");
      setAfOrder(null);
      onTabChange("aftersales");
      await loadAll();
    } catch (cause) {
      setAfModalError(translateStorefrontError(cause, "提交售后申请失败"));
    } finally {
      setAfSubmitting(false);
    }
  };

  const handleAcceptAndOrderQuote = async (quote: BuyerQuote) => {
    setActionBusyId(quote.id);
    try {
      if (quote.state === "ISSUED") {
        await storefrontApi.acceptQuotation(quote.id);
        await loadAll();
      }
      onCheckoutWithQuote([
        {
          listingId: quote.lotId,
          quantity: quote.quantity,
          quotationId: quote.id,
        },
      ]);
    } catch (cause) {
      onNotify(translateStorefrontError(cause, "确认报价失败"), "warning");
    } finally {
      setActionBusyId("");
    }
  };

  const pendingPayCount = orders.filter(
    (o) => orderStatusInfo(o).bucket === "PENDING_PAY",
  ).length;
  const pendingReceiveCount = orders.filter(
    (o) => orderStatusInfo(o).bucket === "PENDING_RECEIVE",
  ).length;
  const issuedQuoteCount = quotes.filter((q) => q.state === "ISSUED").length;

  return (
    <div className="sf-buyer-center sf-container">
      <div className="sf-subpage-nav">
        <button
          type="button"
          className="sf-back-btn"
          onClick={onBackToMarket}
        >
          <SfIcon name="chevronLeft" size={18} />
          继续逛批发清仓商城
        </button>
        <button
          type="button"
          className="sf-btn sf-btn-ghost sf-btn-sm"
          onClick={() => void loadAll()}
        >
          <SfIcon name="refresh" size={15} />
          刷新单据状态
        </button>
      </div>

      <div className="sf-center-layout">
        <aside className="sf-center-nav">
          <h3>买家采购中心</h3>
          <button
            type="button"
            className={activeTab === "orders" ? "is-active" : ""}
            onClick={() => onTabChange("orders")}
          >
            <SfIcon name="truck" size={17} />
            <span>我的订单</span>
            {pendingPayCount + pendingReceiveCount > 0 && (
              <em>{pendingPayCount + pendingReceiveCount}</em>
            )}
          </button>
          <button
            type="button"
            className={activeTab === "quotes" ? "is-active" : ""}
            onClick={() => onTabChange("quotes")}
          >
            <SfIcon name="gavel" size={17} />
            <span>我的议价单</span>
            {issuedQuoteCount > 0 && <em>{issuedQuoteCount}</em>}
          </button>
          <button
            type="button"
            className={activeTab === "aftersales" ? "is-active" : ""}
            onClick={() => onTabChange("aftersales")}
          >
            <SfIcon name="shield" size={17} />
            <span>售后与退款</span>
          </button>
          <button
            type="button"
            className={activeTab === "invoices" ? "is-active" : ""}
            onClick={() => onTabChange("invoices")}
          >
            <SfIcon name="invoice" size={17} />
            <span>开票抬头与发票</span>
          </button>
        </aside>

        <div className="sf-center-main">
          {error && <div className="sf-inline-alert">{error}</div>}

          {loading ? (
            <div className="sf-state-box">
              <div className="sf-spinner" />
              <p>正在加载您的采购订单与单据记录…</p>
            </div>
          ) : activeTab === "orders" ? (
            <section className="sf-center-panel">
              <div className="sf-order-filter-tabs" role="tablist">
                {(
                  [
                    ["ALL", "全部订单", orders.length],
                    ["PENDING_PAY", "待付款", pendingPayCount],
                    [
                      "PENDING_SHIP",
                      "待发货",
                      orders.filter((o) => orderStatusInfo(o).bucket === "PENDING_SHIP")
                        .length,
                    ],
                    ["PENDING_RECEIVE", "待收货·待自提", pendingReceiveCount],
                    [
                      "DONE",
                      "已完成",
                      orders.filter((o) => orderStatusInfo(o).bucket === "DONE")
                        .length,
                    ],
                  ] as const
                ).map(([bucket, label, cnt]) => (
                  <button
                    key={bucket}
                    type="button"
                    role="tab"
                    aria-selected={orderBucket === bucket}
                    className={orderBucket === bucket ? "is-active" : ""}
                    onClick={() => setOrderBucket(bucket)}
                  >
                    {label}
                    {cnt > 0 && <em>{cnt}</em>}
                  </button>
                ))}
              </div>

              {filteredOrders.length === 0 ? (
                <div className="sf-state-box">
                  <h3>当前分类下暂无采购订单</h3>
                  <p>前往源头大市场挑选好货，支持阶梯批价与门店免运费自提</p>
                  <button
                    type="button"
                    className="sf-btn sf-btn-primary"
                    onClick={onBackToMarket}
                  >
                    去逛源头大市场
                  </button>
                </div>
              ) : (
                <div className="sf-order-list">
                  {filteredOrders.map((order) => {
                    const status = orderStatusInfo(order);
                    const shop = shopsById[order.merchantId];
                    const shopName = shop?.shopName || "认证源头商家";
                    const isSelfOperated = shop?.sellerType === "SELF_OPERATED";
                    const orderShipments = shipments.filter(
                      (s) => s.orderId === order.id,
                    );
                    const isPickup = order.delivery?.method === "PICKUP";
                    const existingInv = invoicesByOrder.get(order.id);
                    const invStatus = existingInv
                      ? invoiceStateLabelOf(existingInv.state)
                      : null;
                    const highlighted = highlightOrderId === order.id;

                    return (
                      <article
                        key={order.id}
                        className={`sf-order-card ${highlighted ? "is-highlighted" : ""}`}
                      >
                        <div className="sf-order-card-head">
                          <div className="sf-order-head-left">
                            <button
                              type="button"
                              className="sf-order-shop-btn"
                              onClick={() => onOpenShop(order.merchantId)}
                            >
                              <SellerBadge sellerType={shop?.sellerType} short />
                              <b>{shopName}</b>
                              <span>&gt;</span>
                            </button>
                            <span className="sf-order-no">
                              订单号 {shortDocNo(order.id)}
                              <button
                                type="button"
                                className="sf-copy-mini"
                                onClick={() => copyText(order.id, "完整订单号")}
                                title="复制订单编号"
                              >
                                <SfIcon name="copy" size={13} />
                                复制
                              </button>
                            </span>
                            <span className="sf-order-time">
                              {formatDateTime(order.createdAt)}
                            </span>
                          </div>
                          <span className={`sf-order-status sf-tone-${status.tone}`}>
                            {status.label}
                          </span>
                        </div>

                        <div className="sf-order-card-body">
                          <div className="sf-order-lines">
                            {order.lines.map((line) => (
                              <div key={line.lineId} className="sf-order-line-row">
                                <OrderPhoto
                                  orderId={order.id}
                                  listingId={line.listingId}
                                  disclosureSnapshot={line.disclosureSnapshot}
                                  title={line.title}
                                />
                                <div className="sf-order-line-title">
                                  <button
                                    type="button"
                                    onClick={() => onOpenProductById(line.listingId)}
                                  >
                                    {line.title}
                                  </button>
                                  <small>数量 × {line.quantity}</small>
                                </div>
                                <div className="sf-order-line-subtotal">
                                  ¥{formatYuan(line.goodsCents)}
                                </div>
                              </div>
                            ))}
                          </div>

                          <div className="sf-order-total-col">
                            <PriceDisplay cents={order.totalCents} size="md" />
                            <small>
                              {order.freightCents === 0
                                ? "免运费"
                                : `含运费 ¥${formatYuan(order.freightCents)}`}
                            </small>
                            <span className="sf-delivery-chip">
                              {isPickup ? "门店免费自提" : "快递物流寄送"}
                            </span>
                          </div>
                        </div>

                        <div className="sf-order-delivery-bar">
                          <SfIcon
                            name={isPickup ? "location" : "truck"}
                            size={15}
                          />
                          {isPickup ? (
                            <span>
                              自提门店：
                              <b>
                                {order.delivery?.pickupPointName || "指定自提点"}
                              </b>
                              {order.delivery?.address
                                ? ` · ${order.delivery.address}`
                                : ""}
                              {order.delivery?.pickupPointHours
                                ? `（营业 ${order.delivery.pickupPointHours}）`
                                : ""}
                            </span>
                          ) : (
                            <span>
                              收货地址：{order.delivery?.receiver}（
                              {order.delivery?.phone}） · {order.delivery?.address}
                            </span>
                          )}
                        </div>

                        {orderShipments.map((sh) => {
                          const code = pickupCodes[sh.id];
                          return (
                            <div key={sh.id} className="sf-shipment-strip">
                              {sh.method === "PICKUP" && sh.state === "READY" ? (
                                <div className="sf-pickup-code-card">
                                  <div className="sf-pickup-code-left">
                                    <span className="sf-pickup-code-badge">
                                      门店已备妥 · 凭码提货
                                    </span>
                                    <p>
                                      提货点：
                                      {sh.pickupLocation ||
                                        order.delivery?.pickupPointName ||
                                        order.delivery?.address}
                                    </p>
                                    {sh.pickupExpiresAt && (
                                      <small>
                                        请在 {formatDateTime(sh.pickupExpiresAt)}{" "}
                                        前到店核销提货
                                      </small>
                                    )}
                                  </div>
                                  <div className="sf-pickup-code-right">
                                    <span className="sf-pickup-code-label">
                                      8位自提核销码
                                    </span>
                                    {code ? (
                                      <div className="sf-pickup-digits">
                                        <strong>{formatSpacedCode(code)}</strong>
                                        <button
                                          type="button"
                                          className="sf-btn sf-btn-outline sf-btn-sm"
                                          onClick={() =>
                                            copyText(code, "8位自提码")
                                          }
                                        >
                                          复制提货码
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-primary sf-btn-sm"
                                        onClick={() =>
                                          void storefrontApi
                                            .loadPickupCode(sh.id)
                                            .then((c) =>
                                              setPickupCodes((prev) => ({
                                                ...prev,
                                                [sh.id]: c,
                                              })),
                                            )
                                        }
                                      >
                                        查看自提码
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ) : (
                                <div className="sf-ship-row">
                                  <div>
                                    <b>{shipmentStatusLabelOf(sh.method, sh.state)}</b>
                                    {sh.method === "SHIP" && sh.trackingNo && (
                                      <span>
                                        {" "}
                                        · {sh.carrier} 运单号 {sh.trackingNo}
                                      </span>
                                    )}
                                  </div>
                                  <div className="sf-ship-row-actions">
                                    {sh.method === "SHIP" && (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-outline sf-btn-sm"
                                        onClick={() => void openTrackingModal(sh)}
                                      >
                                        物流轨迹
                                      </button>
                                    )}
                                    {sh.state !== "RECEIVED" && (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-primary sf-btn-sm"
                                        disabled={actionBusyId === sh.id}
                                        onClick={() =>
                                          void handleConfirmReceive(sh)
                                        }
                                      >
                                        {actionBusyId === sh.id
                                          ? "确认中…"
                                          : "确认收货"}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {isPickup &&
                          order.paymentState === "PAID" &&
                          orderShipments.length === 0 &&
                          order.state === "ACTIVE" && (
                            <div className="sf-pickup-waiting-bar">
                              <SfIcon name="clock" size={15} />
                              <span>
                                门店正在清点备货，备妥后将在此处自动展示您的 8 位自提核销码
                              </span>
                            </div>
                          )}

                        <div className="sf-order-card-foot">
                          <div className="sf-order-foot-left">
                            {existingInv && invStatus && (
                              <span
                                className={`sf-inv-status-pill sf-tone-${invStatus.tone}`}
                              >
                                <SfIcon name="invoice" size={13} />
                                {invStatus.label}
                                {existingInv.invoiceNo
                                  ? ` · 票号 ${existingInv.invoiceNo}`
                                  : ""}
                              </span>
                            )}
                          </div>

                          <div className="sf-order-foot-actions">
                            {order.state === "PENDING_PAYMENT" &&
                              order.paymentState !== "PAID" && (
                                <>
                                  <button
                                    type="button"
                                    className="sf-btn sf-btn-ghost sf-btn-sm"
                                    disabled={actionBusyId === order.id}
                                    onClick={() => void handleCancelOrder(order.id)}
                                  >
                                    取消订单
                                  </button>
                                  <button
                                    type="button"
                                    className="sf-btn sf-btn-primary sf-btn-sm"
                                    onClick={() => onPayOrder(order)}
                                  >
                                    立即付款
                                  </button>
                                </>
                              )}

                            {order.paymentState === "PAID" &&
                              order.state !== "CANCELLED" &&
                              order.state !== "CLOSED" && (
                                <>
                                  {isSelfOperated && (
                                    existingInv?.state === "ISSUED" &&
                                    existingInv.evidenceId ? (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-outline sf-btn-sm"
                                        onClick={() =>
                                          void storefrontApi.downloadEvidenceFile(
                                            existingInv.evidenceId!,
                                            `电子发票-${existingInv.invoiceNo || shortDocNo(order.id)}.pdf`,
                                          )
                                        }
                                      >
                                        下载电子发票
                                      </button>
                                    ) : !existingInv ||
                                      existingInv.state === "REJECTED" ? (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-outline sf-btn-sm"
                                        onClick={() =>
                                          openInvoiceRequestModal(order)
                                        }
                                      >
                                        {existingInv?.state === "REJECTED"
                                          ? "重新申请开票"
                                          : "申请开票"}
                                      </button>
                                    ) : null
                                  )}

                                  <button
                                    type="button"
                                    className="sf-btn sf-btn-ghost sf-btn-sm"
                                    onClick={() => openAfterSalesModal(order)}
                                  >
                                    申请售后
                                  </button>
                                </>
                              )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ) : activeTab === "quotes" ? (
            <section className="sf-center-panel">
              <div className="sf-panel-heading">
                <h2>我的清仓议价单</h2>
                <p>商家回复正式报价后，您可一键锁定议价金额直接提交订单</p>
              </div>

              {quotes.length === 0 ? (
                <div className="sf-state-box">
                  <h3>暂无议价记录</h3>
                  <p>在“企业清仓”频道带“可议价”标识的商品详情页可发起在线出价</p>
                  <button
                    type="button"
                    className="sf-btn sf-btn-primary"
                    onClick={onBackToMarket}
                  >
                    去逛清仓好货
                  </button>
                </div>
              ) : (
                <div className="sf-quote-list">
                  {quotes.map((q) => {
                    const meta = getCachedListingMeta(q.lotId);
                    const shop = shopsById[q.merchantId];
                    const st = quoteStateLabelOf(q.state);
                    const hasPrice = Number(q.goodsTotalCents) > 0;
                    return (
                      <article key={q.id} className="sf-quote-card">
                        <div className="sf-quote-card-head">
                          <div>
                            <SellerBadge
                              sellerType={shop?.sellerType ?? meta?.sellerType}
                              short
                            />
                            <b>{shop?.shopName ?? meta?.merchantName ?? "清仓卖家"}</b>
                            <span className="sf-order-no">
                              议价单 {shortDocNo(q.id)}
                            </span>
                          </div>
                          <span className={`sf-order-status sf-tone-${st.tone}`}>
                            {st.label}
                          </span>
                        </div>

                        <div className="sf-quote-card-body">
                          <ProductPhoto
                            listingId={q.lotId}
                            imageId={getCachedListingImage(q.lotId)}
                            title={meta?.title ?? "清仓批次商品"}
                            className="sf-order-thumb"
                          />
                          <div className="sf-quote-info">
                            <button
                              type="button"
                              className="sf-quote-title-btn"
                              onClick={() => onOpenProductById(q.lotId)}
                            >
                              {meta?.title ?? "企业清仓商品批次"}
                            </button>
                            <small>
                              意向数量：{q.quantity}{" "}
                              {q.saleMode === "TAKE_ALL" ? "整批" : "件"}
                              {q.message ? ` · 留言：${q.message}` : ""}
                            </small>
                            {q.expiresAt && (
                              <small>
                                报价有效期至：{formatDateTime(q.expiresAt)}
                              </small>
                            )}
                          </div>

                          <div className="sf-quote-price-col">
                            {hasPrice ? (
                              <>
                                <span>商家正式报价</span>
                                <PriceDisplay cents={q.goodsTotalCents} size="lg" />
                              </>
                            ) : (
                              <span className="sf-muted-note">等待商家核算回复</span>
                            )}
                          </div>
                        </div>

                        {(q.state === "ISSUED" || q.state === "ACCEPTED") && (
                          <div className="sf-quote-card-foot">
                            <button
                              type="button"
                              className="sf-btn sf-btn-primary"
                              disabled={actionBusyId === q.id}
                              onClick={() => void handleAcceptAndOrderQuote(q)}
                            >
                              {actionBusyId === q.id
                                ? "正在锁定报价…"
                                : q.state === "ISSUED"
                                  ? "接受报价并下单"
                                  : "按议价立即下单"}
                            </button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ) : activeTab === "aftersales" ? (
            <section className="sf-center-panel">
              <div className="sf-panel-heading">
                <h2>售后与退款服务</h2>
                <p>查看退款审核进度、填写退货单号或申请平台客服介入</p>
              </div>

              {afterSales.length === 0 ? (
                <div className="sf-state-box">
                  <h3>暂无售后退款单</h3>
                  <p>已付款订单如需退换或退款，可在“我的订单”点击“申请售后”</p>
                </div>
              ) : (
                <div className="sf-quote-list">
                  {afterSales.map((af) => {
                    const shop = shopsById[af.merchantId];
                    return (
                      <article key={af.id} className="sf-quote-card">
                        <div className="sf-quote-card-head">
                          <div>
                            <b>{shop?.shopName ?? "交易店铺"}</b>
                            <span className="sf-order-no">
                              售后单 {shortDocNo(af.id)} · 关联订单{" "}
                              {shortDocNo(af.orderId)}
                            </span>
                          </div>
                          <span className="sf-order-status sf-tone-orange">
                            {afterSalesStateLabelOf(af.state)}
                          </span>
                        </div>

                        <div className="sf-af-card-body">
                          <div>
                            <p>
                              <b>服务类型：</b>
                              {afterSalesTypeLabelOf(af.type)} ·{" "}
                              <b>申请退款金额：</b>¥{allocationYuan(af)}
                            </p>
                            <p>
                              <b>申请原因：</b>
                              {af.reason}
                            </p>
                            {af.decisionReason && (
                              <p className="sf-af-reply">
                                <b>处理说明：</b>
                                {af.decisionReason}
                              </p>
                            )}
                          </div>

                          <div className="sf-af-actions">
                            {af.state === "APPLIED" && (
                              <button
                                type="button"
                                className="sf-btn sf-btn-ghost sf-btn-sm"
                                onClick={() =>
                                  void storefrontApi
                                    .withdrawAfterSales(af.id)
                                    .then(() => {
                                      onNotify("已撤回售后申请", "info");
                                      return loadAll();
                                    })
                                    .catch((c) =>
                                      onNotify(translateStorefrontError(c), "warning"),
                                    )
                                }
                              >
                                撤回申请
                              </button>
                            )}
                            {af.state === "RETURN_REQUIRED" && (
                              <button
                                type="button"
                                className="sf-btn sf-btn-primary sf-btn-sm"
                                onClick={() => setReturnTargetId(af.id)}
                              >
                                填写退货运单号
                              </button>
                            )}
                            {af.state === "REJECTED" && (
                              <button
                                type="button"
                                className="sf-btn sf-btn-outline sf-btn-sm"
                                onClick={() => setDisputeTargetId(af.id)}
                              >
                                申请平台客服介入
                              </button>
                            )}
                          </div>
                        </div>

                        {returnTargetId === af.id && (
                          <form
                            className="sf-action-drawer"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void storefrontApi
                                .returnAfterSales(af.id, returnCarrier, returnTracking)
                                .then(() => {
                                  onNotify("退货物流单号已提交", "success");
                                  setReturnTargetId("");
                                  setReturnTracking("");
                                  return loadAll();
                                })
                                .catch((c) =>
                                  onNotify(translateStorefrontError(c), "warning"),
                                );
                            }}
                          >
                            <div className="sf-form-row-2">
                              <label>
                                <span>快递公司</span>
                                <input
                                  value={returnCarrier}
                                  onChange={(e) => setReturnCarrier(e.target.value)}
                                  required
                                />
                              </label>
                              <label>
                                <span>退货运单号</span>
                                <input
                                  value={returnTracking}
                                  onChange={(e) => setReturnTracking(e.target.value)}
                                  placeholder="请输入快递单号"
                                  required
                                />
                              </label>
                            </div>
                            <div className="sf-action-drawer-foot">
                              <button
                                type="button"
                                className="sf-btn sf-btn-ghost sf-btn-sm"
                                onClick={() => setReturnTargetId("")}
                              >
                                取消
                              </button>
                              <button
                                type="submit"
                                className="sf-btn sf-btn-primary sf-btn-sm"
                              >
                                提交退货物流
                              </button>
                            </div>
                          </form>
                        )}

                        {disputeTargetId === af.id && (
                          <form
                            className="sf-action-drawer"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void storefrontApi
                                .disputeAfterSales(
                                  af.id,
                                  disputeReason.trim() || "请平台客服协助核实处理",
                                )
                                .then(() => {
                                  onNotify("已提交平台客服仲裁", "success");
                                  setDisputeTargetId("");
                                  setDisputeReason("");
                                  return loadAll();
                                })
                                .catch((c) =>
                                  onNotify(translateStorefrontError(c), "warning"),
                                );
                            }}
                          >
                            <label>
                              <span>补充申诉说明</span>
                              <input
                                value={disputeReason}
                                onChange={(e) => setDisputeReason(e.target.value)}
                                placeholder="请说明需要平台核实的情况"
                                required
                              />
                            </label>
                            <div className="sf-action-drawer-foot">
                              <button
                                type="button"
                                className="sf-btn sf-btn-ghost sf-btn-sm"
                                onClick={() => setDisputeTargetId("")}
                              >
                                取消
                              </button>
                              <button
                                type="submit"
                                className="sf-btn sf-btn-primary sf-btn-sm"
                              >
                                确认提交介入
                              </button>
                            </div>
                          </form>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ) : (
            <section className="sf-center-panel">
              <div className="sf-panel-heading sf-panel-heading-flex">
                <div>
                  <h2>开票抬头与电子发票</h2>
                  <p>维护企业或个人开票抬头，易富路自营已付订单可一键在线申请开票</p>
                </div>
                <button
                  type="button"
                  className="sf-btn sf-btn-primary sf-btn-sm"
                  onClick={() => {
                    setInvModalError("");
                    setShowProfileCreator((prev) => !prev);
                  }}
                >
                  {showProfileCreator ? "收起新增表单" : "+ 新增开票抬头"}
                </button>
              </div>

              {showProfileCreator && (
                <form
                  className="sf-action-drawer sf-invoice-profile-form"
                  onSubmit={submitSaveStandaloneProfile}
                >
                  <div className="sf-form-row-2">
                    <label>
                      <span>发票类型</span>
                      <select
                        value={invType}
                        onChange={(e) =>
                          setInvType(e.target.value as "NORMAL" | "SPECIAL")
                        }
                      >
                        <option value="NORMAL">增值税普通发票（电子）</option>
                        <option value="SPECIAL">增值税专用发票</option>
                      </select>
                    </label>
                    {invType === "NORMAL" && (
                      <label>
                        <span>抬头类型</span>
                        <select
                          value={invBuyerKind}
                          onChange={(e) =>
                            setInvBuyerKind(
                              e.target.value as "ENTERPRISE" | "PERSONAL",
                            )
                          }
                        >
                          <option value="ENTERPRISE">企业 / 机构单位</option>
                          <option value="PERSONAL">个人</option>
                        </select>
                      </label>
                    )}
                  </div>

                  <div className="sf-form-row-2">
                    <label>
                      <span>发票抬头名称 *</span>
                      <input
                        value={invTitle}
                        onChange={(e) => setInvTitle(e.target.value)}
                        placeholder="如：杭州某某商业管理有限公司"
                        required
                      />
                    </label>
                    {(invType === "SPECIAL" || invBuyerKind === "ENTERPRISE") && (
                      <label>
                        <span>纳税人识别号（15~20位）*</span>
                        <input
                          value={invTaxId}
                          onChange={(e) => setInvTaxId(e.target.value)}
                          placeholder="如：91330102MA27XXXXXX"
                          required
                        />
                      </label>
                    )}
                  </div>

                  <label>
                    <span>收票电子邮箱（选填）</span>
                    <input
                      type="email"
                      value={invEmail}
                      onChange={(e) => setInvEmail(e.target.value)}
                      placeholder="finance@company.com"
                    />
                  </label>

                  {invType === "SPECIAL" && (
                    <div className="sf-form-row-2">
                      <label>
                        <span>开户银行 *</span>
                        <input
                          value={invBankName}
                          onChange={(e) => setInvBankName(e.target.value)}
                          required
                        />
                      </label>
                      <label>
                        <span>银行账号 *</span>
                        <input
                          value={invBankAccount}
                          onChange={(e) => setInvBankAccount(e.target.value)}
                          required
                        />
                      </label>
                      <label>
                        <span>注册地址 *</span>
                        <input
                          value={invRegAddress}
                          onChange={(e) => setInvRegAddress(e.target.value)}
                          required
                        />
                      </label>
                      <label>
                        <span>注册电话 *</span>
                        <input
                          value={invRegPhone}
                          onChange={(e) => setInvRegPhone(e.target.value)}
                          required
                        />
                      </label>
                    </div>
                  )}

                  {invModalError && (
                    <div className="sf-inline-alert">{invModalError}</div>
                  )}

                  <div className="sf-action-drawer-foot">
                    <button
                      type="submit"
                      className="sf-btn sf-btn-primary sf-btn-sm"
                      disabled={invSubmitting}
                    >
                      {invSubmitting ? "正在保存…" : "保存开票抬头"}
                    </button>
                  </div>
                </form>
              )}

              <div className="sf-profile-grid">
                {profiles.map((prof) => (
                  <div key={prof.id} className="sf-profile-card">
                    <div>
                      <div className="sf-profile-card-head">
                        <b>{prof.title}</b>
                        <span className="sf-tag sf-tag-neutral">
                          {prof.invoiceType === "SPECIAL"
                            ? "增值税专票"
                            : "电子普票"}
                        </span>
                      </div>
                      {prof.taxId && <p>税号：{prof.taxId}</p>}
                      {prof.email && <small>收票邮箱：{prof.email}</small>}
                    </div>
                    <button
                      type="button"
                      className="sf-cart-del-btn"
                      onClick={() =>
                        void storefrontApi
                          .deleteInvoiceProfile(prof.id)
                          .then(() => {
                            onNotify("开票抬头已删除", "info");
                            return loadAll();
                          })
                          .catch((c) =>
                            onNotify(translateStorefrontError(c), "warning"),
                          )
                      }
                    >
                      <SfIcon name="trash" size={14} />
                      删除
                    </button>
                  </div>
                ))}
                {profiles.length === 0 && !showProfileCreator && (
                  <div className="sf-inline-notice">
                    您尚未添加常用开票抬头，点击右上角“+ 新增开票抬头”即可添加。
                  </div>
                )}
              </div>

              {invoices.length > 0 && (
                <div className="sf-invoice-records">
                  <h3>开票申请记录</h3>
                  <div className="sf-quote-list">
                    {invoices.map((inv) => {
                      const st = invoiceStateLabelOf(inv.state);
                      return (
                        <div key={inv.id} className="sf-profile-card">
                          <div>
                            <b>
                              {inv.title} · ¥{formatYuan(inv.amountCents)}
                            </b>
                            <p>
                              关联订单 {shortDocNo(inv.orderId)} · {st.label}
                              {inv.invoiceNo ? ` · 发票号 ${inv.invoiceNo}` : ""}
                            </p>
                            {inv.rejectReason && (
                              <small className="sf-cart-line-warn">
                                驳回说明：{inv.rejectReason}
                              </small>
                            )}
                          </div>
                          {inv.state === "ISSUED" && inv.evidenceId && (
                            <button
                              type="button"
                              className="sf-btn sf-btn-outline sf-btn-sm"
                              onClick={() =>
                                void storefrontApi.downloadEvidenceFile(
                                  inv.evidenceId!,
                                  `电子发票-${inv.invoiceNo || shortDocNo(inv.orderId)}.pdf`,
                                )
                              }
                            >
                              下载发票 PDF
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {trackingTarget && (
        <div
          className="sf-modal-backdrop"
          onClick={() => setTrackingTarget(null)}
        >
          <div
            className="sf-compact-modal"
            role="dialog"
            aria-modal="true"
            aria-label="物流轨迹详情"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sf-compact-modal-head">
              <h3>包裹物流轨迹</h3>
              <button
                type="button"
                className="sf-modal-close"
                onClick={() => setTrackingTarget(null)}
              >
                <SfIcon name="close" size={18} />
              </button>
            </div>
            <div className="sf-compact-modal-body">
              <div className="sf-tracking-summary">
                <div>
                  <span>承运物流：</span>
                  <b>{trackingTarget.carrier || "快递承运"}</b>
                </div>
                <div>
                  <span>运单编号：</span>
                  <b>{trackingTarget.trackingNo || "—"}</b>
                  {trackingTarget.trackingNo && (
                    <button
                      type="button"
                      className="sf-copy-mini"
                      onClick={() =>
                        copyText(trackingTarget.trackingNo!, "快递运单号")
                      }
                    >
                      复制单号
                    </button>
                  )}
                </div>
              </div>

              {trackingLoading ? (
                <div className="sf-state-box">
                  <div className="sf-spinner" />
                  <p>正在查询最新物流节点…</p>
                </div>
              ) : trackingData && trackingData.events.length > 0 ? (
                <ul className="sf-tracking-timeline">
                  {trackingData.events.map((ev, idx) => (
                    <li key={idx} className={idx === 0 ? "is-latest" : ""}>
                      <b>{ev.description}</b>
                      <small>
                        {formatDateTime(ev.time)}
                        {ev.location ? ` · ${ev.location}` : ""}
                      </small>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="sf-inline-notice">
                  {trackingNotice ||
                    "包裹已发出运输途中，可复制上方运单号在承运快递官网核查实时轨迹。"}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {invoiceOrder && (
        <div className="sf-modal-backdrop" onClick={() => setInvoiceOrder(null)}>
          <div
            className="sf-compact-modal"
            role="dialog"
            aria-modal="true"
            aria-label="申请电子发票"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sf-compact-modal-head">
              <h3>申请电子发票（订单 {shortDocNo(invoiceOrder.id)}）</h3>
              <button
                type="button"
                className="sf-modal-close"
                onClick={() => setInvoiceOrder(null)}
              >
                <SfIcon name="close" size={18} />
              </button>
            </div>
            <form className="sf-compact-modal-body" onSubmit={submitInvoiceRequest}>
              <p className="sf-modal-subtext">
                可开票金额：
                <b>
                  ¥
                  {formatYuan(
                    invoiceOrder.totalCents -
                      (invoiceOrder.refundBudget?.refunded ?? 0),
                  )}
                </b>
              </p>

              {profiles.length > 0 && (
                <label className="sf-block-field">
                  <span>选择开票抬头</span>
                  <select
                    value={selectedProfileId}
                    onChange={(e) => setSelectedProfileId(e.target.value)}
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}（
                        {p.invoiceType === "SPECIAL" ? "专票" : "普票"}）
                      </option>
                    ))}
                    <option value="NEW">+ 新建并使用新抬头</option>
                  </select>
                </label>
              )}

              {selectedProfileId === "NEW" && (
                <div className="sf-new-profile-fields">
                  <div className="sf-form-row-2">
                    <label>
                      <span>发票类型</span>
                      <select
                        value={invType}
                        onChange={(e) =>
                          setInvType(e.target.value as "NORMAL" | "SPECIAL")
                        }
                      >
                        <option value="NORMAL">普通电子发票</option>
                        <option value="SPECIAL">增值税专用发票</option>
                      </select>
                    </label>
                    {invType === "NORMAL" && (
                      <label>
                        <span>抬头主体</span>
                        <select
                          value={invBuyerKind}
                          onChange={(e) =>
                            setInvBuyerKind(
                              e.target.value as "ENTERPRISE" | "PERSONAL",
                            )
                          }
                        >
                          <option value="ENTERPRISE">企业单位</option>
                          <option value="PERSONAL">个人</option>
                        </select>
                      </label>
                    )}
                  </div>

                  <label className="sf-block-field">
                    <span>发票抬头名称 *</span>
                    <input
                      value={invTitle}
                      onChange={(e) => setInvTitle(e.target.value)}
                      placeholder="请输入企业全称或个人姓名"
                      required
                    />
                  </label>

                  {(invType === "SPECIAL" || invBuyerKind === "ENTERPRISE") && (
                    <label className="sf-block-field">
                      <span>纳税人识别号（15~20位）*</span>
                      <input
                        value={invTaxId}
                        onChange={(e) => setInvTaxId(e.target.value)}
                        placeholder="91330102MA27XXXXXX"
                        required
                      />
                    </label>
                  )}

                  <label className="sf-block-field">
                    <span>收票邮箱（选填）</span>
                    <input
                      type="email"
                      value={invEmail}
                      onChange={(e) => setInvEmail(e.target.value)}
                      placeholder="finance@example.com"
                    />
                  </label>

                  {invType === "SPECIAL" && (
                    <div className="sf-form-row-2">
                      <label>
                        <span>开户银行 *</span>
                        <input
                          value={invBankName}
                          onChange={(e) => setInvBankName(e.target.value)}
                          required
                        />
                      </label>
                      <label>
                        <span>银行账号 *</span>
                        <input
                          value={invBankAccount}
                          onChange={(e) => setInvBankAccount(e.target.value)}
                          required
                        />
                      </label>
                      <label>
                        <span>注册地址 *</span>
                        <input
                          value={invRegAddress}
                          onChange={(e) => setInvRegAddress(e.target.value)}
                          required
                        />
                      </label>
                      <label>
                        <span>注册电话 *</span>
                        <input
                          value={invRegPhone}
                          onChange={(e) => setInvRegPhone(e.target.value)}
                          required
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}

              {invModalError && (
                <div className="sf-inline-alert">{invModalError}</div>
              )}

              <div className="sf-compact-modal-foot">
                <button
                  type="button"
                  className="sf-btn sf-btn-ghost"
                  onClick={() => setInvoiceOrder(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="sf-btn sf-btn-primary"
                  disabled={invSubmitting}
                >
                  {invSubmitting ? "正在提交…" : "提交开票申请"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {afOrder && (
        <div className="sf-modal-backdrop" onClick={() => setAfOrder(null)}>
          <div
            className="sf-compact-modal"
            role="dialog"
            aria-modal="true"
            aria-label="申请售后服务"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sf-compact-modal-head">
              <h3>申请售后服务（订单 {shortDocNo(afOrder.id)}）</h3>
              <button
                type="button"
                className="sf-modal-close"
                onClick={() => setAfOrder(null)}
              >
                <SfIcon name="close" size={18} />
              </button>
            </div>
            <form className="sf-compact-modal-body" onSubmit={submitOpenAfterSales}>
              <label className="sf-block-field">
                <span>服务类型</span>
                <select
                  value={afType}
                  onChange={(e) =>
                    setAfType(e.target.value as "REFUND_ONLY" | "RETURN_REFUND")
                  }
                >
                  <option value="REFUND_ONLY">仅退款（未收货或破损少件协商退款）</option>
                  <option value="RETURN_REFUND">退货退款（已收货需寄回商品）</option>
                </select>
              </label>

              <div className="sf-af-lines-picker">
                {afOrder.lines.map((line) => (
                  <div key={line.lineId} className="sf-af-line-pick">
                    <span>
                      {line.title}（可退最多 {line.quantity}）
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={line.quantity}
                      value={afQtys[line.lineId] ?? "0"}
                      onChange={(e) =>
                        setAfQtys((prev) => ({
                          ...prev,
                          [line.lineId]: e.target.value,
                        }))
                      }
                    />
                  </div>
                ))}
              </div>

              <label className="sf-block-field">
                <span>售后原因说明 *</span>
                <textarea
                  rows={3}
                  value={afReason}
                  onChange={(e) => setAfReason(e.target.value)}
                  placeholder="请简要说明问题情况，方便卖家快速为您审核处理"
                  required
                />
              </label>

              <label className="sf-block-field">
                <span>现场照片凭证（选填）</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => setAfFile(e.target.files?.[0] ?? null)}
                />
              </label>

              {afModalError && (
                <div className="sf-inline-alert">{afModalError}</div>
              )}

              <div className="sf-compact-modal-foot">
                <button
                  type="button"
                  className="sf-btn sf-btn-ghost"
                  onClick={() => setAfOrder(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="sf-btn sf-btn-primary"
                  disabled={afSubmitting}
                >
                  {afSubmitting ? "正在提交…" : "提交售后申请"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
