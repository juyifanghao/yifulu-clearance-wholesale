import { useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type {
  HealthStatus,
  PlatformPaymentItem,
  PlatformRefundItem,
  ToastMessage,
} from "../../types";
import { CopyId, EmptyState, Icon, StatusBadge, money } from "../../components/ui";
import {
  financeRefundStateDisplay,
  paymentChannelDisplay,
} from "../../constants/domainLabels";

export function RefundsSection({
  visibleRefunds,
  paymentById,
  merchantNames,
  health,
  canVerify,
  isMakerCheckerBlocked,
  onMutated,
  onDemoRefundConfirmed,
  onNotify,
}: {
  visibleRefunds: PlatformRefundItem[];
  paymentById: Map<string, PlatformPaymentItem>;
  merchantNames: Map<string, string>;
  health: HealthStatus | null;
  canVerify: boolean;
  isMakerCheckerBlocked: (ownerId: string, merchantId: string) => boolean;
  onMutated: () => Promise<void>;
  onDemoRefundConfirmed: (refundId: string, providerRefundNo: string) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [refundModal, setRefundModal] = useState<{
    refund: PlatformRefundItem;
    payment?: PlatformPaymentItem;
  } | null>(null);
  const [refundExternalRef, setRefundExternalRef] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");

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
      setModalError("请填写退款回执单号");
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
        await onMutated();
      } else {
        onDemoRefundConfirmed(
          refund.id,
          isWechat ? "SIMULATED_REFUND_DEMO" : refundExternalRef.trim(),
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

  return (
    <>
      <div className="data-table finance-refunds-table">
        <div className="data-thead">
          <span>退款单 / 关联订单</span>
          <span>所属商家</span>
          <span>退款渠道</span>
          <span>退款金额</span>
          <span>退款回执单号</span>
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
            ? "需财务核验权限"
            : blocked
              ? "不能确认本人或所属商家的退款"
              : wechatUnavailable
                ? "当前未启用微信退款通道"
                : undefined;
          return (
            <div className="data-tr" key={refund.id}>
              <span>
                <CopyId id={refund.id} />
                <small>
                  订单 <CopyId id={refund.orderId} />
                </small>
              </span>
              <span>
                <b>{merchantNames.get(refund.merchantId) ?? "入驻商家"}</b>
                <small>
                  收款单 <CopyId id={refund.paymentId} />
                </small>
              </span>
              <span>
                <b>
                  {paymentChannelDisplay(channel, health?.wechatPaySimulator)}
                </b>
                {(channel === "TEST" ||
                  (isWechat && health?.wechatPaySimulator)) && (
                  <small className="warning-text">模拟通道 · 非真实资金</small>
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
                    <CopyId id={refund.providerRefundNo} />
                    <small>
                      {refund.confirmedAt
                        ? refund.confirmedAt.replace("T", " ").slice(0, 16)
                        : "已确认"}
                    </small>
                  </>
                ) : (
                  <span className="muted-text">待执行退款</span>
                )}
              </span>
              <span>
                <StatusBadge status={financeRefundStateDisplay(refund.state)} />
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
          desc="售后批准并提交退款申请后将展示在此处"
        />
      )}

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
                    {paymentChannelDisplay(
                      refundModal.payment?.channel,
                      health?.wechatPaySimulator,
                    )}
                    ）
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
                    退款回执单号 <em>*</em>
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
    </>
  );
}
