import { useEffect, useState, type FormEvent } from "react";
import { toLocalDateTimeInputValue } from "../../../domain/dateTime";
import { resolveFinanceMerchantName } from "../../../domain/financeMerchant";
import { formatMoneyFromCents } from "../../../domain/money";
import { api } from "../../../services/api";
import type {
  HealthStatus,
  PlatformPaymentItem,
  PlatformRefundItem,
  ToastMessage,
} from "../../../types";
import { ModalDialog } from "../../../components/Overlays";
import { CopyId, Icon } from "../../../components/ui";
import { paymentChannelDisplay } from "../../../constants/domainLabels";
import { useFinanceWriteGuard } from "../../../utils/useFinanceWriteGuard";

export interface RefundModalTarget {
  refund: PlatformRefundItem;
  payment?: PlatformPaymentItem;
}

export function RefundConfirmAndCancelModals({
  refundModal,
  cancelModal,
  merchantNames,
  health,
  onCloseRefund,
  onCloseCancel,
  onMutated,
  onDemoRefundConfirmed,
  onNotify,
}: {
  refundModal: RefundModalTarget | null;
  cancelModal: PlatformRefundItem | null;
  merchantNames: Map<string, string>;
  health: HealthStatus | null;
  onCloseRefund: () => void;
  onCloseCancel: () => void;
  onMutated: () => Promise<void>;
  onDemoRefundConfirmed: (
    refundId: string,
    providerRefundNo: string,
    refundedAt: string | null,
  ) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [refundExternalRef, setRefundExternalRef] = useState("");
  const [refundedAtInput, setRefundedAtInput] = useState("");
  const [initialRefundedAtInput, setInitialRefundedAtInput] = useState("");
  const [cancelReasonInput, setCancelReasonInput] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const { runExclusive } = useFinanceWriteGuard();

  useEffect(() => {
    if (!refundModal) return;
    const nowInput = toLocalDateTimeInputValue(new Date());
    setModalError("");
    setRefundExternalRef(`REF_FACT_${refundModal.refund.id.slice(-8)}`);
    setRefundedAtInput(nowInput);
    setInitialRefundedAtInput(nowInput);
  }, [refundModal]);

  useEffect(() => {
    if (!cancelModal) return;
    setModalError("");
    setCancelReasonInput("");
  }, [cancelModal]);

  const submitRefundAction = (event: FormEvent) => {
    event.preventDefault();
    if (!refundModal) return;
    const { refund, payment } = refundModal;
    if (api.isLive() && !payment) {
      setModalError("原收款单渠道信息尚未加载完成，请关闭弹窗刷新账单后再试");
      return;
    }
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
    const externalRef = refundExternalRef.trim();
    setModalError("");
    void runExclusive(setActionBusy, async ({ isMounted }) => {
      let wechatExecuting = false;
      if (api.isLive()) {
        if (isWechat) {
          const result = (await api.wechatRefund(refund.id)) as { state?: string } | undefined;
          wechatExecuting = result?.state === "EXECUTING";
        } else {
          await api.runCommand("refund.confirm", {
            refundId: refund.id, amountCents: refund.amountCents,
            externalReference: externalRef, refundedAt: isoRefundedAt,
          });
        }
        if (!isMounted()) return;
        await onMutated();
      } else {
        onDemoRefundConfirmed(refund.id, isWechat ? "SIMULATED_REFUND_DEMO" : externalRef, isoRefundedAt);
      }
      if (!isMounted()) return;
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
      onCloseRefund();
    }, (cause) => setModalError(cause instanceof Error ? cause.message : "退款执行失败"));
  };

  const submitCancelRefund = (event: FormEvent) => {
    event.preventDefault();
    if (!cancelModal) return;
    const target = cancelModal;
    const trimmedReason = cancelReasonInput.trim();
    if (!trimmedReason) { setModalError("请填写取消零出金退款单的核实原因"); return; }
    setModalError("");
    void runExclusive(setActionBusy, async ({ isMounted }) => {
      if (api.isLive()) {
        await api.runCommand("refund.cancel", { refundId: target.id, reason: trimmedReason });
        if (!isMounted()) return;
        await onMutated();
      }
      if (!isMounted()) return;
      onNotify("已取消零出金退款单并释放订单冻结退款预算", "success");
      onCloseCancel();
    }, (cause) => setModalError(cause instanceof Error ? cause.message : "取消退款单失败"));
  };

  return (
    <>
      <ModalDialog
        open={Boolean(refundModal)}
        dirty={Boolean(
          refundModal &&
            refundModal.payment?.channel !== "WECHAT" &&
            (refundExternalRef.trim() !== `REF_FACT_${refundModal.refund.id.slice(-8)}` ||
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
            ? `所属商家：${resolveFinanceMerchantName(refundModal.refund, merchantNames)}`
            : undefined
        }
        onClose={() => !actionBusy && onCloseRefund()}
      >
        {refundModal && (
          <form onSubmit={submitRefundAction}>
            {(refundModal.payment?.channel === "TEST" ||
              (refundModal.payment?.channel === "WECHAT" && health?.wechatPaySimulator)) && (
              <div className="section-tip tip-orange">
                <Icon name="alert" size={17} />
                <span>模拟资金通道 · 不发生真实资金划拨</span>
              </div>
            )}
            <dl className="detail-kv-grid">
              <div><dt>退款单编号</dt><dd><CopyId id={refundModal.refund.id} /></dd></div>
              <div>
                <dt>关联订单</dt>
                <dd className="inline-badge-dd">
                  <CopyId id={refundModal.refund.orderId} />
                  {refundModal.refund.afterSalesId && <CopyId id={refundModal.refund.afterSalesId} />}
                </dd>
              </div>
              <div>
                <dt>原收款单与渠道</dt>
                <dd className="inline-badge-dd">
                  <CopyId id={refundModal.refund.paymentId} />
                  <span>{paymentChannelDisplay(refundModal.payment?.channel, health?.wechatPaySimulator)}</span>
                </dd>
              </div>
              <div>
                <dt>核定应退金额</dt>
                <dd><strong className="price-text">{formatMoneyFromCents(refundModal.refund.amountCents)}</strong></dd>
              </div>
              {refundModal.refund.requestedBy && (
                <div><dt>申请人</dt><dd><CopyId id={refundModal.refund.requestedBy} /></dd></div>
              )}
              {refundModal.refund.authorizedBy && (
                <div><dt>复核人</dt><dd><CopyId id={refundModal.refund.authorizedBy} /></dd></div>
              )}
            </dl>
            {refundModal.payment?.channel !== "WECHAT" && (
              <>
                <label className="form-field mt-14">
                  <span>退款回执流水号 <em>*</em></span>
                  <input value={refundExternalRef} onChange={(e) => setRefundExternalRef(e.target.value)} placeholder="例如：REF_FACT_20261124_01" />
                </label>
                <label className="form-field mt-10">
                  <span>
                    渠道实际退款成功时间
                    {refundModal.payment?.channel === "BANK" && health?.liveMode && <> <em>*</em></>}
                  </span>
                  <input type="datetime-local" step={1} value={refundedAtInput} onChange={(e) => setRefundedAtInput(e.target.value)} />
                </label>
              </>
            )}
            {modalError && <div className="form-error"><Icon name="alert" size={15} /><span>{modalError}</span></div>}
            <div className="modal-form-actions">
              <button type="button" className="btn btn-secondary" disabled={actionBusy} onClick={onCloseRefund}>取消</button>
              <button type="submit" className="btn btn-primary" disabled={actionBusy}>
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

      <ModalDialog
        open={Boolean(cancelModal)}
        dirty={Boolean(cancelReasonInput.trim())}
        busy={actionBusy}
        title="取消零出金退款单并释放冻结额度"
        subtitle={cancelModal ? `退款单：${cancelModal.id} · 订单：${cancelModal.orderId}` : undefined}
        onClose={() => !actionBusy && onCloseCancel()}
      >
        {cancelModal && (
          <form onSubmit={submitCancelRefund}>
            <div className="section-tip tip-orange">
              <Icon name="alert" size={17} />
              <span>
                仅确认外部渠道未发生任何真实退款划扣（待执行或微信已确认关闭）时可取消；取消后将关闭关联售后单并释放订单冻结退款预算。
              </span>
            </div>
            <label className="form-field mt-10">
              <span>取消核实说明 <em>*</em></span>
              <textarea rows={2} value={cancelReasonInput} onChange={(e) => setCancelReasonInput(e.target.value)} placeholder="填写核实零出金及买卖双方协商取消原因" />
            </label>
            {modalError && <div className="form-error mt-10"><Icon name="alert" size={15} /><span>{modalError}</span></div>}
            <div className="modal-form-actions">
              <button type="button" className="btn btn-secondary" disabled={actionBusy} onClick={onCloseCancel}>返回</button>
              <button type="submit" className="btn btn-primary" disabled={actionBusy}>{actionBusy ? "取消处理中…" : "确认取消并释放预算"}</button>
            </div>
          </form>
        )}
      </ModalDialog>
    </>
  );
}
