import assert from "node:assert/strict";
import {
  PNG_1X1_BASE64,
  PNG_1X1_BUFFER,
  apiCommand,
  buildConsoleUrl,
  openTrackedContext,
} from "./support/e2eDriver.mjs";
import { placePaidOrderViaApi } from "./support/goldenFixture.mjs";

/**
 * Golden E2E 04:
 * 买家发起售后 → 商家审核 → 平台财务 Maker-Checker 退款执行与对账视图校验
 */
export async function runAftersalesRefundReconciliation({
  browser,
  baseUrl,
  entryPrefix,
  fixture,
}) {
  // 1. 准备买家实付订单（主链路 UI 售后单 + 财务经办人自请款四眼复核对照单）
  const mainReceiver = `孙售后_${fixture.tag}`;
  const mainPlaced = await placePaidOrderViaApi(baseUrl, {
    buyerToken: fixture.buyer.token,
    listingId: fixture.skuB.listing.id,
    quantity: 3,
    method: "SHIP",
    receiver: mainReceiver,
  });

  const makerPlaced = await placePaidOrderViaApi(baseUrl, {
    buyerToken: fixture.buyer.token,
    listingId: fixture.skuB.listing.id,
    quantity: 2,
    method: "SHIP",
    receiver: `李复核_${fixture.tag}`,
  });
  const makerEvidence = await apiCommand(
    baseUrl,
    "evidence.upload",
    { mediaType: "image/png", base64: PNG_1X1_BASE64, purpose: "AFTERSALES" },
    fixture.buyer.token,
  );
  const makerLineId = makerPlaced.order.lines[0].lineId;
  const makerCase = await apiCommand(
    baseUrl,
    "aftersales.open",
    {
      orderId: makerPlaced.order.id,
      type: "REFUND_ONLY",
      quantities: { [makerLineId]: 1 },
      includeFreight: false,
      reason: `财务经办四眼对照_${fixture.tag}`,
      evidenceIds: [makerEvidence.id],
    },
    fixture.buyer.token,
  );
  await apiCommand(
    baseUrl,
    "aftersales.review",
    {
      afterSalesId: makerCase.id,
      approve: true,
      reason: "商家同意仅审核通过交财务请款",
    },
    fixture.merchantSeller.token,
  );
  const makerRefund = await apiCommand(
    baseUrl,
    "refund.request",
    { afterSalesId: makerCase.id },
    fixture.financeMaker.token,
  );

  // 2. 买家在 #market -> 我的订单 真实界面提交售后申请
  const buyerReason = `外箱破损协商退1件_${fixture.tag}`;
  const buyerCtx = await openTrackedContext(browser, {
    token: fixture.buyer.token,
  });
  try {
    const { page } = await buyerCtx.newPage();
    await page.goto(buildConsoleUrl(entryPrefix, "#market"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByText(fixture.buyer.login).first().waitFor({ timeout: 12_000 });
    await page.getByRole("button", { name: "我的订单" }).first().click();
    await page.getByText("申请售后").first().waitFor({ timeout: 12_000 });
    await page.getByRole("button", { name: "申请售后" }).first().click();

    const asDialog = page.getByRole("dialog", { name: "申请售后服务" });
    await asDialog.waitFor({ timeout: 10_000 });
    await asDialog
      .getByPlaceholder("说明问题或协商情况")
      .fill(buyerReason);

    await asDialog.locator('input[type="file"]').first().setInputFiles({
      name: "damage-proof.png",
      mimeType: "image/png",
      buffer: PNG_1X1_BUFFER,
    });

    const [openResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/aftersales.open"),
        { timeout: 12_000 },
      ),
      asDialog.getByRole("button", { name: "提交售后申请" }).click(),
    ]);
    assert.equal(openResp.status(), 200, "aftersales.open must succeed");
    buyerCtx.assertClean("G04-buyer-open-aftersales");
  } finally {
    await buyerCtx.close();
  }

  // 3. 商家在 #merchant/aftersales 审核售后并提交退款请求
  const merchantCtx = await openTrackedContext(browser, {
    token: fixture.merchantSeller.token,
  });
  try {
    const { page } = await merchantCtx.newPage();
    await page.goto(buildConsoleUrl(entryPrefix, "#merchant/aftersales"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByText(buyerReason).first().waitFor({ timeout: 12_000 });
    const asRow = page.locator("tr", { hasText: buyerReason }).first();
    await asRow.getByRole("button", { name: "处理售后" }).click();

    await page.getByLabel("售后审核意见").waitFor({ timeout: 10_000 });
    await page.getByLabel("售后审核意见").fill("核实外箱破损属实，同意退回货款");

    const [reviewResp, refundReqResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/aftersales.review"),
        { timeout: 12_000 },
      ),
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/refund.request"),
        { timeout: 12_000 },
      ),
      page.getByRole("button", { name: "同意并立即退款" }).click(),
    ]);
    assert.equal(reviewResp.status(), 200, "aftersales.review must succeed");
    assert.equal(refundReqResp.status(), 200, "refund.request must succeed");
    merchantCtx.assertClean("G04-merchant-review-aftersales");
  } finally {
    await merchantCtx.close();
  }

  // 4a. 财务经办人（Maker）登录 #platform/finance -> 验证本人发起退款被四眼原则拦截禁用
  const makerCtx = await openTrackedContext(browser, {
    token: fixture.financeMaker.token,
  });
  try {
    const { page } = await makerCtx.newPage();
    await page.goto(buildConsoleUrl(entryPrefix, "#platform/finance"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("tab", { name: /退款执行/ }).click();
    await page
      .getByText("本人发起的退款需另一位财务复核")
      .first()
      .waitFor({ timeout: 12_000 });
    const selfRow = page.locator("tr", { hasText: "本人发起的退款需另一位财务复核" }).first();
    const disabledExecBtn = selfRow
      .getByRole("button", { name: /执行模拟微信退款|执行微信退款|确认退款完成/ })
      .first();
    assert.equal(
      await disabledExecBtn.isDisabled(),
      true,
      "Maker-Checker must disable self-requested refund execution for financeMaker",
    );
    makerCtx.assertClean("G04-finance-maker-guard");
  } finally {
    await makerCtx.close();
  }

  // 4b. 独立财务复核人（Checker）执行退款并发起渠道账单核对 + 对账记录视图校验
  const checkerCtx = await openTrackedContext(browser, {
    token: fixture.financeChecker.token,
  });
  try {
    const { page } = await checkerCtx.newPage();
    await page.goto(buildConsoleUrl(entryPrefix, "#platform/finance"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("tab", { name: /退款执行/ }).click();

    const execBtn = page
      .getByRole("button", { name: /执行模拟微信退款|执行微信退款|确认退款完成/ })
      .first();
    await execBtn.waitFor({ timeout: 12_000 });
    await execBtn.click();

    const refundDialog = page.getByRole("dialog").first();
    await refundDialog.waitFor({ timeout: 10_000 });
    const [execRefundResp] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          (r.url().includes("/api/wechat/refund") || r.url().includes("/api/commands/refund.confirm")),
        { timeout: 12_000 },
      ),
      refundDialog
        .getByRole("button", { name: /确认执行模拟微信退款|确认执行微信退款|确认退款完成/ })
        .click(),
    ]);
    assert.equal(execRefundResp.status(), 200, "Checker refund execution must succeed");

    // 发起渠道对账并在“对账记录”视图核验账实一致
    const statementRef = `WX-E2E-STMT-${fixture.tag.toUpperCase()}`;
    await page.getByRole("button", { name: "发起渠道对账" }).click();
    const reconModal = page.getByRole("dialog", { name: "发起渠道账单核对" });
    await reconModal.waitFor({ timeout: 10_000 });
    await reconModal.getByLabel("外部对账单批次号").fill(statementRef);
    await reconModal.getByRole("button", { name: "一键导入已入账流水" }).click();

    const [reconResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/finance.reconcile"),
        { timeout: 12_000 },
      ),
      reconModal.getByRole("button", { name: "提交对账核对" }).click(),
    ]);
    assert.equal(reconResp.status(), 200, "finance.reconcile must succeed");

    await page.getByRole("tab", { name: /对账记录/ }).click();
    await page.getByText(statementRef).first().waitFor({ timeout: 10_000 });
    const reconRow = page.locator("tr", { hasText: statementRef }).first();
    await reconRow.getByText("账实一致").waitFor({ timeout: 10_000 });

    checkerCtx.assertClean("G04-finance-checker-and-reconcile");
    return {
      mainOrderId: mainPlaced.order.id,
      makerBlockedRefundId: makerRefund.id,
      reconciliationBatch: statementRef,
    };
  } finally {
    await checkerCtx.close();
  }
}
