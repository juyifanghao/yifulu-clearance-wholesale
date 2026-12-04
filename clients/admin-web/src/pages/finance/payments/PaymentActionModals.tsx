import { useEffect, useState, type FormEvent } from "react";
import { formatMoneyFromCents } from "../../../domain/money";
import { api } from "../../../services/api";
import type {
  PlatformPaymentItem,
  PlatformRefundItem,
  ToastMessage,
} from "../../../types";
import { ModalDialog, PresetReasonPills } from "../../../components/Overlays";
import { CopyId, Icon } from "../../../components/ui";
import {
  CLOSE_UNPAID_PRESETS,
  REVERSE_LATE_PRESETS,
  formatPayeeAccount,
} from "../../../constants/domainLabels";
import { useFinanceWriteGuard } from "../../../utils/useFinanceWriteGuard";

export function PaymentActionModals({
  testModal,
  closeModal,
  reverseModal,
  onCloseTest,
  onCloseUnpaid,
  onCloseReverse,
  onMutated,
  onDemoPaymentConfirmed,
  onDemoPaymentClosed,
  onNotify,
}: {
  testModal: PlatformPaymentItem | null;
  closeModal: PlatformPaymentItem | null;
  reverseModal: PlatformPaymentItem | null;
  onCloseTest: () => void;
  onCloseUnpaid: () => void;
  onCloseReverse: () => void;
  onMutated: () => Promise<void>;
  onDemoPaymentConfirmed: (paymentId: string, providerTradeNo: string) => void;
  onDemoPaymentClosed?: (paymentId: string, orderId: string) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [testTradeNo, setTestTradeNo] = useState("");
  const [closeReference, setCloseReference] = useState("");
  const [reverseReason, setReverseReason] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const { runExclusive } = useFinanceWriteGuard();

  useEffect(() => {
    if (!testModal) return;
    setModalError("");
    setTestTradeNo(`TEST_FACT_${testModal.id.slice(-8)}`);
  }, [testModal]);

  useEffect(() => {
    if (!closeModal) return;
    setModalError("");
    setCloseReference(CLOSE_UNPAID_PRESETS[0]);
  }, [closeModal]);

  useEffect(() => {
    if (!reverseModal) return;
    setModalError("");
    setReverseReason(REVERSE_LATE_PRESETS[0]);
  }, [reverseModal]);

  const submitTestConfirm = (event: FormEvent) => {
    event.preventDefault();
    if (!testModal) return;
    const target = testModal;
    const providerTradeNo = testTradeNo.trim();
    if (!providerTradeNo) { setModalError("请填写测试交易流水号"); return; }
    setModalError("");
    void runExclusive(setActionBusy, async ({ isMounted }) => {
      if (api.isLive()) {
        await api.runCommand("payment.testConfirm", {
          paymentId: target.id, amountCents: target.amountCents, payeeRef: target.payeeRef, providerTradeNo,
        });
        if (!isMounted()) return;
        await onMutated();
      } else {
        onDemoPaymentConfirmed(target.id, providerTradeNo);
      }
      if (!isMounted()) return;
      onNotify("测试收款已确认入账（模拟通道，非真实资金）", "success");
      onCloseTest();
    }, (cause) => setModalError(cause instanceof Error ? cause.message : "测试支付确认失败"));
  };

  const submitCloseUnpaid = (event: FormEvent) => {
    event.preventDefault();
    if (!closeModal) return;
    const target = closeModal;
    const refText = closeReference.trim();
    if (!refText) { setModalError("请填写未到账核实说明或网银流水核查凭据"); return; }
    setModalError("");
    void runExclusive(setActionBusy, async ({ isMounted }) => {
      if (api.isLive()) {
        await api.runCommand("payment.closeUnpaid", {
          orderId: target.orderId, paymentId: target.id, bankCheckReference: refText.slice(0, 200),
        });
        if (!isMounted()) return;
        await onMutated();
      } else {
        onDemoPaymentClosed?.(target.id, target.orderId);
      }
      if (!isMounted()) return;
      onNotify("已确认未付并关闭超时/取消订单，锁定库存已释放", "success");
      onCloseUnpaid();
    }, (cause) => setModalError(cause instanceof Error ? cause.message : "关闭未付订单失败"));
  };

  const submitReverseLate = (event: FormEvent) => {
    event.preventDefault();
    if (!reverseModal) return;
    const target = reverseModal;
    const reasonText = reverseReason.trim();
    if (!reasonText) { setModalError("请填写迟到款冲正退款原因说明"); return; }
    setModalError("");
    void runExclusive(setActionBusy, async ({ isMounted }) => {
      if (api.isLive()) {
        await api.runCommand<"payment.reverseLate", PlatformRefundItem>(
          "payment.reverseLate", { orderId: target.orderId, reason: reasonText },
        );
        if (!isMounted()) return;
        await onMutated();
        if (!isMounted()) return;
        onNotify("已登记逾期冲正退款申请，请由另一位财务在「退款执行」复核处理", "success");
      } else {
        onNotify("逾期退款已登记", "success");
      }
      onCloseReverse();
    }, (cause) => setModalError(cause instanceof Error ? cause.message : "登记迟到款冲正失败"));
  };

  return (
    <>
      <ModalDialog
        open={Boolean(testModal)}
        title="确认测试收款入账"
        subtitle="沙箱演示，非真实资金"
        dirty={Boolean(
          testModal &&
            testTradeNo.trim() !== `TEST_FACT_${testModal.id.slice(-8)}`,
        )}
        busy={actionBusy}
        onClose={() => !actionBusy && onCloseTest()}
      >
        {testModal && (
          <form onSubmit={submitTestConfirm}>
            <dl className="detail-kv-grid">
              <div><dt>收款单编号</dt><dd><CopyId id={testModal.id} /></dd></div>
              <div><dt>关联订单</dt><dd><CopyId id={testModal.orderId} /></dd></div>
              <div>
                <dt>核验入账金额</dt>
                <dd><strong className="price-text">{formatMoneyFromCents(testModal.amountCents)}</strong></dd>
              </div>
              <div><dt>目标结算账户</dt><dd>{formatPayeeAccount(testModal.payeeRef)}</dd></div>
            </dl>
            <label className="form-field mt-14">
              <span>模拟渠道流水号 <em>*</em></span>
              <input value={testTradeNo} onChange={(e) => setTestTradeNo(e.target.value)} placeholder="例如：TEST_FACT_20261124_01" />
            </label>
            {modalError && <div className="form-error"><Icon name="alert" size={15} /><span>{modalError}</span></div>}
            <div className="modal-form-actions">
              <button type="button" className="btn btn-secondary" disabled={actionBusy} onClick={onCloseTest}>取消</button>
              <button type="submit" className="btn btn-primary" disabled={actionBusy}>{actionBusy ? "提交中…" : "确认模拟入账"}</button>
            </div>
          </form>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(closeModal)}
        title="关闭超时或申请取消的未付款订单"
        subtitle="核实银行结算户确无对应入账后关闭收款单并释放锁定库存"
        dirty={Boolean(closeModal && closeReference.trim() !== CLOSE_UNPAID_PRESETS[0])}
        busy={actionBusy}
        onClose={() => !actionBusy && onCloseUnpaid()}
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
                <dd><strong className="price-text">{formatMoneyFromCents(closeModal.amountCents)}</strong> · {formatPayeeAccount(closeModal.payeeRef)}</dd>
              </div>
            </dl>
            <PresetReasonPills options={CLOSE_UNPAID_PRESETS} value={closeReference} onSelect={setCloseReference} label="常用核实说明：" />
            <label className="form-field mt-10">
              <span>未到账核实凭据 / 说明 <em>*</em></span>
              <textarea rows={3} value={closeReference} onChange={(e) => setCloseReference(e.target.value)} placeholder="请记录网银流水核查时间与未到账核对结论" />
            </label>
            {modalError && <div className="form-error"><Icon name="alert" size={15} /><span>{modalError}</span></div>}
            <div className="modal-form-actions">
              <button type="button" className="btn btn-secondary" disabled={actionBusy} onClick={onCloseUnpaid}>取消</button>
              <button type="submit" className="btn btn-danger" disabled={actionBusy}>{actionBusy ? "执行中…" : "确认未付并关单"}</button>
            </div>
          </form>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(reverseModal)}
        title="退回逾期到账"
        subtitle="订单已逾期关闭，需全额原路退回"
        dirty={Boolean(reverseModal && reverseReason.trim() !== REVERSE_LATE_PRESETS[0])}
        busy={actionBusy}
        onClose={() => !actionBusy && onCloseReverse()}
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
                <dd><strong className="price-text">{formatMoneyFromCents(reverseModal.amountCents)}</strong></dd>
              </div>
            </dl>
            <PresetReasonPills options={REVERSE_LATE_PRESETS} value={reverseReason} onSelect={setReverseReason} label="常用原因：" />
            <label className="form-field mt-10">
              <span>退款原因 <em>*</em></span>
              <textarea rows={2} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} placeholder="填写退款原因" />
            </label>
            {modalError && <div className="form-error"><Icon name="alert" size={15} /><span>{modalError}</span></div>}
            <div className="modal-form-actions">
              <button type="button" className="btn btn-secondary" disabled={actionBusy} onClick={onCloseReverse}>取消</button>
              <button type="submit" className="btn btn-primary" disabled={actionBusy}>{actionBusy ? "登记中…" : "确认登记退款"}</button>
            </div>
          </form>
        )}
      </ModalDialog>
    </>
  );
}
