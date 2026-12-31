import assert from "node:assert/strict";
import {
  buildConsoleUrl,
  openTrackedContext,
} from "./support/e2eDriver.mjs";

/**
 * Golden E2E 05:
 * 平台飞书蓝后台仪表盘 + 商家入驻审批 + 静态角色权限矩阵只读查看与成员角色绑定
 */
export async function runPlatformGovernanceAndRbac({
  browser,
  entryPrefix,
  fixture,
}) {
  const ctx = await openTrackedContext(browser, {
    token: fixture.adminToken,
  });
  try {
    const { page } = await ctx.newPage();

    // 1. 平台飞书蓝后台仪表盘（#platform/dashboard）与 7d/30d 窗口切换
    await page.goto(buildConsoleUrl(entryPrefix, "#platform/dashboard"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByText("经营概览").first().waitFor({ timeout: 12_000 });

    const platformThemeColor = await page.evaluate(() => {
      const scoped = document.querySelector(".yifulu-platform");
      if (!scoped) return "";
      return getComputedStyle(scoped).getPropertyValue("--ant-color-primary").trim().toLowerCase();
    });
    assert.equal(
      platformThemeColor,
      "#2563eb",
      "Platform console must mount Feishu Blue (#2563eb) CSS variable scope",
    );

    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.request().method() === "GET" &&
          r.url().includes("/api/dashboard") &&
          r.url().includes("window=30d") &&
          r.status() === 200,
        { timeout: 12_000 },
      ),
      page.getByText("近 30 天").first().click(),
    ]);

    // 2. 商家入驻准入审批（#platform/merchants）
    await page.goto(buildConsoleUrl(entryPrefix, "#platform/merchants"), {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByText(fixture.pendingMerchant.legalName)
      .first()
      .waitFor({ timeout: 12_000 });

    const pendingRow = page
      .locator("tr", { hasText: fixture.pendingMerchant.legalName })
      .first();
    await pendingRow.getByRole("button", { name: "审核准入" }).click();

    await page
      .getByText(`商家准入审核 · ${fixture.pendingMerchant.legalName}`)
      .waitFor({ timeout: 10_000 });
    await page.getByText("源头工厂").first().click();

    const [merchantReviewResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/merchant.review"),
        { timeout: 12_000 },
      ),
      page.getByRole("button", { name: "确认准入通过并生效" }).click(),
    ]);
    assert.equal(merchantReviewResp.status(), 200, "merchant.review must succeed");

    // 3. 静态角色权限矩阵只读查看与成员角色绑定（#platform/permissions）
    await page.goto(buildConsoleUrl(entryPrefix, "#platform/permissions"), {
      waitUntil: "domcontentloaded",
    });
    const viewPermissionsBtn = page
      .getByRole("button", { name: /查看权限/ })
      .first();
    await viewPermissionsBtn.waitFor({ state: "visible", timeout: 12_000 });

    const dynamicCreateBtnCount = await page
      .getByRole("button", { name: /新建角色/ })
      .count();
    assert.equal(
      dynamicCreateBtnCount,
      0,
      "Static RBAC must not expose dynamic role creation button",
    );

    await viewPermissionsBtn.click();
    await page.getByText(/岗位权限矩阵 · /).first().waitFor({ timeout: 10_000 });
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "分配角色成员" }).click();
    const bindDialog = page.getByRole("dialog", { name: "分配角色成员" });
    await bindDialog.waitFor({ timeout: 10_000 });

    await bindDialog
      .getByPlaceholder("输入成员账号编号")
      .fill(fixture.staffCandidate.userId);

    // 选择角色下拉（默认若未选中则点选第一项静态平台角色；若为高危 ADMIN 则勾选 #770 二次确认）
    const roleSelect = bindDialog.locator(".ant-select").last();
    await roleSelect.click();
    await page.locator(".ant-select-item-option").first().click();

    const adminConfirmCheckbox = bindDialog.getByRole("checkbox", {
      name: /我已核对目标账号，确认授予系统管理员最高权限/,
    });
    if ((await adminConfirmCheckbox.count()) > 0) {
      await adminConfirmCheckbox.check();
    }

    const [bindResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/role.binding"),
        { timeout: 12_000 },
      ),
      bindDialog.getByRole("button", { name: "确认提交授权" }).click(),
    ]);
    assert.equal(bindResp.status(), 200, "role.binding must succeed");
    await page
      .getByText(fixture.staffCandidate.login)
      .first()
      .waitFor({ timeout: 10_000 });

    ctx.assertClean("G05-platform-governance-and-rbac");
    return {
      platformThemeColor,
      approvedMerchantId: fixture.pendingMerchant.id,
      boundStaffLogin: fixture.staffCandidate.login,
    };
  } finally {
    await ctx.close();
  }
}
