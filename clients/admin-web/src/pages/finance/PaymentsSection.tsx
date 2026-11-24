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
  EvidenceImage,
  ModalDialog,
  PresetReasonPills,
} from "../../components/Overlays";
import { CopyId, EmptyState, Icon, StatusBadge, money } from "../../components/ui";
import {
  CLOSE_UNPAID_PRESETS,
  REVERSE_LATE_PRESETS,
  financePaymentStateDisplay,
  formatPayeeAccount,
  paymentChannelDisplay,
} from "../../constants/domainLabels";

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
  const [bankNote, setBankNote] = useState("");

  const [closeModal, setCloseModal] = useState<PlatformPaymentItem | null>(
    null,
  );
  const [closeReference, setCloseReference] = useState("");

  const [reverseModal, setReverseModal] = useState<PlatformPaymentItem | null>(
    null,
  );
  const [reverseReason, setReverseReason] = useState("");
  const [reverseRefundRef, setReverseRefundRef] = useState("");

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
        await onMutated();
      }
      onNotify(
        bankApprove
          ? "银行对公转账核验通过，关联订单已入账放行"
          : "银行转账水单已驳回，已通知买家核实重传",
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
    setReverseRefundRef("");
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
    const externalRef = reverseRefundRef.trim();
    const canDirectConfirm =
      reverseModal.channel === "BANK" ||
      (!health?.liveMode && reverseModal.channel === "TEST");
    setActionBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        const createdRefund = await api.runCommand<
          "payment.reverseLate",
          PlatformRefundItem
        >("payment.reverseLate", {
          orderId: reverseModal.orderId,
          reason: reasonText,
        });
        if (canDirectConfirm && externalRef) {
          await api.runCommand("refund.confirm", {
            refundId: createdRefund.id,
            amountCents: createdRefund.amountCents,
            externalReference: externalRef,
          });
          await onMutated();
          onNotify("迟到款冲正退款单已登记并确认原路退回闭环", "success");
        } else {
          await onMutated();
          onNotify(
            reverseModal.channel === "WECHAT"
              ? "已登记迟到款冲正退款单，请前往「退款执行」触发微信原路退款"
              : "已登记迟到款冲正退款单，打款后可在「退款执行」回填退款流水号",
            "success",
          );
        }
      } else {
        onNotify("迟到款冲正退款已登记", "success");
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

  return (
    <>
      <div className="finance-subfilter-bar">
        {(
          [
            { key: "ALL", label: "全部收款", count: visiblePayments.length },
            { key: "PENDING", label: "待核验入账", count: counts.pending },
            { key: "CLOSING", label: "待核实关单", count: counts.closing },
            { key: "EXCEPTION", label: "迟到款异常", count: counts.exception },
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
              ? "职责分离限制：不能操作本人或所属商家的账款单据"
              : undefined;
          const testDisabledReason =
            verifyPermOrMakerReason ??
            (api.isLive() && (!health?.testPayments || health?.liveMode)
              ? "当前未启用测试收款通道"
              : undefined);
          const bankDisabledReason = !canVerify
            ? "当前账号暂无财务核验权限"
            : blocked
              ? "不能核验本人或所属商家的转账凭证"
              : !voucher || voucher.state !== "SUBMITTED"
                ? "买家尚未提交转账水单"
                : undefined;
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
                        ? payment.paidAt.replace("T", " ").slice(0, 16)
                        : "已确认"}
                    </small>
                  </>
                ) : voucher ? (
                  <>
                    <CopyId id={voucher.id} />
                    <small>
                      {voucher.state === "SUBMITTED" ? "待核验水单" : "已审核"}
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
                {payment.channel === "BANK" && payment.state === "PENDING" && (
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
                    登记迟到款冲正退款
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
                {payment.state !== "PENDING" && !lateException && (
                  <span className="muted-text">已闭环</span>
                )}
                {lateException && lateRefund?.state === "SUCCEEDED" && (
                  <span className="muted-text">已冲正闭环</span>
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
        subtitle="仅限沙箱演示流程使用，不代表真实银行或微信资金入账（非真实资金）"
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
              <div>
                <dt>收款单编号</dt>
                <dd>
                  <CopyId id={testModal.id} />
                </dd>
              </div>
              <div>
                <dt>关联订单</dt>
                <dd>
                  <CopyId id={testModal.orderId} />
                </dd>
              </div>
              <div>
                <dt>核验入账金额</dt>
                <dd>
                  <strong className="price-text">
                    {money(testModal.amountCents / 100)}
                  </strong>
                </dd>
              </div>
              <div>
                <dt>目标结算账户</dt>
                <dd>{formatPayeeAccount(testModal.payeeRef)}</dd>
              </div>
            </dl>
            <label className="form-field mt-14">
              <span>
                模拟渠道流水号 <em>*</em>
              </span>
              <input
                value={testTradeNo}
                onChange={(e) => setTestTradeNo(e.target.value)}
                placeholder="例如：TEST_FACT_20261124_01"
              />
            </label>
            {modalError && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{modalError}</span>
              </div>
            )}
            <div className="modal-form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={actionBusy}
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
        )}
      </ModalDialog>

      {/* Bank Voucher Verification Right Drawer */}
      <Drawer
        open={Boolean(bankModal)}
        width="lg"
        dirty={Boolean(bankReference.trim() || bankNote.trim())}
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
              <span>
                买家水单截图仅作核对线索，请务必核实企业网银实际入账金额与收款账户一致后再放行。
              </span>
            </div>

            {bankModal.voucher.evidenceIds.length > 0 && (
              <div className="mb-14">
                {bankModal.voucher.evidenceIds.map((evId, idx) => (
                  <EvidenceImage
                    key={evId}
                    evidenceId={evId}
                    alt={`银行转账水单 ${idx + 1}`}
                    label={`买家上传的银行回单凭证 ${bankModal.voucher.evidenceIds.length > 1 ? `#${idx + 1}` : ""}（点击放大核对）`}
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
                <dd className="inline-badge-dd">
                  <CopyId id={closeModal.id} />
                  <span>/</span>
                  <CopyId id={closeModal.orderId} />
                </dd>
              </div>
              <div>
                <dt>核对金额与结算户</dt>
                <dd>
                  <strong className="price-text">
                    {money(closeModal.amountCents / 100)}
                  </strong>{" "}
                  · {formatPayeeAccount(closeModal.payeeRef)}
                </dd>
              </div>
            </dl>
            <PresetReasonPills
              options={CLOSE_UNPAID_PRESETS}
              value={closeReference}
              onSelect={setCloseReference}
              label="常用核实说明："
            />
            <label className="form-field mt-10">
              <span>
                未到账核实凭据 / 说明 <em>*</em>
              </span>
              <textarea
                rows={3}
                value={closeReference}
                onChange={(e) => setCloseReference(e.target.value)}
                placeholder="请记录网银流水核查时间与未到账核对结论"
              />
            </label>
            {modalError && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{modalError}</span>
              </div>
            )}
            <div className="modal-form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={actionBusy}
                onClick={() => setCloseModal(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="btn btn-danger"
                disabled={actionBusy}
              >
                {actionBusy ? "执行中…" : "确认未付并关单释库"}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Reverse Late Payment Modal (payment.reverseLate) */}
      <ModalDialog
        open={Boolean(reverseModal)}
        title="登记迟到款冲正退款"
        subtitle="该订单已逾期关闭或释放库存，买家迟到款入账需全额原路退回"
        dirty={Boolean(
          reverseModal &&
            (reverseReason.trim() !== REVERSE_LATE_PRESETS[0] ||
              reverseRefundRef.trim().length > 0),
        )}
        busy={actionBusy}
        onClose={() => !actionBusy && setReverseModal(null)}
      >
        {reverseModal && (
          <form onSubmit={submitReverseLate}>
            <dl className="detail-kv-grid mb-14">
              <div>
                <dt>收款单 / 关联订单</dt>
                <dd className="inline-badge-dd">
                  <CopyId id={reverseModal.id} />
                  <span>/</span>
                  <CopyId id={reverseModal.orderId} />
                </dd>
              </div>
              <div>
                <dt>冲正应退总额</dt>
                <dd>
                  <strong className="price-text">
                    {money(reverseModal.amountCents / 100)}
                  </strong>
                </dd>
              </div>
            </dl>
            <PresetReasonPills
              options={REVERSE_LATE_PRESETS}
              value={reverseReason}
              onSelect={setReverseReason}
              label="常用冲正原因："
            />
            <label className="form-field mt-10">
              <span>
                迟到款冲正原因说明 <em>*</em>
              </span>
              <textarea
                rows={2}
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="请填写逾期收款或库存已释放需原路退回的说明"
              />
            </label>
            {(reverseModal.channel === "BANK" ||
              (!health?.liveMode && reverseModal.channel === "TEST")) && (
              <label className="form-field mt-10">
                <span>渠道冲正退款回执号（选填，填写后同步完成退款确认）</span>
                <input
                  value={reverseRefundRef}
                  onChange={(e) => setReverseRefundRef(e.target.value)}
                  placeholder="已打款退回可直接填写网银/测试退款流水号；留空则生成待退单"
                />
              </label>
            )}
            {modalError && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{modalError}</span>
              </div>
            )}
            <div className="modal-form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={actionBusy}
                onClick={() => setReverseModal(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={actionBusy}
              >
                {actionBusy
                  ? "登记中…"
                  : reverseRefundRef.trim()
                    ? "登记冲正并确认退回"
                    : "确认登记冲正退款"}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>
    </>
  );
}
