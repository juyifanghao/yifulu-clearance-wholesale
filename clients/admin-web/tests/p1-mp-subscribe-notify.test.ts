import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const requireCjs = createRequire(import.meta.url);
const MP_ROOT = path.resolve(__dirname, "../../mini-program");

const MP_MODULES = [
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
  "utils/subscribeNotify.js",
  "utils/detailModel.js",
  "utils/shareCard.js",
  "utils/invoice.js",
  "utils/listingAvailability.js",
  "utils/checkoutCartSync.js",
  "utils/checkoutContext.js",
  "utils/checkoutOrderSubmit.js",
  "utils/afterSalesPoolCap.js",
  "utils/afterSalesView.js",
  "subpackages/catalog/pages/detail/index.js",
  "subpackages/trade/pages/checkout/index.js",
  "subpackages/service/pages/aftersales/index.js",
].map((rel) => path.join(MP_ROOT, rel));

function purgeMpCache(): void {
  for (const mod of MP_MODULES) {
    delete requireCjs.cache[mod];
  }
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function createWxPageHarness(options?: {
  requestSubscribeMessage?: (opts: Record<string, any>) => any;
}) {
  const storage = new Map<string, unknown>([
    ["market.session.v2", { userId: "usr_mp_sub_1", token: "tok_mp_sub_1" }],
    ["market.cart.badge", 0],
  ]);
  const navigations: string[] = [];
  let capturedPageDef: Record<string, any> | null = null;
  let insideSyncTapGesture = false;
  const gestureViolations: string[] = [];

  const originalWx = (globalThis as Record<string, unknown>).wx;
  const originalPage = (globalThis as Record<string, unknown>).Page;

  (globalThis as Record<string, unknown>).Page = (def: Record<string, any>) => {
    capturedPageDef = def;
  };
  const wxMock: Record<string, any> = {
    getStorageSync: (key: string) => (storage.has(key) ? storage.get(key) : ""),
    setStorageSync: (key: string, val: unknown) => {
      storage.set(key, val);
    },
    removeStorageSync: (key: string) => {
      storage.delete(key);
    },
    navigateTo: ({ url }: { url: string }) => {
      navigations.push(url);
    },
    redirectTo: ({ url }: { url: string }) => {
      navigations.push(url);
    },
    switchTab: ({ url }: { url: string }) => {
      navigations.push(url);
    },
    showToast: () => undefined,
    showModal: (opts: {
      success?: (res: { confirm: boolean; cancel: boolean }) => void;
    }) => {
      opts.success?.({ confirm: true, cancel: false });
    },
    setTabBarBadge: () => undefined,
    removeTabBarBadge: () => undefined,
  };
  if (options?.requestSubscribeMessage) {
    const userImpl = options.requestSubscribeMessage;
    wxMock.requestSubscribeMessage = (opts: Record<string, any>) => {
      if (!insideSyncTapGesture) {
        gestureViolations.push(
          "requestSubscribeMessage:fail can only be invoked by user TAP gesture",
        );
        throw new Error(
          "requestSubscribeMessage:fail can only be invoked by user TAP gesture",
        );
      }
      return userImpl(opts);
    };
  }
  (globalThis as Record<string, unknown>).wx = wxMock;

  function loadPage(
    relPath: string,
    overrides?: Record<string, unknown>,
    preserveCache = false,
  ) {
    if (!preserveCache) {
      purgeMpCache();
    } else {
      delete requireCjs.cache[path.join(MP_ROOT, relPath)];
    }
    capturedPageDef = null;
    const api = requireCjs(path.join(MP_ROOT, "utils/api.js"));
    const subscribeNotify = requireCjs(
      path.join(MP_ROOT, "utils/subscribeNotify.js"),
    );
    requireCjs(path.join(MP_ROOT, relPath));
    if (!capturedPageDef) {
      throw new Error(`Page definition not captured for ${relPath}`);
    }
    const page: Record<string, any> = {
      ...capturedPageDef,
      data: Object.assign(
        structuredClone(capturedPageDef.data),
        overrides ?? {},
      ),
      setData(patch: Record<string, unknown>) {
        Object.assign(this.data, patch);
      },
    };
    return { page, api, subscribeNotify };
  }

  async function invokeTap<T>(fn: () => Promise<T> | T): Promise<T> {
    insideSyncTapGesture = true;
    let result: Promise<T> | T;
    try {
      result = fn();
    } finally {
      insideSyncTapGesture = false;
    }
    return await result;
  }

  function runWithSyncGesture<T>(fn: () => T): T {
    insideSyncTapGesture = true;
    try {
      return fn();
    } finally {
      insideSyncTapGesture = false;
    }
  }

  function restore() {
    purgeMpCache();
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
    navigations,
    wxMock,
    gestureViolations,
    loadPage,
    invokeTap,
    runWithSyncGesture,
    restore,
  };
}

afterEach(() => {
  purgeMpCache();
  vi.restoreAllMocks();
});

describe("P1-C: Mini-Program subscribeNotify helper & synchronous tap-gesture wiring", () => {
  it("deduplicates matching configured template IDs and caps at WeChat limit of 3", () => {
    const harness = createWxPageHarness();
    try {
      purgeMpCache();
      const {
        MAX_SUBSCRIBE_TEMPLATES_PER_CALL,
        resolveSubscribeTemplateIds,
      } = requireCjs(path.join(MP_ROOT, "utils/subscribeNotify.js"));

      expect(MAX_SUBSCRIBE_TEMPLATES_PER_CALL).toBe(3);
      expect(resolveSubscribeTemplateIds(null, ["QUOTATION_ISSUED"])).toEqual(
        [],
      );
      expect(
        resolveSubscribeTemplateIds(
          { wechatSubscribeTemplates: {} },
          ["QUOTATION_ISSUED"],
        ),
      ).toEqual([]);

      const health = {
        wechatSubscribeTemplates: {
          QUOTATION_ISSUED: "  tmpl_quote_1  ",
          SHIPMENT_CREATED: "tmpl_ship_2",
          PICKUP_PREPARED: "tmpl_ship_2", // duplicate ID should be deduped
          AFTERSALES_RESULT: "tmpl_after_3",
          EXTRA_FOURTH: "tmpl_extra_4",
          BLANK_ONE: "   ",
        },
      };

      expect(
        resolveSubscribeTemplateIds(health, [
          "QUOTATION_ISSUED",
          "SHIPMENT_CREATED",
          "PICKUP_PREPARED",
          "AFTERSALES_RESULT",
          "EXTRA_FOURTH",
          "BLANK_ONE",
          "MISSING_KEY",
        ]),
      ).toEqual(["tmpl_quote_1", "tmpl_ship_2", "tmpl_after_3"]);
    } finally {
      harness.restore();
    }
  });

  it("gracefully no-ops when templates are unconfigured or wx.requestSubscribeMessage is unavailable/declined/throwing", async () => {
    // 1) wx.requestSubscribeMessage unavailable
    const noApiHarness = createWxPageHarness();
    try {
      purgeMpCache();
      const subscribeNotify = requireCjs(
        path.join(MP_ROOT, "utils/subscribeNotify.js"),
      );
      const resNoWx = await subscribeNotify.requestSubscribeForKeys(
        { wechatSubscribeTemplates: { QUOTATION_ISSUED: "tmpl_quote_1" } },
        ["QUOTATION_ISSUED"],
      );
      expect(resNoWx).toEqual({ requested: false, tmplIds: [] });
    } finally {
      noApiHarness.restore();
    }

    // 2) Unconfigured templates -> does not invoke wx.requestSubscribeMessage
    const spySub = vi.fn();
    const unconfiguredHarness = createWxPageHarness({
      requestSubscribeMessage: spySub,
    });
    try {
      purgeMpCache();
      const subscribeNotify = requireCjs(
        path.join(MP_ROOT, "utils/subscribeNotify.js"),
      );
      const resEmpty = await unconfiguredHarness.invokeTap(() =>
        subscribeNotify.requestSubscribeForKeys(
          { wechatSubscribeTemplates: {} },
          ["QUOTATION_ISSUED"],
        ),
      );
      expect(resEmpty).toEqual({ requested: false, tmplIds: [] });
      expect(spySub).not.toHaveBeenCalled();
    } finally {
      unconfiguredHarness.restore();
    }

    // 3) User declines / fail callback -> resolves non-fatally with requested=false
    const failHarness = createWxPageHarness({
      requestSubscribeMessage: (opts) => {
        opts.fail?.({ errMsg: "requestSubscribeMessage:fail cancel" });
      },
    });
    try {
      purgeMpCache();
      const subscribeNotify = requireCjs(
        path.join(MP_ROOT, "utils/subscribeNotify.js"),
      );
      const resFail = await failHarness.invokeTap(() =>
        subscribeNotify.requestSubscribeForKeys(
          { wechatSubscribeTemplates: { SHIPMENT_CREATED: "tmpl_ship_2" } },
          ["SHIPMENT_CREATED"],
        ),
      );
      expect(resFail).toEqual({
        requested: false,
        tmplIds: ["tmpl_ship_2"],
      });
    } finally {
      failHarness.restore();
    }

    // 4) Synchronous throw / rejected promise -> resolves cleanly without throwing
    const throwHarness = createWxPageHarness({
      requestSubscribeMessage: () => {
        throw new Error("gesture required");
      },
    });
    try {
      purgeMpCache();
      const subscribeNotify = requireCjs(
        path.join(MP_ROOT, "utils/subscribeNotify.js"),
      );
      const resThrow = await throwHarness.invokeTap(() =>
        subscribeNotify.requestSubscribeForKeys(
          { wechatSubscribeTemplates: { PICKUP_PREPARED: "tmpl_pickup_3" } },
          ["PICKUP_PREPARED"],
        ),
      );
      expect(resThrow).toEqual({
        requested: false,
        tmplIds: ["tmpl_pickup_3"],
      });
    } finally {
      throwHarness.restore();
    }

    // 5) Happy path success callback
    const okHarness = createWxPageHarness({
      requestSubscribeMessage: (opts) => {
        opts.success?.({ tmpl_quote_1: "accept" });
      },
    });
    try {
      purgeMpCache();
      const subscribeNotify = requireCjs(
        path.join(MP_ROOT, "utils/subscribeNotify.js"),
      );
      const resOk = await okHarness.invokeTap(() =>
        subscribeNotify.requestSubscribeForKeys(
          { wechatSubscribeTemplates: { QUOTATION_ISSUED: "tmpl_quote_1" } },
          ["QUOTATION_ISSUED"],
        ),
      );
      expect(resOk).toEqual({
        requested: true,
        tmplIds: ["tmpl_quote_1"],
        result: { tmpl_quote_1: "accept" },
      });
    } finally {
      okHarness.restore();
    }
  });

  it("caches /api/health across module cache and NEVER awaits loadSubscribeHealth before wx.requestSubscribeMessage on cold tap", async () => {
    const requestedBatches: string[][] = [];
    const harness = createWxPageHarness({
      requestSubscribeMessage: (opts) => {
        requestedBatches.push(opts.tmplIds);
        opts.success?.({ [opts.tmplIds[0]]: "accept" });
      },
    });

    try {
      purgeMpCache();
      const subscribeNotify = requireCjs(
        path.join(MP_ROOT, "utils/subscribeNotify.js"),
      );
      let healthCalls = 0;
      const api = {
        request: async (url: string) => {
          if (url === "/api/health") {
            healthCalls += 1;
            return {
              status: "UP",
              wechatSubscribeTemplates: {
                QUOTATION_ISSUED: "tmpl_cached_quote",
                AFTERSALES_RESULT: "tmpl_cached_aftersales",
              },
            };
          }
          return {};
        },
      };

      const pageA: Record<string, any> = { _subscribeHealth: null };
      // Cold tap: must skip wx.requestSubscribeMessage (never await health first!) and warm background cache
      const coldRes = await harness.invokeTap(() =>
        subscribeNotify.requestSubscribeFromTap(pageA, api, [
          "QUOTATION_ISSUED",
        ]),
      );
      expect(coldRes).toEqual({ requested: false, tmplIds: [] });
      expect(requestedBatches).toEqual([]);
      expect(harness.gestureViolations).toEqual([]);

      await flushMicrotasks();
      expect(healthCalls).toBe(1);
      expect(subscribeNotify.getCachedSubscribeHealth()).toEqual({
        status: "UP",
        wechatSubscribeTemplates: {
          QUOTATION_ISSUED: "tmpl_cached_quote",
          AFTERSALES_RESULT: "tmpl_cached_aftersales",
        },
      });

      // Second tap on pageB without its own _subscribeHealth picks up module cache synchronously
      const pageB: Record<string, any> = { _subscribeHealth: null };
      const warmRes = await harness.invokeTap(() =>
        subscribeNotify.requestSubscribeFromTap(pageB, api, [
          "AFTERSALES_RESULT",
        ]),
      );
      expect(warmRes).toEqual({
        requested: true,
        tmplIds: ["tmpl_cached_aftersales"],
        result: { tmpl_cached_aftersales: "accept" },
      });
      expect(requestedBatches).toEqual([["tmpl_cached_aftersales"]]);
      expect(harness.gestureViolations).toEqual([]);
    } finally {
      harness.restore();
    }
  });

  it("enforces synchronous tap-gesture invocation across detail inquire(), checkout submit(), and aftersales submit()", async () => {
    const requestedBatches: string[][] = [];
    const commandsSent: Array<{ name: string; body: Record<string, unknown> }> =
      [];
    const healthPayload = {
      status: "UP",
      wechatSubscribeTemplates: {
        QUOTATION_ISSUED: "tmpl_real_quote",
        SHIPMENT_CREATED: "tmpl_real_ship",
        PICKUP_PREPARED: "tmpl_real_pickup",
        AFTERSALES_RESULT: "tmpl_real_aftersales",
      },
    };

    const harness = createWxPageHarness({
      requestSubscribeMessage: (opts) => {
        // Must have been invoked on the SAME tick before any async network await!
        expect(commandsSent).toHaveLength(0);
        requestedBatches.push(opts.tmplIds);
        // Simulate buyer declining/closing the subscribe sheet — core actions MUST still succeed!
        opts.fail?.({ errMsg: "requestSubscribeMessage:fail user cancel" });
      },
    });

    try {
      // A. Detail page: cold tap does NOT await /api/health before wx.requestSubscribeMessage;
      //    once onLoad/onShow prefetches /api/health, inquire() triggers wx.requestSubscribeMessage synchronously!
      const detail = harness.loadPage("subpackages/catalog/pages/detail/index.js", {
        id: "lot_sub_1",
        qty: "2",
        canSubmit: true,
        item: {
          id: "lot_sub_1",
          scene: "CLEARANCE",
          status: "PUBLISHED",
          availability: "AVAILABLE",
          available: 10,
          negotiable: true,
        },
      });
      vi.spyOn(detail.api, "request").mockImplementation(async (url: string) => {
        if (url === "/api/health") {
          return healthPayload;
        }
        return {};
      });
      vi.spyOn(detail.api, "command").mockImplementation(
        async (name: string, body: Record<string, unknown>) => {
          commandsSent.push({ name, body });
          return { id: "quo_created_1" };
        },
      );

      // Cold tap (before onLoad/onShow prefetch): skips subscribe prompt, runs background prefetch, still submits!
      await harness.invokeTap(() => detail.page.inquire());
      expect(requestedBatches).toEqual([]);
      expect(commandsSent).toHaveLength(1);
      await flushMicrotasks();
      expect(detail.subscribeNotify.getCachedSubscribeHealth()).toEqual(
        healthPayload,
      );

      // Warm tap (after background/onLoad prefetch): invokes wx.requestSubscribeMessage synchronously on same tick!
      commandsSent.length = 0;
      await harness.invokeTap(() => detail.page.inquire());
      expect(requestedBatches).toEqual([["tmpl_real_quote"]]);
      expect(harness.gestureViolations).toEqual([]);
      expect(commandsSent).toEqual([
        {
          name: "quotation.request",
          body: { lotId: "lot_sub_1", quantity: 2, message: "申请议价" },
        },
      ]);

      // B. Checkout page: onLoad prefetches health, submit() invokes wx.requestSubscribeMessage synchronously BEFORE order.place
      requestedBatches.length = 0;
      commandsSent.length = 0;
      const checkout = harness.loadPage("subpackages/trade/pages/checkout/index.js", {
        selections: [{ listingId: "off_1", quantity: 2 }],
        previewItems: [
          { listingId: "off_1", title: "测试商品", quantity: 2, unit: "件" },
        ],
        method: "SHIP",
        receiver: "张采购",
        phone: "13800138000",
        address: "浙江省杭州市滨江区1号",
        quote: {
          id: "preview_sub_1",
          goodsCents: 2000,
          freightCents: 0,
          totalCents: 2000,
          delivery: {
            method: "SHIP",
            receiver: "张采购",
            phone: "13800138000",
            address: "浙江省杭州市滨江区1号",
          },
          lines: [
            {
              lineId: "ln_1",
              listingId: "off_1",
              title: "测试商品",
              quantity: 2,
              goodsCents: 2000,
            },
          ],
        },
      });
      vi.spyOn(checkout.api, "request").mockImplementation(
        async (url: string) => {
          if (url === "/api/health") {
            return healthPayload;
          }
          return {};
        },
      );
      vi.spyOn(checkout.api, "command").mockImplementation(
        async (name: string, body: Record<string, unknown>) => {
          commandsSent.push({ name, body });
          return { id: "ord_sub_1" };
        },
      );

      checkout.page.onLoad();
      await flushMicrotasks();

      await harness.invokeTap(() => checkout.page.submit());
      expect(requestedBatches).toEqual([
        ["tmpl_real_ship", "tmpl_real_pickup"],
      ]);
      expect(harness.gestureViolations).toEqual([]);
      expect(commandsSent.map((c) => c.name)).toEqual(["order.place"]);
      expect(harness.navigations).toContain("/subpackages/trade/pages/order/index?id=ord_sub_1");

      // C. Aftersales page: onLoad/onShow prefetches health, valid submit() invokes AFTERSALES_RESULT synchronously!
      requestedBatches.length = 0;
      commandsSent.length = 0;
      const aftersales = harness.loadPage("subpackages/service/pages/aftersales/index.js", {
        orderId: "ord_af_1",
        type: "REFUND_ONLY",
        resolutionMode: "QUANTITY_REFUND",
        rows: [
          {
            id: "ln_af_1",
            title: "测试货品",
            quantity: 1,
            maximum: 2,
            currentMax: 2,
          },
        ],
        reason: "外包装破损",
        evidenceIds: ["ev_af_1"],
      });
      vi.spyOn(aftersales.api, "request").mockImplementation(
        async (url: string) => {
          if (url === "/api/health") {
            return healthPayload;
          }
          if (url.startsWith("/api/resources/aftersales/")) {
            return {
              id: "af_created_1",
              orderId: "ord_af_1",
              state: "APPLIED",
              type: "REFUND_ONLY",
            };
          }
          return {};
        },
      );
      vi.spyOn(aftersales.api, "command").mockImplementation(
        async (name: string, body: Record<string, unknown>) => {
          commandsSent.push({ name, body });
          return { id: "af_created_1" };
        },
      );

      aftersales.page.onLoad({ orderId: "ord_af_1" });
      await flushMicrotasks();

      await harness.invokeTap(() => aftersales.page.submit());
      expect(requestedBatches).toEqual([["tmpl_real_aftersales"]]);
      expect(harness.gestureViolations).toEqual([]);
      expect(commandsSent).toEqual([
        {
          name: "aftersales.open",
          body: {
            orderId: "ord_af_1",
            type: "REFUND_ONLY",
            quantities: { ln_af_1: 1 },
            includeFreight: false,
            reason: "外包装破损",
            evidenceIds: ["ev_af_1"],
          },
        },
      ]);
    } finally {
      harness.restore();
    }
  });

  it("does NOT prompt wx.requestSubscribeMessage on dirty/invalid checkout or invalid aftersales taps", async () => {
    const spySub = vi.fn((opts: Record<string, any>) => {
      opts.success?.({});
    });
    const harness = createWxPageHarness({
      requestSubscribeMessage: spySub,
    });

    try {
      const checkout = harness.loadPage("subpackages/trade/pages/checkout/index.js", {
        selections: [{ listingId: "off_1", quantity: 2 }],
        previewItems: [
          { listingId: "off_1", title: "测试商品", quantity: 2, unit: "件" },
        ],
        method: "SHIP",
        receiver: "张采购",
        phone: "13800138000",
        address: "浙江省杭州市滨江区1号",
        quote: null,
      });
      checkout.subscribeNotify.setCachedSubscribeHealth({
        status: "UP",
        wechatSubscribeTemplates: {
          SHIPMENT_CREATED: "tmpl_real_ship",
          PICKUP_PREPARED: "tmpl_real_pickup",
          AFTERSALES_RESULT: "tmpl_real_aftersales",
        },
      });
      vi.spyOn(checkout.api, "command").mockResolvedValue({
        id: "preview_unused",
        goodsCents: 2000,
        freightCents: 0,
        totalCents: 2000,
        delivery: {
          method: "SHIP",
          receiver: "张采购",
          phone: "13800138000",
          address: "浙江省杭州市滨江区1号",
        },
        lines: [],
      });

      // 1) Missing quote -> no subscribe prompt
      await harness.invokeTap(() => checkout.page.submit());
      expect(spySub).not.toHaveBeenCalled();

      // 2) Dirty quote -> no subscribe prompt
      checkout.page.setData({
        quote: {
          id: "preview_dirty_1",
          totalCents: 2000,
          delivery: {
            method: "SHIP",
            receiver: "张采购",
            phone: "13800138000",
            address: "浙江省杭州市滨江区1号",
          },
          lines: [{ listingId: "off_1", quantity: 2 }],
        },
        quoteDirty: true,
      });
      await harness.invokeTap(() => checkout.page.submit());
      expect(spySub).not.toHaveBeenCalled();

      // 3) pickupBlocked -> no subscribe prompt
      checkout.page.setData({ quoteDirty: false, pickupBlocked: true });
      await harness.invokeTap(() => checkout.page.submit());
      expect(spySub).not.toHaveBeenCalled();

      // 4) Invalid contact phone when method === "SHIP" -> no subscribe prompt
      checkout.page.setData({
        pickupBlocked: false,
        method: "SHIP",
        phone: "123",
        quote: {
          id: "preview_bad_phone",
          totalCents: 2000,
          delivery: {
            method: "SHIP",
            receiver: "张采购",
            phone: "123",
            address: "浙江省杭州市滨江区1号",
          },
          lines: [{ listingId: "off_1", quantity: 2 }],
        },
      });
      await harness.invokeTap(() => checkout.page.submit());
      expect(spySub).not.toHaveBeenCalled();
      expect(checkout.page.data.error).toContain("联系手机或固话");

      // 5) Invalid aftersales payload -> no subscribe prompt
      const aftersales = harness.loadPage(
        "subpackages/service/pages/aftersales/index.js",
        {
          orderId: "ord_af_invalid",
          type: "REFUND_ONLY",
          resolutionMode: "QUANTITY_REFUND",
          rows: [{ id: "ln_1", quantity: 1 }],
          reason: "",
          evidenceIds: [],
        },
        true,
      );
      await harness.invokeTap(() => aftersales.page.submit());
      expect(spySub).not.toHaveBeenCalled();
      expect(aftersales.page.data.error).toContain("申请原因");

      // 6) WXML key regression: assetClaimsView uses wx:key="index", not wx:key="assetRef"
      const afWxml = fs.readFileSync(
        path.join(MP_ROOT, "subpackages/service/pages/aftersales/index.wxml"),
        "utf8",
      );
      expect(afWxml).toContain('wx:for="{{item.assetClaimsView}}"');
      expect(afWxml).not.toContain('wx:key="assetRef"');
      expect(afWxml).toMatch(/assetClaimsView[^>\n]*wx:key="index"/);
    } finally {
      harness.restore();
    }
  });
});
