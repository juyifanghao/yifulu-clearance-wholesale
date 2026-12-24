import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

const nodeRequire = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MP_ROOT = path.resolve(__dirname, "../../mini-program");

function loadWithGlobals(
  relPath: string,
  globals: {
    App?: (def: any) => void;
    Page?: (def: any) => void;
    Component?: (def: any) => void;
    wx?: any;
  },
) {
  const fullPath = path.join(MP_ROOT, relPath);
  const prev: Record<string, PropertyDescriptor | undefined> = {};
  for (const key of ["App", "Page", "Component", "wx"] as const) {
    if (key in globals) {
      prev[key] = Object.getOwnPropertyDescriptor(globalThis, key);
      Object.defineProperty(globalThis, key, {
        configurable: true,
        writable: true,
        value: globals[key],
      });
    }
  }
  try {
    delete nodeRequire.cache[nodeRequire.resolve(fullPath)];
    nodeRequire(fullPath);
  } finally {
    for (const key of Object.keys(prev)) {
      const desc = prev[key];
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete (globalThis as any)[key];
    }
  }
}

describe("Mini-program hardening audit regressions", () => {
  it("app.js resolves queued privacy promises with disagree when navigateTo fails", () => {
    let capturedApp: any = null;
    let privacyCb: ((resolve: (res: any) => void, info: any) => void) | null = null;
    const prevWx = Object.getOwnPropertyDescriptor(globalThis, "wx");
    Object.defineProperty(globalThis, "wx", {
      configurable: true,
      writable: true,
      value: {
        onNeedPrivacyAuthorization: (cb: any) => {
          privacyCb = cb;
        },
        navigateTo: ({ fail }: any) => {
          fail({ errMsg: "navigateTo:fail page limit exceeded" });
        },
      },
    });
    try {
      loadWithGlobals("app.js", {
        App: (def) => {
          capturedApp = def;
        },
      });
      expect(capturedApp).not.toBeNull();
      capturedApp.onLaunch();
      expect(privacyCb).not.toBeNull();
      const resolveSpy = vi.fn();
      privacyCb!(resolveSpy, { referrer: "chooseAddress" });
      expect(resolveSpy).toHaveBeenCalledTimes(1);
      expect(resolveSpy).toHaveBeenCalledWith({ event: "disagree" });
      expect(capturedApp.globalData.pendingPrivacyResolvers).toHaveLength(0);
      expect(capturedApp.globalData.privacyOpen).toBe(false);
    } finally {
      if (prevWx) Object.defineProperty(globalThis, "wx", prevWx);
      else delete (globalThis as any).wx;
    }
  });

  it("components/jf-icon renders valid offline base64 SVGs for all 23 icons without external URLs", () => {
    let compDef: any = null;
    loadWithGlobals("components/jf-icon/index.js", {
      Component: (def) => {
        compDef = def;
      },
    });
    expect(compDef).not.toBeNull();
    const srcCode = fs.readFileSync(path.join(MP_ROOT, "components/jf-icon/index.js"), "utf8");
    expect(srcCode).not.toContain("gtimg.com");

    const icons = [
      "add", "assignment", "bill", "calendar", "call", "camera", "cart", "chat-bubble",
      "check", "chevron-right", "close", "close-circle-filled", "delete", "discount",
      "location", "lock-on", "search", "secured", "service", "share", "shop", "star",
      "star-filled",
    ];
    for (const name of icons) {
      const ctx = {
        data: { name, size: "32rpx", color: "#F35B14", src: "", sizeStyle: "" },
        setData(patch: Record<string, unknown>) {
          Object.assign(this.data, patch);
        },
      };
      compDef.lifetimes.attached.call(ctx);
      expect(ctx.data.src.startsWith("data:image/svg+xml;base64,")).toBe(true);
      const decoded = Buffer.from(ctx.data.src.slice("data:image/svg+xml;base64,".length), "base64").toString("utf8");
      expect(decoded).toContain("<svg");
      expect(decoded).toContain('viewBox="0 0 24 24"');
      expect(decoded).toContain("#F35B14");
    }
  });

  it("components/custom-navbar clamps abnormal PC WeChat capsule rect bounds", () => {
    let compDef: any = null;
    loadWithGlobals("components/custom-navbar/index.js", {
      Component: (def) => {
        compDef = def;
      },
      wx: {
        getWindowInfo: () => ({ windowWidth: 375, statusBarHeight: 20 }),
        getMenuButtonBoundingClientRect: () => ({ left: 0, top: 120, height: 32 }),
      },
    });
    expect(compDef).not.toBeNull();
    const ctx = {
      data: { ...compDef.data },
      setData(patch: Record<string, unknown>) {
        Object.assign(this.data, patch);
      },
      triggerEvent: vi.fn(),
    };
    const prevWx = Object.getOwnPropertyDescriptor(globalThis, "wx");
    Object.defineProperty(globalThis, "wx", {
      configurable: true,
      writable: true,
      value: {
        getWindowInfo: () => ({ windowWidth: 375, statusBarHeight: 20 }),
        getMenuButtonBoundingClientRect: () => ({ left: 0, top: 120, height: 32 }),
      },
    });
    try {
      compDef.lifetimes.attached.call(ctx);
    } finally {
      if (prevWx) Object.defineProperty(globalThis, "wx", prevWx);
      else delete (globalThis as any).wx;
    }
    expect(ctx.data.navRightPadding).toBeLessThanOrEqual(Math.round(375 * 0.45));
    expect(ctx.data.navBarHeight).toBeLessThanOrEqual(64);
    expect(ctx.data.navBarHeight).toBeGreaterThanOrEqual(40);
  });

  it("pages/cart uses single atomic cart.batchChange for toggleGroupSelect, toggleAllSelect and clearInvalidLines", async () => {
    let pageDef: any = null;
    const api = nodeRequire(path.join(MP_ROOT, "utils/api.js"));
    const cartBadge = nodeRequire(path.join(MP_ROOT, "utils/cartBadge.js"));
    const cmdSpy = vi.spyOn(api, "command").mockResolvedValue({
      id: "cart_batch",
      version: 9,
      items: [],
      merchantGroups: [],
    });
    const badgeSpy = vi.spyOn(cartBadge, "syncCartBadge").mockImplementation(() => undefined);
    const prevWx = Object.getOwnPropertyDescriptor(globalThis, "wx");
    Object.defineProperty(globalThis, "wx", {
      configurable: true,
      writable: true,
      value: {
        showModal: ({ success }: any) => success({ confirm: true }),
        showToast: () => undefined,
        getStorageSync: () => "",
        setStorageSync: () => undefined,
        removeStorageSync: () => undefined,
      },
    });
    try {
      loadWithGlobals("pages/cart/index.js", {
        Page: (def) => {
          pageDef = def;
        },
        wx: (globalThis as any).wx,
      });
      const lines = Array.from({ length: 5 }, (_, i) => ({
        listingId: `lst_${i}`,
        quantity: 2,
        selected: false,
      }));
      const page: any = {
        ...pageDef,
        data: {
          ...pageDef.data,
          busy: false,
          cartVersion: 8,
          allChecked: false,
          groups: [{ merchantId: "m1", allSelected: false, lines }],
          invalidLines: [
            { listingId: "inv_1", quantity: 1, selected: false },
            { listingId: "inv_2", quantity: 3, selected: false },
          ],
        },
        setData(patch: Record<string, unknown>) {
          Object.assign(this.data, patch);
        },
      };

      await page.toggleGroupSelect({ currentTarget: { dataset: { merchantId: "m1" } } });
      expect(cmdSpy).toHaveBeenCalledTimes(1);
      expect(cmdSpy).toHaveBeenLastCalledWith("cart.batchChange", {
        expectedVersion: 8,
        items: lines.map((l) => ({ listingId: l.listingId, quantity: 2, selected: true })),
      });

      cmdSpy.mockClear();
      page.data.cartVersion = 9;
      page.data.allChecked = false;
      page.data.groups = [{ merchantId: "m1", allSelected: false, lines }];
      await page.toggleAllSelect();
      expect(cmdSpy).toHaveBeenCalledTimes(1);
      expect(cmdSpy.mock.calls[0][0]).toBe("cart.batchChange");

      cmdSpy.mockClear();
      page.data.cartVersion = 9;
      page.data.invalidLines = [
        { listingId: "inv_1", quantity: 1, selected: false },
        { listingId: "inv_2", quantity: 3, selected: false },
      ];
      await page.clearInvalidLines();
      await Promise.resolve();
      expect(cmdSpy).toHaveBeenCalledTimes(1);
      expect(cmdSpy).toHaveBeenLastCalledWith("cart.batchChange", {
        expectedVersion: 9,
        items: [
          { listingId: "inv_1", quantity: 0, selected: false },
          { listingId: "inv_2", quantity: 0, selected: false },
        ],
      });
    } finally {
      cmdSpy.mockRestore();
      badgeSpy.mockRestore();
      if (prevWx) Object.defineProperty(globalThis, "wx", prevWx);
      else delete (globalThis as any).wx;
    }
  });

  it("aftersales hydrateRemoteEvidence bounds concurrency to <= 3 and updates thumbs once", async () => {
    let pageDef: any = null;
    const ui = nodeRequire(path.join(MP_ROOT, "utils/ui.js"));
    let active = 0;
    let peak = 0;
    const dlSpy = vi.spyOn(ui.api, "downloadOrderMedia").mockImplementation(async (_ord: string, id: string) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;
      return `wxfile://tmp/${id}.png`;
    });
    const sessSpy = vi.spyOn(ui.api, "session").mockReturnValue({ token: "tok", userId: "u1" } as any);
    try {
      loadWithGlobals("subpackages/service/pages/aftersales/index.js", {
        Page: (def) => {
          pageDef = def;
        },
      });
      let setDataCalls = 0;
      const page: any = {
        ...pageDef,
        data: { ...pageDef.data, orderId: "ord_1", remoteEvidenceThumbs: {} },
        setData(patch: Record<string, unknown>) {
          setDataCalls += 1;
          Object.assign(this.data, patch);
        },
      };
      await page.hydrateRemoteEvidence(["e1", "e2", "e3", "e4", "e5", "e6"]);
      expect(peak).toBeLessThanOrEqual(3);
      expect(peak).toBeGreaterThanOrEqual(2);
      expect(setDataCalls).toBe(1);
      expect(Object.keys(page.data.remoteEvidenceThumbs)).toHaveLength(6);
    } finally {
      dlSpy.mockRestore();
      sessSpy.mockRestore();
    }
  });

  it("utils/format.js accountLabel extracts readable name from session/profile objects", () => {
    const { accountLabel } = nodeRequire(path.join(MP_ROOT, "utils/format.js"));
    expect(accountLabel({ login: "demo_buyer_shop", userId: "usr_12345678" })).toBe("demo_buyer_shop");
    expect(accountLabel({ userId: "usr_abcdef123456" })).toBe("买家 ABCDEF");
    expect(accountLabel({ nickname: "张采购" })).toBe("张采购");
    expect(accountLabel({})).toBe("");
    expect(accountLabel("usr_abcdef123456")).toBe("买家 ABCDEF");
  });

  it("pages/cart hydrateCartView refetches /api/cart when mutation response omits merchantGroups", async () => {
    let pageDef: any = null;
    const api = nodeRequire(path.join(MP_ROOT, "utils/api.js"));
    const cartBadge = nodeRequire(path.join(MP_ROOT, "utils/cartBadge.js"));
    const reqSpy = vi.spyOn(api, "request").mockResolvedValue({
      id: "cart_1",
      version: 10,
      items: [{ listingId: "lst_a", quantity: 2, selected: true }],
      merchantGroups: [
        {
          merchantId: "m1",
          merchantName: "自营仓",
          merchantActive: true,
          lines: [{ listingId: "lst_a", title: "测试商品", quantity: 2, selected: true, available: 10, minOrderQty: 1, purchaseStep: 1 }],
        },
      ],
    });
    const badgeSpy = vi.spyOn(cartBadge, "syncCartBadge").mockImplementation(() => undefined);
    try {
      loadWithGlobals("pages/cart/index.js", {
        Page: (def) => {
          pageDef = def;
        },
      });
      const page: any = {
        ...pageDef,
        data: { ...pageDef.data },
        setData(patch: Record<string, unknown>) {
          Object.assign(this.data, patch);
        },
      };
      // Real backend cart.batchChange / cart.change omits merchantGroups
      await page.hydrateCartView({ id: "cart_1", version: 10, items: [{ listingId: "lst_a", quantity: 2, selected: true }] });
      expect(reqSpy).toHaveBeenCalledWith("/api/cart");
      expect(page.data.groups).toHaveLength(1);
    } finally {
      reqSpy.mockRestore();
      badgeSpy.mockRestore();
    }
  });
});
