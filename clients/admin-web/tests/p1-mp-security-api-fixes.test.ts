import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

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
  "utils/capabilities.js",
  "utils/ui.js",
  "pages/account/frequentCart.js",
  "pages/account/index.js",
].map((rel) => path.join(MP_ROOT, rel));

function purgeMpCache(): void {
  for (const mod of MP_MODULES) {
    delete requireCjs.cache[mod];
  }
}

interface WxRequestCall {
  url: string;
  method?: string;
  data?: unknown;
  header?: Record<string, string>;
  success?: (res: { statusCode: number; data: unknown }) => void;
  fail?: (err: { errMsg: string }) => void;
}

function createRealApiHarness(
  onRequest: (opts: WxRequestCall) => void,
  initialStorage?: Array<[string, unknown]>,
) {
  const storage = new Map<string, unknown>(initialStorage ?? []);
  const toasts: Array<{ title?: string; icon?: string }> = [];
  const navigations: string[] = [];
  let capturedPageDef: Record<string, any> | null = null;

  const originalWx = (globalThis as Record<string, unknown>).wx;
  const originalPage = (globalThis as Record<string, unknown>).Page;

  (globalThis as Record<string, unknown>).Page = (def: Record<string, any>) => {
    capturedPageDef = def;
  };
  (globalThis as Record<string, unknown>).wx = {
    getStorageSync: (key: string) => (storage.has(key) ? storage.get(key) : ""),
    setStorageSync: (key: string, val: unknown) => {
      storage.set(key, val);
    },
    removeStorageSync: (key: string) => {
      storage.delete(key);
    },
    showToast: (opts: { title?: string; icon?: string }) => {
      toasts.push(opts);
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
    setTabBarBadge: () => undefined,
    removeTabBarBadge: () => undefined,
    request: (opts: WxRequestCall) => {
      onRequest(opts);
    },
  };

  purgeMpCache();
  const config = requireCjs(path.join(MP_ROOT, "config.js")) as {
    apiBase: string;
  };
  const originalApiBase = config.apiBase;
  config.apiBase = "https://mock.yifulu.test";

  const api = requireCjs(path.join(MP_ROOT, "utils/api.js"));
  requireCjs(path.join(MP_ROOT, "pages/account/index.js"));
  if (!capturedPageDef) {
    throw new Error("Account Page definition was not captured");
  }
  const page: Record<string, any> = {
    ...capturedPageDef,
    data: structuredClone(capturedPageDef.data),
    setData(patch: Record<string, unknown>) {
      Object.assign(this.data, patch);
    },
  };

  function restore() {
    config.apiBase = originalApiBase;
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

  return { storage, toasts, navigations, api, page, restore };
}

afterEach(() => {
  purgeMpCache();
});

describe("P1-2 Mini-Program security & api.js 401 session preservation fixes", () => {
  it("preserves session, pending tx recovery handle, checkout drafts, and search history on 401 INVALID_CREDENTIALS, while clearing them on 401 UNAUTHORIZED", async () => {
    let nextStatus = 401;
    let nextCode = "INVALID_CREDENTIALS";

    const seededStorage: Array<[string, unknown]> = [
      ["market.session.v2", { userId: "usr_mp_keep_1", token: "tok_keep_1" }],
      [
        "market.pending.v2.usr_mp_keep_1",
        {
          userId: "usr_mp_keep_1",
          command: "order.place",
          key: "idem_pending_1",
          createdAt: 1700000000000,
        },
      ],
      [
        "market.checkout.selections",
        [{ listingId: "lst_keep_1", quantity: 3 }],
      ],
      ["market.checkout.fromCart", true],
      ["market.checkout.contact", { receiver: "李采购" }],
      ["market.checkout.contact.usr_mp_keep_1", { receiver: "李采购" }],
      ["market.search.history", ["瓦楞纸箱"]],
      ["market.search.history.guest", ["托盘"]],
    ];

    const harness = createRealApiHarness((opts) => {
      opts.success?.({
        statusCode: nextStatus,
        data: { code: nextCode, requestId: "req_401_test" },
      });
    }, seededStorage);

    try {
      // 1) 401 INVALID_CREDENTIALS via real utils/api.js must NOT call clearSession()
      await expect(
        harness.api.request("/api/auth/change-password", "POST", {
          currentPassword: "WrongCurrentPass12!",
          newPassword: "NewStrongPass99!",
        }),
      ).rejects.toMatchObject({
        code: "INVALID_CREDENTIALS",
        status: 401,
        loginRequired: false,
      });

      expect(harness.api.session()).toEqual({
        userId: "usr_mp_keep_1",
        token: "tok_keep_1",
      });
      expect(harness.storage.get("market.session.v2")).toEqual({
        userId: "usr_mp_keep_1",
        token: "tok_keep_1",
      });
      expect(harness.storage.get("market.pending.v2.usr_mp_keep_1")).toEqual({
        userId: "usr_mp_keep_1",
        command: "order.place",
        key: "idem_pending_1",
        createdAt: 1700000000000,
      });
      expect(harness.storage.get("market.checkout.selections")).toEqual([
        { listingId: "lst_keep_1", quantity: 3 },
      ]);
      expect(harness.storage.get("market.search.history")).toEqual(["瓦楞纸箱"]);

      // 2) Full pages/account submitChangePassword against real api.js preserves session & recovery handle without band-aid hack
      harness.page.setData({
        current: harness.api.session(),
        currentPassword: "WrongCurrentPass12!",
        newPassword: "NewStrongPass99!",
        confirmPassword: "NewStrongPass99!",
      });
      await harness.page.submitChangePassword();
      expect(harness.page.data.securityError).toContain("当前登录密码不正确");
      expect(harness.api.session()).toEqual({
        userId: "usr_mp_keep_1",
        token: "tok_keep_1",
      });
      expect(
        harness.storage.get("market.pending.v2.usr_mp_keep_1"),
      ).toBeDefined();
      expect(harness.storage.get("market.checkout.selections")).toEqual([
        { listingId: "lst_keep_1", quantity: 3 },
      ]);

      // 3) Real 401 UNAUTHORIZED (expired token) STILL calls clearSession() cleanly
      nextCode = "UNAUTHORIZED";
      await expect(harness.api.request("/api/me")).rejects.toMatchObject({
        code: "UNAUTHORIZED",
        status: 401,
        loginRequired: true,
      });

      expect(harness.api.session()).toBeNull();
      expect(harness.storage.has("market.session.v2")).toBe(false);
      expect(harness.storage.has("market.pending.v2.usr_mp_keep_1")).toBe(
        false,
      );
      expect(harness.storage.has("market.checkout.selections")).toBe(false);
      expect(harness.storage.has("market.checkout.fromCart")).toBe(false);
      expect(harness.storage.has("market.search.history")).toBe(false);
      expect(harness.storage.has("market.search.history.guest")).toBe(false);
    } finally {
      harness.restore();
    }
  });

  it("openSecurityModal surfaces securityLoadError on 500 without rendering form, supports retry, and closes modal + sets LOGIN_REQUIRED on 401", async () => {
    let meMode: "500" | "200_WX" | "401" = "500";
    const harness = createRealApiHarness(
      (opts) => {
        if (opts.url.endsWith("/api/me")) {
          if (meMode === "500") {
            opts.success?.({
              statusCode: 500,
              data: { code: "INTERNAL_ERROR", requestId: "req_me_500" },
            });
            return;
          }
          if (meMode === "401") {
            opts.success?.({
              statusCode: 401,
              data: { code: "UNAUTHORIZED", requestId: "req_me_401" },
            });
            return;
          }
          opts.success?.({
            statusCode: 200,
            data: { data: { id: "usr_me_1", login: "wx_buyer_001" } },
          });
          return;
        }
        opts.success?.({ statusCode: 200, data: { data: {} } });
      },
      [["market.session.v2", { userId: "usr_me_1", token: "tok_me_1" }]],
    );

    try {
      // Verify WXML renders securityLoadError + retry button before form block, with zero inline styles
      const accountWxml = fs.readFileSync(
        path.join(MP_ROOT, "pages/account/index.wxml"),
        "utf8",
      );
      expect(accountWxml).not.toMatch(/\sstyle\s*=/);
      expect(accountWxml).toContain('wx:elif="{{securityLoadError}}"');
      expect(accountWxml).toContain("重新加载");
      expect(accountWxml).toContain('bindtap="openSecurityModal"');
      const loadErrIdx = accountWxml.indexOf('wx:elif="{{securityLoadError}}"');
      const formElseIdx = accountWxml.indexOf('<block wx:else="">', loadErrIdx);
      expect(loadErrIdx).toBeGreaterThan(-1);
      expect(formElseIdx).toBeGreaterThan(loadErrIdx);

      // 1) /api/me 500 -> sets securityLoadError, stops loading, does NOT trigger LOGIN_REQUIRED
      harness.page.setData({ current: harness.api.session() });
      await harness.page.openSecurityModal();
      expect(harness.page.data.securityModalOpen).toBe(true);
      expect(harness.page.data.securityLoading).toBe(false);
      expect(harness.page.data.securityLoadError).toBeTruthy();
      expect(harness.page.data.authState).toBe("");

      // 2) Retry openSecurityModal when /api/me recovers -> clears securityLoadError and detects wx_* unbound account
      meMode = "200_WX";
      await harness.page.openSecurityModal();
      expect(harness.page.data.securityModalOpen).toBe(true);
      expect(harness.page.data.securityLoading).toBe(false);
      expect(harness.page.data.securityLoadError).toBe("");
      expect(harness.page.data.isWechatUnbound).toBe(true);
      expect(harness.page.data.accountLogin).toBe("wx_buyer_001");

      // 3) /api/me 401 -> closes security modal and sets authState = "LOGIN_REQUIRED"
      meMode = "401";
      await harness.page.openSecurityModal();
      expect(harness.page.data.securityModalOpen).toBe(false);
      expect(harness.page.data.securityLoading).toBe(false);
      expect(harness.page.data.securityLoadError).toBe("");
      expect(harness.page.data.authState).toBe("LOGIN_REQUIRED");
      expect(harness.page.data.current).toBeNull();
    } finally {
      harness.restore();
    }
  });
});
