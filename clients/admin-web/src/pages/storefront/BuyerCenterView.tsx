import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { receiptQuantities } from "../../domain/receiptQuantities";
import { QueryErrorBanner } from "../../components/ui";
import { copyTextToClipboard } from "../../utils/clipboard";
import {
  classifyQueryError,
  useRequestEpoch,
} from "../../utils/useRequestEpoch";
import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerOrder,
  BuyerOrderBucket,
  BuyerShipment,
  CheckoutSelection,
  InvoiceRequestItem,
  ShopDetail,
  TrackingResultView,
} from "./storefrontTypes";
import {
  nextExpiryDelayMs,
  resolveQuoteValidity,
} from "../../domain/clearanceValidity";
import {
  isActivePickupCodeCandidate,
  isPickupShipmentExpired,
  selectPrefetchablePickupShipments,
} from "../../domain/pickupCodeValidity";
import {
  formatDateTime,
  formatYuan,
  invoiceStateLabelOf,
  orderHeldRefundCents,
  orderRefundedCents,
  orderStatusInfo,
  shipmentStatusLabelOf,
  shortDocNo,
} from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import {
  OrderPhoto,
  PriceDisplay,
  SellerBadge,
  SfIcon,
} from "./StorefrontIcons";
import { InlinePopconfirm } from "./StorefrontWidgets";
import {
  InvoiceRequestModal,
  TrackingDetailModal,
} from "./BuyerCenterModals";
import { AfterSalesOpenModal } from "./AfterSalesOpenModal";
import { BuyerAddressBookPanel } from "./BuyerAddressBookPanel";
import {
  createKeyedActionGate,
  createLatestRequestGate,
} from "./buyer-center/buyerCenterGuards";
import {
  buildLatestVoucherByOrderMap,
  buildPaymentByOrderMap,
  computeOrderBucketCounts,
  formatSpacedCode,
  INITIAL_DATASETS,
  INITIAL_QUERY_ERRORS,
  type BuyerCenterDatasets,
  type BuyerCenterQueryErrors,
  type InvoiceModalTarget,
} from "./buyer-center/buyerCenterModels";
import { BuyerInquiriesTab } from "./buyer-center/BuyerInquiriesTab";
import { BuyerAfterSalesTab } from "./buyer-center/BuyerAfterSalesTab";
import { BuyerInvoicesTab } from "./buyer-center/BuyerInvoicesTab";

export function BuyerCenterView({
  userId,
  activeTab,
  initialOrderBucket = "ALL",
  initialInquirySubTab = "quotes",
  highlightOrderId,
  onTabChange,
  onBackToMarket,
  onOpenShop,
  onOpenProductById,
  onPayOrder,
  onCheckoutWithQuote,
  onReorder,
  onDataChanged,
  onNotify,
}: {
  userId?: string;
  activeTab: BuyerCenterTab;
  initialOrderBucket?: BuyerOrderBucket;
  initialInquirySubTab?: BuyerInquirySubTab;
  highlightOrderId?: string;
  onTabChange: (next: BuyerCenterTab) => void;
  onBackToMarket: () => void;
  onOpenShop: (merchantId: string) => void;
  onOpenProductById: (listingId: string) => void;
  onPayOrder: (order: BuyerOrder) => void;
  onCheckoutWithQuote: (selections: CheckoutSelection[]) => void;
  onReorder: (
    entries: Array<{ listingId: string; quantity: number }>,
  ) => Promise<void>;
  onDataChanged?: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const { nextEpoch, isCurrent } = useRequestEpoch(userId ?? "buyer-center");
  const [loadStatus, setLoadStatus] = useState({ loading: true, error: "" });
  const [datasets, setDatasets] =
    useState<BuyerCenterDatasets>(INITIAL_DATASETS);
  const [queryErrors, setQueryErrors] =
    useState<BuyerCenterQueryErrors>(INITIAL_QUERY_ERRORS);
  const [pickupCodes, setPickupCodes] = useState<Record<string, string>>({});
  const [quoteNowMs, setQuoteNowMs] = useState(() => Date.now());
  const [orderUi, setOrderUi] = useState<{
    bucket: BuyerOrderBucket;
    search: string;
    actionBusyId: string;
  }>({ bucket: initialOrderBucket, search: "", actionBusyId: "" });
  const [trackingModal, setTrackingModal] = useState<{
    target: BuyerShipment | null;
    loading: boolean;
    data: TrackingResultView | null;
    notice: string;
  }>({ target: null, loading: false, data: null, notice: "" });
  const [modalTargets, setModalTargets] = useState<{
    invoice: InvoiceModalTarget | null;
    afOrder: BuyerOrder | null;
  }>({ invoice: null, afOrder: null });

  const { loading, error } = loadStatus;
  const {
    orders,
    shipments,
    payments,
    vouchers,
    quotes,
    appointments,
    afterSales,
    profiles,
    invoices,
    shopsById,
  } = datasets;
  const ordersError = queryErrors.orders;
  const { bucket: orderBucket, search: orderSearch, actionBusyId } = orderUi;

  const setError = useCallback((nextError: string) => {
    setLoadStatus((prev) => ({ ...prev, error: nextError }));
  }, []);
  const setOrderBucket = useCallback((bucket: BuyerOrderBucket) => {
    setOrderUi((prev) => ({ ...prev, bucket }));
  }, []);
  const setOrderSearch = useCallback((search: string) => {
    setOrderUi((prev) => ({ ...prev, search }));
  }, []);
  const setInvoiceModalTarget = useCallback(
    (invoice: InvoiceModalTarget | null) => {
      setModalTargets((prev) => ({ ...prev, invoice }));
    },
    [],
  );
  const setAfOrder = useCallback((afOrder: BuyerOrder | null) => {
    setModalTargets((prev) => ({ ...prev, afOrder }));
  }, []);

  useEffect(() => {
    setOrderUi((prev) => ({ ...prev, bucket: initialOrderBucket }));
  }, [initialOrderBucket]);

  const trackingGateRef = useRef(createLatestRequestGate());
  const actionGateRef = useRef(createKeyedActionGate());

  useEffect(() => {
    const trackingGate = trackingGateRef.current;
    const actionGate = actionGateRef.current;
    trackingGate.activate();
    actionGate.activate();
    return () => {
      trackingGate.dispose();
      actionGate.dispose();
    };
  }, []);

  const closeTrackingModal = useCallback(() => {
    trackingGateRef.current.invalidate();
    setTrackingModal({ target: null, loading: false, data: null, notice: "" });
  }, []);

  useEffect(() => {
    actionGateRef.current.resetSession();
    setOrderUi((prev) => ({ ...prev, actionBusyId: "" }));
  }, [userId]);

  useEffect(() => {
    closeTrackingModal();
    setModalTargets({ invoice: null, afOrder: null });
  }, [activeTab, userId, closeTrackingModal]);

  const loadAll = useCallback(async () => {
    const { epoch } = nextEpoch();
    setLoadStatus({ loading: true, error: "" });
    setPickupCodes({});
    try {
      const [
        ordRes,
        shipRes,
        payRes,
        vouRes,
        quoRes,
        aptRes,
        afRes,
        profRes,
        invRes,
      ] = await Promise.allSettled([
        storefrontApi.loadBuyerOrders(),
        storefrontApi.loadBuyerShipments(),
        storefrontApi.loadBuyerPayments(),
        storefrontApi.loadBuyerVouchers(),
        storefrontApi.loadBuyerQuotes(),
        storefrontApi.loadBuyerAppointments(),
        storefrontApi.loadBuyerAfterSales(),
        storefrontApi.loadInvoiceProfiles(),
        storefrontApi.loadBuyerInvoices(),
      ]);

      if (!isCurrent(epoch)) return;

      setDatasets((prev) => ({
        ...prev,
        orders: ordRes.status === "fulfilled" ? ordRes.value : prev.orders,
        shipments: shipRes.status === "fulfilled" ? shipRes.value : prev.shipments,
        payments: payRes.status === "fulfilled" ? payRes.value : prev.payments,
        vouchers: vouRes.status === "fulfilled" ? vouRes.value : prev.vouchers,
        quotes: quoRes.status === "fulfilled" ? quoRes.value : prev.quotes,
        appointments:
          aptRes.status === "fulfilled" ? aptRes.value : prev.appointments,
        afterSales: afRes.status === "fulfilled" ? afRes.value : prev.afterSales,
        profiles: profRes.status === "fulfilled" ? profRes.value : prev.profiles,
        invoices: invRes.status === "fulfilled" ? invRes.value : prev.invoices,
      }));

      setQueryErrors({
        orders:
          ordRes.status === "fulfilled"
            ? null
            : classifyQueryError(ordRes.reason, "采购订单加载失败，请稍后重试"),
        quotes:
          quoRes.status === "fulfilled"
            ? null
            : classifyQueryError(quoRes.reason, "清仓议价单加载失败，请稍后重试"),
        appointments:
          aptRes.status === "fulfilled"
            ? null
            : classifyQueryError(aptRes.reason, "预约看货记录加载失败，请稍后重试"),
        afterSales:
          afRes.status === "fulfilled"
            ? null
            : classifyQueryError(afRes.reason, "售后与退款单加载失败，请稍后重试"),
        profiles:
          profRes.status === "fulfilled"
            ? null
            : classifyQueryError(profRes.reason, "开票抬头加载失败，请稍后重试"),
        invoices:
          invRes.status === "fulfilled"
            ? null
            : classifyQueryError(invRes.reason, "开票记录加载失败，请稍后重试"),
      });

      const loadedOrders = ordRes.status === "fulfilled" ? ordRes.value : [];
      const loadedShipments =
        shipRes.status === "fulfilled" ? shipRes.value : [];
      const loadedQuotes = quoRes.status === "fulfilled" ? quoRes.value : [];
      const loadedApts = aptRes.status === "fulfilled" ? aptRes.value : [];
      const loadedAf = afRes.status === "fulfilled" ? afRes.value : [];

      const merchantIds = Array.from(
        new Set([
          ...loadedOrders.map((o) => o.merchantId),
          ...loadedQuotes.map((q) => q.merchantId),
          ...loadedApts.map((a) => a.merchantId),
          ...loadedAf.map((a) => a.merchantId),
        ]),
      ).filter(Boolean);

      if (merchantIds.length > 0) {
        const shopEntries = await Promise.allSettled(
          merchantIds.map(
            async (id) => [id, await storefrontApi.loadShop(id)] as const,
          ),
        );
        if (!isCurrent(epoch)) return;
        const map: Record<string, ShopDetail> = {};
        for (const entry of shopEntries) {
          if (entry.status === "fulfilled") {
            map[entry.value[0]] = entry.value[1];
          }
        }
        setDatasets((prev) => ({
          ...prev,
          shopsById: { ...prev.shopsById, ...map },
        }));
      }

      const lotIds = Array.from(
        new Set([
          ...loadedQuotes.map((q) => q.lotId),
          ...loadedApts.map((a) => a.lotId),
        ]),
      ).filter(Boolean);
      if (lotIds.length > 0) {
        await storefrontApi.ensureListingImages(lotIds);
        if (!isCurrent(epoch)) return;
      }

      const prefetchNowMs = Date.now();
      const readyPickupShipments = selectPrefetchablePickupShipments(
        loadedShipments,
        loadedOrders,
        prefetchNowMs,
      );
      if (readyPickupShipments.length > 0) {
        const codeEntries = await Promise.allSettled(
          readyPickupShipments.map(
            async (s) =>
              [s.id, await storefrontApi.loadPickupCode(s.id)] as const,
          ),
        );
        if (!isCurrent(epoch)) return;
        const codeMap: Record<string, string> = {};
        for (const entry of codeEntries) {
          if (entry.status === "fulfilled" && entry.value[1]) {
            codeMap[entry.value[0]] = entry.value[1];
          }
        }
        setPickupCodes(codeMap);
      } else {
        setPickupCodes({});
      }
    } catch (cause) {
      if (!isCurrent(epoch)) return;
      setLoadStatus((prev) => ({
        ...prev,
        error: translateStorefrontError(cause, "采购单据加载失败"),
      }));
    } finally {
      if (isCurrent(epoch)) {
        setLoadStatus((prev) => ({ ...prev, loading: false }));
      }
    }
  }, [isCurrent, nextEpoch]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const copyText = (value: string, label: string) => {
    void copyTextToClipboard(value).then((ok) => {
      onNotify(
        ok
          ? `${label}已复制到剪贴板`
          : "当前浏览器限制自动复制，请手动选中复制",
        ok ? "success" : "warning",
      );
    });
  };

  const paymentByOrderId = useMemo(
    () => buildPaymentByOrderMap(payments),
    [payments],
  );
  const latestVoucherByOrderId = useMemo(
    () => buildLatestVoucherByOrderMap(payments, vouchers),
    [payments, vouchers],
  );
  const bucketCounts = useMemo(
    () => computeOrderBucketCounts(orders, paymentByOrderId),
    [orders, paymentByOrderId],
  );

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    const sorted = [...orders].sort((a, b) =>
      String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")),
    );
    return sorted.filter((o) => {
      if (
        orderBucket !== "ALL" &&
        orderStatusInfo(o, paymentByOrderId.get(o.id)).bucket !== orderBucket
      ) {
        return false;
      }
      if (q) {
        const shopName = shopsById[o.merchantId]?.shopName ?? "";
        const lineTitles = o.lines.map((l) => l.title).join(" ");
        const docShort = shortDocNo(o.id).toLowerCase();
        const hay = `${o.id} ${docShort} ${shopName} ${lineTitles}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orders, orderBucket, orderSearch, paymentByOrderId, shopsById]);

  const ordersById = useMemo(() => {
    const map = new Map<string, BuyerOrder>();
    for (const order of orders) {
      map.set(order.id, order);
    }
    return map;
  }, [orders]);

  const invoicesByOrder = useMemo(() => {
    const map = new Map<string, InvoiceRequestItem>();
    for (const inv of invoices) {
      map.set(inv.orderId, inv);
    }
    return map;
  }, [invoices]);

  const runOrderAction = (
    lockKey: string,
    busyId: string,
    task: (epoch: number) => Promise<void>,
  ) =>
    actionGateRef.current.runExclusive(lockKey, task, (busy) => {
      setOrderUi((prev) => ({
        ...prev,
        actionBusyId: busy
          ? busyId
          : prev.actionBusyId === busyId
            ? ""
            : prev.actionBusyId,
      }));
    });

  const handleCancelOrder = (orderId: string) =>
    runOrderAction(`cancel:${orderId}`, orderId, async (epoch) => {
      try {
        await storefrontApi.cancelOrder(orderId);
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("订单已取消，预占库存已释放", "info");
        await loadAll();
        if (actionGateRef.current.isCurrent(epoch)) onDataChanged?.();
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) {
          onNotify(translateStorefrontError(cause, "取消订单失败"), "warning");
        }
      }
    });

  const handleConfirmReceive = (
    shipment: BuyerShipment,
    cumulative: Record<string, number>,
  ) =>
    runOrderAction(`receive:${shipment.id}`, shipment.id, async (epoch) => {
      try {
        await storefrontApi.receiveShipment(shipment.id, cumulative);
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("已登记本次签收", "success");
        await loadAll();
        if (actionGateRef.current.isCurrent(epoch)) onDataChanged?.();
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) {
          onNotify(translateStorefrontError(cause, "确认收货失败"), "warning");
        }
      }
    });

  const handleReorder = (order: BuyerOrder) =>
    runOrderAction(
      `reorder:${order.id}`,
      `reorder_${order.id}`,
      async (epoch) => {
        try {
          await onReorder(
            order.lines.map((l) => ({
              listingId: l.listingId,
              quantity: l.quantity,
            })),
          );
        } catch (cause) {
          if (actionGateRef.current.isCurrent(epoch)) {
            onNotify(translateStorefrontError(cause, "再次加购失败"), "warning");
          }
        }
      },
    );

  const openTrackingModal = async (shipment: BuyerShipment) => {
    const seq = trackingGateRef.current.begin();
    setTrackingModal({
      target: shipment,
      loading: true,
      data: null,
      notice: "",
    });
    try {
      const result = await storefrontApi.loadTracking(shipment.id);
      if (!trackingGateRef.current.isCurrent(seq)) return;
      setTrackingModal((prev) => ({ ...prev, data: result }));
    } catch (cause) {
      if (!trackingGateRef.current.isCurrent(seq)) return;
      const notice = translateStorefrontError(
        cause,
        "包裹已由承运商揽收发出，可凭上方运单号查询实时物流动态",
      );
      setTrackingModal((prev) => ({ ...prev, notice }));
    } finally {
      if (trackingGateRef.current.isCurrent(seq)) {
        setTrackingModal((prev) => ({ ...prev, loading: false }));
      }
    }
  };

  const pendingPayCount = bucketCounts.PENDING_PAY;
  const pendingReceiveCount = bucketCounts.PENDING_RECEIVE;
  const exceptionCount = bucketCounts.EXCEPTION;

  useEffect(() => {
    setQuoteNowMs(Date.now());
  }, [quotes, shipments]);

  useEffect(() => {
    const delay = nextExpiryDelayMs(
      [
        ...quotes.flatMap((q) => {
          const v = resolveQuoteValidity(q, quoteNowMs);
          return v.actionable ? [q.expiresAt, q._lot?.expiresAt] : [];
        }),
        ...shipments
          .filter((s) => isActivePickupCodeCandidate(s, quoteNowMs))
          .map((s) => s.pickupExpiresAt),
      ],
      quoteNowMs,
    );
    if (delay === null) return;
    const timer = window.setTimeout(() => setQuoteNowMs(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [quotes, shipments, quoteNowMs]);

  const issuedQuoteCount = quotes.filter((q) => {
    const v = resolveQuoteValidity(q, quoteNowMs);
    return v.actionable && v.effectiveState === "ISSUED";
  }).length;
  const acceptedAptCount = appointments.filter(
    (a) => a.state === "ACCEPTED",
  ).length;
  const tabInstanceKey = userId ?? "buyer-center";

  return (
    <div className="sf-buyer-center sf-container">
      <div className="sf-subpage-nav">
        <button
          type="button"
          className="sf-back-btn"
          onClick={onBackToMarket}
        >
          <SfIcon name="chevronLeft" size={18} />
          返回采购商城
        </button>
        <button
          type="button"
          className="sf-btn sf-btn-ghost sf-btn-sm"
          onClick={() => void loadAll()}
        >
          <SfIcon name="refresh" size={15} />
          刷新状态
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
            <span>议价与看货</span>
            {issuedQuoteCount + acceptedAptCount > 0 && (
              <em>{issuedQuoteCount + acceptedAptCount}</em>
            )}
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
            <span>我的发票</span>
          </button>
          <button
            type="button"
            className={activeTab === "addresses" ? "is-active" : ""}
            onClick={() => onTabChange("addresses")}
          >
            <SfIcon name="location" size={17} />
            <span>收货地址</span>
          </button>
        </aside>

        <div className="sf-center-main">
          {error && <div className="sf-inline-alert">{error}</div>}

          {loading && (
            <div className="sf-state-box">
              <div className="sf-spinner" />
              <p>正在同步订单与单据…</p>
            </div>
          )}
          <div hidden={loading}>
          {activeTab === "orders" ? (
            <section className="sf-center-panel">
              <div className="sf-order-toolbar">
                <div className="sf-order-filter-tabs" role="tablist">
                  {(
                    [
                      ["ALL", "全部订单", orders.length],
                      ["PENDING_PAY", "待付款", pendingPayCount],
                      [
                        "PENDING_SHIP",
                        "待发货",
                        orders.filter(
                          (o) =>
                            orderStatusInfo(o, paymentByOrderId.get(o.id)).bucket ===
                            "PENDING_SHIP",
                        ).length,
                      ],
                      ["PENDING_RECEIVE", "待收货·待自提", pendingReceiveCount],
                      ...(exceptionCount > 0 || orderBucket === "EXCEPTION"
                        ? ([["EXCEPTION", "异常/核实中", exceptionCount]] as const)
                        : []),
                      [
                        "DONE",
                        "已完成",
                        orders.filter(
                          (o) =>
                            orderStatusInfo(o, paymentByOrderId.get(o.id)).bucket ===
                            "DONE",
                        ).length,
                      ],
                    ] as ReadonlyArray<readonly [BuyerOrderBucket, string, number]>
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

                <div className="sf-order-search-box">
                  <SfIcon name="search" size={15} />
                  <input
                    type="text"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="搜商品名称 / 订单号 / 店铺…"
                    aria-label="搜索采购订单"
                  />
                  {orderSearch && (
                    <button
                      type="button"
                      className="sf-search-clear"
                      onClick={() => setOrderSearch("")}
                      aria-label="清空订单搜索"
                    >
                      <SfIcon name="close" size={13} />
                    </button>
                  )}
                </div>
              </div>

              {ordersError && (
                <QueryErrorBanner
                  error={ordersError}
                  title="采购订单加载失败"
                  onRetry={() => void loadAll()}
                />
              )}

              {ordersError && filteredOrders.length === 0 ? null : filteredOrders.length === 0 ? (
                <div className="sf-state-box">
                  <h3>
                    {orderSearch.trim()
                      ? "没有匹配的采购订单"
                      : "当前状态下暂无采购订单"}
                  </h3>
                  <p>
                    {orderSearch.trim()
                      ? "请尝试更换关键词或切换到“全部订单”"
                      : "前往源头大市场选购批发好货或企业清仓设备"}
                  </p>
                  {orderSearch.trim() ? (
                    <button
                      type="button"
                      className="sf-btn sf-btn-outline"
                      onClick={() => {
                        setOrderSearch("");
                        setOrderBucket("ALL");
                      }}
                    >
                      清空订单筛选
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="sf-btn sf-btn-primary"
                      onClick={onBackToMarket}
                    >
                      前往采购商城
                    </button>
                  )}
                </div>
              ) : (
                <div className="sf-order-list">
                  {filteredOrders.map((order) => {
                    const orderPayment = paymentByOrderId.get(order.id);
                    const status = orderStatusInfo(order, orderPayment);
                    const shop = shopsById[order.merchantId];
                    const shopName = shop?.shopName || "认证源头商家";
                    const isSelfOperated =
                      (order.sellerType || shop?.sellerType) === "SELF_OPERATED";
                    const orderShipments = shipments.filter(
                      (s) => s.orderId === order.id,
                    );
                    const isPickup = order.delivery?.method === "PICKUP";
                    const existingInv = invoicesByOrder.get(order.id);
                    const invStatus = existingInv
                      ? invoiceStateLabelOf(existingInv.state)
                      : null;
                    const refundedCents = orderRefundedCents(order);
                    const heldRefundCents = orderHeldRefundCents(order);
                    const netPaidCents = Math.max(
                      0,
                      order.totalCents - refundedCents,
                    );
                    const canResubmitRedFlushed =
                      existingInv?.state === "RED_FLUSHED" && !existingInv.redAmountVerificationRequired &&
                      netPaidCents > 0 &&
                      heldRefundCents === 0;
                    const redFlushedBadgeLabel = existingInv?.redAmountVerificationRequired ? "红冲金额待核" :
                      existingInv?.state === "RED_FLUSHED"
                        ? canResubmitRedFlushed
                          ? "已红冲 · 可重开"
                          : netPaidCents > 0 && heldRefundCents > 0
                            ? "已红冲 · 售后完结后可重开"
                            : "已红冲"
                        : null;
                    const highlighted = highlightOrderId === order.id;
                    const latestVoucher = latestVoucherByOrderId.get(order.id);
                    const voucherPending =
                      (order.state === "PENDING_PAYMENT" ||
                        order.state === "CLOSING") &&
                      order.paymentState === "UNPAID" &&
                      latestVoucher?.state === "SUBMITTED";
                    const voucherRejected =
                      order.paymentState !== "PAID" &&
                      order.state === "PENDING_PAYMENT" &&
                      latestVoucher?.state === "REJECTED";
                    const voucherRejectReason = voucherRejected
                      ? (latestVoucher?.bankReference ?? "")
                          .replace(/^REJECT:\s*/i, "")
                          .trim() || "请核实转账流水后重新上传清晰回单"
                      : "";

                    const stepLabels = [
                      "提交订单",
                      "付款确认",
                      isPickup ? "门店备货" : "商家发货",
                      "签收完结",
                    ];
                    const existingIssuedEvidenceId =
                      existingInv?.state === "ISSUED"
                        ? existingInv.evidenceId
                        : undefined;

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
                              订单号 <b>{shortDocNo(order.id)}</b>
                              <button
                                type="button"
                                className="sf-copy-mini"
                                onClick={() => copyText(order.id, "订单编号")}
                                title="复制完整订单编号"
                              >
                                <SfIcon name="copy" size={12} />
                                复制
                              </button>
                            </span>
                            <span className="sf-order-time">
                              {formatDateTime(order.createdAt)}
                            </span>
                          </div>
                          <div className="sf-order-head-badges">
                            {voucherPending && (
                              <span className="sf-order-status sf-tone-blue">
                                水单审核中
                              </span>
                            )}
                            {voucherRejected && (
                              <span className="sf-order-status sf-tone-red">
                                水单已驳回
                              </span>
                            )}
                            {status.secondaryBadge && (
                              <span
                                className={`sf-order-status sf-tone-${status.secondaryBadge.tone}`}
                              >
                                {status.secondaryBadge.label}
                              </span>
                            )}
                            <span
                              className={`sf-order-status sf-tone-${status.tone}`}
                            >
                              {status.label}
                            </span>
                          </div>
                        </div>

                        {voucherRejected && (
                          <div className="sf-inline-alert sf-order-exception-banner">
                            水单已驳回：{voucherRejectReason}（请点击下方「重新上传水单」重新提交）
                          </div>
                        )}

                        {status.paymentNotice && (
                          <div
                            className={`sf-order-exception-banner ${
                              status.paymentNotice.tone === "alert"
                                ? "sf-inline-alert"
                                : status.paymentNotice.tone === "success"
                                  ? "sf-inline-success"
                                  : "sf-inline-notice"
                            }`}
                          >
                            {status.paymentNotice.text}
                          </div>
                        )}

                        {status.showStepper && (
                            <div
                              className="sf-order-stepper"
                              aria-label="订单进度"
                            >
                              {stepLabels.map((lbl, idx) => {
                                const done = idx < status.stepIndex || order.state === "COMPLETED";
                                const current =
                                  idx === status.stepIndex &&
                                  order.state !== "COMPLETED";
                                return (
                                  <div
                                    key={lbl}
                                    className={`sf-order-step-item ${done ? "is-done" : ""} ${current ? "is-current" : ""}`}
                                  >
                                    <span className="sf-order-step-dot">
                                      {done ? "✓" : idx + 1}
                                    </span>
                                    <span className="sf-order-step-label">
                                      {lbl}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}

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
                                    onClick={() =>
                                      onOpenProductById(line.listingId)
                                    }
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
                            {status.isPaymentException && (
                              <small>
                                已实收 ¥{formatYuan(status.capturedAmountCents)}
                              </small>
                            )}
                            {status.isRefundedException && (
                              <small>
                                已退回 ¥{formatYuan(status.refundedAmountCents)}
                              </small>
                            )}
                            <span className="sf-delivery-chip">
                              {isPickup ? "门店自提" : "快递寄送"}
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
                              收货人：{order.delivery?.receiver}（
                              {order.delivery?.phone}） ·{" "}
                              {order.delivery?.address}
                            </span>
                          )}
                        </div>

                        {orderShipments.map((sh) => {
                          const code = pickupCodes[sh.id];
                          const pickupExpired = isPickupShipmentExpired(
                            sh,
                            quoteNowMs,
                          );
                          const receipt = receiptQuantities(order, orderShipments, sh);
                          const pickupQty = heldRefundCents > 0 ? 0 : Object.entries(receipt.cumulative)
                            .reduce((sum, [line, qty]) => sum + qty - (sh.received?.[line] ?? 0), 0);
                          return (
                            <div key={sh.id} className="sf-shipment-strip">
                              {sh.method === "PICKUP" && sh.state === "READY" ? (
                                <div
                                  className={`sf-pickup-code-card${pickupExpired ? " sf-pickup-code-card-expired" : ""}`}
                                >
                                  <div className="sf-pickup-code-left">
                                    <span
                                      className={`sf-pickup-code-badge${pickupExpired ? " sf-pickup-code-badge-expired" : ""}`}
                                    >
                                      {pickupExpired
                                        ? "自提已过期"
                                        : code && pickupQty > 0
                                          ? `本次可提 ${pickupQty} 件`
                                          : pickupQty > 0
                                            ? "取码核实本次可提数量"
                                            : "当前暂无可提数量"}
                                    </span>
                                    <p>
                                      提货点：
                                      {sh.pickupLocation ||
                                        order.delivery?.pickupPointName ||
                                        order.delivery?.address}
                                    </p>
                                    {!pickupExpired && receipt.blocked.length > 0 && (
                                      <small>其余待核实件数暂不可提</small>
                                    )}
                                    {sh.pickupExpiresAt && (
                                      <small>
                                        {pickupExpired
                                          ? `原提货截止 ${formatDateTime(sh.pickupExpiresAt)} 已过，请联系商家延期后再到店核销`
                                          : `请在 ${formatDateTime(sh.pickupExpiresAt)} 前到店核销`}
                                      </small>
                                    )}
                                  </div>
                                  <div className="sf-pickup-code-right">
                                    <span className="sf-pickup-code-label">
                                      8位自提核销码
                                    </span>
                                    {pickupExpired ? (
                                      <span className="sf-pickup-expired-note">
                                        提货码已失效
                                      </span>
                                    ) : pickupQty === 0 ? null : code ? (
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
                                            .catch((cause) => setError(translateStorefrontError(cause, "读取提货码失败")))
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
                                    <b>
                                      {shipmentStatusLabelOf(
                                        sh.method,
                                        sh.state,
                                      )}
                                    </b>
                                    {sh.method === "SHIP" && sh.trackingNo && (
                                      <span>
                                        {" "}
                                        · {sh.carrier} {sh.trackingNo}
                                      </span>
                                    )}
                                  </div>
                                  <div className="sf-ship-row-actions">
                                    {sh.method === "SHIP" && (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-outline sf-btn-sm"
                                        onClick={() =>
                                          void openTrackingModal(sh)
                                        }
                                      >
                                        物流轨迹
                                      </button>
                                    )}
                                    {receipt.blocked.length > 0 && <small>部分商品的历史退款正在核实包裹归属</small>}
                                    {sh.method === "SHIP" && Object.keys(receipt.cumulative).length > 0 && (
                                      <InlinePopconfirm
                                        prompt={receipt.blocked.length ? "仅确认无争议商品已验收？" : "确认已验收无误？"}
                                        disabled={actionBusyId === sh.id}
                                        triggerClassName="sf-btn sf-btn-primary sf-btn-sm"
                                        onConfirm={() =>
                                          void handleConfirmReceive(sh, receipt.cumulative)
                                        }
                                      >
                                        {actionBusyId === sh.id
                                          ? "确认中…"
                                          : "确认收货"}
                                      </InlinePopconfirm>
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
                              <span>待门店备货，完成后显示提货码</span>
                            </div>
                          )}

                        <div className="sf-order-card-foot">
                          <div className="sf-order-foot-left">
                            {existingInv && invStatus && (
                              <span
                                className={`sf-inv-status-pill sf-tone-${canResubmitRedFlushed ? "orange" : invStatus.tone}`}
                              >
                                <SfIcon name="invoice" size={13} />
                                {redFlushedBadgeLabel ?? invStatus.label}
                                {existingInv.invoiceNo
                                  ? ` · ${existingInv.state === "RED_FLUSHED" ? "原票号" : "发票号"} ${existingInv.invoiceNo}`
                                  : ""}
                              </span>
                            )}
                          </div>

                          <div className="sf-order-foot-actions">
                            {order.scene === "WHOLESALE" && (
                              <button
                                type="button"
                                className="sf-btn sf-btn-outline sf-btn-sm"
                                disabled={actionBusyId === `reorder_${order.id}`}
                                onClick={() => void handleReorder(order)}
                              >
                                <SfIcon name="cart" size={14} />
                                {actionBusyId === `reorder_${order.id}`
                                  ? "正在加购…"
                                  : "再次采购"}
                              </button>
                            )}

                            {order.state === "PENDING_PAYMENT" &&
                              order.paymentState !== "PAID" && (
                                <>
                                  <InlinePopconfirm
                                    prompt="确认取消？"
                                    disabled={actionBusyId === order.id}
                                    triggerClassName="sf-btn sf-btn-ghost sf-btn-sm"
                                    onConfirm={() =>
                                      void handleCancelOrder(order.id)
                                    }
                                  >
                                    取消订单
                                  </InlinePopconfirm>
                                  <button
                                    type="button"
                                    className="sf-btn sf-btn-primary sf-btn-sm"
                                    onClick={() => onPayOrder(order)}
                                  >
                                    {voucherRejected
                                      ? "重新上传水单"
                                      : voucherPending
                                        ? "查看收银台"
                                        : "立即付款"}
                                  </button>
                                </>
                              )}

                            {order.paymentState === "PAID" &&
                              order.state !== "CANCELLED" &&
                              order.state !== "CLOSED" && (
                                <>
                                  {isSelfOperated &&
                                    (existingIssuedEvidenceId && existingInv ? (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-outline sf-btn-sm"
                                        onClick={() =>
                                          void storefrontApi.downloadEvidenceFile(
                                            existingIssuedEvidenceId,
                                            `电子发票-${existingInv.invoiceNo || shortDocNo(order.id)}.pdf`,
                                          )
                                        }
                                      >
                                        下载电子发票
                                      </button>
                                    ) : canResubmitRedFlushed ? (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-outline sf-btn-sm"
                                        onClick={() =>
                                          setInvoiceModalTarget({
                                            order,
                                            existingInvoice: existingInv,
                                          })
                                        }
                                      >
                                        重新开票
                                      </button>
                                    ) : !existingInv ||
                                      existingInv.state === "REJECTED" ? (
                                      <button
                                        type="button"
                                        className="sf-btn sf-btn-outline sf-btn-sm"
                                        onClick={() =>
                                          setInvoiceModalTarget({
                                            order,
                                            existingInvoice:
                                              existingInv ?? null,
                                          })
                                        }
                                      >
                                        {existingInv?.state === "REJECTED"
                                          ? "重新申请开票"
                                          : "申请开票"}
                                      </button>
                                    ) : null)}

                                  <button
                                    type="button"
                                    className="sf-btn sf-btn-ghost sf-btn-sm"
                                    onClick={() => setAfOrder(order)}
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
            <BuyerInquiriesTab
              key={tabInstanceKey}
              actionGateRef={actionGateRef}
              initialInquirySubTab={initialInquirySubTab}
              quotes={quotes}
              appointments={appointments}
              shopsById={shopsById}
              quoteNowMs={quoteNowMs}
              quotesError={queryErrors.quotes}
              appointmentsError={queryErrors.appointments}
              onSyncQuoteNow={() => setQuoteNowMs(Date.now())}
              onReload={loadAll}
              onBackToMarket={onBackToMarket}
              onOpenProductById={onOpenProductById}
              onCheckoutWithQuote={onCheckoutWithQuote}
              onDataChanged={onDataChanged}
              onNotify={onNotify}
            />
          ) : activeTab === "aftersales" ? (
            <BuyerAfterSalesTab
              key={tabInstanceKey}
              actionGateRef={actionGateRef}
              afterSales={afterSales}
              shopsById={shopsById}
              afterSalesError={queryErrors.afterSales}
              onReload={loadAll}
              onNotify={onNotify}
            />
          ) : activeTab === "addresses" ? (
            <BuyerAddressBookPanel
              userId={userId}
              orders={orders}
              onNotify={onNotify}
            />
          ) : (
            <BuyerInvoicesTab
              key={tabInstanceKey}
              actionGateRef={actionGateRef}
              profiles={profiles}
              invoices={invoices}
              ordersById={ordersById}
              invoicesError={queryErrors.invoices}
              profilesError={queryErrors.profiles}
              onOpenInvoiceModal={setInvoiceModalTarget}
              onReload={loadAll}
              onNotify={onNotify}
            />
          )}
          </div>
        </div>
      </div>

      <TrackingDetailModal
        shipment={trackingModal.target}
        loading={trackingModal.loading}
        data={trackingModal.data}
        notice={trackingModal.notice}
        onCopy={copyText}
        onClose={closeTrackingModal}
      />

      <InvoiceRequestModal
        order={modalTargets.invoice?.order ?? null}
        existingInvoice={modalTargets.invoice?.existingInvoice ?? null}
        profiles={profiles}
        onClose={() => setInvoiceModalTarget(null)}
        onSubmitted={loadAll}
        onNotify={onNotify}
      />

      <AfterSalesOpenModal
        order={modalTargets.afOrder}
        shipments={shipments}
        onClose={() => setAfOrder(null)}
        onSubmitted={async () => {
          onTabChange("aftersales");
          await loadAll();
        }}
        onNotify={onNotify}
      />
    </div>
  );
}
