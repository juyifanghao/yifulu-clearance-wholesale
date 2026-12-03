export const SHANGHAI_TIME_ZONE = "Asia/Shanghai";
export const SHANGHAI_OFFSET_MS = 8 * 3600_000;

const dayFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: SHANGHAI_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
});

const PLAIN_DATE_TIME_RE =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/;

export function formatShanghaiDate(input: Date | number | string = new Date()): string {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return "";
    const plain = PLAIN_DATE_TIME_RE.exec(trimmed);
    if (plain) {
      const normalized = plain[2]
        ? `${plain[1]}T${plain[2]}+08:00`
        : `${plain[1]}T00:00:00+08:00`;
      const ms = Date.parse(normalized);
      return Number.isNaN(ms) ? "" : dayFormatter.format(new Date(ms));
    }
    const ms = Date.parse(trimmed.replace(" ", "T"));
    return Number.isNaN(ms) ? "" : dayFormatter.format(new Date(ms));
  }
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
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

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
  const ms = Date.parse(trimmed.replace(" ", "T"));
  if (Number.isNaN(ms)) {
    return trimmed.replace("T", " ").slice(0, includeSeconds ? 19 : 16);
  }
  const bj = new Date(ms + SHANGHAI_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  const base = `${bj.getUTCFullYear()}-${pad(bj.getUTCMonth() + 1)}-${pad(bj.getUTCDate())} ${pad(bj.getUTCHours())}:${pad(bj.getUTCMinutes())}`;
  return includeSeconds ? `${base}:${pad(bj.getUTCSeconds())}` : base;
};

export function formatShanghaiTimeOnly(
  input: Date | number | string = new Date(),
): string {
  let ms: number;
  if (typeof input === "number") {
    ms = input;
  } else if (input instanceof Date) {
    ms = input.getTime();
  } else {
    const trimmed = String(input).trim();
    if (!trimmed) return "";
    const plain = PLAIN_DATE_TIME_RE.exec(trimmed);
    if (plain) {
      const normalized = plain[2]
        ? `${plain[1]}T${plain[2]}+08:00`
        : `${plain[1]}T00:00:00+08:00`;
      ms = Date.parse(normalized);
    } else {
      ms = Date.parse(trimmed.replace(" ", "T"));
    }
  }
  if (!Number.isFinite(ms)) return "";
  const bj = new Date(ms + SHANGHAI_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(bj.getUTCHours())}:${pad(bj.getUTCMinutes())}:${pad(bj.getUTCSeconds())}`;
}
