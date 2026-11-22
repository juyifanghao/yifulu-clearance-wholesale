import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "../services/api";
import type {
  HealthStatus,
  Merchant,
  PlatformPaymentItem,
  PlatformReconciliationItem,
  PlatformRefundItem,
  PlatformVoucherItem,
  ToastMessage,
} from "../types";
import {
  EmptyState,
  Icon,
  PageTitle,
  StatusBadge,
  money,
} from "../components/ui";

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
  const [tab, setTab] = useState<"payments" | "refunds" | "reconciliation">(
    "payments",
  );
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

  // Modals
  const [testModal, setTestModal] = useState<PlatformPaymentItem | null>(null);
  const [testTradeNo, setTestTradeNo] = useState("");
  const [bankModal, setBankModal] = useState<{
    payment: PlatformPaymentItem;
    voucher: PlatformVoucherItem;
  } | null>(null);
  const [bankApprove, setBankApprove] = useState(true);
  const [bankReference, setBankReference] = useState("");
  const [bankNote, setBankNote] = useState("");
  const [voucherPreviewUrls, setVoucherPreviewUrls] = useState<string[]>([]);

  const [refundModal, setRefundModal] = useState<{
    refund: PlatformRefundItem;
    payment?: PlatformPaymentItem;
  } | null>(null);
  const [refundExternalRef, setRefundExternalRef] = useState("");

  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [reconMerchantId, setReconMerchantId] = useState("");
  const [reconSourceRef, setReconSourceRef] = useState("");
  const [reconRows, setReconRows] = useState<
    Array<{ providerTradeNo: string; paidYuan: string; refundedYuan: string }>
  >([{ providerTradeNo: "", paidYuan: "", refundedYuan: "0" }]);

  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const canVerify =
    !permissions || permissions.includes("platform.payment.verify");
  const canReconcile =
    !permissions || permissions.includes("platform.reconciliation.read");
  const canReadPayments = canVerify || canReconcile;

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
      const [healthRes, payRes, voucherRes, refundRes, reconRes] =
        await Promise.allSettled([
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
            ? api.query<PlatformReconciliationItem>(
                "reconciliation",
                "platform",
              )
            : Promise.resolve({ items: [] as PlatformReconciliationItem[] }),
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
    } finally {
      setLoading(false);
    }
  }, [canReadPayments, canReconcile]);

  useEffect(() => {
    void loadFinanceData();
  }, [loadFinanceData]);

  useEffect(() => {
    if (!bankModal || !api.isLive()) {
      setVoucherPreviewUrls([]);
      return;
    }
    let cancelled = false;
    const createdUrls: string[] = [];
    Promise.all(
      bankModal.voucher.evidenceIds.map((id) =>
        api.fetchEvidenceObjectUrl(id).catch(() => ""),
      ),
    ).then((urls) => {
      const valid = urls.filter(Boolean);
      createdUrls.push(...valid);
      if (!cancelled) setVoucherPreviewUrls(valid);
      else valid.forEach((u) => URL.revokeObjectURL(u));
    });
    return () => {
      cancelled = true;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [bankModal]);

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
  const confirmedPaidYuan =
    payments
      .filter((p) => p.state === "SUCCEEDED")
      .reduce((sum, p) => sum + Number(p.amountCents ?? 0), 0) / 100;
  const confirmedRefundYuan =
    refunds
      .filter((r) => r.state === "SUCCEEDED")
      .reduce((sum, r) => sum + Number(r.amountCents ?? 0), 0) / 100;

  const channelDisplay = (channel?: string) => {
    if (channel === "WECHAT") {
      return health?.wechatPaySimulator
        ? "模拟微信支付（演示）"
        : "微信支付";
    }
    if (channel === "TEST") return "TEST 支付（演示）";
    if (channel === "BANK") return "银行对公转账";
    return channel || "未知渠道";
  };

  const paymentStateDisplay = (state: string) =>
    state === "SUCCEEDED"
      ? "已到账"
      : state === "PENDING"
        ? "待核验"
        : state === "CLOSED"
          ? "已关闭"
          : state;

  const refundStateDisplay = (state: string) =>
    state === "SUCCEEDED"
      ? "已退款"
      : state === "REQUESTED"
        ? "待执行"
        : state === "UNKNOWN"
          ? "待查证重试"
          : state;

  const visiblePayments = payments.filter((p) => {
    if (channelFilter !== "全部渠道" && p.channel !== channelFilter)
      return false;
    if (!query) return true;
    const mName = merchantNames.get(p.merchantId) ?? "";
    return `${p.id}${p.orderId}${p.merchantId}${mName}${p.payeeRef}${p.providerTradeNo ?? ""}`.includes(
      query.trim(),
    );
  });

  const visibleRefunds = refunds.filter((r) => {
    const ch = paymentById.get(r.paymentId)?.channel ?? "";
    if (channelFilter !== "全部渠道" && ch !== channelFilter) return false;
    if (!query) return true;
    const mName = merchantNames.get(r.merchantId) ?? "";
    return `${r.id}${r.orderId}${r.paymentId}${r.afterSalesId ?? ""}${r.merchantId}${mName}${r.providerRefundNo ?? ""}`.includes(
      query.trim(),
    );
  });

  const knownMerchantIds = useMemo(() => {
    const ids = new Set<string>();
    merchants.forEach((m) => ids.add(m.id));
    payments.forEach((p) => {
      if (p.merchantId) ids.add(p.merchantId);
    });
    return Array.from(ids);
  }, [merchants, payments]);

  const openTestConfirm = (payment: PlatformPaymentItem) => {
    setModalError("");
    setTestTradeNo(`TEST_FACT_${payment.id.slice(-8)}`);
    setTestModal(payment);
  };

  const submitTestConfirm = async (event: FormEvent) => {
    event.preventDefault();
    if (!testModal) return;
    const providerTradeNo = testTradeNo.trim();
    if (!providerTradeNo) {
      setModalError("请填写外部演示流水号（providerTradeNo）");
      return;
    }
    setActionBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        await api.runCommand("payment.testConfirm", {
          paymentId: testModal.id,
          amountCents: testModal.amountCents,
          payeeRef: testModal.payeeRef,
          providerTradeNo,
        });
        await loadFinanceData();
        onFinanceMutated?.();
      } else {
        setPayments((prev) =>
          prev.map((item) =>
            item.id === testModal.id
              ? { ...item, state: "SUCCEEDED", providerTradeNo }
              : item,
          ),
        );
      }
      onNotify("TEST 演示支付事实已确认，关联订单已入账", "success");
      setTestModal(null);
    } catch (cause) {
      setModalError(
        cause instanceof Error ? cause.message : "测试支付确认失败",
      );
    } finally {
      setActionBusy(false);
    }
  };

  const openBankVerify = (
    payment: PlatformPaymentItem,
    voucher: PlatformVoucherItem,
  ) => {
    setModalError("");
    setBankApprove(true);
    setBankReference("");
    setBankNote("");
    setBankModal({ payment, voucher });
  };

  const submitBankVerify = async (event: FormEvent) => {
    event.preventDefault();
    if (!bankModal) return;
    const rawRef = bankReference.trim();
    const rawNote = bankNote.trim();
    const effectiveReference = bankApprove
      ? rawRef
      : rawRef || (rawNote ? `REJECT:${rawNote}` : "");
    if (!effectiveReference) {
      setModalError(
        bankApprove
          ? "通过核验必须填写真实银行到账流水号（bankReference）"
          : "驳回凭证请填写核验回执或驳回说明",
      );
      return;
    }
    setActionBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        await api.runCommand("payment.verifyBank", {
          voucherId: bankModal.voucher.id,
          approve: bankApprove,
          bankReference: effectiveReference.slice(0, 160),
          amountCents: bankModal.payment.amountCents,
          payeeRef: bankModal.payment.payeeRef,
          receivedAt: new Date().toISOString(),
        });
        await loadFinanceData();
        onFinanceMutated?.();
      }
      onNotify(
        bankApprove
          ? "银行转账到账核验通过，订单已入账"
          : "银行转账凭证已驳回",
        bankApprove ? "success" : "info",
      );
      setBankModal(null);
    } catch (cause) {
      setModalError(
        cause instanceof Error ? cause.message : "银行凭证核验失败",
      );
    } finally {
      setActionBusy(false);
    }
  };

  const openRefundAction = (refund: PlatformRefundItem) => {
    const payment = paymentById.get(refund.paymentId);
    setModalError("");
    setRefundExternalRef(`REF_FACT_${refund.id.slice(-8)}`);
    setRefundModal({ refund, payment });
  };

  const submitRefundAction = async (event: FormEvent) => {
    event.preventDefault();
    if (!refundModal) return;
    const { refund, payment } = refundModal;
    const isWechat = payment?.channel === "WECHAT";
    if (!isWechat && !refundExternalRef.trim()) {
      setModalError("请填写外部退款回执单号（externalReference）");
      return;
    }
    setActionBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        if (isWechat) {
          await api.wechatRefund(refund.id);
        } else {
          await api.runCommand("refund.confirm", {
            refundId: refund.id,
            amountCents: refund.amountCents,
            externalReference: refundExternalRef.trim(),
          });
        }
        await loadFinanceData();
        onFinanceMutated?.();
      } else {
        setRefunds((prev) =>
          prev.map((item) =>
            item.id === refund.id
              ? {
                  ...item,
                  state: "SUCCEEDED",
                  providerRefundNo: isWechat
                    ? "SIMULATED_REFUND_DEMO"
                    : refundExternalRef.trim(),
                }
              : item,
          ),
        );
      }
      onNotify(
        isWechat
          ? health?.wechatPaySimulator
            ? "模拟微信退款已执行成功（演示渠道，未发生真实扣退）"
            : "微信原路退款已执行成功"
          : "退款到账事实已确认",
        "success",
      );
      setRefundModal(null);
    } catch (cause) {
      setModalError(cause instanceof Error ? cause.message : "退款执行失败");
    } finally {
      setActionBusy(false);
    }
  };

  const openReconcileModal = () => {
    const firstMerchant = knownMerchantIds[0] ?? "";
    setModalError("");
    setReconMerchantId(firstMerchant);
    setReconSourceRef(`RECON-${new Date().toISOString().slice(0, 10)}`);
    setReconRows([{ providerTradeNo: "", paidYuan: "", refundedYuan: "0" }]);
    setReconcileOpen(true);
  };

  const prefillReconcileFromSucceeded = () => {
    if (!reconMerchantId) return;
    const succeeded = payments.filter(
      (p) =>
        p.merchantId === reconMerchantId &&
        p.state === "SUCCEEDED" &&
        p.providerTradeNo,
    );
    if (succeeded.length === 0) {
      setReconRows([]);
      onNotify("该商家当前暂无已到账支付单，将以空账单进行零差异对账", "info");
      return;
    }
    setReconRows(
      succeeded.map((p) => ({
        providerTradeNo: String(p.providerTradeNo ?? ""),
        paidYuan: (Number(p.amountCents ?? 0) / 100).toFixed(2),
        refundedYuan: (Number(p.refundedCents ?? 0) / 100).toFixed(2),
      })),
    );
  };

  const submitReconcile = async (event: FormEvent) => {
    event.preventDefault();
    if (!reconMerchantId.trim()) {
      setModalError("请选择或输入要对账的商家 ID");
      return;
    }
    if (!reconSourceRef.trim()) {
      setModalError("请填写外部对账单来源编号（sourceReference）");
      return;
    }
    const cleanRows = reconRows
      .filter((r) => r.providerTradeNo.trim() || r.paidYuan.trim())
      .map((r) => ({
        providerTradeNo: r.providerTradeNo.trim(),
        paidCents: Math.round(Number(r.paidYuan || 0) * 100),
        refundedCents: Math.round(Number(r.refundedYuan || 0) * 100),
      }));
    for (const row of cleanRows) {
      if (
        !row.providerTradeNo ||
        row.paidCents < 0 ||
        row.refundedCents < 0 ||
        row.refundedCents > row.paidCents
      ) {
        setModalError(
          "对账单明细行格式有误：请填写渠道交易号，且已退金额不能大于实收金额",
        );
        return;
      }
    }
    setActionBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        const result = await api.runCommand<
          "finance.reconcile",
          PlatformReconciliationItem
        >("finance.reconcile", {
          merchantId: reconMerchantId.trim(),
          sourceReference: reconSourceRef.trim(),
          rows: cleanRows,
        });
        await loadFinanceData();
        onNotify(
          result.mismatches.length === 0
            ? `对账核对完成（核对 ${result.comparedRows} 笔，账实一致）`
            : `对账发现 ${result.mismatches.length} 项差异，请核查明细`,
          result.mismatches.length === 0 ? "success" : "warning",
        );
      } else {
        onNotify("演示对账单已生成", "success");
      }
      setReconcileOpen(false);
      setTab("reconciliation");
    } catch (cause) {
      setModalError(cause instanceof Error ? cause.message : "对账提交失败");
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="list-page">
      <PageTitle
        eyebrow="PLATFORM FINANCE"
        title="财务与对账工作台"
        desc="集中核验收款事实、执行原路/测试退款与渠道对账。模拟或测试通道仅用于演示验收，不代表真实资金交割。"
        action={
          <div className="page-title-actions">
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
              title={
                canReconcile
                  ? undefined
                  : "需 platform.reconciliation.read 权限方可发起渠道对账"
              }
              onClick={openReconcileModal}
            >
              <Icon name="coins" size={16} />
              发起对账核对
            </button>
          </div>
        }
      />

      {health && (
        <div className="finance-channel-banner" role="status">
          <div className="finance-channel-title">
            <Icon name="shield" size={17} />
            <b>当前服务端资金通道状态</b>
            {!health.liveMode && (
              <span className="sim-tag">演示环境 · 非真实资金</span>
            )}
          </div>
          <div className="finance-channel-pills">
            <span
              className={`channel-pill ${health.wechatPaySimulator ? "is-sim" : health.wechatPayments ? "is-on" : "is-off"}`}
            >
              微信支付：
              {health.wechatPaySimulator
                ? "SIMULATOR 模拟通道（演示，不扣款）"
                : health.wechatPayments
                  ? "WECHAT_V3 正式通道"
                  : "未启用"}
            </span>
            <span
              className={`channel-pill ${health.testPayments && !health.liveMode ? "is-sim" : "is-off"}`}
            >
              TEST 测试通道：
              {health.testPayments && !health.liveMode
                ? "已启用（仅演示财务确认）"
                : "已关闭"}
            </span>
            <span
              className={`channel-pill ${health.bankTransfer ? "is-on" : "is-off"}`}
            >
              银行对公水单核验：{health.bankTransfer ? "已启用" : "未启用"}
            </span>
          </div>
        </div>
      )}

      <div className="order-summary">
        <div>
          <span>待核验收款</span>
          <b>{pendingPaymentsCount}</b>
          <em className={pendingPaymentsCount > 0 ? "warn" : undefined}>
            需核对外部渠道事实
          </em>
        </div>
        <div>
          <span>待执行退款</span>
          <b>{pendingRefundsCount}</b>
          <em className={pendingRefundsCount > 0 ? "danger" : undefined}>
            仅财务可执行出账确认
          </em>
        </div>
        <div>
          <span>已到账总额</span>
          <b>{money(confirmedPaidYuan)}</b>
          <em>已核验支付单累计</em>
        </div>
        <div>
          <span>已退款总额</span>
          <b>{money(confirmedRefundYuan)}</b>
          <em>已完成退款单累计</em>
        </div>
      </div>

      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索支付单号、退款单号、订单号或商家"
          />
        </div>
        <select
          value={channelFilter}
          onChange={(e) => setChannelFilter(e.target.value)}
          aria-label="按支付渠道筛选"
        >
          <option value="全部渠道">全部渠道</option>
          <option value="WECHAT">WECHAT（微信/模拟）</option>
          <option value="TEST">TEST（演示测试）</option>
          <option value="BANK">BANK（银行转账）</option>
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
        </div>

        {tab === "payments" && (
          <>
            <div className="data-table finance-payments-table">
              <div className="data-thead">
                <span>支付单 / 订单</span>
                <span>商家 / 收款引用</span>
                <span>支付渠道</span>
                <span>应收 / 已退</span>
                <span>水单 / 外部单号</span>
                <span>状态</span>
                <span>操作</span>
              </div>
              {visiblePayments.map((payment) => {
                const voucher = latestVoucherByPayment.get(payment.id);
                const blocked = isMakerCheckerBlocked(
                  payment.ownerId,
                  payment.merchantId,
                );
                const testDisabledReason = !canVerify
                  ? "需 platform.payment.verify 权限"
                  : blocked
                    ? "职责分离限制：不能确认本人或所属商家的收款"
                    : api.isLive() &&
                        (!health?.testPayments || health?.liveMode)
                      ? "当前环境未启用 TEST 演示支付通道"
                      : undefined;
                const bankDisabledReason = !canVerify
                  ? "需 platform.payment.verify 权限"
                  : blocked
                    ? "职责分离限制：不能核验本人或所属商家的银行水单"
                    : !voucher || voucher.state !== "SUBMITTED"
                      ? "买家尚未提交待核验的银行水单凭证"
                      : undefined;
                return (
                  <div className="data-tr" key={payment.id}>
                    <span>
                      <b>{payment.id}</b>
                      <small>订单：{payment.orderId}</small>
                    </span>
                    <span>
                      <b>
                        {merchantNames.get(payment.merchantId) ??
                          payment.merchantId}
                      </b>
                      <small>收款：{payment.payeeRef || "—"}</small>
                    </span>
                    <span>
                      <b>{channelDisplay(payment.channel)}</b>
                      {(payment.channel === "TEST" ||
                        (payment.channel === "WECHAT" &&
                          health?.wechatPaySimulator)) && (
                        <small className="warning-text">演示模拟 · 非真实资金</small>
                      )}
                    </span>
                    <span>
                      <strong className="price-text">
                        {money(payment.amountCents / 100)}
                      </strong>
                      {payment.refundedCents > 0 && (
                        <small>已退 {money(payment.refundedCents / 100)}</small>
                      )}
                    </span>
                    <span>
                      {payment.providerTradeNo ? (
                        <>
                          <b>{payment.providerTradeNo}</b>
                          <small>
                            {payment.paidAt
                              ? payment.paidAt.replace("T", " ").slice(0, 16)
                              : "已确认"}
                          </small>
                        </>
                      ) : voucher ? (
                        <>
                          <b>水单：{voucher.id}</b>
                          <small>状态：{voucher.state}</small>
                        </>
                      ) : (
                        <span className="muted-text">待渠道回执</span>
                      )}
                    </span>
                    <span>
                      <StatusBadge status={paymentStateDisplay(payment.state)} />
                    </span>
                    <span className="row-actions">
                      {payment.channel === "TEST" &&
                        payment.state === "PENDING" && (
                          <button
                            type="button"
                            className="link-button link-green"
                            disabled={Boolean(testDisabledReason)}
                            title={testDisabledReason}
                            onClick={() => openTestConfirm(payment)}
                          >
                            确认测试入账
                          </button>
                        )}
                      {payment.channel === "BANK" &&
                        payment.state === "PENDING" && (
                          <button
                            type="button"
                            className="link-button link-blue"
                            disabled={Boolean(bankDisabledReason)}
                            title={bankDisabledReason}
                            onClick={() =>
                              voucher && openBankVerify(payment, voucher)
                            }
                          >
                            核验水单
                          </button>
                        )}
                      {payment.channel === "WECHAT" &&
                        payment.state === "PENDING" && (
                          <button
                            type="button"
                            className="link-button"
                            disabled
                            title="微信/模拟微信支付须由买家端发起预支付与渠道回调验证，财务不可手工置为已付"
                          >
                            待买家端支付
                          </button>
                        )}
                      {payment.state !== "PENDING" && (
                        <span className="muted-text">已闭环</span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
            {visiblePayments.length === 0 && (
              <EmptyState
                title="暂无支付单记录"
                desc="买家发起支付后，支付意图与到账事实将在此展示"
              />
            )}
          </>
        )}

        {tab === "refunds" && (
          <>
            <div className="data-table finance-refunds-table">
              <div className="data-thead">
                <span>退款单 / 关联单据</span>
                <span>所属商家</span>
                <span>原支付渠道</span>
                <span>退款金额</span>
                <span>渠道退款单号</span>
                <span>状态</span>
                <span>操作</span>
              </div>
              {visibleRefunds.map((refund) => {
                const payment = paymentById.get(refund.paymentId);
                const channel = payment?.channel ?? "TEST";
                const isWechat = channel === "WECHAT";
                const actionable =
                  refund.state === "REQUESTED" || refund.state === "UNKNOWN";
                const blocked = isMakerCheckerBlocked(
                  refund.ownerId,
                  refund.merchantId,
                );
                const wechatUnavailable =
                  api.isLive() &&
                  isWechat &&
                  !health?.wechatPayments &&
                  !health?.wechatPaySimulator;
                const disabledReason = !canVerify
                  ? "需 platform.payment.verify 权限"
                  : blocked
                    ? "职责分离限制：不能确认本人或所属商家的退款"
                    : wechatUnavailable
                      ? "当前环境未启用微信/模拟微信退款通道"
                      : undefined;
                return (
                  <div className="data-tr" key={refund.id}>
                    <span>
                      <b>{refund.id}</b>
                      <small>
                        订单：{refund.orderId}
                        {refund.afterSalesId
                          ? ` · 售后：${refund.afterSalesId}`
                          : ""}
                      </small>
                    </span>
                    <span>
                      <b>
                        {merchantNames.get(refund.merchantId) ??
                          refund.merchantId}
                      </b>
                      <small>支付单：{refund.paymentId}</small>
                    </span>
                    <span>
                      <b>{channelDisplay(channel)}</b>
                      {(channel === "TEST" ||
                        (isWechat && health?.wechatPaySimulator)) && (
                        <small className="warning-text">演示模拟 · 非真实资金</small>
                      )}
                    </span>
                    <span>
                      <strong className="price-text">
                        {money(refund.amountCents / 100)}
                      </strong>
                    </span>
                    <span>
                      {refund.providerRefundNo ? (
                        <>
                          <b>{refund.providerRefundNo}</b>
                          <small>
                            {refund.confirmedAt
                              ? refund.confirmedAt
                                  .replace("T", " ")
                                  .slice(0, 16)
                              : "已确认"}
                          </small>
                        </>
                      ) : (
                        <span className="muted-text">待渠道执行</span>
                      )}
                    </span>
                    <span>
                      <StatusBadge status={refundStateDisplay(refund.state)} />
                    </span>
                    <span className="row-actions">
                      {actionable ? (
                        <button
                          type="button"
                          className="link-button link-green"
                          disabled={Boolean(disabledReason)}
                          title={disabledReason}
                          onClick={() => openRefundAction(refund)}
                        >
                          {isWechat
                            ? health?.wechatPaySimulator
                              ? "执行模拟微信退款"
                              : "执行微信退款"
                            : "确认退款完成"}
                        </button>
                      ) : (
                        <span className="muted-text">已完成</span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
            {visibleRefunds.length === 0 && (
              <EmptyState
                title="暂无退款单记录"
                desc="售后申请获批并发起退款单后，财务可在此执行退款确认"
              />
            )}
          </>
        )}

        {tab === "reconciliation" && (
          <>
            {!canReconcile ? (
              <EmptyState
                title="暂无对账记录访问权限"
                desc="需 platform.reconciliation.read 权限方可读取或发起渠道对账"
              />
            ) : (
              <>
                <div className="data-table finance-recon-table">
                  <div className="data-thead">
                    <span>对账批次 ID</span>
                    <span>对账商家</span>
                    <span>外部账单来源</span>
                    <span>比对笔数</span>
                    <span>核对结论</span>
                    <span>差异明细</span>
                    <span>对账时间</span>
                  </div>
                  {reconciliations.map((rec) => (
                    <div className="data-tr" key={rec.id}>
                      <span>
                        <b>{rec.id}</b>
                      </span>
                      <span>
                        <b>
                          {merchantNames.get(rec.merchantId) ?? rec.merchantId}
                        </b>
                        <small>{rec.merchantId}</small>
                      </span>
                      <span>{rec.sourceReference}</span>
                      <span>{rec.comparedRows} 笔</span>
                      <span>
                        <StatusBadge
                          status={
                            rec.mismatches.length === 0
                              ? "账实一致"
                              : `发现差异 (${rec.mismatches.length})`
                          }
                        />
                      </span>
                      <span>
                        {rec.mismatches.length === 0 ? (
                          <span className="muted-text">无差异</span>
                        ) : (
                          <small className="danger-text">
                            {rec.mismatches.join("；")}
                          </small>
                        )}
                      </span>
                      <span className="muted-text">
                        {rec.createdAt.replace("T", " ").slice(0, 16)}
                      </span>
                    </div>
                  ))}
                </div>
                {reconciliations.length === 0 && (
                  <EmptyState
                    title="暂无对账核对记录"
                    desc="点击右上角「发起对账核对」可校验渠道流水与本地已付账单是否一致"
                  />
                )}
              </>
            )}
          </>
        )}
      </div>

      {/* TEST Payment Confirm Modal */}
      {testModal && (
        <div className="modal-backdrop" onClick={() => setTestModal(null)}>
          <div
            className="editor-modal detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">DEMO TEST PAYMENT</span>
                <h2>确认 TEST 演示支付入账</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setTestModal(null)}
                aria-label="关闭弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitTestConfirm}
            >
              <div className="section-tip tip-orange">
                <Icon name="alert" size={17} />
                <span>
                  演示/模拟说明：TEST 通道仅在本地非正式环境（LIVE_MODE=false）可用，用于模拟到账事实，不代表真实银行或微信收款。
                </span>
              </div>
              <dl className="detail-kv-grid">
                <div>
                  <dt>支付单号</dt>
                  <dd>{testModal.id}</dd>
                </div>
                <div>
                  <dt>关联订单</dt>
                  <dd>{testModal.orderId}</dd>
                </div>
                <div>
                  <dt>核验金额（分/元）</dt>
                  <dd>
                    {money(testModal.amountCents / 100)}（{testModal.amountCents}{" "}
                    分）
                  </dd>
                </div>
                <div>
                  <dt>收款账户引用（payeeRef）</dt>
                  <dd>{testModal.payeeRef}</dd>
                </div>
              </dl>
              <label className="form-field mt-16">
                <span>
                  测试渠道交易流水号（providerTradeNo） <em>*</em>
                </span>
                <input
                  value={testTradeNo}
                  onChange={(e) => setTestTradeNo(e.target.value)}
                  placeholder="例如：TEST_FACT_20261122_01"
                />
              </label>
              {modalError && (
                <div className="form-error">
                  <Icon name="alert" size={15} />
                  <span>{modalError}</span>
                </div>
              )}
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setTestModal(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={actionBusy}
                >
                  {actionBusy ? "提交中…" : "确认模拟入账"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bank Voucher Verify Modal */}
      {bankModal && (
        <div className="modal-backdrop" onClick={() => setBankModal(null)}>
          <div
            className="editor-modal detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">BANK VOUCHER VERIFICATION</span>
                <h2>核验银行对公转账凭证</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setBankModal(null)}
                aria-label="关闭弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitBankVerify}
            >
              <div className="section-tip">
                <Icon name="shield" size={17} />
                <span>
                  水单截图仅作线索参考；请务必与企业网银实际到账金额、收款户名及银行回单号核对一致后再确认通过。
                </span>
              </div>
              <dl className="detail-kv-grid">
                <div>
                  <dt>凭证编号</dt>
                  <dd>{bankModal.voucher.id}</dd>
                </div>
                <div>
                  <dt>支付单 / 订单</dt>
                  <dd>
                    {bankModal.payment.id} / {bankModal.payment.orderId}
                  </dd>
                </div>
                <div>
                  <dt>应到账金额</dt>
                  <dd>{money(bankModal.payment.amountCents / 100)}</dd>
                </div>
                <div>
                  <dt>收款账户引用</dt>
                  <dd>{bankModal.payment.payeeRef}</dd>
                </div>
                <div className="full">
                  <dt>买家付款备注</dt>
                  <dd>{bankModal.voucher.payerNote || "—"}</dd>
                </div>
                {voucherPreviewUrls.length > 0 && (
                  <div className="full">
                    <dt>买家提交水单图片</dt>
                    <dd className="voucher-preview-row">
                      {voucherPreviewUrls.map((url, idx) => (
                        <img
                          key={url}
                          src={url}
                          alt={`转账水单凭证 ${idx + 1}`}
                          className="voucher-preview-img"
                        />
                      ))}
                    </dd>
                  </div>
                )}
              </dl>
              <div className="segmented modal-segmented mt-16">
                <button
                  type="button"
                  className={bankApprove ? "selected" : ""}
                  onClick={() => setBankApprove(true)}
                >
                  核验到账通过
                </button>
                <button
                  type="button"
                  className={!bankApprove ? "selected" : ""}
                  onClick={() => setBankApprove(false)}
                >
                  驳回水单凭证
                </button>
              </div>
              <div className="form-grid mt-14">
                <label className="form-field">
                  <span>
                    {bankApprove ? "银行回单流水号" : "核验回执 / 驳回编号"}{" "}
                    <em>*</em>
                  </span>
                  <input
                    value={bankReference}
                    onChange={(e) => setBankReference(e.target.value)}
                    placeholder={
                      bankApprove
                        ? "例如：BANK_20261122_88901"
                        : "例如：VOUCHER_UNMATCHED"
                    }
                  />
                </label>
                <label className="form-field">
                  <span>核验备注说明</span>
                  <input
                    value={bankNote}
                    onChange={(e) => setBankNote(e.target.value)}
                    placeholder="选填，记录网银核对情况"
                  />
                </label>
              </div>
              {modalError && (
                <div className="form-error">
                  <Icon name="alert" size={15} />
                  <span>{modalError}</span>
                </div>
              )}
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setBankModal(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={actionBusy}
                >
                  {actionBusy
                    ? "提交中…"
                    : bankApprove
                      ? "确认到账并放行订单"
                      : "确认驳回水单"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Refund Execution / Confirmation Modal */}
      {refundModal && (
        <div className="modal-backdrop" onClick={() => setRefundModal(null)}>
          <div
            className="editor-modal detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">REFUND EXECUTION</span>
                <h2>
                  {refundModal.payment?.channel === "WECHAT"
                    ? health?.wechatPaySimulator
                      ? "执行模拟微信原路退款（演示）"
                      : "执行微信支付原路退款"
                    : "确认退款到账事实"}
                </h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setRefundModal(null)}
                aria-label="关闭弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form
              className="editor-body detail-modal-body"
              onSubmit={submitRefundAction}
            >
              {(refundModal.payment?.channel === "TEST" ||
                (refundModal.payment?.channel === "WECHAT" &&
                  health?.wechatPaySimulator)) && (
                <div className="section-tip tip-orange">
                  <Icon name="alert" size={17} />
                  <span>
                    演示/模拟说明：当前通过模拟渠道执行退款，将按真实状态机校验单号与额度并更新订单/售后状态，但不发生真实资金划拨。
                  </span>
                </div>
              )}
              <dl className="detail-kv-grid">
                <div>
                  <dt>退款单号</dt>
                  <dd>{refundModal.refund.id}</dd>
                </div>
                <div>
                  <dt>关联订单 / 售后单</dt>
                  <dd>
                    {refundModal.refund.orderId}
                    {refundModal.refund.afterSalesId
                      ? ` / ${refundModal.refund.afterSalesId}`
                      : ""}
                  </dd>
                </div>
                <div>
                  <dt>原支付单 / 渠道</dt>
                  <dd>
                    {refundModal.refund.paymentId}（
                    {channelDisplay(refundModal.payment?.channel)}）
                  </dd>
                </div>
                <div>
                  <dt>应退金额（权威额度）</dt>
                  <dd>
                    {money(refundModal.refund.amountCents / 100)}（
                    {refundModal.refund.amountCents} 分）
                  </dd>
                </div>
              </dl>
              {refundModal.payment?.channel !== "WECHAT" && (
                <label className="form-field mt-16">
                  <span>
                    外部退款回执单号（externalReference） <em>*</em>
                  </span>
                  <input
                    value={refundExternalRef}
                    onChange={(e) => setRefundExternalRef(e.target.value)}
                    placeholder="例如：REF_FACT_20261122_01"
                  />
                </label>
              )}
              {modalError && (
                <div className="form-error">
                  <Icon name="alert" size={15} />
                  <span>{modalError}</span>
                </div>
              )}
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setRefundModal(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={actionBusy}
                >
                  {actionBusy
                    ? "执行中…"
                    : refundModal.payment?.channel === "WECHAT"
                      ? health?.wechatPaySimulator
                        ? "确认执行模拟微信退款"
                        : "确认执行微信退款"
                      : "确认退款完成"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reconciliation Modal */}
      {reconcileOpen && (
        <div className="modal-backdrop" onClick={() => setReconcileOpen(false)}>
          <div
            className="editor-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">STATEMENT RECONCILIATION</span>
                <h2>发起渠道账单对账（finance.reconcile）</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setReconcileOpen(false)}
                aria-label="关闭弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form className="editor-body" onSubmit={submitReconcile}>
              <div className="form-grid">
                <label className="form-field">
                  <span>
                    对账商家 ID <em>*</em>
                  </span>
                  {knownMerchantIds.length > 0 ? (
                    <select
                      value={reconMerchantId}
                      onChange={(e) => setReconMerchantId(e.target.value)}
                    >
                      {knownMerchantIds.map((id) => (
                        <option key={id} value={id}>
                          {merchantNames.get(id)
                            ? `${merchantNames.get(id)} (${id})`
                            : id}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={reconMerchantId}
                      onChange={(e) => setReconMerchantId(e.target.value)}
                      placeholder="输入商家 ID，例如 mer_..."
                    />
                  )}
                </label>
                <label className="form-field">
                  <span>
                    外部对账单来源编号 <em>*</em>
                  </span>
                  <input
                    value={reconSourceRef}
                    onChange={(e) => setReconSourceRef(e.target.value)}
                    placeholder="例如：WX-SIM-STATEMENT-20261122"
                  />
                </label>
              </div>
              <div className="form-section-title row-title">
                <span>渠道对账明细行（按渠道流水号比对实收与已退金额）</span>
                <div className="row-actions">
                  <button
                    type="button"
                    className="link-button"
                    onClick={prefillReconcileFromSucceeded}
                  >
                    从已到账支付单填入（演示辅助）
                  </button>
                  <button
                    type="button"
                    className="link-button link-blue"
                    onClick={() =>
                      setReconRows((prev) => [
                        ...prev,
                        { providerTradeNo: "", paidYuan: "", refundedYuan: "0" },
                      ])
                    }
                  >
                    + 新增明细行
                  </button>
                </div>
              </div>
              <div className="tier-table">
                <div className="tier-row tier-head">
                  <span>渠道交易号（providerTradeNo）</span>
                  <span>实收金额（元）</span>
                  <span>已退金额（元）</span>
                </div>
                {reconRows.map((row, idx) => (
                  <div className="tier-row" key={idx}>
                    <input
                      value={row.providerTradeNo}
                      onChange={(e) =>
                        setReconRows((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, providerTradeNo: e.target.value }
                              : item,
                          ),
                        )
                      }
                      placeholder="例如：SIMULATED_TX_..."
                    />
                    <input
                      value={row.paidYuan}
                      onChange={(e) =>
                        setReconRows((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, paidYuan: e.target.value }
                              : item,
                          ),
                        )
                      }
                      placeholder="0.00"
                    />
                    <div className="row-actions">
                      <input
                        className="flex-1"
                        value={row.refundedYuan}
                        onChange={(e) =>
                          setReconRows((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? { ...item, refundedYuan: e.target.value }
                                : item,
                            ),
                          )
                        }
                        placeholder="0.00"
                      />
                      {reconRows.length > 0 && (
                        <button
                          type="button"
                          className="link-button link-red"
                          onClick={() =>
                            setReconRows((prev) =>
                              prev.filter((_, i) => i !== idx),
                            )
                          }
                        >
                          删除
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {reconRows.length === 0 && (
                  <div className="empty-inline compact-empty">
                    当前无渠道流水行，提交后将核查该商家是否存在未登记的本地已到账支付单。
                  </div>
                )}
              </div>
              {modalError && (
                <div className="form-error">
                  <Icon name="alert" size={15} />
                  <span>{modalError}</span>
                </div>
              )}
              <div className="modal-footer modal-form-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setReconcileOpen(false)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={actionBusy}
                >
                  {actionBusy ? "比对中…" : "提交对账核对"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
