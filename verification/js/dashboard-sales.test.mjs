import assert from "node:assert/strict";
import { test } from "node:test";
import { dashboardSales } from "../../clients/admin-web/src/pages/dashboardSales.ts";

test("live GMV uses Shanghai payment days, including both partial ends of the rolling window", () => {
  const summary = {
    windowStart: "2026-11-23T16:05:00Z",
    generatedAt: "2026-11-30T16:05:00Z",
    paidByDay: {
      "2026-11-24": { paidOrders: 1, paidGmvCents: 99 },
      "2026-12-01": { paidOrders: 2, paidGmvCents: 201 },
    },
  };
  const orders = [{ createdAt: summary.generatedAt, paymentState: "PAID", amount: 900 }];
  const days = dashboardSales(summary, 7, orders);
  assert.equal(days.length, 8);
  assert.deepEqual(days[0], { label: "11/24", gmv: 0.99, count: 1 });
  assert.deepEqual(days.at(-1), { label: "12/01", gmv: 2.01, count: 2 });
  assert.equal(days.reduce((sum, day) => sum + day.count, 0), 3);
  assert.equal(days.reduce((sum, day) => sum + Math.round(day.gmv * 100), 0), 300);
});
