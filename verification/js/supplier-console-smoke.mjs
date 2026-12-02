import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(process.cwd());
const outputDir =
  process.env.SUPPLIER_CONSOLE_ARTIFACT_DIR ??
  path.resolve(root, "..", "artifacts", "supplier-console");
const url = process.env.SUPPLIER_CONSOLE_URL ?? "http://127.0.0.1:4173/#merchant";
const executablePath =
  process.env.CHROME_PATH ??
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const moduleDirectory =
  process.env.PLAYWRIGHT_NODE_MODULES ??
  "C:\\Users\\Profe\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\node\\node_modules";

const requireFromBundle = createRequire(
  moduleDirectory.endsWith(path.sep)
    ? moduleDirectory
    : `${moduleDirectory}${path.sep}`,
);
const { chromium } = requireFromBundle("playwright");

await mkdir(outputDir, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath,
});
const page = await browser.newPage({
  viewport: { width: 1667, height: 920 },
  deviceScaleFactor: 1,
});
page.setDefaultTimeout(8_000);
const consoleErrors = [];
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});
page.on("pageerror", (error) => consoleErrors.push(error.message));

const checks = [];
const check = async (name, operation) => {
  await operation();
  checks.push({ name, status: "passed" });
};
const screenshot = (name) =>
  page.screenshot({ path: path.join(outputDir, name), fullPage: false });

try {
  await page.goto(url, { waitUntil: "networkidle" });
  await check("S01 dashboard renders live summary cards and panels", async () => {
    await page.locator(".supplier-dashboard-page").waitFor();
    assert.match(
      await page.locator(".supplier-dashboard-heading h1").innerText(),
      /工作台总览/,
    );
    assert.equal(await page.locator(".dashboard-action-card").count(), 3);
    assert.ok(
      (await page.locator(".dashboard-bottom-grid .supplier-dashboard-panel").count()) >=
        3,
    );
  });
  await screenshot("S01-dashboard-final.png");

  await page.getByRole("button", { name: "商品与报价" }).click();
  await check("S02 filters and table render product pricing", async () => {
    await page.locator(".offers-page").waitFor();
    assert.match(
      await page.locator(".supplier-page-heading h1").innerText(),
      /报价/,
    );
    assert.ok(
      (await page.locator(".offers-table .supplier-table-row").count()) >= 6,
    );
    await page
      .locator(".supplier-search input")
      .fill("不锈钢管");
    assert.equal(
      await page.locator(".offers-table .supplier-table-row").count(),
      1,
    );
    await page.locator(".supplier-search input").fill("");
  });
  await screenshot("S02-offers-initial-final.png");

  await check("S02 rejects increasing tier prices", async () => {
    await page
      .locator(".offer-actions button", { hasText: "编辑报价" })
      .first()
      .click();
    await page.locator(".quote-editor-drawer").waitFor();
    await screenshot("S02-offers-editor-final.png");
    await page
      .locator(
        ".quote-tier-row:not(.is-head) .quote-tier-input:nth-child(2) input",
      )
      .nth(1)
      .fill("999");
    await page.getByRole("button", { name: "保存并重新审核" }).click();
    assert.match(
      await page.locator(".quote-editor-drawer .supplier-inline-error").innerText(),
      /阶梯单价不能高于前一档/,
    );
  });

  await check("S02 saves tier pricing and returns item to review", async () => {
    await page
      .locator(
        ".quote-tier-row:not(.is-head) .quote-tier-input:nth-child(2) input",
      )
      .nth(1)
      .fill("2.38");
    await page.getByRole("button", { name: "保存并重新审核" }).click();
    await page.locator(".quote-editor-drawer").waitFor({ state: "detached" });
    assert.equal(
      await page
        .locator(".offers-table .supplier-table-row")
        .first()
        .locator(".supplier-status-pill")
        .innerText(),
      "待审核",
    );
  });
  await page
    .locator(".toast-stack .toast")
    .first()
    .waitFor({ state: "detached", timeout: 8_000 });

  await page.setViewportSize({ width: 1667, height: 1227 });
  await page.getByRole("button", { name: "客户询盘" }).click();
  await check("S03 opens a real quote drawer and validates the expiry", async () => {
    await page.locator(".inquiries-page").waitFor();
    await page.locator(".inquiry-table .supplier-table-row").first().click();
    assert.equal(
      await page.locator(".inquiry-reply-drawer h2").innerText(),
      "回复询价",
    );
    const expiry = await page
      .locator('.inquiry-reply-drawer input[type="datetime-local"]')
      .inputValue();
    assert.ok(new Date(expiry).getTime() > Date.now());
  });
  await screenshot("S03-inquiries-initial-final.png");

  await check("S03 submits a quote and moves it to quoted", async () => {
    await page
      .locator(".inquiry-form-section .supplier-prefix-input input")
      .fill("14.80");
    await page.getByRole("button", { name: "提交报价" }).click();
    await page
      .locator(".inquiry-table-card .supplier-tabs button.is-active")
      .filter({ hasText: "已报价" })
      .waitFor();
    assert.equal(
      await page.locator(".inquiry-reply-drawer h2").innerText(),
      "报价详情",
    );
  });
  await screenshot("S03-inquiry-quoted-final.png");
  await page
    .locator(".toast-stack .toast")
    .first()
    .waitFor({ state: "detached", timeout: 8_000 });

  await page.setViewportSize({ width: 1667, height: 1000 });
  await page.getByRole("button", { name: "订单发货" }).click();
  await check("S04 renders order detail and remaining quantity", async () => {
    await page.locator(".shipping-page").waitFor();
    await page.locator(".shipping-table .supplier-table-row").first().click();
    assert.equal(await page.locator(".order-drawer h2").innerText(), "订单详情");
    assert.match(
      await page.locator(".order-drawer-product").innerText(),
      /应发 200 · 已发 0/,
    );
  });
  await screenshot("S04-shipping-detail-final.png");

  await check("S05 blocks shipment without a tracking number", async () => {
    await page
      .locator(".order-drawer-footer")
      .getByRole("button", { name: "去发货" })
      .click();
    await page.getByRole("button", { name: "确认发货" }).click();
    assert.match(
      await page.locator(".order-drawer .supplier-inline-error").innerText(),
      /请填写真实物流单号/,
    );
  });
  await screenshot("S05-shipping-confirm-final.png");

  await check("S05 submits a real shipment form in mock mode", async () => {
    await page
      .locator(".shipment-logistics input")
      .fill("SF2611200012345");
    await page.getByRole("button", { name: "确认发货" }).click();
    await page
      .locator(".shipping-table-card .supplier-tabs button.is-active")
      .filter({ hasText: "已发货" })
      .waitFor();
    assert.equal(await page.locator(".order-drawer h2").innerText(), "订单详情");
    assert.equal(
      await page.locator(".shipping-table .supplier-table-row").first().locator(".supplier-status-pill").innerText(),
      "已发货",
    );
  });
  await screenshot("S04-shipping-submitted-final.png");

  assert.deepEqual(consoleErrors, []);
  await writeFile(
    path.join(outputDir, "smoke-summary.json"),
    JSON.stringify(
      {
        url,
        viewport: { width: 1667, height: 1000 },
        checks,
        consoleErrors,
        generatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
    "utf8",
  );
  process.stdout.write(
    JSON.stringify(
      {
        passed: checks.length,
        screenshots: outputDir,
        checks,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
