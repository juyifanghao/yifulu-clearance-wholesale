import { useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  DatePicker,
  Descriptions,
  Input,
  Segmented,
  Space,
} from "antd";
import dayjs from "dayjs";
import { ConsoleDrawer } from "../../../components/console/ConsoleDrawer";
import { ConsoleEvidencePreviewGroup } from "../../../components/console/ConsoleEvidenceUpload";
import { CopyId } from "../../../components/ui";
import { formatPayeeAccount } from "../../../constants/domainLabels";
import { resolveFinanceMerchantName } from "../../../domain/financeMerchant";
import { formatMoneyFromCents } from "../../../domain/money";
import type { BankVerifyRequestDTO } from "../../../generated/contracts";
import {
  BANK_REJECT_PRESETS,
  EMPTY_BANK_VERIFICATION_DRAFT,
  MAX_BANK_NOTE_LENGTH,
  MAX_BANK_REFERENCE_LENGTH,
  buildBankVerificationCommandPayload,
  type BankVerificationDraft,
  type BankVerificationTarget,
} from "./paymentsVerificationModel";

export function BankVerificationDrawer({
  target,
  merchantNames,
  dualCheckThresholdCents = 500000,
  busy,
  submitError,
  onClearSubmitError,
  onClose,
  onSubmitVerify,
}: {
  target: BankVerificationTarget | null;
  merchantNames: Map<string, string>;
  dualCheckThresholdCents?: number;
  busy: boolean;
  submitError: string;
  onClearSubmitError?: () => void;
  onClose: () => void;
  onSubmitVerify: (
    payload: BankVerifyRequestDTO,
    target: BankVerificationTarget,
  ) => void;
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

  const draft =
    draftState.target === target
      ? draftState.draft
      : (target?.initialDraft ?? EMPTY_BANK_VERIFICATION_DRAFT);
  const localError = errorState.target === target ? errorState.message : "";
  const displayError = localError || submitError;

  const updateDraft = (
    updater: (prev: BankVerificationDraft) => BankVerificationDraft,
  ) => {
    if (!target) return;
    setDraftState((prev) => {
      const base = prev.target === target ? prev.draft : target.initialDraft;
      return { target, draft: updater(base) };
    });
    if (localError) {
      setErrorState({ target, message: "" });
    }
    if (submitError) {
      onClearSubmitError?.();
    }
  };

  const setError = (message: string) => {
    setErrorState({ target, message });
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!target) return;
    const validation = buildBankVerificationCommandPayload(
      target.payment,
      target.voucher,
      draft,
    );
    if (!validation.ok) {
      setError(validation.error);
      return;
    }
    setError("");
    onSubmitVerify(validation.payload, target);
  };

  const parsedReceivedDate =
    draft.bankReceivedAt && dayjs(draft.bankReceivedAt).isValid()
      ? dayjs(draft.bankReceivedAt)
      : null;

  const initialDraft = target?.initialDraft ?? EMPTY_BANK_VERIFICATION_DRAFT;
  const dirty = Boolean(
    target &&
      (draft.bankApprove !== initialDraft.bankApprove ||
        draft.bankReference.trim() !== initialDraft.bankReference.trim() ||
        draft.bankAmountYuan.trim() !== initialDraft.bankAmountYuan.trim() ||
        draft.bankReceivedAt.trim() !== initialDraft.bankReceivedAt.trim() ||
        draft.bankNote.trim() !== initialDraft.bankNote.trim()),
  );

  const isPreVerified = target?.voucher.state === "PRE_VERIFIED";
  const needsDualCheck = Boolean(
    target &&
      dualCheckThresholdCents > 0 &&
      target.payment.amountCents >= dualCheckThresholdCents,
  );

  return (
    <ConsoleDrawer
      open={Boolean(target)}
      size="large"
      destroyOnHidden
      busy={busy}
      dirty={dirty}
      onClose={onClose}
      title={
        target ? (
          <div>
            <div className="text-base font-semibold text-ink-primary">
              {isPreVerified
                ? "大额水单二次独立复核"
                : "核验银行对公转账水单"}
            </div>
            <div className="text-dense font-normal text-ink-muted">
              收款商家：{resolveFinanceMerchantName(target.payment, merchantNames)}{" "}
              · 应到账 {formatMoneyFromCents(target.payment.amountCents)}
            </div>
          </div>
        ) : (
          "核验银行对公转账水单"
        )
      }
      footer={(controls) =>
        target ? (
          <div className="flex justify-end gap-2">
            <Button disabled={busy} onClick={controls.requestClose}>
              取消
            </Button>
            <Button
              type="primary"
              danger={!draft.bankApprove}
              htmlType="submit"
              form="bank-verify-form"
              loading={busy}
            >
              {busy
                ? "提交核验中…"
                : draft.bankApprove
                  ? isPreVerified
                    ? "独立复核并放行订单"
                    : needsDualCheck
                      ? "提交初核登记"
                      : "确认到账并放行订单"
                  : "确认驳回转账水单"}
            </Button>
          </div>
        ) : null
      }
    >
      {target && (
        <form
          id="bank-verify-form"
          onSubmit={handleSubmit}
          className="space-y-4"
        >
          {needsDualCheck ? (
            <Alert
              type="warning"
              showIcon
              title={
                isPreVerified
                  ? `大额水单二次复核：初核人 ${target.voucher.preVerifiedBy ?? "财务初核员"} 已登记流水 ${target.voucher.bankReference ?? "—"} / 实收 ${target.voucher.preVerifiedAmountCents != null ? formatMoneyFromCents(target.voucher.preVerifiedAmountCents) : "—"}，请独立核对网银回单后盲输金额与流水号完成放行。`
                  : `大额水单双人复核（单笔满 ${formatMoneyFromCents(dualCheckThresholdCents)}）：本次提交仅完成初核登记，需由另一位独立财务二次复核后方可入账放行。`
              }
            />
          ) : (
            <Alert
              type="info"
              showIcon
              title="请独立核对企业网银回单，手工盲输实际到账金额与流水号后再确认放行"
            />
          )}

          {target.voucher.evidenceIds.length > 0 && (
            <ConsoleEvidencePreviewGroup
              evidenceIds={target.voucher.evidenceIds}
              labelPrefix="银行回单"
            />
          )}

          <Descriptions
            size="small"
            bordered
            column={2}
            items={[
              {
                key: "voucher",
                label: "水单凭证编号",
                children: <CopyId id={target.voucher.id} />,
              },
              {
                key: "order",
                label: "收款单 / 关联订单",
                children: (
                  <Space size={4}>
                    <CopyId id={target.payment.id} />
                    <span>/</span>
                    <CopyId id={target.payment.orderId} />
                  </Space>
                ),
              },
              {
                key: "amount",
                label: "应到账金额",
                children: (
                  <strong className="font-semibold text-ink-primary">
                    {formatMoneyFromCents(target.payment.amountCents)}
                  </strong>
                ),
              },
              {
                key: "payee",
                label: "收款结算户",
                children: (
                  <Space size={6} wrap>
                    <span>{formatPayeeAccount(target.payment.payeeRef)}</span>
                    <CopyId id={target.payment.payeeRef} />
                  </Space>
                ),
              },
              {
                key: "note",
                label: "买家汇款附言 / 备注",
                span: 2,
                children: target.voucher.payerNote || "未填写附言",
              },
            ]}
          />

          <Segmented<"approve" | "reject">
            block
            value={draft.bankApprove ? "approve" : "reject"}
            onChange={(val) => {
              updateDraft((prev) => ({
                ...prev,
                bankApprove: val === "approve",
              }));
              setError("");
            }}
            options={[
              { label: "核验到账通过", value: "approve" },
              { label: "驳回转账水单", value: "reject" },
            ]}
          />

          {draft.bankApprove ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-dense font-medium text-ink-secondary">
                  企业网银回单流水号（限 {MAX_BANK_REFERENCE_LENGTH} 字）{" "}
                  <em className="not-italic text-status-danger">*</em>
                </span>
                <Input
                  showCount={{
                    formatter: ({ count }) =>
                      `${count} / ${MAX_BANK_REFERENCE_LENGTH}`,
                  }}
                  value={draft.bankReference}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      bankReference: e.target.value,
                    }))
                  }
                  placeholder="请输入银行实际入账流水号"
                  aria-label="企业网银回单流水号"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-dense font-medium text-ink-secondary">
                  银行实收金额（元）{" "}
                  <em className="not-italic text-status-danger">*</em>
                </span>
                <Input
                  value={draft.bankAmountYuan}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      bankAmountYuan: e.target.value,
                    }))
                  }
                  placeholder="请按企业网银回单盲输实收金额（元）"
                  aria-label="银行实收金额（元）"
                />
              </label>

              <div className="space-y-1">
                <span className="text-dense font-medium text-ink-secondary">
                  银行回单实际到账时间{" "}
                  <em className="not-italic text-status-danger">*</em>
                </span>
                <DatePicker
                  showTime
                  format="YYYY-MM-DD HH:mm:ss"
                  value={parsedReceivedDate}
                  onChange={(nextDate) =>
                    updateDraft((prev) => ({
                      ...prev,
                      bankReceivedAt:
                        nextDate && !Array.isArray(nextDate)
                          ? nextDate.format("YYYY-MM-DDTHH:mm:ss")
                          : "",
                    }))
                  }
                  className="w-full"
                />
              </div>

              <label className="block space-y-1">
                <span className="text-dense font-medium text-ink-secondary">
                  财务核对备注（选填，限 {MAX_BANK_NOTE_LENGTH} 字）
                </span>
                <Input
                  showCount={{
                    formatter: ({ count }) =>
                      `${count} / ${MAX_BANK_NOTE_LENGTH}`,
                  }}
                  value={draft.bankNote}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      bankNote: e.target.value,
                    }))
                  }
                  placeholder="记录到账银行或核对摘要"
                  aria-label="财务核对备注"
                />
              </label>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="space-y-1">
                <span className="text-dense text-ink-muted">常见驳回原因：</span>
                <div className="flex flex-wrap gap-1.5">
                  {BANK_REJECT_PRESETS.map((reason) => (
                    <Button
                      key={reason}
                      size="small"
                      type={draft.bankNote === reason ? "primary" : "default"}
                      onClick={() =>
                        updateDraft((prev) => ({ ...prev, bankNote: reason }))
                      }
                    >
                      {reason}
                    </Button>
                  ))}
                </div>
              </div>
              <label className="block space-y-1">
                <span className="text-dense font-medium text-ink-secondary">
                  水单驳回说明{" "}
                  <em className="not-italic text-status-danger">*</em>
                </span>
                <Input.TextArea
                  rows={3}
                  value={draft.bankNote}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      bankNote: e.target.value,
                    }))
                  }
                  placeholder="请说明未到账、金额不符或回单不清晰等具体原因，便于买家重传"
                  aria-label="水单驳回说明"
                />
              </label>
            </div>
          )}

          {displayError && (
            <Alert type="error" showIcon title={displayError} />
          )}
        </form>
      )}
    </ConsoleDrawer>
  );
}
