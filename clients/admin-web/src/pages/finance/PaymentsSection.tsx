import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type {
  HealthStatus,
  PlatformPaymentItem,
  PlatformVoucherItem,
  ToastMessage,
} from "../../types";
import { CopyId, EmptyState, Icon, StatusBadge, money } from "../../components/ui";
import {
  financePaymentStateDisplay,
  formatPayeeAccount,
  paymentChannelDisplay,
} from "../../constants/domainLabels";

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
  const [voucherPreviewUrls, setVoucherPreviewUrls] = useState<string[]>([]);
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");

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
          ? "审核通过请填写银行回单流水号"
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
        await onMutated();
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

  return (
    <>
      <div className="data-table finance-payments-table">
        <div className="data-thead">
          <span>收款单 / 订单</span>
          <span>收款商家与账户</span>
          <span>收款渠道</span>
          <span>实收金额</span>
          <span>渠道流水 / 凭证</span>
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
                ? "买家尚未上传转账凭证"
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
                    确认测试入账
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
                    核验凭证
                  </button>
                )}
                {payment.channel === "WECHAT" &&
                  payment.state === "PENDING" && (
                    <span className="muted-text">待买家付款</span>
                  )}
                {payment.state !== "PENDING" && (
                  <span className="muted-text">已完成</span>
                )}
              </span>
            </div>
          );
        })}
      </div>
      {visiblePayments.length === 0 && (
        <EmptyState
          title="暂无收款单记录"
          desc="买家发起付款后将自动在此展示"
        />
      )}

      {testModal && (
        <div className="modal-backdrop" onClick={() => setTestModal(null)}>
          <div
            className="editor-modal detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">DEMO TEST PAYMENT</span>
                <h2>确认演示测试收款</h2>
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
                  演示说明：测试通道仅用于体验流程，不代表真实银行或微信到账（非真实资金）。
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
                  <dt>收款账户</dt>
                  <dd>{testModal.payeeRef}</dd>
                </div>
              </dl>
              <label className="form-field mt-16">
                <span>
                  测试交易流水号 <em>*</em>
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
                  转账截图仅作参考，请核对企业网银实际到账金额、收款户名及银行回单号一致后再通过。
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
                    <dt>买家上传的转账凭证</dt>
                    <dd className="voucher-preview-row">
                      {voucherPreviewUrls.map((url, idx) => (
                        <img
                          key={url}
                          src={url}
                          alt={`转账凭证 ${idx + 1}`}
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
                  驳回凭证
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
                      : "确认驳回凭证"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
