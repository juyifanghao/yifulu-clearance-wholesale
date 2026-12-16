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
  "utils/ui.js",
  "utils/subscribeNotify.js",
  "utils/detailModel.js",
  "utils/cartBadge.js",
  "utils/shareCard.js",
  "utils/invoice.js",
  "utils/listingAvailability.js",
  "utils/checkoutContext.js",
  "utils/checkoutOrderSubmit.js",
  "pages/detail/index.js",
  "pages/checkout/index.js",
].map((rel) => path.join(MP_ROOT, rel));

function purgeMpCache(): void {
  for (const mod of MP_MODULES) {
    delete requireCjs.cache[mod];
  }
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
    showModal: (opts: { success?: (res: { confirm: boolean; cancel: boolean }) => void }) => {
      opts.success?.({ confirm: true, cancel: false });
    },
    setTabBarBadge: () => undefined,
    removeTabBarBadge: () => undefined,
  };
  if (options?.requestSubscribeMessage) {
    wxMock.requestSubscribeMessage = options.requestSubscribeMessage;
  }
  (globalThis as Record<string, unknown>).wx = wxMock;

  function loadPage(relPath: string, overrides?: Record<string, unknown>) {
    purgeMpCache();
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

  return { storage, navigations, wxMock, loadPage, restore };
}

afterEach(() => {
  purgeMpCache();
  vi.restoreAllMocks();
});

describe("P1-C: Mini-Program subscribeNotify helper & quote/checkout opt-in wiring", () => {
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
      const resEmpty = await subscribeNotify.requestSubscribeForKeys(
        { wechatSubscribeTemplates: {} },
        ["QUOTATION_ISSUED"],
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
      const resFail = await subscribeNotify.requestSubscribeForKeys(
        { wechatSubscribeTemplates: { SHIPMENT_CREATED: "tmpl_ship_2" } },
        ["SHIPMENT_CREATED"],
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
      const resThrow = await subscribeNotify.requestSubscribeForKeys(
        { wechatSubscribeTemplates: { PICKUP_PREPARED: "tmpl_pickup_3" } },
        ["PICKUP_PREPARED"],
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
      const resOk = await subscribeNotify.requestSubscribeForKeys(
        { wechatSubscribeTemplates: { QUOTATION_ISSUED: "tmpl_quote_1" } },
        ["QUOTATION_ISSUED"],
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

  it("wires detail inquire() and checkout submit() to request subscribe opt-in without blocking submission on decline", async () => {
    const requestedBatches: string[][] = [];
    const commandsSent: Array<{ name: string; body: Record<string, unknown> }> =
      [];

    const harness = createWxPageHarness({
      requestSubscribeMessage: (opts) => {
        requestedBatches.push(opts.tmplIds);
        // Simulate buyer declining/closing the subscribe sheet — core actions MUST still succeed!
        opts.fail?.({ errMsg: "requestSubscribeMessage:fail user cancel" });
      },
    });

    try {
      // A. Detail page inquire() requests QUOTATION_ISSUED then submits quotation.request
      const detail = harness.loadPage("pages/detail/index.js", {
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
          return {
            status: "UP",
            wechatSubscribeTemplates: {
              QUOTATION_ISSUED: "tmpl_real_quote",
              SHIPMENT_CREATED: "tmpl_real_ship",
              PICKUP_PREPARED: "tmpl_real_pickup",
            },
          };
        }
        return {};
      });
      vi.spyOn(detail.api, "command").mockImplementation(
        async (name: string, body: Record<string, unknown>) => {
          commandsSent.push({ name, body });
          return { id: "quo_created_1" };
        },
      );

      await detail.page.inquire();
      expect(requestedBatches).toEqual([["tmpl_real_quote"]]);
      expect(commandsSent).toEqual([
        {
          name: "quotation.request",
          body: { lotId: "lot_sub_1", quantity: 2, message: "申请议价" },
        },
      ]);

      // B. Checkout page submit() requests SHIPMENT_CREATED + PICKUP_PREPARED then submits order.place
      requestedBatches.length = 0;
      commandsSent.length = 0;
      const checkout = harness.loadPage("pages/checkout/index.js", {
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
            return {
              status: "UP",
              wechatSubscribeTemplates: {
                QUOTATION_ISSUED: "tmpl_real_quote",
                SHIPMENT_CREATED: "tmpl_real_ship",
                PICKUP_PREPARED: "tmpl_real_pickup",
              },
            };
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

      await checkout.page.submit();
      expect(requestedBatches).toEqual([
        ["tmpl_real_ship", "tmpl_real_pickup"],
      ]);
      expect(commandsSent.map((c) => c.name)).toEqual(["order.place"]);
      expect(harness.navigations).toContain("/pages/order/index?id=ord_sub_1");
    } finally {
      harness.restore();
    }
  });
});
