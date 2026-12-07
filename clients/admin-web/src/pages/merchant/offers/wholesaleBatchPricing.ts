import {
  centsToYuan,
  formatMoneyFromCents,
  parseYuanToCents,
} from "../../../domain/money";
import { formatDiscountTag } from "./offerHelpers";

export interface TierDraftInput {
  threshold: string;
  unitPrice: string;
}

export interface ParsedWholesaleTier {
  threshold: number;
  unitPriceCents: number;
  unitPrice: number;
}

export type TierValidationResult =
  | { ok: true; value: ParsedWholesaleTier[] }
  | { ok: false; error: string };

export interface BatchRowTierPreview {
  kind: "preview" | "invalid";
  summary: string;
  isMultiTier: boolean;
}

export function validateWholesaleTiers(
  tiers: ReadonlyArray<TierDraftInput>,
): TierValidationResult {
  if (tiers.length === 0) {
    return { ok: false, error: "第 1 档单价必须大于 0" };
  }
  const parsedTiers: ParsedWholesaleTier[] = [];
  for (let i = 0; i < tiers.length; i += 1) {
    const th = i === 0 ? 1 : Number(tiers[i].threshold);
    const cents = parseYuanToCents(tiers[i].unitPrice);
    if (!Number.isInteger(th) || th < 1) {
      return { ok: false, error: `第 ${i + 1} 档起订数量必须为正整数` };
    }
    if (cents === null || cents <= 0) {
      return { ok: false, error: `第 ${i + 1} 档单价必须大于 0` };
    }
    if (i > 0 && th <= parsedTiers[i - 1].threshold) {
      return { ok: false, error: "阶梯起订数量必须严格递增" };
    }
    if (i > 0 && cents > parsedTiers[i - 1].unitPriceCents) {
      return { ok: false, error: "阶梯单价不能高于前一档" };
    }
    parsedTiers.push({
      threshold: th,
      unitPriceCents: cents,
      unitPrice: centsToYuan(cents),
    });
  }
  return { ok: true, value: parsedTiers };
}

export function parsePreviewWholesaleTiers(
  tiers: ReadonlyArray<TierDraftInput>,
): ParsedWholesaleTier[] {
  const result = validateWholesaleTiers(tiers);
  return result.ok ? result.value : [];
}

export function resolveBatchRowTiers(
  sharedTiers: ReadonlyArray<ParsedWholesaleTier>,
  overrideBasePriceCents?: number,
): ParsedWholesaleTier[] {
  if (overrideBasePriceCents === undefined || sharedTiers.length === 0) {
    return [...sharedTiers];
  }
  const baseCents = sharedTiers[0].unitPriceCents;
  const anchorCents = Math.max(1, Math.round(overrideBasePriceCents));
  let prevCents = anchorCents;
  return sharedTiers.map((tier, tIdx) => {
    if (tIdx === 0) {
      return {
        threshold: tier.threshold,
        unitPriceCents: anchorCents,
        unitPrice: centsToYuan(anchorCents),
      };
    }
    const scaled =
      baseCents > 0
        ? Math.max(1, Math.round((anchorCents * tier.unitPriceCents) / baseCents))
        : Math.max(1, Math.min(prevCents, tier.unitPriceCents));
    const nextCents = Math.max(1, Math.min(prevCents, scaled));
    prevCents = nextCents;
    return {
      threshold: tier.threshold,
      unitPriceCents: nextCents,
      unitPrice: centsToYuan(nextCents),
    };
  });
}

export function buildBatchRowTierPreview(
  sharedTiers: ReadonlyArray<ParsedWholesaleTier>,
  overrideBasePriceYuan: string,
): BatchRowTierPreview | null {
  const trimmed = overrideBasePriceYuan.trim();
  if (!trimmed) return null;
  const overCents = parseYuanToCents(trimmed);
  if (overCents === null || overCents <= 0) {
    return {
      kind: "invalid",
      summary: "独立首档价必须大于 0 元",
      isMultiTier: false,
    };
  }
  if (sharedTiers.length === 0) return null;
  const resolved = resolveBatchRowTiers(sharedTiers, overCents);
  const baseCents = resolved[0].unitPriceCents;
  const parts = resolved.map((tier, idx) => {
    const disc =
      idx > 0 ? formatDiscountTag(baseCents, tier.unitPriceCents) : "";
    return `${tier.threshold}+ ${formatMoneyFromCents(tier.unitPriceCents)}${
      disc ? ` (${disc})` : ""
    }`;
  });
  return {
    kind: "preview",
    summary: parts.join(" · "),
    isMultiTier: resolved.length > 1,
  };
}
