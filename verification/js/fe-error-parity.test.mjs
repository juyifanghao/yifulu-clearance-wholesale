import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";

const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const source = new URL("../../clients/admin-web/src/domain/errorCatalog.ts", import.meta.url);
const { module: web } = await runnerImport(fileURLToPath(source), { configFile: false });
const mini = admin("../mini-program/utils/errors.js");

// These existing Mini-Program translations have no explicit Web base entry.
// Compare the exact difference so additions and obsolete exceptions both fail.
const miniOnly = [
  "LOGIN_REQUIRED", "REQUEST_TOO_LARGE", "INVALID_REQUEST", "INTERNAL_ERROR",
  "TAKE_ALL_REQUIRES_ONE_LOT", "INVALID_QUANTITY", "INVALID_AMOUNT", "LISTING_NOT_PUBLISHED",
  "PC_STOREFRONT_DISABLED", "CART_LIMIT", "DUPLICATE_SELECTION", "INVALID_SELECTIONS",
  "MISSING_DELIVERY", "QUOTE_EXPIRED_OR_UNAVAILABLE", "QUOTE_ALREADY_USED", "QUOTE_NOT_OWNED",
  "QUOTE_SCOPE_MISMATCH", "NEGOTIATION_DISABLED", "WHOLESALE_QUOTATION_NOT_SUPPORTED",
  "INVALID_MESSAGE", "PAYMENT_CHANNEL_NOT_ENABLED", "WECHAT_LOGIN_NOT_CONFIGURED",
  "WECHAT_CODE_REJECTED", "INVALID_AFTERSALES_TYPE", "INVALID_REASON", "INVALID_CARRIER",
  "INVALID_TRACKING_NO", "INVALID_PICKUP_POINT", "PICKUP_POINT_MISMATCH", "PICKUP_REQUIRES_HANDOVER",
  "ORDER_NOT_INVOICABLE", "INVALID_INVOICE_STATE", "INVOICE_ALREADY_ISSUED",
];

function assertReadable(message, code) {
  assert.equal(typeof message, "string", code);
  assert.match(message, /\p{Script=Han}/u, code);
  assert.doesNotMatch(message, /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/, code);
}

test("explicit Mini-Program translations match the documented Web catalog coverage", () => {
  const missing = Object.keys(mini.MESSAGES).filter(code => !Object.hasOwn(web.BASE_ERROR_MESSAGES, code));
  assert.deepEqual(missing.sort(), miniOnly.slice().sort());
  for (const code of Object.keys(mini.MESSAGES)) {
    assertReadable(mini.message(code, 400), code);
    assert.equal(mini.message(code, 400), mini.MESSAGES[code], code);
    assertReadable(web.resolveHttpErrorMessage({ code, rawMessage: code, surface: "buyer", status: 400 }), code);
  }
});

test("critical buyer flows keep specific messages on both clients", () => {
  const critical = [
    ...Object.keys(web.SURFACE_ERROR_OVERRIDES.buyer),
    "INVALID_CREDENTIALS", "ACCOUNT_DISABLED", "INVALID_CART_BATCH", "INVALID_CART_MUTATION",
    "ONE_MERCHANT_PER_ORDER", "CHECKOUT_QUOTE_EXPIRED", "CHECKOUT_CHANGED_REPREVIEW",
    "OUT_OF_STOCK", "PICKUP_POINT_REQUIRED", "PICKUP_CODE_UNAVAILABLE", "INVALID_PICKUP_CODE",
    "BANK_SELF_OPERATED_ONLY", "ORDER_ALREADY_PAID", "AFTERSALES_CANNOT_WITHDRAW",
    "REFUND_AMOUNT_EXCEEDED", "REFUND_QUANTITY_EXCEEDED", "REFUND_SHIPMENT_REQUIRED",
    "HISTORICAL_SHIPMENT_REVIEW_REQUIRED", "HISTORICAL_REFUND_SOURCE_REQUIRED",
    "HISTORICAL_REFUND_TARGET_UNRESOLVED", "HISTORICAL_REFUND_QUANTITY_EXCEEDED",
    "INVOICE_PROFILE_DELETED", "INVOICE_AMOUNT_STALE", "INVALID_INVOICE_TITLE",
    "PICKUP_HAS_NO_TRACKING", "MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
    "TEST_CHANNEL_DISABLED", "INVALID_FILE_ENCODING", "MIXED_UNIT_MISMATCH", "RESERVATION_NOT_ACTIVE",
  ];
  for (const code of critical) {
    assert.ok(Object.hasOwn(mini.MESSAGES, code), code);
    assertReadable(mini.message(code, 409), code);
    assertReadable(web.resolveErrorMessage(code, "buyer"), code);
  }
});

test("unknown and inherited message or field names use the status fallback", () => {
  // Inspect the private field dictionary without extending the client module's exports.
  const source = readFileSync(admin.resolve("../mini-program/utils/errors.js"), "utf8");
  const fields = runInNewContext(source + "\nFIELD_NAMES", { module: { exports: {} } });
  for (const dictionary of [mini.MESSAGES, fields]) {
    assert.equal(Object.getPrototypeOf(dictionary), null);
    assert.ok(Object.isFrozen(dictionary));
    assert.equal(dictionary.constructor, undefined);
  }
  for (const code of ["constructor", "toString", "hasOwnProperty", "", "out_of_stock",
    "INVALID_constructor", "MISSING___proto__", null, {}]) {
    assert.equal(mini.message(code, 400), "提交内容未通过校验，请核对填写项后重试");
  }
  assert.equal(mini.message("__proto__", 500), mini.MESSAGES.INTERNAL_ERROR);
  assert.equal(mini.message(" MISSING_RECEIVER ", 400), "请补充必填项：收货人姓名");
  assert.equal(mini.message(" OUT_OF_STOCK ", 400), mini.MESSAGES.OUT_OF_STOCK);
});

test("response errors retain diagnostic identifiers and auth exceptions", () => {
  for (const [status, rawCode, code, requestId, loginRequired, forbidden] of [
    [401, " UNAUTHORIZED ", "UNAUTHORIZED", "req-1", true, false],
    [401, " INVALID_CREDENTIALS ", "INVALID_CREDENTIALS", "", false, false],
    [403, "FORBIDDEN", "FORBIDDEN", "req-3", false, true],
    [403, " SUPPLIER_DISABLED ", "SUPPLIER_DISABLED", "req-4", false, false],
    [401, undefined, "HTTP_401", "", true, false],
    [500, " ", "HTTP_500", "", false, false],
    [400, {}, "HTTP_400", "", false, false],
  ]) {
    const error = mini.fromResponse(status, { code: rawCode, requestId });
    assert.ok(error instanceof Error);
    assert.equal(error.message, mini.message(code, status));
    assert.deepEqual(
      [error.code, error.status, error.requestId, error.ref, error.loginRequired, error.forbidden],
      [code, status, requestId, requestId ? code + " · " + requestId : code, loginRequired, forbidden],
    );
  }
});
