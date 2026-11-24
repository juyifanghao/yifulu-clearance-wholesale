import { useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type {
  HealthStatus,
  PlatformPaymentItem,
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
  merchantNames,
  health,
  canVerify,
  isMakerCheckerBlocked,
  onMutated,
  onDemoPaymentConfirmed,
  onNotify,
}: {
  visiblePayments: PlatformPaymentItem[];
  latestVoucherByPayment: Map<string, PlatformVoucherItem>;
  merchantNames: Map<string, string>;
  health: HealthStatus | null;
  canVerify: boolean;
  isMakerCheckerBlocked: (ownerId: string, merchantId: string) => boolean;
  onMutated: () => Promise<void>;
  onDemoPaymentConfirmed: (paymentId: string, providerTradeNo: string) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [testModal, setTestModal] = useState<PlatformPaymentItem | null>(null);
  const [testTradeNo, setTestTradeNo] = useState("");
  const [bankModal, setBankModal] = useState<{
    payment: PlatformPaymentItem;
    voucher: PlatformVoucherItem;
  } | null>(null);
  const [bankApprove, setBankApprove] = useState(true);
  const [bankReference, setBankReference] = useState("");
  const [bankNote, setBankNote] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");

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

  return (
    <>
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
        {visiblePayments.map((payment) => {
          const voucher = latestVoucherByPayment.get(payment.id);
          const blocked = isMakerCheckerBlocked(
            payment.ownerId,
            payment.merchantId,
          );
          const testDisabledReason = !canVerify
            ? "需财务核验权限"
            : blocked
              ? "不能确认本人或所属商家的收款"
              : api.isLive() && (!health?.testPayments || health?.liveMode)
                ? "当前未启用测试收款通道"
                : undefined;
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
                  status={financePaymentStateDisplay(payment.state)}
                />
              </span>
              <span className="row-actions">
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
          title="暂无收款单记录"
          desc="买家发起订单付款后将自动在此展示"
        />
      )}

      {/* Test Payment Confirm Modal */}
      <ModalDialog
        open={Boolean(testModal)}
        title="确认测试收款入账"
        subtitle="仅限沙箱演示流程使用，不代表真实银行或微信资金入账（非真实资金）"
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
    </>
  );
}
