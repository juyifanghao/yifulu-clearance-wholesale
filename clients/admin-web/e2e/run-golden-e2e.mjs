#!/usr/bin/env node
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runBuyerStorefrontCheckout } from "./01-buyer-storefront-checkout.mjs";
import { runMerchantPublishAndPricing } from "./02-merchant-publish-and-pricing.mjs";
import { runFulfillmentWaybillAndPickup } from "./03-fulfillment-waybill-and-pickup.mjs";
import { runAftersalesRefundReconciliation } from "./04-aftersales-refund-reconciliation.mjs";
import { runPlatformGovernanceAndRbac } from "./05-platform-governance-and-rbac.mjs";
import {
  GOLDEN_SUITE_MANIFEST,
  REPO_ROOT,
  SupervisorCheckpoint,
  apiRequest,
  describeE2eFailure,
  launchHeadlessBrowser,
  normalizeBaseUrl,
  resolveConsoleEntryPrefix,
} from "./support/e2eDriver.mjs";
import { seedGoldenFixture } from "./support/goldenFixture.mjs";
import { startSimulatedContractServer } from "./support/simulateServer.mjs";

const RUNNERS_BY_ID = Object.freeze({
  G01: runBuyerStorefrontCheckout,
  G02: runMerchantPublishAndPricing,
  G03: runFulfillmentWaybillAndPickup,
  G04: runAftersalesRefundReconciliation,
  G05: runPlatformGovernanceAndRbac,
});

function gitHead() {
  try {
    return execSync("git rev-parse HEAD", { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

function gitDirty() {
  try {
    return execSync("git status --porcelain", { cwd: REPO_ROOT, encoding: "utf8" }).trim() !== "";
  } catch {
    return false;
  }
}

export async function runGoldenE2eSuite(argv = process.argv.slice(2), env = process.env) {
  const startedAt = new Date().toISOString();
  const useSimulate = argv.includes("--simulate") || env.E2E_SIMULATE === "true";
  const isSpringMysql =
    argv.includes("--spring-mysql") || env.E2E_MODE === "spring-mysql";
  const mode = useSimulate ? "simulate" : isSpringMysql ? "spring-mysql" : "live-base-url";

  const filterIdx = argv.indexOf("--filter");
  const filterTerm = filterIdx >= 0 ? String(argv[filterIdx + 1] ?? "").trim().toLowerCase() : "";

  const resultsDir = path.join(REPO_ROOT, "verification/results");
  const defaultSummaryName =
    mode === "spring-mysql"
      ? "browser-spring-mysql-e2e-summary.json"
      : "browser-golden-e2e-summary.json";
  const summaryFile = env.E2E_SUMMARY_FILE
    ? path.resolve(env.E2E_SUMMARY_FILE)
    : path.join(resultsDir, defaultSummaryName);

  let simServer = null;
  let baseUrl = "";
  let adminLogin = env.E2E_ADMIN_LOGIN || env.BOOTSTRAP_ADMIN_LOGIN || "market_admin";
  let adminPassword = env.E2E_ADMIN_PASSWORD || env.BOOTSTRAP_ADMIN_PASSWORD || "";

  if (useSimulate) {
    simServer = await startSimulatedContractServer();
    baseUrl = simServer.baseUrl;
    adminLogin = simServer.adminLogin;
    adminPassword = simServer.adminPassword;
  } else {
    baseUrl = normalizeBaseUrl(env.BASE_URL);
    if (!adminPassword) {
      throw new Error(
        "Live BASE_URL mode requires E2E_ADMIN_PASSWORD (or BOOTSTRAP_ADMIN_PASSWORD) to bootstrap golden E2E fixture",
      );
    }
  }

  const parsedPort = Number(new URL(baseUrl).port) || null;
  const checkpoint = new SupervisorCheckpoint({
    mode: mode === "spring-mysql" ? "spring-mysql" : "golden",
    resultsDir,
    supervisorId: argv.includes("--supervised") ? env.BROWSER_SUPERVISOR_ID : undefined,
    port: parsedPort,
  });

  let interrupted = false;
  if (argv.includes("--supervised")) {
    process.stdin.once("end", async () => {
      interrupted = true;
      await checkpoint.recordFailure("supervisor-closed");
      process.exit(1);
    });
    process.stdin.resume();
  }

  let browser = null;
  const checks = [];
  let passed = 0;
  let failed = 0;

  try {
    const health = await apiRequest(baseUrl, "GET", "/api/health");
    if (!health || health.status !== "UP") {
      throw new Error(`Target BASE_URL ${baseUrl} /api/health is not UP: ${JSON.stringify(health)}`);
    }
    const entryPrefix = await resolveConsoleEntryPrefix(baseUrl);
    browser = await launchHeadlessBrowser({ headless: env.HEADLESS !== "false" });
    checkpoint.attachBrowser(browser);

    const fixture = await seedGoldenFixture(baseUrl, { adminLogin, adminPassword });
    const selectedCases = GOLDEN_SUITE_MANIFEST.filter(
      (item) =>
        !filterTerm ||
        item.id.toLowerCase() === filterTerm ||
        item.slug.includes(filterTerm) ||
        item.file.toLowerCase().includes(filterTerm),
    );
    if (selectedCases.length === 0) {
      throw new Error(`No golden E2E case matched --filter ${filterTerm}`);
    }

    for (const item of selectedCases) {
      if (interrupted) throw new Error("Supervisor closed stdin");
      await checkpoint.beginCase(item.id);
      const t0 = Date.now();
      try {
        const runner = RUNNERS_BY_ID[item.id];
        const evidence = await runner({ browser, baseUrl, entryPrefix, fixture });
        passed += 1;
        checks.push({
          id: item.id,
          file: item.file,
          name: item.title,
          result: "PASS",
          durationMs: Date.now() - t0,
          evidence: evidence ?? {},
        });
        console.log(`PASS ${item.id} (${item.file}) ${item.title}`);
      } catch (err) {
        failed += 1;
        await checkpoint.recordFailure("case-failed", err);
        const failureInfo = describeE2eFailure(err);
        checks.push({
          id: item.id,
          file: item.file,
          name: item.title,
          result: "FAIL",
          durationMs: Date.now() - t0,
          error: String(err?.message || err),
          diagnostics: failureInfo,
        });
        console.error(`FAIL ${item.id} (${item.file}) ${item.title}\n${err?.stack || err}`);
      }
    }
  } catch (err) {
    await checkpoint.recordFailure("runner-failed", err);
    throw err;
  } finally {
    if (browser) {
      await browser.close().catch(() => undefined);
    }
    if (simServer) {
      await simServer.close().catch(() => undefined);
    }
  }

  fs.mkdirSync(path.dirname(summaryFile), { recursive: true });
  const summary = {
    passed,
    failed,
    exit_code: failed === 0 ? 0 : 1,
    mode,
    commit: gitHead(),
    dirty: gitDirty(),
    startedAt,
    finishedAt: new Date().toISOString(),
    checks,
  };
  fs.writeFileSync(summaryFile, JSON.stringify(summary, null, 2), "utf8");
  console.log(`GOLDEN_E2E_RESULT mode=${mode} passed=${passed} failed=${failed}`);
  return summary;
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  runGoldenE2eSuite()
    .then((summary) => {
      process.exit(summary.failed === 0 ? 0 : 1);
    })
    .catch((err) => {
      console.error("Golden E2E runner failed:", err?.stack || err);
      process.exit(1);
    });
}
