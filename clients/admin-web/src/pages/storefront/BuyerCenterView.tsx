import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { copyTextToClipboard } from "../../utils/clipboard";
import { useRequestEpoch } from "../../utils/useRequestEpoch";
import type {
  BuyerCenterTab,
  BuyerInquirySubTab,
  BuyerOrder,
  BuyerOrderBucket,
  BuyerShipment,
  CheckoutSelection,
  TrackingResultView,
} from "./storefrontTypes";
import {
  nextExpiryDelayMs,
  resolveQuoteValidity,
} from "../../domain/clearanceValidity";
import { isActivePickupCodeCandidate } from "../../domain/pickupCodeValidity";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import { SfIcon } from "./StorefrontIcons";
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
import { loadBuyerCenterSnapshot } from "./buyer-center/buyerCenterLoader";
import {
  buildLatestVoucherByOrderMap,
  buildPaymentByOrderMap,
  computeOrderBucketCounts,
  summarizeBuyerInquiryStats,
  INITIAL_DATASETS,
  INITIAL_QUERY_ERRORS,
  type BuyerCenterDatasets,
  type BuyerCenterQueryErrors,
  type InvoiceModalTarget,
} from "./buyer-center/buyerCenterModels";
import { DEFAULT_STOREFRONT_CAPABILITIES, type StorefrontCapabilities } from "./app/storefrontCatalogRules";
import { BuyerOrdersTab } from "./buyer-center/BuyerOrdersTab";
import { BuyerInquiriesTab } from "./buyer-center/BuyerInquiriesTab";
import { BuyerAfterSalesTab } from "./buyer-center/BuyerAfterSalesTab";
import { BuyerInvoicesTab } from "./buyer-center/BuyerInvoicesTab";
import { BuyerCenterNav } from "./buyer-center/BuyerCenterNav";

export function BuyerCenterView({
  userId,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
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
  capabilities?: StorefrontCapabilities;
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
  onReorder: (entries: Array<{ listingId: string; quantity: number }>) => Promise<void>;
  onDataChanged?: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const tabInstanceKey = userId ?? "buyer-center";
  const { nextEpoch, isCurrent } = useRequestEpoch(tabInstanceKey);
  const [loadStatus, setLoadStatus] = useState({ loading: true, error: "", loadedKey: "" });
  const [datasets, setDatasets] = useState<BuyerCenterDatasets>(INITIAL_DATASETS);
  const [queryErrors, setQueryErrors] = useState<BuyerCenterQueryErrors>(INITIAL_QUERY_ERRORS);
  const [pickupCodes, setPickupCodes] = useState<Record<string, string>>({});
  const [quoteNowMs, setQuoteNowMs] = useState(() => Date.now());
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

  const setError = useCallback((nextError: string) => {
    setLoadStatus((prev) => ({ ...prev, error: nextError }));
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
  const handlePickupCodeLoaded = useCallback(
    (shipmentId: string, code: string) => {
      setPickupCodes((prev) => ({ ...prev, [shipmentId]: code }));
    },
    [],
  );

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

  useEffect(() => {
    actionGateRef.current.resetSession();
  }, [userId]);

  const closeTrackingModal = useCallback(() => {
    trackingGateRef.current.invalidate();
    setTrackingModal({ target: null, loading: false, data: null, notice: "" });
  }, []);

  useEffect(() => {
    closeTrackingModal();
    setModalTargets({ invoice: null, afOrder: null });
  }, [activeTab, userId, closeTrackingModal]);

  const loadAll = useCallback(async () => {
    const { epoch } = nextEpoch();
    setLoadStatus({ loading: true, error: "", loadedKey: "" });
    setPickupCodes({});
    try {
      await loadBuyerCenterSnapshot({
        isCurrent: () => isCurrent(epoch),
        onCoreLoaded: (updateDatasets, errors) => {
          setDatasets(updateDatasets);
          setQueryErrors(errors);
        },
        onShopsLoaded: (shops) => {
          setDatasets((prev) => ({
            ...prev,
            shopsById: { ...prev.shopsById, ...shops },
          }));
        },
        onPickupCodesLoaded: setPickupCodes,
      });
    } catch (cause) {
      if (!isCurrent(epoch)) return;
      setLoadStatus((prev) => ({
        ...prev,
        error: translateStorefrontError(cause, "采购单据加载失败"),
      }));
    } finally {
      if (isCurrent(epoch)) {
        setLoadStatus((prev) => ({ ...prev, loading: false, loadedKey: tabInstanceKey }));
      }
    }
  }, [isCurrent, nextEpoch, tabInstanceKey]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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

  const openTrackingModal = useCallback(async (shipment: BuyerShipment) => {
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
  }, []);

  const paymentByOrderId = useMemo(() => buildPaymentByOrderMap(payments), [payments]);
  const latestVoucherByOrderId = useMemo(() => buildLatestVoucherByOrderMap(payments, vouchers), [payments, vouchers]);
  const bucketCounts = useMemo(() => computeOrderBucketCounts(orders, paymentByOrderId), [orders, paymentByOrderId]);
  const ordersById = useMemo(() => new Map(orders.map((order) => [order.id, order])), [orders]);
  const invoicesByOrder = useMemo(() => new Map(invoices.map((inv) => [inv.orderId, inv])), [invoices]);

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

  const { activeInquiries: pendingInquiriesCount } = summarizeBuyerInquiryStats(
    quotes,
    appointments,
    quoteNowMs,
  );
  const hasHistoricalInquiries = quotes.length > 0 || appointments.length > 0;
  const readyForCurrentUser = !loading && loadStatus.loadedKey === tabInstanceKey;
  useEffect(() => {
    if (!capabilities.clearanceEnabled && readyForCurrentUser && activeTab === "quotes" && !hasHistoricalInquiries) {
      onTabChange("orders");
    }
  }, [activeTab, capabilities.clearanceEnabled, hasHistoricalInquiries, onTabChange, readyForCurrentUser]);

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
        <BuyerCenterNav
          activeTab={activeTab}
          clearanceEnabled={capabilities.clearanceEnabled || hasHistoricalInquiries}
          pendingOrdersCount={
            bucketCounts.PENDING_PAY +
            bucketCounts.PENDING_RECEIVE +
            bucketCounts.PENDING_PICKUP +
            bucketCounts.EXCEPTION
          }
          pendingInquiriesCount={pendingInquiriesCount}
          onTabChange={onTabChange}
        />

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
                highlightOrderId={highlightOrderId}
                pickupCodes={pickupCodes}
                quoteNowMs={quoteNowMs}
                ordersError={queryErrors.orders}
                onReload={loadAll}
                onBackToMarket={onBackToMarket}
                onOpenShop={onOpenShop}
                onOpenProductById={onOpenProductById}
                onCopyText={copyText}
                onPickupCodeLoaded={handlePickupCodeLoaded}
                onPickupCodeError={setError}
                onOpenTracking={(sh) => void openTrackingModal(sh)}
                onPayOrder={onPayOrder}
                onReorder={onReorder}
                onOpenInvoiceModal={setInvoiceModalTarget}
                onOpenAfterSales={setAfOrder}
                onDataChanged={onDataChanged}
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
