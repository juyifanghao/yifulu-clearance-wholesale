"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  DEFAULT_FIXTURE_SNAPSHOT_DIR,
  VISUAL_FIXTURE_BOOTSTRAP,
  computeTimeShiftPlan,
  decryptPiiEnvelope,
  derivePiiEnvelopeKey,
  detectDatabaseAnchorMs,
  isPiiEnvelope,
  normalizeApiResponseJson,
  shiftDatabaseTimestamps,
  shiftIsoUtcString,
  toShanghaiDate,
} = require("./server-harness.cjs");

const FIXTURE_DB_PATH = path.join(
  DEFAULT_FIXTURE_SNAPSHOT_DIR,
  "local-database.json",
);

function withTempCopy(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "visual-time-align-"));
  const dbPath = path.join(dir, "local-database.json");
  fs.copyFileSync(FIXTURE_DB_PATH, dbPath);
  try {
    return fn(dbPath, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("shiftIsoUtcString 平移毫秒并完整保留亚毫秒精度", () => {
  const orig = "2026-12-05T03:24:46.220699800Z";
  const shifted = shiftIsoUtcString(orig, 15 * 86400000);
  assert.equal(shifted, "2026-12-20T03:24:46.220699800Z");
  const restored = shiftIsoUtcString(shifted, -15 * 86400000);
  assert.equal(restored, orig);
});

test("shiftDatabaseTimestamps 同步解密平移重加密全部 AES-256-GCM 密文与明文聚合", () => {
  withTempCopy((dbPath) => {
    const secret = VISUAL_FIXTURE_BOOTSTRAP.pickupSecret;
    const key = derivePiiEnvelopeKey(secret);
    const anchorBefore = detectDatabaseAnchorMs(dbPath, secret);
    assert.ok(Number.isFinite(anchorBefore), "应成功提取夹具锚点时间");
    assert.equal(toShanghaiDate(anchorBefore), "2026-12-05");

    const dbBefore = JSON.parse(fs.readFileSync(dbPath, "utf8"));
    const readDecoded = (db, type) =>
      db.aggregates
        .filter((a) => a.type === type)
        .map((a) => ({
          id: a.id,
          encrypted: isPiiEnvelope(a.value),
          payload: isPiiEnvelope(a.value)
            ? JSON.parse(decryptPiiEnvelope(a.type, a.id, a.value, key))
            : a.value,
        }));

    const paidBefore = readDecoded(dbBefore, "PaymentOrder").filter(
      (r) => r.payload.paidAt,
    );
    const pickupBefore = readDecoded(dbBefore, "Shipment").filter(
      (r) => r.payload.pickupExpiresAt,
    );
    const lotsBefore = readDecoded(dbBefore, "ClearanceLot");
    assert.ok(paidBefore.length >= 4 && paidBefore.every((r) => r.encrypted));
    assert.ok(pickupBefore.length >= 1 && pickupBefore.every((r) => r.encrypted));
    assert.ok(lotsBefore.length >= 1);

    const deltaMs = 15 * 86400000;
    const stats = shiftDatabaseTimestamps(dbPath, deltaMs, secret);
    assert.ok(stats.encryptedShifted >= 170, `密文平移条数过少: ${stats.encryptedShifted}`);
    assert.ok(stats.plaintextShifted >= 400, `明文平移条数过少: ${stats.plaintextShifted}`);

    const dbAfter = JSON.parse(fs.readFileSync(dbPath, "utf8"));
    const paidAfter = readDecoded(dbAfter, "PaymentOrder").filter(
      (r) => r.payload.paidAt,
    );
    const pickupAfter = readDecoded(dbAfter, "Shipment").filter(
      (r) => r.payload.pickupExpiresAt,
    );
    const lotsAfter = readDecoded(dbAfter, "ClearanceLot");

    assert.equal(
      paidAfter[0].payload.paidAt,
      shiftIsoUtcString(paidBefore[0].payload.paidAt, deltaMs),
    );
    assert.equal(
      pickupAfter[0].payload.pickupExpiresAt,
      shiftIsoUtcString(pickupBefore[0].payload.pickupExpiresAt, deltaMs),
    );
    assert.equal(
      lotsAfter[0].payload.expiresAt,
      shiftIsoUtcString(lotsBefore[0].payload.expiresAt, deltaMs),
    );

    const anchorAfter = detectDatabaseAnchorMs(dbPath, secret);
    assert.equal(anchorAfter, anchorBefore + deltaMs);
  });
});

test("shiftDatabaseTimestamps 使用错误密钥或错误 AAD 时 fail-closed 报错", () => {
  withTempCopy((dbPath) => {
    const wrongSecret = "wrong-secret-00000000000000000000000000000000000000";
    assert.throws(() => {
      shiftDatabaseTimestamps(dbPath, 86400000, wrongSecret);
    });

    const db = JSON.parse(fs.readFileSync(dbPath, "utf8"));
    const firstEnc = db.aggregates.find((a) => isPiiEnvelope(a.value));
    const key = derivePiiEnvelopeKey(VISUAL_FIXTURE_BOOTSTRAP.pickupSecret);
    assert.throws(() => {
      decryptPiiEnvelope(firstEnc.type, `${firstEnc.id}-tampered`, firstEnc.value, key);
    });
  });
});

test("computeTimeShiftPlan 在同日、次日早间、第 15 日跨午夜与模拟回拨场景下数学一致", () => {
  const dbAnchorMs = Date.parse("2026-12-05T03:24:48.640Z");
  const fixedTimeIso = "2026-12-05T02:00:00.000Z";

  // 1. 同日锚点之后：无需平移
  const sameDay = computeTimeShiftPlan({
    dbAnchorMs,
    fixtureDateShanghai: "2026-12-05",
    nowMs: Date.parse("2026-12-05T04:00:00.000Z"),
    fixedTimeIso,
  });
  assert.equal(sameDay.needsShift, false);
  assert.equal(sameDay.dbShiftMs, 0);
  assert.equal(sameDay.apiReverseShiftMs, 0);
  assert.equal(sameDay.paidByDayShiftDays, 0);

  // 2. 次日北京时间 09:00（01:00Z，早于原始种子 03:24Z）：平移后仍严格 <= nowMs，防止 inWindow 漏单
  const nextDayMorningNow = Date.parse("2026-12-06T01:00:00.000Z");
  const nextDay = computeTimeShiftPlan({
    dbAnchorMs,
    fixtureDateShanghai: "2026-12-05",
    nowMs: nextDayMorningNow,
    fixedTimeIso,
  });
  assert.equal(nextDay.needsShift, true);
  assert.equal(nextDay.dayShift, 1);
  assert.ok(nextDay.liveAnchorMs < nextDayMorningNow);
  assert.equal(toShanghaiDate(nextDay.liveAnchorMs), "2026-12-06");
  assert.equal(nextDay.paidByDayShiftDays, -1);
  // 模拟服务端 15 秒后生成 /api/dashboard
  const serverGen = nextDayMorningNow + 15000;
  assert.equal(toShanghaiDate(serverGen + nextDay.apiReverseShiftMs), "2026-12-05");
  assert.equal(
    toShanghaiDate(serverGen - 7 * 86400000 + nextDay.apiReverseShiftMs),
    "2026-11-28",
  );
  // 任何数据库时间戳正向平移后再反向回调，精确还原原始毫秒
  const origExpiry = Date.parse("2027-01-04T03:24:45.031Z");
  assert.equal(origExpiry + nextDay.dbShiftMs + nextDay.apiReverseShiftMs, origExpiry);

  // 3. 第 15 日晚 23:59:30（跨午夜至第 16 日 00:02:30 响应）仍锁定基线日 2026-12-05
  const day15LateNow = Date.parse("2026-12-20T15:59:30.000Z");
  const day15 = computeTimeShiftPlan({
    dbAnchorMs,
    fixtureDateShanghai: "2026-12-05",
    nowMs: day15LateNow,
    fixedTimeIso,
  });
  assert.equal(day15.needsShift, true);
  assert.equal(day15.paidByDayShiftDays, -15);
  const afterMidnightGen = day15LateNow + 180000; // 北京 2026-12-21 00:02:30
  assert.equal(toShanghaiDate(afterMidnightGen + day15.apiReverseShiftMs), "2026-12-05");
  assert.equal(
    toShanghaiDate(afterMidnightGen - 7 * 86400000 + day15.apiReverseShiftMs),
    "2026-11-28",
  );

  // 4. 午夜刚过 5 秒（北京 00:00:05）：返回等待时间以确保平移后 paidAt 不落到前一天
  const justAfterMidnight = Date.parse("2026-12-06T16:00:05.000Z");
  const midnightPlan = computeTimeShiftPlan({
    dbAnchorMs,
    fixtureDateShanghai: "2026-12-05",
    nowMs: justAfterMidnight,
    fixedTimeIso,
  });
  assert.equal(midnightPlan.waitBeforeShiftMs, 15000);
  assert.equal(toShanghaiDate(midnightPlan.liveAnchorMs), "2026-12-07");

  // 5. 红队回拨 DB -15 天 + fixtureDateShanghai = 2026-11-20
  const backdatedDbAnchor = dbAnchorMs - 15 * 86400000;
  const backdated = computeTimeShiftPlan({
    dbAnchorMs: backdatedDbAnchor,
    fixtureDateShanghai: "2026-11-20",
    nowMs: Date.parse("2026-12-05T04:20:00.000Z"),
    fixedTimeIso,
  });
  assert.equal(backdated.needsShift, true);
  assert.equal(backdated.paidByDayShiftDays, 0);
  assert.equal(
    backdatedDbAnchor + backdated.dbShiftMs + backdated.apiReverseShiftMs,
    dbAnchorMs,
  );
});

test("normalizeApiResponseJson 同步回调 /api/dashboard 的 generatedAt/windowStart/paidByDay 与业务倒计时", () => {
  const plan = computeTimeShiftPlan({
    dbAnchorMs: Date.parse("2026-12-05T03:24:48.640Z"),
    fixtureDateShanghai: "2026-12-05",
    nowMs: Date.parse("2026-12-20T01:00:00.000Z"),
    fixedTimeIso: "2026-12-05T02:00:00.000Z",
  });

  const dashboardResp = {
    data: {
      scope: "platform",
      window: "7d",
      generatedAt: "2026-12-20T01:00:05.000Z",
      windowStart: "2026-12-13T01:00:05.000Z",
      paidOrders: 4,
      paidGmvCents: 253300,
      paidByDay: {
        "2026-12-20": { paidOrders: 4, paidGmvCents: 253300 },
      },
    },
  };

  const normalized = normalizeApiResponseJson(dashboardResp, {
    apiReverseShiftMs: plan.apiReverseShiftMs,
    paidByDayShiftDays: plan.paidByDayShiftDays,
  });
  assert.equal(toShanghaiDate(Date.parse(normalized.data.generatedAt)), "2026-12-05");
  assert.equal(toShanghaiDate(Date.parse(normalized.data.windowStart)), "2026-11-28");
  assert.deepEqual(normalized.data.paidByDay, {
    "2026-12-05": { paidOrders: 4, paidGmvCents: 253300 },
  });

  const shiftedExpiry = shiftIsoUtcString("2027-01-04T03:24:45.031072Z", plan.dbShiftMs);
  const catalogResp = {
    data: {
      items: [{ id: "lot_1", expiresAt: shiftedExpiry }],
    },
  };
  const normCatalog = normalizeApiResponseJson(catalogResp, {
    apiReverseShiftMs: plan.apiReverseShiftMs,
    paidByDayShiftDays: plan.paidByDayShiftDays,
  });
  assert.equal(normCatalog.data.items[0].expiresAt, "2027-01-04T03:24:45.031072Z");
});
