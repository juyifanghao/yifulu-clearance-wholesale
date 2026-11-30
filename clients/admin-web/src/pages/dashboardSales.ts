import type { DashboardSummary, Order } from "../types";

const shanghaiDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});

export function dashboardSales(summary: DashboardSummary | null | undefined, days: number, demoOrders: Order[]) {
  const end = new Date(summary?.generatedAt ?? Date.now());
  const today = shanghaiDay.format(end);
  const midnight = Date.parse(today + "T00:00:00Z");
  const daily = new Map<string, { paidOrders: number; paidGmvCents: number }>(Object.entries(summary?.paidByDay ?? {}));
  for (const order of summary ? [] : demoOrders) {
    if (order.paymentState !== "PAID") continue;
    const date = new Date(order.createdAt.replace(" ", "T"));
    if (Number.isNaN(date.getTime())) continue;
    const day = shanghaiDay.format(date);
    const point = daily.get(day) ?? { paidOrders: 0, paidGmvCents: 0 };
    daily.set(day, { paidOrders: point.paidOrders + 1, paidGmvCents: point.paidGmvCents + Math.round(order.amount * 100) });
  }
  // A rolling seven-day window can include parts of eight Shanghai calendar days.
  const startDay = summary?.windowStart && shanghaiDay.format(new Date(summary.windowStart));
  const dayCount = startDay ? 1 + (midnight - Date.parse(startDay + "T00:00:00Z")) / 86400000 : days;
  return Array.from({ length: dayCount }, (_, index) => {
    const day = new Date(midnight - (dayCount - 1 - index) * 86400000).toISOString().slice(0, 10);
    const point = daily.get(day);
    return { label: day.slice(5).replace("-", "/"), gmv: (point?.paidGmvCents ?? 0) / 100, count: point?.paidOrders ?? 0 };
  });
}
