import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const requireCjs = createRequire(import.meta.url);
const MP_ROOT = path.resolve(__dirname, "../../mini-program");

function loadMiniProgramPage(
  relPagePath: string,
  initialSession: { token: string; userId: string } | null = {
    token: "tok_buyer_1",
    userId: "u_buyer_1",
  },
) {
  const fullPagePath = path.join(MP_ROOT, relPagePath);
  const apiPath = path.join(MP_ROOT, "utils/api.js");
  const uiPath = path.join(MP_ROOT, "utils/ui.js");

  const storage = new Map<string, unknown>();
  if (initialSession) {
    storage.set("market.session.v2", initialSession);
  }
  storage.set("market.cart.badge", 0);

  let pageConfig: Record<string, any> | null = null;
  const toasts: Array<{ title: string; icon?: string }> = [];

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
  };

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
    vi.restoreAllMocks();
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

  return { instance, ui, api, toasts, restore };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Triage Mini-Program Fixes (#704, #705, #706, #726, #727)", () => {
  describe("#704: detailModel.resolveFreightText & buildDetailViewState V3 freight modes", () => {
    const detailModel = requireCjs(path.join(MP_ROOT, "utils/detailModel.js"));

    it("formats FREIGHT_COLLECT with min+max, min-only, max-only, and empty ranges", () => {
      expect(
        detailModel.resolveFreightText({
          freightPolicy: {
            mode: "FREIGHT_COLLECT",
            estimatedMinCents: 15000,
            estimatedMaxCents: 30000,
          },
        }),
      ).toBe("专线运费到付（非包邮，预估 ¥150.00~¥300.00）");

      expect(
        detailModel.resolveFreightText({
          freightPolicy: {
            mode: "FREIGHT_COLLECT",
            estimatedMinCents: 12000,
          },
        }),
      ).toBe("专线运费到付（非包邮，预估 ¥120.00 起）");

      expect(
        detailModel.resolveFreightText({
          freightPolicy: {
            mode: "FREIGHT_COLLECT",
            estimatedMaxCents: 45000,
          },
        }),
      ).toBe("专线运费到付（非包邮，预估不超过 ¥450.00）");

      expect(
        detailModel.resolveFreightText({
          freightPolicy: { mode: "FREIGHT_COLLECT" },
        }),
      ).toBe("专线运费到付（非包邮）");
    });

    it("formats NEGOTIATED_FREIGHT, FREE, PER_UNIT, BY_WEIGHT, and FIXED modes", () => {
      expect(
        detailModel.resolveFreightText({
          freightPolicy: { mode: "NEGOTIATED_FREIGHT" },
        }),
      ).toBe("大宗协商运费（下单锁库待商家核定）");

      expect(
        detailModel.resolveFreightText({
          freightPolicy: { mode: "FREE" },
          deliveryFeeCents: 2000,
        }),
      ).toBe("包邮");

      expect(
        detailModel.resolveFreightText({
          freightPolicy: { mode: "PER_UNIT", firstFeeCents: 2500 },
        }),
      ).toBe("按量/按重计费，首费 ¥25.00 起");

      expect(
        detailModel.resolveFreightText({
          freightPolicy: { mode: "BY_WEIGHT" },
          deliveryFeeCents: 1800,
        }),
      ).toBe("按量/按重计费，首费 ¥18.00 起");

      expect(
        detailModel.resolveFreightText({
          freightPolicy: { mode: "FIXED", fixedFeeCents: 3500 },
        }),
      ).toBe("运费 ¥35.00");

      expect(
        detailModel.resolveFreightText({
          freightPolicy: { mode: "FIXED", fixedFeeCents: 0 },
          deliveryFeeCents: 9900,
        }),
      ).toBe("包邮");

      expect(
        detailModel.resolveFreightText({
          deliveryFeeCents: 1200,
        }),
      ).toBe("运费 ¥12.00");
    });

    it("populates decorated.freightText in buildDetailViewState using freightPolicy", () => {
      const view = detailModel.buildDetailViewState(
        {
          id: "lst_v3_1",
          scene: "WHOLESALE",
          saleMode: "PIECE",
          title: "大宗工业胶带",
          priceCents: 5000,
          minOrderQty: 10,
          purchaseStep: 5,
          available: 100,
          deliveryFeeCents: 0,
          freightPolicy: { mode: "NEGOTIATED_FREIGHT" },
          tiers: [],
          siblingSkus: [],
          assets: [],
        },
        {},
        2,
      );
      expect(view.decorated.freightText).toBe("大宗协商运费（下单锁库待商家核定）");
    });
  });

  describe("#705 & #706: Invoice eligibility snapshot, freight deduction, profile gating & error isolation", () => {
    const invoiceUtils = requireCjs(path.join(MP_ROOT, "utils/invoice.js"));

    it("prioritizes order.taxPolicySnapshot over live shop.taxPolicy when shop turns off invoicing", () => {
      const order = {
        id: "ord_snap_1",
        paymentState: "PAID",
        state: "COMPLETED",
        sellerType: "MERCHANT",
        totalCents: 55000,
        freightCents: 5000,
        taxPolicySnapshot: {
          supportedInvoiceTypes: ["NORMAL"],
          freightInvoicable: false,
          priceTaxInclusive: true,
          issueLeadDays: 5,
        },
      };
      const shop = {
        id: "m_1",
        sellerType: "MERCHANT",
        taxPolicy: {
          supportedInvoiceTypes: [], // live shop disabled invoicing later
          freightInvoicable: true,
        },
      };

      const elig = invoiceUtils.resolveOrderInvoiceEligibility(order, shop, null);
      expect(elig.eligible).toBe(true);
      expect(elig.freightInvoicable).toBe(false);
      expect(elig.excludedFreightCents).toBe(5000);
      expect(elig.netInvoiceableCents).toBe(50000);
      expect(elig.supportedInvoiceTypes).toEqual(["NORMAL"]);
      expect(elig.supportsNormal).toBe(true);
      expect(elig.supportsSpecial).toBe(false);
    });

    it("excludes order when non-invoiceable freight leaves zero netInvoiceableCents and accounts for refunded freight", () => {
      const zeroOrder = {
        id: "ord_zero_1",
        paymentState: "PAID",
        state: "ACTIVE",
        sellerType: "SELF_OPERATED",
        totalCents: 55000,
        freightCents: 5000,
        refundBudget: { refunded: 50000, freightPaid: 0 },
        taxPolicySnapshot: {
          supportedInvoiceTypes: ["NORMAL", "SPECIAL"],
          freightInvoicable: false,
        },
      };
      expect(invoiceUtils.resolveOrderInvoiceEligibility(zeroOrder, null, null).eligible).toBe(false);

      const partialFreightRefunded = {
        id: "ord_part_1",
        paymentState: "PAID",
        state: "ACTIVE",
        sellerType: "SELF_OPERATED",
        totalCents: 55000,
        freightCents: 5000,
        refundBudget: { refunded: 2000, freightPaid: 2000 },
        taxPolicySnapshot: {
          supportedInvoiceTypes: ["NORMAL"],
          freightInvoicable: false,
        },
      };
      const res = invoiceUtils.resolveOrderInvoiceEligibility(partialFreightRefunded, null, null);
      expect(res.eligible).toBe(true);
      // remainingRefundable = 55000 - 2000 = 53000; unrefundedFreight = 5000 - 2000 = 3000 => 50000
      expect(res.excludedFreightCents).toBe(3000);
      expect(res.netInvoiceableCents).toBe(50000);
    });

    it("annotates profile compatibility and isolates sheetError from page-level error in pages/invoices/index.js", async () => {
      const mp = loadMiniProgramPage("subpackages/service/pages/invoices/index.js");
      try {
        const commandCalls: Array<{ name: string; payload: unknown }> = [];
        vi.spyOn(mp.api, "all").mockImplementation(async (view: string) => {
          if (view === "invoices") return [];
          if (view === "invoiceProfiles") {
            return [
              {
                id: "prof_special",
                state: "ACTIVE",
                invoiceType: "SPECIAL",
                buyerKind: "ENTERPRISE",
                title: "专票企业抬头",
                taxId: "91330100MA2700001X",
              },
              {
                id: "prof_normal",
                state: "ACTIVE",
                invoiceType: "NORMAL",
                buyerKind: "ENTERPRISE",
                title: "普票企业抬头",
                taxId: "91330100MA2700002Y",
              },
            ];
          }
          if (view === "orders") {
            return [
              {
                id: "ord_inv_1",
                merchantId: "m_normal_only",
                sellerType: "MERCHANT",
                paymentState: "PAID",
                state: "COMPLETED",
                totalCents: 12000,
                freightCents: 2000,
                taxPolicySnapshot: {
                  supportedInvoiceTypes: ["NORMAL"],
                  freightInvoicable: false,
                  issueLeadDays: 7,
                },
              },
            ];
          }
          return [];
        });
        vi.spyOn(mp.api, "request").mockImplementation(async (url: string) => {
          if (url.startsWith("/api/shops/")) {
            return {
              id: "m_normal_only",
              shopName: "仅支持普票店铺",
              sellerType: "MERCHANT",
              taxPolicy: { supportedInvoiceTypes: [] },
            };
          }
          return {};
        });
        vi.spyOn(mp.api, "command").mockImplementation(async (name: string, payload: unknown) => {
          commandCalls.push({ name, payload });
          const err: Error & { ref?: string } = new Error("开票服务异常");
          err.ref = "INTERNAL_ERROR · req_1";
          throw err;
        });

        await mp.instance.load();
        expect(mp.instance.data.eligibleOrders).toHaveLength(1);
        expect(mp.instance.data.eligibleOrders[0].netPaidCents).toBe(10000);
        expect(mp.instance.data.eligibleOrders[0].excludedFreightText).toBe("20.00");
        expect(mp.instance.data.eligibleOrders[0].supportsNormal).toBe(true);
        expect(mp.instance.data.eligibleOrders[0].supportsSpecial).toBe(false);

        mp.instance.openOrderInvoiceSheet({
          currentTarget: { dataset: { orderId: "ord_inv_1" } },
        });
        expect(mp.instance.data.requestSheetOpen).toBe(true);
        expect(mp.instance.data.selectedProfileId).toBe("prof_normal");
        expect(mp.instance.data.sheetProfiles).toEqual([
          expect.objectContaining({ id: "prof_special", supported: false }),
          expect.objectContaining({ id: "prof_normal", supported: true }),
        ]);

        // Attempt to pick unsupported SPECIAL profile
        mp.instance.pickRequestProfile({
          currentTarget: { dataset: { id: "prof_special" } },
        });
        expect(mp.instance.data.selectedProfileId).toBe("prof_normal");
        expect(mp.instance.data.sheetError).toContain("不支持");
        expect(mp.instance.data.error).toBe("");

        // Force-check submitOrderInvoiceRequest rejects unsupported profile without touching page error
        mp.instance.setData({ selectedProfileId: "prof_special" });
        await mp.instance.submitOrderInvoiceRequest();
        expect(commandCalls).toHaveLength(0);
        expect(mp.instance.data.sheetError).toContain("不支持");
        expect(mp.instance.data.error).toBe("");

        // Switch to inline mode, invalid header sets sheetError only
        mp.instance.pickRequestProfile({
          currentTarget: { dataset: { id: "__INLINE__" } },
        });
        expect(mp.instance.data.sheetError).toBe("");
        await mp.instance.submitOrderInvoiceRequest();
        expect(mp.instance.data.sheetError).toBe("请填写发票抬头名称");
        expect(mp.instance.data.error).toBe("");
        expect(mp.instance.data.errorRef).toBe("");

        // Valid inline submission hitting backend error sets sheetError/sheetErrorRef only
        mp.instance.onRequestField({
          currentTarget: { dataset: { field: "title" } },
          detail: { value: "杭州测试采购有限公司" },
        });
        mp.instance.onRequestField({
          currentTarget: { dataset: { field: "taxId" } },
          detail: { value: "91330100MA2700001X" },
        });
        await mp.instance.submitOrderInvoiceRequest();
        expect(commandCalls).toHaveLength(1);
        expect(mp.instance.data.sheetError).toBe("开票服务异常");
        expect(mp.instance.data.sheetErrorRef).toBe("INTERNAL_ERROR · req_1");
        expect(mp.instance.data.error).toBe("");
        expect(mp.instance.data.errorRef).toBe("");
      } finally {
        mp.restore();
      }

      const wxml = fs.readFileSync(
        path.join(MP_ROOT, "subpackages/service/pages/invoices/index.wxml"),
        "utf8",
      );
      expect(wxml).toContain('wx:if="{{sheetError}}"');
      expect(wxml).toContain('wx:for="{{sheetProfiles}}"');
      expect(wxml).toContain("卖家不支持");
      expect(wxml).toContain('wx:if="{{requestOrder.supportsNormal}}"');
      expect(wxml).toContain('wx:if="{{requestOrder.supportsSpecial}}"');
    });

    it("#726: pages/invoices/index.js propagates HTTP 500 from orders fetch instead of showing fake empty list", async () => {
      const mp = loadMiniProgramPage("subpackages/service/pages/invoices/index.js");
      try {
        vi.spyOn(mp.api, "all").mockImplementation(async (view: string) => {
          if (view === "orders") {
            const err: Error & { status?: number; ref?: string } = new Error("服务繁忙，请稍后重试");
            err.status = 500;
            err.ref = "INTERNAL_ERROR · req_orders_500";
            throw err;
          }
          return [];
        });

        await mp.instance.load();
        expect(mp.instance.data.error).toBe("服务繁忙，请稍后重试");
        expect(mp.instance.data.errorRef).toBe("INTERNAL_ERROR · req_orders_500");
        expect(mp.instance.data.loaded).toBe(false);
      } finally {
        mp.restore();
      }
    });
  });

  describe("#726: pages/orders/index.js propagates HTTP 500 on negotiated freight queries", () => {
    it("surfaces error state when AWAITING_FREIGHT_CONFIRM or AWAITING_FREIGHT_QUOTE fails with 500", async () => {
      const mp = loadMiniProgramPage("pages/orders/index.js");
      try {
        mp.instance.onLoad();
        mp.instance.setData({ stateFilter: "PENDING_PAYMENT" });

        vi.spyOn(mp.api, "request").mockImplementation(async (url: string) => {
          if (url.includes("AWAITING_FREIGHT_CONFIRM")) {
            const err: Error & { status?: number; ref?: string } = new Error("服务繁忙，请稍后重试");
            err.status = 500;
            err.ref = "INTERNAL_ERROR · req_freight_confirm_500";
            throw err;
          }
          return { items: [], nextCursor: "" };
        });

        await mp.instance.load(false);
        expect(mp.instance.data.error).toBe("服务繁忙，请稍后重试");
        expect(mp.instance.data.errorRef).toBe("INTERNAL_ERROR · req_freight_confirm_500");
        expect(mp.instance.data.busy).toBe(false);
      } finally {
        mp.restore();
      }
    });
  });

  describe("#727: utils/errors.js maps all 9 high-frequency buyer error codes", () => {
    const errors = requireCjs(path.join(MP_ROOT, "utils/errors.js"));

    it("returns specific Chinese copy for all 9 newly added error codes", () => {
      const codes = [
        "INVALID_BANK_ACCOUNT",
        "INVALID_BANK_NAME",
        "INVALID_REGISTER_ADDRESS",
        "INVALID_REGISTER_PHONE",
        "BUYER_ACCOUNT_DISABLED",
        "INVALID_FREIGHT_NOTE",
        "INVALID_REFUND_AMOUNT",
        "INVOICE_NOT_ISSUED",
        "INVOICE_NOT_REQUESTED",
      ];
      for (const code of codes) {
        expect(errors.MESSAGES[code]).toBeTruthy();
        const msg = errors.message(code, 400);
        expect(msg).toBe(errors.MESSAGES[code]);
        expect(msg).not.toBe("提交内容未通过校验，请核对填写项后重试");
        const err = errors.fromResponse(400, { code, requestId: "req_test" });
        expect(err.message).toBe(errors.MESSAGES[code]);
        expect(err.ref).toBe(`${code} · req_test`);
      }
    });
  });
});
