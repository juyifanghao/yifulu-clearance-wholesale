import { useState, type FormEvent } from "react";
import { useFinanceWriteGuard } from "../../../utils/useFinanceWriteGuard";
import { EvidenceImage } from "../../../components/EvidenceImage";
import { Drawer, PresetReasonPills } from "../../../components/Overlays";
import { CopyId, Icon } from "../../../components/ui";
import { formatPayeeAccount } from "../../../constants/domainLabels";
import { resolveFinanceMerchantName } from "../../../domain/financeMerchant";
import { formatMoneyFromCents } from "../../../domain/money";
import type { CommandsBankVerify } from "../../../generated/contracts";
import {
  BANK_REJECT_PRESETS,
  EMPTY_BANK_VERIFICATION_DRAFT,
  buildBankVerificationCommandPayload,
  isBankVerificationDraftDirty,
  type BankVerificationDraft,
  type BankVerificationTarget,
} from "./paymentsVerificationModel";

export function BankVerificationDrawer({
  target,
  merchantNames,
  onClose,
  onSubmitVerify,
}: {
  target: BankVerificationTarget | null;
  merchantNames: Map<string, string>;
  onClose: () => void;
  onSubmitVerify: (
    payload: CommandsBankVerify,
    target: BankVerificationTarget,
  ) => Promise<void>;
}) {
  const [draftState, setDraftState] = useState<{
    target: BankVerificationTarget | null;
    draft: BankVerificationDraft;
  }>(() => ({
    target,
    draft: target?.initialDraft ?? EMPTY_BANK_VERIFICATION_DRAFT,
  }));
  const [errorState, setErrorState] = useState<{
    target: BankVerificationTarget | null;
    message: string;
  }>({ target: null, message: "" });
  const [busy, setBusy] = useState(false);
  const { runExclusive } = useFinanceWriteGuard();

  const draft =
    draftState.target === target
      ? draftState.draft
      : (target?.initialDraft ?? EMPTY_BANK_VERIFICATION_DRAFT);
  const error = errorState.target === target ? errorState.message : "";

  const updateDraft = (
    updater: (prev: BankVerificationDraft) => BankVerificationDraft,
  ) => {
    if (!target) return;
    setDraftState((prev) => {
      const base = prev.target === target ? prev.draft : target.initialDraft;
      return { target, draft: updater(base) };
    });
  };

  const setError = (message: string) => {
    setErrorState({ target, message });
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!target) return;
    const activeTarget = target;
    const validation = buildBankVerificationCommandPayload(
      activeTarget.payment,
      activeTarget.voucher,
      draft,
    );
    if (!validation.ok) {
      setError(validation.error);
      return;
    }
    setError("");
    void runExclusive(
      setBusy,
      async ({ isMounted }) => {
        await onSubmitVerify(validation.payload, activeTarget);
        if (isMounted()) onClose();
      },
      (cause) => setError(cause instanceof Error ? cause.message : "银行凭证核验失败"),
    );
  };

  return (
    <Drawer
      open={Boolean(target)}
      width="lg"
      dirty={Boolean(
        target &&
          isBankVerificationDraftDirty(draft, target.payment.amountCents),
      )}
      busy={busy}
      title="核验银行对公转账水单"
      subtitle={
        target
          ? `收款商家：${resolveFinanceMerchantName(target.payment, merchantNames)} · 应到账 ${formatMoneyFromCents(target.payment.amountCents)}`
          : undefined
      }
      onClose={() => !busy && onClose()}
      footer={
        target ? (
          <>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="submit"
              form="bank-verify-form"
              className={`btn ${draft.bankApprove ? "btn-primary" : "btn-danger"}`}
              disabled={busy}
            >
              {busy
                ? "提交核验中…"
                : draft.bankApprove
                  ? "确认到账并放行订单"
                  : "确认驳回转账水单"}
            </button>
          </>
        ) : null
      }
    >
      {target && (
        <form id="bank-verify-form" onSubmit={handleSubmit}>
          <div className="section-tip">
            <Icon name="shield" size={17} />
            <span>核对网银实收后确认</span>
          </div>

          {target.voucher.evidenceIds.length > 0 && (
            <div className="mb-14">
              {target.voucher.evidenceIds.map((evId, idx) => (
                <EvidenceImage
                  key={evId}
                  evidenceId={evId}
                  alt={`银行转账水单 ${idx + 1}`}
                  label={`银行回单 ${target.voucher.evidenceIds.length > 1 ? `#${idx + 1}` : ""}`}
                  className="mb-10"
                />
              ))}
            </div>
          )}

          <dl className="detail-kv-grid mb-14">
            <div>
              <dt>水单凭证编号</dt>
              <dd>
                <CopyId id={target.voucher.id} />
              </dd>
            </div>
            <div>
              <dt>收款单 / 关联订单</dt>
              <dd className="inline-badge-dd">
                <CopyId id={target.payment.id} />
                <span>/</span>
                <CopyId id={target.payment.orderId} />
              </dd>
            </div>
            <div>
              <dt>应到账金额</dt>
              <dd>
                <strong className="price-text">
                  {formatMoneyFromCents(target.payment.amountCents)}
                </strong>
              </dd>
            </div>
            <div>
              <dt>收款结算户</dt>
              <dd className="inline-badge-dd">
                <span>{formatPayeeAccount(target.payment.payeeRef)}</span>
                <CopyId id={target.payment.payeeRef} />
              </dd>
            </div>
            <div className="full">
              <dt>买家汇款附言 / 备注</dt>
              <dd>{target.voucher.payerNote || "未填写附言"}</dd>
            </div>
          </dl>

          <div className="segmented modal-segmented">
            <button
              type="button"
              className={draft.bankApprove ? "selected" : ""}
              onClick={() => {
                updateDraft((prev) => ({ ...prev, bankApprove: true }));
                setError("");
              }}
            >
              核验到账通过
            </button>
            <button
              type="button"
              className={!draft.bankApprove ? "selected" : ""}
              onClick={() => {
                updateDraft((prev) => ({ ...prev, bankApprove: false }));
                setError("");
              }}
            >
              驳回转账水单
            </button>
          </div>

          {draft.bankApprove ? (
            <div className="form-grid mt-14">
              <label className="form-field">
                <span>
                  企业网银回单流水号 <em>*</em>
                </span>
                <input
                  value={draft.bankReference}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      bankReference: e.target.value,
                    }))
                  }
                  placeholder="请输入银行实际入账流水号"
                />
              </label>
              <label className="form-field">
                <span>
                  银行实收金额（元） <em>*</em>
                </span>
                <input
                  value={draft.bankAmountYuan}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      bankAmountYuan: e.target.value,
                    }))
                  }
                  placeholder="0.00"
                />
              </label>
              <label className="form-field">
                <span>
                  银行回单实际到账时间 <em>*</em>
                </span>
                <input
                  type="datetime-local"
                  step={1}
                  value={draft.bankReceivedAt}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      bankReceivedAt: e.target.value,
                    }))
                  }
                />
              </label>
              <label className="form-field">
                <span>财务核对备注（选填）</span>
                <input
                  value={draft.bankNote}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      bankNote: e.target.value,
                    }))
                  }
                  placeholder="记录到账银行或核对摘要"
                />
              </label>
            </div>
          ) : (
            <div className="mt-14">
              <PresetReasonPills
                options={BANK_REJECT_PRESETS}
                value={draft.bankNote}
                onSelect={(reason) =>
                  updateDraft((prev) => ({ ...prev, bankNote: reason }))
                }
                label="常见驳回原因："
              />
              <label className="form-field mt-10">
                <span>
                  水单驳回说明 <em>*</em>
                </span>
                <textarea
                  rows={3}
                  value={draft.bankNote}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      bankNote: e.target.value,
                    }))
                  }
                  placeholder="请说明未到账、金额不符或回单不清晰等具体原因，便于买家重传"
                />
              </label>
            </div>
          )}

          {error && (
            <div className="form-error">
              <Icon name="alert" size={15} />
              <span>{error}</span>
            </div>
          )}
        </form>
      )}
    </Drawer>
  );
}
