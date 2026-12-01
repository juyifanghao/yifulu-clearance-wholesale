import { useCallback, useMemo, useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type {
  HealthStatus,
  PlatformPaymentItem,
  PlatformRefundItem,
  PlatformVoucherItem,
  ToastMessage,
} from "../../types";
import {
  Drawer,
  ModalDialog,
  PresetReasonPills,
} from "../../components/Overlays";
import { EvidenceImage } from "../../components/EvidenceImage";
import { BankClaimModal } from "../../components/BankClaimModal";
import { CopyId, EmptyState, Icon, StatusBadge, money } from "../../components/ui";
import {
  CLOSE_UNPAID_PRESETS,
  REVERSE_LATE_PRESETS,
  financePaymentStateDisplay,
  formatPayeeAccount,
  formatShanghaiDateTime,
  paymentChannelDisplay,
} from "../../constants/domainLabels";

const toLocalDateTimeInputValue = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

const BANK_REJECT_PRESETS = [
  "企业网银暂未查到对应到账流水，请核实转账状态后重新提交",
  "上传的转账回单截图模糊，无法识别银行流水号与金额",
  "水单实付金额与订单应付金额不一致，请核对后联系客服",
  "收款户名或收款账号填写有误，请核实后重新提交有效回单",
];

export function PaymentsSection({
  visiblePayments,
  latestVoucherByPayment,
  orderStateById,
  lateRefundByOrderId,
  merchantNames,
  health,
  canVerify,
  isMakerCheckerBlocked,
  onMutated,
  onDemoPaymentConfirmed,
  onDemoPaymentClosed,
  onSwitchTab,
  onNotify,
}: {
  visiblePayments: PlatformPaymentItem[];
  latestVoucherByPayment: Map<string, PlatformVoucherItem>;
  orderStateById?: Map<string, string>;
  lateRefundByOrderId?: Map<string, PlatformRefundItem>;
  merchantNames: Map<string, string>;
  health: HealthStatus | null;
  canVerify: boolean;
  isMakerCheckerBlocked: (ownerId: string, merchantId: string) => boolean;
  onMutated: () => Promise<void>;
  onDemoPaymentConfirmed: (paymentId: string, providerTradeNo: string) => void;
  onDemoPaymentClosed?: (paymentId: string, orderId: string) => void;
  onSwitchTab?: (tab: "refunds") => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [subFilter, setSubFilter] = useState<
    "ALL" | "PENDING" | "CLOSING" | "EXCEPTION" | "SUCCEEDED"
  >("ALL");
  const [testModal, setTestModal] = useState<PlatformPaymentItem | null>(null);
  const [testTradeNo, setTestTradeNo] = useState("");
  const [bankModal, setBankModal] = useState<{
    payment: PlatformPaymentItem;
    voucher: PlatformVoucherItem;
  } | null>(null);
  const [bankApprove, setBankApprove] = useState(true);
  const [bankReference, setBankReference] = useState("");
  const [bankAmountYuan, setBankAmountYuan] = useState("");
  const [bankReceivedAt, setBankReceivedAt] = useState("");
  const [initialBankReceivedAt, setInitialBankReceivedAt] = useState("");
  const [bankNote, setBankNote] = useState("");

  const [closeModal, setCloseModal] = useState<PlatformPaymentItem | null>(
    null,
  );
  const [closeReference, setCloseReference] = useState("");

  const [reverseModal, setReverseModal] = useState<PlatformPaymentItem | null>(
    null,
  );
  const [reverseReason, setReverseReason] = useState("");
  const [claimModalState, setClaimModalState] = useState<{
    open: boolean;
    preset: PlatformPaymentItem | null;
  }>({ open: false, preset: null });

  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const isClosingPayment = useCallback(
    (payment: PlatformPaymentItem): boolean =>
      orderStateById?.get(payment.orderId) === "CLOSING" &&
      payment.state === "PENDING" &&
      (payment.channel === "BANK" || payment.channel === "TEST"),
    [orderStateById],
  );

  const isLateExceptionPayment = useCallback(
    (payment: PlatformPaymentItem): boolean =>
      orderStateById?.get(payment.orderId) === "PAYMENT_EXCEPTION" &&
      payment.state === "SUCCEEDED",
    [orderStateById],
  );

  const counts = useMemo(
    () => ({
      pending: visiblePayments.filter(
        (p) => p.state === "PENDING" && !isClosingPayment(p),
      ).length,
      closing: visiblePayments.filter(isClosingPayment).length,
      exception: visiblePayments.filter(
        (p) =>
          isLateExceptionPayment(p) &&
          lateRefundByOrderId?.get(p.orderId)?.state !== "SUCCEEDED",
      ).length,
      succeeded: visiblePayments.filter((p) => p.state === "SUCCEEDED").length,
    }),
    [visiblePayments, isClosingPayment, isLateExceptionPayment, lateRefundByOrderId],
  );

  const filteredPayments = useMemo(() => {
    if (subFilter === "PENDING") {
      return visiblePayments.filter(
        (p) => p.state === "PENDING" && !isClosingPayment(p),
      );
    }
    if (subFilter === "CLOSING") {
      return visiblePayments.filter(isClosingPayment);
    }
    if (subFilter === "EXCEPTION") {
      return visiblePayments.filter(isLateExceptionPayment);
    }
    if (subFilter === "SUCCEEDED") {
      return visiblePayments.filter((p) => p.state === "SUCCEEDED");
    }
    return visiblePayments;
  }, [visiblePayments, subFilter, isClosingPayment, isLateExceptionPayment]);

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
      setModalError("请填写测试交易流水号");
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
        await onMutated();
      } else {
        onDemoPaymentConfirmed(testModal.id, providerTradeNo);
      }
      onNotify("测试收款已确认入账（模拟通道，非真实资金）", "success");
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
    const nowInput = toLocalDateTimeInputValue(new Date());
    setModalError("");
    setBankApprove(true);
    setBankReference("");
    setBankAmountYuan((Number(payment.amountCents ?? 0) / 100).toFixed(2));
    setBankReceivedAt(nowInput);
    setInitialBankReceivedAt(nowInput);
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
      : rawNote
        ? `REJECT:${rawNote}`
        : rawRef;
    if (!effectiveReference) {
      setModalError(
        bankApprove
          ? "核验通过请填写企业网银到账回单流水号"
          : "驳回水单请选择或填写明确的驳回原因",
      );
      return;
    }
    let verifiedAmountCents = bankModal.payment.amountCents;
    let isoReceivedAt: string | null = null;
    if (bankApprove) {
      verifiedAmountCents = Math.round(Number(bankAmountYuan || 0) * 100);
      if (!Number.isFinite(verifiedAmountCents) || verifiedAmountCents <= 0) {
        setModalError("请填写大于 0 的银行实收金额（元）");
        return;
      }
      const trimmedReceivedAt = bankReceivedAt.trim();
      const receivedMs = Date.parse(trimmedReceivedAt);
      if (!trimmedReceivedAt || Number.isNaN(receivedMs)) {
        setModalError("请填写有效的银行回单实际到账时间");
        return;
      }
      isoReceivedAt = new Date(receivedMs).toISOString();
    }
    setActionBusy(true);
    setModalError("");
    try {
      let orderBecamePaymentException = false;
      if (api.isLive()) {
        await api.runCommand("payment.verifyBank", {
          voucherId: bankModal.voucher.id,
          approve: bankApprove,
          bankReference: effectiveReference.slice(0, 160),
          amountCents: verifiedAmountCents,
          payeeRef: bankModal.payment.payeeRef,
          receivedAt: isoReceivedAt,
          note: rawNote ? rawNote.slice(0, 500) : null,
        });
        if (bankApprove) {
          const latestOrd = await api
            .resource<{ state?: string }>("orders", bankModal.payment.orderId)
            .catch(() => null);
          orderBecamePaymentException =
            latestOrd?.state === "PAYMENT_EXCEPTION";
        }
        await onMutated();
      }
      if (!bankApprove) {
        onNotify("银行转账水单已驳回，已通知买家核实重传", "info");
      } else if (orderBecamePaymentException) {
        onNotify(
          "银行到账已登记，因超过锁库截止时间已转入异常收款（请由另一财务复核退款）",
          "warning",
        );
      } else {
        onNotify("银行对公转账核验通过，关联订单已入账放行", "success");
      }
      setBankModal(null);
    } catch (cause) {
      setModalError(
        cause instanceof Error ? cause.message : "银行凭证核验失败",
      );
    } finally {
      setActionBusy(false);
    }
  };

  const openCloseUnpaid = (payment: PlatformPaymentItem) => {
    setModalError("");
    setCloseReference(CLOSE_UNPAID_PRESETS[0]);
    setCloseModal(payment);
  };

  const submitCloseUnpaid = async (event: FormEvent) => {
    event.preventDefault();
    if (!closeModal) return;
    const refText = closeReference.trim();
    if (!refText) {
      setModalError("请填写未到账核实说明或网银流水核查凭据");
      return;
    }
    setActionBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        await api.runCommand("payment.closeUnpaid", {
          orderId: closeModal.orderId,
          paymentId: closeModal.id,
          bankCheckReference: refText.slice(0, 200),
        });
        await onMutated();
      } else {
        onDemoPaymentClosed?.(closeModal.id, closeModal.orderId);
      }
      onNotify("已确认未付并关闭超时/取消订单，锁定库存已释放", "success");
      setCloseModal(null);
    } catch (cause) {
      setModalError(
        cause instanceof Error ? cause.message : "关闭未付订单失败",
      );
    } finally {
      setActionBusy(false);
    }
  };

  const openReverseLate = (payment: PlatformPaymentItem) => {
    setModalError("");
    setReverseReason(REVERSE_LATE_PRESETS[0]);
    setReverseModal(payment);
  };

  const submitReverseLate = async (event: FormEvent) => {
    event.preventDefault();
    if (!reverseModal) return;
    const reasonText = reverseReason.trim();
    if (!reasonText) {
      setModalError("请填写迟到款冲正退款原因说明");
      return;
    }
    setActionBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        await api.runCommand<"payment.reverseLate", PlatformRefundItem>(
          "payment.reverseLate",
          {
            orderId: reverseModal.orderId,
            reason: reasonText,
          },
        );
        await onMutated();
        onNotify(
          "已登记逾期冲正退款申请，请由另一位财务在「退款执行」复核处理",
          "success",
        );
      } else {
        onNotify("逾期退款已登记", "success");
      }
      setReverseModal(null);
    } catch (cause) {
      setModalError(
        cause instanceof Error ? cause.message : "登记迟到款冲正失败",
      );
    } finally {
      setActionBusy(false);
    }
  };

  const bankTransferDisabledReason =
    api.isLive() && health !== null && health.bankTransfer === false
      ? "当前环境未启用银行对公转账通道"
      : undefined;

  return (
    <>
      <div className="finance-subfilter-bar">
        {(
          [
            { key: "ALL", label: "全部收款", count: visiblePayments.length },
            { key: "PENDING", label: "待核验入账", count: counts.pending },
            { key: "CLOSING", label: "待核实关单", count: counts.closing },
            { key: "EXCEPTION", label: "逾期到账", count: counts.exception },
            { key: "SUCCEEDED", label: "已到账", count: counts.succeeded },
          ] as const
        ).map((pill) => (
          <button
            key={pill.key}
            type="button"
            className={`quick-pill ${subFilter === pill.key ? "is-active" : ""}`}
            onClick={() => setSubFilter(pill.key)}
          >
            {pill.label}（{pill.count}）
          </button>
        ))}
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          disabled={!canVerify || Boolean(bankTransferDisabledReason)}
          title={!canVerify ? "需财务核验权限" : bankTransferDisabledReason}
          onClick={() => setClaimModalState({ open: true, preset: null })}
        >
          登记无水单银行到账
        </button>
      </div>
      <div className="data-table finance-payments-table">
        <div className="data-thead">
          <span>收款单 / 订单</span>
          <span>收款商家与账户</span>
          <span>收款渠道</span>
          <span>应收/实收金额</span>
          <span>渠道流水 / 水单</span>
          <span>状态</span>
          <span>操作</span>
        </div>
        {filteredPayments.map((payment) => {
          const voucher = latestVoucherByPayment.get(payment.id);
          const closingOrder = isClosingPayment(payment);
          const lateException = isLateExceptionPayment(payment);
          const lateRefund = lateException
            ? lateRefundByOrderId?.get(payment.orderId)
            : undefined;
          const blocked = isMakerCheckerBlocked(
            payment.ownerId,
            payment.merchantId,
          );
          const verifyPermOrMakerReason = !canVerify
            ? "需财务核验权限"
            : blocked
              ? "不能操作本人或所属商家的账款单据"
              : undefined;
          const testDisabledReason =
            verifyPermOrMakerReason ??
            (api.isLive() && (!health?.testPayments || health?.liveMode)
              ? "当前未启用测试收款通道"
              : undefined);
          const showBankVerify =
            payment.channel === "BANK" &&
            (payment.state === "PENDING" ||
              (payment.state === "CLOSED" &&
                (voucher?.state === "SUBMITTED" || voucher?.state === "CLOSED")));
          const showBankClaim =
            payment.channel === "BANK" &&
            (payment.state === "CLOSED" || payment.state === "PENDING") &&
            (!voucher ||
              (voucher.state !== "SUBMITTED" &&
                !(payment.state === "CLOSED" && voucher.state === "CLOSED")));
          const bankDisabledReason = !canVerify
            ? "当前账号暂无财务核验权限"
            : blocked
              ? "不能核验本人或所属商家的转账凭证"
              : !voucher ||
                  (voucher.state !== "SUBMITTED" &&
                    !(payment.state === "CLOSED" && voucher.state === "CLOSED"))
                ? "买家尚未提交转账水单"
                : bankTransferDisabledReason;
          return (
            <div className="data-tr" key={payment.id}>
              <span>
                <CopyId id={payment.id} />
                <small>
                  订单 <CopyId id={payment.orderId} />
                </small>
              </span>
              <span>
                <b>{merchantNames.get(payment.merchantId) ?? "入驻商家"}</b>
                <small>{formatPayeeAccount(payment.payeeRef)}</small>
              </span>
              <span>
                <b>
                  {paymentChannelDisplay(
                    payment.channel,
                    health?.wechatPaySimulator,
                  )}
                </b>
                {(payment.channel === "TEST" ||
                  (payment.channel === "WECHAT" &&
                    health?.wechatPaySimulator)) && (
                  <small className="warning-text">模拟通道 · 非真实资金</small>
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
                    <CopyId id={payment.providerTradeNo} />
                    <small>
                      {payment.paidAt
                        ? formatShanghaiDateTime(payment.paidAt)
                        : "已确认"}
                    </small>
                  </>
                ) : voucher ? (
                  <>
                    <CopyId id={voucher.id} />
                    <small>
                      {voucher.state === "SUBMITTED" ? "待核验水单" : "已审核"}
                      {voucher.submittedAt
                        ? ` · ${formatShanghaiDateTime(voucher.submittedAt)}`
                        : ""}
                    </small>
                  </>
                ) : (
                  <span className="muted-text">待付款回执</span>
                )}
              </span>
              <span>
                <StatusBadge
                  status={
                    closingOrder
                      ? "待核实关单"
                      : lateException
                        ? lateRefund?.state === "SUCCEEDED"
                          ? "异常已退回"
                          : lateRefund
                            ? "冲正待打款"
                            : "付款异常"
                        : financePaymentStateDisplay(payment.state)
                  }
                  tone={
                    closingOrder
                      ? "orange"
                      : lateException
                        ? lateRefund?.state === "SUCCEEDED"
                          ? "green"
                          : lateRefund
                            ? "orange"
                            : "red"
                        : undefined
                  }
                />
              </span>
              <span className="row-actions">
                {closingOrder && (
                  <button
                    type="button"
                    className="link-button link-orange"
                    disabled={Boolean(verifyPermOrMakerReason)}
                    title={verifyPermOrMakerReason}
                    onClick={() => openCloseUnpaid(payment)}
                  >
                    关闭超时未付单
                  </button>
                )}
                {payment.channel === "TEST" && payment.state === "PENDING" && (
                  <button
                    type="button"
                    className="link-button link-green"
                    disabled={Boolean(testDisabledReason)}
                    title={testDisabledReason}
                    onClick={() => openTestConfirm(payment)}
                  >
                    确认模拟入账
                  </button>
                )}
                {showBankVerify && (
                  <button
                    type="button"
                    className="link-button link-blue"
                    disabled={Boolean(bankDisabledReason)}
                    title={bankDisabledReason}
                    onClick={() => voucher && openBankVerify(payment, voucher)}
                  >
                    核验水单
                  </button>
                )}
                {showBankClaim && (
                  <button
                    type="button"
                    className="link-button link-green"
                    disabled={Boolean(verifyPermOrMakerReason ?? bankTransferDisabledReason)}
                    title={verifyPermOrMakerReason ?? bankTransferDisabledReason}
                    onClick={() => setClaimModalState({ open: true, preset: payment })}
                  >
                    登记无水单银行到账
                  </button>
                )}
                {payment.channel === "WECHAT" &&
                  payment.state === "PENDING" && (
                    <span className="muted-text">待买家付款</span>
                  )}
                {lateException && !lateRefund && (
                  <button
                    type="button"
                    className="link-button link-red"
                    disabled={Boolean(verifyPermOrMakerReason)}
                    title={verifyPermOrMakerReason}
                    onClick={() => openReverseLate(payment)}
                  >
                    退回逾期到账
                  </button>
                )}
                {lateException &&
                  lateRefund &&
                  lateRefund.state !== "SUCCEEDED" && (
                    <button
                      type="button"
                      className="link-button link-orange"
                      onClick={() => onSwitchTab?.("refunds")}
                    >
                      去执行退款
                    </button>
                  )}
                {payment.state !== "PENDING" &&
                  !lateException &&
                  !showBankVerify &&
                  !showBankClaim && (
                    <span className="muted-text">—</span>
                  )}
                {lateException && lateRefund?.state === "SUCCEEDED" && (
                  <span className="muted-text">—</span>
                )}
              </span>
            </div>
          );
        })}
      </div>
      {filteredPayments.length === 0 && (
        <EmptyState
          title="暂无匹配收款单记录"
          desc="切换上方状态筛选或等待买家发起订单付款"
        />
      )}

      {/* Test Payment Confirm Modal */}
      <ModalDialog
        open={Boolean(testModal)}
        title="确认测试收款入账"
        subtitle="沙箱演示，非真实资金"
        dirty={Boolean(
          testModal &&
            testTradeNo.trim() !== `TEST_FACT_${testModal.id.slice(-8)}`,
        )}
        busy={actionBusy}
        onClose={() => !actionBusy && setTestModal(null)}
      >
        {testModal && (
          <form onSubmit={submitTestConfirm}>
            <dl className="detail-kv-grid">
              <div><dt>收款单编号</dt><dd><CopyId id={testModal.id} /></dd></div>
              <div><dt>关联订单</dt><dd><CopyId id={testModal.orderId} /></dd></div>
              <div>
                <dt>核验入账金额</dt>
                <dd><strong className="price-text">{money(testModal.amountCents / 100)}</strong></dd>
              </div>
              <div><dt>目标结算账户</dt><dd>{formatPayeeAccount(testModal.payeeRef)}</dd></div>
            </dl>
            <label className="form-field mt-14">
              <span>模拟渠道流水号 <em>*</em></span>
              <input value={testTradeNo} onChange={(e) => setTestTradeNo(e.target.value)} placeholder="例如：TEST_FACT_20261124_01" />
            </label>
            {modalError && <div className="form-error"><Icon name="alert" size={15} /><span>{modalError}</span></div>}
            <div className="modal-form-actions">
              <button type="button" className="btn btn-secondary" disabled={actionBusy} onClick={() => setTestModal(null)}>取消</button>
              <button type="submit" className="btn btn-primary" disabled={actionBusy}>{actionBusy ? "提交中…" : "确认模拟入账"}</button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Bank Voucher Verification Right Drawer */}
      <Drawer
        open={Boolean(bankModal)}
        width="lg"
        dirty={Boolean(
          bankModal &&
            (bankReference.trim() ||
              bankNote.trim() ||
              bankReceivedAt !== initialBankReceivedAt ||
              bankAmountYuan.trim() !==
                (Number(bankModal.payment.amountCents ?? 0) / 100).toFixed(2)),
        )}
        busy={actionBusy}
        title="核验银行对公转账水单"
        subtitle={
          bankModal
            ? `收款商家：${merchantNames.get(bankModal.payment.merchantId) ?? "入驻商家"} · 应到账 ${money(bankModal.payment.amountCents / 100)}`
            : undefined
        }
        onClose={() => !actionBusy && setBankModal(null)}
        footer={
          bankModal ? (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={actionBusy}
                onClick={() => setBankModal(null)}
              >
                取消
              </button>
              <button
                type="submit"
                form="bank-verify-form"
                className={`btn ${bankApprove ? "btn-primary" : "btn-danger"}`}
                disabled={actionBusy}
              >
                {actionBusy
                  ? "提交核验中…"
                  : bankApprove
                    ? "确认到账并放行订单"
                    : "确认驳回转账水单"}
              </button>
            </>
          ) : null
        }
      >
        {bankModal && (
          <form id="bank-verify-form" onSubmit={submitBankVerify}>
            <div className="section-tip">
              <Icon name="shield" size={17} />
              <span>核对网银实收后确认</span>
            </div>

            {bankModal.voucher.evidenceIds.length > 0 && (
              <div className="mb-14">
                {bankModal.voucher.evidenceIds.map((evId, idx) => (
                  <EvidenceImage
                    key={evId}
                    evidenceId={evId}
                    alt={`银行转账水单 ${idx + 1}`}
                    label={`银行回单 ${bankModal.voucher.evidenceIds.length > 1 ? `#${idx + 1}` : ""}`}
                    className="mb-10"
                  />
                ))}
              </div>
            )}

            <dl className="detail-kv-grid mb-14">
              <div>
                <dt>水单凭证编号</dt>
                <dd>
                  <CopyId id={bankModal.voucher.id} />
                </dd>
              </div>
              <div>
                <dt>收款单 / 关联订单</dt>
                <dd className="inline-badge-dd">
                  <CopyId id={bankModal.payment.id} />
                  <span>/</span>
                  <CopyId id={bankModal.payment.orderId} />
                </dd>
              </div>
              <div>
                <dt>应到账金额</dt>
                <dd>
                  <strong className="price-text">
                    {money(bankModal.payment.amountCents / 100)}
                  </strong>
                </dd>
              </div>
              <div>
                <dt>收款结算户</dt>
                <dd className="inline-badge-dd">
                  <span>{formatPayeeAccount(bankModal.payment.payeeRef)}</span>
                  <CopyId id={bankModal.payment.payeeRef} />
                </dd>
              </div>
              <div className="full">
                <dt>买家汇款附言 / 备注</dt>
                <dd>{bankModal.voucher.payerNote || "未填写附言"}</dd>
              </div>
            </dl>

            <div className="segmented modal-segmented">
              <button
                type="button"
                className={bankApprove ? "selected" : ""}
                onClick={() => {
                  setBankApprove(true);
                  setModalError("");
                }}
              >
                核验到账通过
              </button>
              <button
                type="button"
                className={!bankApprove ? "selected" : ""}
                onClick={() => {
                  setBankApprove(false);
                  setModalError("");
                }}
              >
                驳回转账水单
              </button>
            </div>

            {bankApprove ? (
              <div className="form-grid mt-14">
                <label className="form-field">
                  <span>
                    企业网银回单流水号 <em>*</em>
                  </span>
                  <input
                    value={bankReference}
                    onChange={(e) => setBankReference(e.target.value)}
                    placeholder="请输入银行实际入账流水号"
                  />
                </label>
                <label className="form-field">
                  <span>
                    银行实收金额（元） <em>*</em>
                  </span>
                  <input
                    value={bankAmountYuan}
                    onChange={(e) => setBankAmountYuan(e.target.value)}
                    placeholder="0.00"
                  />
                </label>
                <label className="form-field">
                  <span>
                    银行回单实际到账时间 <em>*</em>
                  </span>
                  <input
                    type="datetime-local"
                    step={1}
                    value={bankReceivedAt}
                    onChange={(e) => setBankReceivedAt(e.target.value)}
                  />
                </label>
                <label className="form-field">
                  <span>财务核对备注（选填）</span>
                  <input
                    value={bankNote}
                    onChange={(e) => setBankNote(e.target.value)}
                    placeholder="记录到账银行或核对摘要"
                  />
                </label>
              </div>
            ) : (
              <div className="mt-14">
                <PresetReasonPills
                  options={BANK_REJECT_PRESETS}
                  value={bankNote}
                  onSelect={setBankNote}
                  label="常见驳回原因："
                />
                <label className="form-field mt-10">
                  <span>
                    水单驳回说明 <em>*</em>
                  </span>
                  <textarea
                    rows={3}
                    value={bankNote}
                    onChange={(e) => setBankNote(e.target.value)}
                    placeholder="请说明未到账、金额不符或回单不清晰等具体原因，便于买家重传"
                  />
                </label>
              </div>
            )}

            {modalError && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{modalError}</span>
              </div>
            )}
          </form>
        )}
      </Drawer>

      {/* Close Unpaid Order Modal (payment.closeUnpaid) */}
      <ModalDialog
        open={Boolean(closeModal)}
        title="关闭超时或申请取消的未付款订单"
        subtitle="核实银行结算户确无对应入账后关闭收款单并释放锁定库存"
        dirty={Boolean(
          closeModal && closeReference.trim() !== CLOSE_UNPAID_PRESETS[0],
        )}
        busy={actionBusy}
        onClose={() => !actionBusy && setCloseModal(null)}
      >
        {closeModal && (
          <form onSubmit={submitCloseUnpaid}>
            <dl className="detail-kv-grid mb-14">
              <div>
                <dt>收款单 / 关联订单</dt>
                <dd className="inline-badge-dd"><CopyId id={closeModal.id} /><span>/</span><CopyId id={closeModal.orderId} /></dd>
              </div>
              <div>
                <dt>核对金额与结算户</dt>
                <dd><strong className="price-text">{money(closeModal.amountCents / 100)}</strong> · {formatPayeeAccount(closeModal.payeeRef)}</dd>
              </div>
            </dl>
            <PresetReasonPills options={CLOSE_UNPAID_PRESETS} value={closeReference} onSelect={setCloseReference} label="常用核实说明：" />
            <label className="form-field mt-10">
              <span>未到账核实凭据 / 说明 <em>*</em></span>
              <textarea rows={3} value={closeReference} onChange={(e) => setCloseReference(e.target.value)} placeholder="请记录网银流水核查时间与未到账核对结论" />
            </label>
            {modalError && <div className="form-error"><Icon name="alert" size={15} /><span>{modalError}</span></div>}
            <div className="modal-form-actions">
              <button type="button" className="btn btn-secondary" disabled={actionBusy} onClick={() => setCloseModal(null)}>取消</button>
              <button type="submit" className="btn btn-danger" disabled={actionBusy}>{actionBusy ? "执行中…" : "确认未付并关单"}</button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Reverse Late Payment Modal (payment.reverseLate) */}
      <ModalDialog
        open={Boolean(reverseModal)}
        title="退回逾期到账"
        subtitle="订单已逾期关闭，需全额原路退回"
        dirty={Boolean(reverseModal && reverseReason.trim() !== REVERSE_LATE_PRESETS[0])}
        busy={actionBusy}
        onClose={() => !actionBusy && setReverseModal(null)}
      >
        {reverseModal && (
          <form onSubmit={submitReverseLate}>
            <div className="section-tip tip-orange mb-14">
              <Icon name="shield" size={17} />
              <span>遵循财务双人复核（四眼原则）：当前账号登记逾期冲正后，须由另一位独立财务在「退款执行」中复核确认或触发原路退回。</span>
            </div>
            <dl className="detail-kv-grid mb-14">
              <div>
                <dt>收款单 / 关联订单</dt>
                <dd className="inline-badge-dd"><CopyId id={reverseModal.id} /><span>/</span><CopyId id={reverseModal.orderId} /></dd>
              </div>
              <div>
                <dt>应退金额</dt>
                <dd><strong className="price-text">{money(reverseModal.amountCents / 100)}</strong></dd>
              </div>
            </dl>
            <PresetReasonPills options={REVERSE_LATE_PRESETS} value={reverseReason} onSelect={setReverseReason} label="常用原因：" />
            <label className="form-field mt-10">
              <span>退款原因 <em>*</em></span>
              <textarea rows={2} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} placeholder="填写退款原因" />
            </label>
            {modalError && <div className="form-error"><Icon name="alert" size={15} /><span>{modalError}</span></div>}
            <div className="modal-form-actions">
              <button type="button" className="btn btn-secondary" disabled={actionBusy} onClick={() => setReverseModal(null)}>取消</button>
              <button type="submit" className="btn btn-primary" disabled={actionBusy}>{actionBusy ? "登记中…" : "确认登记退款"}</button>
            </div>
          </form>
        )}
      </ModalDialog>

      <BankClaimModal
        open={claimModalState.open}
        preset={claimModalState.preset}
        onClose={() => setClaimModalState({ open: false, preset: null })}
        onSubmitClaim={async (payload) => {
          let orderBecamePaymentException = false;
          if (api.isLive()) {
            await api.runCommand("payment.claimBank", payload);
            const latestOrd = await api
              .resource<{ state?: string }>("orders", payload.orderId)
              .catch(() => null);
            orderBecamePaymentException =
              latestOrd?.state === "PAYMENT_EXCEPTION";
            await onMutated();
          }
          if (orderBecamePaymentException) {
            onNotify(
              "无水单银行到账已登记，因原订单已超期或关闭已转入异常收款（请由另一财务复核原路退款）",
              "warning",
            );
          } else {
            onNotify("无水单银行对公到账已登记确认，订单收款状态已更新", "success");
          }
        }}
      />
    </>
  );
}
