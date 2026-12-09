import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const miniRoot = path.join(repoRoot, "clients", "mini-program");
const harness = require("./client-checks/harness.cjs");
const errors = require(path.join(miniRoot, "utils", "errors.js"));
const catalog = require(path.join(miniRoot, "utils", "catalog.js"));

const plain = (v) => JSON.parse(JSON.stringify(v));

test("#399 & #398 cart allows stepping down to purchaseStep before mixed satisfied and isolates standalone items", async () => {
  const commandCalls = [];
  let cartPayload = {
    version: 3,
    items: [
      { listingId: "off_mix", quantity: 4, selected: true },
      { listingId: "off_solo", quantity: 10, selected: true },
    ],
    merchantGroups: [
      {
        merchantId: "mer_1",
        merchantName: "混批旗舰店",
        merchantActive: true,
        selectedCount: 2,
        selectedGoodsCents: 20000,
        canCheckout: false,
        mixedProgress: [
          {
            mixedGroupId: "mix_1",
            thresholdType: "QUANTITY",
            minimum: 20,
            current: 4,
            shortfall: 16,
            satisfied: false,
            waiveSkuMinimum: true,
            skuMinimumWaived: false,
            quantityUnit: "件",
            unitConflict: false,
          },
        ],
        lines: [
          {
            listingId: "off_mix",
            merchantId: "mer_1",
            title: "免起批混批品",
            unit: "件",
            quantity: 4,
            selected: true,
            minOrderQty: 10,
            purchaseStep: 2,
            available: 50,
            unitPriceCents: 1000,
            lineSubtotalCents: 4000,
            mixedGroupId: "mix_1",
            statusCode: "MIXED_THRESHOLD_NOT_MET",
          },
          {
            listingId: "off_solo",
            merchantId: "mer_1",
            title: "同店非混批单品",
            unit: "件",
            quantity: 10,
            selected: true,
            minOrderQty: 10,
            purchaseStep: 5,
            available: 50,
            unitPriceCents: 1600,
            lineSubtotalCents: 16000,
            mixedGroupId: "",
            statusCode: "OK",
          },
        ],
      },
    ],
  };

  const page = harness.mockPage("cart", {
    request: async (url) => {
      if (url === "/api/cart") return cartPayload;
      throw new Error("Unexpected url " + url);
    },
    command: async (name, body) => {
      commandCalls.push([name, plain(body)]);
      return cartPayload;
    },
  });

  await page.load();
  const group = page.data.groups[0];
  const mixLine = group.lines.find((l) => l.listingId === "off_mix");
  const soloLine = group.lines.find((l) => l.listingId === "off_solo");

  // #399: waiveSkuMinimum=true allows stepping down to purchaseStep even before satisfied=true
  assert.equal(mixLine.lineWaived, true);
  assert.equal(mixLine.canMinus, true);
  await page.step({ currentTarget: { dataset: { id: "off_mix", delta: "-1" } } });
  assert.equal(commandCalls.length, 1);
  assert.equal(commandCalls[0][0], "cart.change");
  assert.equal(commandCalls[0][1].quantity, 2);

  // #399/#398: standalone item in the same shop MUST NOT inherit shop-level waiveSkuMinimum
  assert.equal(soloLine.lineWaived, false);
  assert.equal(soloLine.canMinus, false);
  await page.step({ currentTarget: { dataset: { id: "off_solo", delta: "-1" } } });
  assert.equal(
    commandCalls.length,
    1,
    "standalone item at minOrderQty must NOT step down below minOrderQty",
  );
});

test("#398 waived odd-step monotonic rule never loops quick-fix on already-valid minOrderQty", async () => {
  assert.equal(catalog.isValidPurchaseQuantity(3, 3, 2, true), true);
  assert.equal(catalog.isValidPurchaseQuantity(5, 3, 2, true), true);
  assert.equal(catalog.isValidPurchaseQuantity(2, 3, 2, true), true);
  assert.equal(catalog.isValidPurchaseQuantity(4, 3, 2, true), true);
  assert.equal(catalog.isValidPurchaseQuantity(1, 3, 2, true), false);
  assert.equal(catalog.isValidPurchaseQuantity(4, 3, 2, false), false);

  const page = harness.mockPage("cart", {
    request: async () => ({
      version: 1,
      items: [
        { listingId: "off_valid", quantity: 3, selected: true },
        { listingId: "off_oos", quantity: 10, selected: true },
      ],
      merchantGroups: [
        {
          merchantId: "mer_1",
          merchantName: "奇步长混批店",
          merchantActive: true,
          selectedCount: 2,
          selectedGoodsCents: 10000,
          canCheckout: false,
          mixedProgress: [
            {
              mixedGroupId: "mix_odd",
              thresholdType: "QUANTITY",
              minimum: 5,
              current: 13,
              shortfall: 0,
              satisfied: true,
              waiveSkuMinimum: true,
              skuMinimumWaived: true,
              quantityUnit: "件",
              unitConflict: false,
            },
          ],
          lines: [
            {
              listingId: "off_valid",
              merchantId: "mer_1",
              title: "奇起批偶步长已合法行",
              unit: "件",
              quantity: 3,
              selected: true,
              minOrderQty: 3,
              purchaseStep: 2,
              available: 20,
              unitPriceCents: 1000,
              lineSubtotalCents: 3000,
              mixedGroupId: "mix_odd",
              statusCode: "INVALID_PURCHASE_STEP",
            },
            {
              listingId: "off_oos",
              merchantId: "mer_1",
              title: "缺货截断至最大合法数",
              unit: "件",
              quantity: 10,
              selected: true,
              minOrderQty: 3,
              purchaseStep: 2,
              available: 5,
              unitPriceCents: 1000,
              lineSubtotalCents: 10000,
              mixedGroupId: "mix_odd",
              statusCode: "OUT_OF_STOCK",
            },
          ],
        },
      ],
    }),
  });

  await page.load();
  const validLine = page.data.groups[0].lines[0];
  const oosLine = page.data.groups[0].lines[1];
  assert.equal(validLine.fixQty, 0, "quick-fix must not loop on already-valid waived qty=3");
  assert.equal(oosLine.fixQty, 5, "OUT_OF_STOCK quick-fix should pick largest valid waived qty (5)");
});

test("#400 & #408 cart allows unchecking unavailable selected lines and blocks delivery method conflict", async () => {
  const calls = [];
  const cartData = {
    version: 5,
    items: [
      { listingId: "off_dead_sel", quantity: 2, selected: true },
      { listingId: "off_dead_unsel", quantity: 2, selected: false },
      { listingId: "off_ship", quantity: 5, selected: true },
      { listingId: "off_pickup", quantity: 5, selected: true },
    ],
    merchantGroups: [
      {
        merchantId: "mer_mix",
        merchantName: "冲突与下架测试店",
        merchantActive: true,
        selectedCount: 3,
        selectedGoodsCents: 10000,
        canCheckout: true,
        mixedProgress: [],
        lines: [
          {
            listingId: "off_dead_sel",
            merchantId: "mer_mix",
            title: "已下架但原已勾选",
            unit: "件",
            quantity: 2,
            selected: true,
            statusCode: "UNPUBLISHED",
          },
          {
            listingId: "off_dead_unsel",
            merchantId: "mer_mix",
            title: "已下架未勾选",
            unit: "件",
            quantity: 2,
            selected: false,
            statusCode: "MERCHANT_INACTIVE",
          },
          {
            listingId: "off_ship",
            merchantId: "mer_mix",
            title: "仅快递",
            unit: "件",
            quantity: 5,
            selected: true,
            minOrderQty: 5,
            purchaseStep: 1,
            available: 50,
            unitPriceCents: 1000,
            lineSubtotalCents: 5000,
            deliveryMethods: ["SHIP"],
            statusCode: "OK",
          },
          {
            listingId: "off_pickup",
            merchantId: "mer_mix",
            title: "仅自提",
            unit: "件",
            quantity: 5,
            selected: true,
            minOrderQty: 5,
            purchaseStep: 1,
            available: 50,
            unitPriceCents: 1000,
            lineSubtotalCents: 5000,
            deliveryMethods: ["PICKUP"],
            statusCode: "OK",
          },
        ],
      },
    ],
  };

  const page = harness.mockPage("cart", {
    request: async () => cartData,
    command: async (name, body) => {
      calls.push([name, plain(body)]);
      return cartData;
    },
  });

  await page.load();
  const group = page.data.groups[0];

  // #408 cart-side deliveryMethods conflict blocks checkout with clear hint
  assert.equal(group.deliveryConflict, true);
  assert.equal(group.canCheckout, false);
  assert.match(group.checkoutHint, /所选商品配送方式冲突（仅快递与仅自提不可合单）/);
  page.checkout({ currentTarget: { dataset: { id: "mer_mix" } } });
  assert.equal(page._navCalls.length, 0);
  assert.match(page.data.error, /配送方式冲突/);

  // #400: unavailable selected line CAN be unchecked; unavailable unselected line CANNOT be checked
  await page.toggle({ currentTarget: { dataset: { id: "off_dead_unsel" } } });
  assert.equal(calls.length, 0, "unselected unavailable line must not be checkable");

  await page.toggle({ currentTarget: { dataset: { id: "off_dead_sel" } } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "cart.change");
  assert.equal(calls[0][1].listingId, "off_dead_sel");
  assert.equal(calls[0][1].selected, false);

  // #400: toggling shop-all OFF unchecks ALL selected lines including unavailable selected ones
  calls.length = 0;
  assert.equal(group.allSelected, true);
  await page.toggleGroup({ currentTarget: { dataset: { id: "mer_mix" } } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "cart.batchChange");
  const ids = calls[0][1].items.map((x) => x.listingId).sort();
  assert.deepEqual(ids, ["off_dead_sel", "off_pickup", "off_ship"]);
  assert.ok(calls[0][1].items.every((x) => x.selected === false));
});

test("#409, #410, #413 mini-program error catalog contains payer note, expiry, and maxlength guidance", () => {
  assert.equal(
    errors.message("INVALID_PAYER_NOTE", 422),
    "付款户名与转账备注不能超过 500 个字符",
  );
  assert.equal(
    errors.message("ORDER_EXPIRED", 422),
    "订单支付时效已截止，库存锁定已失效，请重新下单",
  );
  assert.match(errors.message("INVALID_RECEIVER", 422), /80/);
  assert.match(errors.message("INVALID_PHONE", 422), /40/);
  assert.match(errors.message("INVALID_ADDRESS", 422), /500/);

  const checkoutWxml = fs.readFileSync(
    path.join(miniRoot, "pages", "checkout", "index.wxml"),
    "utf8",
  );
  assert.match(checkoutWxml, /data-field="receiver"[^>]*maxlength="80"/);
  assert.match(checkoutWxml, /data-field="phone"[^>]*maxlength="40"/);
  assert.match(checkoutWxml, /data-field="address"[^>]*maxlength="500"/);
});
