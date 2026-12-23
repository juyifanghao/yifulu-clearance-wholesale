import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(new URL("../package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const webSource = new URL("../src/domain/listingAvailability.ts", import.meta.url);
const { module: web } = await runnerImport(fileURLToPath(webSource), {
  configFile: false,
});
const mini = admin("../mini-program/utils/listingAvailability.js");

test("LISTING_UNAVAILABLE_CODES matches exactly between Web and Mini-Program", () => {
  assert.deepEqual(
    [...mini.LISTING_UNAVAILABLE_CODES].sort(),
    [...web.LISTING_UNAVAILABLE_CODES].sort(),
  );
});

test("isListingUnavailableError and resolveListingUnavailableMessage match across all codes", () => {
  const cases = [
    null,
    undefined,
    {},
    { status: 500, code: "INTERNAL_ERROR" },
    { status: 409, code: "OUT_OF_STOCK" },
    { status: 404, code: "OTHER" },
    { status: 400, code: "NOT_FOUND" },
    { status: 409, code: "LISTING_NOT_PUBLISHED" },
    { status: 403, code: "MERCHANT_NOT_ACTIVE" },
    { status: 409, code: "INVALID_LISTING_STATE" },
    { status: 409, code: "LISTING_EXPIRED" },
    { status: 409, code: " LISTING_EXPIRED " },
  ];

  for (const cause of cases) {
    assert.equal(
      mini.isListingUnavailableError(cause),
      web.isListingUnavailableError(cause),
      `isListingUnavailableError mismatch for ${JSON.stringify(cause)}`,
    );
    assert.equal(
      mini.resolveListingUnavailableMessage(cause),
      web.resolveListingUnavailableMessage(cause),
      `resolveListingUnavailableMessage mismatch for ${JSON.stringify(cause)}`,
    );
  }
});
