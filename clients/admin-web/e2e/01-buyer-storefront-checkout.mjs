import assert from "node:assert/strict";
import {
  assertZeroVendorAntdLoaded,
  buildConsoleUrl,
  openTrackedContext,
} from "./support/e2eDriver.mjs";

/**
 * Golden E2E 01:
 * 访问 `#market`（验证零 `vendor-antd` 加载）→ 买家登录 → 商品筛选与详情 SKU 矩阵 →
 * 无状态只读 `checkout.preview` 与 `expectedTotalCents` 比价下单
 */
export async function runBuyerStorefrontCheckout({ browser, entryPrefix, fixture }) {
  const ctx = await openTrackedContext(browser);
  try {
    const { page, guards } = await ctx.newPage();

    // 1. 访问 #market 首屏并验证零 vendor-antd 加载
    await page.goto(buildConsoleUrl(entryPrefix, "#market"), {
      waitUntil: "networkidle",
    });
    await page.getByText(fixture.skuA.offer.title).first().waitFor({ timeout: 12_000 });
    assertZeroVendorAntdLoaded(guards, "G01:#market-boot");

    // 2. 买家通过前台弹窗真实登录
    const loginTrigger = page.getByRole("button", { name: /^(?:请登录|会员登录|立即登录|登录)$/ }).first();
    await loginTrigger.click();
    const authDialog = page.getByRole("dialog", { name: "会员登录与注册" });
    await authDialog.waitFor({ timeout: 10_000 });
    await authDialog.getByLabel("账号名").fill(fixture.buyer.login);
    await authDialog.getByLabel("登录密码").fill(fixture.buyer.password);

    await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/auth/login") && r.status() === 200,
        { timeout: 12_000 },
      ),
      authDialog.getByRole("button", { name: "立即登录" }).click(),
    ]);
    await authDialog.waitFor({ state: "hidden", timeout: 10_000 });
    await page.getByText(fixture.buyer.login).first().waitFor({ timeout: 10_000 });

    // 3. 商品双板块筛选（企业清仓 <-> 源头批发）与多规格 SKU 矩阵步进
    await page.getByRole("tab", { name: /企业清仓/ }).first().click();
    await page.getByText(fixture.clearanceTitle).first().waitFor({ timeout: 10_000 });

    await page.getByRole("tab", { name: /源头批发/ }).first().click();
    const productCard = page.getByText(fixture.skuA.offer.title).first();
    await productCard.waitFor({ timeout: 10_000 });
    await productCard.click();

    const stepSkuAButton = page.getByRole("button", { name: /增加.*48mm透明/ });
    await stepSkuAButton.waitFor({ timeout: 10_000 });
    await stepSkuAButton.click();
    await page.getByRole("button", { name: /增加.*60mm米黄/ }).click();

    // 4. 无状态只读 checkout.preview 与 expectedTotalCents 比价下单
    const previews = [];
    const placePayloads = [];
    page.on("response", async (resp) => {
      if (resp.request().method() === "POST" && resp.url().includes("/api/commands/checkout.preview") && resp.status() === 200) {
        try {
          const json = await resp.json();
          previews.push(json?.data ?? json);
        } catch {
          // ignore parse race
        }
      }
    });
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/api/commands/order.place")) {
        placePayloads.push(req.postDataJSON());
      }
    });

    await page.getByRole("button", { name: "立即订购" }).click();
    const confirmDialog = page.getByRole("dialog", { name: "确认订单" });
    await confirmDialog.waitFor({ timeout: 10_000 });

    await confirmDialog.getByPlaceholder("请输入收货人姓名").fill("林采购");
    await confirmDialog.getByPlaceholder("请输入手机或固话号码").fill("13957108866");
    const addrInput = confirmDialog.getByPlaceholder("省 / 市 / 区 / 街道门牌号");
    await addrInput.fill("浙江省杭州市滨江区江南大道588号");

    await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/checkout.preview") && r.status() === 200,
        { timeout: 12_000 },
      ),
      addrInput.blur(),
    ]);

    const submitBtn = confirmDialog.getByRole("button", { name: "提交订单" });
    const [placeResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/order.place"),
        { timeout: 12_000 },
      ),
      submitBtn.click(),
    ]);
    assert.equal(placeResp.status(), 200, "order.place should succeed with HTTP 200");
    await page.getByText("订单已生成，请完成付款").waitFor({ timeout: 10_000 });

    assert.ok(previews.length >= 1, "must execute stateless checkout.preview before order.place");
    assert.equal(placePayloads.length, 1, "must send exactly 1 order.place command");
    const latestPreview = previews.at(-1);
    const sentPlace = placePayloads[0];
    assert.equal(
      sentPlace.expectedTotalCents,
      latestPreview.totalCents,
      "order.place expectedTotalCents must match checkout.preview totalCents",
    );
    assert.equal(
      "checkoutQuoteId" in sentPlace,
      false,
      "stateless order.place must not send legacy stateful checkoutQuoteId",
    );

    ctx.assertClean("G01-buyer-storefront-checkout");
    return {
      zeroVendorAntdAtBoot: true,
      previewCount: previews.length,
      expectedTotalCents: sentPlace.expectedTotalCents,
    };
  } finally {
    await ctx.close();
  }
}
