type YuanInput = string | number | null | undefined;
type Cents = number | null | undefined;

export function multiplyYuanQtyToCents(unitPriceYuan: YuanInput, quantity: number): number | null {
  if (!Number.isSafeInteger(quantity) || unitPriceYuan == null) return null;
  const numeric = typeof unitPriceYuan === "number";
  if (numeric && !Number.isFinite(unitPriceYuan)) return null;
  const text = String(unitPriceYuan).trim();
  // Only numbers can introduce an exponent through their shortest decimal representation.
  const [decimal, exponent = "0"] = numeric ? text.split("e") : [text];
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(decimal)) return null;

  const [whole, fraction = ""] = decimal.replace(/^[+-]/, "").split(".");
  const product = BigInt(whole + fraction) * BigInt(quantity);
  const scale = fraction.length - Number(exponent) - 2;
  const magnitude = product < 0n ? -product : product;
  let rounded = magnitude;
  if (scale > 0) {
    const divisor = 10n ** BigInt(scale);
    rounded = (magnitude + divisor / 2n) / divisor;
  } else {
    rounded *= 10n ** BigInt(-scale);
  }
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number((product < 0n) !== decimal.startsWith("-") ? -rounded : rounded);
}

export function parseYuanToCents(input: YuanInput): number | null {
  return multiplyYuanQtyToCents(input, 1);
}

export function parseOptionalYuanToCents(input: YuanInput): number | null {
  return input == null || (typeof input === "string" && !input.trim()) ? 0 : parseYuanToCents(input);
}

export function centsToYuan(cents: Cents): number {
  const value = Number(cents);
  return Number.isFinite(value) && value !== 0 ? value / 100 : 0;
}

export function centsToYuanInput(cents: Cents): string {
  if (cents == null || !Number.isFinite(cents)) return "0.00";
  if (!Number.isSafeInteger(cents)) {
    const formatted = centsToYuan(cents).toFixed(2);
    return formatted === "-0.00" ? "0.00" : formatted;
  }
  const absolute = BigInt(Math.abs(cents));
  return `${cents < 0 ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function centsToCompactYuanInput(cents: Cents): string {
  if (!Number.isSafeInteger(cents)) return String(centsToYuan(cents));
  return centsToYuanInput(cents).replace(/\.?0+$/, "");
}

export function formatMoneyFromCents(cents: Cents): string {
  return formatMoneyYuan(centsToYuan(cents));
}

export const formatMoneyYuan = (value: number) =>
  `¥${value.toLocaleString("zh-CN", {
    minimumFractionDigits: value < 10 && value % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;

export const formatCompactMoneyYuan = (value: number) =>
  value >= 10000 ? `¥${(value / 10000).toFixed(1)}万` : formatMoneyYuan(value);

export function formatStorefrontYuan(cents: number | undefined | null): string {
  const safe = centsToYuan(cents);
  return safe.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function splitPricePartsFromCents(cents: number | undefined | null): {
  whole: string;
  fraction: string;
} {
  const formatted = formatStorefrontYuan(cents);
  const [whole = "0", fraction = "00"] = formatted.split(".");
  return { whole, fraction };
}
