import type { FinanceOrderResponseDTO } from "../generated/contracts";
import { buildFinanceMerchantNameMap, collectKnownFinanceMerchantIds, resolveFinanceMerchantSearchName } from "../domain/financeMerchant";
import { formatMoneyFromCents } from "../domain/money";
import { type AccessContext, ANONYMOUS_ACCESS, hasPermission, hasAnyPermission, getAccessEpochKey } from "../domain/accessControl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../services/api";
import { mergeById } from "../utils/mergeById";
import type {
  DashboardSummary, HealthStatus, Merchant, Order, PlatformInvoiceItem, PlatformPaymentItem,
  PlatformReconciliationItem, PlatformRefundItem, PlatformVoucherItem,
  ToastMessage, WechatShippingSyncItem,
} from "../types";
import { Icon, PageTitle, QueryErrorBanner } from "../components/ui";
import { classifyQueryError, useRequestEpoch, type QueryErrorInfo } from "../utils/useRequestEpoch";
import { InvoicesSection } from "./finance/InvoicesSection";
import { PaymentsSection } from "./finance/PaymentsSection";
import { ReconcileStatementModal, ReconciliationSection } from "./finance/ReconciliationSection";
import { RefundsSection } from "./finance/RefundsSection";
import { WechatShippingSection } from "./finance/WechatShippingSection";

type OrderStateRow = Pick<FinanceOrderResponseDTO, "id" | "state">;

type FinanceTab = "payments" | "refunds" | "reconciliation" | "invoices" | "wechatShipping";

async function loadMissingRefundPayments(refunds: PlatformRefundItem[], payments: Map<string, PlatformPaymentItem>) {
  const missingIds = new Set(refunds.map(row => row.paymentId).filter(id => id && !payments.has(id)));
  const rows = await Promise.all(Array.from(missingIds, id => api.resource<PlatformPaymentItem>("payments", id).catch(() => null)));
  return rows.filter(row => row != null);
}

const MOCK_PAYMENTS: PlatformPaymentItem[] = [
  {
    id: "pay_demo_001", version: 0, ownerId: "usr_buyer_demo", merchantId: "m-001",
    orderId: "ord_demo_001", channel: "TEST", payeeRef: "mch_payee_001",
    amountCents: 30500, state: "PENDING", providerTradeNo: null, paidAt: null, refundedCents: 0,
  },
];

const MOCK_REFUNDS: PlatformRefundItem[] = [
  {
    id: "refund_demo_001", version: 0, ownerId: "usr_buyer_demo", merchantId: "m-001",
    orderId: "ord_demo_002", paymentId: "pay_demo_001", afterSalesId: "as_demo_001",
    amountCents: 15000, state: "REQUESTED", providerRefundNo: null, confirmedAt: null,
    providerRefundedAt: null,
  },
];

export function PlatformFinancePage({
  merchants, orders = [], access = ANONYMOUS_ACCESS, liveUserId, memberMerchantIds = [], onNotify, onFinanceMutated,
}: {
  merchants: Merchant[]; orders?: Order[]; access?: AccessContext;
  liveUserId?: string; memberMerchantIds?: string[];
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onFinanceMutated?: () => void;
}) {
  const [tab, setTab] = useState<FinanceTab>("payments");
  const [query, setQuery] = useState("");
  const [channelFilter, setChannelFilter] = useState("全部渠道");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [financeError, setFinanceError] = useState<QueryErrorInfo | null>(null);
  const [overview, setOverview] = useState<DashboardSummary | null>(null);
  const { nextEpoch, isCurrent } = useRequestEpoch(getAccessEpochKey(access));
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [payments, setPayments] = useState<PlatformPaymentItem[]>(() =>
    api.isLive() ? [] : MOCK_PAYMENTS,
  );
  const [vouchers, setVouchers] = useState<PlatformVoucherItem[]>([]);
  const [refunds, setRefunds] = useState<PlatformRefundItem[]>(() =>
    api.isLive() ? [] : MOCK_REFUNDS,
  );
  const [reconciliations, setReconciliations] = useState<PlatformReconciliationItem[]>([]);
  const [invoices, setInvoices] = useState<PlatformInvoiceItem[]>([]);
  const [wechatShippings, setWechatShippings] = useState<WechatShippingSyncItem[]>([]);
  const [remoteOrderStates, setRemoteOrderStates] = useState<Record<string, string>>({});
  const [nextCursors, setNextCursors] = useState<Partial<Record<FinanceTab, string | null>>>({});
  const [reconcileOpen, setReconcileOpen] = useState(false);

  const canVerify = hasPermission(access, "platform.payment.verify");
  const canReconcile = hasPermission(access, "platform.reconciliation.read");
  const canReadPayments = canVerify || canReconcile;
  const canReadPlatformOrders =
    hasAnyPermission(access, ["platform.order.read", "platform.aftersales.decide", "platform.payment.verify"]);
  const canReadWechatShipping =
    hasAnyPermission(access, ["platform.payment.verify", "platform.order.read"]);

  const merchantNames = useMemo(() => buildFinanceMerchantNameMap(merchants, payments, vouchers, refunds, reconciliations, invoices), [merchants, payments, vouchers, refunds, reconciliations, invoices]);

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
    setOverview(null);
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
      if (overviewRes.status === "fulfilled") setOverview(overviewRes.value);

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

      if (healthRes.status === "fulfilled") setHealth(healthRes.value);
      const loadedPayments = payRes.status === "fulfilled" ? payRes.value.items : null;
      const loadedRefunds = refundRes.status === "fulfilled" ? refundRes.value.items : null;

      if (loadedPayments || loadedRefunds) {
        const payList = loadedPayments ?? [];
        const refList = loadedRefunds ?? [];
        const payMap = new Map(payList.map((p) => [p.id, p]));
        if (canReadPayments) {
          const extras = await loadMissingRefundPayments(refList, payMap);
          if (!isCurrent(epoch)) return;
          for (const item of extras) payMap.set(item.id, item);
        }
        const mergedPayments = Array.from(payMap.values());
        if (loadedPayments) setPayments(mergedPayments);
        if (loadedRefunds) setRefunds(refList);

        const nextOrderMap: Record<string, string> = {};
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
        setRemoteOrderStates(nextOrderMap);
      }
      if (voucherRes.status === "fulfilled" || submittedVoucherRes.status === "fulfilled") {
        const recentVouchers = voucherRes.status === "fulfilled" ? voucherRes.value.items : [];
        const pendingVouchers = submittedVoucherRes.status === "fulfilled" ? submittedVoucherRes.value.items : [];
        setVouchers(mergeById(recentVouchers, pendingVouchers));
      }
      if (reconRes.status === "fulfilled") setReconciliations(reconRes.value.items);
      if (invoiceRes.status === "fulfilled") setInvoices(invoiceRes.value.items);
      if (wxShipRes.status === "fulfilled") setWechatShippings(wxShipRes.value.items);
      setNextCursors({
        payments: payRes.status === "fulfilled" ? (payRes.value.nextCursor ?? null) : null,
        refunds: refundRes.status === "fulfilled" ? (refundRes.value.nextCursor ?? null) : null,
        reconciliation: reconRes.status === "fulfilled" ? (reconRes.value.nextCursor ?? null) : null,
        invoices: invoiceRes.status === "fulfilled" ? (invoiceRes.value.nextCursor ?? null) : null,
        wechatShipping: wxShipRes.status === "fulfilled" ? (wxShipRes.value.nextCursor ?? null) : null,
      });
    } finally {
      if (isCurrent(epoch)) setLoading(false);
    }
  }, [canReadPayments, canReadPlatformOrders, canReadWechatShipping, canReconcile, nextEpoch, isCurrent]);

  useEffect(() => {
    void loadFinanceData();
  }, [loadFinanceData]);

  const handleFinanceMutated = useCallback(async () => {
    await loadFinanceData();
    onFinanceMutated?.();
  }, [loadFinanceData, onFinanceMutated]);

  const activeCursor = nextCursors[tab] ?? null;
  const handleLoadMore = async () => {
    if (!activeCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const options = { cursor: activeCursor };
      let nextCursor: string | null | undefined;
      if (tab === "payments") {
        const page = await api.loadFinanceViewPage(tab, options);
        setPayments((p) => mergeById(p, page.items));
        nextCursor = page.nextCursor;
      } else if (tab === "refunds") {
        const page = await api.loadFinanceViewPage(tab, options);
        nextCursor = page.nextCursor;
        const incomingRefunds = page.items;
        if (canReadPayments && incomingRefunds.length > 0) {
          const extras = await loadMissingRefundPayments(incomingRefunds, paymentById);
          if (extras.length) setPayments(prev => mergeById(prev, extras));
        }
        setRefunds((p) => mergeById(p, incomingRefunds));
      } else if (tab === "reconciliation") {
        const page = await api.loadFinanceViewPage(tab, options);
        setReconciliations((p) => mergeById(p, page.items));
        nextCursor = page.nextCursor;
      } else if (tab === "invoices") {
        const page = await api.loadFinanceViewPage(tab, options);
        setInvoices((p) => mergeById(p, page.items));
        nextCursor = page.nextCursor;
      } else {
        const page = await api.loadFinanceViewPage(tab, options);
        setWechatShippings((p) => mergeById(p, page.items));
        nextCursor = page.nextCursor;
      }
      setNextCursors((prev) => ({ ...prev, [tab]: nextCursor ?? null }));
    } catch (cause) {
      onNotify(cause instanceof Error ? cause.message : "加载更多账单记录失败", "warning");
    } finally {
      setLoadingMore(false);
    }
  };

  const orderStateById = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of orders) if (o.id && o.state) map.set(o.id, o.state);
    for (const [oid, st] of Object.entries(remoteOrderStates)) map.set(oid, st);
    return map;
  }, [orders, remoteOrderStates]);

  const lateRefundByOrderId = useMemo(() => {
    const map = new Map<string, PlatformRefundItem>();
    for (const r of refunds) {
      if (!r.afterSalesId && r.id.startsWith("late_") && (map.get(r.orderId)?.state === "CANCELLED" || r.state !== "CANCELLED" || !map.has(r.orderId))) map.set(r.orderId, r);
    }
    return map;
  }, [refunds]);

  const paymentById = useMemo(() => new Map(payments.map((p) => [p.id, p])), [payments]);

  const latestVoucherByPayment = useMemo(() => {
    const map = new Map<string, PlatformVoucherItem>();
    for (const v of vouchers) {
      const prev = map.get(v.paymentId);
      if (
        !prev ||
        (v.state === "SUBMITTED" && prev.state !== "SUBMITTED") ||
        v.version >= prev.version
      ) {
        map.set(v.paymentId, v);
      }
    }
    return map;
  }, [vouchers]);

  const totals = api.isLive() ? overview : {
    pendingPayments: payments.filter(payment => payment.state === "PENDING").length,
    pendingRefunds: refunds.filter(refund => refund.state === "REQUESTED").length,
    pendingInvoices: 0, pendingRedFlushVerifications: 0, reconciliationMismatches: 0,
    confirmedPaymentCents: payments.filter(payment => payment.state === "SUCCEEDED")
      .reduce((sum, payment) => sum + payment.amountCents, 0),
    refundedCents: refunds.filter(refund => refund.state === "SUCCEEDED")
      .reduce((sum, refund) => sum + refund.amountCents, 0),
    netPaidCents: undefined,
  };
  const pendingPaymentsCount = totals?.pendingPayments;
  const pendingInvoicesCount = totals?.pendingInvoices;
  const pendingRefundsCount = totals?.pendingRefunds;
  const refundInvoiceCount = pendingInvoicesCount != null && pendingRefundsCount != null
    ? pendingInvoicesCount + pendingRefundsCount : null;

  const qLower = query.trim().toLowerCase();
  const visiblePayments = payments.filter((p) => {
    if (channelFilter !== "全部渠道" && p.channel !== channelFilter) return false;
    if (!qLower) return true;
    const mName = resolveFinanceMerchantSearchName(p, merchantNames);
    return `${p.id}${p.orderId}${p.merchantId}${mName}${p.payeeRef}${p.providerTradeNo ?? ""}`
      .toLowerCase()
      .includes(qLower);
  });

  const visibleRefunds = refunds.filter((r) => {
    const ch = paymentById.get(r.paymentId)?.channel ?? "";
    if (channelFilter !== "全部渠道" && ch !== channelFilter) return false;
    if (!qLower) return true;
    const mName = resolveFinanceMerchantSearchName(r, merchantNames);
    return `${r.id}${r.orderId}${r.paymentId}${r.afterSalesId ?? ""}${r.merchantId}${mName}${r.providerRefundNo ?? ""}${r.requestedBy ?? ""}${r.authorizedBy ?? ""}`
      .toLowerCase()
      .includes(qLower);
  });

  const knownMerchantIds = useMemo(() => collectKnownFinanceMerchantIds(merchants, payments, refunds, reconciliations, invoices), [merchants, payments, refunds, reconciliations, invoices]);
  const visibleReconciliations = useMemo(() => (!qLower ? reconciliations : reconciliations.filter((rec) =>
    [rec.id, rec.merchantId, resolveFinanceMerchantSearchName(rec, merchantNames), rec.sourceReference, rec.payeeRef ?? ""].join(" ").toLowerCase().includes(qLower),
  )), [reconciliations, merchantNames, qLower]);

  const visibleInvoices = useMemo(() => {
    if (!qLower) return invoices;
    return invoices.filter((item) =>
      [
        item.id, item.orderId, item.title, item.taxId ?? "",
        item.invoiceNo ?? "", item.redFlushInvoiceNo ?? "",
        resolveFinanceMerchantSearchName(item, merchantNames) || item.merchantId,
      ]
        .join(" ")
        .toLowerCase()
        .includes(qLower),
    );
  }, [invoices, merchantNames, qLower]);

  const visibleWechatShippings = useMemo(() => {
    if (!qLower) return wechatShippings;
    return wechatShippings.filter((item) =>
      [
        item.id, item.orderId, item.shipmentId, item.trackingNo ?? "",
        item.expressCompany ?? "", item.state, item.lastError ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(qLower),
    );
  }, [qLower, wechatShippings]);

  const isSimulatedMode =
    health?.wechatPayMode === "SIMULATOR" || Boolean(health?.wechatPaySimulator);

  const tabMeta: Array<{ key: FinanceTab; label: string; count: number }> = [
    { key: "payments", label: "收款核验", count: payments.length },
    { key: "refunds", label: "退款执行", count: refunds.length },
    { key: "reconciliation", label: "对账记录", count: reconciliations.length },
    { key: "invoices", label: "自营开票", count: invoices.length },
    { key: "wechatShipping", label: "微信发货同步", count: wechatShippings.length },
  ];

  return (
    <div className="list-page">
      <PageTitle
        title="财务与对账工作台"
        action={
          <div className="page-title-actions">
            {health && !health.liveMode && (
              <span
                className="sim-tag"
                role="status"
                title="当前为沙箱模拟环境，所有收退款操作不发生真实资金划拨"
              >
                {isSimulatedMode ? "模拟资金通道 · 非真实资金" : "演示沙箱环境 · 非真实资金"}
              </span>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={loading}
              onClick={() => void loadFinanceData()}
            >
              <Icon name="refresh" size={15} />
              {loading ? "同步中…" : "刷新账单"}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canReconcile}
              title={canReconcile ? undefined : "当前账号暂无对账权限"}
              onClick={() => setReconcileOpen(true)}
            >
              <Icon name="coins" size={16} />
              发起渠道对账
            </button>
          </div>
        }
      />

      <QueryErrorBanner
        error={financeError}
        title="财务账单加载失败"
        onRetry={() => void loadFinanceData()}
      />

      <div className="order-summary">
        <div>
          <span>待核验收款 / 异常</span>
          <b>{pendingPaymentsCount ?? "—"}</b>
          <em className={pendingPaymentsCount != null && pendingPaymentsCount > 0 ? "warn" : undefined}>
            {pendingPaymentsCount == null ? "—" : pendingPaymentsCount > 0 ? "待核对入账或关单" : "全部已核对"}
          </em>
        </div>
        <div>
          <span>待执行退款 / 开票</span>
          <b>{refundInvoiceCount ?? "—"}</b>
          <em className={refundInvoiceCount != null && refundInvoiceCount > 0 ? "danger" : undefined}>
            退款 {pendingRefundsCount ?? "—"} · 开票/红冲 {pendingInvoicesCount ?? "—"}（含待核红冲 {totals?.pendingRedFlushVerifications ?? "—"}）
          </em>
        </div>
        <div>
          <span>已到账总额</span>
          <b>{canReconcile && totals?.confirmedPaymentCents != null ? formatMoneyFromCents(totals.confirmedPaymentCents) : "—"}</b>
        </div>
        <div>
          <span>已退款总额</span>
          <b>{canReconcile && totals?.refundedCents != null ? formatMoneyFromCents(totals.refundedCents) : "—"}</b>
        </div>
        {canReconcile && <div>
          <span>成交净实收</span>
          <b>{totals?.netPaidCents != null ? formatMoneyFromCents(totals.netPaidCents) : "—"}</b>
        </div>}
        {canReconcile && <div>
          <span>待处理对账差异组数</span>
          <b>{totals?.reconciliationMismatches ?? "—"}</b>
        </div>}
      </div>

      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索单号、渠道流水号、发票抬头或商家名称"
          />
          {query && (
            <button
              type="button"
              className="quick-search-clear"
              onClick={() => setQuery("")}
              aria-label="清空搜索"
            >
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
        <select
          value={channelFilter}
          onChange={(e) => setChannelFilter(e.target.value)}
          aria-label="按支付渠道筛选"
        >
          <option value="全部渠道">全部收款渠道</option>
          <option value="WECHAT">微信支付</option>
          <option value="BANK">银行对公转账</option>
          <option value="TEST">测试收款通道</option>
        </select>
      </div>

      <div className="table-card">
        <div className="table-tabs large-tabs">
          {tabMeta.map((item) => (
            <button
              key={item.key}
              type="button"
              className={tab === item.key ? "active" : ""}
              onClick={() => setTab(item.key)}
            >
              {item.label} <em title="已加载记录数">{item.count}{nextCursors[item.key] ? "+" : ""}</em>
            </button>
          ))}
        </div>

        {tab === "payments" && (
          <PaymentsSection
            visiblePayments={visiblePayments}
            latestVoucherByPayment={latestVoucherByPayment}
            orderStateById={orderStateById}
            lateRefundByOrderId={lateRefundByOrderId}
            merchantNames={merchantNames}
            health={health}
            canVerify={canVerify}
            isMakerCheckerBlocked={isMakerCheckerBlocked}
            onMutated={handleFinanceMutated}
            onDemoPaymentConfirmed={(paymentId, providerTradeNo) =>
              setPayments((prev) =>
                prev.map((item) =>
                  item.id === paymentId ? { ...item, state: "SUCCEEDED", providerTradeNo } : item,
                ),
              )
            }
            onDemoPaymentClosed={(paymentId, orderId) => {
              setPayments((prev) =>
                prev.map((item) => (item.id === paymentId ? { ...item, state: "CLOSED" } : item)),
              );
              setRemoteOrderStates((prev) => ({ ...prev, [orderId]: "CANCELLED" }));
            }}
            onSwitchTab={setTab}
            onNotify={onNotify}
          />
        )}

        {tab === "refunds" && (
          <RefundsSection
            visibleRefunds={visibleRefunds}
            paymentById={paymentById}
            merchantNames={merchantNames}
            health={health}
            canVerify={canVerify}
            currentUserId={liveUserId}
            isMakerCheckerBlocked={isMakerCheckerBlocked}
            onMutated={handleFinanceMutated}
            onDemoRefundConfirmed={(refundId, providerRefundNo, providerRefundedAt) =>
              setRefunds((prev) =>
                prev.map((item) =>
                  item.id === refundId
                    ? {
                        ...item,
                        state: "SUCCEEDED",
                        providerRefundNo,
                        confirmedAt: new Date().toISOString(),
                        providerRefundedAt: providerRefundedAt ?? new Date().toISOString(),
                      }
                    : item,
                ),
              )
            }
            onNotify={onNotify}
          />
        )}

        {tab === "reconciliation" && (
          <ReconciliationSection
            reconciliations={visibleReconciliations}
            merchantNames={merchantNames}
            canReconcile={canReconcile}
          />
        )}

        {tab === "invoices" && (
          <InvoicesSection
            visibleInvoices={visibleInvoices}
            canReadPayments={canReadPayments}
            canVerify={canVerify}
            isMakerCheckerBlocked={isMakerCheckerBlocked}
            onMutated={handleFinanceMutated}
            onNotify={onNotify}
          />
        )}

        {tab === "wechatShipping" && (
          <WechatShippingSection
            visibleWechatShippings={visibleWechatShippings}
            canReadWechatShipping={canReadWechatShipping}
            canVerify={canVerify}
            health={health}
            onReload={loadFinanceData}
            onNotify={onNotify}
          />
        )}

        {activeCursor && (
          <div className="table-load-more-bar">
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={loadingMore}
              onClick={() => void handleLoadMore()}
            >
              {loadingMore ? "正在加载…" : "加载更多记录"}
            </button>
          </div>
        )}
      </div>

      {reconcileOpen && (
        <ReconcileStatementModal
          knownMerchantIds={knownMerchantIds}
          merchantNames={merchantNames}
          payments={payments}
          refunds={refunds}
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
