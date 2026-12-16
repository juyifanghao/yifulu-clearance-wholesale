import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";

const require = createRequire(import.meta.url);
const mpRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../mini-program",
);

function withMockWx(overrides, fn) {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, "wx");
  const mpConfig = require(path.join(mpRoot, "config.js"));
  const prevApiBase = mpConfig.apiBase;
  mpConfig.apiBase = "https://mock.yifulu.test";
  const storage = new Map();
  const calls = {
    modals: [],
    toasts: [],
    uploads: [],
    requests: [],
    removedKeys: [],
  };
  const baseWx = {
    getStorageSync(key) {
      return storage.has(key) ? storage.get(key) : "";
    },
    setStorageSync(key, value) {
      storage.set(key, value);
    },
    removeStorageSync(key) {
      calls.removedKeys.push(key);
      storage.delete(key);
    },
    showModal(opts) {
      calls.modals.push(opts);
      if (opts && typeof opts.success === "function") {
        opts.success({ confirm: true, cancel: false });
      }
    },
    showToast(opts) {
      calls.toasts.push(opts);
    },
    uploadFile(opts) {
      calls.uploads.push(opts);
      if (opts && typeof opts.success === "function") {
        opts.success({
          statusCode: 200,
          data: JSON.stringify({
            txOutcome: "COMMITTED",
            data: {
              id: "ev_mp_1",
              mediaType: "image/png",
              publicUrl: "https://cdn.example.com/public/ev_mp_1.png",
            },
          }),
        });
      }
    },
    request(opts) {
      calls.requests.push(opts);
    },
  };
  Object.defineProperty(globalThis, "wx", {
    configurable: true,
    writable: true,
    value: Object.assign(baseWx, overrides || {}),
  });
  const restore = () => {
    mpConfig.apiBase = prevApiBase;
    if (prevDescriptor) {
      Object.defineProperty(globalThis, "wx", prevDescriptor);
    } else {
      delete globalThis.wx;
    }
  };
  try {
    const out = fn({ storage, calls });
    if (out && typeof out.then === "function") {
      return out.finally(restore);
    }
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

function makeFakePage(initialData) {
  const page = {
    _previewTimer: null,
    _unloaded: false,
    _contextSeq: 0,
    _previewSeq: 0,
    _activePreviewSeq: 0,
    _submitting: false,
    data: Object.assign({}, initialData),
    unavailableErrors: [],
    cartSyncCalls: [],
    setData(patch) {
      Object.assign(this.data, patch);
    },
    enterUnavailableState(err) {
      this.unavailableErrors.push(err);
      this.data.listingUnavailable = true;
    },
    backCart() {
      this.backedToCart = true;
    },
  };
  return page;
}

const checkoutContext = require(path.join(mpRoot, "utils/checkoutContext.js"));
const checkoutSubmit = require(path.join(mpRoot, "utils/checkoutOrderSubmit.js"));
const mpApi = require(path.join(mpRoot, "utils/api.js"));
const mpErrors = require(path.join(mpRoot, "utils/errors.js"));
const mpFormat = require(path.join(mpRoot, "utils/format.js"));
const { buildDisclosureView } = require(
  path.join(mpRoot, "utils/listingAvailability.js"),
);

const uiStub = {
  money: mpFormat.money,
  timeText: mpFormat.timeText,
  label: mpFormat.label,
  humanizeExplain: mpFormat.humanizeExplain,
  images: mpFormat.images,
  specText: (specs) =>
    Object.keys(specs || {})
      .map((k) => `${k}：${specs[k]}`)
      .join("；"),
  syncCartBadge() {},
  go() {},
};

async function runStub(page, work) {
  if (page.data.busy) return;
  page.setData({ busy: true, error: "", errorRef: "", authState: "" });
  try {
    return await work();
  } catch (e) {
    page.setData({
      error: (e && e.message) || "操作失败",
      errorRef: (e && e.ref) || "",
    });
  } finally {
    page.setData({ busy: false });
  }
}

test("Phase E-3: legacy checkoutPricing.js, txHandleStore.js and checkoutTx.js are physically removed", () => {
  for (const rel of [
    "utils/checkoutPricing.js",
    "utils/txHandleStore.js",
    "utils/checkoutTx.js",
  ]) {
    assert.equal(
      fs.existsSync(path.join(mpRoot, rel)),
      false,
      `${rel} must be deleted`,
    );
  }
  assert.equal("saveTxHandle" in mpApi, false);
  assert.equal("removeTxHandle" in mpApi, false);
  assert.equal("listTxHandles" in mpApi, false);
  assert.equal("queryCommandReceipt" in mpApi, false);
  assert.equal(
    mpErrors.message("PRICE_CHANGED", 409),
    "商品价格或阶梯价已变动，请刷新最新试算金额后重新下单",
  );
});

test("Phase E-3: resolveCatalogSettlementContext does not compute local tier estimates", () => {
  const resolved = checkoutContext.resolveCatalogSettlementContext(
    [
      {
        status: "fulfilled",
        value: {
          id: "off_1",
          scene: "WHOLESALE",
          title: "标准批发商品",
          merchantId: "m_1",
          merchantName: "自营旗舰店",
          sellerType: "SELF_OPERATED",
          priceCents: 1000,
          tiers: [
            { threshold: 1, unitPriceCents: 1000 },
            { threshold: 10, unitPriceCents: 800 },
          ],
          unit: "件",
          deliveryMethods: ["SHIP", "PICKUP"],
          images: ["https://cdn.example.com/public/off_1.jpg"],
        },
      },
    ],
    [{ listingId: "off_1", quantity: 12 }],
    uiStub,
  );
  assert.equal(resolved.unavailableError, null);
  assert.equal(resolved.previewItems.length, 1);
  assert.equal(resolved.previewItems[0].lineEstText, "");
  assert.equal(resolved.previewItems[0].thumb, "https://cdn.example.com/public/off_1.jpg");
  assert.equal("estGoodsText" in resolved, false);
});

test("Phase E-3: buildPlaceOrderPayload emits authoritative expectedTotalCents without checkoutQuoteId", () => {
  const payload = checkoutContext.buildPlaceOrderPayload(
    {
      id: "preview_mem_1",
      totalCents: 10800,
      goodsCents: 9600,
      freightCents: 1200,
      lines: [
        { listingId: "off_1", quantity: 12, goodsCents: 9600 },
      ],
      delivery: {
        method: "PICKUP",
        receiver: "张三",
        phone: "13800138000",
        address: "",
        pickupPointId: "pp_1",
        pickupPointName: "义乌一区门店",
        pickupPointPhone: "0579-88888888",
        pickupPointHours: "09:00-18:00",
      },
    },
    [{ listingId: "off_1", quantity: 12, quotationId: "quo_99" }],
    true,
  );
  assert.equal("checkoutQuoteId" in payload, false);
  assert.equal(payload.expectedTotalCents, 10800);
  assert.equal(payload.fromCart, true);
  assert.equal(payload.pickupPointId, "pp_1");
  assert.deepEqual(payload.selections, [
    { listingId: "off_1", quantity: 12, quotationId: "quo_99" },
  ]);
  assert.deepEqual(payload.delivery, {
    method: "PICKUP",
    receiver: "张三",
    phone: "13800138000",
    address: "",
    pickupPointId: "pp_1",
    pickupPointName: "义乌一区门店",
    pickupPointPhone: "0579-88888888",
    pickupPointHours: "09:00-18:00",
  });
});

test("Phase E-3: checkout submit calls preview first when unquoted, then submits expectedTotalCents", async () => {
  await withMockWx({}, async ({ storage, calls }) => {
    storage.set(checkoutContext.CHECKOUT_SELECTIONS_KEY, [
      { listingId: "off_1", quantity: 10 },
    ]);
    storage.set(checkoutContext.CHECKOUT_FROM_CART_KEY, true);

    const commandCalls = [];
    const navigated = [];
    const apiStub = {
      session: () => ({ userId: "usr_1", token: "tok_1" }),
      request: async () => ({ items: [], merchantGroups: [] }),
      command: async (name, body) => {
        commandCalls.push({ name, body });
        if (name === "checkout.preview") {
          return {
            id: "preview_1",
            goodsCents: 8000,
            freightCents: 500,
            totalCents: 8500,
            expiresAt: "2026-12-10T12:30:00Z",
            delivery: body.delivery,
            lines: [
              {
                lineId: "line_1",
                listingId: "off_1",
                title: "标准批发商品",
                quantity: 10,
                goodsCents: 8000,
              },
            ],
            pricingBreakdown: [
              {
                lineId: "line_1",
                unitPriceCents: 800,
                explanation: "命中阶梯 >= 10",
              },
            ],
          };
        }
        if (name === "order.place") {
          return { id: "ord_ok_1" };
        }
        throw new Error(`Unexpected command ${name}`);
      },
    };
    const localUi = Object.assign({}, uiStub, {
      go(url, opts) {
        navigated.push({ url, opts });
      },
    });
    const page = makeFakePage(
      Object.assign(checkoutContext.createInitialCheckoutData(false), {
        selections: [{ listingId: "off_1", quantity: 10 }],
        fromCart: true,
        previewItems: [
          { listingId: "off_1", title: "标准批发商品", quantity: 10, unit: "件" },
        ],
        method: "SHIP",
        receiver: "李四",
        phone: "13900139000",
        address: "浙江省金华市义乌市国际商贸城",
        sellerType: "SELF_OPERATED",
        shopName: "自营仓",
      }),
    );
    page.preview = (options) =>
      checkoutSubmit.runCheckoutPreview(page, options, {
        api: apiStub,
        ui: localUi,
        buildDisclosureView,
      });

    // First tap with no quote only runs read-only checkout.preview
    await checkoutSubmit.runCheckoutSubmit(page, {
      api: apiStub,
      ui: localUi,
      run: runStub,
    });
    assert.deepEqual(
      commandCalls.map((c) => c.name),
      ["checkout.preview"],
    );
    assert.equal(page.data.quote.totalCents, 8500);
    assert.equal(page.data.quote.totalText, "85.00");
    assert.equal(page.data.previewItems[0].unitPriceText, "8.00");
    assert.equal(navigated.length, 0);

    // Second tap submits order.place with authoritative expectedTotalCents
    await checkoutSubmit.runCheckoutSubmit(page, {
      api: apiStub,
      ui: localUi,
      run: runStub,
    });
    assert.deepEqual(
      commandCalls.map((c) => c.name),
      ["checkout.preview", "order.place"],
    );
    const placeBody = commandCalls[1].body;
    assert.equal(placeBody.expectedTotalCents, 8500);
    assert.equal("checkoutQuoteId" in placeBody, false);
    assert.equal(placeBody.fromCart, true);
    assert.deepEqual(navigated, [
      { url: "/pages/order/index?id=ord_ok_1", opts: { redirect: true } },
    ]);
    assert.ok(calls.removedKeys.includes(checkoutContext.CHECKOUT_SELECTIONS_KEY));
    assert.ok(calls.removedKeys.includes(checkoutContext.CHECKOUT_FROM_CART_KEY));
  });
});

test("Phase E-3: PRICE_CHANGED refreshes checkout.preview, shows confirmation modal, and succeeds on buyer re-submit", async () => {
  await withMockWx({}, async ({ calls }) => {
    let previewRound = 0;
    const placePayloads = [];
    const navigated = [];
    const apiStub = {
      session: () => ({ userId: "usr_1", token: "tok_1" }),
      command: async (name, body) => {
        if (name === "checkout.preview") {
          previewRound += 1;
          const totalCents = previewRound === 1 ? 9200 : 9200;
          return {
            id: `preview_${previewRound}`,
            goodsCents: 8700,
            freightCents: 500,
            totalCents,
            expiresAt: "2026-12-10T12:40:00Z",
            delivery: body.delivery,
            lines: [
              {
                lineId: "line_1",
                listingId: "off_1",
                title: "阶梯价商品",
                quantity: 10,
                goodsCents: 8700,
              },
            ],
            pricingBreakdown: [
              { lineId: "line_1", unitPriceCents: 870, explanation: "最新阶梯价" },
            ],
          };
        }
        if (name === "order.place") {
          placePayloads.push(body);
          if (body.expectedTotalCents === 8500) {
            const err = new Error(mpErrors.message("PRICE_CHANGED", 409));
            err.code = "PRICE_CHANGED";
            err.status = 409;
            err.txOutcome = "REJECTED";
            throw err;
          }
          assert.equal(body.expectedTotalCents, 9200);
          return { id: "ord_repriced_1" };
        }
        throw new Error(`Unexpected command ${name}`);
      },
    };
    const localUi = Object.assign({}, uiStub, {
      go(url, opts) {
        navigated.push({ url, opts });
      },
    });
    const page = makeFakePage(
      Object.assign(checkoutContext.createInitialCheckoutData(false), {
        selections: [{ listingId: "off_1", quantity: 10 }],
        fromCart: false,
        previewItems: [
          { listingId: "off_1", title: "阶梯价商品", quantity: 10, unit: "件" },
        ],
        method: "SHIP",
        receiver: "王五",
        phone: "13700137000",
        address: "浙江省杭州市滨江区",
        sellerType: "SELF_OPERATED",
        shopName: "自营仓",
        quote: {
          id: "preview_old",
          goodsCents: 8000,
          freightCents: 500,
          totalCents: 8500,
          totalText: "85.00",
          delivery: {
            method: "SHIP",
            receiver: "王五",
            phone: "13700137000",
            address: "浙江省杭州市滨江区",
          },
          lines: [{ lineId: "line_1", listingId: "off_1", quantity: 10, goodsCents: 8000 }],
        },
        lastShownQuote: {
          id: "preview_old",
          goodsCents: 8000,
          freightCents: 500,
          totalCents: 8500,
        },
      }),
    );
    page.preview = (options) =>
      checkoutSubmit.runCheckoutPreview(page, options, {
        api: apiStub,
        ui: localUi,
        buildDisclosureView,
      });

    // Submit with stale expectedTotalCents=8500 -> server returns PRICE_CHANGED
    await checkoutSubmit.runCheckoutSubmit(page, {
      api: apiStub,
      ui: localUi,
      run: runStub,
    });

    assert.equal(placePayloads.length, 1);
    assert.equal(placePayloads[0].expectedTotalCents, 8500);
    assert.equal(previewRound, 1, "Must automatically re-call checkout.preview");
    assert.equal(page.data.quote.totalCents, 9200);
    assert.equal(page.data.priceDiffNotice.prevTotalText, "85.00");
    assert.equal(page.data.priceDiffNotice.nextTotalText, "92.00");
    assert.equal(calls.modals.length, 1, "Must show clear confirmation modal to buyer");
    assert.equal(calls.modals[0].title, "商品价格已变动");
    assert.match(calls.modals[0].content, /¥85\.00.*¥92\.00/);
    assert.equal(navigated.length, 0);

    // Buyer confirms and submits again -> sends updated expectedTotalCents=9200
    await checkoutSubmit.runCheckoutSubmit(page, {
      api: apiStub,
      ui: localUi,
      run: runStub,
    });
    assert.equal(placePayloads.length, 2);
    assert.equal(placePayloads[1].expectedTotalCents, 9200);
    assert.deepEqual(navigated, [
      { url: "/pages/order/index?id=ord_repriced_1", opts: { redirect: true } },
    ]);
  });
});

test("Phase E-3: api.upload uses multipart wx.uploadFile to /api/evidence/upload and preserves CDN publicUrl", async () => {
  await withMockWx({}, async ({ storage, calls }) => {
    storage.set("market.session.v2", { userId: "usr_up", token: "tok_up" });
    const result = await mpApi.upload("AFTERSALES", {
      mediaType: "image/png",
      tempFilePath: "wxfile://tmp_photo.png",
    });
    assert.equal(calls.uploads.length, 1);
    assert.match(calls.uploads[0].url, /\/api\/evidence\/upload$/);
    assert.equal(calls.uploads[0].filePath, "wxfile://tmp_photo.png");
    assert.equal(calls.uploads[0].name, "file");
    assert.deepEqual(calls.uploads[0].formData, { purpose: "AFTERSALES" });
    assert.equal(calls.uploads[0].header.Authorization, "Bearer tok_up");
    assert.ok(calls.uploads[0].header["Idempotency-Key"]);
    assert.equal(result.id, "ev_mp_1");
    assert.equal(result.publicUrl, "https://cdn.example.com/public/ev_mp_1.png");
    assert.equal(result.tempFilePath, "wxfile://tmp_photo.png");
  });
});

test("Phase E-3: format.mediaUrl and format.images pass through CDN publicUrl and keep /api/media fallback", () => {
  assert.equal(
    mpFormat.mediaUrl("lst_1", "https://cdn.example.com/public/img1.webp"),
    "https://cdn.example.com/public/img1.webp",
  );
  assert.match(
    mpFormat.mediaUrl("lst_1", "ev_123"),
    /\/api\/media\/lst_1\/ev_123$/,
  );
  assert.deepEqual(
    mpFormat.images({
      id: "lst_1",
      imageUrls: ["https://cdn.example.com/public/a.png"],
      images: ["ev_1"],
    }),
    ["https://cdn.example.com/public/a.png"],
  );
  assert.deepEqual(
    mpFormat.images({
      id: "lst_1",
      images: [{ id: "ev_2", publicUrl: "https://cdn.example.com/public/b.png" }],
    }),
    ["https://cdn.example.com/public/b.png"],
  );
});

test("B05 #554: mini-program isValidContactPhone and canAutoPreviewCheckout enforce unified phone rules", () => {
  const invalidPhones = ["", "   ", "-------", "abc@@@", "12345", "123456", "+-()   ", "1".repeat(41)];
  const validPhones = ["13800138000", "+86 138-0013-8000", "(0571) 88886666"];

  for (const phone of invalidPhones) {
    assert.equal(checkoutContext.isValidContactPhone(phone), false, `should reject ${phone}`);
    assert.equal(
      checkoutContext.canAutoPreviewCheckout({
        selections: [{ listingId: "off_1", quantity: 10 }],
        method: "SHIP",
        receiver: "张三",
        phone,
        address: "浙江省杭州市上城区四季青市场 1 号",
      }),
      false,
      `canAutoPreviewCheckout should reject ${phone}`,
    );
  }

  for (const phone of validPhones) {
    assert.equal(checkoutContext.isValidContactPhone(phone), true, `should accept ${phone}`);
    assert.equal(
      checkoutContext.canAutoPreviewCheckout({
        selections: [{ listingId: "off_1", quantity: 10 }],
        method: "SHIP",
        receiver: "张三",
        phone,
        address: "浙江省杭州市上城区四季青市场 1 号",
      }),
      true,
      `canAutoPreviewCheckout should accept ${phone}`,
    );
  }
});

test("B05 #554: mini-program runCheckoutPreview and runCheckoutSubmit block invalid phone before API call", async () => {
  await withMockWx({}, async () => {
    const commandCalls = [];
    const apiStub = {
      session: () => ({ userId: "usr_1", token: "tok_1" }),
      command: async (name, body) => {
        commandCalls.push({ name, body });
        return {};
      },
    };

    const previewPage = makeFakePage(
      Object.assign(checkoutContext.createInitialCheckoutData(false), {
        selections: [{ listingId: "off_1", quantity: 10 }],
        previewItems: [
          { listingId: "off_1", title: "标准批发商品", quantity: 10, unit: "件" },
        ],
        method: "SHIP",
        receiver: "张三",
        phone: "-------",
        address: "浙江省杭州市上城区四季青市场 1 号",
      }),
    );

    const previewOk = await checkoutSubmit.runCheckoutPreview(previewPage, {}, {
      api: apiStub,
      ui: uiStub,
      buildDisclosureView,
    });
    assert.equal(previewOk, false);
    assert.equal(
      previewPage.data.error,
      "请填写有效的联系手机或固话号码（至少 7 位数字）",
    );
    assert.equal(previewPage.data.errorRef, "");
    assert.equal(previewPage.data.authState, "");
    assert.equal(commandCalls.length, 0);

    // Defense-in-depth: even if a quote exists with an invalid delivery phone, runCheckoutSubmit blocks order.place
    const submitPage = makeFakePage(
      Object.assign(checkoutContext.createInitialCheckoutData(false), {
        selections: [{ listingId: "off_1", quantity: 10 }],
        previewItems: [
          { listingId: "off_1", title: "标准批发商品", quantity: 10, unit: "件" },
        ],
        method: "SHIP",
        receiver: "张三",
        phone: "abc@@@",
        address: "浙江省杭州市上城区四季青市场 1 号",
        quote: {
          id: "preview_bad_phone",
          goodsCents: 8000,
          freightCents: 500,
          totalCents: 8500,
          delivery: {
            method: "SHIP",
            receiver: "张三",
            phone: "abc@@@",
            address: "浙江省杭州市上城区四季青市场 1 号",
          },
          lines: [{ lineId: "line_1", listingId: "off_1", quantity: 10, goodsCents: 8000 }],
        },
      }),
    );

    await checkoutSubmit.runCheckoutSubmit(submitPage, {
      api: apiStub,
      ui: uiStub,
      run: runStub,
    });
    assert.equal(
      submitPage.data.error,
      "请填写有效的联系手机或固话号码（至少 7 位数字）",
    );
    assert.equal(commandCalls.length, 0);
  });
});
