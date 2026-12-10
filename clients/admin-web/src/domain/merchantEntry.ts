import type { LiveUser, SellerType } from "../types";

export function normalizeSellerType(
  value?: string | null,
  selfOperated?: boolean | null,
): SellerType | undefined {
  if (
    value === "SELF_OPERATED" ||
    value === "FACTORY" ||
    value === "MERCHANT"
  ) {
    return value;
  }
  if (selfOperated === true) return "SELF_OPERATED";
  return undefined;
}

export type UserMerchantSummary = LiveUser["merchants"][number];

const MERCHANT_STATE_PRIORITY: Readonly<Record<string, number>> = {
  ACTIVE: 0,
  APPLIED: 1,
  SUSPENDED: 2,
  REJECTED: 3,
};

function merchantStateRank(state: string | undefined): number {
  if (!state) return 4;
  return MERCHANT_STATE_PRIORITY[state] ?? 4;
}

/**
 * Pick the highest-priority merchant for default workspace entry:
 * ACTIVE > APPLIED > SUSPENDED > REJECTED (preserving original order on ties).
 */
export function pickPreferredMerchant<T extends { state?: string }>(
  merchants: ReadonlyArray<T> | null | undefined,
): T | undefined {
  if (!merchants?.length) return undefined;
  let best = merchants[0];
  let bestRank = merchantStateRank(best.state);
  for (let i = 1; i < merchants.length; i += 1) {
    const candidate = merchants[i];
    const rank = merchantStateRank(candidate.state);
    if (rank < bestRank) {
      best = candidate;
      bestRank = rank;
    }
  }
  return best;
}

export interface MerchantEntryState {
  primaryMerchant: UserMerchantSummary | undefined;
  merchantCenterMerchant: UserMerchantSummary | undefined;
  hasMerchantCenter: boolean;
  merchantCenterLabel: string;
  ownerRejectedMerchant: UserMerchantSummary | undefined;
  rejectedMerchantForResubmit: UserMerchantSummary | undefined;
}

export function merchantCenterLabelForState(state: string | undefined): string {
  if (state === "APPLIED") return "卖家中心（审核中）";
  if (state === "SUSPENDED") return "卖家中心（已暂停）";
  return "卖家中心";
}

export function resolveMerchantEntry(
  user: LiveUser | null | undefined,
): MerchantEntryState {
  const merchants = user?.merchants ?? [];
  const primaryMerchant = pickPreferredMerchant(merchants);
  const nonRejected = merchants.filter((m) => m.state !== "REJECTED");
  const merchantCenterMerchant = pickPreferredMerchant(nonRejected);
  const hasMerchantCenter = Boolean(merchantCenterMerchant);
  const merchantCenterLabel = merchantCenterLabelForState(
    merchantCenterMerchant?.state,
  );
  const ownerRejectedMerchant = merchants.find(
    (m) => Boolean(m.owner) && m.state === "REJECTED",
  );
  return {
    primaryMerchant,
    merchantCenterMerchant,
    hasMerchantCenter,
    merchantCenterLabel,
    ownerRejectedMerchant,
    rejectedMerchantForResubmit: ownerRejectedMerchant,
  };
}
