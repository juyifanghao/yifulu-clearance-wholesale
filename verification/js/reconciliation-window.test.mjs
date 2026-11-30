import assert from "node:assert/strict";
import { test } from "node:test";
import { parseShanghaiInputTime } from "../../clients/admin-web/src/constants/domainLabels.ts";

test("reconciliation prefill and submission use the Shanghai reporting day", () => {
  const start = parseShanghaiInputTime("2026-11-15T00:00");
  const end = parseShanghaiInputTime("2026-11-16T00:00");
  assert.equal(new Date(start).toISOString(), "2026-11-14T16:00:00.000Z");
  assert.equal(new Date(end).toISOString(), "2026-11-15T16:00:00.000Z");
  assert.equal(end - start, 86_400_000);
  assert.ok(Number.isNaN(parseShanghaiInputTime("")));
});
