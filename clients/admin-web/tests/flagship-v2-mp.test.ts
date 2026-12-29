import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

const requireCjs = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MP_ROOT = path.resolve(__dirname, "../../mini-program");

function loadWxsModule(relPath: string): Record<string, (...args: any[]) => any> {
  const fullPath = path.join(MP_ROOT, relPath);
  const code = fs.readFileSync(fullPath, "utf8");
  const sandbox = { module: { exports: {} as Record<string, (...args: any[]) => any> }, exports: {} };
  vm.runInNewContext(code, sandbox, { filename: fullPath });
  return sandbox.module.exports;
}

describe("Flagship v2 Mini-Program core modules", () => {
  it("utils/routes.js maps all 12 legacy paths without losing query strings", () => {
    const routes = requireCjs(path.join(MP_ROOT, "utils/routes.js"));
    const legacyCases: Array<[string, string]> = [
      ["/pages/detail/index?id=lst_1&from=share", "/subpackages/catalog/pages/detail/index?id=lst_1&from=share"],
      ["/pages/clearance/index?sort=PRICE_ASC", "/subpackages/catalog/pages/clearance/index?sort=PRICE_ASC"],
      ["/pages/wholesale/index?category=OFFICE", "/pages/category/index?category=OFFICE"],
      ["/pages/shop/index?merchantId=mer_88", "/subpackages/catalog/pages/shop/index?merchantId=mer_88"],
      ["/pages/checkout/index?fromCart=1", "/subpackages/trade/pages/checkout/index?fromCart=1"],
      ["/pages/order/index?id=ord_99", "/subpackages/trade/pages/order/index?id=ord_99"],
      ["/pages/aftersales/index?orderId=ord_99", "/subpackages/service/pages/aftersales/index?orderId=ord_99"],
      ["/pages/invoices/index?tab=profiles", "/subpackages/service/pages/invoices/index?tab=profiles"],
      ["/pages/quotes/index?tab=appointments", "/subpackages/service/pages/quotes/index?tab=appointments"],
      ["/pages/account/index?ref=nav", "/pages/mine/index?ref=nav"],
      ["/pages/login/index?redirect=%2Fpages%2Fmine%2Findex", "/subpackages/service/pages/login/index?redirect=%2Fpages%2Fmine%2Findex"],
      ["/pages/privacy/index?pending=1", "/subpackages/service/pages/privacy/index?pending=1"],
    ];
    expect(Object.keys(routes.LEGACY_ROUTE_MAP)).toHaveLength(12);
    for (const [oldUrl, expected] of legacyCases) {
      expect(routes.normalizeRoute(oldUrl)).toBe(expected);
    }

    // Tab intent bus consumes once
    routes.setTabIntent("/pages/category/index", { categoryCode: "OFFICE", scene: "WHOLESALE" });
    expect(routes.consumeTabIntent("/pages/category/index")).toEqual({
      categoryCode: "OFFICE",
      scene: "WHOLESALE",
    });
    expect(routes.consumeTabIntent("/pages/category/index")).toBeNull();

    // 10-grid kingkong config
    expect(routes.KINGKONG_CATEGORIES).toHaveLength(10);
    expect(routes.KINGKONG_CATEGORIES.at(-1).code).toBe("ALL");

    // Fallback image resolution (must use WeChat .wxapkg-whitelisted .png/.jpg, never local .webp)
    expect(routes.resolveFallbackProductImage({ title: "五层瓦楞打包纸箱" }, "WHOLESALE")).toBe(
      "/assets/flagship/prod-box.png",
    );
    expect(routes.resolveFallbackProductImage({ title: "未知工业资产" }, "CLEARANCE")).toBe(
      "/assets/flagship/prod-rack.png",
    );

    // Every kingkong icon & local asset under assets/ must exist on disk and never use .webp (stripped by wxapkg uploader)
    for (const slot of routes.KINGKONG_CATEGORIES) {
      expect(slot.icon).toMatch(/^\/assets\/flagship\/.+\.png$/);
      expect(fs.existsSync(path.join(MP_ROOT, slot.icon.slice(1)))).toBe(true);
    }
    const flagshipFiles = fs.readdirSync(path.join(MP_ROOT, "assets/flagship"));
    expect(flagshipFiles.filter((f) => f.endsWith(".webp"))).toEqual([]);

    // Official brand-cube.png must be a valid high-DPI PNG (>= 192x192 IHDR)
    const brandLogoBuf = fs.readFileSync(path.join(MP_ROOT, "assets/flagship/brand-cube.png"));
    expect(brandLogoBuf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(brandLogoBuf.readUInt32BE(16)).toBeGreaterThanOrEqual(192);
    expect(brandLogoBuf.readUInt32BE(20)).toBeGreaterThanOrEqual(192);

    // Web favicon & brand-logo parity (no stale cloud SVG favicon or text fallback in headers)
    const webRoot = path.resolve(__dirname, "..");
    const webIndexHtml = fs.readFileSync(path.join(webRoot, "index.html"), "utf8");
    expect(webIndexHtml).toContain('./favicon.png?v=');
    expect(webIndexHtml).not.toContain("data:image/svg+xml");

    const webLogoBuf = fs.readFileSync(path.join(webRoot, "public/brand-logo.png"));
    expect(webLogoBuf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(webLogoBuf.readUInt32BE(16)).toBeGreaterThanOrEqual(192);
    const webFavBuf = fs.readFileSync(path.join(webRoot, "public/favicon.png"));
    expect(webFavBuf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(webFavBuf.readUInt32BE(16)).toBe(64);
  });

  it("wxs/pricing.wxs computes tier match, integer-cents total, next-tier savings and cap state", () => {
    const pricing = loadWxsModule("wxs/pricing.wxs");
    const tiers = [
      { threshold: 5, unitPriceCents: 1000 },
      { threshold: 20, unitPriceCents: 850 },
      { threshold: 50, unitPriceCents: 720 },
    ];

    expect(pricing.matchTierIndex(tiers, 5)).toBe(0);
    expect(pricing.matchTierIndex(tiers, 19)).toBe(0);
    expect(pricing.matchTierIndex(tiers, 20)).toBe(1);
    expect(pricing.matchTierIndex(tiers, 80)).toBe(2);

    const mid = pricing.calcTierSummary(tiers, 15, 1000, "箱");
    expect(mid.unitPriceCents).toBe(1000);
    expect(mid.totalCents).toBe(15000);
    expect(mid.totalText).toBe("150.00");
    expect(mid.isMaxTier).toBe(false);
    expect(mid.nextNeedQty).toBe(5);
    expect(mid.nextUnitPriceText).toBe("8.50");
    expect(mid.nextSaveText).toBe("30.00");

    const top = pricing.calcTierSummary(tiers, 60, 1000, "箱");
    expect(top.isMaxTier).toBe(true);
    expect(top.unitPriceCents).toBe(720);
    expect(top.totalCents).toBe(43200);
    expect(top.savedCents).toBe(16800);
    expect(top.savedText).toBe("168.00");
  });

  it("wxs/bargain.wxs computes discount text and savings cents without fabricated probability metrics", () => {
    const bargain = loadWxsModule("wxs/bargain.wxs");

    const ultraLow = bargain.calcBidMetrics(100000, 10000);
    expect(ultraLow.probPct).toBeUndefined();
    expect(ultraLow.probLevel).toBeUndefined();
    expect(ultraLow.savedCents).toBe(90000);
    expect(ultraLow.discountText).toBe("1.0折");

    const high = bargain.calcBidMetrics(100000, 96000);
    expect(high.probPct).toBeUndefined();
    expect(high.probLevel).toBeUndefined();
    expect(high.savedCents).toBe(4000);
    expect(high.discountText).toBe("9.6折");

    const overList = bargain.calcBidMetrics(100000, 120000);
    expect(overList.savedCents).toBe(0);
    expect(overList.discountText).toBe("原价");
    expect(overList.probPct).toBeUndefined();
  });

  it("utils/detailModel.js validates flaw hotspot bounds without fabrication, asset allocation conservation and mobile phone", () => {
    const detailModel = requireCjs(path.join(MP_ROOT, "utils/detailModel.js"));

    // Zero fabrication when empty
    const emptyFlaw = detailModel.normalizeFlawHotspots({}, {});
    expect(emptyFlaw.hasHotspots).toBe(false);
    expect(emptyFlaw.hotspots).toEqual([]);

    // Valid hotspot bounds clamped within 0..100 (invalid coords filtered or clamped)
    const flaw = detailModel.normalizeFlawHotspots(
      {
        flawHotspots: [
          { id: "h1", xPct: 35, yPct: 48, part: "机身左侧", grade: "MINOR", note: "轻微划痕" },
          { id: "h2", xPct: 120, yPct: -10, part: "边框", grade: "MAJOR", note: "越界坐标" },
        ],
      },
      {},
    );
    expect(flaw.hotspots.length).toBeGreaterThanOrEqual(1);
    for (const h of flaw.hotspots) {
      expect(h.xPct).toBeGreaterThanOrEqual(0);
      expect(h.xPct).toBeLessThanOrEqual(100);
      expect(h.yPct).toBeGreaterThanOrEqual(0);
      expect(h.yPct).toBeLessThanOrEqual(100);
    }

    // Asset allocation total price conservation
    const conserved = detailModel.buildAssetAllocationView(
      [
        { name: "冷柜A", quantity: 1, unit: "台", allocatedPriceCents: 60000 },
        { name: "冷柜B", quantity: 1, unit: "台", allocatedPriceCents: 40000 },
      ],
      100000,
    );
    expect(conserved.conserved).toBe(true);
    expect(conserved.totalAllocatedText).toBe("1000.00");

    const mismatched = detailModel.buildAssetAllocationView(
      [
        { name: "冷柜A", quantity: 1, unit: "台", allocatedPriceCents: 60000 },
        { name: "冷柜B", quantity: 1, unit: "台", allocatedPriceCents: 30000 },
      ],
      100000,
    );
    expect(mismatched.conserved).toBe(false);

    // 11-digit mobile phone validation
    expect(detailModel.isValidMobilePhone("13800138000")).toBe(true);
    expect(detailModel.isValidMobilePhone("12345")).toBe(false);
    expect(detailModel.isValidMobilePhone("0571-88880011")).toBe(false);
  });

  it("utils/cartBadge.js sets CART_TAB_INDEX === 2", () => {
    const cartBadge = requireCjs(path.join(MP_ROOT, "utils/cartBadge.js"));
    expect(cartBadge.CART_TAB_INDEX).toBe(2);
  });

  it("subpackages/trade/pages/approval/index.js posts to /api/buyer/approval-sheet and renders tax-conserved summary", async () => {
    const apiPath = requireCjs.resolve(path.join(MP_ROOT, "utils/api.js"));
    const pagePath = requireCjs.resolve(
      path.join(MP_ROOT, "subpackages/trade/pages/approval/index.js"),
    );
    const api = requireCjs(apiPath);
    const origApprovalSheet = api.approvalSheet;
    const origSession = api.session;

    const apiJsSource = fs.readFileSync(apiPath, "utf8");
    expect(apiJsSource).toContain('request("/api/buyer/approval-sheet", "POST", payload)');

    let capturedDef: Record<string, any> | null = null;
    const g = globalThis as Record<string, unknown>;
    const prevPage = g.Page;
    g.Page = (def: Record<string, any>) => {
      capturedDef = def;
    };

    try {
      const sheetSpy = vi.spyOn(api, "approvalSheet").mockResolvedValue({
        sheetNo: "AP-20261224-01",
        supplierLegalName: "聚方自营商贸有限公司",
        deliveryMethod: "SHIP",
        goodsCents: 113000,
        discountCents: 0,
        freightCents: 0,
        payableCents: 113000,
        taxRatePercent: 13,
        exTaxCents: 100000,
        taxCents: 13000,
        lines: [
          {
            listingId: "off_1",
            title: "A4复印纸",
            quantity: 10,
            unit: "箱",
            unitPriceCents: 11300,
            lineGoodsCents: 113000,
            lineSavedCents: 0,
          },
        ],
        copySummaryText: "含税总额 ¥1130.00",
      });
      api.session = () => ({ token: "tok_ap_1", userId: "usr_ap_1" });

      delete requireCjs.cache[pagePath];
      requireCjs(pagePath);
      expect(capturedDef).not.toBeNull();
      const page: Record<string, any> = {
        ...capturedDef,
        data: structuredClone(capturedDef!.data),
        setData(patch: Record<string, unknown>) {
          Object.assign(this.data, patch);
        },
      };

      page.setData({ selections: [{ listingId: "off_1", quantity: 10 }] });
      await page.loadSheet();

      expect(sheetSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          selections: [{ listingId: "off_1", quantity: 10 }],
          deliveryMethod: "SHIP",
        }),
      );
      expect(page.data.sheet.sheetNo).toBe("AP-20261224-01");
      expect(page.data.sheet.payableCents).toBe(113000);
      expect(page.data.sheet.exTaxText).toBe("1000.00");
      expect(page.data.sheet.taxText).toBe("130.00");
      expect(100000 + 13000).toBe(page.data.sheet.payableCents);
    } finally {
      api.approvalSheet = origApprovalSheet;
      api.session = origSession;
      delete requireCjs.cache[pagePath];
      if (prevPage === undefined) delete g.Page;
      else g.Page = prevPage;
    }
  });

  it("subpackages/service/pages/invoices/index.js enforces 13% VAT net split identity exTaxCents + taxCents === netCents", async () => {
    const pagePath = requireCjs.resolve(
      path.join(MP_ROOT, "subpackages/service/pages/invoices/index.js"),
    );
    const apiPath = requireCjs.resolve(path.join(MP_ROOT, "utils/api.js"));
    const api = requireCjs(apiPath);
    const origRequest = api.request;

    let capturedDef: Record<string, any> | null = null;
    const g = globalThis as Record<string, unknown>;
    const prevPage = g.Page;
    g.Page = (def: Record<string, any>) => {
      capturedDef = def;
    };

    try {
      api.request = async () => null;
      delete requireCjs.cache[pagePath];
      requireCjs(pagePath);
      const page: Record<string, any> = {
        ...capturedDef,
        data: structuredClone(capturedDef!.data),
        setData(patch: Record<string, unknown>) {
          Object.assign(this.data, patch);
        },
      };

      const amounts = [0, 1, 99, 100, 113, 12345, 99999, 100001, 2500000];
      for (const netCents of amounts) {
        page.setData({
          invoices: [{ id: "inv_" + netCents, orderId: "", invoiceType: "SPECIAL", amountCents: netCents }],
        });
        await page.onOpenPreview({ currentTarget: { dataset: { id: "inv_" + netCents } } });
        const preview = page.data.preview;
        expect(preview.netCents).toBe(netCents);
        expect(preview.exTaxCents + preview.taxCents).toBe(netCents);
        expect(preview.exTaxCents).toBe(Math.round((netCents * 100) / 113));
      }
    } finally {
      api.request = origRequest;
      delete requireCjs.cache[pagePath];
      if (prevPage === undefined) delete g.Page;
      else g.Page = prevPage;
    }
  });
});
