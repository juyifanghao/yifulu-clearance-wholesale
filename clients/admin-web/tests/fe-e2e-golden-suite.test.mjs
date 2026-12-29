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
  apiCommand,
  apiRequest,
  assertPageClean,
  assertZeroVendorAntdLoaded,
  attachPageGuards,
  buildConsoleUrl,
  describeE2eFailure,
  normalizeBaseUrl,
  resolveBrowserExecutable,
} from "../e2e/support/e2eDriver.mjs";
import { placePaidOrderViaApi, seedGoldenFixture } from "../e2e/support/goldenFixture.mjs";
import { startSimulatedContractServer } from "../e2e/support/simulateServer.mjs";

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

test("simulateServer enforces media publication gate, disabled category filtering, catalog search, and pickup aftersales/multi-package contracts", async () => {
  const sim = await startSimulatedContractServer({ requireSpa: false });
  try {
    const fixture = await seedGoldenFixture(sim.baseUrl, {
      adminLogin: sim.adminLogin,
      adminPassword: sim.adminPassword,
    });

    // 1. #588: /api/catalog supports category, merchantId, and q (title / skuCode / shopName / legalName)
    const byShopName = await apiRequest(
      sim.baseUrl,
      "GET",
      `/api/catalog?q=${encodeURIComponent(fixture.merchant.shopName)}`,
    );
    assert.ok(byShopName.items.length >= 2, "q matching shopName must return published merchant listings");
    const byLegalName = await apiRequest(
      sim.baseUrl,
      "GET",
      `/api/catalog?category=EQUIPMENT&merchantId=${encodeURIComponent(fixture.merchant.id)}&q=${encodeURIComponent("浙江易富路自营旗舰仓")}`,
    );
    assert.equal(byLegalName.items.length, 1);
    assert.equal(byLegalName.items[0].scene, "CLEARANCE");

    // 2. #584: Disabled category disappears from /api/categories and /api/shops/{id}
    await apiCommand(
      sim.baseUrl,
      "category.save",
      {
        code: "HARDWARE",
        name: "五金工具",
        parentCode: "",
        scenes: ["WHOLESALE", "CLEARANCE"],
        sortOrder: 30,
        enabled: false,
      },
      fixture.adminToken,
    );
    const catsAfterDisable = await apiRequest(sim.baseUrl, "GET", "/api/categories");
    assert.equal(catsAfterDisable.some((c) => c.code === "HARDWARE"), false);
    const shopAfterDisable = await apiRequest(
      sim.baseUrl,
      "GET",
      `/api/shops/${encodeURIComponent(fixture.merchant.id)}`,
    );
    assert.equal(shopAfterDisable.categories.includes("HARDWARE"), false);
    assert.equal(shopAfterDisable.categories.includes("PACKAGING"), true);

    // 3. #604: /api/media/{listingId}/{ev} returns 200 when PUBLISHED or unknown seed, 422 when PENDING_REVIEW/SUSPENDED; /api/order-media always returns 200
    const unknownSeedMedia = await fetch(`${sim.baseUrl}/api/media/seed_unknown_1/ev_0`);
    assert.equal(unknownSeedMedia.status, 200);
    const publishedMedia = await fetch(
      `${sim.baseUrl}/api/media/${encodeURIComponent(fixture.skuA.listing.id)}/ev_1`,
    );
    assert.equal(publishedMedia.status, 200);

    await apiCommand(
      sim.baseUrl,
      "wholesale.reprice",
      {
        offerId: fixture.skuA.offer.id,
        minOrderQty: 2,
        purchaseStep: 1,
        tiers: [{ threshold: 1, unitPriceCents: 2100 }],
      },
      fixture.merchantSeller.token,
    );
    const repricedMedia = await fetch(
      `${sim.baseUrl}/api/media/${encodeURIComponent(fixture.skuA.listing.id)}/ev_1`,
    );
    assert.equal(repricedMedia.status, 422);
    const repricedBody = await repricedMedia.json();
    assert.equal(repricedBody.code, "LISTING_NOT_PUBLISHED");

    const orderMedia = await fetch(`${sim.baseUrl}/api/order-media/ord_any/ev_1`);
    assert.equal(orderMedia.status, 200);

    // 4. #595/#597: Multi-package pickup willCompleteOrder + active aftersales 422 AFTERSALES_BLOCKS_HANDOVER
    const placed = await placePaidOrderViaApi(sim.baseUrl, {
      buyerToken: fixture.buyer.token,
      listingId: fixture.skuB.listing.id,
      quantity: 5,
      method: "PICKUP",
      receiver: "分批自提买家",
      pickupPointId: fixture.pickupPoint.id,
    });
    const lineId = placed.order.lines[0].lineId;
    const shp1 = await apiCommand(
      sim.baseUrl,
      "shipment.create",
      { orderId: placed.order.id, quantities: { [lineId]: 2 } },
      fixture.merchantSeller.token,
    );
    const shp2 = await apiCommand(
      sim.baseUrl,
      "shipment.create",
      { orderId: placed.order.id, quantities: { [lineId]: 3 } },
      fixture.merchantSeller.token,
    );

    const code1 = (
      await apiRequest(sim.baseUrl, "GET", `/api/pickup-code/${encodeURIComponent(shp1.id)}`, {
        token: fixture.buyer.token,
      })
    ).code;
    const lookup1 = await apiRequest(sim.baseUrl, "POST", "/api/pickup-code/lookup", {
      token: fixture.merchantSeller.token,
      body: { merchantId: fixture.merchant.id, code: code1 },
    });
    assert.equal(lookup1.willCompleteOrder, false, "First partial pickup package must not complete order");

    // Open active aftersales -> both GET /api/pickup-code/{id} and POST /api/pickup-code/lookup must reject with 422
    const asCase = await apiCommand(
      sim.baseUrl,
      "aftersales.open",
      {
        orderId: placed.order.id,
        type: "REFUND_ONLY",
        quantities: { [lineId]: 1 },
        includeFreight: false,
        reason: "包装破损申请售后冻结自提",
        evidenceIds: [],
      },
      fixture.buyer.token,
    );
    const blockedGet = await fetch(`${sim.baseUrl}/api/pickup-code/${encodeURIComponent(shp1.id)}`, {
      headers: { Authorization: `Bearer ${fixture.buyer.token}` },
    });
    assert.equal(blockedGet.status, 422);
    assert.equal((await blockedGet.json()).code, "AFTERSALES_BLOCKS_HANDOVER");

    const blockedLookup = await fetch(`${sim.baseUrl}/api/pickup-code/lookup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixture.merchantSeller.token}`,
      },
      body: JSON.stringify({ merchantId: fixture.merchant.id, code: code1 }),
    });
    assert.equal(blockedLookup.status, 422);
    assert.equal((await blockedLookup.json()).code, "AFTERSALES_BLOCKS_HANDOVER");

    // Reject aftersales -> unblocked; complete partial pickup 1 then verify package 2 has willCompleteOrder=true
    await apiCommand(
      sim.baseUrl,
      "aftersales.review",
      { afterSalesId: asCase.id, approve: false, reason: "驳回恢复自提" },
      fixture.merchantSeller.token,
    );
    await apiCommand(
      sim.baseUrl,
      "shipment.pickup",
      { shipmentId: shp1.id, code: code1 },
      fixture.merchantSeller.token,
    );
    const midOrder = await apiRequest(
      sim.baseUrl,
      "GET",
      `/api/resources/orders/${encodeURIComponent(placed.order.id)}`,
      { token: fixture.buyer.token },
    );
    assert.notEqual(midOrder.state, "COMPLETED");

    const code2 = (
      await apiRequest(sim.baseUrl, "GET", `/api/pickup-code/${encodeURIComponent(shp2.id)}`, {
        token: fixture.buyer.token,
      })
    ).code;
    const lookup2 = await apiRequest(sim.baseUrl, "POST", "/api/pickup-code/lookup", {
      token: fixture.merchantSeller.token,
      body: { merchantId: fixture.merchant.id, code: code2 },
    });
    assert.equal(lookup2.willCompleteOrder, true, "Final remaining pickup package must complete order");

    // 5. /api/portal/home & stateful cart.batchChange -> GET /api/cart
    const portalHome = await apiRequest(sim.baseUrl, "GET", "/api/portal/home");
    assert.ok(portalHome.dualChannels.wholesaleCount >= 1);
    assert.ok(portalHome.dualChannels.clearanceCount >= 1);
    assert.ok(Array.isArray(portalHome.kingkongCategories) && portalHome.kingkongCategories.length >= 1);

    await apiCommand(
      sim.baseUrl,
      "cart.batchChange",
      {
        items: [
          { listingId: fixture.skuB.listing.id, delta: 2, selected: true },
          { listingId: fixture.skuA.listing.id, delta: 2, selected: false },
        ],
      },
      fixture.buyer.token,
    );
    const cartAfterAdd = await apiRequest(sim.baseUrl, "GET", "/api/cart", {
      token: fixture.buyer.token,
    });
    assert.equal(cartAfterAdd.items.length, 2);
    assert.equal(cartAfterAdd.merchantGroups.length, 1);
    assert.equal(cartAfterAdd.merchantGroups[0].selectedCount, 1);
    const lineB = cartAfterAdd.merchantGroups[0].lines.find(
      (l) => l.listingId === fixture.skuB.listing.id,
    );
    const lineA = cartAfterAdd.merchantGroups[0].lines.find(
      (l) => l.listingId === fixture.skuA.listing.id,
    );
    assert.equal(lineB?.statusCode, "OK");
    assert.ok((lineB?.available ?? 0) > 0);
    assert.equal(lineA?.statusCode, "UNPUBLISHED");
  } finally {
    await sim.close();
  }
});
