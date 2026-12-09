import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const miniRoot = path.join(root, "clients", "mini-program");
const harness = require("./client-checks/harness.cjs");
const plain = (value) => JSON.parse(JSON.stringify(value));

function createWholesaleFixture(overrides = {}) {
  return Object.assign(
    {
      id: "off_500",
      scene: "WHOLESALE",
      merchantId: "mer_1",
      merchantName: "易富路包装厂",
      sellerType: "SELF_OPERATED",
      title: "商用打包带 500m",
      category: "PACKAGING",
      skuCode: "BAND-500",
      specs: { 宽度: "12mm", 颜色: "白" },
      unit: "卷",
      minOrderQty: 4,
      purchaseStep: 2,
      priceCents: 3000,
      tiers: [
        { threshold: 4, unitPriceCents: 3000 },
        { threshold: 9, unitPriceCents: 2600 },
        { threshold: 20, unitPriceCents: 2200 },
      ],
      available: 24,
      availability: "AVAILABLE",
      deliveryMethods: ["SHIP", "PICKUP"],
      deliveryFeeCents: 1500,
      pickupPoints: [
        { id: "pp_1", name: "总仓自提点", address: "萧山路1号", contactPhone: "0571-1111", enabled: true },
        { id: "pp_off", name: "暂停网点", address: "停用路2号", enabled: false },
      ],
      mixedPolicy: {
        enabled: true,
        thresholdType: "QUANTITY",
        minimum: 12,
        quantityUnit: "卷",
        waiveSkuMinimum: true,
      },
      images: ["img_1", "img_2"],
      siblingSkus: [
        {
          listingId: "off_500",
          skuCode: "BAND-500",
          title: "12mm 白色",
          specs: { 宽度: "12mm", 颜色: "白" },
          available: 24,
          priceCents: 3000,
        },
        {
          listingId: "off_700",
          skuCode: "BAND-700",
          title: "15mm 蓝色",
          specs: { 宽度: "15mm", 颜色: "蓝" },
          available: 10,
          priceCents: 3400,
        },
      ],
    },
    overrides,
  );
}

function createClearanceFixture(overrides = {}) {
  return Object.assign(
    {
      id: "lot_takeall",
      scene: "CLEARANCE",
      saleMode: "TAKE_ALL",
      negotiable: true,
      merchantId: "mer_clear",
      merchantName: "杭州设备清仓店",
      sellerType: "MERCHANT",
      title: "门店展示冰柜整批清仓",
      category: "EQUIP",
      priceCents: 88000,
      available: 1,
      availability: "AVAILABLE",
      deliveryMethods: ["PICKUP"],
      deliveryFeeCents: 0,
      pickupPoints: [{ id: "pp_c1", name: "清仓仓库", address: "良渚仓3号" }],
      assets: [
        { name: "立式展示柜", quantity: 2, unit: "台" },
        { name: "不锈钢操作台", quantity: 1, unit: "套" },
      ],
      disclosure: {
        condition: "USED_EQUIPMENT",
        publicLocation: "杭州余杭仓",
        defects: "边角轻微划痕",
        handoverTerms: "买家自提装车",
        afterSalesTerms: "现场验货确认",
        images: ["clr_img_1"],
      },
      expiresAt: "2027-03-01T08:00:00Z",
    },
    overrides,
  );
}

function attachSetDataTrace(page) {
  const patches = [];
  const orig = page.setData.bind(page);
  page.setData = (patch) => {
    patches.push(Object.keys(patch).sort());
    return orig(patch);
  };
  return patches;
}

test("detail WXML bindings and initial Page data keys remain intact", () => {
  const wxml = fs.readFileSync(
    path.join(miniRoot, "pages", "detail", "index.wxml"),
    "utf8",
  );
  const page = harness.mockPage("detail", {});
  const handlers = new Set();
  for (const m of wxml.matchAll(/\b(?:bind|catch)(?:tap|input|blur|change)="([^"]+)"/g)) {
    handlers.add(m[1]);
  }
  assert.ok(handlers.size >= 15, "expected detail WXML event handlers");
  for (const h of handlers) {
    assert.equal(typeof page[h], "function", `missing WXML handler on detail Page: ${h}`);
  }
  for (const key of [
    "id",
    "item",
    "pickupPoints",
    "images",
    "swiperIndex",
    "categoryNames",
    "qty",
    "qtyHint",
    "canMinus",
    "canPlus",
    "canSubmit",
    "activeUnitPriceText",
    "estSubtotalText",
    "unitText",
    "nextTier",
    "tierDiff",
    "nextTierPrice",
    "nextTierThreshold",
    "atBestTier",
    "specSummary",
    "specGroups",
    "siblingList",
    "hasMultiSku",
    "sheetOpen",
    "clearanceSheetOpen",
    "clearanceMode",
    "notePills",
    "cartCount",
    "mixedText",
    "expiresText",
    "message",
    "visitDate",
    "visitTime",
    "visitAt",
    "busy",
    "listingUnavailable",
    "unavailableReason",
    "error",
    "errorRef",
    "authState",
  ]) {
    assert.equal(Object.prototype.hasOwnProperty.call(page.data, key), true, `missing data.${key}`);
  }
  assert.match(page.data.visitDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(page.data.visitTime, "10:00");
});

test("detail wholesale load locks setData sequence, tier alignment, applyNextTier, mixedPolicy and sibling unavailable fallback", async () => {
  const off500 = createWholesaleFixture();
  const off700 = createWholesaleFixture({
    id: "off_700",
    skuCode: "BAND-700",
    specs: { 宽度: "15mm", 颜色: "蓝" },
    priceCents: 3400,
    tiers: [{ threshold: 4, unitPriceCents: 3400 }],
    deliveryFeeCents: 0,
    deliveryMethods: ["SHIP"],
    mixedPolicy: {
      enabled: true,
      thresholdType: "AMOUNT",
      minimum: 50000,
      waiveSkuMinimum: false,
    },
  });
  let failSibling = false;
  const page = harness.mockPage("detail", {
    request: async (url) => {
      if (url === "/api/categories") return [{ code: "PACKAGING", name: "包装耗材" }];
      if (url === "/api/catalog/off_500") return off500;
      if (url === "/api/catalog/off_700") {
        if (failSibling) {
          const err = new Error("not published");
          err.code = "LISTING_NOT_PUBLISHED";
          err.status = 422;
          throw err;
        }
        return off700;
      }
      throw new Error("Unexpected url " + url);
    },
  });
  const trace = attachSetDataTrace(page);
  page.onLoad({ id: "off_500" });
  await page.load("off_500");

  // Verify setData ordering: onLoad -> busy:true -> categoryNames -> detail view -> syncQuantity -> busy:false
  assert.deepEqual(trace[0], ["cartCount", "id"]);
  assert.deepEqual(trace[1], ["authState", "busy", "error", "errorRef"]);
  assert.deepEqual(trace[2], ["categoryNames"]);
  assert.ok(trace[3].includes("pickupPoints") && trace[3].includes("specGroups") && trace[3].includes("mixedText"));
  assert.ok(trace[4].includes("activeUnitPriceText") && trace[4].includes("nextTier") && trace[4].includes("estSubtotalText"));
  assert.deepEqual(trace[5], ["busy"]);

  assert.equal(page.data.item.categoryText, "包装耗材");
  assert.equal(page.data.item.freightText, "运费 ¥15.00");
  assert.equal(page.data.pickupPoints.length, 1);
  assert.equal(page.data.pickupPoints[0].id, "pp_1");
  assert.equal(page.data.mixedText, "同店混批：满 12卷 不限单款起批");
  assert.equal(page.data.hasMultiSku, true);
  assert.equal(page.data.specSummary, "宽度：12mm；颜色：白");
  assert.equal(page.data.qty, "4");
  assert.equal(page.data.activeUnitPriceText, "30.00");
  assert.equal(page.data.estSubtotalText, "120.00");
  // threshold 9 aligns to min=4, step=2 => 10
  assert.equal(page.data.nextTierThreshold, 10);
  assert.equal(page.data.tierDiff, 6);
  assert.equal(page.data.nextTierPrice, "26.00");
  assert.equal(page.data.atBestTier, false);
  assert.equal(page.data.canMinus, false);
  assert.equal(page.data.canPlus, true);
  assert.equal(page.data.canSubmit, true);

  page.applyNextTier();
  assert.equal(page.data.qty, "10");
  assert.equal(page.data.activeUnitPriceText, "26.00");
  assert.equal(page.data.estSubtotalText, "260.00");
  assert.equal(page.data.item.tiers[1].active, true);
  assert.equal(page.data.nextTierThreshold, 20);
  assert.equal(page.data.tierDiff, 10);

  page.applyNextTier();
  assert.equal(page.data.qty, "20");
  assert.equal(page.data.activeUnitPriceText, "22.00");
  assert.equal(page.data.nextTier, null);
  assert.equal(page.data.atBestTier, true);

  // Sibling unavailable keeps current item intact and marks target sibling soldOut
  failSibling = true;
  await page.pickSpec({ currentTarget: { dataset: { listingId: "off_700" } } });
  assert.equal(page.data.listingUnavailable, false);
  assert.equal(page.data.id, "off_500");
  assert.equal(page.data.error, "所选规格已下架，请选择其他规格");
  assert.equal(page.data.siblingList[1].soldOut, true);
  assert.equal(page.data.siblingList[1].available, 0);

  // Successful sibling switch updates mixedText (AMOUNT), freightText ("包邮"), and strips pickupPoints on SHIP-only
  failSibling = false;
  await page.pickSpec({ currentTarget: { dataset: { listingId: "off_700" } } });
  assert.equal(page.data.id, "off_700");
  assert.equal(page.data.item.freightText, "包邮");
  assert.equal(page.data.mixedText, "同店混批：满 ¥500.00 起订");
  assert.equal(page.data.pickupPoints.length, 0);
  assert.equal(page.data.atBestTier, false);
});

test("detail clearance TAKE_ALL sheet, inquiry, appointment and navigation contracts", async () => {
  const cmds = [];
  const toasts = [];
  const lot = createClearanceFixture();
  const page = harness.mockPage(
    "detail",
    {
      request: async (url) => {
        if (url === "/api/categories") return [];
        if (url === "/api/catalog/lot_takeall") return lot;
        throw new Error("Unexpected url " + url);
      },
      command: async (name, body) => {
        cmds.push([name, JSON.parse(JSON.stringify(body))]);
        return { id: "cmd_ok" };
      },
    },
    {
      showToast: (opts) => toasts.push(opts),
      navigateBack: ({ fail }) => fail(),
    },
  );
  page.onLoad({ id: "lot_takeall" });
  await page.load("lot_takeall");

  assert.equal(page.data.qty, "1");
  assert.equal(page.data.canMinus, false);
  assert.equal(page.data.canPlus, false);
  assert.equal(page.data.canSubmit, true);
  assert.equal(page.data.item.assetCount, 2);
  assert.equal(page.data.expiresText, "2027-03-01 16:00");
  assert.equal(page.data.images.length, 1);

  // Wholesale spec sheet refuses to open for clearance
  page.openSheet();
  assert.equal(page.data.sheetOpen, false);

  // Clearance inquiry sheet & quick notes
  page.openInquireSheet();
  assert.equal(page.data.clearanceSheetOpen, true);
  assert.equal(page.data.clearanceMode, "INQUIRE");
  assert.equal(page.data.notePills[0], "整批全收，请报底价");
  page.pickQuickNote({ currentTarget: { dataset: { note: "整批全收，请报底价" } } });
  await page.inquire();
  assert.deepEqual(cmds[0], [
    "quotation.request",
    { lotId: "lot_takeall", quantity: 1, message: "整批全收，请报底价" },
  ]);
  assert.equal(page.data.clearanceSheetOpen, false);
  assert.equal(page._navCalls.at(-1).url, "/pages/quotes/index");

  // Switch to appointment & submit with Shanghai +08:00 timestamp
  page.openAppointSheet();
  assert.equal(page.data.clearanceMode, "APPOINT");
  assert.equal(page.data.notePills[0], "预约到仓当面验货");
  page.pickDate({ detail: { value: "2027-02-10" } });
  page.pickTime({ detail: { value: "14:30" } });
  await page.appointment();
  assert.equal(cmds[1][0], "appointment.request");
  assert.equal(cmds[1][1].lotId, "lot_takeall");
  assert.equal(cmds[1][1].requestedAt, "2027-02-10T06:30:00.000Z");
  assert.equal(toasts.at(-1).title, "已提交预约");
  assert.equal(page._navCalls.at(-1).url, "/pages/quotes/index?tab=appointments");

  // Invalid date reports Chinese hint
  page.setData({ visitDate: "bad-date", visitTime: "99:99", visitAt: "" });
  await page.appointment();
  assert.equal(page.data.error, "请选择预约日期和时间");

  // Navigation helpers & backPrev fail fallback to home
  page.openShop();
  assert.equal(page._navCalls.at(-1).url, "/pages/shop/index?merchantId=mer_clear");
  page.openCart();
  assert.equal(page._navCalls.at(-1).url, "/pages/cart/index");
  page.backPrev();
  assert.equal(page._navCalls.at(-1).url, "/pages/home/index");
});

test("detail buy() pre-check blocks depleted stock and add() handles unavailable error cleanly", async () => {
  const calls = [];
  let depleted = false;
  let unavailableOnAdd = false;
  const page = harness.mockPage(
    "detail",
    {
      request: async (url) => {
        if (url === "/api/categories") return [];
        if (url === "/api/catalog/off_500") {
          return createWholesaleFixture(
            depleted ? { availability: "SOLD_OUT", available: 0 } : {},
          );
        }
        throw new Error("Unexpected url " + url);
      },
      command: async (name, body) => {
        calls.push([name, body]);
        if (unavailableOnAdd) {
          const err = new Error("offline");
          err.code = "MERCHANT_NOT_ACTIVE";
          err.status = 422;
          throw err;
        }
        return { items: [{ listingId: "off_500", quantity: 4 }] };
      },
    },
    { showToast: (o) => calls.push(["toast", o]) },
  );
  page.onLoad({ id: "off_500" });
  await page.load("off_500");

  // Depleted stock on buy() pre-check blocks checkout navigation
  depleted = true;
  await page.buy();
  assert.equal(page._navCalls.length, 0);
  assert.equal(page.data.error, "当前商品暂时无货或暂不可售");
  assert.equal(page.data.canSubmit, false);

  // Restore stock -> buy() writes storage and navigates to checkout
  depleted = false;
  await page.load("off_500");
  await page.buy();
  assert.equal(page._storage.get("market.checkout.fromCart"), false);
  assert.deepEqual(plain(page._storage.get("market.checkout.selections")), [
    { listingId: "off_500", quantity: 4, quotationId: "" },
  ]);
  assert.equal(page._navCalls.at(-1).url, "/pages/checkout/index");

  // add() calls cart.batchChange delta and handles MERCHANT_NOT_ACTIVE unavailability
  await page.add();
  assert.equal(calls[0][0], "cart.batchChange");
  assert.equal(calls[0][1].items[0].delta, 4);
  assert.equal(page.data.cartCount, 1);

  unavailableOnAdd = true;
  await page.add();
  assert.equal(page.data.listingUnavailable, true);
  assert.equal(page.data.item, null);
  assert.match(page.data.unavailableReason, /暂停营业/);
});

test("detail handles lifecycle, sheet toggles, media/phone actions and unpublished initial load", async () => {
  const wxCalls = [];
  let payload = createClearanceFixture({
    id: "lot_piece",
    saleMode: "PIECE",
    negotiable: false,
    available: 6,
  });
  const page = harness.mockPage(
    "detail",
    {
      request: async (url) => {
        if (url === "/api/categories") return [];
        if (url === "/api/catalog/lot_piece") return payload;
        throw new Error("Unexpected url " + url);
      },
    },
    {
      previewImage: (opts) => wxCalls.push(["previewImage", opts]),
      makePhoneCall: (opts) => wxCalls.push(["makePhoneCall", opts]),
      stopPullDownRefresh: () => wxCalls.push(["stopPullDownRefresh"]),
    },
  );
  page.onLoad({ id: "lot_piece" });
  page.onPullDownRefresh();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(wxCalls.at(-1)[0], "stopPullDownRefresh");

  // Non-negotiable clearance falls back to APPOINT mode in openInquireSheet
  page.openInquireSheet();
  assert.equal(page.data.clearanceSheetOpen, true);
  assert.equal(page.data.clearanceMode, "APPOINT");
  page.switchClearanceMode({ currentTarget: { dataset: { mode: "INQUIRE" } } });
  assert.equal(page.data.clearanceMode, "INQUIRE");
  assert.equal(page.data.notePills[0], "批量采购，请报优惠价");
  page.closeClearanceSheet();
  assert.equal(page.data.clearanceSheetOpen, false);

  page.onSwiperChange({ detail: { current: 2 } });
  assert.equal(page.data.swiperIndex, 2);
  page.input({ currentTarget: { dataset: { field: "message" } }, detail: { value: "看货备注" } });
  assert.equal(page.data.message, "看货备注");
  page.previewImage({ currentTarget: { dataset: { src: page.data.images[0] } } });
  assert.equal(wxCalls.at(-1)[0], "previewImage");
  page.callStore({ currentTarget: { dataset: { phone: "0571-9999" } } });
  assert.deepEqual(plain(wxCalls.at(-1)), ["makePhoneCall", { phoneNumber: "0571-9999" }]);
  page.backHome();
  assert.equal(page._navCalls.at(-1).url, "/pages/home/index");

  // Initial load with SUSPENDED status enters unavailable state
  payload = createClearanceFixture({ id: "lot_piece", state: "SUSPENDED" });
  await page.load("lot_piece");
  assert.equal(page.data.listingUnavailable, true);
  assert.equal(page.data.item, null);
  assert.equal(page.data.canSubmit, false);
});

test("detail retry tap (bindtap='load') passes tap event object without corrupting listingId into 404 unavailable", async () => {
  const requested = [];
  let failOnce = true;
  const page = harness.mockPage("detail", {
    request: async (url) => {
      requested.push(url);
      if (url === "/api/categories") return [];
      if (url === "/api/catalog/off_500") {
        if (failOnce) {
          failOnce = false;
          throw new Error("网络超时，请重试");
        }
        return createWholesaleFixture();
      }
      const notFound = new Error("商品不存在");
      notFound.code = "NOT_FOUND";
      notFound.status = 404;
      throw notFound;
    },
  });

  page.onLoad({ id: "off_500" });
  await page.load("off_500");
  assert.equal(page.data.item, null);
  assert.equal(page.data.listingUnavailable, false);
  assert.equal(page.data.error, "网络超时，请重试");

  // Simulate WXML <view bindtap="load"> passing WeChat tap event object
  await page.load({
    type: "tap",
    currentTarget: { dataset: {} },
    detail: { x: 120, y: 320 },
  });

  assert.equal(requested.at(-1), "/api/catalog/off_500");
  assert.equal(page.data.listingUnavailable, false);
  assert.equal(page.data.error, "");
  assert.ok(page.data.item, "retry tap must recover listing detail instead of false 404");
  assert.equal(page.data.item.id, "off_500");
  assert.equal(page.data.canSubmit, true);
});

test("#401 detail repeat add aligns odd-step wholesale delta and clamps to max stock", async () => {
  let cartItems = [{ listingId: "off_odd", quantity: 3 }];
  let available = 50;
  const commands = [];
  const toasts = [];
  const page = harness.mockPage(
    "detail",
    {
      request: async (url) => {
        if (url === "/api/categories") return [];
        if (url === "/api/catalog/off_odd") {
          return createWholesaleFixture({
            id: "off_odd",
            minOrderQty: 3,
            purchaseStep: 2,
            available,
            mixedPolicy: null,
            tiers: [{ threshold: 3, unitPriceCents: 1500 }],
          });
        }
        if (url === "/api/cart") {
          return { version: 1, items: cartItems };
        }
        throw new Error("Unexpected url " + url);
      },
      command: async (name, body) => {
        commands.push([name, plain(body)]);
        const delta = body.items[0].delta;
        cartItems = [{ listingId: "off_odd", quantity: cartItems[0].quantity + delta }];
        return { version: 2, items: cartItems };
      },
    },
    { showToast: (o) => toasts.push(o) },
  );

  page.onLoad({ id: "off_odd" });
  await page.load("off_odd");
  assert.equal(page.data.qty, "3");

  // 3 in cart + 3 requested = 6 (invalid for min=3, step=2) -> aligned up to 7 (delta=4)
  await page.add();
  assert.equal(commands.length, 1);
  assert.equal(commands[0][0], "cart.batchChange");
  assert.equal(commands[0][1].items[0].delta, 4);
  assert.match(toasts.at(-1).title, /7/);

  // Stock=6, existing=3, requested=3 -> 7 exceeds stock, clamps down to valid 5 (delta=2)
  available = 6;
  cartItems = [{ listingId: "off_odd", quantity: 3 }];
  await page.load("off_odd");
  await page.add();
  assert.equal(commands.length, 2);
  assert.equal(commands[1][1].items[0].delta, 2);

  // Already at max valid stock (5 of 6) -> no batchChange call, shows max stock toast
  await page.add();
  assert.equal(commands.length, 2, "must not send cart.batchChange when already at max valid stock");
  assert.equal(toasts.at(-1).title, "已达最大可售库存");
});
