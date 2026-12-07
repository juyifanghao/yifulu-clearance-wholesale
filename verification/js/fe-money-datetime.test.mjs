import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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

test("Issue #134: Asia/Shanghai conversion fixes 8-hour UTC truncation and cross-midnight date shifts", async () => {
  // Reported merchant after-sales timeline & appointment counterexamples
  assert.equal(formatShanghaiDateTime("2026-12-06T02:18:52Z", true), "2026-12-06 10:18:52");
  assert.equal(formatShanghaiDateTime("2026-12-06T02:18:52Z", false), "2026-12-06 10:18");
  assert.equal(formatShanghaiDateTime("2026-12-02T07:00:00Z"), "2026-12-02 15:00");
  // Cross-midnight UTC -> Asia/Shanghai shifts date forward by 1 day
  assert.equal(formatShanghaiDateTime("2026-12-01T18:00:00Z"), "2026-12-02 02:00");
  assert.equal(formatShanghaiDateTime("2026-12-01T18:00:00Z", true), "2026-12-02 02:00:00");
  assert.equal(formatShanghaiDate("2026-12-01T18:00:00Z"), "2026-12-02");
  // Space-separated UTC timestamp and plain Shanghai wall time (no false +8h shift under UTC TZ)
  assert.equal(formatShanghaiDateTime("2026-12-06 02:18:52Z", true), "2026-12-06 10:18:52");
  assert.equal(formatShanghaiDate("2026-12-01 23:30"), "2026-12-01");
  assert.equal(formatShanghaiDate(""), "");
  assert.equal(formatShanghaiDateTime("今天 10:15"), "今天 10:15");

  // Storefront clearance deadline uses Shanghai calendar day across UTC midnight
  const sfSource = new URL("../../clients/admin-web/src/pages/storefront/storefrontFormat.ts", import.meta.url);
  const { formatClearanceDeadline } = (await runnerImport(fileURLToPath(sfSource), { configFile: false })).module;
  assert.equal(formatClearanceDeadline("2026-12-01T18:00:00Z")?.dateText, "2026-12-02");
  assert.equal(formatClearanceDeadline("2026-12-01 23:30")?.dateText, "2026-12-01");
  assert.equal(formatClearanceDeadline("2026-12-02T07:00:00Z")?.dateText, "2026-12-02");
  assert.equal(formatClearanceDeadline("待定")?.dateText, "待定");

  // Mini-program shared formatter aligns with Asia/Shanghai conversion
  const mpFormat = createRequire(import.meta.url)("../../clients/mini-program/utils/format.js");
  assert.equal(mpFormat.timeText("2026-12-06T02:18:52Z"), "2026-12-06 10:18");
  assert.equal(mpFormat.timeText("2026-12-06T02:18:52Z", true), "2026-12-06 10:18:52");
  assert.equal(mpFormat.timeText("2026-12-02T07:00:00Z"), "2026-12-02 15:00");
  assert.equal(mpFormat.timeText("2026-12-01T18:00:00Z"), "2026-12-02 02:00");
  assert.equal(mpFormat.timeText("2026-12-06 02:18:52Z"), "2026-12-06 10:18");
});

test("Issue #134: merchant wholesale catalog and merchant joinedAt map UTC timestamps to Asia/Shanghai", async t => {
  const originalLive = process.env.VITE_LIVE_MODE;
  process.env.VITE_LIVE_MODE = "true";
  const storage = new Map();
  const globalDescriptors = ["sessionStorage", "window"].map(key => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: key => storage.delete(key),
    },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { hash: "" }, dispatchEvent: () => true },
  });
  t.after(() => {
    if (originalLive === undefined) delete process.env.VITE_LIVE_MODE;
    else process.env.VITE_LIVE_MODE = originalLive;
    for (const [key, descriptor] of globalDescriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });

  const apiSource = new URL("../../clients/admin-web/src/services/api.ts", import.meta.url);
  const merchantApiSource = new URL("../../clients/admin-web/src/pages/merchant/api/merchantWholesaleApi.ts", import.meta.url);
  const { api } = (await runnerImport(fileURLToPath(apiSource), { configFile: false })).module;
  const { loadMerchantWholesaleCatalog } = (await runnerImport(fileURLToPath(merchantApiSource), { configFile: false })).module;

  const fetchMock = t.mock.method(globalThis, "fetch", async url => {
    const href = String(url);
    if (href.includes("view=merchants")) {
      return Response.json({
        data: {
          items: [
            {
              id: "mer_tz_1",
              legalName: "时区测试商户",
              _shopName: "时区测试店",
              state: "ACTIVE",
              createdAt: "2026-12-01T18:00:00Z",
            },
          ],
          nextCursor: null,
        },
      });
    }
    if (href.includes("view=listings")) {
      return Response.json({
        data: {
          items: [
            {
              id: "lst_tz_1",
              targetId: "off_tz_1",
              stockId: "stk_tz_1",
              merchantId: "mer_tz_1",
              scene: "WHOLESALE",
              state: "PUBLISHED",
              publishedAt: "2026-12-02T07:00:00Z",
              _detail: {
                id: "off_tz_1",
                title: "标准批发测试件",
                category: "GENERAL",
                unit: "件",
                minOrderQty: 1,
                purchaseStep: 1,
                tiers: [{ threshold: 1, unitPriceCents: 1200 }],
                specs: {},
                images: [],
                deliveryMethods: ["SHIP"],
                deliveryFeeCents: 0,
                fulfillmentMode: "COMPANY_WAREHOUSE",
                version: 1,
              },
              _inventory: { onHand: 10, reserved: 0, sold: 0, version: 1 },
            },
            {
              id: "lst_tz_2",
              targetId: "off_tz_2",
              stockId: "stk_tz_2",
              merchantId: "mer_tz_1",
              scene: "WHOLESALE",
              state: "PUBLISHED",
              publishedAt: "2026-12-01T18:00:00Z",
              _detail: {
                id: "off_tz_2",
                title: "跨午夜批发测试件",
                category: "GENERAL",
                unit: "件",
                minOrderQty: 1,
                purchaseStep: 1,
                tiers: [{ threshold: 1, unitPriceCents: 2500 }],
                specs: {},
                images: [],
                deliveryMethods: ["SHIP"],
                deliveryFeeCents: 0,
                fulfillmentMode: "COMPANY_WAREHOUSE",
                version: 1,
              },
              _inventory: { onHand: 5, reserved: 0, sold: 0, version: 1 },
            },
          ],
          nextCursor: null,
        },
      });
    }
    throw new Error(`Unexpected fetch: ${href}`);
  });

  const merchantsPage = await api.loadMerchantsPage("platform");
  assert.equal(merchantsPage.items.length, 1);
  assert.equal(merchantsPage.items[0].joinedAt, "2026-12-02");

  const catalogPage = await loadMerchantWholesaleCatalog("mer_tz_1");
  assert.equal(catalogPage.items.length, 2);
  assert.equal(catalogPage.items[0].updatedAt, "2026-12-02 15:00");
  assert.equal(catalogPage.items[1].updatedAt, "2026-12-02 02:00");
  assert.ok(fetchMock.mock.callCount() >= 2);
});

test("Shanghai dateTime helpers remain bit-for-bit identical under TZ=UTC and TZ=America/Los_Angeles", () => {
  const adminPkg = fileURLToPath(new URL("../../clients/admin-web/package.json", import.meta.url));
  const dateTimeTs = fileURLToPath(new URL("../../clients/admin-web/src/domain/dateTime.ts", import.meta.url));
  const script = `
    import { createRequire } from "node:module";
    import { pathToFileURL } from "node:url";
    const admin = createRequire(${JSON.stringify(adminPkg)});
    const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
    const dt = (await runnerImport(${JSON.stringify(dateTimeTs)}, { configFile: false })).module;
    console.log(JSON.stringify({
      dayBefore: dt.formatShanghaiDate("2026-11-30T15:59:59Z"),
      dayAfter: dt.formatShanghaiDate("2026-11-30T16:05:00Z"),
      wall: dt.formatShanghaiDateTime("2026-11-30T16:05:07Z", true),
      parsed: dt.parseShanghaiInputTime("2026-12-01T00:05"),
    }));
  `;
  const expected = {
    dayBefore: "2026-11-30",
    dayAfter: "2026-12-01",
    wall: "2026-12-01 00:05:07",
    parsed: Date.parse("2026-11-30T16:05:00Z"),
  };
  for (const tz of ["UTC", "America/Los_Angeles"]) {
    const proc = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
      env: { ...process.env, TZ: tz },
      encoding: "utf-8",
    });
    assert.equal(proc.status, 0, `TZ=${tz} failed: ${proc.stderr}`);
    assert.deepEqual(JSON.parse(proc.stdout.trim()), expected, `TZ=${tz} drift`);
  }
});

test("Issues #319/#321: shortCode and shortId strip composite and atomic business ID prefixes cleanly", async () => {
  const formatSource = new URL("../../clients/admin-web/src/utils/format.ts", import.meta.url);
  const { shortCode, shortId } = (await runnerImport(fileURLToPath(formatSource), { configFile: false })).module;

  // Newly added composite & atomic backend prefixes
  assert.equal(shortCode("voucher_0f8c12a3b4d5e6f7"), "0F8C12A3");
  assert.equal(shortId("voucher_0f8c12a3b4d5e6f7"), "#0F8C12A3");
  assert.equal(shortId("voucher_c91b44e2a0011223"), "#C91B44E2");
  assert.notEqual(shortId("voucher_0f8c12a3b4d5e6f7"), shortId("voucher_c91b44e2a0011223"));

  assert.equal(shortCode("late_ord_e921ab449900cc11"), "E921AB44");
  assert.equal(shortId("late_ord_e921ab449900cc11"), "#E921AB44");
  assert.equal(shortCode("late_7788aabbccdd"), "7788AABB");
  assert.equal(shortCode("refund_as_9a8b7c6d5e4f"), "9A8B7C6D");
  assert.equal(shortCode("inv_ord_7f6e5d4c3b2a"), "7F6E5D4C");
  assert.equal(shortCode("invp_55667788aabb"), "55667788");
  assert.equal(shortCode("quote_11223344aabb"), "11223344");
  assert.equal(shortCode("apt_8899aabbccdd"), "8899AABB");
  assert.equal(shortCode("checkout_abcdef123456"), "ABCDEF12");
  assert.equal(shortCode("unit_44332211ff00"), "44332211");
  assert.equal(shortCode("pp_99887766aabb"), "99887766");
  assert.equal(shortCode("mix_1234abcd5678"), "1234ABCD");
  assert.equal(shortCode("audit_fedcba987654"), "FEDCBA98");
  assert.equal(shortCode("bind_a1b2c3d4e5f6"), "A1B2C3D4");

  // Existing prefixes & special document code contracts remain intact
  assert.equal(shortId("pay_ord_1a2b3c4d5e6f"), "#1A2B3C4D");
  assert.equal(shortId("refund_ord_6f5e4d3c2b1a"), "#6F5E4D3C");
  assert.equal(shortId("usr_ec4f724d11223344556677889900aabb"), "#EC4F724D");
  assert.equal(shortId("SIMULATED_TX_1234567890"), "模拟流水 #12345678");
  assert.equal(shortId("SIMULATED_REFUND_abcdef1234"), "模拟退单 #ABCDEF12");
  assert.equal(shortId("SKU-1001"), "SKU-1001");
  assert.equal(shortId("INV-4813"), "INV-4813");

  // Prefix-only, punctuation-only, and blank edge cases fall back cleanly without crashing
  assert.equal(shortCode("voucher_"), "VOUCHER");
  assert.equal(shortCode("late_ord_"), "LATEORD");
  assert.equal(shortCode("ord_---"), "ORD");
  assert.equal(shortCode("___"), "___");
  assert.equal(shortCode(null), "—");
  assert.equal(shortCode("   "), "—");
  assert.equal(shortId(""), "—");
});
