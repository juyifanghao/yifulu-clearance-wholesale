import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../package.json", import.meta.url),
);
const { createServer, createServerModuleRunner } = await import(
  pathToFileURL(admin.resolve("vite"))
);

const srcRoot = new URL("../src/", import.meta.url);
const srcPath = (rel) => fileURLToPath(new URL(rel, srcRoot));

async function withLiveMerchantEnv(t, modules) {
  const prevLive = process.env.VITE_LIVE_MODE;
  process.env.VITE_LIVE_MODE = "true";
  const storage = new Map([["yifulu.market.console.token", "tok_merchant_1"]]);
  const originals = ["sessionStorage", "window"].map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
      clear: () => storage.clear(),
    },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { dispatchEvent: () => true },
  });

  const server = await createServer({
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, ws: false },
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
  });
  const runner = createServerModuleRunner(server.environments.ssr);

  t.after(async () => {
    await runner.close();
    await server.close();
    if (prevLive === undefined) delete process.env.VITE_LIVE_MODE;
    else process.env.VITE_LIVE_MODE = prevLive;
    for (const [key, desc] of originals) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  });

  const loaded = {};
  for (const [alias, relPath] of Object.entries(modules)) {
    loaded[alias] = await runner.import(srcPath(relPath));
  }
  return loaded;
}

test("merchant wholesale API: catalog hides stock without inventory permission and createWithKey sends explicit Idempotency-Key", async (t) => {
  const { queries } = await withLiveMerchantEnv(t, {
    queries: "queries/merchantQueries.ts",
  });
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    seen.push({
      url: String(url),
      method: init?.method ?? "GET",
      idem: init?.headers instanceof Headers ? init.headers.get("Idempotency-Key") : undefined,
    });
    if (String(url).startsWith("/api/query?")) {
      return Response.json({
        data: {
          items: [
            {
              id: "lst_w1",
              version: 2,
              scene: "WHOLESALE",
              state: "SUSPENDED",
              targetId: "off_w1",
              stockId: "stk_w1",
              merchantId: "mer_1",
              _merchantName: "星河工厂",
              _merchantActive: true,
              _sellerType: "FACTORY",
              _detail: {
                id: "off_w1",
                version: 3,
                merchantId: "mer_1",
                spuId: "SPU-1",
                skuCode: "SKU-1",
                title: "不锈钢保温箱",
                category: "PACKAGING",
                unit: "箱",
                minOrderQty: 10,
                purchaseStep: 5,
                tiers: [{ threshold: 10, unitPriceCents: 2500 }],
                mixedGroupId: "",
                deliveryMethods: ["SHIP"],
                deliveryFeeCents: 1500,
                description: "厚壁",
                images: ["ev_img_1"],
                specs: { 规格: "50L" },
                fulfillmentMode: "COMPANY_WAREHOUSE",
              },
              _inventory: { onHand: 100, reserved: 10, sold: 5, version: 4 },
            },
          ],
          nextCursor: "cur_w2",
        },
      });
    }
    return Response.json({ ok: true, txOutcome: "COMMITTED", data: { id: "off_created" } });
  });

  const page = await queries.fetchMerchantWholesaleCatalogPage({
    merchantId: "mer_1",
    canReadInventory: false,
  });
  assert.ok(
    seen[0].url.includes("scene=WHOLESALE"),
    `expected scene=WHOLESALE in listings query URL, got ${seen[0].url}`,
  );
  assert.equal(page.nextCursor, "cur_w2");
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].stock, 0);
  assert.equal(page.inventoryKnownIds.length, 0);
  assert.equal(queries.flattenMerchantWholesalePages([page]).inventoryKnownIds.size, 0);
  assert.equal(page.items[0].status, "SUSPENDED");
  assert.equal(page.items[0].quoteStatus, "NORMAL");
  assert.equal(page.items[0].imageUrl, undefined);

  const created = await queries.createWholesaleOfferWithKey(
    {
      merchantId: "mer_1",
      spuId: "SPU-1",
      skuCode: "SKU-2",
      title: "保温箱2",
      category: "PACKAGING",
      unit: "箱",
      minOrderQty: 10,
      purchaseStep: 5,
      tiers: [{ threshold: 10, unitPriceCents: 2500 }],
      mixedGroupId: "",
      specs: {},
      deliveryMethods: ["SHIP"],
      deliveryFeeCents: 0,
      stock: 50,
      description: "",
      images: ["ev_img_1"],
      fulfillmentMode: "COMPANY_WAREHOUSE",
      supplierId: "",
      supplierSkuCode: "",
      supplierCostCents: null,
    },
    "idem-fixed-key-01",
  );
  assert.equal(created.id, "off_created");
  assert.equal(seen[1].url, "/api/commands/wholesale.create");
  assert.equal(seen[1].idem, "idem-fixed-key-01");
});

test("merchant clearance & appointments API: expired lots omit public media and appointments hydrate lot title + mask phone", async (t) => {
  const { queries } = await withLiveMerchantEnv(t, {
    queries: "queries/merchantQueries.ts",
  });
  t.mock.method(globalThis, "fetch", async (url) => {
    const u = String(url);
    if (u.includes("view=listings")) {
      return Response.json({
        data: {
          items: [
            {
              id: "lst_c1",
              version: 1,
              scene: "CLEARANCE",
              state: "PUBLISHED",
              _effectiveState: "EXPIRED",
              _expired: true,
              targetId: "lot_1",
              stockId: "stk_c1",
              merchantId: "mer_1",
              _merchantActive: true,
              _detail: {
                id: "lot_1",
                version: 2,
                merchantId: "mer_1",
                title: "撤场冷柜批次",
                category: "EQUIPMENT",
                saleMode: "TAKE_ALL",
                assets: [{ assetRef: "A1", name: "冷柜", quantity: 2, unit: "台" }],
                unitOrLotPriceCents: 380000,
                negotiable: true,
                disclosure: { condition: "USED_GOOD", images: ["ev_c1"] },
                deliveryMethods: ["PICKUP"],
                deliveryFeeCents: 0,
                expiresAt: "2020-01-01T00:00:00Z",
                fulfillmentMode: "COMPANY_WAREHOUSE",
              },
              _inventory: { onHand: 1, reserved: 0, sold: 0, version: 1 },
            },
          ],
          nextCursor: null,
        },
      });
    }
    if (u.includes("view=appointments")) {
      return Response.json({
        data: {
          items: [
            {
              id: "apt_1",
              version: 1,
              ownerId: "usr_buyer01",
              merchantId: "mer_1",
              lotId: "lot_1",
              requestedAt: "2026-12-06T02:00:00Z",
              message: "王经理 13812345678 到场验货",
              state: "REQUESTED",
              reply: "",
            },
          ],
          nextCursor: null,
        },
      });
    }
    if (u.includes("/api/resources/lots/lot_1")) {
      return Response.json({ data: { id: "lot_1", title: "撤场冷柜批次" } });
    }
    throw new Error(`Unexpected URL: ${u}`);
  });

  const lotsPage = await queries.fetchMerchantClearanceLotsPage({
    merchantId: "mer_1",
    canReadInventory: false,
  });
  assert.equal(lotsPage.items.length, 1);
  assert.equal(lotsPage.items[0].effectiveState, "EXPIRED");
  assert.equal(lotsPage.items[0].expired, true);
  assert.equal(lotsPage.items[0].hasInventory, false);
  assert.equal(lotsPage.items[0].onHand, 0);
  assert.equal(lotsPage.items[0].imageUrl, undefined);

  const apts = await queries.loadMerchantAppointments("mer_1");
  assert.equal(apts.items.length, 1);
  assert.equal(apts.items[0].lotTitle, "撤场冷柜批次");
  assert.match(apts.items[0].buyerDisplay, /138\*\*\*\*5678/);
});

test("merchant store API: 404 storefront falls back to resource for ACTIVE and returns empty for APPLIED", async (t) => {
  const { queries } = await withLiveMerchantEnv(t, {
    queries: "queries/merchantQueries.ts",
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.startsWith("/api/shops/")) {
      return Response.json({ code: "NOT_FOUND", message: "not found" }, { status: 404 });
    }
    if (u.startsWith("/api/resources/storefronts/")) {
      return Response.json({
        data: {
          shopName: "回退店铺名",
          logoRef: "ev_logo",
          intro: "源头直供",
          servicePhone: "400-111",
          pickupAddress: "一号仓",
        },
      });
    }
    throw new Error(`Unexpected URL: ${u}`);
  });

  const applied = await queries.fetchMerchantStorefront({
    merchantId: "mer_applied",
    fallbackSellerType: "FACTORY",
    fallbackName: "待审店铺",
    merchantState: "APPLIED",
  });
  assert.equal(applied.shopName, "待审店铺");
  assert.equal(applied.sellerType, "FACTORY");
  assert.equal(calls.length, 1);

  const active = await queries.fetchMerchantStorefront({
    merchantId: "mer_active",
    fallbackSellerType: "SELF_OPERATED",
    fallbackName: "默认名",
    merchantState: "ACTIVE",
  });
  assert.equal(active.shopName, "回退店铺名");
  assert.equal(active.sellerType, "SELF_OPERATED");
  assert.equal(calls.length, 3);
});

test("merchant shipping API: validates 8-digit pickup code and ships express order with null pickupExpiresAt", async (t) => {
  const { shipping } = await withLiveMerchantEnv(t, {
    shipping: "queries/merchantOpsQueries.ts",
  });

  await assert.rejects(
    () => shipping.lookupPickupCode("mer_1", "1234"),
    { code: "INVALID_PICKUP_CODE" },
  );

  let shipBody = null;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const u = String(url);
    if (u === "/api/pickup-code/lookup") {
      return Response.json({
        data: {
          shipmentId: "ship_p1",
          orderId: "ord_1",
          merchantId: "mer_1",
          receiver: "张采购",
          phone: "13900001111",
          pickupLocation: "杭州一店",
          pickupExpiresAt: "2026-12-10T10:00:00Z",
          lines: [{ lineId: "l1", title: "测试货品", shipmentQty: 2, orderedQty: 2, receivedQty: 0 }],
          willCompleteOrder: true,
        },
      });
    }
    if (u === "/api/commands/shipment.create") {
      shipBody = JSON.parse(String(init?.body ?? "{}"));
      return Response.json({ ok: true, txOutcome: "COMMITTED", data: { id: "ship_1" } });
    }
    if (u === "/api/resources/orders/ord_1") {
      return Response.json({
        data: {
          id: "ord_1",
          version: 2,
          merchantId: "mer_1",
          scene: "WHOLESALE",
          state: "SHIPPED",
          paymentState: "PAID",
          goodsCents: 10000,
          freightCents: 0,
          totalCents: 10000,
          delivery: { method: "SHIP", receiver: "张采购", phone: "13900001111", address: "杭州" },
          lines: [{ lineId: "l1", listingId: "lst_1", title: "测试货品", quantity: 2, goodsCents: 10000 }],
          shipped: { l1: 2 },
          received: {},
        },
      });
    }
    throw new Error(`Unexpected URL: ${u}`);
  });

  const preview = await shipping.lookupPickupCode("mer_1", "87654321");
  assert.equal(preview.shipmentId, "ship_p1");
  assert.equal(preview.willCompleteOrder, true);
  assert.equal(preview.lines[0].shipmentQty, 2);

  const updated = await shipping.shipMerchantOrder(
    {
      id: "ord_1",
      merchantId: "mer_1",
      merchant: "测试店",
      buyer: "张采购",
      delivery: "物流",
      status: "待发货",
      rawState: "PAID",
      paymentState: "PAID",
      amount: 100,
      items: "测试货品 × 2",
      time: "2026-12-04 10:00",
      scene: "WHOLESALE",
      lines: [{ id: "l1", title: "测试货品", quantity: 2, shipped: 0, received: 0, price: 50 }],
    },
    {
      quantities: { l1: 2 },
      carrier: "顺丰速运",
      trackingNo: "SF999999",
      pickupLocation: "",
      pickupExpiresAt: "",
    },
  );
  assert.equal(shipBody.carrierCode, "SF");
  assert.equal(shipBody.pickupExpiresAt, null);
  assert.equal(updated.id, "ord_1");
});

test("merchant supplier & after-sales API: dispatchQuantity deducts refunded qty and after-sales sums allocation cents", async (t) => {
  const { ops } = await withLiveMerchantEnv(t, {
    ops: "queries/merchantOpsQueries.ts",
  });

  assert.equal(
    ops.dispatchQuantity(
      {
        id: "disp_1",
        version: 1,
        orderId: "ord_1",
        merchantId: "mer_1",
        supplierId: "sup_1",
        state: "PENDING",
        lines: [{ lineId: "l1", title: "货", quantity: 10, supplierSkuCode: "S1" }],
        shipped: {},
        refunded: { l1: 3 },
      },
      { lineId: "l1", title: "货", quantity: 10, supplierSkuCode: "S1" },
    ),
    7,
  );

  t.mock.method(globalThis, "fetch", async (url) => {
    const u = String(url);
    if (u.includes("view=aftersales")) {
      return Response.json({
        data: {
          items: [
            {
              id: "as_1",
              version: 1,
              ownerId: "usr_b1",
              merchantId: "mer_1",
              orderId: "ord_1",
              type: "RETURN_REFUND",
              allocation: {
                quantities: { l1: 2 },
                cents: { l1: 4000 },
                freightCents: 500,
              },
              reason: "外箱破损",
              state: "APPLIED",
              _order: {
                totalCents: 10000,
                delivery: { receiver: "李采购", phone: "13911112222" },
                lines: [{ lineId: "l1", title: "保温箱", quantity: 5 }],
              },
              _refund: { id: "ref_1", state: "PENDING" },
            },
          ],
          nextCursor: null,
        },
      });
    }
    throw new Error(`Unexpected URL: ${u}`);
  });

  const page = await ops.loadMerchantAfterSales("mer_1");
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].totalRefundCents, 4500);
  assert.equal(page.items[0].orderLinesSummary, "保温箱 × 2");
  assert.equal(page.items[0].buyerDisplay, "李采购 · 139****2222");
  assert.equal(page.items[0].refundId, "ref_1");
});


