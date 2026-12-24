import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const MP_ROOT = path.resolve(__dirname, "../../mini-program");

const MP_MODULE_PATHS = [
  "config.js",
  "generated/commands.js",
  "utils/errors.js",
  "utils/txRecovery.js",
  "utils/api.js",
  "utils/format.js",
  "utils/catalog.js",
  "utils/cartBadge.js",
  "utils/storage.js",
  "utils/ui.js",
  "utils/listingAvailability.js",
  "utils/clearanceValidity.js",
  "utils/checkoutCartSync.js",
  "utils/checkoutContext.js",
  "utils/checkoutOrderSubmit.js",
  "subpackages/trade/pages/checkout/index.js",
].map((rel) => path.join(MP_ROOT, rel));

interface WxRequestOptions {
  url: string;
  method?: string;
  data?: unknown;
  header?: Record<string, string>;
  timeout?: number;
  success?: (res: { statusCode: number; data: unknown }) => void;
  fail?: (err: { errMsg: string }) => void;
}

interface WxModalOptions {
  title?: string;
  content?: string;
  showCancel?: boolean;
  confirmText?: string;
  success?: (res: { confirm: boolean; cancel: boolean }) => void;
}

interface WxToastOptions {
  title: string;
  icon?: string;
}

function purgeMiniProgramModuleCache(): void {
  for (const modPath of MP_MODULE_PATHS) {
    delete require.cache[modPath];
  }
}

function createWxHarness(
  onRequest: (opts: WxRequestOptions) => void,
  existingStorage?: Map<string, unknown>,
) {
  const storage = existingStorage ?? new Map<string, unknown>();
  const modals: WxModalOptions[] = [];
  const toasts: WxToastOptions[] = [];
  const navigations: Array<{ mode: string; url: string }> = [];
  const requests: WxRequestOptions[] = [];
  const removedKeys: string[] = [];

  const originalWx = (globalThis as Record<string, unknown>).wx;
  const originalPage = (globalThis as Record<string, unknown>).Page;

  let capturedPageDef: Record<string, any> | null = null;

  (globalThis as Record<string, unknown>).Page = (def: Record<string, any>) => {
    capturedPageDef = def;
  };

  (globalThis as Record<string, unknown>).wx = {
    getStorageSync(key: string) {
      return storage.has(key) ? storage.get(key) : "";
    },
    setStorageSync(key: string, value: unknown) {
      storage.set(key, value);
    },
    removeStorageSync(key: string) {
      removedKeys.push(key);
      storage.delete(key);
    },
    showModal(opts: WxModalOptions) {
      modals.push(opts);
      opts.success?.({ confirm: true, cancel: false });
    },
    showToast(opts: WxToastOptions) {
      toasts.push(opts);
    },
    navigateTo({ url }: { url: string }) {
      navigations.push({ mode: "navigateTo", url });
    },
    redirectTo({ url }: { url: string }) {
      navigations.push({ mode: "redirectTo", url });
    },
    switchTab({ url }: { url: string }) {
      navigations.push({ mode: "switchTab", url });
    },
    setTabBarBadge() {},
    removeTabBarBadge() {},
    request(opts: WxRequestOptions) {
      requests.push(opts);
      onRequest(opts);
    },
  };

  const originalApiBase = (
    require(path.join(MP_ROOT, "config.js")) as { apiBase: string }
  ).apiBase;

  function loadFreshModules() {
    purgeMiniProgramModuleCache();
    capturedPageDef = null;
    const config = require(path.join(MP_ROOT, "config.js")) as {
      apiBase: string;
    };
    config.apiBase = "https://mock.yifulu.test";
    const txRecovery = require(path.join(MP_ROOT, "utils/txRecovery.js"));
    const api = require(path.join(MP_ROOT, "utils/api.js"));
    const ui = require(path.join(MP_ROOT, "utils/ui.js"));
    const checkoutContext = require(
      path.join(MP_ROOT, "utils/checkoutContext.js"),
    );
    const checkoutSubmit = require(
      path.join(MP_ROOT, "utils/checkoutOrderSubmit.js"),
    );
    const listingAvailability = require(
      path.join(MP_ROOT, "utils/listingAvailability.js"),
    );
    require(path.join(MP_ROOT, "subpackages/trade/pages/checkout/index.js"));
    return {
      txRecovery,
      api,
      ui,
      checkoutContext,
      checkoutSubmit,
      listingAvailability,
      createPageInstance(overrides?: Record<string, unknown>) {
        if (!capturedPageDef) {
          throw new Error("Checkout Page definition was not captured");
        }
        const instance: Record<string, any> = {
          ...capturedPageDef,
          data: Object.assign(
            structuredClone(capturedPageDef.data),
            overrides ?? {},
          ),
          setData(patch: Record<string, unknown>) {
            Object.assign(this.data, patch);
          },
        };
        return instance;
      },
    };
  }

  function restore() {
    const config = require(path.join(MP_ROOT, "config.js")) as {
      apiBase: string;
    };
    config.apiBase = originalApiBase;
    purgeMiniProgramModuleCache();
    if (originalWx === undefined) {
      delete (globalThis as Record<string, unknown>).wx;
    } else {
      (globalThis as Record<string, unknown>).wx = originalWx;
    }
    if (originalPage === undefined) {
      delete (globalThis as Record<string, unknown>).Page;
    } else {
      (globalThis as Record<string, unknown>).Page = originalPage;
    }
  }

  return {
    storage,
    modals,
    toasts,
    navigations,
    requests,
    removedKeys,
    loadFreshModules,
    restore,
  };
}

function buildReadyCheckoutPageData(
  checkoutContext: any,
  overrides?: Record<string, unknown>,
) {
  return Object.assign(
    checkoutContext.createInitialCheckoutData(false),
    {
      selections: [{ listingId: "off_1", quantity: 10 }],
      fromCart: true,
      previewItems: [
        {
          listingId: "off_1",
          title: "高支纯棉卫衣清仓批",
          quantity: 10,
          unit: "件",
        },
      ],
      method: "SHIP",
      receiver: "张采购",
      phone: "13800138000",
      address: "浙江省金华市义乌市福田街道商贸城四区 88 号",
      sellerType: "SELF_OPERATED",
      shopName: "易富路自营仓",
      quote: {
        id: "preview_q_100",
        goodsCents: 8000,
        freightCents: 500,
        totalCents: 8500,
        goodsText: "80.00",
        freightText: "5.00",
        totalText: "85.00",
        expiresAt: "2026-12-12T10:00:00Z",
        delivery: {
          method: "SHIP",
          receiver: "张采购",
          phone: "13800138000",
          address: "浙江省金华市义乌市福田街道商贸城四区 88 号",
        },
        lines: [
          {
            lineId: "line_1",
            listingId: "off_1",
            title: "高支纯棉卫衣清仓批",
            quantity: 10,
            goodsCents: 8000,
          },
        ],
      },
      lastShownQuote: {
        id: "preview_q_100",
        goodsCents: 8000,
        freightCents: 500,
        totalCents: 8500,
      },
    },
    overrides ?? {},
  );
}

afterEach(() => {
  purgeMiniProgramModuleCache();
});

describe("P0-03 & P0-01: Mini-Program order.place persistent recovery & checkout content re-confirmation", () => {
  it("stores strictly zero-PII user-isolated handles and cleans up on clearSession()", () => {
    const harness = createWxHarness(() => {});
    try {
      const { txRecovery, api } = harness.loadFreshModules();
      harness.storage.set("market.session.v2", {
        userId: "buyer_alpha",
        token: "tok_alpha",
      });

      const saved = txRecovery.saveOrderPlaceHandle({
        userId: "buyer_alpha",
        command: "order.place",
        key: "idem_zero_pii_1",
        quoteId: "preview_alpha_1",
        payloadFingerprint: txRecovery.computeOrderPlaceFingerprint({
          selections: [{ listingId: "off_1", quantity: 10 }],
          delivery: {
            method: "SHIP",
            receiver: "敏感收货人",
            phone: "13812345678",
            address: "杭州市滨江区机密详细门牌999号",
          },
          fromCart: true,
          expectedTotalCents: 8500,
        }),
        fromCart: true,
        expectedTotalCents: 8500,
        // Extra accidental PII fields must be stripped before storage write
        phone: "13812345678",
        receiver: "敏感收货人",
        address: "杭州市滨江区机密详细门牌999号",
      });
      txRecovery.saveOrderPlaceHandle({
        userId: "buyer_beta",
        command: "order.place",
        key: "idem_beta_1",
        quoteId: "preview_beta_1",
        payloadFingerprint: "fp_beta",
        fromCart: false,
        expectedTotalCents: 6000,
      });

      expect(saved).not.toBeNull();
      const alphaStorageKey = txRecovery.txHandleStorageKey("buyer_alpha");
      expect(alphaStorageKey).toBe(
        "market.txHandle.v2." + txRecovery.fnvHash("buyer_alpha"),
      );

      const rawAlpha = JSON.stringify(harness.storage.get(alphaStorageKey));
      expect(rawAlpha).not.toContain("13812345678");
      expect(rawAlpha).not.toContain("敏感收货人");
      expect(rawAlpha).not.toContain("机密详细门牌");
      expect(Object.keys(harness.storage.get(alphaStorageKey) as object).sort()).toEqual([
        "command",
        "createdAt",
        "expectedTotalCents",
        "fromCart",
        "key",
        "payloadFingerprint",
        "quoteId",
        "userId",
        "v",
      ]);

      // User isolation & logout/401 session cleanup
      expect(txRecovery.readOrderPlaceHandle("buyer_beta")?.key).toBe("idem_beta_1");
      api.clearSession();
      expect(txRecovery.readOrderPlaceHandle("buyer_alpha")).toBeNull();
      expect(txRecovery.readOrderPlaceHandle("buyer_beta")?.key).toBe("idem_beta_1");
    } finally {
      harness.restore();
    }
  });

  it("recovers COMMITTED order via /api/command-receipts after order.place timeout + process restart (both on submit retry and page entry) without sending a second order.place", async () => {
    let orderPlaceCalls = 0;
    let firstIdemKey = "";
    const receiptQueries: string[] = [];

    const harness = createWxHarness((opts) => {
      if (opts.url.endsWith("/api/commands/order.place")) {
        orderPlaceCalls += 1;
        firstIdemKey = opts.header?.["Idempotency-Key"] ?? "";
        // Simulate network timeout after server actually committed ord_committed_901
        opts.fail?.({ errMsg: "request:fail timeout" });
        return;
      }
      if (opts.url.includes("/api/command-receipts?")) {
        receiptQueries.push(opts.url);
        opts.success?.({
          statusCode: 200,
          data: {
            data: {
              status: "COMMITTED",
              command: "order.place",
              idempotencyKey: firstIdemKey,
              resultId: "ord_committed_901",
              resultType: "ORDER",
              resultState: "WAIT_PAY",
              quoteStatus: "CLAIMED",
            },
          },
        });
        return;
      }
      if (opts.url.endsWith("/api/cart")) {
        opts.success?.({
          statusCode: 200,
          data: { data: { items: [], merchantGroups: [] } },
        });
        return;
      }
      opts.fail?.({ errMsg: `unexpected url: ${opts.url}` });
    });

    try {
      harness.storage.set("market.session.v2", {
        userId: "usr_restart_1",
        token: "tok_restart_1",
      });

      // --- Process Lifecycle 1: order.place times out (UNKNOWN) ---
      const boot1 = harness.loadFreshModules();
      harness.storage.set(boot1.checkoutContext.CHECKOUT_SELECTIONS_KEY, [
        { listingId: "off_1", quantity: 10 },
      ]);
      harness.storage.set(boot1.checkoutContext.CHECKOUT_FROM_CART_KEY, true);

      const page1 = boot1.createPageInstance(
        buildReadyCheckoutPageData(boot1.checkoutContext),
      );
      await page1.submit();

      expect(orderPlaceCalls).toBe(1);
      expect(firstIdemKey).toBeTruthy();
      expect(page1.data.error).toBe("网络超时，请重试");
      // Persisted handle survives in wx storage
      const persisted = boot1.txRecovery.readOrderPlaceHandle("usr_restart_1");
      expect(persisted?.key).toBe(firstIdemKey);
      expect(persisted?.quoteId).toBe("preview_q_100");

      // Check expectedPreviewId was sent on the first order.place payload
      const firstPlaceReq = harness.requests.find((r) =>
        r.url.endsWith("/api/commands/order.place"),
      );
      expect(
        (firstPlaceReq?.data as Record<string, unknown>)?.expectedPreviewId,
      ).toBe("preview_q_100");

      // --- Process Lifecycle 2A: WeChat recycles mini-program (in-memory Map lost), user taps submit again ---
      const boot2 = harness.loadFreshModules();
      const page2 = boot2.createPageInstance(
        buildReadyCheckoutPageData(boot2.checkoutContext),
      );
      await page2.submit();

      expect(orderPlaceCalls).toBe(1); // MUST NOT send a 2nd order.place!
      expect(receiptQueries.length).toBe(1);
      expect(receiptQueries[0]).toContain(
        `command=order.place&key=${encodeURIComponent(firstIdemKey)}&quoteId=preview_q_100`,
      );
      expect(boot2.txRecovery.readOrderPlaceHandle("usr_restart_1")).toBeNull();
      expect(
        harness.storage.has(boot2.checkoutContext.CHECKOUT_SELECTIONS_KEY),
      ).toBe(false);
      expect(
        harness.storage.has(boot2.checkoutContext.CHECKOUT_FROM_CART_KEY),
      ).toBe(false);
      expect(harness.navigations).toEqual([
        {
          mode: "redirectTo",
          url: "/subpackages/trade/pages/order/index?id=ord_committed_901",
        },
      ]);

      // --- Process Lifecycle 2B: Re-entering checkout page onLoad silently reconciles COMMITTED handle ---
      harness.navigations.length = 0;
      harness.storage.set(boot2.checkoutContext.CHECKOUT_SELECTIONS_KEY, [
        { listingId: "off_1", quantity: 10 },
      ]);
      harness.storage.set(boot2.checkoutContext.CHECKOUT_FROM_CART_KEY, true);
      boot2.txRecovery.saveOrderPlaceHandle({
        userId: "usr_restart_1",
        command: "order.place",
        key: firstIdemKey,
        quoteId: "preview_q_100",
        payloadFingerprint: "fp_onload_1",
        fromCart: true,
        expectedTotalCents: 8500,
      });

      const boot3 = harness.loadFreshModules();
      const page3 = boot3.createPageInstance();
      page3.onLoad();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(orderPlaceCalls).toBe(1); // Still 1!
      expect(receiptQueries.length).toBe(2);
      expect(boot3.txRecovery.readOrderPlaceHandle("usr_restart_1")).toBeNull();
      expect(
        harness.storage.has(boot3.checkoutContext.CHECKOUT_SELECTIONS_KEY),
      ).toBe(false);
      expect(harness.navigations).toEqual([
        {
          mode: "redirectTo",
          url: "/subpackages/trade/pages/order/index?id=ord_committed_901",
        },
      ]);
    } finally {
      harness.restore();
    }
  });

  it("safely reuses unexpired matching key (and rotates expired key) when /api/command-receipts returns NOT_FOUND", async () => {
    const placeIdemKeys: string[] = [];
    let failFirstOrderPlace = true;

    const harness = createWxHarness((opts) => {
      if (opts.url.endsWith("/api/commands/order.place")) {
        const key = opts.header?.["Idempotency-Key"] ?? "";
        placeIdemKeys.push(key);
        if (failFirstOrderPlace) {
          failFirstOrderPlace = false;
          opts.fail?.({ errMsg: "request:fail timeout" });
          return;
        }
        opts.success?.({
          statusCode: 200,
          data: {
            txOutcome: "COMMITTED",
            data: { id: "ord_not_found_recovered_1" },
          },
        });
        return;
      }
      if (opts.url.includes("/api/command-receipts?")) {
        opts.success?.({
          statusCode: 200,
          data: {
            data: {
              status: "NOT_FOUND",
              command: "order.place",
              resultId: null,
              quoteStatus: "ACTIVE",
            },
          },
        });
        return;
      }
      if (opts.url.endsWith("/api/cart")) {
        opts.success?.({
          statusCode: 200,
          data: { data: { items: [], merchantGroups: [] } },
        });
        return;
      }
    });

    try {
      harness.storage.set("market.session.v2", {
        userId: "usr_nf_1",
        token: "tok_nf_1",
      });

      // Attempt 1: times out
      const boot1 = harness.loadFreshModules();
      const page1 = boot1.createPageInstance(
        buildReadyCheckoutPageData(boot1.checkoutContext),
      );
      await page1.submit();
      expect(placeIdemKeys.length).toBe(1);
      expect(boot1.txRecovery.readOrderPlaceHandle("usr_nf_1")?.key).toBe(
        placeIdemKeys[0],
      );

      // Process restarts, Attempt 2 with identical payload: receipt is NOT_FOUND -> reuses exact same key & succeeds
      const boot2 = harness.loadFreshModules();
      const page2 = boot2.createPageInstance(
        buildReadyCheckoutPageData(boot2.checkoutContext),
      );
      await page2.submit();

      expect(placeIdemKeys.length).toBe(2);
      expect(placeIdemKeys[1]).toBe(placeIdemKeys[0]);
      expect(boot2.txRecovery.readOrderPlaceHandle("usr_nf_1")).toBeNull();
      expect(harness.navigations).toEqual([
        {
          mode: "redirectTo",
          url: "/subpackages/trade/pages/order/index?id=ord_not_found_recovered_1",
        },
      ]);

      // Expired (>30 min) NOT_FOUND handle safely rotates to a new idempotency key
      harness.navigations.length = 0;
      boot2.txRecovery.saveOrderPlaceHandle({
        userId: "usr_nf_1",
        command: "order.place",
        key: "idem_expired_old",
        quoteId: "preview_q_100",
        payloadFingerprint:
          boot2.txRecovery.computeOrderPlaceFingerprint({
            selections: [{ listingId: "off_1", quantity: 10 }],
            delivery: {
              method: "SHIP",
              receiver: "张采购",
              phone: "13800138000",
              address: "浙江省金华市义乌市福田街道商贸城四区 88 号",
            },
            pickupPointId: null,
            fromCart: true,
            expectedTotalCents: 8500,
          }),
        fromCart: true,
        expectedTotalCents: 8500,
        createdAt: Date.now() - 31 * 60 * 1000,
      });

      const page3 = boot2.createPageInstance(
        buildReadyCheckoutPageData(boot2.checkoutContext),
      );
      await page3.submit();

      expect(placeIdemKeys.length).toBe(3);
      expect(placeIdemKeys[2]).not.toBe("idem_expired_old");
      expect(boot2.txRecovery.readOrderPlaceHandle("usr_nf_1")).toBeNull();
    } finally {
      harness.restore();
    }
  });

  it("blocks blind new-key re-submission when /api/command-receipts itself fails with network UNKNOWN", async () => {
    let orderPlaceCalls = 0;
    let receiptCalls = 0;

    const harness = createWxHarness((opts) => {
      if (opts.url.endsWith("/api/commands/order.place")) {
        orderPlaceCalls += 1;
        opts.fail?.({ errMsg: "request:fail timeout" });
        return;
      }
      if (opts.url.includes("/api/command-receipts?")) {
        receiptCalls += 1;
        opts.fail?.({ errMsg: "request:fail net::ERR_INTERNET_DISCONNECTED" });
        return;
      }
    });

    try {
      harness.storage.set("market.session.v2", {
        userId: "usr_offline_1",
        token: "tok_offline_1",
      });

      const boot1 = harness.loadFreshModules();
      const page1 = boot1.createPageInstance(
        buildReadyCheckoutPageData(boot1.checkoutContext),
      );
      await page1.submit();

      expect(orderPlaceCalls).toBe(1);
      const originalKey =
        boot1.txRecovery.readOrderPlaceHandle("usr_offline_1")?.key;
      expect(originalKey).toBeTruthy();

      // Restart mini-program while still offline and click Submit again
      const boot2 = harness.loadFreshModules();
      const page2 = boot2.createPageInstance(
        buildReadyCheckoutPageData(boot2.checkoutContext),
      );
      await page2.submit();

      expect(receiptCalls).toBe(1);
      expect(orderPlaceCalls).toBe(1); // Strictly blocked from sending 2nd order.place!
      expect(page2.data.error).toBe(
        "上一笔下单结果确认中，请检查网络后重试或前往订单列表核对",
      );
      expect(
        harness.toasts.some((t) =>
          t.title.includes("上一笔下单结果确认中"),
        ),
      ).toBe(true);
      // Original handle MUST remain intact for future reconciliation
      expect(boot2.txRecovery.readOrderPlaceHandle("usr_offline_1")?.key).toBe(
        originalKey,
      );
    } finally {
      harness.restore();
    }
  });

  it("clears handle, refreshes preview, and pops disclosure-updated modal on CHECKOUT_CHANGED_REPREVIEW even when prevTotal === nextTotal (P0-01)", async () => {
    const placePayloads: Array<Record<string, unknown>> = [];
    const placeKeys: string[] = [];
    let previewCalls = 0;
    let receiptCalls = 0;

    const harness = createWxHarness((opts) => {
      if (opts.url.includes("/api/command-receipts?")) {
        receiptCalls += 1;
        opts.success?.({
          statusCode: 200,
          data: { data: { status: "NOT_FOUND" } },
        });
        return;
      }
      if (opts.url.endsWith("/api/commands/checkout.preview")) {
        previewCalls += 1;
        const reqBody = opts.data as Record<string, any>;
        // Same totalCents = 8500, but updated preview id & updated defect/title disclosure!
        opts.success?.({
          statusCode: 200,
          data: {
            txOutcome: "COMMITTED",
            data: {
              id: `preview_refreshed_${previewCalls}`,
              goodsCents: 8000,
              freightCents: 500,
              totalCents: 8500,
              expiresAt: "2026-12-12T10:30:00Z",
              delivery: reqBody.delivery,
              lines: [
                {
                  lineId: "line_1",
                  listingId: "off_1",
                  title: "高支纯棉卫衣清仓批（新增袖口微瑕说明）",
                  quantity: 10,
                  goodsCents: 8000,
                },
              ],
              pricingBreakdown: [
                {
                  lineId: "line_1",
                  unitPriceCents: 800,
                  explanation: "清仓一口价（披露已修订）",
                },
              ],
            },
          },
        });
        return;
      }
      if (opts.url.endsWith("/api/commands/order.place")) {
        const body = opts.data as Record<string, unknown>;
        placePayloads.push(body);
        placeKeys.push(opts.header?.["Idempotency-Key"] ?? "");
        if (body.expectedPreviewId === "preview_q_100") {
          opts.success?.({
            statusCode: 409,
            data: {
              code: "CHECKOUT_CHANGED_REPREVIEW",
              message: "商品披露或交易条件已变更，请重新预览确认",
              txOutcome: "REJECTED",
            },
          });
          return;
        }
        opts.success?.({
          statusCode: 200,
          data: {
            txOutcome: "COMMITTED",
            data: { id: "ord_after_reconfirm_1" },
          },
        });
        return;
      }
      if (opts.url.endsWith("/api/cart")) {
        opts.success?.({
          statusCode: 200,
          data: { data: { items: [], merchantGroups: [] } },
        });
        return;
      }
    });

    try {
      harness.storage.set("market.session.v2", {
        userId: "usr_p0_01",
        token: "tok_p0_01",
      });

      const boot = harness.loadFreshModules();
      const page = boot.createPageInstance(
        buildReadyCheckoutPageData(boot.checkoutContext),
      );

      // 1st submit: carries expectedPreviewId="preview_q_100" -> rejected with CHECKOUT_CHANGED_REPREVIEW
      await page.submit();

      expect(placePayloads.length).toBe(1);
      expect(placePayloads[0].expectedPreviewId).toBe("preview_q_100");
      expect(placePayloads[0].expectedTotalCents).toBe(8500);
      // REJECTED must immediately clear the recovery handle
      expect(boot.txRecovery.readOrderPlaceHandle("usr_p0_01")).toBeNull();
      // Must automatically re-run checkout.preview
      expect(previewCalls).toBe(1);
      expect(page.data.quote?.id).toBe("preview_refreshed_1");
      expect(page.data.quote?.totalCents).toBe(8500);

      // Even though prevTotal (85.00) === nextTotal (85.00), buyer gets explicit content-changed modal!
      expect(harness.modals.length).toBe(1);
      expect(harness.modals[0].title).toBe("商品信息已更新");
      expect(harness.modals[0].content).toContain(
        "商品披露或交易条件已更新，请核对最新内容后重新提交",
      );
      expect(harness.navigations.length).toBe(0);

      // 2nd submit after buyer confirms: sends updated expectedPreviewId="preview_refreshed_1" with fresh idemKey (no stale receipt query needed)
      await page.submit();

      expect(receiptCalls).toBe(0);
      expect(placePayloads.length).toBe(2);
      expect(placePayloads[1].expectedPreviewId).toBe("preview_refreshed_1");
      expect(placePayloads[1].expectedTotalCents).toBe(8500);
      expect(placeKeys[1]).not.toBe(placeKeys[0]);
      expect(boot.txRecovery.readOrderPlaceHandle("usr_p0_01")).toBeNull();
      expect(harness.navigations).toEqual([
        {
          mode: "redirectTo",
          url: "/subpackages/trade/pages/order/index?id=ord_after_reconfirm_1",
        },
      ]);
    } finally {
      harness.restore();
    }
  });

  it("clears handle, refreshes preview, and pops price-changed modal on PRICE_CHANGED REJECTED", async () => {
    const placePayloads: Array<Record<string, unknown>> = [];

    const harness = createWxHarness((opts) => {
      if (opts.url.endsWith("/api/commands/checkout.preview")) {
        const reqBody = opts.data as Record<string, any>;
        opts.success?.({
          statusCode: 200,
          data: {
            txOutcome: "COMMITTED",
            data: {
              id: "preview_repriced_200",
              goodsCents: 9000,
              freightCents: 500,
              totalCents: 9500,
              expiresAt: "2026-12-12T10:30:00Z",
              delivery: reqBody.delivery,
              lines: [
                {
                  lineId: "line_1",
                  listingId: "off_1",
                  title: "高支纯棉卫衣清仓批",
                  quantity: 10,
                  goodsCents: 9000,
                },
              ],
              pricingBreakdown: [
                { lineId: "line_1", unitPriceCents: 900, explanation: "新阶梯价" },
              ],
            },
          },
        });
        return;
      }
      if (opts.url.endsWith("/api/commands/order.place")) {
        const body = opts.data as Record<string, unknown>;
        placePayloads.push(body);
        if (body.expectedTotalCents === 8500) {
          opts.success?.({
            statusCode: 409,
            data: {
              code: "PRICE_CHANGED",
              txOutcome: "REJECTED",
            },
          });
          return;
        }
        opts.success?.({
          statusCode: 200,
          data: {
            txOutcome: "COMMITTED",
            data: { id: "ord_price_changed_ok" },
          },
        });
        return;
      }
      if (opts.url.endsWith("/api/cart")) {
        opts.success?.({
          statusCode: 200,
          data: { data: { items: [], merchantGroups: [] } },
        });
        return;
      }
    });

    try {
      harness.storage.set("market.session.v2", {
        userId: "usr_price_1",
        token: "tok_price_1",
      });

      const boot = harness.loadFreshModules();
      const page = boot.createPageInstance(
        buildReadyCheckoutPageData(boot.checkoutContext),
      );
      await page.submit();

      expect(boot.txRecovery.readOrderPlaceHandle("usr_price_1")).toBeNull();
      expect(harness.modals.length).toBe(1);
      expect(harness.modals[0].title).toBe("商品价格已变动");
      expect(harness.modals[0].content).toMatch(/¥85\.00.*¥95\.00/);

      await page.submit();
      expect(placePayloads.length).toBe(2);
      expect(placePayloads[1].expectedTotalCents).toBe(9500);
      expect(placePayloads[1].expectedPreviewId).toBe("preview_repriced_200");
      expect(harness.navigations).toEqual([
        {
          mode: "redirectTo",
          url: "/subpackages/trade/pages/order/index?id=ord_price_changed_ok",
        },
      ]);
    } finally {
      harness.restore();
    }
  });

  it("silently reconciles COMMITTED order on checkout page onShow() after login state restoration or foreground resume", async () => {
    let orderPlaceCalls = 0;
    let receiptCalls = 0;

    const harness = createWxHarness((opts) => {
      if (opts.url.endsWith("/api/commands/order.place")) {
        orderPlaceCalls += 1;
        opts.fail?.({ errMsg: "unexpected order.place" });
        return;
      }
      if (opts.url.includes("/api/command-receipts?")) {
        receiptCalls += 1;
        opts.success?.({
          statusCode: 200,
          data: {
            data: {
              status: "COMMITTED",
              command: "order.place",
              idempotencyKey: "idem_onshow_77",
              resultId: "ord_onshow_recovered_77",
              resultType: "ORDER",
              resultState: "WAIT_PAY",
            },
          },
        });
        return;
      }
      if (opts.url.endsWith("/api/cart")) {
        opts.success?.({
          statusCode: 200,
          data: { data: { items: [], merchantGroups: [] } },
        });
        return;
      }
      if (opts.url.includes("/api/catalog/")) {
        opts.success?.({
          statusCode: 200,
          data: {
            data: {
              id: "off_1",
              scene: "WHOLESALE",
              title: "商品",
              merchantId: "m_1",
              merchantName: "自营店",
              sellerType: "SELF_OPERATED",
              priceCents: 800,
              deliveryMethods: ["SHIP"],
            },
          },
        });
        return;
      }
      if (opts.url.includes("/api/shops/")) {
        opts.success?.({
          statusCode: 200,
          data: { data: { shopName: "自营店", sellerType: "SELF_OPERATED" } },
        });
      }
    });

    try {
      const boot = harness.loadFreshModules();
      // Handle persisted for usr_resume_1 before session temporarily lost / app backgrounded
      boot.txRecovery.saveOrderPlaceHandle({
        userId: "usr_resume_1",
        command: "order.place",
        key: "idem_onshow_77",
        quoteId: "preview_onshow_77",
        payloadFingerprint: "fp_onshow_77",
        fromCart: true,
        expectedTotalCents: 8500,
      });
      harness.storage.set(boot.checkoutContext.CHECKOUT_SELECTIONS_KEY, [
        { listingId: "off_1", quantity: 10 },
      ]);
      harness.storage.set(boot.checkoutContext.CHECKOUT_FROM_CART_KEY, true);

      // Page mounted while session missing, then login restored before onShow()
      const page = boot.createPageInstance();
      harness.storage.set("market.session.v2", {
        userId: "usr_resume_1",
        token: "tok_resume_1",
      });
      page.onShow();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(receiptCalls).toBe(1);
      expect(orderPlaceCalls).toBe(0);
      expect(boot.txRecovery.readOrderPlaceHandle("usr_resume_1")).toBeNull();
      expect(
        harness.storage.has(boot.checkoutContext.CHECKOUT_SELECTIONS_KEY),
      ).toBe(false);
      expect(harness.navigations).toContainEqual({
        mode: "redirectTo",
        url: "/subpackages/trade/pages/order/index?id=ord_onshow_recovered_77",
      });
    } finally {
      harness.restore();
    }
  });

  it("rotates idempotency key when NOT_FOUND receipt has mismatched payloadFingerprint, and clears handle on OUT_OF_STOCK or 401", async () => {
    const placeKeys: string[] = [];
    let mode: "OUT_OF_STOCK" | "OK" | "UNAUTHORIZED" = "OUT_OF_STOCK";

    const harness = createWxHarness((opts) => {
      if (opts.url.includes("/api/command-receipts?")) {
        opts.success?.({
          statusCode: 200,
          data: {
            data: {
              status: "NOT_FOUND",
              command: "order.place",
              resultId: null,
              quoteStatus: "ACTIVE",
            },
          },
        });
        return;
      }
      if (opts.url.endsWith("/api/orders/ord_1")) {
        opts.success?.({
          statusCode: 401,
          data: {
            code: "UNAUTHORIZED",
            txOutcome: "UNKNOWN",
          },
        });
        return;
      }
      if (opts.url.endsWith("/api/commands/order.place")) {
        placeKeys.push(opts.header?.["Idempotency-Key"] ?? "");
        if (mode === "OUT_OF_STOCK") {
          opts.success?.({
            statusCode: 409,
            data: {
              code: "OUT_OF_STOCK",
              txOutcome: "REJECTED",
            },
          });
          return;
        }
        opts.success?.({
          statusCode: 200,
          data: {
            txOutcome: "COMMITTED",
            data: { id: "ord_rotated_fp_1" },
          },
        });
        return;
      }
      if (opts.url.endsWith("/api/cart")) {
        opts.success?.({
          statusCode: 200,
          data: { data: { items: [], merchantGroups: [] } },
        });
      }
    });

    try {
      harness.storage.set("market.session.v2", {
        userId: "usr_edge_1",
        token: "tok_edge_1",
      });
      const boot = harness.loadFreshModules();

      // 1) Existing handle with a DIFFERENT payloadFingerprint + NOT_FOUND receipt -> rotates to new key; OUT_OF_STOCK REJECTED clears handle
      boot.txRecovery.saveOrderPlaceHandle({
        userId: "usr_edge_1",
        command: "order.place",
        key: "idem_prev_qty_5",
        quoteId: "preview_prev",
        payloadFingerprint: "fp_different_payload",
        fromCart: true,
        expectedTotalCents: 4500,
      });

      const page1 = boot.createPageInstance(
        buildReadyCheckoutPageData(boot.checkoutContext),
      );
      await page1.submit();

      expect(placeKeys.length).toBe(1);
      expect(placeKeys[0]).not.toBe("idem_prev_qty_5");
      expect(page1.data.error).toContain("库存不足");
      expect(boot.txRecovery.readOrderPlaceHandle("usr_edge_1")).toBeNull();

      // 2) Next submit succeeds cleanly
      mode = "OK";
      await page1.submit();
      expect(placeKeys.length).toBe(2);
      expect(boot.txRecovery.readOrderPlaceHandle("usr_edge_1")).toBeNull();

      // 3) HTTP 401 session expiry automatically clears user's persisted txHandle via clearSession()
      boot.txRecovery.saveOrderPlaceHandle({
        userId: "usr_edge_1",
        command: "order.place",
        key: "idem_before_401",
        quoteId: "preview_401",
        payloadFingerprint: "fp_401",
        fromCart: false,
        expectedTotalCents: 8500,
      });
      mode = "UNAUTHORIZED";
      await expect(
        boot.api.request("/api/orders/ord_1"),
      ).rejects.toMatchObject({ status: 401 });
      expect(boot.txRecovery.readOrderPlaceHandle("usr_edge_1")).toBeNull();
    } finally {
      harness.restore();
    }
  });
});
