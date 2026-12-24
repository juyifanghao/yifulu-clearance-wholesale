import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const requireCjs = createRequire(import.meta.url);
const MP_ROOT = path.resolve(__dirname, "../../mini-program");

function flushMicrotasks(turns = 8): Promise<void> {
  let chain = Promise.resolve();
  for (let i = 0; i < turns; i += 1) {
    chain = chain.then(() => Promise.resolve());
  }
  return chain;
}

interface PageHarness {
  instance: Record<string, any>;
  ui: Record<string, any>;
  api: Record<string, any>;
  storage: Map<string, unknown>;
  toasts: Array<{ title: string; icon?: string }>;
  modals: Array<{ title: string; content: string }>;
  previews: Array<{ urls: string[]; current?: string }>;
  openedDocs: Array<{ filePath: string; fileType?: string }>;
  setModalConfirm: (confirm: boolean) => void;
  setDownloadHandler: (
    handler: (opts: {
      url: string;
      header?: Record<string, string>;
      success: (res: { statusCode: number; tempFilePath?: string }) => void;
      fail: (err: unknown) => void;
    }) => void,
  ) => void;
  restore: () => void;
}

function loadMiniProgramPage(
  relPagePath: string,
  initialSession: { token: string; userId: string } | null = {
    token: "tok_buyer_1",
    userId: "u_buyer_1",
  },
): PageHarness {
  const fullPagePath = path.join(MP_ROOT, relPagePath);
  const apiPath = path.join(MP_ROOT, "utils/api.js");
  const uiPath = path.join(MP_ROOT, "utils/ui.js");

  const storage = new Map<string, unknown>();
  if (initialSession) {
    storage.set("market.session.v2", initialSession);
  }
  storage.set("market.cart.badge", 0);

  let pageConfig: Record<string, any> | null = null;
  let modalConfirm = true;
  const toasts: Array<{ title: string; icon?: string }> = [];
  const modals: Array<{ title: string; content: string }> = [];
  const previews: Array<{ urls: string[]; current?: string }> = [];
  const openedDocs: Array<{ filePath: string; fileType?: string }> = [];

  let downloadHandler: (opts: {
    url: string;
    header?: Record<string, string>;
    success: (res: { statusCode: number; tempFilePath?: string }) => void;
    fail: (err: unknown) => void;
  }) => void = (opts) => {
    opts.success({ statusCode: 200, tempFilePath: "wxfile://tmp/mock.bin" });
  };

  const originalPage = (globalThis as Record<string, unknown>).Page;
  const originalWx = (globalThis as Record<string, unknown>).wx;

  (globalThis as Record<string, unknown>).Page = (cfg: Record<string, any>) => {
    pageConfig = cfg;
  };
  (globalThis as Record<string, unknown>).wx = {
    getStorageSync: (key: string) => storage.get(key),
    setStorageSync: (key: string, val: unknown) => {
      storage.set(key, val);
    },
    removeStorageSync: (key: string) => {
      storage.delete(key);
    },
    navigateTo: () => undefined,
    redirectTo: () => undefined,
    switchTab: () => undefined,
    setTabBarBadge: () => undefined,
    removeTabBarBadge: () => undefined,
    stopPullDownRefresh: () => undefined,
    showToast: (opts: { title: string; icon?: string }) => {
      toasts.push(opts);
    },
    showModal: (opts: {
      title: string;
      content: string;
      success?: (res: { confirm: boolean; cancel: boolean }) => void;
    }) => {
      modals.push({ title: opts.title, content: opts.content });
      if (typeof opts.success === "function") {
        opts.success({ confirm: modalConfirm, cancel: !modalConfirm });
      }
    },
    previewImage: (opts: { urls: string[]; current?: string }) => {
      previews.push(opts);
    },
    openDocument: (opts: {
      filePath: string;
      fileType?: string;
      success?: () => void;
    }) => {
      openedDocs.push({ filePath: opts.filePath, fileType: opts.fileType });
      if (typeof opts.success === "function") opts.success();
    },
    downloadFile: (opts: {
      url: string;
      header?: Record<string, string>;
      success: (res: { statusCode: number; tempFilePath?: string }) => void;
      fail: (err: unknown) => void;
    }) => {
      downloadHandler(opts);
    },
  };

  const configPath = path.join(MP_ROOT, "config.js");
  const mpConfig = requireCjs(configPath) as { apiBase: string };
  const prevApiBase = mpConfig.apiBase;
  mpConfig.apiBase = "https://mock.yifulu.test";

  delete requireCjs.cache[fullPagePath];
  const ui = requireCjs(uiPath);
  const api = requireCjs(apiPath);
  requireCjs(fullPagePath);

  const instance: Record<string, any> = {
    ...pageConfig,
    data: structuredClone(pageConfig!.data),
    setData(patch: Record<string, unknown>) {
      Object.assign(this.data, patch);
    },
  };

  const restore = () => {
    mpConfig.apiBase = prevApiBase;
    delete requireCjs.cache[fullPagePath];
    if (originalPage === undefined) {
      delete (globalThis as Record<string, unknown>).Page;
    } else {
      (globalThis as Record<string, unknown>).Page = originalPage;
    }
    if (originalWx === undefined) {
      delete (globalThis as Record<string, unknown>).wx;
    } else {
      (globalThis as Record<string, unknown>).wx = originalWx;
    }
  };

  return {
    instance,
    ui,
    api,
    storage,
    toasts,
    modals,
    previews,
    openedDocs,
    setModalConfirm: (val: boolean) => {
      modalConfirm = val;
    },
    setDownloadHandler: (fn) => {
      downloadHandler = fn;
    },
    restore,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Lane 5A MP Trade, Orders, Checkout, AfterSales & API fixes", () => {
  describe("#641: Orders tab resets stateFilter & badges on logout and account switch", () => {
    it("resets stateFilter and hub badges on logout and when switching directly from Buyer A to Buyer B", async () => {
      const mp = loadMiniProgramPage("pages/orders/index.js", {
        token: "tok_buyer_a",
        userId: "u_buyer_a",
      });
      try {
        mp.instance.onLoad();
        vi.spyOn(mp.api, "request").mockImplementation(async (url: string) => {
          if (url === "/api/dashboard?scope=buyer&window=all") {
            const uid = mp.api.session()?.userId;
            if (uid === "u_buyer_a") {
              return {
                ordersByState: { PENDING_PAYMENT: 8, ACTIVE: 7 },
                pendingQuotes: 2,
                pendingAppointments: 1,
                pendingAfterSales: 3,
              };
            }
            return {
              ordersByState: { PENDING_PAYMENT: 2, ACTIVE: 1 },
              pendingQuotes: 0,
              pendingAppointments: 0,
              pendingAfterSales: 0,
            };
          }
          if (url.startsWith("/api/query?")) {
            return { items: [], nextCursor: "" };
          }
          return {};
        });

        // Buyer A switches to PENDING_PAYMENT tab
        mp.instance.onShow();
        await flushMicrotasks();
        await mp.instance.pickTab({
          currentTarget: { dataset: { code: "PENDING_PAYMENT" } },
        });
        expect(mp.instance.data.stateFilter).toBe("PENDING_PAYMENT");
        expect(mp.instance.data.tabCounts).toEqual({
          PENDING_PAYMENT: 8,
          ACTIVE: 7,
        });

        // Case 1: Switch directly to Buyer B (without visiting orders page while logged out)
        mp.api.setSession({ token: "tok_buyer_b", userId: "u_buyer_b" });
        mp.instance.onShow();
        expect(mp.instance.data.stateFilter).toBe("");
        expect(mp.instance.data.tabCounts).toEqual({});
        expect(mp.instance.data.quoteBadge).toBe(0);
        expect(mp.instance.data.aftersalesBadge).toBe(0);
        await flushMicrotasks();
        expect(mp.instance.data.stateFilter).toBe("");
        expect(mp.instance.data.tabCounts).toEqual({
          PENDING_PAYMENT: 2,
          ACTIVE: 1,
        });

        // Case 2: Buyer B selects PENDING_PAYMENT, then logs out
        await mp.instance.pickTab({
          currentTarget: { dataset: { code: "PENDING_PAYMENT" } },
        });
        expect(mp.instance.data.stateFilter).toBe("PENDING_PAYMENT");
        mp.api.clearSession();
        mp.instance.onShow();
        expect(mp.instance.data.stateFilter).toBe("");
        expect(mp.instance.data.tabCounts).toEqual({});
        expect(mp.instance.data.quoteBadge).toBe(0);
        expect(mp.instance.data.aftersalesBadge).toBe(0);
        expect(mp.instance.data.authState).toBe("LOGIN_REQUIRED");
      } finally {
        mp.restore();
      }
    });
  });

  describe("#642: clearanceValidity normalizes OUT_OF_STOCK cleanly", () => {
    it("maps _invalidReason=OUT_OF_STOCK to INVALIDATED with sold-out copy and non-actionable flags", () => {
      const clearanceValidity = requireCjs(
        path.join(MP_ROOT, "utils/clearanceValidity.js"),
      );
      const result = clearanceValidity.resolveQuoteValidity({
        state: "ISSUED",
        _invalidReason: "OUT_OF_STOCK",
      });
      expect(result.effectiveState).toBe("INVALIDATED");
      expect(result.invalidReason).toBe("OUT_OF_STOCK");
      expect(result.actionable).toBe(false);
      expect(result.canOrder).toBe(false);
      expect(result.canWithdraw).toBe(false);
      expect(result.countsAsPendingInquiry).toBe(false);
      expect(result.stateText).toBe("批次已售罄失效");
      expect(result.stateTone).toBe("muted");
    });
  });

  describe("#646: Pure-wholesale & pure-clearance scene gating on pages/orders", () => {
    it("syncs enabledScenes from cache and /api/health and updates WXML/WXSS for 3-column grid and scene CTA", async () => {
      const mp = loadMiniProgramPage("pages/orders/index.js");
      try {
        // Pure wholesale via cached enabledScenes
        mp.storage.set("market.enabledScenes", ["WHOLESALE"]);
        vi.spyOn(mp.api, "request").mockImplementation(async (url: string) => {
          if (url === "/api/health") {
            return { enabledScenes: ["WHOLESALE"] };
          }
          if (url === "/api/dashboard?scope=buyer&window=all") {
            return { ordersByState: {} };
          }
          return { items: [], nextCursor: "" };
        });

        mp.instance.onLoad();
        await flushMicrotasks();
        expect(mp.instance.data.wholesaleEnabled).toBe(true);
        expect(mp.instance.data.clearanceEnabled).toBe(false);

        // Switch deployment to pure clearance via syncCapabilities(true)
        vi.spyOn(mp.api, "request").mockResolvedValueOnce({
          enabledScenes: ["CLEARANCE"],
        });
        await mp.instance.syncCapabilities(true);
        expect(mp.instance.data.wholesaleEnabled).toBe(false);
        expect(mp.instance.data.clearanceEnabled).toBe(true);
      } finally {
        mp.restore();
      }

      const ordersWxml = fs.readFileSync(
        path.join(MP_ROOT, "pages/orders/index.wxml"),
        "utf8",
      );
      const ordersWxss = fs.readFileSync(
        path.join(MP_ROOT, "pages/orders/index.wxss"),
        "utf8",
      );
      expect(ordersWxml).toContain("service-grid-3");
      expect(ordersWxml).toContain('wx:if="{{clearanceEnabled}}"');
      expect(ordersWxml).toContain("去逛企业清仓");
      expect(ordersWxml).not.toContain("&amp;");
      expect(ordersWxss).toContain(".service-grid-3");
      expect(ordersWxss).toContain("repeat(3, minmax(0, 1fr))");
    });
  });

  describe("#652: Pending-payment tab & badge include AWAITING_FREIGHT_QUOTE and AWAITING_FREIGHT_CONFIRM", () => {
    it("sums all 3 pending payment states in ordersHub and merges/dedups/sorts them in PENDING_PAYMENT tab", async () => {
      const ordersHub = requireCjs(path.join(MP_ROOT, "utils/ordersHub.js"));
      const patch = ordersHub.mapBuyerDashboardToHubPatch({
        ordersByState: {
          PENDING_PAYMENT: 2,
          AWAITING_FREIGHT_QUOTE: 3,
          AWAITING_FREIGHT_CONFIRM: 4,
          ACTIVE: 5,
        },
        pendingQuotes: 1,
        pendingAppointments: 0,
        pendingAfterSales: 2,
      });
      expect(patch.tabCounts.PENDING_PAYMENT).toBe(9);
      expect(patch.tabCounts.ACTIVE).toBe(5);

      const mp = loadMiniProgramPage("pages/orders/index.js");
      try {
        mp.instance.onLoad();
        vi.spyOn(mp.api, "request").mockImplementation(async (url: string) => {
          if (url === "/api/query?view=orders&scope=buyer&state=PENDING_PAYMENT") {
            return {
              items: [
                {
                  id: "ord_pay_1",
                  state: "PENDING_PAYMENT",
                  createdAt: "2026-12-10T08:00:00Z",
                  goodsCents: 10000,
                  freightCents: 1000,
                  totalCents: 11000,
                  lines: [],
                },
              ],
              nextCursor: "cur_pending_p2",
            };
          }
          if (
            url ===
            "/api/query?view=orders&scope=buyer&state=AWAITING_FREIGHT_CONFIRM"
          ) {
            return {
              items: [
                {
                  id: "ord_fc_1",
                  state: "AWAITING_FREIGHT_CONFIRM",
                  createdAt: "2026-12-12T10:00:00Z",
                  goodsCents: 20000,
                  freightCents: 3000,
                  totalCents: 23000,
                  lines: [],
                },
              ],
              nextCursor: "",
            };
          }
          if (
            url ===
            "/api/query?view=orders&scope=buyer&state=AWAITING_FREIGHT_QUOTE"
          ) {
            return {
              items: [
                {
                  id: "ord_fq_1",
                  state: "AWAITING_FREIGHT_QUOTE",
                  createdAt: "2026-12-11T09:00:00Z",
                  goodsCents: 30000,
                  freightCents: 0,
                  totalCents: 30000,
                  lines: [],
                },
                // Duplicate ID should be deduplicated
                {
                  id: "ord_pay_1",
                  state: "PENDING_PAYMENT",
                  createdAt: "2026-12-10T08:00:00Z",
                  goodsCents: 10000,
                  freightCents: 1000,
                  totalCents: 11000,
                  lines: [],
                },
              ],
              nextCursor: "",
            };
          }
          return { items: [], nextCursor: "" };
        });

        await mp.instance.pickTab({
          currentTarget: { dataset: { code: "PENDING_PAYMENT" } },
        });
        expect(mp.instance.data.items.map((x: { id: string }) => x.id)).toEqual([
          "ord_fc_1",
          "ord_fq_1",
          "ord_pay_1",
        ]);
        expect(mp.instance.data.cursor).toBe("cur_pending_p2");
      } finally {
        mp.restore();
      }
    });
  });

  describe("#644, #668, #674, #649(order): Order detail invoice net calc, closed gates, supported types, and mixed freight", () => {
    it("hides invoice & aftersales entry on fully-refunded CLOSED order (#644)", async () => {
      const mp = loadMiniProgramPage("subpackages/trade/pages/order/index.js");
      try {
        mp.instance.onLoad({ id: "ord_closed_refunded" });
        vi.spyOn(mp.api, "all").mockResolvedValue([]);
        vi.spyOn(mp.api, "request").mockImplementation(async (url: string) => {
          if (url === "/api/resources/orders/ord_closed_refunded") {
            return {
              id: "ord_closed_refunded",
              merchantId: "m_self",
              sellerType: "SELF_OPERATED",
              state: "CLOSED",
              paymentState: "PAID",
              goodsCents: 20000,
              freightCents: 3500,
              totalCents: 23500,
              refundBudget: { refunded: 23500, freightPaid: 3500 },
              delivery: { method: "SHIP", receiver: "王", phone: "13800001111", address: "杭州" },
              lines: [{ lineId: "l1", title: "测试商品", quantity: 1, goodsCents: 20000 }],
            };
          }
          if (url === "/api/shops/m_self") {
            return { sellerType: "SELF_OPERATED" };
          }
          return {};
        });

        await mp.instance.load();
        expect(mp.instance.data.order.netInvoiceableCents).toBe(0);
        expect(mp.instance.data.canRequestInvoice).toBe(false);
        expect(mp.instance.data.canApplyAfterSales).toBe(false);

        mp.instance.openInvoiceForm();
        expect(mp.instance.data.invoiceFormOpen).toBe(false);
      } finally {
        mp.restore();
      }

      const orderWxml = fs.readFileSync(
        path.join(MP_ROOT, "subpackages/trade/pages/order/index.wxml"),
        "utf8",
      );
      expect(orderWxml).toContain("订单已全额退款，无可开票金额");
      expect(orderWxml).toContain('wx:if="{{canApplyAfterSales}}"');
      expect(orderWxml).not.toContain("&amp;");
    });

    it("excludes unrefunded freight when freightInvoicable=false (#668) and enforces supportedInvoiceTypes (#674) + mixed freight (#649)", async () => {
      const mp = loadMiniProgramPage("subpackages/trade/pages/order/index.js");
      try {
        mp.instance.onLoad({ id: "ord_tax_1" });
        vi.spyOn(mp.api, "all").mockImplementation(async (view: string) => {
          if (view === "invoiceProfiles") {
            return [
              {
                id: "prof_special",
                state: "ACTIVE",
                invoiceType: "SPECIAL",
                buyerKind: "ENTERPRISE",
                title: "专票企业",
                taxId: "91330100MA12345678",
              },
              {
                id: "prof_normal",
                state: "ACTIVE",
                invoiceType: "NORMAL",
                buyerKind: "ENTERPRISE",
                title: "普票企业",
                taxId: "91330100MA87654321",
              },
            ];
          }
          return [];
        });
        vi.spyOn(mp.api, "request").mockImplementation(async (url: string) => {
          if (url === "/api/resources/orders/ord_tax_1") {
            return {
              id: "ord_tax_1",
              merchantId: "m_3p",
              sellerType: "MERCHANT",
              state: "ACTIVE",
              paymentState: "PAID",
              goodsCents: 100000,
              freightCents: 5000,
              totalCents: 105000,
              freightMode: "FREIGHT_COLLECT",
              freightSettlement: "COLLECT_ON_DELIVERY",
              taxPolicySnapshot: {
                supportedInvoiceTypes: ["NORMAL"],
                priceTaxInclusive: true,
                freightInvoicable: false,
                issueLeadDays: 5,
              },
              refundBudget: { refunded: 10000, freightPaid: 1000 },
              delivery: { method: "SHIP", receiver: "陈", phone: "13800002222", address: "宁波" },
              lines: [{ lineId: "l1", title: "工业阀门", quantity: 10, goodsCents: 100000 }],
            };
          }
          if (url === "/api/shops/m_3p") {
            return {
              sellerType: "MERCHANT",
              taxPolicy: {
                supportedInvoiceTypes: ["NORMAL"],
                priceTaxInclusive: true,
                freightInvoicable: false,
                issueLeadDays: 5,
              },
            };
          }
          return {};
        });

        await mp.instance.load();
        // total=105000, refunded=10000 => rawNet=95000; unrefundedFreight = 5000 - 1000 = 4000 => netInvoiceable = 91000
        expect(mp.instance.data.order.netInvoiceableCents).toBe(91000);
        expect(mp.instance.data.order.netInvoiceableText).toBe("910.00");
        expect(mp.instance.data.order.excludedFreightCents).toBe(4000);
        expect(mp.instance.data.order.excludedFreightText).toBe("40.00");
        expect(mp.instance.data.order.isMixedFreightCollect).toBe(true);
        expect(mp.instance.data.canRequestInvoice).toBe(true);
        expect(mp.instance.data.canApplyAfterSales).toBe(true);
        expect(mp.instance.data.supportsNormalInvoice).toBe(true);
        expect(mp.instance.data.supportsSpecialInvoice).toBe(false);
        expect(mp.instance.data.supportedInvoiceTypesHint).toContain("仅支持开具增值税普通发票");

        const profSpecial = mp.instance.data.invoiceProfiles.find(
          (p: { id: string }) => p.id === "prof_special",
        );
        const profNormal = mp.instance.data.invoiceProfiles.find(
          (p: { id: string }) => p.id === "prof_normal",
        );
        expect(profSpecial.supported).toBe(false);
        expect(profNormal.supported).toBe(true);

        // openInvoiceForm defaults to supported profile prof_normal (NOT prof_special!)
        mp.instance.openInvoiceForm();
        expect(mp.instance.data.invoiceFormOpen).toBe(true);
        expect(mp.instance.data.selectedProfileId).toBe("prof_normal");
        expect(mp.instance.data.invoiceForm.invoiceType).toBe("NORMAL");

        // Trying to pick unsupported profile is blocked
        mp.instance.pickInvoiceProfile({
          currentTarget: { dataset: { id: "prof_special" } },
        });
        expect(mp.instance.data.selectedProfileId).toBe("prof_normal");

        // Trying to switch inline invoiceType to SPECIAL is blocked
        mp.instance.pickInvoiceProfile({
          currentTarget: { dataset: { id: "__INLINE__" } },
        });
        mp.instance.pickInvoiceType({
          currentTarget: { dataset: { value: "SPECIAL" } },
        });
        expect(mp.instance.data.invoiceForm.invoiceType).toBe("NORMAL");
      } finally {
        mp.restore();
      }

      const orderWxml = fs.readFileSync(
        path.join(MP_ROOT, "subpackages/trade/pages/order/index.wxml"),
        "utf8",
      );
      expect(orderWxml).toContain(
        "线上运费 ¥{{order.freightText}} + 部分商品专线到付（线下结算）",
      );
      expect(orderWxml).toContain("supportedInvoiceTypesHint");
    });
  });

  describe("#645: AfterSales photo upload cancel is silently ignored", () => {
    it("ignores chooseMedia:fail cancel without setting error, while showing genuine errors", async () => {
      const mp = loadMiniProgramPage("subpackages/service/pages/aftersales/index.js");
      try {
        vi.spyOn(mp.api, "upload").mockRejectedValueOnce({
          errMsg: "chooseMedia:fail cancel",
        });
        await mp.instance.upload();
        expect(mp.instance.data.error).toBe("");
        expect(mp.instance.data.evidenceIds).toEqual([]);

        vi.spyOn(mp.api, "upload").mockRejectedValueOnce(
          new Error("图片大小不能超过 5MB"),
        );
        await mp.instance.upload();
        expect(mp.instance.data.error).toBe("图片大小不能超过 5MB");
      } finally {
        mp.restore();
      }
    });
  });

  describe("#647: wx.downloadFile 401 session cleanup across PDF & media downloads", () => {
    it("clears session and throws loginRequired on 401 in openEvidencePdf, downloadOrderMedia, order.historyImage, and aftersales remote evidence", async () => {
      // 1. openEvidencePdf + downloadOrderMedia
      const mpOrder = loadMiniProgramPage("subpackages/trade/pages/order/index.js", {
        token: "tok_expired_1",
        userId: "u_exp_1",
      });
      try {
        mpOrder.setDownloadHandler((opts) => {
          opts.success({ statusCode: 401, tempFilePath: "" });
        });
        await expect(mpOrder.api.openEvidencePdf("ev_pdf_1")).rejects.toMatchObject({
          loginRequired: true,
          status: 401,
          message: "登录已失效，请重新登录",
        });
        expect(mpOrder.storage.get("market.session.v2")).toBeUndefined();

        // 2. downloadOrderMedia clears stale session on 401 and returns empty string gracefully
        mpOrder.api.setSession({ token: "tok_expired_2", userId: "u_exp_2" });
        const mediaPath = await mpOrder.api.downloadOrderMedia("ord_1", "ev_img_1");
        expect(mediaPath).toBe("");
        expect(mpOrder.storage.get("market.session.v2")).toBeUndefined();

        // 3. pages/order historyImage clears session and sets LOGIN_REQUIRED
        mpOrder.api.setSession({ token: "tok_expired_3", userId: "u_exp_3" });
        mpOrder.instance.onLoad({ id: "ord_snap_1" });
        await mpOrder.instance.historyImage({
          currentTarget: { dataset: { id: "ev_snap_1" } },
        });
        expect(mpOrder.storage.get("market.session.v2")).toBeUndefined();
        expect(mpOrder.instance.data.authState).toBe("LOGIN_REQUIRED");
        expect(mpOrder.instance.data.error).toBe("登录已失效，请重新登录");
      } finally {
        mpOrder.restore();
      }

      // 4. pages/aftersales hydrateRemoteEvidence & previewRemoteEvidence
      const mpAf = loadMiniProgramPage("subpackages/service/pages/aftersales/index.js", {
        token: "tok_expired_4",
        userId: "u_exp_4",
      });
      try {
        mpAf.setDownloadHandler((opts) => {
          opts.success({ statusCode: 401, tempFilePath: "" });
        });
        await mpAf.instance.hydrateRemoteEvidence(["ev_af_1"]);
        expect(mpAf.storage.get("market.session.v2")).toBeUndefined();
        expect(mpAf.instance.data.authState).toBe("LOGIN_REQUIRED");
        expect(mpAf.instance.data.error).toBe("登录已失效，请重新登录");

        mpAf.api.setSession({ token: "tok_expired_5", userId: "u_exp_5" });
        mpAf.instance.setData({ authState: "", error: "", remoteEvidenceThumbs: {} });
        await mpAf.instance.previewRemoteEvidence({
          currentTarget: { dataset: { id: "ev_af_2" } },
        });
        expect(mpAf.storage.get("market.session.v2")).toBeUndefined();
        expect(mpAf.instance.data.authState).toBe("LOGIN_REQUIRED");
        expect(mpAf.instance.data.error).toBe("登录已失效，请重新登录");
      } finally {
        mpAf.restore();
      }
    });
  });

  describe("#648, #649(checkout), #654: Checkout phone input, mixed freight & clearance disclosure body", () => {
    it("supports landline phone input (#648), splits mixed freight (#649), and passes through clearance disclosure (#654)", () => {
      const checkoutCtx = requireCjs(
        path.join(MP_ROOT, "utils/checkoutContext.js"),
      );
      const ui = requireCjs(path.join(MP_ROOT, "utils/ui.js"));
      const { buildDisclosureView } = requireCjs(
        path.join(MP_ROOT, "utils/listingAvailability.js"),
      );

      // #648 landline validation
      expect(checkoutCtx.isValidContactPhone("0571-88880011")).toBe(true);

      // #654 resolveCatalogSettlementContext extracts clearance disclosure body
      const resolved = checkoutCtx.resolveCatalogSettlementContext(
        [
          {
            status: "fulfilled",
            value: {
              id: "lst_clr_1",
              title: "二手CNC加工中心整批",
              status: "PUBLISHED",
              merchantId: "m_1",
              merchantName: "自营清仓仓",
              sellerType: "SELF_OPERATED",
              deliveryMethods: ["SHIP"],
              disclosure: {
                condition: "USED_EQUIPMENT",
                defects: "主轴轴承有明显异响需检修，导轨有划痕",
                handoverTerms: "买家自备吊装与叉车，出库验货签收",
                afterSalesTerms: "按现状清仓处置，不提供整机质保",
              },
            },
          },
        ],
        [{ listingId: "lst_clr_1", quantity: 1 }],
        ui,
      );
      expect(resolved.clearanceDisclosures).toHaveLength(1);
      expect(resolved.clearanceDisclosures[0].defects).toContain("主轴轴承有明显异响");
      expect(resolved.clearanceDisclosures[0].handoverTerms).toContain("买家自备吊装");
      expect(resolved.clearanceDisclosures[0].afterSalesTerms).toContain("按现状清仓处置");

      // #649 mixed online freight + freight-collect + #654 preservation in projectServerPreviewPatch
      const baseData = Object.assign(
        checkoutCtx.createInitialCheckoutData(false),
        {
          selections: [{ listingId: "lst_clr_1", quantity: 1 }],
          previewItems: resolved.previewItems,
          clearanceDisclosures: resolved.clearanceDisclosures,
          sellerType: "SELF_OPERATED",
          shopName: "自营清仓仓",
          method: "SHIP",
        },
      );
      const mixedPatch = checkoutCtx.projectServerPreviewPatch({
        q: {
          id: "q_1",
          goodsCents: 40000,
          freightCents: 1500,
          totalCents: 41500,
          freightMode: "FREIGHT_COLLECT",
          freightSettlement: "COLLECT_ON_DELIVERY",
          requiresDisclosureAck: true,
          disclosureSummaryDigest: "sha256_abc",
          delivery: { method: "SHIP" },
          lines: [
            {
              lineId: "ln_1",
              listingId: "lst_clr_1",
              title: "二手CNC加工中心整批",
              quantity: 1,
              goodsCents: 40000,
            },
          ],
        },
        payload: { delivery: { method: "SHIP" } },
        data: baseData,
        prevShown: null,
        preserveCartNotice: false,
        uiHelper: ui,
        buildDisclosureView,
      });
      expect(mixedPatch.quote.isFreightCollect).toBe(true);
      expect(mixedPatch.quote.isMixedFreightCollect).toBe(true);
      expect(mixedPatch.quote.freightText).toBe("15.00");
      expect(mixedPatch.quote.totalText).toBe("415.00");
      expect(mixedPatch.clearanceDisclosures).toHaveLength(1);
      expect(mixedPatch.clearanceDisclosures[0].defects).toContain("导轨有划痕");

      // Pure freight-collect (freightCents === 0) must keep isMixedFreightCollect=false
      const pureCollectPatch = checkoutCtx.projectServerPreviewPatch({
        q: {
          id: "q_2",
          goodsCents: 30000,
          freightCents: 0,
          totalCents: 30000,
          freightMode: "FREIGHT_COLLECT",
          freightSettlement: "COLLECT_ON_DELIVERY",
          delivery: { method: "SHIP" },
          lines: [],
        },
        payload: { delivery: { method: "SHIP" } },
        data: baseData,
        prevShown: null,
        preserveCartNotice: false,
        uiHelper: ui,
        buildDisclosureView,
      });
      expect(pureCollectPatch.quote.isFreightCollect).toBe(true);
      expect(pureCollectPatch.quote.isMixedFreightCollect).toBe(false);

      const checkoutWxml = fs.readFileSync(
        path.join(MP_ROOT, "subpackages/trade/pages/checkout/index.wxml"),
        "utf8",
      );
      expect(checkoutWxml).toContain('type="text"');
      expect(checkoutWxml).toContain("联系电话");
      expect(checkoutWxml).toContain("手机号或固话（如 0571-88880011）");
      expect(checkoutWxml).toContain(
        "线上运费 ¥{{quote.freightText}} + 部分商品专线到付（线下结算）",
      );
      expect(checkoutWxml).toContain("瑕疵说明：{{item.defects}}");
      expect(checkoutWxml).toContain("交接说明：{{item.handoverTerms}}");
      expect(checkoutWxml).toContain("售后/质保条款：{{item.afterSalesTerms}}");
      expect(checkoutWxml).not.toContain("&amp;");
    });
  });

  describe("#661, #664, #667: AfterSales counter-offer gating, 0-budget qty clamp, and confirm modal", () => {
    it("gates counter-offer comparison card strictly on state === COUNTER_OFFERED (#661)", () => {
      const afterSalesView = requireCjs(
        path.join(MP_ROOT, "utils/afterSalesView.js"),
      );
      const counterOffered = afterSalesView.decorateCase({
        id: "as_1",
        orderId: "ord_1",
        state: "COUNTER_OFFERED",
        type: "REFUND_ONLY",
        resolutionMode: "NEGOTIATED_COMPENSATION",
        amountCents: 300000,
        counterLineAmountsCents: { l1: 100000 },
      });
      expect(counterOffered.showCounterCompare).toBe(true);
      expect(counterOffered.counterAmountText).toBe("1000.00");

      for (const terminalState of ["APPROVED", "REFUNDED", "DISPUTED", "CLOSED"]) {
        const dec = afterSalesView.decorateCase({
          id: "as_2",
          orderId: "ord_1",
          state: terminalState,
          type: "REFUND_ONLY",
          resolutionMode: "NEGOTIATED_COMPENSATION",
          amountCents: 180000,
          counterLineAmountsCents: { l1: 100000 },
        });
        expect(dec.showCounterCompare).toBe(false);
        expect(dec.amountText).toBe("1800.00");
      }

      const afWxml = fs.readFileSync(
        path.join(MP_ROOT, "subpackages/service/pages/aftersales/index.wxml"),
        "utf8",
      );
      expect(afWxml).toContain(
        "wx:if=\"{{item.state === 'COUNTER_OFFERED' && item.counterAmountText}}\"",
      );
      expect(afWxml).toContain(
        "wx:if=\"{{item.amountText && !(item.state === 'COUNTER_OFFERED' && item.counterAmountText)}}\"",
      );
      expect(afWxml).not.toContain("&amp;");
    });

    it("clamps line refundable quantity to 0 when line remainingCents <= 0 (#664)", () => {
      const afterSalesView = requireCjs(
        path.join(MP_ROOT, "utils/afterSalesView.js"),
      );
      const formState = afterSalesView.buildOrderAfterSalesFormState(
        {
          id: "ord_multi_1",
          state: "ACTIVE",
          paymentState: "PAID",
          freightCents: 0,
          shipped: { l1: 4, l2: 6 },
          received: { l1: 4, l2: 6 },
          refundBudget: {
            paidCents: { l1: 80000 },
            paidQty: { l1: 0 },
          },
          lines: [
            { lineId: "l1", title: "SKU-A", quantity: 4, goodsCents: 80000 },
            { lineId: "l2", title: "SKU-B", quantity: 6, goodsCents: 180000 },
          ],
        },
        [],
        {
          lines: {
            l1: { preReceiptAvailable: 0, postReceiptAvailable: 4, available: 4 },
            l2: { preReceiptAvailable: 0, postReceiptAvailable: 6, available: 6 },
          },
        },
        "REFUND_ONLY",
        false,
      );
      const rowA = formState.rows.find((r: { id: string }) => r.id === "l1");
      const rowB = formState.rows.find((r: { id: string }) => r.id === "l2");
      expect(rowA.remainingCents).toBe(0);
      expect(rowA.currentMax).toBe(0);
      expect(rowA.quantity).toBe(0);
      expect(rowA.canMinus).toBe(false);
      expect(rowA.canPlus).toBe(false);
      expect(rowA.capText).toContain("已全额赔付");

      expect(rowB.remainingCents).toBe(180000);
      expect(rowB.currentMax).toBe(6);
      expect(rowB.quantity).toBe(6);
    });

    it("requires wx.showModal confirmation before acceptCounter and rejectCounter (#667)", async () => {
      const mp = loadMiniProgramPage("subpackages/service/pages/aftersales/index.js");
      try {
        mp.instance.setData({
          id: "as_counter_1",
          item: {
            id: "as_counter_1",
            state: "COUNTER_OFFERED",
            counterAmountText: "260.00",
          },
        });
        const cmdSpy = vi.spyOn(mp.api, "command").mockResolvedValue({});
        vi.spyOn(mp.instance, "load").mockResolvedValue(undefined);

        // Cancel acceptCounter -> must NOT call command
        mp.setModalConfirm(false);
        await mp.instance.acceptCounter();
        expect(mp.modals).toHaveLength(1);
        expect(mp.modals[0].content).toContain("¥260.00");
        expect(cmdSpy).not.toHaveBeenCalled();

        // Confirm acceptCounter -> calls command with accept: true
        mp.setModalConfirm(true);
        await mp.instance.acceptCounter();
        expect(cmdSpy).toHaveBeenCalledWith("aftersales.confirmCounter", {
          caseId: "as_counter_1",
          accept: true,
          note: "买家确认接受商家协商赔偿方案",
        });

        cmdSpy.mockClear();

        // Cancel rejectCounter -> must NOT call command
        mp.setModalConfirm(false);
        await mp.instance.rejectCounter();
        expect(mp.modals[mp.modals.length - 1].content).toContain("¥260.00");
        expect(cmdSpy).not.toHaveBeenCalled();

        // Confirm rejectCounter -> calls command with accept: false
        mp.setModalConfirm(true);
        await mp.instance.rejectCounter();
        expect(cmdSpy).toHaveBeenCalledWith("aftersales.confirmCounter", {
          caseId: "as_counter_1",
          accept: false,
          note: "买家拒绝商家协商方案",
        });
      } finally {
        mp.restore();
      }
    });
  });
});
