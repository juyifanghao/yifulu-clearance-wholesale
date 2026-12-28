import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

const requireCjs = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MP_ROOT = path.resolve(__dirname, "../../mini-program");

function loadMiniProgramPage(
  relPagePath: string,
  extraWx: Record<string, unknown> = {},
) {
  const fullPagePath = path.join(MP_ROOT, relPagePath);
  const apiPath = path.join(MP_ROOT, "utils/api.js");
  const uiPath = path.join(MP_ROOT, "utils/ui.js");

  const storage = new Map<string, unknown>([
    ["market.session.v2", { token: "tok_batch1", userId: "u_batch1" }],
    ["market.cart.badge", 0],
  ]);

  let pageConfig: Record<string, any> | null = null;
  const toasts: Array<{ title: string; icon?: string }> = [];
  const switchTabCalls: string[] = [];
  const navigateCalls: string[] = [];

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
    navigateTo: (opts: { url: string }) => {
      navigateCalls.push(opts.url);
    },
    redirectTo: () => undefined,
    switchTab: (opts: { url: string }) => {
      switchTabCalls.push(opts.url);
    },
    setTabBarBadge: () => undefined,
    removeTabBarBadge: () => undefined,
    stopPullDownRefresh: () => undefined,
    showToast: (opts: { title: string; icon?: string }) => {
      toasts.push(opts);
    },
    ...extraWx,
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

  return { instance, ui, api, toasts, switchTabCalls, navigateCalls, restore };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Mini-Program Batch-1 compliance & service fixes", () => {
  it("mine/index.wxml removes paid getPhoneNumber & broken emptyBrowseUrl navigator, and routes tab pages via wx.switchTab", () => {
    const mineWxml = fs.readFileSync(
      path.join(MP_ROOT, "pages/mine/index.wxml"),
      "utf8",
    );
    const mineWxss = fs.readFileSync(
      path.join(MP_ROOT, "pages/mine/index.wxss"),
      "utf8",
    );
    const privacyWxml = fs.readFileSync(
      path.join(MP_ROOT, "subpackages/service/pages/privacy/index.wxml"),
      "utf8",
    );

    expect(mineWxml).not.toContain('open-type="getPhoneNumber"');
    expect(mineWxml).not.toContain('open-type="contact"');
    expect(mineWxml).not.toMatch(/<navigator[^>]*emptyBrowseUrl/);
    expect(mineWxml).toContain('data-url="{{emptyBrowseUrl}}"');
    expect(mineWxml).toContain('bindtap="onNavService"');
    expect(mineWxml).toContain("管理收货地址与联系电话");
    expect(mineWxml).toContain("采购账号与密码设置");
    expect(mineWxml).toContain("采购登录账号");

    expect(mineWxss).toContain("padding: 24rpx 28rpx 46rpx;");
    expect(mineWxss).toContain("margin: -24rpx 24rpx 0;");
    expect(mineWxss).toContain("min-height: 60rpx;");

    expect(privacyWxml).not.toContain("一键授权绑定微信手机号");
    expect(privacyWxml).toContain("绝不强制收集或用于营销骚扰");

    const mp = loadMiniProgramPage("pages/mine/index.js");
    try {
      mp.instance.onNavService({
        currentTarget: { dataset: { url: "/pages/category/index", auth: "0" } },
      });
      expect(mp.switchTabCalls).toEqual(["/pages/category/index"]);
      expect(mp.navigateCalls).toEqual([]);
    } finally {
      mp.restore();
    }
  });

  it("aftersales/index.wxml binds returnCarrier & returnTrackingNo so return submission sends edited values", async () => {
    const aftersalesWxml = fs.readFileSync(
      path.join(MP_ROOT, "subpackages/service/pages/aftersales/index.wxml"),
      "utf8",
    );
    expect(aftersalesWxml).toContain('data-field="returnCarrier"');
    expect(aftersalesWxml).toContain('data-field="returnTrackingNo"');
    expect(aftersalesWxml).not.toContain('data-field="carrier"');
    expect(aftersalesWxml).not.toContain('data-field="trackingNo"');

    const mp = loadMiniProgramPage("subpackages/service/pages/aftersales/index.js");
    try {
      const cmdSpy = vi.spyOn(mp.api, "command").mockResolvedValue({ ok: true });
      vi.spyOn(mp.instance, "loadCases").mockResolvedValue(undefined);

      mp.instance.onOpenReturnModal({
        currentTarget: { dataset: { id: "as_ret_1" } },
      });
      mp.instance.onFormInput({
        currentTarget: { dataset: { field: "returnCarrier" } },
        detail: { value: "德邦快递" },
      });
      mp.instance.onFormInput({
        currentTarget: { dataset: { field: "returnTrackingNo" } },
        detail: { value: "DB99887766" },
      });
      await mp.instance.onSubmitReturn();

      expect(cmdSpy).toHaveBeenCalledWith("aftersales.return", {
        afterSalesId: "as_ret_1",
        carrier: "德邦快递",
        trackingNo: "DB99887766",
      });
    } finally {
      mp.restore();
    }
  });

  it("invoices/index.js loadAll() hydrates requestOrder & sheetProfiles, onImportWechatTitle opens profile sheet, and WXML renders SPECIAL fields", async () => {
    const invoicesWxml = fs.readFileSync(
      path.join(MP_ROOT, "subpackages/service/pages/invoices/index.wxml"),
      "utf8",
    );
    const inlineIdx = invoicesWxml.indexOf("requestProfileId === '__INLINE__'");
    expect(inlineIdx).toBeGreaterThan(-1);
    const inlineSection = invoicesWxml.slice(inlineIdx);
    expect(inlineSection).toContain("requestForm.invoiceType === 'SPECIAL'");
    expect(inlineSection).toContain('data-field="bankName"');
    expect(inlineSection).toContain('data-field="bankAccount"');
    expect(inlineSection).toContain('data-field="registerAddress"');
    expect(inlineSection).toContain('data-field="registerPhone"');

    const mp = loadMiniProgramPage("subpackages/service/pages/invoices/index.js", {
      chooseInvoiceTitle: (opts: { success: (res: Record<string, string>) => void }) => {
        opts.success({
          type: "0",
          title: "聚方精密制造有限公司",
          taxNumber: "91330100MA2700001X",
          bankName: "工商银行杭州分行",
          bankAccount: "1202021109900123456",
          companyAddress: "浙江省杭州市滨江区江南大道100号",
          telephone: "0571-88990011",
        });
      },
    });

    try {
      vi.spyOn(mp.api, "queryPage").mockImplementation(async (url: string) => {
        if (url.includes("orderId=ord_inv_ctx_1")) {
          return { items: [] };
        }
        return { items: [], nextCursor: "" };
      });
      vi.spyOn(mp.api, "all").mockImplementation(async (view: string) => {
        if (view === "invoiceProfiles") {
          return [
            {
              id: "prof_normal_1",
              invoiceType: "NORMAL",
              buyerKind: "ENTERPRISE",
              title: "测试普票抬头",
              taxId: "91330100MA2700002Y",
            },
            {
              id: "prof_special_1",
              invoiceType: "SPECIAL",
              buyerKind: "ENTERPRISE",
              title: "测试专票抬头",
              taxId: "91330100MA2700003Z",
            },
          ];
        }
        return [];
      });
      vi.spyOn(mp.api, "request").mockImplementation(async (url: string) => {
        if (url === "/api/resources/orders/ord_inv_ctx_1") {
          return {
            id: "ord_inv_ctx_1",
            state: "COMPLETED",
            paymentState: "PAID",
            sellerType: "MERCHANT",
            goodsCents: 20000,
            freightCents: 0,
            totalCents: 20000,
            taxPolicySnapshot: {
              priceTaxInclusive: true,
              supportedInvoiceTypes: ["NORMAL"],
              freightInvoicable: false,
              issueLeadDays: 7,
            },
          };
        }
        return null;
      });

      mp.instance.onLoad({ orderId: "ord_inv_ctx_1" });
      await mp.instance.loadAll();

      expect(mp.instance.data.requestSheetOpen).toBe(true);
      expect(mp.instance.data.requestOrder).toMatchObject({
        id: "ord_inv_ctx_1",
        supportsNormal: true,
        supportsSpecial: false,
      });
      expect(mp.instance.data.sheetProfiles).toEqual([
        expect.objectContaining({
          id: "prof_normal_1",
          supported: true,
          compatible: true,
          incompatibleLabel: "",
        }),
        expect.objectContaining({
          id: "prof_special_1",
          supported: false,
          compatible: false,
          incompatibleLabel: "卖家不支持",
        }),
      ]);
      expect(mp.instance.data.requestProfileId).toBe("prof_normal_1");

      // WeChat invoice title import opens the profile drawer immediately
      mp.instance.setData({ editingProfileId: "prof_old", formError: "旧错误" });
      mp.instance.onImportWechatTitle();
      expect(mp.instance.data.profileSheetOpen).toBe(true);
      expect(mp.instance.data.editingProfileId).toBe("");
      expect(mp.instance.data.formError).toBe("");
      expect(mp.instance.data.form.title).toBe("聚方精密制造有限公司");
      expect(mp.instance.data.form.taxId).toBe("91330100MA2700001X");
    } finally {
      mp.restore();
    }
  });

  it("uses 库存整备设备 for USED_EQUIPMENT, aligns DISPUTED wording, and keeps sitemap.json aligned with app.json", () => {
    const format = requireCjs(path.join(MP_ROOT, "utils/format.js"));
    const afterSalesView = requireCjs(path.join(MP_ROOT, "utils/afterSalesView.js"));
    const shareCard = requireCjs(path.join(MP_ROOT, "utils/shareCard.js"));
    expect(format.label("condition", "USED_EQUIPMENT")).toBe("库存整备设备");
    expect(format.state("DISPUTED")).toBe("客服复核中");
    expect(
      afterSalesView.decorateCase({
        id: "as_disp_1",
        orderId: "ord_disp_1",
        state: "DISPUTED",
      }).decisionLabel,
    ).toBe("复核说明");
    expect(shareCard.CONDITION_LABELS.USED_EQUIPMENT).toBe("库存整备设备");

    const appJson = JSON.parse(
      fs.readFileSync(path.join(MP_ROOT, "app.json"), "utf8"),
    ) as {
      pages: string[];
      subpackages: Array<{ root: string; pages: string[] }>;
    };
    const validPages = new Set<string>(appJson.pages);
    for (const sub of appJson.subpackages) {
      for (const p of sub.pages) {
        validPages.add(`${sub.root}/${p}`);
      }
    }

    const sitemap = JSON.parse(
      fs.readFileSync(path.join(MP_ROOT, "sitemap.json"), "utf8"),
    ) as { rules: Array<{ action: string; page: string }> };

    const allowRules = sitemap.rules.filter((r) => r.action === "allow");
    expect(allowRules.length).toBeGreaterThan(0);
    for (const rule of allowRules) {
      expect(validPages.has(rule.page)).toBe(true);
    }
    expect(sitemap.rules.at(-1)).toEqual({ action: "disallow", page: "*" });
  });

  it("invoices/index.js selects compatible saved profile even when loadOrderContext resolves before loadProfiles, and keeps explicit __INLINE__ sticky", async () => {
    const mp = loadMiniProgramPage("subpackages/service/pages/invoices/index.js");
    try {
      let resolveProfiles!: (value: unknown[]) => void;
      const delayedProfiles = new Promise<unknown[]>((resolve) => {
        resolveProfiles = resolve;
      });

      vi.spyOn(mp.api, "queryPage").mockImplementation(async (url: string) => {
        if (url.includes("orderId=ord_race_1")) {
          return { items: [] };
        }
        return { items: [], nextCursor: "" };
      });
      vi.spyOn(mp.api, "all").mockImplementation(async (view: string) => {
        if (view === "invoiceProfiles") {
          return delayedProfiles;
        }
        return [];
      });
      vi.spyOn(mp.api, "request").mockImplementation(async (url: string) => {
        if (url === "/api/resources/orders/ord_race_1") {
          return {
            id: "ord_race_1",
            state: "COMPLETED",
            paymentState: "PAID",
            sellerType: "MERCHANT",
            goodsCents: 20000,
            freightCents: 0,
            totalCents: 20000,
            taxPolicySnapshot: {
              priceTaxInclusive: true,
              supportedInvoiceTypes: ["NORMAL"],
              freightInvoicable: false,
              issueLeadDays: 7,
            },
          };
        }
        return null;
      });

      mp.instance.onLoad({ orderId: "ord_race_1" });
      const loadAllPromise = mp.instance.loadAll();

      // Let loadOrderContext finish before invoiceProfiles resolves
      await new Promise((r) => setTimeout(r, 10));
      expect(mp.instance.data.requestOrder).toBeTruthy();
      expect(mp.instance.data.requestProfileId).toBe("__INLINE__");
      expect(mp.instance.data.manualInlineSelected).toBe(false);

      resolveProfiles([
        {
          id: "prof_special_only",
          invoiceType: "SPECIAL",
          buyerKind: "ENTERPRISE",
          title: "专票抬头",
          taxId: "91330100MA2700009X",
        },
        {
          id: "prof_normal_late",
          invoiceType: "NORMAL",
          buyerKind: "ENTERPRISE",
          title: "普票抬头",
          taxId: "91330100MA2700008Y",
        },
      ]);
      await loadAllPromise;

      expect(mp.instance.data.requestProfileId).toBe("prof_normal_late");
      expect(mp.instance.data.selectedProfileId).toBe("prof_normal_late");

      // Explicit user selection of __INLINE__ remains sticky across subsequent loadProfiles
      mp.instance.onSelectRequestProfile({ currentTarget: { dataset: { id: "__INLINE__" } } });
      expect(mp.instance.data.manualInlineSelected).toBe(true);
      await mp.instance.loadProfiles();
      expect(mp.instance.data.requestProfileId).toBe("__INLINE__");

      // Selecting a saved profile resets manualInlineSelected
      mp.instance.onSelectRequestProfile({
        currentTarget: { dataset: { id: "prof_normal_late" } },
      });
      expect(mp.instance.data.manualInlineSelected).toBe(false);
    } finally {
      mp.restore();
    }
  });

  it("invoices/index.{js,wxml} surfaces drawer errors without double-rendering, refreshes eligibility banner after submit, prevents onImportWechatTitle leaks, and stops onShow re-pop", async () => {
    const invoicesWxml = fs.readFileSync(
      path.join(MP_ROOT, "subpackages/service/pages/invoices/index.wxml"),
      "utf8",
    );
    expect(invoicesWxml).toContain('<view wx:if="{{sheetError}}" class="inv-inline-err">{{sheetError}}</view>');
    expect(invoicesWxml).toContain('<view wx:elif="{{requestError}}" class="inv-inline-err">{{requestError}}</view>');

    const mp = loadMiniProgramPage("subpackages/service/pages/invoices/index.js", {
      chooseInvoiceTitle: (opts: { success: (res: Record<string, string>) => void }) => {
        opts.success({
          type: "0",
          title: "新导入企业",
          taxNumber: "91330100MA2700011X",
          bankName: "",
          bankAccount: "",
          companyAddress: "",
          telephone: "",
        });
      },
    });

    try {
      let existingInvoice: Record<string, unknown> | null = null;
      let shouldFailCommand = true;

      vi.spyOn(mp.api, "queryPage").mockImplementation(async (url: string) => {
        if (url.includes("orderId=ord_ctx_2")) {
          return { items: existingInvoice ? [existingInvoice] : [] };
        }
        return { items: existingInvoice ? [existingInvoice] : [], nextCursor: "" };
      });
      vi.spyOn(mp.api, "all").mockImplementation(async (view: string) => {
        if (view === "invoiceProfiles") {
          return [
            {
              id: "prof_ok_1",
              invoiceType: "NORMAL",
              buyerKind: "ENTERPRISE",
              title: "正常普票抬头",
              taxId: "91330100MA2700012Y",
            },
          ];
        }
        return [];
      });
      vi.spyOn(mp.api, "request").mockImplementation(async (url: string) => {
        if (url === "/api/resources/orders/ord_ctx_2") {
          return {
            id: "ord_ctx_2",
            state: "COMPLETED",
            paymentState: "PAID",
            sellerType: "SELF_OPERATED",
            goodsCents: 30000,
            freightCents: 0,
            totalCents: 30000,
            taxPolicySnapshot: {
              priceTaxInclusive: true,
              supportedInvoiceTypes: ["NORMAL", "SPECIAL"],
              freightInvoicable: false,
              issueLeadDays: 7,
            },
          };
        }
        return null;
      });
      vi.spyOn(mp.api, "command").mockImplementation(async (name: string) => {
        if (name === "invoice.request") {
          if (shouldFailCommand) {
            const err: Error & { ref?: string } = new Error("开票服务暂不可用");
            err.ref = "INV_ERR_500";
            throw err;
          }
          existingInvoice = {
            id: "inv_created_1",
            orderId: "ord_ctx_2",
            state: "REQUESTED",
            invoiceType: "NORMAL",
            amountCents: 30000,
            title: "正常普票抬头",
          };
        }
        return {};
      });

      mp.instance.onLoad({ orderId: "ord_ctx_2" });
      await mp.instance.loadAll();
      expect(mp.instance.data.requestSheetOpen).toBe(true);
      expect(mp.instance.data.eligibility.eligible).toBe(true);

      // Dismiss request sheet, then trigger onShow -> loadAll -> loadOrderContext; sheet must NOT re-pop
      mp.instance.onCloseRequestSheet();
      expect(mp.instance.data.requestSheetOpen).toBe(false);
      await mp.instance.loadAll();
      expect(mp.instance.data.requestSheetOpen).toBe(false);

      // WeChat title import must reset previous profile form fields like email and invoiceType: SPECIAL
      mp.instance.setData({
        form: {
          invoiceType: "SPECIAL",
          buyerKind: "ENTERPRISE",
          title: "旧专票抬头",
          taxId: "91330100MA2700099Z",
          email: "leaked@example.com",
          bankName: "旧银行",
          bankAccount: "62220000",
          registerAddress: "旧地址",
          registerPhone: "0571-0000",
        },
      });
      mp.instance.onImportWechatTitle();
      expect(mp.instance.data.profileSheetOpen).toBe(true);
      expect(mp.instance.data.form.invoiceType).toBe("NORMAL");
      expect(mp.instance.data.form.email).toBe("");
      expect(mp.instance.data.form.title).toBe("新导入企业");
      mp.instance.onCloseProfileSheet();

      // Re-open request sheet manually, fail submission -> error stays inside drawer, page error stays empty
      mp.instance.onOpenRequestSheet();
      expect(mp.instance.data.requestSheetOpen).toBe(true);
      await mp.instance.onSubmitInvoiceRequest();
      expect(mp.instance.data.requestSheetOpen).toBe(true);
      expect(mp.instance.data.sheetError).toBe("开票服务暂不可用");
      expect(mp.instance.data.requestError).toBe("开票服务暂不可用");
      expect(mp.instance.data.error).toBe("");

      // Succeed submission -> clears errors, closes drawer, refreshes order context so eligibility banner hides
      shouldFailCommand = false;
      await mp.instance.onSubmitInvoiceRequest();
      expect(mp.instance.data.requestSheetOpen).toBe(false);
      expect(mp.instance.data.sheetError).toBe("");
      expect(mp.instance.data.requestError).toBe("");
      expect(mp.instance.data.eligibility.eligible).toBe(false);
      expect(mp.instance.data.requestOrder).toBeNull();

      // Guard onOpenRequestSheet when order is no longer eligible
      mp.instance.onOpenRequestSheet();
      expect(mp.instance.data.requestSheetOpen).toBe(false);
    } finally {
      mp.restore();
    }
  });
});
