import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, RefreshCw, ShieldCheck, X } from "lucide-react";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import { useExpiryClock } from "../../hooks/useExpiryClock";
import { queryKeys } from "../../queries/queryKeys";
import { useStorefrontBuyerCenterQuery } from "../../queries/storefrontQueries";
import { copyTextToClipboard } from "../../utils/clipboard";
import { AfterSalesOpenModal } from "./AfterSalesOpenModal";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "./app/storefrontCatalogRules";
import { BuyerAddressBookPanel } from "./BuyerAddressBookPanel";
import { BuyerAfterSalesTab } from "./buyer-center/BuyerAfterSalesTab";
import { BuyerCenterNav } from "./buyer-center/BuyerCenterNav";
import { createKeyedActionGate } from "./buyer-center/buyerCenterGuards";
import {
  INITIAL_QUERY_ERRORS,
  buildLatestVoucherByOrderMap,
  buildPaymentByOrderMap,
  computeOrderBucketCounts,
  summarizeBuyerInquiryStats,
  type InvoiceModalTarget,
} from "./buyer-center/buyerCenterModels";
import { BuyerFrequentItemsTab } from "./buyer-center/BuyerFrequentItemsTab";
import { BuyerInquiriesTab } from "./buyer-center/BuyerInquiriesTab";
import { BuyerInvoicesTab } from "./buyer-center/BuyerInvoicesTab";
import { BuyerOrdersTab } from "./buyer-center/BuyerOrdersTab";
import { BuyerSecurityModal } from "./buyer-center/BuyerSecurityModal";
import {
  InvoiceRequestModal,
  TrackingDetailModal,
} from "./BuyerCenterModals";
import {
  SF_ALERT_ERROR,
  SF_BTN_GHOST_SM,
  SF_BTN_OUTLINE_SM,
  SF_CONTAINER,
  SF_SPINNER,
  SF_STATE_BOX,
} from "./StorefrontPrimitives";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { buildBuyerOrderHash } from "./storefrontRouting";
import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerOrder,
  BuyerOrderBucket,
  BuyerShipment,
  CheckoutSelection,
  TrackingResultView,
} from "./storefrontTypes";

export function BuyerCenterView({
  userId,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  activeTab,
  initialOrderBucket = "ALL",
  initialInquirySubTab = "quotes",
  highlightOrderId,
  onTabChange,
  onOpenOrder,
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
  capabilities?: StorefrontCapabilities;
  activeTab: BuyerCenterTab;
  initialOrderBucket?: BuyerOrderBucket;
  initialInquirySubTab?: BuyerInquirySubTab;
  highlightOrderId?: string;
  onTabChange: (next: BuyerCenterTab) => void;
  onOpenOrder?: (orderId: string) => void;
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
  const queryClient = useAppQueryClient();
  const tabInstanceKey = userId ?? "buyer-center";
  const buyerCenterQuery = useStorefrontBuyerCenterQuery(tabInstanceKey);

  const [actionError, setActionError] = useState("");
  const [localHighlightOrderId, setLocalHighlightOrderId] = useState("");
  const [localPickupCodes, setLocalPickupCodes] = useState<
    Record<string, string>
  >({});
  const [trackingTarget, setTrackingTarget] = useState<BuyerShipment | null>(
    null,
  );
  const [modalTargets, setModalTargets] = useState<{
    invoice: InvoiceModalTarget | null;
    afOrder: BuyerOrder | null;
  }>({ invoice: null, afOrder: null });
  const [securityModalOpen, setSecurityModalOpen] = useState(false);

  const snapshot = buyerCenterQuery.data;
  const orders = useMemo(() => snapshot?.orders ?? [], [snapshot?.orders]);
  const shipments = useMemo(
    () => snapshot?.shipments ?? [],
    [snapshot?.shipments],
  );
  const payments = useMemo(
    () => snapshot?.payments ?? [],
    [snapshot?.payments],
  );
  const vouchers = useMemo(
    () => snapshot?.vouchers ?? [],
    [snapshot?.vouchers],
  );
  const quotes = useMemo(() => snapshot?.quotes ?? [], [snapshot?.quotes]);
  const appointments = useMemo(
    () => snapshot?.appointments ?? [],
    [snapshot?.appointments],
  );
  const afterSales = useMemo(
    () => snapshot?.afterSales ?? [],
    [snapshot?.afterSales],
  );
  const profiles = useMemo(
    () => snapshot?.profiles ?? [],
    [snapshot?.profiles],
  );
  const invoices = useMemo(
    () => snapshot?.invoices ?? [],
    [snapshot?.invoices],
  );
  const shopsById = useMemo(
    () => snapshot?.shopsById ?? {},
    [snapshot?.shopsById],
  );
  const listingImages = useMemo(
    () => snapshot?.listingImages ?? {},
    [snapshot?.listingImages],
  );
  const listingMeta = useMemo(
    () => snapshot?.listingMeta ?? {},
    [snapshot?.listingMeta],
  );
  const queryErrors = snapshot?.errors ?? INITIAL_QUERY_ERRORS;

  const pickupCodes = useMemo(
    () => ({ ...(snapshot?.pickupCodes ?? {}), ...localPickupCodes }),
    [localPickupCodes, snapshot?.pickupCodes],
  );

  const loading = buyerCenterQuery.isPending;
  const topError =
    actionError ||
    (buyerCenterQuery.error
      ? translateStorefrontError(buyerCenterQuery.error, "采购单据加载失败")
      : "");

  const trackingQuery = useQuery<TrackingResultView>(
    {
      queryKey: queryKeys.buyer.resource(userId ?? null, "shipment-tracking", {
        shipmentId: trackingTarget?.id ?? "",
      }),
      enabled: Boolean(trackingTarget?.id),
      queryFn: () => storefrontApi.loadTracking(trackingTarget?.id ?? ""),
      retry: false,
    },
    queryClient,
  );

  const trackingNotice = trackingQuery.error
    ? translateStorefrontError(
        trackingQuery.error,
        "包裹已由承运商揽收发出，可凭上方运单号查询实时物流动态",
      )
    : "";

  const setInvoiceModalTarget = useCallback(
    (invoice: InvoiceModalTarget | null) => {
      setModalTargets((prev) => ({ ...prev, invoice }));
    },
    [],
  );
  const setAfOrder = useCallback((afOrder: BuyerOrder | null) => {
    setModalTargets((prev) => ({ ...prev, afOrder }));
  }, []);
  const handlePickupCodeLoaded = useCallback(
    (shipmentId: string, code: string) => {
      setLocalPickupCodes((prev) => ({ ...prev, [shipmentId]: code }));
    },
    [],
  );
  const handlePickupCodeError = useCallback(
    (message: string) => {
      onNotify(message, "warning");
    },
    [onNotify],
  );

  const actionGateRef = useRef(createKeyedActionGate());

  useEffect(() => {
    const actionGate = actionGateRef.current;
    actionGate.activate();
    return () => {
      actionGate.dispose();
    };
  }, []);

  useEffect(() => {
    actionGateRef.current.resetSession();
    setLocalPickupCodes({});
    setActionError("");
    setSecurityModalOpen(false);
  }, [userId]);

  const closeTrackingModal = useCallback(() => {
    setTrackingTarget(null);
  }, []);

  useEffect(() => {
    closeTrackingModal();
    setModalTargets({ invoice: null, afOrder: null });
    setActionError("");
    if (activeTab !== "orders") {
      setLocalHighlightOrderId("");
    }
  }, [activeTab, userId, closeTrackingModal]);

  const effectiveHighlightOrderId =
    highlightOrderId?.trim() || localHighlightOrderId;

  const handleOpenOrder = useCallback(
    (orderId: string) => {
      const cleanId = orderId.trim();
      if (!cleanId) return;
      if (onOpenOrder) {
        onOpenOrder(cleanId);
        return;
      }
      setLocalHighlightOrderId(cleanId);
      onTabChange("orders");
      if (typeof window !== "undefined") {
        window.location.hash = buildBuyerOrderHash(cleanId);
      }
    },
    [onOpenOrder, onTabChange],
  );

  const loadAll = useCallback(async () => {
    setActionError("");
    await buyerCenterQuery.refetch();
  }, [buyerCenterQuery]);

  const copyText = useCallback(
    (value: string, label: string) => {
      void copyTextToClipboard(value).then((ok) => {
        onNotify(
          ok
            ? `${label}已复制到剪贴板`
            : "当前浏览器限制自动复制，请手动选中复制",
          ok ? "success" : "warning",
        );
      });
    },
    [onNotify],
  );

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
  const ordersById = useMemo(
    () => new Map(orders.map((order) => [order.id, order])),
    [orders],
  );
  const invoicesByOrder = useMemo(
    () => new Map(invoices.map((inv) => [inv.orderId, inv])),
    [invoices],
  );

  const expiryTimestamps = useMemo(() => {
    const timestamps: Array<string | null | undefined> = [];
    for (const q of quotes) {
      if (
        q.state === "REQUESTED" ||
        q.state === "ISSUED" ||
        q.state === "ACCEPTED"
      ) {
        timestamps.push(q.expiresAt, q._lot?.expiresAt);
      }
    }
    for (const s of shipments) {
      if (s.method === "PICKUP" && s.state === "READY") {
        timestamps.push(s.pickupExpiresAt);
      }
    }
    for (const apt of appointments as ReadonlyArray<
      (typeof appointments)[number] & {
        _lot?: { expiresAt?: string | null } | null;
      }
    >) {
      const st = String(apt.state ?? "REQUESTED").trim().toUpperCase();
      if (st === "REQUESTED" || st === "ACCEPTED" || st === "CONFIRMED") {
        timestamps.push(apt.requestedAt, apt._lot?.expiresAt);
      }
    }
    for (const order of orders) {
      if (
        order.paymentState !== "PAID" &&
        order.state !== "CLOSED" &&
        order.state !== "COMPLETED"
      ) {
        timestamps.push(order.expiresAt);
      }
    }
    return timestamps;
  }, [appointments, orders, quotes, shipments]);

  const [quoteNowMs, refreshQuoteNow] = useExpiryClock(expiryTimestamps);

  const { activeInquiries: pendingInquiriesCount } = summarizeBuyerInquiryStats(
    quotes,
    appointments,
    quoteNowMs,
  );
  const hasHistoricalInquiries = quotes.length > 0 || appointments.length > 0;
  const readyForCurrentUser = Boolean(!loading && buyerCenterQuery.isSuccess);

  useEffect(() => {
    if (
      !capabilities.clearanceEnabled &&
      readyForCurrentUser &&
      activeTab === "quotes" &&
      !hasHistoricalInquiries
    ) {
      onTabChange("orders");
    }
  }, [
    activeTab,
    capabilities.clearanceEnabled,
    hasHistoricalInquiries,
    onTabChange,
    readyForCurrentUser,
  ]);

  const handleSecurityCompleted = useCallback(() => {
    onDataChanged?.();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("yifulu-buyer-identity-updated"));
    }
  }, [onDataChanged]);

  return (
    <div className={`${SF_CONTAINER} space-y-4 pt-3 pb-10`}>
      <div
        className="sticky z-20 flex items-center justify-between gap-3 rounded-xl border border-line bg-surface/95 px-4 py-2.5 backdrop-blur-xs"
        style={{ top: "var(--sf-header-height, 0px)" }}
      >
        <button
          type="button"
          className="inline-flex items-center gap-1 text-console font-semibold text-ink-storefront hover:text-brand-storefront"
          onClick={onBackToMarket}
        >
          <ChevronLeft size={18} />
          返回采购商城
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={SF_BTN_OUTLINE_SM}
            onClick={() => setSecurityModalOpen(true)}
          >
            <ShieldCheck size={14} />
            账号安全
          </button>
          <button
            type="button"
            className={SF_BTN_GHOST_SM}
            disabled={buyerCenterQuery.isFetching}
            onClick={() => void loadAll()}
          >
            <RefreshCw
              size={14}
              className={buyerCenterQuery.isFetching ? "animate-spin" : ""}
            />
            刷新状态
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        <BuyerCenterNav
          activeTab={activeTab}
          clearanceEnabled={
            capabilities.clearanceEnabled || hasHistoricalInquiries
          }
          pendingOrdersCount={
            bucketCounts.PENDING_PAY +
            bucketCounts.PENDING_RECEIVE +
            bucketCounts.PENDING_PICKUP +
            bucketCounts.EXCEPTION
          }
          pendingInquiriesCount={pendingInquiriesCount}
          onTabChange={onTabChange}
        />

        <div className="min-w-0 space-y-4">
          {topError && (
            <div
              className={`${SF_ALERT_ERROR} flex items-center justify-between gap-2`}
              role="alert"
            >
              <span>{topError}</span>
              {actionError && (
                <button
                  type="button"
                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-status-danger/80 hover:bg-red-200/50 hover:text-status-danger"
                  onClick={() => setActionError("")}
                  aria-label="关闭错误提示"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          )}

          {loading && (
            <div className={SF_STATE_BOX}>
              <div className={SF_SPINNER} />
              <p className="text-console text-ink-muted">
                正在同步订单与单据…
              </p>
            </div>
          )}

          <div hidden={loading}>
            {activeTab === "orders" ? (
              <BuyerOrdersTab
                key={tabInstanceKey}
                actionGateRef={actionGateRef}
                capabilities={capabilities}
                initialOrderBucket={initialOrderBucket}
                orders={orders}
                shipments={shipments}
                shopsById={shopsById}
                paymentByOrderId={paymentByOrderId}
                latestVoucherByOrderId={latestVoucherByOrderId}
                invoicesByOrder={invoicesByOrder}
                bucketCounts={bucketCounts}
                highlightOrderId={effectiveHighlightOrderId}
                pickupCodes={pickupCodes}
                quoteNowMs={quoteNowMs}
                ordersError={queryErrors.orders}
                shipmentsError={snapshot?.errors.shipments ?? null}
                paymentsError={snapshot?.errors.payments ?? null}
                vouchersError={snapshot?.errors.vouchers ?? null}
                onReload={loadAll}
                onBackToMarket={onBackToMarket}
                onOpenShop={onOpenShop}
                onOpenProductById={onOpenProductById}
                onCopyText={copyText}
                onPickupCodeLoaded={handlePickupCodeLoaded}
                onPickupCodeError={handlePickupCodeError}
                onOpenTracking={setTrackingTarget}
                onPayOrder={onPayOrder}
                onReorder={onReorder}
                onOpenInvoiceModal={setInvoiceModalTarget}
                onOpenAfterSales={setAfOrder}
                onDataChanged={onDataChanged}
                onNotify={onNotify}
              />
            ) : activeTab === "frequent" ? (
              <BuyerFrequentItemsTab
                userId={userId}
                capabilities={capabilities}
                onOpenProductById={onOpenProductById}
                onOpenShop={onOpenShop}
                onReorder={onReorder}
                onNotify={onNotify}
              />
            ) : activeTab === "quotes" ? (
              <BuyerInquiriesTab
                key={tabInstanceKey}
                actionGateRef={actionGateRef}
                clearanceEnabled={capabilities.clearanceEnabled}
                initialInquirySubTab={initialInquirySubTab}
                quotes={quotes}
                appointments={appointments}
                shopsById={shopsById}
                listingImages={listingImages}
                listingMeta={listingMeta}
                quoteNowMs={quoteNowMs}
                quotesError={queryErrors.quotes}
                appointmentsError={queryErrors.appointments}
                onSyncQuoteNow={refreshQuoteNow}
                onReload={loadAll}
                onBackToMarket={onBackToMarket}
                onOpenProductById={onOpenProductById}
                onCheckoutWithQuote={onCheckoutWithQuote}
                onOpenOrder={handleOpenOrder}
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
                onOpenOrder={handleOpenOrder}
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
                shopsById={shopsById}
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
        shipment={trackingTarget}
        loading={trackingQuery.isPending && Boolean(trackingTarget)}
        data={trackingQuery.data ?? null}
        notice={trackingNotice}
        onCopy={copyText}
        onClose={closeTrackingModal}
      />

      <InvoiceRequestModal
        order={modalTargets.invoice?.order ?? null}
        existingInvoice={modalTargets.invoice?.existingInvoice ?? null}
        shopTaxPolicy={
          modalTargets.invoice?.order
            ? (shopsById[modalTargets.invoice.order.merchantId]?.taxPolicy ??
              null)
            : null
        }
        profiles={profiles}
        onClose={() => setInvoiceModalTarget(null)}
        onSubmitted={loadAll}
        onNotify={onNotify}
      />

      <AfterSalesOpenModal
        userId={userId}
        order={modalTargets.afOrder}
        shipments={shipments}
        onClose={() => setAfOrder(null)}
        onSubmitted={async () => {
          onTabChange("aftersales");
          await loadAll();
        }}
        onNotify={onNotify}
      />

      <BuyerSecurityModal
        open={securityModalOpen}
        onClose={() => setSecurityModalOpen(false)}
        onCompleted={handleSecurityCompleted}
        onNotify={onNotify}
      />
    </div>
  );
}
