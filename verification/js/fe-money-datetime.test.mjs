import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
async function loadDomain(name) {
  const source = new URL(`../../clients/admin-web/src/domain/${name}.ts`, import.meta.url);
  return (await runnerImport(fileURLToPath(source), { configFile: false })).module;
}

const {
  parseYuanToCents, parseOptionalYuanToCents, multiplyYuanQtyToCents,
  centsToYuan, centsToYuanInput, centsToCompactYuanInput,
  formatMoneyYuan, formatCompactMoneyYuan, formatMoneyFromCents, formatStorefrontYuan, splitPricePartsFromCents,
} = await loadDomain("money");
const {
  SHANGHAI_TIME_ZONE, SHANGHAI_OFFSET_MS, formatShanghaiDate, formatShanghaiDateTime,
  parseShanghaiInputTime, toLocalDateTimeInputValue, formatDateTimeInput,
} = await loadDomain("dateTime");

test("decimal inputs round commercially through the safe cent boundary", () => {
  for (const [input, cents] of [
    [1.005, 101], [-1.005, -101], [35.855, 3586], [-35.855, -3586], [19.99, 1999],
    [0.1 + 0.2, 30], [1e-2, 1], [1.25e+3, 125000], [1e-8, 0], [Number.MIN_VALUE, 0],
    [1.0049, 100], ["1.004999", 100], ["-1.004999", -100], [0, 0], [-0, 0], ["-.0049", 0],
    ["  +.05 ", 5], ["00001.", 100], ["9.999", 1000],
    ["90071992547409.914", Number.MAX_SAFE_INTEGER], ["-90071992547409.91", Number.MIN_SAFE_INTEGER],
  ]) assert.equal(parseYuanToCents(input), cents, String(input));
  for (const invalid of [
    null, undefined, "", "  ", "12abc", "abc", "1e5", "NaN", "Infinity", "1,234", ".", "+-1",
    NaN, Infinity, -Infinity, 1e21, "90071992547409.915", "-90071992547409.915",
  ]) assert.equal(parseYuanToCents(invalid), null, String(invalid));
});

test("only missing or blank optional inputs default to zero", () => {
  for (const input of [null, undefined, "", "  ", "0", -0]) assert.equal(parseOptionalYuanToCents(input), 0);
  assert.equal(parseOptionalYuanToCents("12abc"), null);
  assert.equal(parseOptionalYuanToCents("abc"), null);
  assert.equal(parseOptionalYuanToCents("-1.005"), -101);
});

test("whole-quantity multiplication rounds once after computing the total", () => {
  for (const [price, quantity, expected] of [
    [19.99, 3, 5997], [1.005, 2, 201], ["0.1", 3, 30], ["-.005", -3, 2], [".005", -3, -2],
    ["12abc", 0, null], [null, 1, null], [2, 1.5, null], [2, Infinity, null], [2, 2 ** 53, null],
    [".01", Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER], [".02", Number.MAX_SAFE_INTEGER, null],
    ["-20", 0, 0], [1e-7, 100000, 1],
  ]) assert.equal(multiplyYuanQtyToCents(price, quantity), expected);
});

test("fixed and compact inputs retain exact cents up to the integer limit", () => {
  for (const [cents, fixed, compact] of [
    [0, "0.00", "0"], [-0, "0.00", "0"], [5, "0.05", "0.05"], [500, "5.00", "5"],
    [550, "5.50", "5.5"], [555, "5.55", "5.55"], [1230, "12.30", "12.3"],
    [-105, "-1.05", "-1.05"], [-50, "-0.50", "-0.5"], [10000, "100.00", "100"],
    [1.5, "0.01", "0.015"], [Number.MAX_SAFE_INTEGER, "90071992547409.91", "90071992547409.91"],
  ]) {
    assert.equal(centsToYuanInput(cents), fixed);
    assert.equal(centsToCompactYuanInput(cents), compact);
  }
  for (const value of [null, undefined, NaN, Infinity]) {
    assert.equal(centsToYuanInput(value), "0.00");
    assert.equal(centsToCompactYuanInput(value), "0");
    assert.equal(centsToYuan(value), 0);
  }
  assert.equal(centsToYuanInput(-0.1), "0.00");
  assert.equal(centsToYuan(-0), 0);
  assert.equal(centsToYuan(-105), -1.05);
});

test("currency displays preserve grouping, precision and compact units", () => {
  assert.equal(formatMoneyYuan(0.5), "¥0.50");
  assert.equal(formatMoneyYuan(1234.5), "¥1,234.5");
  assert.equal(formatMoneyFromCents(-50), "¥-0.50");
  assert.equal(formatMoneyFromCents(null), "¥0");
  assert.equal(formatCompactMoneyYuan(9999), "¥9,999");
  assert.equal(formatCompactMoneyYuan(12500), "¥1.3万");
  assert.equal(formatStorefrontYuan(null), "0.00");
  assert.equal(formatStorefrontYuan(-0), "0.00");
  assert.equal(formatStorefrontYuan(Number.NaN), "0.00");
  assert.equal(formatStorefrontYuan(123450), "1,234.50");
  assert.deepEqual(splitPricePartsFromCents(-123450), { whole: "-1,234", fraction: "50" });
});

test("Shanghai reporting days and local statement windows cross UTC midnight correctly", () => {
  assert.equal(SHANGHAI_TIME_ZONE, "Asia/Shanghai");
  assert.equal(SHANGHAI_OFFSET_MS, 28800000);
  assert.equal(formatShanghaiDate("2026-11-30T15:59:59Z"), "2026-11-30");
  const epoch = Date.parse("2026-11-30T16:05:00Z");
  for (const value of [epoch, new Date(epoch), "2026-11-30T16:05:00Z"]) {
    assert.equal(formatShanghaiDate(value), "2026-12-01");
  }
  assert.equal(parseShanghaiInputTime(" 2026-12-01T00:05 "), epoch);
  for (const value of ["", "  ", "invalid"]) assert.ok(Number.isNaN(parseShanghaiInputTime(value)));
  assert.equal(formatShanghaiDate("invalid"), "");
});

test("Shanghai display preserves plain wall times and invalid input fallback", () => {
  assert.equal(formatShanghaiDateTime("2026-11-30T16:05:07Z"), "2026-12-01 00:05");
  assert.equal(formatShanghaiDateTime("2026-12-01T00:05:07+0800", true), "2026-12-01 00:05:07");
  assert.equal(formatShanghaiDateTime(" 2026-11-30T16:05:07 "), "2026-11-30 16:05");
  assert.equal(formatShanghaiDateTime("2026-99-30T16:05:07Z", true), "2026-99-30 16:05:07");
  assert.equal(formatShanghaiDateTime(" invalid "), "invalid");
  assert.equal(formatShanghaiDateTime(null), "");
});

test("datetime-local inputs use local fields and caller-selected precision", () => {
  const date = new Date(2026, 0, 2, 3, 4, 5);
  assert.equal(toLocalDateTimeInputValue(date), "2026-01-02T03:04:05");
  assert.equal(toLocalDateTimeInputValue(date, false), "2026-01-02T03:04");
  assert.equal(formatDateTimeInput(date), "2026-01-02T03:04");
  date.setFullYear(12);
  assert.equal(formatDateTimeInput(date), "0012-01-02T03:04");
  for (const invalid of [new Date(NaN), null, "invalid"]) {
    assert.equal(toLocalDateTimeInputValue(invalid), "");
    assert.equal(formatDateTimeInput(invalid), "");
  }
});
