export const SHANGHAI_TIME_ZONE = "Asia/Shanghai";
export const SHANGHAI_OFFSET_MS = 8 * 3600_000;

const dayFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: SHANGHAI_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
});

export function formatShanghaiDate(input: Date | number | string = new Date()): string {
  const date = new Date(input);
  return Number.isNaN(date.getTime()) ? "" : dayFormatter.format(date);
}

export function toLocalDateTimeInputValue(date: Date, includeSeconds = true): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = [String(date.getFullYear()).padStart(4, "0"), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
  const time = [pad(date.getHours()), pad(date.getMinutes())];
  if (includeSeconds) time.push(pad(date.getSeconds()));
  return day + "T" + time.join(":");
}

export function formatDateTimeInput(date: Date): string {
  return toLocalDateTimeInputValue(date, false);
}

const ISO_TZ_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

export function parseShanghaiInputTime(value: string): number {
  const trimmed = value.trim();
  return trimmed ? Date.parse(trimmed + "+08:00") : Number.NaN;
}

export const formatShanghaiDateTime = (
  raw?: string | null,
  includeSeconds = false,
): string => {
  if (!raw) return "";
  const trimmed = String(raw).trim();
  if (!trimmed) return "";
  if (!ISO_TZ_RE.test(trimmed)) {
    return trimmed.replace("T", " ").slice(0, includeSeconds ? 19 : 16);
  }
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) {
    return trimmed.replace("T", " ").slice(0, includeSeconds ? 19 : 16);
  }
  const bj = new Date(ms + SHANGHAI_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  const base = `${bj.getUTCFullYear()}-${pad(bj.getUTCMonth() + 1)}-${pad(bj.getUTCDate())} ${pad(bj.getUTCHours())}:${pad(bj.getUTCMinutes())}`;
  return includeSeconds ? `${base}:${pad(bj.getUTCSeconds())}` : base;
};
