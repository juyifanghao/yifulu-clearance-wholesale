import { useEffect, useState, type FormEvent } from "react";
import { api } from "../services/api";
import type { CommandsBankClaim } from "../generated/contracts";
import type { PlatformPaymentItem } from "../types";
import { ModalDialog } from "./Overlays";
import { Icon } from "./ui";

const toLocalDateTimeInputValue = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

export function BankClaimModal({
  open,
  preset,
  onClose,
  onSubmitClaim,
}: {
  open: boolean;
  preset: PlatformPaymentItem | null;
  onClose: () => void;
  onSubmitClaim: (payload: CommandsBankClaim) => Promise<void>;
}) {
  const [orderId, setOrderId] = useState("");
  const [payeeRef, setPayeeRef] = useState("");
  const [amountYuan, setAmountYuan] = useState("");
  const [bankRef, setBankRef] = useState("");
  const [receivedAt, setReceivedAt] = useState("");
  const [initialReceivedAt, setInitialReceivedAt] = useState("");
  const [note, setNote] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    const nowInput = toLocalDateTimeInputValue(new Date());
    setError("");
    setOrderId(preset?.orderId ?? "");
    setPayeeRef(preset?.payeeRef ?? "");
    setAmountYuan(
      preset ? (Number(preset.amountCents ?? 0) / 100).toFixed(2) : "",
    );
    setBankRef("");
    setReceivedAt(nowInput);
    setInitialReceivedAt(nowInput);
    setNote("");
  }, [open, preset]);

  const lookupOrderInfo = async () => {
    const oid = orderId.trim();
    if (!oid || !api.isLive()) return;
    setLookupBusy(true);
    setError("");
    try {
      const ord = await api.resource<{
        totalCents?: number;
        payeeRef?: string;
      }>("orders", oid);
      if (ord?.payeeRef) setPayeeRef(String(ord.payeeRef));
      if (typeof ord?.totalCents === "number" && ord.totalCents > 0) {
        setAmountYuan((ord.totalCents / 100).toFixed(2));
      }
    } catch {
      setError(
        "未能自动读取该订单详情，请核对网银回单填写收款账户引用与到账金额",
      );
    } finally {
      setLookupBusy(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedOrder = orderId.trim();
    const trimmedRef = bankRef.trim();
    const trimmedPayee = payeeRef.trim();
    const amountCents = Math.round(Number(amountYuan || 0) * 100);
    const receivedMs = Date.parse(receivedAt.trim());
    const trimmedNote = note.trim();
    if (!trimmedOrder) {
      setError("请填写关联交易订单编号");
      return;
    }
    if (!trimmedRef) {
      setError("请填写企业网银实际入账回单流水号");
      return;
    }
    if (!trimmedPayee) {
      setError("请填写收款账户引用（payeeRef）");
      return;
    }
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      setError("请填写大于 0 的银行实际到账金额");
      return;
    }
    if (Number.isNaN(receivedMs)) {
      setError("请填写有效的企业网银实际到账时间");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onSubmitClaim({
        orderId: trimmedOrder,
        bankReference: trimmedRef.slice(0, 160),
        amountCents,
        payeeRef: trimmedPayee,
        receivedAt: new Date(receivedMs).toISOString(),
        note: trimmedNote ? trimmedNote.slice(0, 500) : null,
      });
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "无水单银行到账登记失败",
      );
    } finally {
      setBusy(false);
    }
  };

  const isDirty = Boolean(
    open &&
      (orderId.trim() !== (preset?.orderId ?? "") ||
        bankRef.trim() ||
        payeeRef.trim() !== (preset?.payeeRef ?? "") ||
        note.trim() ||
        receivedAt !== initialReceivedAt),
  );

  return (
    <ModalDialog
      open={open}
      width="lg"
      title="登记无水单银行到账"
      subtitle="适用于买家未上传转账水单或订单逾期关闭后，企业网银实收到账的对公汇款认领"
      dirty={isDirty}
      busy={busy}
      onClose={() => !busy && onClose()}
    >
      {open && (
        <form onSubmit={handleSubmit}>
          <div className="section-tip mb-14">
            <Icon name="shield" size={17} />
            <span>
              请核对企业网银实际入账回单：若订单仍在有效待付期内将正常放行履约；若订单已逾期取消释放库存，将自动转入异常收款（不重锁已释放库存），后续由双人财务执行逾期冲正原路退回。
            </span>
          </div>
          <div className="form-grid">
            <label className="form-field">
              <span>
                关联交易订单号 <em>*</em>
              </span>
              <div className="row-actions">
                <input
                  className="flex-1"
                  value={orderId}
                  onChange={(e) => setOrderId(e.target.value)}
                  placeholder="输入买家汇款附言或关联的订单编号"
                />
                {api.isLive() && (
                  <button
                    type="button"
                    className="link-button link-blue"
                    disabled={lookupBusy || !orderId.trim()}
                    onClick={() => void lookupOrderInfo()}
                  >
                    {lookupBusy ? "读取中…" : "读取订单"}
                  </button>
                )}
              </div>
            </label>
            <label className="form-field">
              <span>
                企业网银回单流水号 <em>*</em>
              </span>
              <input
                value={bankRef}
                onChange={(e) => setBankRef(e.target.value)}
                placeholder="请输入银行对公入账唯一流水号"
              />
            </label>
            <label className="form-field">
              <span>
                收款账户引用（payeeRef） <em>*</em>
              </span>
              <input
                value={payeeRef}
                onChange={(e) => setPayeeRef(e.target.value)}
                placeholder="须与订单核定收款账户引用一致"
              />
            </label>
            <label className="form-field">
              <span>
                实际到账金额（元） <em>*</em>
              </span>
              <input
                value={amountYuan}
                onChange={(e) => setAmountYuan(e.target.value)}
                placeholder="0.00"
              />
            </label>
            <label className="form-field">
              <span>
                银行实际到账时间 <em>*</em>
              </span>
              <input
                type="datetime-local"
                step={1}
                value={receivedAt}
                onChange={(e) => setReceivedAt(e.target.value)}
              />
            </label>
            <label className="form-field">
              <span>财务认领备注（选填）</span>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="记录付款方户名、银行回单摘要或说明"
              />
            </label>
          </div>
          {error && (
            <div className="form-error mt-10">
              <Icon name="alert" size={15} />
              <span>{error}</span>
            </div>
          )}
          <div className="modal-form-actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={onClose}
            >
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "提交认领中…" : "确认登记银行到账"}
            </button>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}
