import assert from "node:assert/strict";
import {
  PNG_1X1_BUFFER,
  buildConsoleUrl,
  openTrackedContext,
} from "./support/e2eDriver.mjs";

/**
 * Golden E2E 02:
 * 商家登录 → 进入千牛橙商家后台（`#merchant`）→ 尾货/现货发布与修改阶梯价/混批策略
 */
export async function runMerchantPublishAndPricing({ browser, entryPrefix, fixture }) {
  const ctx = await openTrackedContext(browser);
  try {
    const { page } = await ctx.newPage();

    // 1. 访问 #merchant 未登录门禁页并完成商家登录
    await page.goto(buildConsoleUrl(entryPrefix, "#merchant"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByLabel("账号名").fill(fixture.merchantSeller.login);
    await page.getByLabel("登录密码").fill(fixture.merchantSeller.password);

    await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/auth/login") && r.status() === 200,
        { timeout: 12_000 },
      ),
      page.getByRole("button", { name: "立即登录" }).click(),
    ]);

    await page.getByText(fixture.merchant.shopName).first().waitFor({ timeout: 12_000 });

    // 2. 校验千牛橙主题令牌（.yifulu-merchant / #ff5000）
    const merchantThemeColor = await page.evaluate(() => {
      const scoped = document.querySelector(".yifulu-merchant");
      if (!scoped) return "";
      return getComputedStyle(scoped).getPropertyValue("--ant-color-primary").trim().toLowerCase();
    });
    assert.equal(merchantThemeColor, "#ff5000", "Merchant console must mount Qianniu Orange (#ff5000) CSS variable scope");

    // 3. 进入清仓批次页（#merchant/clearance）发布尾货批次
    await page.goto(buildConsoleUrl(entryPrefix, "#merchant/clearance"), {
      waitUntil: "domcontentloaded",
    });
    const publishClearanceBtn = page.getByRole("button", { name: "发布清仓批次" });
    await publishClearanceBtn.waitFor({ timeout: 10_000 });
    await publishClearanceBtn.click();

    const lotTitle = `尾货304不锈钢保温桶清仓_${fixture.tag}`;
    await page.getByLabel("清仓批次标题").fill(lotTitle);
    await page.getByLabel("清仓价格").fill("89");
    await page.getByLabel("清仓初始库存").fill("25");

    const fileInput = page.locator('input[type="file"]').first();
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          (r.url().includes("/api/evidence/upload") || r.url().includes("/api/commands/evidence.upload")) &&
          r.status() === 200,
        { timeout: 12_000 },
      ),
      fileInput.setInputFiles({
        name: "clearance-lot.png",
        mimeType: "image/png",
        buffer: PNG_1X1_BUFFER,
      }),
    ]);
    await page.getByText("上传清仓实拍照片（1/8）").waitFor({ timeout: 10_000 });

    await page
      .getByRole("checkbox", {
        name: /我确认本店对所发布清仓物资享有合法完整处分权/,
      })
      .check();

    const [clearanceCreateResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/clearance.create"),
        { timeout: 12_000 },
      ),
      page.getByRole("button", { name: "确认发布清仓批次" }).click(),
    ]);
    assert.equal(clearanceCreateResp.status(), 200, "clearance.create must succeed");
    await page.getByText(lotTitle).first().waitFor({ timeout: 10_000 });

    // 4. 进入批发商品与报价页（#merchant/products）配置混批策略并修改阶梯价
    await page.goto(buildConsoleUrl(entryPrefix, "#merchant/products"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByText(fixture.skuA.offer.title).first().waitFor({ timeout: 10_000 });

    await page.getByRole("button", { name: /混批规则设置/ }).click();
    await page.getByText("新建混批规则组").waitFor({ timeout: 10_000 });
    const [mixedResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/wholesale.mixed"),
        { timeout: 12_000 },
      ),
      page.getByRole("button", { name: "保存新增混批规则" }).click(),
    ]);
    assert.equal(mixedResp.status(), 200, "wholesale.mixed must succeed");
    await page.getByText(/生效中/).first().waitFor({ timeout: 10_000 });
    await page.keyboard.press("Escape");

    await page.getByText(fixture.skuA.offer.title).first().click();
    await page.getByRole("button", { name: /添加阶梯/ }).waitFor({ timeout: 10_000 });
    await page.getByRole("button", { name: /添加阶梯/ }).click();
    await page.getByLabel("第3档起订数量").fill("50");
    await page.getByLabel("第3档单价").fill("16");

    const [repriceResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/wholesale.reprice"),
        { timeout: 12_000 },
      ),
      page.getByRole("button", { name: "保存并重新审核" }).click(),
    ]);
    assert.equal(repriceResp.status(), 200, "wholesale.reprice must succeed");
    await page.getByText("3 档阶梯价").first().waitFor({ timeout: 10_000 });

    ctx.assertClean("G02-merchant-publish-and-pricing");
    return {
      merchantThemeColor,
      createdClearanceTitle: lotTitle,
      updatedTierCount: 3,
    };
  } finally {
    await ctx.close();
  }
}
