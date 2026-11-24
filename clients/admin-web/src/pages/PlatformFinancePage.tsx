import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../services/api";
import type {
  HealthStatus,
  Merchant,
  PlatformInvoiceItem,
  PlatformPaymentItem,
  PlatformReconciliationItem,
  PlatformRefundItem,
  PlatformVoucherItem,
  ToastMessage,
  WechatShippingSyncItem,
} from "../types";
import { Icon, PageTitle, money } from "../components/ui";
import { InvoicesSection } from "./finance/InvoicesSection";
import { PaymentsSection } from "./finance/PaymentsSection";
import {
  ReconcileStatementModal,
  ReconciliationSection,
} from "./finance/ReconciliationSection";
import { RefundsSection } from "./finance/RefundsSection";
import { WechatShippingSection } from "./finance/WechatShippingSection";

const MOCK_PAYMENTS: PlatformPaymentItem[] = [
  {
    id: "pay_demo_001",
    version: 0,
    ownerId: "usr_buyer_demo",
    merchantId: "m-001",
    orderId: "ord_demo_001",
    channel: "TEST",
    payeeRef: "mch_payee_001",
    amountCents: 30500,
    state: "PENDING",
    providerTradeNo: null,
    paidAt: null,
    refundedCents: 0,
  },
];

const MOCK_REFUNDS: PlatformRefundItem[] = [
  {
    id: "refund_demo_001",
    version: 0,
    ownerId: "usr_buyer_demo",
    merchantId: "m-001",
    orderId: "ord_demo_002",
    paymentId: "pay_demo_001",
    afterSalesId: "as_demo_001",
    amountCents: 15000,
    state: "REQUESTED",
    providerRefundNo: null,
    confirmedAt: null,
  },
];

export function PlatformFinancePage({
  merchants,
  permissions,
  liveUserId,
  memberMerchantIds = [],
  onNotify,
  onFinanceMutated,
}: {
  merchants: Merchant[];
  permissions?: string[];
  liveUserId?: string;
  memberMerchantIds?: string[];
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onFinanceMutated?: () => void;
}) {
  const [tab, setTab] = useState<
    "payments" | "refunds" | "reconciliation" | "invoices" | "wechatShipping"
  >("payments");
  const [query, setQuery] = useState("");
  const [channelFilter, setChannelFilter] = useState("全部渠道");
  const [loading, setLoading] = useState(false);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [payments, setPayments] = useState<PlatformPaymentItem[]>(() =>
    api.isLive() ? [] : MOCK_PAYMENTS,
  );
  const [vouchers, setVouchers] = useState<PlatformVoucherItem[]>([]);
  const [refunds, setRefunds] = useState<PlatformRefundItem[]>(() =>
    api.isLive() ? [] : MOCK_REFUNDS,
  );
  const [reconciliations, setReconciliations] = useState<
    PlatformReconciliationItem[]
  >([]);
  const [invoices, setInvoices] = useState<PlatformInvoiceItem[]>([]);
  const [wechatShippings, setWechatShippings] = useState<
    WechatShippingSyncItem[]
  >([]);
  const [reconcileOpen, setReconcileOpen] = useState(false);

  const canVerify =
    !permissions || permissions.includes("platform.payment.verify");
  const canReconcile =
    !permissions || permissions.includes("platform.reconciliation.read");
  const canReadPayments = canVerify || canReconcile;
  const canReadWechatShipping =
    !permissions ||
    permissions.includes("platform.payment.verify") ||
    permissions.includes("platform.order.read");

  const merchantNames = useMemo(
    () => new Map(merchants.map((m) => [m.id, m.name])),
    [merchants],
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
    setLoading(true);
    try {
      const [
        healthRes,
        payRes,
        voucherRes,
        refundRes,
        reconRes,
        invoiceRes,
        wxShipRes,
      ] = await Promise.allSettled([
        api.health(),
        canReadPayments
          ? api.query<PlatformPaymentItem>("payments", "platform")
          : Promise.resolve({ items: [] as PlatformPaymentItem[] }),
        canReadPayments
          ? api.query<PlatformVoucherItem>("vouchers", "platform")
          : Promise.resolve({ items: [] as PlatformVoucherItem[] }),
        canReadPayments
          ? api.query<PlatformRefundItem>("refunds", "platform")
          : Promise.resolve({ items: [] as PlatformRefundItem[] }),
        canReconcile
          ? api.query<PlatformReconciliationItem>("reconciliation", "platform")
          : Promise.resolve({ items: [] as PlatformReconciliationItem[] }),
        canReadPayments
          ? api.query<PlatformInvoiceItem>("invoices", "platform")
          : Promise.resolve({ items: [] as PlatformInvoiceItem[] }),
        canReadWechatShipping
          ? api.query<WechatShippingSyncItem>("wechatShipping", "platform")
          : Promise.resolve({ items: [] as WechatShippingSyncItem[] }),
      ]);

      if (healthRes.status === "fulfilled") setHealth(healthRes.value);
      const loadedPayments =
        payRes.status === "fulfilled" ? payRes.value.items : [];
      const loadedRefunds =
        refundRes.status === "fulfilled" ? refundRes.value.items : [];
      const payMap = new Map(loadedPayments.map((p) => [p.id, p]));
      const missingPaymentIds = Array.from(
        new Set(
          loadedRefunds
            .map((r) => r.paymentId)
            .filter((id) => id && !payMap.has(id)),
        ),
      );
      if (missingPaymentIds.length > 0 && canReadPayments) {
        const extras = await Promise.all(
          missingPaymentIds.map((id) =>
            api
              .resource<PlatformPaymentItem>("payments", id)
              .catch(() => null),
          ),
        );
        for (const item of extras) {
          if (item) payMap.set(item.id, item);
        }
      }
      setPayments(Array.from(payMap.values()));
      setVouchers(
        voucherRes.status === "fulfilled" ? voucherRes.value.items : [],
      );
      setRefunds(loadedRefunds);
      setReconciliations(
        reconRes.status === "fulfilled" ? reconRes.value.items : [],
      );
      setInvoices(
        invoiceRes.status === "fulfilled" ? invoiceRes.value.items : [],
      );
      setWechatShippings(
        wxShipRes.status === "fulfilled" ? wxShipRes.value.items : [],
      );
    } finally {
      setLoading(false);
    }
  }, [canReadPayments, canReadWechatShipping, canReconcile]);

  useEffect(() => {
    void loadFinanceData();
  }, [loadFinanceData]);

  const handleFinanceMutated = useCallback(async () => {
    await loadFinanceData();
    onFinanceMutated?.();
  }, [loadFinanceData, onFinanceMutated]);

  const paymentById = useMemo(
    () => new Map(payments.map((p) => [p.id, p])),
    [payments],
  );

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

  const pendingPaymentsCount = payments.filter(
    (p) => p.state === "PENDING",
  ).length;
  const pendingRefundsCount = refunds.filter(
    (r) => r.state === "REQUESTED" || r.state === "UNKNOWN",
  ).length;
  const pendingInvoicesCount = invoices.filter(
    (inv) => inv.state === "REQUESTED" || inv.state === "RED_FLUSH_PENDING",
  ).length;
  const confirmedPaidYuan =
    payments
      .filter((p) => p.state === "SUCCEEDED")
      .reduce((sum, p) => sum + Number(p.amountCents ?? 0), 0) / 100;
  const confirmedRefundYuan =
    refunds
      .filter((r) => r.state === "SUCCEEDED")
      .reduce((sum, r) => sum + Number(r.amountCents ?? 0), 0) / 100;

  const visiblePayments = payments.filter((p) => {
    if (channelFilter !== "全部渠道" && p.channel !== channelFilter)
      return false;
    if (!query) return true;
    const mName = merchantNames.get(p.merchantId) ?? "";
    return `${p.id}${p.orderId}${p.merchantId}${mName}${p.payeeRef}${p.providerTradeNo ?? ""}`
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });

  const visibleRefunds = refunds.filter((r) => {
    const ch = paymentById.get(r.paymentId)?.channel ?? "";
    if (channelFilter !== "全部渠道" && ch !== channelFilter) return false;
    if (!query) return true;
    const mName = merchantNames.get(r.merchantId) ?? "";
    return `${r.id}${r.orderId}${r.paymentId}${r.afterSalesId ?? ""}${r.merchantId}${mName}${r.providerRefundNo ?? ""}`
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });

  const knownMerchantIds = useMemo(() => {
    const ids = new Set<string>();
    merchants.forEach((m) => ids.add(m.id));
    payments.forEach((p) => {
      if (p.merchantId) ids.add(p.merchantId);
    });
    return Array.from(ids);
  }, [merchants, payments]);

  const visibleInvoices = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter((item) =>
      [
        item.id,
        item.orderId,
        item.title,
        item.taxId ?? "",
        item.invoiceNo ?? "",
        item.redFlushInvoiceNo ?? "",
        merchantNames.get(item.merchantId) ?? item.merchantId,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [invoices, merchantNames, query]);

  const visibleWechatShippings = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return wechatShippings;
    return wechatShippings.filter((item) =>
      [
        item.id,
        item.orderId,
        item.shipmentId,
        item.trackingNo ?? "",
        item.expressCompany ?? "",
        item.state,
        item.lastError ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [query, wechatShippings]);

  const isSimulatedMode =
    health?.wechatPayMode === "SIMULATOR" || Boolean(health?.wechatPaySimulator);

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
                {isSimulatedMode
                  ? "模拟资金通道 · 非真实资金"
                  : "演示沙箱环境 · 非真实资金"}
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

      <div className="order-summary">
        <div>
          <span>待核验收款</span>
          <b>{pendingPaymentsCount}</b>
          <em className={pendingPaymentsCount > 0 ? "warn" : undefined}>
            {pendingPaymentsCount > 0 ? "待核对入账" : "全部已核对"}
          </em>
        </div>
        <div>
          <span>待执行退款 / 开票</span>
          <b>{pendingRefundsCount + pendingInvoicesCount}</b>
          <em
            className={
              pendingRefundsCount + pendingInvoicesCount > 0
                ? "danger"
                : undefined
            }
          >
            退款 {pendingRefundsCount} · 开票 {pendingInvoicesCount}
          </em>
        </div>
        <div>
          <span>已到账总额</span>
          <b>{money(confirmedPaidYuan)}</b>
          <em>已确认入账累计</em>
        </div>
        <div>
          <span>已退款总额</span>
          <b>{money(confirmedRefundYuan)}</b>
          <em>已完成退款累计</em>
        </div>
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
          <button
            type="button"
            className={tab === "payments" ? "active" : ""}
            onClick={() => setTab("payments")}
          >
            收款核验 <em>{payments.length}</em>
          </button>
          <button
            type="button"
            className={tab === "refunds" ? "active" : ""}
            onClick={() => setTab("refunds")}
          >
            退款执行 <em>{refunds.length}</em>
          </button>
          <button
            type="button"
            className={tab === "reconciliation" ? "active" : ""}
            onClick={() => setTab("reconciliation")}
          >
            对账记录 <em>{reconciliations.length}</em>
          </button>
          <button
            type="button"
            className={tab === "invoices" ? "active" : ""}
            onClick={() => setTab("invoices")}
          >
            自营开票 <em>{invoices.length}</em>
          </button>
          <button
            type="button"
            className={tab === "wechatShipping" ? "active" : ""}
            onClick={() => setTab("wechatShipping")}
          >
            微信发货同步 <em>{wechatShippings.length}</em>
          </button>
        </div>

        {tab === "payments" && (
          <PaymentsSection
            visiblePayments={visiblePayments}
            latestVoucherByPayment={latestVoucherByPayment}
            merchantNames={merchantNames}
            health={health}
            canVerify={canVerify}
            isMakerCheckerBlocked={isMakerCheckerBlocked}
            onMutated={handleFinanceMutated}
            onDemoPaymentConfirmed={(paymentId, providerTradeNo) =>
              setPayments((prev) =>
                prev.map((item) =>
                  item.id === paymentId
                    ? { ...item, state: "SUCCEEDED", providerTradeNo }
                    : item,
                ),
              )
            }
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
            isMakerCheckerBlocked={isMakerCheckerBlocked}
            onMutated={handleFinanceMutated}
            onDemoRefundConfirmed={(refundId, providerRefundNo) =>
              setRefunds((prev) =>
                prev.map((item) =>
                  item.id === refundId
                    ? { ...item, state: "SUCCEEDED", providerRefundNo }
                    : item,
                ),
              )
            }
            onNotify={onNotify}
          />
        )}

        {tab === "reconciliation" && (
          <ReconciliationSection
            reconciliations={reconciliations}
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
            onReload={loadFinanceData}
            onNotify={onNotify}
          />
        )}
      </div>

      {reconcileOpen && (
        <ReconcileStatementModal
          knownMerchantIds={knownMerchantIds}
          merchantNames={merchantNames}
          payments={payments}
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
