import { parseYuanToCents } from "../../../domain/money";
import type { BankVerifyRequestDTO } from "../../../generated/contracts";
import type {
  HealthStatus,
  PlatformPaymentItem,
  PlatformVoucherItem,
} from "../../../types";

export const BANK_REJECT_PRESETS: string[] = [
  "企业网银暂未查到对应到账流水，请核实转账状态后重新提交",
  "上传的转账回单截图模糊，无法识别银行流水号与金额",
  "水单实付金额与订单应付金额不一致，请核对后联系客服",
  "收款户名或收款账号填写有误，请核实后重新提交有效回单",
];

export interface BankVerificationDraft {
  bankApprove: boolean;
  bankReference: string;
  bankAmountYuan: string;
  bankReceivedAt: string;
  initialBankReceivedAt: string;
  bankNote: string;
}

export interface BankVerificationTarget {
  payment: PlatformPaymentItem;
  voucher: PlatformVoucherItem;
  initialDraft: BankVerificationDraft;
}

export interface BankPaymentRowDecision {
  showBankVerify: boolean;
  showBankClaim: boolean;
  bankDisabledReason: string | undefined;
}

export type BankVerificationValidationResult =
  | { ok: true; payload: BankVerifyRequestDTO }
  | { ok: false; error: string };

export const EMPTY_BANK_VERIFICATION_DRAFT: BankVerificationDraft = {
  bankApprove: true,
  bankReference: "",
  bankAmountYuan: "",
  bankReceivedAt: "",
  initialBankReceivedAt: "",
  bankNote: "",
};

export function createInitialBankVerificationDraft({
  bankAmountYuan,
  bankReceivedAt,
}: {
  bankAmountYuan: string;
  bankReceivedAt: string;
}): BankVerificationDraft {
  return {
    bankApprove: true,
    bankReference: "",
    bankAmountYuan,
    bankReceivedAt,
    initialBankReceivedAt: bankReceivedAt,
    bankNote: "",
  };
}

export function isBankVerificationDraftDirty(
  draft: BankVerificationDraft,
): boolean {
  return Boolean(
    draft.bankReference.trim() ||
      draft.bankNote.trim() ||
      draft.bankReceivedAt !== draft.initialBankReceivedAt ||
      draft.bankAmountYuan.trim() !== "",
  );
}

export function resolveBankTransferDisabledReason(
  health: HealthStatus | null,
): string | undefined {
  return health !== null && health.bankTransfer === false
    ? "当前环境未启用银行对公转账通道"
    : undefined;
}

export function resolveBankPaymentRowDecision({
  payment,
  voucher,
  canVerify,
  isMakerCheckerBlocked,
  currentUserId,
  bankTransferDisabledReason,
}: {
  payment: PlatformPaymentItem;
  voucher: PlatformVoucherItem | undefined;
  canVerify: boolean;
  isMakerCheckerBlocked: boolean;
  currentUserId?: string;
  bankTransferDisabledReason: string | undefined;
}): BankPaymentRowDecision {
  const hasVerifiableVoucher = Boolean(
    voucher &&
      (voucher.state === "SUBMITTED" ||
        voucher.state === "PRE_VERIFIED" ||
        (payment.state === "CLOSED" && voucher.state === "CLOSED")),
  );
  const showBankVerify =
    payment.channel === "BANK" &&
    (payment.state === "PENDING" ||
      (payment.state === "CLOSED" && hasVerifiableVoucher));
  const showBankClaim =
    payment.channel === "BANK" &&
    (payment.state === "CLOSED" || payment.state === "PENDING") &&
    !hasVerifiableVoucher;
  const samePreVerifier = Boolean(
    currentUserId &&
      voucher?.state === "PRE_VERIFIED" &&
      voucher.preVerifiedBy === currentUserId,
  );
  const bankDisabledReason = !canVerify
    ? "当前账号暂无财务核验权限"
    : isMakerCheckerBlocked
      ? "不能核验本人或所属商家的转账凭证"
      : samePreVerifier
        ? "本人已完成大额水单初核，需另一位独立财务复核放行"
        : !hasVerifiableVoucher
          ? "买家尚未提交转账水单"
          : bankTransferDisabledReason;
  return {
    showBankVerify,
    showBankClaim,
    bankDisabledReason,
  };
}

export const MAX_BANK_REFERENCE_LENGTH = 160;
export const MAX_BANK_NOTE_LENGTH = 500;

export function buildBankVerificationCommandPayload(
  payment: PlatformPaymentItem,
  voucher: PlatformVoucherItem,
  draft: BankVerificationDraft,
): BankVerificationValidationResult {
  const rawRef = draft.bankReference.trim();
  const rawNote = draft.bankNote.trim();
  const effectiveReference = draft.bankApprove
    ? rawRef
    : rawNote
      ? `REJECT:${rawNote}`
      : rawRef;
  if (!effectiveReference) {
    return {
      ok: false,
      error: draft.bankApprove
        ? "核验通过请填写企业网银到账回单流水号"
        : "驳回水单请选择或填写明确的驳回原因",
    };
  }
  if (effectiveReference.length > MAX_BANK_REFERENCE_LENGTH) {
    return {
      ok: false,
      error: draft.bankApprove
        ? `企业网银回单流水号最多 ${MAX_BANK_REFERENCE_LENGTH} 个字符，请核对后重试`
        : `水单驳回说明最多 ${MAX_BANK_REFERENCE_LENGTH - "REJECT:".length} 个字符，请精简后重试`,
    };
  }
  if (rawNote.length > MAX_BANK_NOTE_LENGTH) {
    return {
      ok: false,
      error: `财务核对备注最多 ${MAX_BANK_NOTE_LENGTH} 个字符，请精简后重试`,
    };
  }
  let verifiedAmountCents = payment.amountCents;
  let isoReceivedAt: string | null = null;
  if (draft.bankApprove) {
    const parsedAmountCents = parseYuanToCents(draft.bankAmountYuan);
    if (parsedAmountCents === null || parsedAmountCents <= 0) {
      return {
        ok: false,
        error: "请填写大于 0 的银行实收金额（元）",
      };
    }
    verifiedAmountCents = parsedAmountCents;
    const trimmedReceivedAt = draft.bankReceivedAt.trim();
    const receivedMs = Date.parse(trimmedReceivedAt);
    if (!trimmedReceivedAt || Number.isNaN(receivedMs)) {
      return {
        ok: false,
        error: "请填写有效的银行回单实际到账时间",
      };
    }
    isoReceivedAt = new Date(receivedMs).toISOString();
  }
  return {
    ok: true,
    payload: {
      voucherId: voucher.id,
      approve: draft.bankApprove,
      bankReference: effectiveReference,
      amountCents: verifiedAmountCents,
      payeeRef: payment.payeeRef,
      receivedAt: isoReceivedAt,
      note: rawNote || null,
    },
  };
}
