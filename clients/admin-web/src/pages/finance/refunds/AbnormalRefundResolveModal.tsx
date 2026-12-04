import { useEffect, useState, type FormEvent } from "react";
import { toLocalDateTimeInputValue } from "../../../domain/dateTime";
import { resolveFinanceMerchantName } from "../../../domain/financeMerchant";
import { centsToYuanInput, formatMoneyFromCents, parseYuanToCents } from "../../../domain/money";
import type { ToastMessage } from "../../../types";
import { ModalDialog } from "../../../components/Overlays";
import { CopyId, Icon } from "../../../components/ui";
import { useFinanceWriteGuard } from "../../../utils/useFinanceWriteGuard";
import type { RefundModalTarget } from "./RefundConfirmAndCancelModals";

export interface AbnormalRefundSubmitPayload {
  refundId: string;
  offlineReference: string;
  amountCents: number;
  refundedAt: string;
}

export function AbnormalRefundResolveModal({
  target,
  merchantNames,
  onClose,
  onSubmitResolve,
  onNotify,
}: {
  target: RefundModalTarget | null;
  merchantNames: Map<string, string>;
  onClose: () => void;
  onSubmitResolve: (payload: AbnormalRefundSubmitPayload) => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [offlineRefInput, setOfflineRefInput] = useState("");
  const [offlineAmountYuan, setOfflineAmountYuan] = useState("");
  const [offlineRefundedAt, setOfflineRefundedAt] = useState("");
  const [initialOfflineRefundedAt, setInitialOfflineRefundedAt] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const { runExclusive } = useFinanceWriteGuard();

  useEffect(() => {
    if (!target) return;
    const nowInput = toLocalDateTimeInputValue(new Date());
    setModalError("");
    setOfflineRefInput("");
    setOfflineAmountYuan(centsToYuanInput(target.refund.amountCents));
    setOfflineRefundedAt(nowInput);
    setInitialOfflineRefundedAt(nowInput);
  }, [target]);

  const submitAbnormalResolve = (event: FormEvent) => {
    event.preventDefault();
    if (!target) return;
    const { refund, payment } = target;
    const trimmedRef = offlineRefInput.trim();
    if (!trimmedRef) {
      setModalError("请填写线下打款银行流水或转账凭证号");
      return;
    }
    const amountCents = parseYuanToCents(offlineAmountYuan);
    if (amountCents === null || amountCents <= 0) {
      setModalError("请填写大于 0 的实际线下退款金额（元）");
      return;
    }
    const trimmedTime = offlineRefundedAt.trim();
    let parsedMs = Date.parse(trimmedTime);
    if (!trimmedTime || Number.isNaN(parsedMs)) {
      setModalError("请填写有效的线下打款成功时间");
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
    const isoRefundedAt = new Date(parsedMs).toISOString();
    setModalError("");
    void runExclusive(
      setActionBusy,
      async ({ isMounted }) => {
        await onSubmitResolve({
          refundId: refund.id,
          offlineReference: trimmedRef.slice(0, 160),
          amountCents,
          refundedAt: isoRefundedAt,
        });
        if (!isMounted()) return;
        onNotify("微信异常退款已完成线下打款收口", "success");
        onClose();
      },
      (cause) =>
        setModalError(
          cause instanceof Error ? cause.message : "登记线下退款收口失败",
        ),
    );
  };

  return (
    <ModalDialog
      open={Boolean(target)}
      dirty={Boolean(
        target &&
          (offlineRefInput.trim() ||
            offlineRefundedAt !== initialOfflineRefundedAt ||
            offlineAmountYuan.trim() !== centsToYuanInput(target.refund.amountCents)),
      )}
      busy={actionBusy}
      title="微信异常退款线下打款收口"
      subtitle={
        target
          ? `所属商家：${resolveFinanceMerchantName(target.refund, merchantNames)} · 须独立财务复核`
          : undefined
      }
      onClose={() => !actionBusy && onClose()}
    >
      {target && (
        <form onSubmit={submitAbnormalResolve}>
          <div className="section-tip tip-orange mb-14">
            <Icon name="alert" size={17} />
            <span>
              该笔微信原路退款已被渠道标记为终态异常/关闭（如银行卡注销或超期）。请通过企业网银或线下完成等额退款后，由非申请人的另一位财务登记真实打款凭证收口。
            </span>
          </div>
          <dl className="detail-kv-grid">
            <div><dt>退款单编号</dt><dd><CopyId id={target.refund.id} /></dd></div>
            <div>
              <dt>关联订单 / 原收款单</dt>
              <dd className="inline-badge-dd">
                <CopyId id={target.refund.orderId} />
                <span>/</span>
                <CopyId id={target.refund.paymentId} />
              </dd>
            </div>
            <div>
              <dt>核定应退金额</dt>
              <dd><strong className="price-text">{formatMoneyFromCents(target.refund.amountCents)}</strong></dd>
            </div>
            {target.refund.requestedBy && (
              <div><dt>原退款申请人</dt><dd><CopyId id={target.refund.requestedBy} /></dd></div>
            )}
          </dl>
          <div className="form-grid mt-14">
            <label className="form-field">
              <span>线下打款银行流水 / 凭证号 <em>*</em></span>
              <input value={offlineRefInput} onChange={(e) => setOfflineRefInput(e.target.value)} placeholder="请输入企业网银转账回单流水号" />
            </label>
            <label className="form-field">
              <span>实际线下退款金额（元） <em>*</em></span>
              <input value={offlineAmountYuan} onChange={(e) => setOfflineAmountYuan(e.target.value)} placeholder="0.00" />
            </label>
            <label className="form-field">
              <span>线下打款成功时间 <em>*</em></span>
              <input type="datetime-local" step={1} value={offlineRefundedAt} onChange={(e) => setOfflineRefundedAt(e.target.value)} />
            </label>
          </div>
          {modalError && <div className="form-error mt-10"><Icon name="alert" size={15} /><span>{modalError}</span></div>}
          <div className="modal-form-actions">
            <button type="button" className="btn btn-secondary" disabled={actionBusy} onClick={onClose}>取消</button>
            <button type="submit" className="btn btn-primary" disabled={actionBusy}>{actionBusy ? "提交收口中…" : "确认登记线下退款收口"}</button>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}
