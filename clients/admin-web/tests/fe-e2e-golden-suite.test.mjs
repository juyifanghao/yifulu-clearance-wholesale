import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { runBuyerStorefrontCheckout } from "../e2e/01-buyer-storefront-checkout.mjs";
import { runMerchantPublishAndPricing } from "../e2e/02-merchant-publish-and-pricing.mjs";
import { runFulfillmentWaybillAndPickup } from "../e2e/03-fulfillment-waybill-and-pickup.mjs";
import { runAftersalesRefundReconciliation } from "../e2e/04-aftersales-refund-reconciliation.mjs";
import { runPlatformGovernanceAndRbac } from "../e2e/05-platform-governance-and-rbac.mjs";
import {
  ADMIN_WEB_DIR,
  E2E_DIR,
  GOLDEN_SUITE_MANIFEST,
  REPO_ROOT,
  assertPageClean,
  assertZeroVendorAntdLoaded,
  attachPageGuards,
  buildConsoleUrl,
  describeE2eFailure,
  normalizeBaseUrl,
  resolveBrowserExecutable,
} from "../e2e/support/e2eDriver.mjs";

test("retired verification/js monolith scripts are physically deleted", () => {
  for (const retiredRel of [
    "verification/js/live-behavioral-e2e.cjs",
    "verification/js/browser-run.cjs",
    "verification/js/probe-browser-run.py",
    "verification/js",
  ]) {
    const abs = path.join(REPO_ROOT, retiredRel);
    assert.equal(
      fs.existsSync(abs),
      false,
      `Retired legacy script/directory must be physically deleted: ${retiredRel}`,
    );
  }
});

test("golden Playwright E2E manifest defines 5 concise independent suites and aligns package.json + SpringMySqlBrowserE2EIT", () => {
  assert.equal(GOLDEN_SUITE_MANIFEST.length, 5);
  assert.deepEqual(
    GOLDEN_SUITE_MANIFEST.map((x) => x.id),
    ["G01", "G02", "G03", "G04", "G05"],
  );
  assert.deepEqual(
    GOLDEN_SUITE_MANIFEST.map((x) => x.file),
    [
      "01-buyer-storefront-checkout.mjs",
      "02-merchant-publish-and-pricing.mjs",
      "03-fulfillment-waybill-and-pickup.mjs",
      "04-aftersales-refund-reconciliation.mjs",
      "05-platform-governance-and-rbac.mjs",
    ],
  );

  for (const fn of [
    runBuyerStorefrontCheckout,
    runMerchantPublishAndPricing,
    runFulfillmentWaybillAndPickup,
    runAftersalesRefundReconciliation,
    runPlatformGovernanceAndRbac,
  ]) {
    assert.equal(typeof fn, "function");
  }

  for (const entry of GOLDEN_SUITE_MANIFEST) {
    const suiteFile = path.join(E2E_DIR, entry.file);
    assert.equal(fs.existsSync(suiteFile), true, `Missing golden suite file: ${entry.file}`);
    const lineCount = fs.readFileSync(suiteFile, "utf8").split(/\r?\n/).length;
    assert.ok(
      lineCount >= 40 && lineCount <= 260,
      `Golden suite ${entry.file} must stay concise (40..260 lines), got ${lineCount}`,
    );
  }

  const runnerFile = path.join(E2E_DIR, "run-golden-e2e.mjs");
  assert.equal(fs.existsSync(runnerFile), true);

  const pkg = JSON.parse(
    fs.readFileSync(path.join(ADMIN_WEB_DIR, "package.json"), "utf8"),
  );
  assert.equal(pkg.scripts["test:e2e"], "node e2e/run-golden-e2e.mjs");

  const javaItPath = path.join(
    REPO_ROOT,
    "market-app/src/test/java/com/yifulu/market/SpringMySqlBrowserE2EIT.java",
  );
  const javaItSource = fs.readFileSync(javaItPath, "utf8");
  assert.match(javaItSource, /clients\/admin-web\/e2e\/run-golden-e2e\.mjs/);
  assert.equal(javaItSource.includes("live-behavioral-e2e.cjs"), false);
  assert.equal(javaItSource.includes("browser-run.cjs"), false);
});

test("e2eDriver URL normalization and cross-platform browser discovery behave deterministically", () => {
  assert.equal(normalizeBaseUrl("http://127.0.0.1:8080///"), "http://127.0.0.1:8080");
  assert.equal(
    buildConsoleUrl("http://127.0.0.1:8080/console/", "#market"),
    "http://127.0.0.1:8080/console/#market",
  );
  assert.equal(
    buildConsoleUrl("http://127.0.0.1:4173/", "merchant/orders"),
    "http://127.0.0.1:4173/#merchant/orders",
  );
  assert.throws(() => normalizeBaseUrl(""), /BASE_URL is empty/);
  assert.throws(() => normalizeBaseUrl("ftp://127.0.0.1:21"), /Unsupported BASE_URL protocol/);

  const customExe = resolveBrowserExecutable({
    env: { CHROME_EXECUTABLE_PATH: "/opt/custom/chrome" },
    platform: "linux",
    existsSync: (p) => p === "/opt/custom/chrome",
  });
  assert.equal(customExe, "/opt/custom/chrome");

  const edgeOnWin = resolveBrowserExecutable({
    env: {},
    platform: "win32",
    existsSync: (p) => p.endsWith("msedge.exe"),
  });
  assert.match(String(edgeOnWin), /msedge\.exe$/);

  const missingExe = resolveBrowserExecutable({
    env: {},
    platform: "linux",
    existsSync: () => false,
  });
  assert.equal(missingExe, undefined);
});

test("e2eDriver page guards enforce zero vendor-antd on #market and reject console errors, pageerrors, and HTTP 5xx", () => {
  const fakePage = new EventEmitter();
  const guards = attachPageGuards(fakePage);

  fakePage.emit("response", {
    url: () => "http://127.0.0.1:8080/console/assets/index-abc123.js",
    status: () => 200,
    request: () => ({ method: () => "GET", resourceType: () => "script" }),
  });
  fakePage.emit("response", {
    url: () => "http://127.0.0.1:8080/api/catalog",
    status: () => 200,
    request: () => ({ method: () => "GET", resourceType: () => "fetch" }),
  });

  assert.doesNotThrow(() => assertZeroVendorAntdLoaded(guards, "#market"));
  assert.doesNotThrow(() => assertPageClean(guards, "clean-page"));

  // Counterexample 1: vendor-antd chunk loaded on #market
  fakePage.emit("response", {
    url: () => "http://127.0.0.1:8080/console/assets/vendor-antd-9f8e7d.js",
    status: () => 200,
    request: () => ({ method: () => "GET", resourceType: () => "script" }),
  });
  assert.throws(() => assertZeroVendorAntdLoaded(guards, "#market"), /ZERO vendor-antd/);

  // Counterexample 2: HTTP 5xx response
  fakePage.emit("response", {
    url: () => "http://127.0.0.1:8080/api/commands/order.place",
    status: () => 502,
    request: () => ({ method: () => "POST", resourceType: () => "fetch" }),
  });
  assert.throws(() => assertPageClean(guards, "5xx-page"), /HTTP 5xx response detected/);

  // Counterexample 3: uncaught pageerror & console.error
  const fakePage2 = new EventEmitter();
  const guards2 = attachPageGuards(fakePage2);
  fakePage2.emit("console", { type: () => "error", text: () => "React hydration error" });
  assert.throws(() => assertPageClean(guards2, "console-err"), /console\.error detected/);

  const fakePage3 = new EventEmitter();
  const guards3 = attachPageGuards(fakePage3);
  fakePage3.emit("pageerror", new Error("Uncaught TypeError: boom"));
  assert.throws(() => assertPageClean(guards3, "page-err"), /uncaught pageerror detected/);
});

test("describeE2eFailure extracts bounded fault markers and line:col without leaking private URLs or tokens", () => {
  const err = new Error("Timeout waiting for selector https://secret.internal/tok_secret123");
  err.stack = `${err.message}\n    at runBuyerStorefrontCheckout (file:///app/e2e/01-buyer-storefront-checkout.mjs:48:12)`;
  const diag = describeE2eFailure(err);
  assert.deepEqual(diag.markers, ["Timeout"]);
  assert.deepEqual(diag.runnerLocations, ["48:12"]);
  assert.equal(JSON.stringify(diag).includes("tok_secret123"), false);
});
