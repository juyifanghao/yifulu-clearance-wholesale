import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(new URL("../package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const webSource = new URL("../src/domain/clearanceValidity.ts", import.meta.url);
const { module: web } = await runnerImport(fileURLToPath(webSource), {
  configFile: false,
});
const mini = admin("../mini-program/utils/clearanceValidity.js");

const NOW_MS = Date.parse("2026-12-23T04:00:00Z");

function projectSharedValidity(result) {
  return {
    effectiveState: result.effectiveState,
    expired: result.expired,
    invalidReason: result.invalidReason,
    actionable: result.actionable,
    canOrder: result.canOrder,
    canWithdraw: result.canWithdraw,
    countsAsPendingInquiry: result.countsAsPendingInquiry,
    invalidHint: result.buyerInvalidHint ?? result.invalidHint,
  };
}

test("resolveQuoteValidity core state branches match between Web and Mini-Program", () => {
  const cases = [
    { state: "CONSUMED", expiresAt: "2020-01-01T00:00:00Z" },
    { state: "WITHDRAWN", _expired: true },
    { state: "REQUESTED" },
    { state: "ISSUED", expiresAt: "2026-12-23T05:00:00Z" },
    { state: "QUOTED", expiresAt: "2026-12-23T05:00:00Z" },
    { state: "ACCEPTED", expiresAt: "2026-12-23T05:00:00Z" },
    { state: "ISSUED", expiresAt: "2026-12-23T03:00:00Z" },
    { state: "ISSUED", _lot: { version: 1, expiresAt: "2026-12-23T03:59:59Z" } },
    { state: "ISSUED", lotVersion: 1, _lot: { version: 2, expiresAt: "2026-12-24T00:00:00Z" } },
    { state: "ISSUED", _effectiveState: "EXPIRED", _invalidReason: "LOT_EXPIRED" },
    { state: "ISSUED", _effectiveState: "INVALIDATED", _invalidReason: "LOT_UNAVAILABLE" },
    { state: "ISSUED", _invalidReason: "OUT_OF_STOCK" },
    { state: "ISSUED", _effectiveState: "INVALIDATED", _invalidReason: "OUT_OF_STOCK" },
    { state: "EXPIRED" },
    { state: "INVALIDATED", _invalidReason: "LOT_REVISED" },
    { state: "ISSUED", _actionable: false },
  ];

  for (const input of cases) {
    const w = web.resolveQuoteValidity(input, NOW_MS);
    const m = mini.resolveQuoteValidity(input, NOW_MS);
    assert.deepEqual(
      projectSharedValidity(m),
      projectSharedValidity(w),
      `Mismatch for input=${JSON.stringify(input)}`,
    );
  }

  // Explicitly guard #642 OUT_OF_STOCK badge parity
  const webOut = web.resolveQuoteValidity({ state: "ISSUED", _invalidReason: "OUT_OF_STOCK" }, NOW_MS);
  const mpOut = mini.resolveQuoteValidity({ state: "ISSUED", _invalidReason: "OUT_OF_STOCK" }, NOW_MS);
  assert.equal(webOut.buyerBadgeLabel, "批次已售罄失效");
  assert.equal(mpOut.stateText, "批次已售罄失效");
});

test("parseIsoTimestampMs and nextExpiryDelayMs match between Web and Mini-Program", () => {
  for (const raw of [null, undefined, "", "—", "not-a-date", "2026-12-23T05:00:00Z"]) {
    assert.equal(mini.parseIsoTimestampMs(raw), web.parseIsoTimestampMs(raw), String(raw));
  }
  const timestamps = [
    null,
    "2026-12-23T03:59:00Z",
    "2026-12-23T04:10:00Z",
    "2026-12-23T06:00:00Z",
  ];
  assert.equal(
    mini.nextExpiryDelayMs(timestamps, NOW_MS),
    web.nextExpiryDelayMs(timestamps, NOW_MS),
  );
  assert.equal(
    mini.nextExpiryDelayMs(["2026-12-23T08:00:00Z"], NOW_MS, 60_000),
    web.nextExpiryDelayMs(["2026-12-23T08:00:00Z"], NOW_MS, 60_000),
  );
});
