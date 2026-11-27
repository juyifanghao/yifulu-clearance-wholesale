import { useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type {
  HealthStatus,
  PlatformPaymentItem,
  PlatformRefundItem,
  ToastMessage,
} from "../../types";
import { ModalDialog } from "../../components/Overlays";
import { CopyId, EmptyState, Icon, StatusBadge, money } from "../../components/ui";
import {
  financeRefundStateDisplay,
  paymentChannelDisplay,
} from "../../constants/domainLabels";

const toLocalDateTimeInputValue = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

export function RefundsSection({
  visibleRefunds,
  paymentById,
  merchantNames,
  health,
  canVerify,
  currentUserId,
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
  currentUserId?: string;
  isMakerCheckerBlocked: (ownerId: string, merchantId: string) => boolean;
  onMutated: () => Promise<void>;
  onDemoRefundConfirmed: (
    refundId: string,
    providerRefundNo: string,
    providerRefundedAt?: string | null,
  ) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [refundModal, setRefundModal] = useState<{
    refund: PlatformRefundItem;
    payment?: PlatformPaymentItem;
  } | null>(null);
  const [refundExternalRef, setRefundExternalRef] = useState("");
  const [refundedAtInput, setRefundedAtInput] = useState("");
  const [initialRefundedAtInput, setInitialRefundedAtInput] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const openRefundAction = (refund: PlatformRefundItem) => {
    const payment = paymentById.get(refund.paymentId);
    const nowInput = toLocalDateTimeInputValue(new Date());
    setModalError("");
    setRefundExternalRef(`REF_FACT_${refund.id.slice(-8)}`);
    setRefundedAtInput(nowInput);
    setInitialRefundedAtInput(nowInput);
    setRefundModal({ refund, payment });
  };

  const submitRefundAction = async (event: FormEvent) => {
    event.preventDefault();
    if (!refundModal) return;
    const { refund, payment } = refundModal;
    const isWechat = payment?.channel === "WECHAT";
    if (!isWechat && !refundExternalRef.trim()) {
      setModalError("请填写银行或渠道退款回执单号");
      return;
    }
    let isoRefundedAt: string | null = null;
    if (!isWechat) {
      const trimmedTime = refundedAtInput.trim();
      if (!trimmedTime) {
        if (payment?.channel === "BANK" && health?.liveMode) {
          setModalError("正式环境确认银行退款请填写银行回单退款成功时间");
          return;
        }
      } else {
        let parsedMs = Date.parse(trimmedTime);
        if (Number.isNaN(parsedMs)) {
          setModalError("请填写有效的退款成功时间");
          return;
        }
        if (payment?.paidAt) {
          const paidMs = Date.parse(payment.paidAt);
          if (
            !Number.isNaN(paidMs) &&
            parsedMs < paidMs &&
            paidMs <= Date.now() + 5_000 &&
            Math.floor(parsedMs / 60_000) === Math.floor(paidMs / 60_000)
          ) {
            parsedMs = paidMs;
          }
        }
        isoRefundedAt = new Date(parsedMs).toISOString();
      }
    }
    setActionBusy(true);
    setModalError("");
    try {
      let wechatExecuting = false;
      if (api.isLive()) {
        if (isWechat) {
          const result = (await api.wechatRefund(refund.id)) as
            | { state?: string }
            | undefined;
          wechatExecuting = result?.state === "EXECUTING";
        } else {
          await api.runCommand("refund.confirm", {
            refundId: refund.id,
            amountCents: refund.amountCents,
            externalReference: refundExternalRef.trim(),
            refundedAt: isoRefundedAt,
          });
        }
        await onMutated();
      } else {
        onDemoRefundConfirmed(
          refund.id,
          isWechat ? "SIMULATED_REFUND_DEMO" : refundExternalRef.trim(),
          isoRefundedAt,
        );
      }
      onNotify(
        isWechat
          ? wechatExecuting
            ? "已提交微信退款申请，正在原路退回中"
            : health?.wechatPaySimulator
              ? "模拟微信退款已执行完成（演示通道，未发生真实扣退）"
              : "微信原路退款已执行完成"
          : "退款打款回执已核验确认",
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
          <span>原付款渠道</span>
          <span>应退金额</span>
          <span>退款回执单号</span>
          <span>状态</span>
          <span>操作</span>
        </div>
        {visibleRefunds.map((refund) => {
          const payment = paymentById.get(refund.paymentId);
          const channel = payment?.channel ?? "TEST";
          const isWechat = channel === "WECHAT";
          const actionable =
            refund.state === "REQUESTED" ||
            refund.state === "EXECUTING" ||
            refund.state === "UNKNOWN";
          const blocked = isMakerCheckerBlocked(
            refund.ownerId,
            refund.merchantId,
          );
          const selfRequestedBlocked = Boolean(
            currentUserId &&
              refund.state === "REQUESTED" &&
              refund.requestedBy &&
              refund.requestedBy === currentUserId,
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
              : selfRequestedBlocked
                ? "本人发起的退款需另一位财务复核"
                : wechatUnavailable
                  ? "当前未启用微信退款通道"
                  : undefined;
          return (
            <div className="data-tr" key={refund.id}>
              <span>
                <CopyId id={refund.id} />
                <small>
                  订单 <CopyId id={refund.orderId} />
                  {!refund.afterSalesId && refund.id.startsWith("late_")
                    ? " · 迟到款冲正"
                    : ""}
                </small>
                {refund.requestedBy && (
                  <small>
                    申请人 <CopyId id={refund.requestedBy} />
                  </small>
                )}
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
                      {refund.providerRefundedAt
                        ? `渠道退回 ${refund.providerRefundedAt.replace("T", " ").slice(0, 16)}`
                        : refund.confirmedAt
                          ? refund.confirmedAt.replace("T", " ").slice(0, 16)
                          : "已确认"}
                    </small>
                    {refund.providerRefundedAt &&
                      refund.confirmedAt &&
                      refund.providerRefundedAt.slice(0, 16) !==
                        refund.confirmedAt.slice(0, 16) && (
                        <small>
                          入账确认{" "}
                          {refund.confirmedAt.replace("T", " ").slice(0, 16)}
                        </small>
                      )}
                  </>
                ) : (
                  <span className="muted-text">待执行退款</span>
                )}
                {refund.authorizedBy && (
                  <small>
                    复核人 <CopyId id={refund.authorizedBy} />
                  </small>
                )}
              </span>
              <span>
                <StatusBadge status={financeRefundStateDisplay(refund.state)} />
              </span>
              <span className="row-actions">
                {actionable ? (
                  <>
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
                    {selfRequestedBlocked && (
                      <small className="warning-text">
                        本人发起的退款需另一位财务复核
                      </small>
                    )}
                  </>
                ) : (
                  <span className="muted-text">—</span>
                )}
              </span>
            </div>
          );
        })}
      </div>
      {visibleRefunds.length === 0 && (
        <EmptyState
          title="暂无退款单记录"
          desc="售后审核通过并生成退款申请单后将在此展示"
        />
      )}

      <ModalDialog
        open={Boolean(refundModal)}
        dirty={Boolean(
          refundModal &&
            (refundExternalRef.trim() !==
              `REF_FACT_${refundModal.refund.id.slice(-8)}` ||
              refundedAtInput !== initialRefundedAtInput),
        )}
        busy={actionBusy}
        title={
          refundModal?.payment?.channel === "WECHAT"
            ? health?.wechatPaySimulator
              ? "执行模拟微信原路退款"
              : "执行微信支付原路退款"
            : "确认退款打款完成"
        }
        subtitle={
          refundModal
            ? `所属商家：${merchantNames.get(refundModal.refund.merchantId) ?? "入驻商家"}`
            : undefined
        }
        onClose={() => !actionBusy && setRefundModal(null)}
      >
        {refundModal && (
          <form onSubmit={submitRefundAction}>
            {(refundModal.payment?.channel === "TEST" ||
              (refundModal.payment?.channel === "WECHAT" &&
                health?.wechatPaySimulator)) && (
              <div className="section-tip tip-orange">
                <Icon name="alert" size={17} />
                <span>模拟资金通道 · 不发生真实资金划拨</span>
              </div>
            )}
            <dl className="detail-kv-grid">
              <div>
                <dt>退款单编号</dt>
                <dd>
                  <CopyId id={refundModal.refund.id} />
                </dd>
              </div>
              <div>
                <dt>关联订单</dt>
                <dd className="inline-badge-dd">
                  <CopyId id={refundModal.refund.orderId} />
                  {refundModal.refund.afterSalesId && (
                    <CopyId id={refundModal.refund.afterSalesId} />
                  )}
                </dd>
              </div>
              <div>
                <dt>原收款单与渠道</dt>
                <dd className="inline-badge-dd">
                  <CopyId id={refundModal.refund.paymentId} />
                  <span>
                    {paymentChannelDisplay(
                      refundModal.payment?.channel,
                      health?.wechatPaySimulator,
                    )}
                  </span>
                </dd>
              </div>
              <div>
                <dt>核定应退金额</dt>
                <dd>
                  <strong className="price-text">
                    {money(refundModal.refund.amountCents / 100)}
                  </strong>
                </dd>
              </div>
              {refundModal.refund.requestedBy && (
                <div>
                  <dt>申请人</dt>
                  <dd>
                    <CopyId id={refundModal.refund.requestedBy} />
                  </dd>
                </div>
              )}
              {refundModal.refund.authorizedBy && (
                <div>
                  <dt>复核人</dt>
                  <dd>
                    <CopyId id={refundModal.refund.authorizedBy} />
                  </dd>
                </div>
              )}
            </dl>
            {refundModal.payment?.channel !== "WECHAT" && (
              <>
                <label className="form-field mt-14">
                  <span>
                    退款回执流水号 <em>*</em>
                  </span>
                  <input
                    value={refundExternalRef}
                    onChange={(e) => setRefundExternalRef(e.target.value)}
                    placeholder="例如：REF_FACT_20261124_01"
                  />
                </label>
                <label className="form-field mt-10">
                  <span>
                    渠道实际退款成功时间
                    {refundModal.payment?.channel === "BANK" &&
                      health?.liveMode && (
                        <>
                          {" "}
                          <em>*</em>
                        </>
                      )}
                  </span>
                  <input
                    type="datetime-local"
                    step={1}
                    value={refundedAtInput}
                    onChange={(e) => setRefundedAtInput(e.target.value)}
                  />
                </label>
              </>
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
        )}
      </ModalDialog>
    </>
  );
}
