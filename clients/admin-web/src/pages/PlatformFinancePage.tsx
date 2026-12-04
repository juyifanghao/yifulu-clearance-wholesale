import type { FinanceOrderResponseDTO } from "../generated/contracts";
import { buildFinanceMerchantNameMap, collectKnownFinanceMerchantIds } from "../domain/financeMerchant";
import { type AccessContext, ANONYMOUS_ACCESS, hasPermission, hasAnyPermission, getAccessEpochKey } from "../domain/accessControl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../services/api";
import { mergeById } from "../utils/mergeById";
import type {
  Merchant, Order, PlatformInvoiceItem, PlatformPaymentItem,
  PlatformReconciliationItem, PlatformRefundItem, PlatformVoucherItem,
  ToastMessage, WechatShippingSyncItem,
} from "../types";
import { classifyQueryError, useRequestEpoch, type QueryErrorInfo } from "../utils/useRequestEpoch";
import { FinanceOverviewHeader } from "./finance/FinanceOverviewHeader";
import {
  buildLateRefundByOrderId, buildLatestVoucherByPayment, buildOrderStateById,
  computeFinanceTotals, createInitialFinanceDataset, filterFinanceViews,
  type FinanceDatasetState, type FinanceTab,
} from "./finance/financePageModel";
import { InvoicesSection } from "./finance/InvoicesSection";
import { PaymentsSection } from "./finance/PaymentsSection";
import { ReconcileStatementModal, ReconciliationSection } from "./finance/ReconciliationSection";
import { RefundsSection } from "./finance/RefundsSection";
import { WechatShippingSection } from "./finance/WechatShippingSection";

type OrderStateRow = Pick<FinanceOrderResponseDTO, "id" | "state">;

async function loadMissingRefundPayments(refunds: PlatformRefundItem[], payments: Map<string, PlatformPaymentItem>) {
  const missingIds = new Set(refunds.map(row => row.paymentId).filter(id => id && !payments.has(id)));
  const rows = await Promise.all(Array.from(missingIds, id => api.resource<PlatformPaymentItem>("payments", id).catch(() => null)));
  return rows.filter(row => row != null);
}

export function PlatformFinancePage({
  merchants, orders = [], access = ANONYMOUS_ACCESS, liveUserId, memberMerchantIds = [], onNotify, onFinanceMutated,
}: {
  merchants: Merchant[]; orders?: Order[]; access?: AccessContext;
  liveUserId?: string; memberMerchantIds?: string[];
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onFinanceMutated?: () => void;
}) {
  const [tab, setTab] = useState<FinanceTab>("payments");
  const [filter, setFilter] = useState({ query: "", channel: "全部渠道" });
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [financeError, setFinanceError] = useState<QueryErrorInfo | null>(null);
  const [data, setData] = useState<FinanceDatasetState>(() => createInitialFinanceDataset(api.isLive()));
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const { nextEpoch, isCurrent, resetLoadMore, runLoadMore } = useRequestEpoch(getAccessEpochKey(access));

  const canVerify = hasPermission(access, "platform.payment.verify");
  const canReconcile = hasPermission(access, "platform.reconciliation.read");
  const canReadPayments = canVerify || canReconcile;
  const canReadPlatformOrders =
    hasAnyPermission(access, ["platform.order.read", "platform.aftersales.decide", "platform.payment.verify"]);
  const canReadWechatShipping =
    hasAnyPermission(access, ["platform.payment.verify", "platform.order.read"]);

  const merchantNames = useMemo(
    () => buildFinanceMerchantNameMap(merchants, data.payments, data.vouchers, data.refunds, data.reconciliations, data.invoices),
    [merchants, data.payments, data.vouchers, data.refunds, data.reconciliations, data.invoices],
  );

  const isMakerCheckerBlocked = useCallback(
    (ownerId: string, merchantId: string) =>
      Boolean(
        (liveUserId && ownerId === liveUserId) ||
          (merchantId && memberMerchantIds.includes(merchantId)),
      ),
    [liveUserId, memberMerchantIds],
  );

  const loadFinanceData = useCallback(async () => {
    if (!api.isLive()) return;
    const { epoch } = nextEpoch();
    setData((prev) => ({ ...prev, overview: null }));
    setLoading(true);
    setFinanceError(null);
    try {
      const empty = <T,>() => Promise.resolve({ items: [] as T[], nextCursor: null });
      const [
        healthRes, payRes, voucherRes, submittedVoucherRes, refundRes, reconRes, invoiceRes, wxShipRes,
        closingRes, exceptionRes, overviewRes,
      ] = await Promise.allSettled([
        api.health(),
        canReadPayments ? api.loadFinanceViewPage("payments") : empty<PlatformPaymentItem>(),
        canReadPayments ? api.loadFinanceViewPage("vouchers") : empty<PlatformVoucherItem>(),
        canReadPayments ? api.loadFinanceViewPage("vouchers", { state: "SUBMITTED" }) : empty<PlatformVoucherItem>(),
        canReadPayments ? api.loadFinanceViewPage("refunds") : empty<PlatformRefundItem>(),
        canReconcile ? api.loadFinanceViewPage("reconciliation") : empty<PlatformReconciliationItem>(),
        canReadPayments ? api.loadFinanceViewPage("invoices") : empty<PlatformInvoiceItem>(),
        canReadWechatShipping ? api.loadFinanceViewPage("wechatShipping") : empty<WechatShippingSyncItem>(),
        canReadPlatformOrders ? api.query<OrderStateRow>("orders", "platform", undefined, "CLOSING") : empty<OrderStateRow>(),
        canReadPlatformOrders ? api.query<OrderStateRow>("orders", "platform", undefined, "PAYMENT_EXCEPTION") : empty<OrderStateRow>(),
        canReadPayments ? api.loadDashboard("platform", undefined, "all") : Promise.resolve(null),
      ]);
      if (!isCurrent(epoch)) return;
      resetLoadMore();
      if (overviewRes.status === "fulfilled") {
        setData((prev) => ({ ...prev, overview: overviewRes.value }));
      }

      const primaryFailure = [
        ...(canReadPayments ? [overviewRes, payRes, voucherRes, submittedVoucherRes, refundRes, invoiceRes] : []),
        ...(canReconcile ? [reconRes] : []),
        ...(canReadWechatShipping ? [wxShipRes] : []),
      ].find(
        (res): res is PromiseRejectedResult =>
          res.status === "rejected" &&
          (res.reason as { code?: string } | undefined)?.code !== "FORBIDDEN",
      );
      if (primaryFailure) {
        setFinanceError(
          classifyQueryError(primaryFailure.reason, "财务账单数据读取失败，请稍后刷新重试"),
        );
      }

      const loadedPayments = payRes.status === "fulfilled" ? payRes.value.items : null;
      const loadedRefunds = refundRes.status === "fulfilled" ? refundRes.value.items : null;
      let mergedPayments: PlatformPaymentItem[] | undefined;
      let nextOrderMap: Record<string, string> | undefined;

      if (loadedPayments || loadedRefunds) {
        const payList = loadedPayments ?? [];
        const refList = loadedRefunds ?? [];
        const payMap = new Map(payList.map((p) => [p.id, p]));
        if (canReadPayments) {
          const extras = await loadMissingRefundPayments(refList, payMap);
          if (!isCurrent(epoch)) return;
          for (const item of extras) payMap.set(item.id, item);
        }
        if (loadedPayments) mergedPayments = Array.from(payMap.values());
        nextOrderMap = {};
        if (closingRes.status === "fulfilled") {
          for (const o of closingRes.value.items) {
            if (o?.id && o?.state) nextOrderMap[String(o.id)] = String(o.state);
          }
        }
        if (exceptionRes.status === "fulfilled") {
          for (const o of exceptionRes.value.items) {
            if (o?.id && o?.state) nextOrderMap[String(o.id)] = String(o.state);
          }
        }
      }

      setData((prev) => ({
        ...prev,
        ...(healthRes.status === "fulfilled" ? { health: healthRes.value } : {}),
        ...(mergedPayments ? { payments: mergedPayments } : {}),
        ...(loadedRefunds ? { refunds: loadedRefunds } : {}),
        ...(nextOrderMap ? { remoteOrderStates: nextOrderMap } : {}),
        ...(voucherRes.status === "fulfilled" || submittedVoucherRes.status === "fulfilled"
          ? {
              vouchers: mergeById(
                voucherRes.status === "fulfilled" ? voucherRes.value.items : [],
                submittedVoucherRes.status === "fulfilled" ? submittedVoucherRes.value.items : [],
              ),
            }
          : {}),
        ...(reconRes.status === "fulfilled" ? { reconciliations: reconRes.value.items } : {}),
        ...(invoiceRes.status === "fulfilled" ? { invoices: invoiceRes.value.items } : {}),
        ...(wxShipRes.status === "fulfilled" ? { wechatShippings: wxShipRes.value.items } : {}),
        nextCursors: {
          payments: payRes.status === "fulfilled" ? (payRes.value.nextCursor ?? null) : null,
          refunds: refundRes.status === "fulfilled" ? (refundRes.value.nextCursor ?? null) : null,
          reconciliation: reconRes.status === "fulfilled" ? (reconRes.value.nextCursor ?? null) : null,
          invoices: invoiceRes.status === "fulfilled" ? (invoiceRes.value.nextCursor ?? null) : null,
          wechatShipping: wxShipRes.status === "fulfilled" ? (wxShipRes.value.nextCursor ?? null) : null,
        },
      }));
    } finally {
      if (isCurrent(epoch)) setLoading(false);
    }
  }, [canReadPayments, canReadPlatformOrders, canReadWechatShipping, canReconcile, nextEpoch, isCurrent, resetLoadMore]);

  useEffect(() => { void loadFinanceData(); }, [loadFinanceData]);
  useEffect(() => { resetLoadMore(); }, [tab, resetLoadMore]);

  const handleFinanceMutated = useCallback(async () => {
    await loadFinanceData();
    onFinanceMutated?.();
  }, [loadFinanceData, onFinanceMutated]);

  const paymentById = useMemo(() => new Map(data.payments.map((p) => [p.id, p])), [data.payments]);
  const orderStateById = useMemo(() => buildOrderStateById(orders, data.remoteOrderStates), [orders, data.remoteOrderStates]);
  const lateRefundByOrderId = useMemo(() => buildLateRefundByOrderId(data.refunds), [data.refunds]);
  const latestVoucherByPayment = useMemo(() => buildLatestVoucherByPayment(data.vouchers), [data.vouchers]);
  const knownMerchantIds = useMemo(
    () => collectKnownFinanceMerchantIds(merchants, data.payments, data.refunds, data.reconciliations, data.invoices),
    [merchants, data.payments, data.refunds, data.reconciliations, data.invoices],
  );
  const totals = useMemo(
    () => computeFinanceTotals(api.isLive(), data.overview, data.payments, data.refunds),
    [data.overview, data.payments, data.refunds],
  );
  const views = useMemo(
    () =>
      filterFinanceViews({
        payments: data.payments, refunds: data.refunds, reconciliations: data.reconciliations,
        invoices: data.invoices, wechatShippings: data.wechatShippings,
        paymentById, merchantNames, query: filter.query, channelFilter: filter.channel,
      }),
    [data.payments, data.refunds, data.reconciliations, data.invoices, data.wechatShippings, paymentById, merchantNames, filter.query, filter.channel],
  );

  const activeCursor = data.nextCursors[tab] ?? null;
  const handleLoadMore = () => {
    if (!activeCursor || loading) return;
    const activeTab = tab;
    const options = { cursor: activeCursor };
    return runLoadMore(
      setLoadingMore,
      async ({ isCurrent: isLoadMoreCurrent }) => {
        const page = await api.loadFinanceViewPage(activeTab, options);
        if (!isLoadMoreCurrent()) return;
        if (activeTab === "refunds") {
          const incoming = page.items as PlatformRefundItem[];
          const extras = canReadPayments && incoming.length > 0
            ? await loadMissingRefundPayments(incoming, paymentById)
            : [];
          if (!isLoadMoreCurrent()) return;
          setData((prev) => ({
            ...prev,
            payments: extras.length ? mergeById(prev.payments, extras) : prev.payments,
            refunds: mergeById(prev.refunds, incoming),
            nextCursors: { ...prev.nextCursors, [activeTab]: page.nextCursor ?? null },
          }));
          return;
        }
        setData((prev) => ({
          ...prev,
          ...(activeTab === "payments" ? { payments: mergeById(prev.payments, page.items as PlatformPaymentItem[]) } : {}),
          ...(activeTab === "reconciliation" ? { reconciliations: mergeById(prev.reconciliations, page.items as PlatformReconciliationItem[]) } : {}),
          ...(activeTab === "invoices" ? { invoices: mergeById(prev.invoices, page.items as PlatformInvoiceItem[]) } : {}),
          ...(activeTab === "wechatShipping" ? { wechatShippings: mergeById(prev.wechatShippings, page.items as WechatShippingSyncItem[]) } : {}),
          nextCursors: { ...prev.nextCursors, [activeTab]: page.nextCursor ?? null },
        }));
      },
      (cause) => onNotify(cause instanceof Error ? cause.message : "加载更多账单记录失败", "warning"),
    );
  };

  const tabMeta: Array<{ key: FinanceTab; label: string; count: number }> = [
    { key: "payments", label: "收款核验", count: data.payments.length },
    { key: "refunds", label: "退款执行", count: data.refunds.length },
    { key: "reconciliation", label: "对账记录", count: data.reconciliations.length },
    { key: "invoices", label: "自营开票", count: data.invoices.length },
    { key: "wechatShipping", label: "微信发货同步", count: data.wechatShippings.length },
  ];

  return (
    <div className="list-page">
      <FinanceOverviewHeader
        health={data.health}
        loading={loading}
        canReconcile={canReconcile}
        financeError={financeError}
        totals={totals}
        query={filter.query}
        channelFilter={filter.channel}
        onReload={() => void loadFinanceData()}
        onOpenReconcile={() => setReconcileOpen(true)}
        onQueryChange={(query) => setFilter((prev) => ({ ...prev, query }))}
        onChannelFilterChange={(channel) => setFilter((prev) => ({ ...prev, channel }))}
      />

      <div className="table-card">
        <div className="table-tabs large-tabs">
          {tabMeta.map((item) => (
            <button key={item.key} type="button" className={tab === item.key ? "active" : ""} onClick={() => setTab(item.key)}>
              {item.label} <em title="已加载记录数">{item.count}{data.nextCursors[item.key] ? "+" : ""}</em>
            </button>
          ))}
        </div>

        {tab === "payments" && (
          <PaymentsSection
            visiblePayments={views.visiblePayments}
            latestVoucherByPayment={latestVoucherByPayment}
            orderStateById={orderStateById}
            lateRefundByOrderId={lateRefundByOrderId}
            merchantNames={merchantNames}
            health={data.health}
            canVerify={canVerify}
            isMakerCheckerBlocked={isMakerCheckerBlocked}
            onMutated={handleFinanceMutated}
            onDemoPaymentConfirmed={(paymentId, providerTradeNo) =>
              setData((prev) => ({
                ...prev,
                payments: prev.payments.map((item) =>
                  item.id === paymentId ? { ...item, state: "SUCCEEDED", providerTradeNo } : item,
                ),
              }))
            }
            onDemoPaymentClosed={(paymentId, orderId) =>
              setData((prev) => ({
                ...prev,
                payments: prev.payments.map((item) => (item.id === paymentId ? { ...item, state: "CLOSED" } : item)),
                remoteOrderStates: { ...prev.remoteOrderStates, [orderId]: "CANCELLED" },
              }))
            }
            onSwitchTab={setTab}
            onNotify={onNotify}
          />
        )}

        {tab === "refunds" && (
          <RefundsSection
            visibleRefunds={views.visibleRefunds}
            paymentById={paymentById}
            merchantNames={merchantNames}
            health={data.health}
            canVerify={canVerify}
            currentUserId={liveUserId}
            isMakerCheckerBlocked={isMakerCheckerBlocked}
            onMutated={handleFinanceMutated}
            onDemoRefundConfirmed={(refundId, providerRefundNo, providerRefundedAt) =>
              setData((prev) => ({
                ...prev,
                refunds: prev.refunds.map((item) =>
                  item.id === refundId
                    ? {
                        ...item, state: "SUCCEEDED", providerRefundNo,
                        confirmedAt: new Date().toISOString(),
                        providerRefundedAt: providerRefundedAt ?? new Date().toISOString(),
                      }
                    : item,
                ),
              }))
            }
            onNotify={onNotify}
          />
        )}

        {tab === "reconciliation" && (
          <ReconciliationSection reconciliations={views.visibleReconciliations} merchantNames={merchantNames} canReconcile={canReconcile} />
        )}

        {tab === "invoices" && (
          <InvoicesSection
            visibleInvoices={views.visibleInvoices}
            canReadPayments={canReadPayments}
            canVerify={canVerify}
            isMakerCheckerBlocked={isMakerCheckerBlocked}
            onMutated={handleFinanceMutated}
            onNotify={onNotify}
          />
        )}

        {tab === "wechatShipping" && (
          <WechatShippingSection
            visibleWechatShippings={views.visibleWechatShippings}
            canReadWechatShipping={canReadWechatShipping}
            canVerify={canVerify}
            health={data.health}
            onReload={loadFinanceData}
            onNotify={onNotify}
          />
        )}

        {activeCursor && (
          <div className="table-load-more-bar">
            <button type="button" className="btn btn-secondary btn-xs" disabled={loadingMore} onClick={() => void handleLoadMore()}>
              {loadingMore ? "正在加载…" : "加载更多记录"}
            </button>
          </div>
        )}
      </div>

      {reconcileOpen && (
        <ReconcileStatementModal
          knownMerchantIds={knownMerchantIds}
          merchantNames={merchantNames}
          payments={data.payments}
          refunds={data.refunds}
          onClose={() => setReconcileOpen(false)}
          onCompleted={async () => {
            await loadFinanceData();
            setTab("reconciliation");
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
