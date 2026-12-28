import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

const requireCjs = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MP_ROOT = path.resolve(__dirname, "../../mini-program");

function loadPageWithWx(
  relPath: string,
  wxOverrides: Record<string, unknown> = {},
) {
  const fullPath = path.join(MP_ROOT, relPath);
  const storage = new Map<string, unknown>();
  const navigated: string[] = [];
  const toasts: unknown[] = [];
  const modals: unknown[] = [];

  const prevPage = Object.getOwnPropertyDescriptor(globalThis, "Page");
  const prevWx = Object.getOwnPropertyDescriptor(globalThis, "wx");

  let pageDef: Record<string, any> | null = null;
  const wxMock: Record<string, unknown> = {
    getStorageSync: (k: string) => storage.get(k),
    setStorageSync: (k: string, v: unknown) => {
      storage.set(k, v);
    },
    removeStorageSync: (k: string) => {
      storage.delete(k);
    },
    navigateTo: ({ url }: { url: string }) => {
      navigated.push(url);
    },
    redirectTo: ({ url }: { url: string }) => {
      navigated.push(url);
    },
    switchTab: ({ url }: { url: string }) => {
      navigated.push(url);
    },
    setTabBarBadge: () => undefined,
    removeTabBarBadge: () => undefined,
    showToast: (opts: unknown) => {
      toasts.push(opts);
    },
    showModal: (opts: Record<string, any>) => {
      modals.push(opts);
      if (typeof opts.success === "function") {
        opts.success({ confirm: false });
      }
    },
    ...wxOverrides,
  };

  Object.defineProperty(globalThis, "Page", {
    configurable: true,
    writable: true,
    value: (def: Record<string, any>) => {
      pageDef = def;
    },
  });
  Object.defineProperty(globalThis, "wx", {
    configurable: true,
    writable: true,
    value: wxMock,
  });

  delete requireCjs.cache[fullPath];
  requireCjs(fullPath);

  if (!pageDef) {
    throw new Error(`Failed to capture Page() definition for ${relPath}`);
  }

  const instance: Record<string, any> = {
    ...pageDef,
    data: structuredClone(pageDef.data),
    setData(patch: Record<string, unknown>) {
      Object.assign(this.data, patch || {});
    },
  };

  const restore = () => {
    delete requireCjs.cache[fullPath];
    if (prevPage) {
      Object.defineProperty(globalThis, "Page", prevPage);
    } else {
      delete (globalThis as Record<string, unknown>).Page;
    }
    if (prevWx) {
      Object.defineProperty(globalThis, "wx", prevWx);
    } else {
      delete (globalThis as Record<string, unknown>).wx;
    }
  };

  return { instance, storage, navigated, toasts, modals, restore };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Batch 3: Mini-Program login, cart, orders & checkout UX polish", () => {
  describe("Login page seamless header, password de-emphasis & one-step privacy modal", () => {
    it("sets #F35B14/white navigation bar, centers .lg-logo, moves guest link above password toggle, and removes PC jargon", () => {
      const loginJson = JSON.parse(
        fs.readFileSync(
          path.join(MP_ROOT, "subpackages/service/pages/login/index.json"),
          "utf8",
        ),
      );
      expect(loginJson.navigationBarBackgroundColor).toBe("#F35B14");
      expect(loginJson.navigationBarTextStyle).toBe("white");

      const loginWxss = fs.readFileSync(
        path.join(MP_ROOT, "subpackages/service/pages/login/index.wxss"),
        "utf8",
      );
      expect(loginWxss).toMatch(/\.lg-logo\s*\{[^}]*display:\s*block;[^}]*margin:\s*0 auto;/s);

      const loginWxml = fs.readFileSync(
        path.join(MP_ROOT, "subpackages/service/pages/login/index.wxml"),
        "utf8",
      );
      const privacyIdx = loginWxml.indexOf("lg-privacy-row");
      const guestIdx = loginWxml.indexOf("lg-guest-row");
      const dividerIdx = loginWxml.indexOf("lg-divider-row");
      expect(privacyIdx).toBeGreaterThan(-1);
      expect(guestIdx).toBeGreaterThan(privacyIdx);
      expect(dividerIdx).toBeGreaterThan(guestIdx);
      expect(loginWxml).toContain("使用采购账号密码登录");
      expect(loginWxml).toContain("收起账号密码登录");
      expect(loginWxml).not.toContain("PC 账号");
      expect(loginWxml).not.toContain("PC 账密");
      expect(loginWxml).not.toContain('open-type="contact"');
    });

    it("defaults showPasswordForm to false and completes WeChat login in one step after modal confirmation", async () => {
      const api = requireCjs(path.join(MP_ROOT, "utils/api.js"));
      const reqSpy = vi
        .spyOn(api, "request")
        .mockResolvedValue({ token: "tok_b3_wx", userId: "usr_b3_wx" });
      const setSessionSpy = vi.spyOn(api, "setSession").mockImplementation(() => undefined);

      let wxLoginCalls = 0;
      let modalPayload: Record<string, any> | null = null;
      const h = loadPageWithWx("subpackages/service/pages/login/index.js", {
        showModal: (opts: Record<string, any>) => {
          modalPayload = opts;
          opts.success({ confirm: true });
        },
        login: ({ success }: { success: (res: { code: string }) => void }) => {
          wxLoginCalls += 1;
          success({ code: "wx_code_b3" });
        },
      });
      try {
        expect(h.instance.data.showPasswordForm).toBe(false);
        expect(h.instance.data.agreedPrivacy).toBe(false);

        await h.instance.onWechatLogin();

        expect(modalPayload).not.toBeNull();
        expect(modalPayload!.title).toBe("隐私保护提示");
        expect(modalPayload!.confirmText).toBe("同意并登录");
        expect(modalPayload!.cancelText).toBe("暂不同意");
        expect(modalPayload!.confirmColor).toBe("#F35B14");
        expect(h.instance.data.agreedPrivacy).toBe(true);
        expect(h.instance.data.error).toBe("");
        expect(wxLoginCalls).toBe(1);
        expect(reqSpy).toHaveBeenCalledWith("/api/auth/wechat", "POST", {
          code: "wx_code_b3",
        });
        expect(setSessionSpy).toHaveBeenCalledWith({
          token: "tok_b3_wx",
          userId: "usr_b3_wx",
        });
      } finally {
        h.restore();
      }
    });

    it("cancels WeChat login cleanly when user rejects privacy modal, and falls back gracefully when wx.showModal is unavailable", async () => {
      let wxLoginCalls = 0;
      const cancelled = loadPageWithWx("subpackages/service/pages/login/index.js", {
        showModal: (opts: Record<string, any>) => {
          opts.success({ confirm: false });
        },
        login: () => {
          wxLoginCalls += 1;
        },
      });
      try {
        await cancelled.instance.onWechatLogin();
        expect(cancelled.instance.data.agreedPrivacy).toBe(false);
        expect(wxLoginCalls).toBe(0);
      } finally {
        cancelled.restore();
      }

      const noModal = loadPageWithWx("subpackages/service/pages/login/index.js", {
        showModal: undefined,
      });
      try {
        await noModal.instance.onWechatLogin();
        expect(noModal.instance.data.agreedPrivacy).toBe(false);
        expect(noModal.instance.data.error).toContain("隐私保护指引");
        expect(noModal.toasts).toHaveLength(1);
      } finally {
        noModal.restore();
      }
    });

    it("avoids EDI trigger word 平台 in login/index.js resolveLoginSubtitle fallback", () => {
      const loginJs = fs.readFileSync(
        path.join(MP_ROOT, "subpackages/service/pages/login/index.js"),
        "utf8",
      );
      expect(loginJs).toContain("企业自营批采商城 · 含 13% 数电专票");
      expect(loginJs).not.toContain("清仓尾货平台");
    });
  });

  describe("Cart spec overflow truncation & split-checkout bottom sheet", () => {
    it("registers t-popup, adds .cart-spec-pill ellipsis rule, replaces 混批引擎, and increases bottom padding", () => {
      const cartJson = JSON.parse(
        fs.readFileSync(path.join(MP_ROOT, "pages/cart/index.json"), "utf8"),
      );
      expect(cartJson.usingComponents["t-popup"]).toBe(
        "tdesign-miniprogram/popup/popup",
      );

      const cartWxss = fs.readFileSync(
        path.join(MP_ROOT, "pages/cart/index.wxss"),
        "utf8",
      );
      expect(cartWxss).toMatch(/\.cart-page\s*\{[^}]*292rpx/s);
      expect(cartWxss).toMatch(
        /\.cart-spec-pill\s*\{[^}]*display:\s*block;[^}]*max-width:\s*100%;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/s,
      );
      expect(cartWxss).toMatch(/\.cart-item-meta\s*\{[^}]*min-width:\s*0;/s);

      const cartWxml = fs.readFileSync(
        path.join(MP_ROOT, "pages/cart/index.wxml"),
        "utf8",
      );
      expect(cartWxml).toContain('class="tag-outline cart-spec-pill"');
      expect(cartWxml).toContain("跨款混批");
      expect(cartWxml).not.toContain("混批引擎");
      expect(cartWxml).toContain("聚方官方自营 · 满额享跨款混批，支持 13% 数电专票");
      expect(cartWxml).toContain('visible="{{splitCheckoutOpen}}"');
      expect(cartWxml).toContain('bindtap="onCheckoutSingleGroup"');
      expect(cartWxml).not.toContain('open-type="contact"');
    });

    it("opens splitCheckoutOpen when 2+ merchant groups are selected and routes single group cleanly via onCheckoutSingleGroup", async () => {
      const ui = requireCjs(path.join(MP_ROOT, "utils/ui.js"));
      const routes = requireCjs(path.join(MP_ROOT, "utils/routes.js"));
      vi.spyOn(ui.api, "session").mockReturnValue({
        token: "tok_cart_b3",
        userId: "u_cart_b3",
      });
      vi.spyOn(ui.api, "request").mockResolvedValueOnce({
        id: "cart_multi",
        version: 3,
        ownerId: "u_cart_b3",
        items: [],
        merchantGroups: [
          {
            merchantId: "m_a",
            merchantName: "自营A仓",
            merchantActive: true,
            mixedProgress: [],
            selectedCount: 1,
            selectedGoodsCents: 15000,
            canCheckout: true,
            lines: [
              {
                listingId: "lst_a1",
                merchantId: "m_a",
                quantity: 3,
                selected: true,
                title: "纸箱A",
                unit: "箱",
                minOrderQty: 1,
                purchaseStep: 1,
                available: 20,
                unitPriceCents: 5000,
                lineSubtotalCents: 15000,
                statusCode: "OK",
              },
            ],
          },
          {
            merchantId: "m_b",
            merchantName: "自营B仓",
            merchantActive: true,
            mixedProgress: [],
            selectedCount: 1,
            selectedGoodsCents: 8000,
            canCheckout: false,
            lines: [
              {
                listingId: "lst_b1",
                merchantId: "m_b",
                quantity: 1,
                selected: true,
                title: "胶带B",
                unit: "卷",
                minOrderQty: 5,
                purchaseStep: 1,
                available: 30,
                unitPriceCents: 8000,
                lineSubtotalCents: 8000,
                statusCode: "BELOW_MINIMUM",
              },
            ],
          },
        ],
      });

      const h = loadPageWithWx("pages/cart/index.js");
      h.storage.set("market.session.v2", {
        token: "tok_cart_b3",
        userId: "u_cart_b3",
      });
      const origGo = ui.go;
      ui.go = (url: string) => {
        h.navigated.push(url);
      };
      try {
        await h.instance.loadCart();

        expect(h.instance.data.singleMerchantSelected).toBe(false);
        expect(h.instance.data.canSubmitCheckout).toBe(true);
        expect(h.instance.data.canOpenSplitCheckout).toBe(true);
        expect(h.instance.data.checkoutBlockedHint).toContain("分批提交");
        expect(h.instance.data.splitCheckoutGroups).toHaveLength(2);

        h.instance.goCheckout();
        expect(h.instance.data.splitCheckoutOpen).toBe(true);
        expect(h.navigated).toHaveLength(0);

        // Disabled group does not navigate
        h.instance.onCheckoutSingleGroup({
          currentTarget: { dataset: { merchantId: "m_b" } },
        });
        expect(h.navigated).toHaveLength(0);
        expect(h.instance.data.splitCheckoutOpen).toBe(true);

        // Valid group writes only its lines, closes drawer, and navigates to ROUTES.CHECKOUT
        h.instance.onCheckoutSingleGroup({
          currentTarget: { dataset: { merchantId: "m_a" } },
        });
        expect(h.instance.data.splitCheckoutOpen).toBe(false);
        expect(h.storage.get("market.checkout.fromCart")).toBe(true);
        expect(h.storage.get("market.checkout.selections")).toEqual([
          { listingId: "lst_a1", quantity: 3, quotationId: "" },
        ]);
        expect(h.navigated).toEqual([routes.ROUTES.CHECKOUT]);
      } finally {
        ui.go = origGo;
        h.restore();
      }
    });
  });

  describe("Orders button de-conflict, centered tab underline & checkout self-operated copy", () => {
    it("replaces btn-emerald with ord-btn-outline, centers .ord-tab-active::after, and removes raw quotes route string", () => {
      const ordersWxml = fs.readFileSync(
        path.join(MP_ROOT, "pages/orders/index.wxml"),
        "utf8",
      );
      expect(ordersWxml).toContain("ord-btn-outline");
      expect(ordersWxml).not.toContain("btn-emerald");
      expect(ordersWxml).toContain(
        "登录后可查看自营仓提货核销码、物流进度与 13% 数电专票",
      );
      expect(ordersWxml).not.toContain('open-type="contact"');

      const ordersWxss = fs.readFileSync(
        path.join(MP_ROOT, "pages/orders/index.wxss"),
        "utf8",
      );
      expect(ordersWxss).toMatch(
        /\.ord-tab-active::after\s*\{[^}]*width:\s*44rpx;[^}]*left:\s*50%;[^}]*right:\s*auto;[^}]*transform:\s*translateX\(-50%\);/s,
      );
      expect(ordersWxss).toMatch(/\.ord-actions-row\s+\.btn-sm\s*\{[^}]*min-height:\s*62rpx;[^}]*height:\s*62rpx;/s);
      expect(ordersWxss).toMatch(/button\.ord-btn-outline\s*\{[^}]*min-height:\s*62rpx;[^}]*height:\s*62rpx;/s);

      const ordersJs = fs.readFileSync(
        path.join(MP_ROOT, "pages/orders/index.js"),
        "utf8",
      );
      expect(ordersJs).toContain("quoteTargetUrl: routes.ROUTES.QUOTES");
      expect(ordersJs).not.toContain('quoteTargetUrl: "/pages/quotes/index"');
    });

    it("polishes checkout copy to self-operated customer service wording", () => {
      const checkoutWxml = fs.readFileSync(
        path.join(MP_ROOT, "subpackages/trade/pages/checkout/index.wxml"),
        "utf8",
      );
      expect(checkoutWxml).toContain("联系自营客服");
      expect(checkoutWxml).not.toContain("联系商家");
      expect(checkoutWxml).toContain("自营仓直发 · 含13%专票");
      expect(checkoutWxml).not.toContain('open-type="contact"');

      const checkoutJs = fs.readFileSync(
        path.join(MP_ROOT, "subpackages/trade/pages/checkout/index.js"),
        "utf8",
      );
      expect(checkoutJs).toContain("待自营仓核定运费");
      expect(checkoutJs).not.toContain("待商家核定运费");
    });
  });
});
