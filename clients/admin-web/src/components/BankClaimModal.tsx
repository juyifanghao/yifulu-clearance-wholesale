import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, DatePicker, Input, Modal, Space } from "antd";
import dayjs from "dayjs";
import { toLocalDateTimeInputValue } from "../domain/dateTime";
import { formatMoneyFromCents, parseYuanToCents } from "../domain/money";
import type { BankClaimRequestDTO } from "../generated/contracts";
import { fetchFinanceResource } from "../queries/financeQueries";
import type { PlatformPaymentItem } from "../types";

interface BankClaimFormState {
  orderId: string;
  payeeRef: string;
  amountYuan: string;
  bankRef: string;
  receivedAt: string;
  note: string;
}

const EMPTY_FORM: BankClaimFormState = {
  orderId: "",
  payeeRef: "",
  amountYuan: "",
  bankRef: "",
  receivedAt: "",
  note: "",
};

const MAX_BANK_CLAIM_REFERENCE_LENGTH = 160;
const MAX_BANK_CLAIM_NOTE_LENGTH = 500;

export function BankClaimModal({
  open,
  preset,
  dualCheckThresholdCents = 500000,
  busy = false,
  submitError = "",
  onClearSubmitError,
  onClose,
  onSubmitClaim,
}: {
  open: boolean;
  preset: PlatformPaymentItem | null;
  dualCheckThresholdCents?: number;
  busy?: boolean;
  submitError?: string;
  onClearSubmitError?: () => void;
  onClose: () => void;
  onSubmitClaim: (payload: BankClaimRequestDTO) => void;
}) {
  const [form, setForm] = useState<BankClaimFormState>(EMPTY_FORM);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [localError, setLocalError] = useState("");
  const lookupSeqRef = useRef(0);

  const updateForm = (patch: Partial<BankClaimFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    if (localError) {
      setLocalError("");
    }
    if (submitError) {
      onClearSubmitError?.();
    }
  };

  useEffect(() => {
    lookupSeqRef.current += 1;
    setLookupBusy(false);
    if (!open) return;
    setLocalError("");
    setForm({
      orderId: preset?.orderId ?? "",
      payeeRef: preset?.payeeRef ?? "",
      amountYuan: "",
      bankRef: "",
      receivedAt: toLocalDateTimeInputValue(new Date()),
      note: "",
    });
  }, [open, preset]);

  const lookupOrderInfo = async () => {
    const oid = form.orderId.trim();
    if (!oid) return;
    lookupSeqRef.current += 1;
    const seq = lookupSeqRef.current;
    setLookupBusy(true);
    setLocalError("");
    try {
      const ord = await fetchFinanceResource<{
        totalCents?: number;
        payeeRef?: string;
      }>("orders", oid);
      if (lookupSeqRef.current !== seq) return;
      setForm((prev) => ({
        ...prev,
        payeeRef: ord?.payeeRef ? String(ord.payeeRef) : prev.payeeRef,
      }));
    } catch {
      if (lookupSeqRef.current !== seq) return;
      setLocalError(
        "未能自动读取该订单详情，请核对网银回单填写收款账户引用与到账金额",
      );
    } finally {
      if (lookupSeqRef.current === seq) {
        setLookupBusy(false);
      }
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmedOrder = form.orderId.trim();
    const trimmedRef = form.bankRef.trim();
    const trimmedPayee = form.payeeRef.trim();
    const amountCents = parseYuanToCents(form.amountYuan);
    const receivedMs = Date.parse(form.receivedAt.trim());
    const trimmedNote = form.note.trim();
    if (!trimmedOrder) {
      setLocalError("请填写关联交易订单编号");
      return;
    }
    if (!trimmedRef) {
      setLocalError("请填写企业网银实际入账回单流水号");
      return;
    }
    if (trimmedRef.length > MAX_BANK_CLAIM_REFERENCE_LENGTH) {
      setLocalError(
        `企业网银回单流水号最多 ${MAX_BANK_CLAIM_REFERENCE_LENGTH} 个字符，请核对后重试`,
      );
      return;
    }
    if (!trimmedPayee) {
      setLocalError("请填写收款账户引用（payeeRef）");
      return;
    }
    if (amountCents === null || amountCents <= 0) {
      setLocalError("请填写大于 0 的银行实际到账金额");
      return;
    }
    if (Number.isNaN(receivedMs)) {
      setLocalError("请填写有效的企业网银实际到账时间");
      return;
    }
    if (trimmedNote.length > MAX_BANK_CLAIM_NOTE_LENGTH) {
      setLocalError(
        `财务认领备注最多 ${MAX_BANK_CLAIM_NOTE_LENGTH} 个字符，请精简后重试`,
      );
      return;
    }
    setLocalError("");
    onSubmitClaim({
      orderId: trimmedOrder,
      bankReference: trimmedRef,
      amountCents,
      payeeRef: trimmedPayee,
      receivedAt: new Date(receivedMs).toISOString(),
      note: trimmedNote || null,
    });
  };

  const displayError = localError || submitError;
  const parsedDate =
    form.receivedAt && dayjs(form.receivedAt).isValid()
      ? dayjs(form.receivedAt)
      : null;

  return (
    <Modal
      open={open}
      width={680}
      destroyOnHidden
      mask={{ closable: !busy }}
      closable={!busy}
      onCancel={() => !busy && onClose()}
      title={
        <div>
          <div className="text-base font-semibold text-ink-primary">
            登记无水单银行到账
          </div>
          <div className="text-dense font-normal text-ink-muted">
            适用于买家未上传转账水单或订单逾期关闭后，企业网银实收到账的对公汇款认领
          </div>
        </div>
      }
      footer={
        <Space>
          <Button disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            htmlType="submit"
            form="bank-claim-form"
            loading={busy}
          >
            {busy ? "提交认领中…" : "确认登记银行到账"}
          </Button>
        </Space>
      }
    >
      {open && (
        <form
          id="bank-claim-form"
          onSubmit={handleSubmit}
          className="space-y-3.5 pt-1"
        >
          {preset?.claimMakerBy ? (
            <Alert
              type="warning"
              showIcon
              title={`大额无水单到账二次复核：初核人 ${preset.claimMakerBy} 已登记流水 ${preset.claimMakerRef ?? "—"} / 订单应收 ${formatMoneyFromCents(preset.amountCents)}，请独立核对网银回单后手工盲输相同流水号与实收金额放行订单。`}
            />
          ) : preset &&
            dualCheckThresholdCents > 0 &&
            preset.amountCents >= dualCheckThresholdCents ? (
            <Alert
              type="warning"
              showIcon
              title={`大额到账双人复核（单笔满 ${formatMoneyFromCents(dualCheckThresholdCents)}）：本次提交仅完成初核登记，需由另一位独立财务二次复核后方可入账。若订单已逾期取消，将自动转入异常收款不重锁库存。`}
            />
          ) : (
            <Alert
              type="info"
              showIcon
              title="请核对企业网银实际入账回单并手工盲输到账金额：若订单仍在有效待付期内将正常放行履约；若订单已逾期取消释放库存，将自动转入异常收款（不重锁已释放库存），后续由双人财务执行逾期冲正原路退回。"
            />
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                关联交易订单号 <em className="not-italic text-status-danger">*</em>
              </span>
              <div className="flex items-center gap-2">
                <Input
                  value={form.orderId}
                  onChange={(e) => {
                    lookupSeqRef.current += 1;
                    setLookupBusy(false);
                    updateForm({ orderId: e.target.value });
                  }}
                  placeholder="输入买家汇款附言或关联的订单编号"
                  aria-label="关联交易订单号"
                />
                <Button
                  loading={lookupBusy}
                  disabled={!form.orderId.trim()}
                  onClick={() => void lookupOrderInfo()}
                >
                  {lookupBusy ? "读取中…" : "读取订单"}
                </Button>
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                企业网银回单流水号（限 {MAX_BANK_CLAIM_REFERENCE_LENGTH} 字）{" "}
                <em className="not-italic text-status-danger">*</em>
              </span>
              <Input
                showCount={{
                  formatter: ({ count }) =>
                    `${count} / ${MAX_BANK_CLAIM_REFERENCE_LENGTH}`,
                }}
                value={form.bankRef}
                onChange={(e) => updateForm({ bankRef: e.target.value })}
                placeholder="请输入银行对公入账唯一流水号"
                aria-label="企业网银回单流水号"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                收款账户引用（payeeRef）{" "}
                <em className="not-italic text-status-danger">*</em>
              </span>
              <Input
                value={form.payeeRef}
                onChange={(e) => updateForm({ payeeRef: e.target.value })}
                placeholder="须与订单核定收款账户引用一致"
                aria-label="收款账户引用"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                实际到账金额（元）{" "}
                <em className="not-italic text-status-danger">*</em>
              </span>
              <Input
                value={form.amountYuan}
                onChange={(e) => updateForm({ amountYuan: e.target.value })}
                placeholder="请按企业网银回单盲输实收金额（元）"
                aria-label="实际到账金额（元）"
              />
            </label>

            <div className="space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                银行实际到账时间{" "}
                <em className="not-italic text-status-danger">*</em>
              </span>
              <DatePicker
                showTime
                format="YYYY-MM-DD HH:mm:ss"
                value={parsedDate}
                onChange={(nextDate) =>
                  updateForm({
                    receivedAt:
                      nextDate && !Array.isArray(nextDate)
                        ? nextDate.format("YYYY-MM-DDTHH:mm:ss")
                        : "",
                  })
                }
                className="w-full"
              />
            </div>

            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                财务认领备注（选填）
              </span>
              <Input
                value={form.note}
                onChange={(e) => updateForm({ note: e.target.value })}
                placeholder="记录付款方户名、银行回单摘要或说明"
                aria-label="财务认领备注"
              />
            </label>
          </div>

          {displayError && (
            <Alert type="error" showIcon title={displayError} />
          )}
        </form>
      )}
    </Modal>
  );
}
