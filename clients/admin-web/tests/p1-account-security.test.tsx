import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { resolveAccessContext } from "../src/domain/accessControl";
import {
  RUNTIME_HEALTH_QUERY_KEY,
  createAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { AuthFormCore } from "../src/pages/buyer/AuthFormCore";
import { PermissionsPage } from "../src/pages/management/PermissionsPage";
import { BuyerCenterView } from "../src/pages/storefront/BuyerCenterView";
import { StorefrontApp } from "../src/pages/storefront/StorefrontApp";
import { BuyerSecurityModal } from "../src/pages/storefront/buyer-center/BuyerSecurityModal";
import { DEFAULT_STOREFRONT_CAPABILITIES } from "../src/pages/storefront/storefrontTypes";
import { StorefrontAuthModal } from "../src/pages/storefront/modals/StorefrontAuthModal";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import { api } from "../src/services/api";
import {
  applySession,
  clearSession,
  getAuthToken,
} from "../src/services/apiCore";
import { httpClient } from "../src/services/httpClient";
import { readActiveSessionToken } from "../src/services/sessionGuard";
import type { HealthStatus, LiveUser } from "../src/types";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

const LIVE_HEALTH: HealthStatus = {
  status: "ok",
  liveMode: true,
  pcStorefrontEnabled: true,
} as HealthStatus;

const TEST_BUYER_USER: LiveUser = {
  id: "usr_p1b_buyer",
  login: "buyer_p1b_01",
  platformRoles: [],
  permissions: [],
  merchants: [],
  suppliers: [],
};

const PLATFORM_ADMIN_USER: LiveUser = {
  id: "usr_p1b_admin",
  login: "platform_admin",
  platformRoles: ["ADMIN"],
  permissions: [
    "platform.merchant.review",
    "platform.clearance.review",
    "platform.wholesale.review",
    "platform.catalog.manage",
    "platform.order.read",
    "platform.aftersales.decide",
    "platform.payment.verify",
    "platform.reconciliation.read",
    "platform.role.manage",
    "platform.audit.read",
  ],
  merchants: [],
  suppliers: [],
};

function ensureDomObservers() {
  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
  }
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
}

function makeHealthQueryClient() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  client.setQueryData(RUNTIME_HEALTH_QUERY_KEY, LIVE_HEALTH);
  return client;
}

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function withMiniProgramAccountPage(
  runner: (ctx: {
    page: Record<string, any>;
    ui: {
      api: Record<string, any>;
      refreshCartBadge: () => void;
      clearSearchHistory: () => void;
      go: (url: string) => void;
    };
    storage: Map<string, unknown>;
    toasts: Array<{ title?: string; icon?: string }>;
  }) => Promise<void>,
): Promise<void> {
  const mpRoot = path.resolve(__dirname, "../../mini-program");
  const accountPagePath = path.join(mpRoot, "pages/account/index.js");
  const uiPath = path.join(mpRoot, "utils/ui.js");

  const prevPageDesc = Object.getOwnPropertyDescriptor(globalThis, "Page");
  const prevWxDesc = Object.getOwnPropertyDescriptor(globalThis, "wx");

  const storage = new Map<string, unknown>();
  const toasts: Array<{ title?: string; icon?: string }> = [];

  let capturedPageDef: Record<string, any> | null = null;
  Object.defineProperty(globalThis, "wx", {
    configurable: true,
    writable: true,
    value: {
      getStorageSync: (k: string) => storage.get(k) ?? "",
      setStorageSync: (k: string, v: unknown) => {
        storage.set(k, v);
      },
      removeStorageSync: (k: string) => {
        storage.delete(k);
      },
      showToast: (opts: { title?: string; icon?: string }) => {
        toasts.push(opts);
      },
    },
  });
  Object.defineProperty(globalThis, "Page", {
    configurable: true,
    writable: true,
    value: (def: Record<string, any>) => {
      capturedPageDef = def;
    },
  });

  const ui = nodeRequire(uiPath) as {
    api: Record<string, any>;
    refreshCartBadge: () => void;
    clearSearchHistory: () => void;
    go: (url: string) => void;
  };
  const origRequest = ui.api.request;
  const origSession = ui.api.session;
  const origSetSession = ui.api.setSession;
  const origClearSession = ui.api.clearSession;
  const origRefreshCartBadge = ui.refreshCartBadge;
  const origGo = ui.go;

  return (async () => {
    try {
      delete nodeRequire.cache[nodeRequire.resolve(accountPagePath)];
      nodeRequire(accountPagePath);
      expect(capturedPageDef).not.toBeNull();
      const page: Record<string, any> = {
        ...capturedPageDef,
        data: { ...capturedPageDef?.data },
        setData(patch: Record<string, unknown>) {
          Object.assign(this.data, patch);
        },
      };
      await runner({ page, ui, storage, toasts });
    } finally {
      ui.api.request = origRequest;
      ui.api.session = origSession;
      ui.api.setSession = origSetSession;
      ui.api.clearSession = origClearSession;
      ui.refreshCartBadge = origRefreshCartBadge;
      ui.go = origGo;
      if (prevPageDesc) {
        Object.defineProperty(globalThis, "Page", prevPageDesc);
      } else {
        delete (globalThis as Record<string, unknown>).Page;
      }
      if (prevWxDesc) {
        Object.defineProperty(globalThis, "wx", prevWxDesc);
      } else {
        delete (globalThis as Record<string, unknown>).wx;
      }
    }
  })();
}

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  clearSession();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("P1-B: StorefrontAuthModal unified >= 12 char + >= 2 class password policy", () => {
  it("blocks <12 char passwords and single-class 12-char passwords before calling register API", async () => {
    const registerSpy = vi
      .spyOn(storefrontApi, "register")
      .mockResolvedValue({} as never);
    vi.spyOn(storefrontApi, "me").mockResolvedValue(TEST_BUYER_USER);

    const qc = makeHealthQueryClient();
    const onLoggedIn = vi.fn();
    render(
      <QueryClientProvider client={qc}>
        <StorefrontAuthModal
          open
          initialMode="register"
          onClose={vi.fn()}
          onLoggedIn={onLoggedIn}
        />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText("账号名"), {
      target: { value: "buyer_p1b_reg" },
    });

    // 1. 11-char mixed password rejected (unified to >=12)
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: "Abc9!xyz123" },
    });
    fireEvent.change(screen.getByLabelText("确认登录密码"), {
      target: { value: "Abc9!xyz123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即免费注册" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("12 位");
    });
    expect(registerSpy).not.toHaveBeenCalled();

    // 2. 12-char single-class letters rejected
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: "abcdefghmnpq" },
    });
    fireEvent.change(screen.getByLabelText("确认登录密码"), {
      target: { value: "abcdefghmnpq" },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即免费注册" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("两种组合");
    });
    expect(registerSpy).not.toHaveBeenCalled();

    // 3. Valid >=12 char & >=2 classes submits cleanly
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: "BuyerStrong9!x" },
    });
    fireEvent.change(screen.getByLabelText("确认登录密码"), {
      target: { value: "BuyerStrong9!x" },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即免费注册" }));

    await waitFor(() => {
      expect(registerSpy).toHaveBeenCalledWith(
        "buyer_p1b_reg",
        "BuyerStrong9!x",
      );
    });
    expect(onLoggedIn).toHaveBeenCalledWith(TEST_BUYER_USER, true);
  });

  it("AuthFormCore rejects 12-char single-class passwords such as abababababab before calling register API", async () => {
    vi.spyOn(api, "health").mockResolvedValue(LIVE_HEALTH);
    const registerSpy = vi
      .spyOn(api, "register")
      .mockResolvedValue({} as never);
    vi.spyOn(api, "me").mockResolvedValue(TEST_BUYER_USER);

    const onLoggedIn = vi.fn();
    render(
      <AuthFormCore
        initialMode="register"
        headingContext="storefront"
        onLoggedIn={onLoggedIn}
      />,
    );

    fireEvent.change(screen.getByLabelText("账号名"), {
      target: { value: "buyer_core_1class" },
    });
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: "abababababab" },
    });
    fireEvent.change(screen.getByLabelText("确认登录密码"), {
      target: { value: "abababababab" },
    });
    fireEvent.click(screen.getByRole("button", { name: /立即免费注册/ }));

    await waitFor(() => {
      expect(screen.getByText(/两种组合/)).toBeTruthy();
    });
    expect(registerSpy).not.toHaveBeenCalled();
  });
});

describe("P1-B: httpClient & BuyerSecurityModal web flows", () => {
  it("BuyerSecurityModal contains zero antd imports and zero inline style props", () => {
    const srcPath = path.resolve(
      __dirname,
      "../src/pages/storefront/buyer-center/BuyerSecurityModal.tsx",
    );
    const source = fs.readFileSync(srcPath, "utf8");
    expect(source).not.toMatch(/from\s+["']antd["']/);
    expect(source).not.toContain("@ant-design/icons");
    expect(source).not.toMatch(/\sstyle\s*=/);
  });

  it("httpClient.changePassword keeps session alive on 401 INVALID_CREDENTIALS, wipes on UNAUTHORIZED, and rotates token on 200", async () => {
    applySession({
      token: "tok_p1b_orig",
      userId: "usr_p1b_1",
      platformRoles: [],
    });

    const expiredListener = vi.fn();
    window.addEventListener("market-auth-expired", expiredListener);

    let mode: "wrong_pwd" | "expired" | "ok" = "wrong_pwd";
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      if (mode === "wrong_pwd") {
        return jsonResponse(401, {
          code: "INVALID_CREDENTIALS",
          message: "Current password invalid",
        });
      }
      if (mode === "expired") {
        return jsonResponse(401, {
          code: "UNAUTHORIZED",
          message: "Token expired",
        });
      }
      return jsonResponse(200, {
        data: {
          userId: "usr_p1b_1",
          token: "tok_p1b_rotated",
          platformRoles: [],
        },
      });
    });

    try {
      await expect(
        httpClient.changePassword({
          currentPassword: "WrongPassword12",
          newPassword: "NewStrongPass99!",
        }),
      ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS", status: 401 });

      expect(getAuthToken()).toBe("tok_p1b_orig");
      expect(readActiveSessionToken()).toBe("tok_p1b_orig");
      expect(expiredListener).not.toHaveBeenCalled();

      mode = "expired";
      await expect(
        httpClient.changePassword({
          currentPassword: "CurrentPass123!",
          newPassword: "NewStrongPass99!",
        }),
      ).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });

      expect(getAuthToken()).toBe("");
      expect(readActiveSessionToken()).toBe("");
      expect(expiredListener).toHaveBeenCalledTimes(1);

      applySession({
        token: "tok_p1b_before_rotate",
        userId: "usr_p1b_1",
        platformRoles: [],
      });
      mode = "ok";
      const rotated = await httpClient.changePassword({
        currentPassword: "CurrentPass123!",
        newPassword: "NewStrongPass99!",
      });
      expect(rotated.token).toBe("tok_p1b_rotated");
      expect(getAuthToken()).toBe("tok_p1b_rotated");
      expect(readActiveSessionToken()).toBe("tok_p1b_rotated");
    } finally {
      window.removeEventListener("market-auth-expired", expiredListener);
    }
  });

  it("BuyerSecurityModal handles bound password change cleanly via /api/me + /api/auth/change-password", async () => {
    applySession({
      token: "tok_buyer_modal",
      userId: "usr_buyer_modal",
      platformRoles: [],
    });

    const requests: Array<{ url: string; body: unknown }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/me")) {
        return jsonResponse(200, {
          data: {
            id: "usr_buyer_modal",
            login: "buyer_pc_bound",
            platformRoles: [],
            permissions: [],
            merchants: [],
            suppliers: [],
            workspaces: ["buyer"],
            platformRevision: 1,
          },
        });
      }
      if (url.endsWith("/api/auth/change-password")) {
        const parsed = JSON.parse(String(init?.body ?? "{}"));
        requests.push({ url, body: parsed });
        return jsonResponse(200, {
          data: {
            userId: "usr_buyer_modal",
            token: "tok_buyer_modal_new",
            platformRoles: [],
          },
        });
      }
      return jsonResponse(404, { code: "NOT_FOUND" });
    });

    const onNotify = vi.fn();
    const onClose = vi.fn();
    const onCompleted = vi.fn();

    render(
      <BuyerSecurityModal
        open
        onClose={onClose}
        onCompleted={onCompleted}
        onNotify={onNotify}
      />,
    );

    expect(await screen.findByText("buyer_pc_bound")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("当前登录密码"), {
      target: { value: "OldBuyerPass99!" },
    });
    fireEvent.change(screen.getByLabelText("新登录密码"), {
      target: { value: "NewBuyerPass88#" },
    });
    fireEvent.change(screen.getByLabelText("确认新登录密码"), {
      target: { value: "NewBuyerPass88#" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确认修改密码" }));

    await waitFor(() => {
      expect(requests).toHaveLength(1);
    });
    expect(requests[0]?.body).toEqual({
      currentPassword: "OldBuyerPass99!",
      newPassword: "NewBuyerPass88#",
    });
    expect(getAuthToken()).toBe("tok_buyer_modal_new");
    expect(onNotify).toHaveBeenCalledWith(
      expect.stringContaining("登录密码已修改"),
      "success",
    );
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("BuyerSecurityModal handles wx_* unbound WeChat account binding via /api/auth/bind-credentials", async () => {
    const requests: Array<{ url: string; body: unknown }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/me")) {
        return jsonResponse(200, {
          data: {
            id: "usr_wx_99",
            login: "wx_openid_xyz",
            platformRoles: [],
            permissions: [],
            merchants: [],
            suppliers: [],
            workspaces: ["buyer"],
            platformRevision: 1,
          },
        });
      }
      if (url.endsWith("/api/auth/bind-credentials")) {
        const parsed = JSON.parse(String(init?.body ?? "{}"));
        requests.push({ url, body: parsed });
        return jsonResponse(200, {
          data: {
            id: "usr_wx_99",
            version: 2,
            login: "buyer_cross_01",
            platformRoles: [],
            enabled: true,
          },
        });
      }
      return jsonResponse(404, { code: "NOT_FOUND" });
    });

    const onNotify = vi.fn();
    const onClose = vi.fn();

    render(
      <BuyerSecurityModal open onClose={onClose} onNotify={onNotify} />,
    );

    expect(await screen.findByText("wx_openid_xyz")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("绑定账号名"), {
      target: { value: "wx_badname" },
    });
    fireEvent.change(screen.getByLabelText("新登录密码"), {
      target: { value: "CrossBindPass99!" },
    });
    fireEvent.change(screen.getByLabelText("确认新登录密码"), {
      target: { value: "CrossBindPass99!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确认绑定" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("wx_");
    });
    expect(requests).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("绑定账号名"), {
      target: { value: "  BUYER_CROSS_01 " },
    });
    fireEvent.click(screen.getByRole("button", { name: "确认绑定" }));

    await waitFor(() => {
      expect(requests).toHaveLength(1);
    });
    expect(requests[0]?.body).toEqual({
      login: "buyer_cross_01",
      password: "CrossBindPass99!",
    });
    expect(onNotify).toHaveBeenCalledWith(
      expect.stringContaining("buyer_cross_01"),
      "success",
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("BuyerCenterView opens BuyerSecurityModal when clicking 账号安全", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/me")) {
        return jsonResponse(200, {
          data: {
            id: "usr_p1b_buyer",
            login: "buyer_p1b_01",
            platformRoles: [],
            permissions: [],
            merchants: [],
            suppliers: [],
            workspaces: ["buyer"],
            platformRevision: 1,
          },
        });
      }
      return jsonResponse(200, { data: { items: [], nextCursor: null } });
    });

    const qc = createAppQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <BuyerCenterView
          userId="usr_p1b_buyer"
          capabilities={DEFAULT_STOREFRONT_CAPABILITIES}
          activeTab="orders"
          onTabChange={vi.fn()}
          onBackToMarket={vi.fn()}
          onOpenShop={vi.fn()}
          onOpenProductById={vi.fn()}
          onPayOrder={vi.fn()}
          onCheckoutWithQuote={vi.fn()}
          onReorder={async () => undefined}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const securityBtn = await screen.findByRole("button", { name: "账号安全" });
    fireEvent.click(securityBtn);

    expect(await screen.findByText("buyer_p1b_01")).toBeTruthy();
  });

  it("httpClient falls back to in-memory getAuthToken() when sessionStorage token is empty", async () => {
    applySession({
      token: "tok_mem_fallback",
      userId: "usr_mem_1",
      platformRoles: [],
    });
    sessionStorage.clear();
    expect(readActiveSessionToken()).toBe("");
    expect(getAuthToken()).toBe("tok_mem_fallback");

    let capturedAuthHeader = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const headers = new Headers(init?.headers);
      capturedAuthHeader = headers.get("Authorization") ?? "";
      return jsonResponse(200, { data: { id: "usr_mem_1", login: "mem_user" } });
    });

    await httpClient.request("/api/me", {}, { surface: "buyer" });
    expect(capturedAuthHeader).toBe("Bearer tok_mem_fallback");
  });

  it("StorefrontApp refreshes /api/me and updates StorefrontHeader login immediately after BuyerSecurityModal binds wx_* account", async () => {
    window.location.hash = "#market/buyer/orders";
    applySession({
      token: "tok_wx_session",
      userId: "usr_wx_header",
      platformRoles: [],
    });

    let bound = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/health")) {
        return jsonResponse(200, { data: LIVE_HEALTH });
      }
      if (url.endsWith("/api/categories")) {
        return jsonResponse(200, { data: [] });
      }
      if (url.includes("/api/catalog")) {
        return jsonResponse(200, { data: { items: [], nextCursor: null } });
      }
      if (url.endsWith("/api/cart")) {
        return jsonResponse(200, {
          data: {
            version: 1,
            items: [],
            totalQuantity: 0,
            subtotalCents: 0,
            selectedCount: 0,
          },
        });
      }
      if (url.endsWith("/api/me")) {
        return jsonResponse(200, {
          data: {
            id: "usr_wx_header",
            login: bound ? "buyer_bound_pc01" : "wx_openid_header",
            platformRoles: [],
            permissions: [],
            merchants: [],
            suppliers: [],
            workspaces: ["buyer"],
            platformRevision: 1,
          },
        });
      }
      if (url.endsWith("/api/auth/bind-credentials")) {
        bound = true;
        return jsonResponse(200, {
          data: {
            id: "usr_wx_header",
            version: 2,
            login: "buyer_bound_pc01",
            platformRoles: [],
            enabled: true,
          },
        });
      }
      return jsonResponse(200, { data: { items: [], nextCursor: null } });
    });

    const initialUser: LiveUser = {
      id: "usr_wx_header",
      login: "wx_openid_header",
      platformRoles: [],
      permissions: [],
      merchants: [],
      suppliers: [],
    };
    let currentUser: LiveUser | null = initialUser;
    const onUserChange = vi.fn((next: LiveUser | null) => {
      currentUser = next;
    });

    const qc = createAppQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <StorefrontApp
          user={currentUser}
          onUserChange={onUserChange}
          onSwitchWorkspace={vi.fn()}
          onLogout={async () => undefined}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("wx_openid_header")).toBeTruthy();

    const securityBtn = await screen.findByRole("button", { name: "账号安全" });
    fireEvent.click(securityBtn);

    fireEvent.change(await screen.findByLabelText("绑定账号名"), {
      target: { value: "buyer_bound_pc01" },
    });
    fireEvent.change(screen.getByLabelText("新登录密码"), {
      target: { value: "BoundHeaderPass99!" },
    });
    fireEvent.change(screen.getByLabelText("确认新登录密码"), {
      target: { value: "BoundHeaderPass99!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确认绑定" }));

    await waitFor(() => {
      expect(onUserChange).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "usr_wx_header",
          login: "buyer_bound_pc01",
        }),
      );
    });

    rerender(
      <QueryClientProvider client={qc}>
        <StorefrontApp
          user={currentUser}
          onUserChange={onUserChange}
          onSwitchWorkspace={vi.fn()}
          onLogout={async () => undefined}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("buyer_bound_pc01")).toBeTruthy();
    expect(screen.queryByText("wx_openid_header")).toBeNull();
  });
});

describe("P1-B: PermissionsPage admin password reset modal", () => {
  it("requires target confirmation & strong password and posts /api/auth/admin/reset-password", async () => {
    const resetRequests: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=roles")) {
        return jsonResponse(200, { data: { items: [], nextCursor: null } });
      }
      if (url.includes("view=roleBindings")) {
        return jsonResponse(200, {
          data: {
            items: [
              {
                id: "rb_1",
                ownerId: "usr_staff_reset",
                _ownerLogin: "auditor_li",
                _ownerStatus: "ACTIVE",
                roleId: "REVIEWER",
                scopeType: "PLATFORM",
                scopeId: "",
                enabled: true,
              },
              {
                id: "rb_2",
                ownerId: "usr_staff_disabled",
                _ownerLogin: "disabled_staff",
                _ownerStatus: "DISABLED",
                roleId: "REVIEWER",
                scopeType: "PLATFORM",
                scopeId: "",
                enabled: true,
              },
              {
                id: "rb_3",
                ownerId: "usr_wx_unbound",
                _ownerLogin: "wx_unbound_99",
                _ownerStatus: "ACTIVE",
                roleId: "REVIEWER",
                scopeType: "PLATFORM",
                scopeId: "",
                enabled: true,
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=merchants")) {
        return jsonResponse(200, { data: { items: [], nextCursor: null } });
      }
      if (url.endsWith("/api/auth/admin/reset-password")) {
        resetRequests.push(JSON.parse(String(init?.body ?? "{}")));
        return jsonResponse(200, {
          data: {
            id: "usr_staff_reset",
            version: 2,
            login: "auditor_li",
            platformRoles: ["REVIEWER"],
            enabled: true,
          },
        });
      }
      return jsonResponse(200, { data: {} });
    });

    const onNotify = vi.fn();
    const qc = createAppQueryClient();
    const access = resolveAccessContext({
      workspace: "platform",
      liveUser: PLATFORM_ADMIN_USER,
    });

    render(
      <QueryClientProvider client={qc}>
        <ConsoleThemeProvider surface="platform">
          <PermissionsPage
            isPlatform
            access={access}
            liveUser={PLATFORM_ADMIN_USER}
            onNotify={onNotify}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const openResetBtn = await screen.findByRole("button", {
      name: /重置密码/,
    });
    fireEvent.click(openResetBtn);

    // Quick-pick tags inside reset modal include active bound staff and exclude DISABLED & unbound wx_* accounts
    const resetDialog = await screen.findByRole("dialog");
    expect(within(resetDialog).getByText(/auditor_li/)).toBeTruthy();
    expect(within(resetDialog).queryByText(/disabled_staff/)).toBeNull();
    expect(within(resetDialog).queryByText(/wx_unbound_99/)).toBeNull();

    fireEvent.change(await screen.findByLabelText("重置目标账号"), {
      target: { value: "usr_staff_reset" },
    });
    fireEvent.change(screen.getByLabelText("重置新密码"), {
      target: { value: "StaffResetPass99!" },
    });
    fireEvent.change(screen.getByLabelText("确认重置新密码"), {
      target: { value: "StaffResetPass99!" },
    });

    // Must require confirmation checkbox first
    fireEvent.click(screen.getByRole("button", { name: /确认重置密码/ }));
    expect(await screen.findByText(/请先勾选确认已核对目标账号/)).toBeTruthy();
    expect(resetRequests).toHaveLength(0);

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.change(screen.getByLabelText("重置密码原因"), {
      target: { value: "工号核验通过协助重置" },
    });
    fireEvent.click(screen.getByRole("button", { name: /确认重置密码/ }));

    await waitFor(() => {
      expect(resetRequests).toHaveLength(1);
    });
    expect(resetRequests[0]).toEqual({
      userId: "usr_staff_reset",
      newPassword: "StaffResetPass99!",
      reason: "工号核验通过协助重置",
    });
    expect(onNotify).toHaveBeenCalledWith(
      expect.stringContaining("已重置账号"),
      "success",
    );
  });
});

describe("P1-B: Mini-Program pages/account credential binding & password change", () => {
  it("WXML uses zero inline style= attributes", () => {
    const wxmlPath = path.resolve(
      __dirname,
      "../../mini-program/pages/account/index.wxml",
    );
    const wxml = fs.readFileSync(wxmlPath, "utf8");
    expect(wxml).not.toMatch(/\sstyle\s*=/);
    expect(wxml).toContain("PC端账号绑定 / 修改密码");
  });

  it("wx_* buyer binds permanent PC login + strong password from account page", async () => {
    await withMiniProgramAccountPage(async ({ page, ui, toasts }) => {
      const apiRequests: Array<{ url: string; method: string; body: unknown }> =
        [];
      const session = { token: "mp_wx_tok_1", userId: "usr_mp_wx_1" };
      ui.api.session = () => session;
      ui.api.request = async (url: string, method = "GET", body?: unknown) => {
        apiRequests.push({ url, method, body });
        if (url === "/api/me") {
          return { id: "usr_mp_wx_1", login: "wx_mini_001" };
        }
        if (url === "/api/auth/bind-credentials") {
          return {
            id: "usr_mp_wx_1",
            version: 2,
            login: "mp_bound_buyer",
            enabled: true,
          };
        }
        return {};
      };

      await page.openSecurityModal();
      expect(page.data.isWechatUnbound).toBe(true);
      expect(page.data.securityModalOpen).toBe(true);

      // Invalid weak password blocks request
      page.setData({
        bindLogin: "mp_bound_buyer",
        newPassword: "short",
        confirmPassword: "short",
      });
      await page.submitBindCredentials();
      expect(page.data.securityError).toContain("12 位");

      page.setData({
        bindLogin: "  MP_Bound_Buyer ",
        newPassword: "MpStrongBind99!",
        confirmPassword: "MpStrongBind99!",
      });
      await page.submitBindCredentials();

      const bindCall = apiRequests.find(
        (c) => c.url === "/api/auth/bind-credentials",
      );
      expect(bindCall).toEqual({
        url: "/api/auth/bind-credentials",
        method: "POST",
        body: {
          login: "mp_bound_buyer",
          password: "MpStrongBind99!",
        },
      });
      expect(page.data.accountLogin).toBe("mp_bound_buyer");
      expect(page.data.isWechatUnbound).toBe(false);
      expect(page.data.securityModalOpen).toBe(false);
      expect(page.data.securityNotice).toContain("mp_bound_buyer");
      expect(toasts.some((t) => t.title === "PC 登录账号绑定成功")).toBe(true);
    });
  });

  it("bound buyer preserves session on 401 INVALID_CREDENTIALS and updates token on successful change-password", async () => {
    await withMiniProgramAccountPage(async ({ page, ui }) => {
      let currentSession: { token: string; userId: string } | null = {
        token: "mp_tok_old",
        userId: "usr_mp_bound_2",
      };
      let failWrongPassword = true;

      ui.api.session = () => currentSession;
      ui.api.setSession = (next: { token: string; userId: string }) => {
        currentSession = next;
      };
      ui.api.request = async (url: string) => {
        if (url === "/api/me") {
          return { id: "usr_mp_bound_2", login: "mp_bound_user" };
        }
        if (url === "/api/auth/change-password") {
          if (failWrongPassword) {
            const err = new Error("账号或密码错误") as Error & {
              code?: string;
              status?: number;
              loginRequired?: boolean;
            };
            err.code = "INVALID_CREDENTIALS";
            err.status = 401;
            err.loginRequired = false;
            throw err;
          }
          return {
            userId: "usr_mp_bound_2",
            token: "mp_tok_fresh",
            platformRoles: [],
          };
        }
        return {};
      };

      await page.openSecurityModal();
      expect(page.data.isWechatUnbound).toBe(false);

      page.setData({
        currentPassword: "WrongCurrentPass12!",
        newPassword: "MpChangedPass99!",
        confirmPassword: "MpChangedPass99!",
      });
      await page.submitChangePassword();

      expect(page.data.securityError).toContain("当前登录密码不正确");
      expect(currentSession).toEqual({
        token: "mp_tok_old",
        userId: "usr_mp_bound_2",
      });

      failWrongPassword = false;
      page.setData({
        currentPassword: "RealCurrentPass12!",
        newPassword: "MpChangedPass99!",
        confirmPassword: "MpChangedPass99!",
      });
      await page.submitChangePassword();

      expect(currentSession).toEqual({
        userId: "usr_mp_bound_2",
        token: "mp_tok_fresh",
        platformRoles: [],
      });
      expect(page.data.securityModalOpen).toBe(false);
      expect(page.data.securityNotice).toContain("登录密码已修改");
    });
  });
});
