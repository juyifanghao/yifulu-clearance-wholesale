import { formatShanghaiDate } from "../domain/dateTime";
import { centsToYuan } from "../domain/money";
import type { DashboardSummary } from "../types";

export function dashboardSales(summary: DashboardSummary | null | undefined, days: number) {
  const end = new Date(summary?.generatedAt ?? Date.now());
  const today = formatShanghaiDate(end);
  const midnight = Date.parse(today + "T00:00:00Z");
  const daily = new Map<string, { paidOrders: number; paidGmvCents: number }>(Object.entries(summary?.paidByDay ?? {}));
  // A rolling seven-day window can include parts of eight Shanghai calendar days.
  const startDay = summary?.windowStart && formatShanghaiDate(new Date(summary.windowStart));
  const dayCount = startDay ? 1 + (midnight - Date.parse(startDay + "T00:00:00Z")) / 86400000 : days;
  return Array.from({ length: dayCount }, (_, index) => {
    const day = formatShanghaiDate(midnight - (dayCount - 1 - index) * 86400000);
    const point = daily.get(day);
    return { label: day.slice(5).replace("-", "/"), gmv: centsToYuan(point?.paidGmvCents), count: point?.paidOrders ?? 0 };
  });
}
