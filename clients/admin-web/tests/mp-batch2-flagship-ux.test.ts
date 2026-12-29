import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

const requireCjs = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MP_ROOT = path.resolve(__dirname, "../../mini-program");

function loadMpModule(
  relPath: string,
  kind: "Page" | "Component",
): { def: Record<string, any>; restore: () => void } {
  const fullPath = requireCjs.resolve(path.join(MP_ROOT, relPath));
  let captured: Record<string, any> | null = null;
  const g = globalThis as Record<string, unknown>;
  const prevDescriptor = Object.getOwnPropertyDescriptor(g, kind);
  Object.defineProperty(g, kind, {
    configurable: true,
    writable: true,
    value: (def: Record<string, any>) => {
      captured = def;
    },
  });
  try {
    delete requireCjs.cache[fullPath];
    requireCjs(fullPath);
  } finally {
    if (prevDescriptor) Object.defineProperty(g, kind, prevDescriptor);
    else delete g[kind];
  }
  if (!captured) {
    throw new Error(`Failed to capture ${kind} definition for ${relPath}`);
  }
  return {
    def: captured,
    restore: () => {
      delete requireCjs.cache[fullPath];
    },
  };
}

describe("Batch 2 mini-program flagship home, product card & detail UX", () => {
  it("routes.js KINGKONG_CATEGORIES has 10 valid slots, replaces DIGITAL with GENERAL PNG icon, and avoids generic '设备' hijack", () => {
    const routes = requireCjs(path.join(MP_ROOT, "utils/routes.js"));
    const slots: Array<{ code: string; name: string; icon: string; keywords: string[] }> =
      routes.KINGKONG_CATEGORIES;

    expect(slots).toHaveLength(10);
    expect(slots.at(-1)?.code).toBe("ALL");
    expect(slots.some((s) => s.code === "DIGITAL")).toBe(false);

    const expectedCodes = [
      "OFFICE",
      "CLEAN",
      "GENERAL",
      "APPLIANCE",
      "PACKAGING",
      "LOGISTICS",
      "FURNITURE",
      "HARDWARE",
      "SAFETY",
      "ALL",
    ];
    expect(slots.map((s) => s.code)).toEqual(expectedCodes);

    const generalSlot = slots.find((s) => s.code === "GENERAL");
    expect(generalSlot).toBeDefined();
    expect(generalSlot?.name).toBe("家居百货");
    expect(generalSlot?.icon).toBe("/assets/flagship/kk-general.png");

    // Zero generic "设备" hijack keyword across all slots
    for (const slot of slots) {
      expect(slot.keywords).not.toContain("设备");
      expect(slot.icon).toMatch(/^\/assets\/flagship\/.+\.png$/);
      const diskPath = path.join(MP_ROOT, slot.icon.slice(1));
      expect(fs.existsSync(diskPath)).toBe(true);
    }

    // kk-general.png must be a valid PNG <= 8KB with exact same dimensions as kk-office.png
    const generalPath = path.join(MP_ROOT, "assets/flagship/kk-general.png");
    const officePath = path.join(MP_ROOT, "assets/flagship/kk-office.png");
    const generalBuf = fs.readFileSync(generalPath);
    const officeBuf = fs.readFileSync(officePath);
    expect(generalBuf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(generalBuf.length).toBeLessThanOrEqual(8192);
    expect(generalBuf.readUInt32BE(16)).toBe(officeBuf.readUInt32BE(16));
    expect(generalBuf.readUInt32BE(20)).toBe(officeBuf.readUInt32BE(20));

    // Updated FALLBACK_PRODUCT_RULES for 箱包/服饰/工装, 展示/货架, 百货/四件套
    for (const sample of [
      "商务拉杆登机箱",
      "企业工装服饰定制",
      "展厅陈列展示架",
      "全棉舒适四件套家居百货",
    ]) {
      const img = routes.resolveFallbackProductImage({ title: sample }, "WHOLESALE");
      expect(img).toMatch(/^\/assets\/flagship\/prod-.+\.png$/);
      expect(fs.existsSync(path.join(MP_ROOT, img.slice(1)))).toBe(true);
    }
  });

  it("home page removes fake camera icon, excludes open-type=contact, uses self-operated defaults, distinct banner images & upgraded hero styles", () => {
    const homeWxml = fs.readFileSync(path.join(MP_ROOT, "pages/home/index.wxml"), "utf8");
    const homeWxss = fs.readFileSync(path.join(MP_ROOT, "pages/home/index.wxss"), "utf8");

    expect(homeWxml).not.toContain('name="camera"');
    expect(homeWxml).not.toContain('open-type="contact"');
    expect(homeWxml).toContain('subtitle="官方自营 · 批采直供 · 13%专票"');
    expect(homeWxml).not.toContain("自营仓发/自提");
    expect(homeWxml).not.toContain('class="search-sku-btn"');

    expect(homeWxss).not.toContain("skewX(");
    expect(homeWxss).toMatch(/\.hero-swiper\s*\{[\s\S]*?height:\s*284rpx;/);
    expect(homeWxss).toMatch(/\.hero-banner-card\s*\{[\s\S]*?height:\s*284rpx;/);
    expect(homeWxss).toMatch(
      /\.hero-theme-cl\s*\{[\s\S]*?linear-gradient\(125deg,\s*#1E1B4B\s+0%,\s*#312E81\s+58%,\s*#4338CA\s+100%\)/,
    );

    const { def, restore } = loadMpModule("pages/home/index.js", "Page");
    try {
      expect(def.data.factorySellerEnabled).toBe(false);
      expect(def.data.homeWholesalePill).toBe("自营严选·阶梯价");
      expect(def.data.hotKeywords).toEqual([
        "A4打印纸",
        "电热水壶",
        "抽纸",
        "封箱胶带",
        "登机箱",
        "四件套",
        "工学椅",
        "手推车",
      ]);

      // Default banners distinguish clearance vs wholesale fallback image
      const clBanner = def.data.banners.find((b: any) => b.theme === "clearance");
      const wsBanner = def.data.banners.find((b: any) => b.theme === "wholesale");
      expect(clBanner?.image).toBe("/assets/flagship/hero-clearance.png");
      expect(wsBanner?.image).toBe("/assets/flagship/channel-wholesale.png");
      expect(clBanner?.image).not.toBe(wsBanner?.image);

      // Default kingkong list excludes DIGITAL and includes GENERAL
      expect(def.data.kingkongList).toHaveLength(10);
      expect(def.data.kingkongList.some((k: any) => k.code === "DIGITAL")).toBe(false);
      expect(def.data.kingkongList.some((k: any) => k.code === "GENERAL")).toBe(true);
    } finally {
      restore();
    }
  });

  it("category/index.js preserves all 12 active self-operated categories with backend codes & Chinese names without EQUIPMENT->DIGITAL hijacking", () => {
    const { def, restore } = loadMpModule("pages/category/index.js", "Page");
    try {
      const codes = def.data.categories.map((c: any) => c.canonicalCode);
      expect(codes).toEqual([
        "ALL",
        "OFFICE",
        "CLEAN",
        "GENERAL",
        "APPLIANCE",
        "APPAREL",
        "PACKAGING",
        "LOGISTICS",
        "FURNITURE",
        "HARDWARE",
        "SAFETY",
        "DISPLAY",
        "EQUIPMENT",
      ]);
      expect(codes).not.toContain("DIGITAL");
    } finally {
      restore();
    }
  });

  it("jf-product-card embeds seller-badge, handles soldOut & multi-SKU 选规格 via open event, and uses 336rpx 1:1 grid thumb", () => {
    const cardJson = JSON.parse(
      fs.readFileSync(path.join(MP_ROOT, "components/jf-product-card/index.json"), "utf8"),
    );
    const cardWxml = fs.readFileSync(
      path.join(MP_ROOT, "components/jf-product-card/index.wxml"),
      "utf8",
    );
    const cardWxss = fs.readFileSync(
      path.join(MP_ROOT, "components/jf-product-card/index.wxss"),
      "utf8",
    );

    expect(cardJson.usingComponents["seller-badge"]).toBe("/components/seller-badge/index");
    expect(cardWxml).toContain('<seller-badge wx:if="{{item.sellerType}}"');
    expect(cardWxml).toContain("item.soldOut");
    expect(cardWxml).toContain("已售罄");
    expect(cardWxml).toContain("选规格");
    expect(cardWxml).toContain('catchtap="onTapOpen"');
    expect(cardWxml).not.toContain('open-type="contact"');

    expect(cardWxss).toMatch(/\.jfpc-grid-thumb\s*\{[\s\S]*?height:\s*336rpx;/);
    expect(cardWxss).toMatch(/\.jfpc-grid-title\s*\{[\s\S]*?min-height:\s*72rpx;/);
    expect(cardWxss).toMatch(
      /\.jfpc-tag\s*\{[\s\S]*?max-width:\s*176rpx;[\s\S]*?text-overflow:\s*ellipsis;/,
    );

    // Runtime check: onTapOpen dispatches "open" (not "add")
    const { def: cardDef, restore: restoreCard } = loadMpModule(
      "components/jf-product-card/index.js",
      "Component",
    );
    try {
      const triggerEvent = vi.fn();
      const ctx = {
        properties: { item: { id: "lst_multi_1", multiSpec: true } },
        triggerEvent,
        ...cardDef.methods,
      };
      ctx.onTapOpen();
      expect(triggerEvent).toHaveBeenCalledTimes(1);
      expect(triggerEvent).toHaveBeenCalledWith("open", {
        id: "lst_multi_1",
        item: { id: "lst_multi_1", multiSpec: true },
      });
    } finally {
      restoreCard();
    }

    // seller-badge labels
    const { def: badgeDef, restore: restoreBadge } = loadMpModule(
      "components/seller-badge/index.js",
      "Component",
    );
    try {
      const state: Record<string, any> = {};
      const badgeCtx = {
        setData(patch: Record<string, any>) {
          Object.assign(state, patch);
        },
      };
      badgeDef.observers.source.call(badgeCtx, { sellerType: "SELF_OPERATED" });
      expect(state).toEqual({ label: "自营", tone: "self" });
      badgeDef.observers.source.call(badgeCtx, { sellerType: "MERCHANT" });
      expect(state).toEqual({ label: "精选直供", tone: "merchant" });
    } finally {
      restoreBadge();
    }
  });

  it("detail, clearance & shop pages render the self-operated guarantee card, visual polish & self-operated wording with zero open-type=contact", () => {
    const detailWxml = fs.readFileSync(
      path.join(MP_ROOT, "subpackages/catalog/pages/detail/index.wxml"),
      "utf8",
    );
    const detailWxss = fs.readFileSync(
      path.join(MP_ROOT, "subpackages/catalog/pages/detail/index.wxss"),
      "utf8",
    );
    const clearanceWxml = fs.readFileSync(
      path.join(MP_ROOT, "subpackages/catalog/pages/clearance/index.wxml"),
      "utf8",
    );
    const shopJs = fs.readFileSync(
      path.join(MP_ROOT, "subpackages/catalog/pages/shop/index.js"),
      "utf8",
    );

    expect(detailWxml).toContain("聚方自营 · 采购与开票履约保障");
    expect(detailWxml).toContain("13% 数电专票直开");
    expect(detailWxml).toContain("阶梯批采与零买拿样");
    expect(detailWxml).toContain("自营仓配与免运费自提");
    expect(detailWxml).toContain("实拍溯源与售后保障");
    expect(detailWxml).not.toContain('open-type="contact"');
    expect(detailWxml).not.toContain("联系商家");
    expect(detailWxml).not.toContain("详询商家");

    expect(detailWxss).toMatch(
      /\.ws-price-banner\s*\{[\s\S]*?linear-gradient\(135deg,\s*#D91E18\s+0%,\s*#DF4309\s+100%\)/,
    );
    expect(detailWxss).toMatch(/\.banner-pill\s*\{[\s\S]*?rgba\(15,\s*23,\s*42,\s*0\.22\)/);
    expect(detailWxss).toMatch(
      /\.detail-bottom-bar\s*\{[\s\S]*?padding-top:\s*14rpx;[\s\S]*?padding-bottom:\s*calc\(14rpx \+ env\(safe-area-inset-bottom\)\);/,
    );
    expect(detailWxss).toMatch(
      /\.detail-page\s*\{[\s\S]*?padding-bottom:\s*calc\(200rpx \+ env\(safe-area-inset-bottom\)\);/,
    );
    expect(detailWxss).toMatch(
      /\.hotspot-tip\s*\{[\s\S]*?padding:\s*6rpx 18rpx;[\s\S]*?border-radius:\s*999rpx;/,
    );

    expect(clearanceWxml).toContain("官方自营 · 支持13%专票");
    expect(clearanceWxml).not.toContain('open-type="contact"');

    expect(shopJs).not.toContain("联系商家");
    expect(shopJs).not.toContain("详询商家");
    expect(shopJs).toContain("联系自营客服");
    expect(shopJs).toContain("详询自营客服");
  });

  it("markMultiSpecItems marks shared merchantId+spuId WHOLESALE catalog items without siblingSkus as multiSpec:true and keeps unique/clearance items multiSpec:false", () => {
    const routes = requireCjs(path.join(MP_ROOT, "utils/routes.js"));
    const realFeedPayload = [
      { id: "lst_ws_a1", scene: "WHOLESALE", merchantId: "m_self", spuId: "spu_paper_a4" },
      { id: "lst_ws_a2", scene: "WHOLESALE", merchantId: "m_self", spuId: "spu_paper_a4" },
      { id: "lst_ws_unique", scene: "WHOLESALE", merchantId: "m_self", spuId: "spu_chair_01" },
      { id: "lst_ws_no_spu_1", scene: "WHOLESALE", merchantId: "m_self", spuId: "" },
      { id: "lst_ws_no_spu_2", scene: "WHOLESALE", merchantId: "m_self" },
      { id: "lst_cl_1", scene: "CLEARANCE", isClearance: true, merchantId: "m_self", spuId: "spu_cl_1" },
      { id: "lst_cl_2", scene: "CLEARANCE", isClearance: true, merchantId: "m_self", spuId: "spu_cl_1" },
    ];

    const marked = routes.markMultiSpecItems(realFeedPayload);
    const byId = Object.fromEntries(marked.map((x: any) => [x.id, x]));

    expect(byId.lst_ws_a1.multiSpec).toBe(true);
    expect(byId.lst_ws_a2.multiSpec).toBe(true);
    expect(byId.lst_ws_unique.multiSpec).toBe(false);
    expect(byId.lst_ws_no_spu_1.multiSpec).toBe(false);
    expect(byId.lst_ws_no_spu_2.multiSpec).toBe(false);
    expect(byId.lst_cl_1.multiSpec).toBe(false);
    expect(byId.lst_cl_2.multiSpec).toBe(false);

    // WXML uses XML-valid wx:else="" instead of valueless wx:else
    const cardWxml = fs.readFileSync(
      path.join(MP_ROOT, "components/jf-product-card/index.wxml"),
      "utf8",
    );
    expect(cardWxml).not.toMatch(/wx:else(?!=)/);
    expect(cardWxml).toContain('wx:else=""');
  });

  it("category refreshCategoriesAndCatalog preserves 11th/12th flagship sidebar categories (e.g. EQUIPMENT) when portalHome caps at 10 items and backfills names", async () => {
    const api = requireCjs(path.join(MP_ROOT, "utils/api.js"));
    const origPortalHome = api.portalHome;
    const origRequest = api.request;
    const { def, restore } = loadMpModule("pages/category/index.js", "Page");
    const tenKingkong = [
      { code: "OFFICE", name: "办公文具", listingCount: 3 },
      { code: "CLEAN", name: "个护家清", listingCount: 2 },
      { code: "GENERAL", name: "家居百货", listingCount: 2 },
      { code: "APPLIANCE", name: "家用电器", listingCount: 1 },
      { code: "APPAREL", name: "箱包服饰", listingCount: 1 },
      { code: "PACKAGING", name: "包装耗材", listingCount: 1 },
      { code: "LOGISTICS", name: "仓储物流", listingCount: 1 },
      { code: "FURNITURE", name: "商用家具", listingCount: 1 },
      { code: "HARDWARE", name: "五金工具", listingCount: 1 },
      { code: "SAFETY", name: "劳保防护", listingCount: 1 },
    ];
    try {
      api.portalHome = async () => ({ kingkongCategories: tenKingkong });
      api.request = async () => ({
        items: [
          { id: "eq_1", scene: "WHOLESALE", merchantId: "m1", spuId: "spu_eq", availability: "AVAILABLE", available: 5, priceCents: 1000 },
          { id: "eq_2", scene: "WHOLESALE", merchantId: "m1", spuId: "spu_eq", availability: "AVAILABLE", available: 5, priceCents: 1200 },
        ],
        nextCursor: "",
      });

      const page: Record<string, any> = {
        ...def,
        data: JSON.parse(JSON.stringify(def.data)),
        setData(patch: Record<string, any>) {
          Object.assign(this.data, patch);
        },
      };
      page.setData({
        activeCategoryCode: "EQUIPMENT",
        activeCategoryName: "商用设备",
        activeSideScrollId: "cat_side_EQUIPMENT",
      });

      await page.refreshCategoriesAndCatalog();

      expect(page.data.activeCategoryCode).toBe("EQUIPMENT");
      expect(page.data.activeCategoryName).toBe("商用设备");
      expect(page.data.activeSideScrollId).toBe("cat_side_EQUIPMENT");
      expect(page.data.names.EQUIPMENT).toBe("商用设备");
      expect(page.data.names.DISPLAY).toBe("展示陈列");
      expect(page.data.items.map((x: any) => x.multiSpec)).toEqual([true, true]);
    } finally {
      api.portalHome = origPortalHome;
      api.request = origRequest;
      restore();
    }
  });
});
