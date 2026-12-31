import assert from "node:assert/strict";
import {
  apiRequest,
  buildConsoleUrl,
  openTrackedContext,
} from "./support/e2eDriver.mjs";
import { placePaidOrderViaApi } from "./support/goldenFixture.mjs";

/**
 * Golden E2E 03:
 * 履约发货（电子面单）+ 门店自提 8 位码核销（独立于 `PICKUP_SECRET`）与发货状态同步
 */
export async function runFulfillmentWaybillAndPickup({
  browser,
  baseUrl,
  entryPrefix,
  fixture,
}) {
  // 准备 1 笔快递待发货订单 + 1 笔门店自提待备货订单
  const expressReceiver = `周快运_${fixture.tag}`;
  const pickupReceiver = `陈自提_${fixture.tag}`;

  const expressPlaced = await placePaidOrderViaApi(baseUrl, {
    buyerToken: fixture.buyer.token,
    listingId: fixture.skuB.listing.id,
    quantity: 3,
    method: "SHIP",
    receiver: expressReceiver,
  });
  const pickupPlaced = await placePaidOrderViaApi(baseUrl, {
    buyerToken: fixture.buyer.token,
    listingId: fixture.skuB.listing.id,
    quantity: 2,
    method: "PICKUP",
    receiver: pickupReceiver,
    pickupPointId: fixture.pickupPoint.id,
  });

  const ctx = await openTrackedContext(browser, {
    token: fixture.merchantSeller.token,
  });
  try {
    const { page } = await ctx.newPage();
    await page.goto(buildConsoleUrl(entryPrefix, "#merchant/orders"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByText(expressReceiver).first().waitFor({ timeout: 12_000 });

    // 1. 快递订单：打开录单抽屉 -> 一键获取模拟电子面单 -> 确认发货
    const expressRow = page.locator("tr", { hasText: expressReceiver }).first();
    await expressRow.getByRole("button", { name: "去发货" }).click();

    const issueWaybillBtn = page.getByRole("button", {
      name: /一键获取模拟电子面单|一键获取电子面单/,
    });
    await issueWaybillBtn.waitFor({ timeout: 10_000 });

    const [waybillResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/waybills/issue") && r.status() === 200,
        { timeout: 12_000 },
      ),
      issueWaybillBtn.click(),
    ]);
    const waybillData = (await waybillResp.json())?.data ?? (await waybillResp.json());
    const trackingInput = page.getByLabel("物流运单号");
    assert.ok(
      (await trackingInput.inputValue()).startsWith("SF"),
      "Electronic waybill should populate SF tracking number",
    );

    const [expressShipResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/shipment.create"),
        { timeout: 12_000 },
      ),
      page.getByRole("button", { name: "确认发货" }).click(),
    ]);
    assert.equal(expressShipResp.status(), 200, "Express shipment.create must succeed");

    // 发货完成后等待抽屉完成异步刷新退出忙态并切换为详情态，再点击底栏关闭并等待遮罩彻底消失后切回“待发货”
    await page.getByText("订单详情").first().waitFor({ timeout: 12_000 });
    const closeDrawerBtn = page
      .locator(".ant-drawer-footer")
      .getByRole("button", { name: /关\s*闭/ })
      .first();
    await closeDrawerBtn.waitFor({ state: "visible", timeout: 12_000 });
    await closeDrawerBtn.click();
    await page
      .locator(".ant-drawer-open")
      .waitFor({ state: "hidden", timeout: 12_000 });
    await page.getByRole("tab", { name: /待发货/ }).first().click();
    await page.getByText(pickupReceiver).first().waitFor({ timeout: 10_000 });

    // 2. 门店自提订单：备妥通知自提 -> 生成独立 8 位随机核销码 -> 自提核销台核查并交付核销
    const pickupRow = page.locator("tr", { hasText: pickupReceiver }).first();
    const [pickupReadyResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/shipment.create"),
        { timeout: 12_000 },
      ),
      pickupRow.getByRole("button", { name: "备妥通知自提" }).click(),
    ]);
    assert.equal(pickupReadyResp.status(), 200, "Pickup shipment.create must succeed");
    const pickupShipJson = await pickupReadyResp.json();
    const pickupShipment = pickupShipJson?.data ?? pickupShipJson;

    const codeRes = await apiRequest(
      baseUrl,
      "GET",
      `/api/pickup-code/${encodeURIComponent(pickupShipment.id)}`,
      { token: fixture.buyer.token },
    );
    assert.match(
      String(codeRes.code ?? ""),
      /^\d{8}$/,
      "Pickup code must be an 8-digit numeric code independent of PICKUP_SECRET",
    );

    const codeInput = page.getByLabel("自提核销台提货码");
    await codeInput.fill(codeRes.code);
    await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/pickup-code/lookup") && r.status() === 200,
        { timeout: 12_000 },
      ),
      page.getByRole("button", { name: "核查提货单" }).click(),
    ]);

    const handoverCard = page.getByRole("region", { name: "待交付商品核对卡片" });
    await handoverCard.waitFor({ timeout: 10_000 });
    await handoverCard.getByText("核销后整单完结").waitFor({ timeout: 10_000 });

    const [pickupVerifyResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/api/commands/shipment.pickup"),
        { timeout: 12_000 },
      ),
      handoverCard.getByRole("button", { name: /确认当面交付并核销/ }).click(),
    ]);
    assert.equal(pickupVerifyResp.status(), 200, "shipment.pickup must succeed");

    // 3. 核验微信发货同步状态面板可正常打开以及自提单状态同步为 COMPLETED
    await page.getByRole("button", { name: /微信发货同步状态/ }).click();
    await page.getByRole("dialog").first().waitFor({ timeout: 10_000 });
    await page.keyboard.press("Escape");

    const updatedPickupOrder = await apiRequest(
      baseUrl,
      "GET",
      `/api/resources/orders/${encodeURIComponent(pickupPlaced.order.id)}`,
      { token: fixture.buyer.token },
    );
    assert.equal(updatedPickupOrder.state, "COMPLETED", "Verified pickup order must transition to COMPLETED");

    ctx.assertClean("G03-fulfillment-waybill-and-pickup");
    return {
      expressOrderId: expressPlaced.order.id,
      waybillTrackingNo: waybillData?.trackingNo ?? "",
      pickupOrderId: pickupPlaced.order.id,
      pickupOrderFinalState: updatedPickupOrder.state,
    };
  } finally {
    await ctx.close();
  }
}
