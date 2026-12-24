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
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuthFormCore,
  isWeakPassword as isWeakPasswordAuthCore,
} from "../src/pages/buyer/AuthFormCore";
import { StorefrontAuthModalView } from "../src/pages/buyer/BuyerAntdViews";
import {
  StorefrontAuthModal,
  isWeakPassword as isWeakPasswordStorefront,
} from "../src/pages/storefront/modals/StorefrontAuthModal";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import { RUNTIME_HEALTH_QUERY_KEY } from "../src/hooks/useAppQueryClient";
import { api } from "../src/services/api";
import type { HealthStatus, LiveUser } from "../src/types";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

const LIVE_HEALTH: HealthStatus = {
  status: "ok",
  liveMode: true,
  pcStorefrontEnabled: true,
} as HealthStatus;

const TEST_USER: LiveUser = {
  id: "usr_b01_test",
  login: "buyer_b01_test",
  roles: ["BUYER"],
  permissions: [],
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

function makeQueryClient() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  client.setQueryData(RUNTIME_HEALTH_QUERY_KEY, LIVE_HEALTH);
  return client;
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Issue #563: Auth modal dismiss & tab lock while submitting", () => {
  it("locks Escape, close button, and tab switch on StorefrontAuthModal while login is pending, then unlocks after settle", async () => {
    const loginPending = deferred<unknown>();
    vi.spyOn(storefrontApi, "login").mockReturnValue(
      loginPending.promise as Promise<never>,
    );
    const onClose = vi.fn();
    const onLoggedIn = vi.fn();
    const qc = makeQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <StorefrontAuthModal
          open
          initialMode="login"
          onClose={onClose}
          onLoggedIn={onLoggedIn}
        />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText("账号名"), {
      target: { value: "buyer_lock_01" },
    });
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: "Abc9!xyz1234" },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即登录" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "正在提交…" })).toBeTruthy();
    });

    const closeBtn = screen.getByRole("button", {
      name: "关闭登录窗口",
    }) as HTMLButtonElement;
    expect(closeBtn.disabled).toBe(true);

    // Attempt close button click and Escape while request is pending
    fireEvent.click(closeBtn);
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    // Attempt switching to register tab while request is pending
    const registerTab = screen.getByRole("tab", { name: "免费注册" });
    fireEvent.click(registerTab);
    expect(screen.queryByLabelText("确认登录密码")).toBeNull();

    // Settle with rejection so modal remains open and unlocks
    loginPending.reject(new Error("账号或密码不正确"));

    await waitFor(() => {
      expect(closeBtn.disabled).toBe(false);
    });

    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("locks Escape and close button on StorefrontAuthModal while register is pending, then unlocks after settle", async () => {
    const regPending = deferred<unknown>();
    vi.spyOn(storefrontApi, "register").mockReturnValue(
      regPending.promise as Promise<never>,
    );
    const onClose = vi.fn();
    const qc = makeQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <StorefrontAuthModal
          open
          initialMode="register"
          onClose={onClose}
          onLoggedIn={vi.fn()}
        />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText("账号名"), {
      target: { value: "buyer_reg_lock" },
    });
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: "Abc9!xyz1234" },
    });
    fireEvent.change(screen.getByLabelText("确认登录密码"), {
      target: { value: "Abc9!xyz1234" },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即免费注册" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "正在提交…" })).toBeTruthy();
    });

    const closeBtn = screen.getByRole("button", {
      name: "关闭登录窗口",
    }) as HTMLButtonElement;
    expect(closeBtn.disabled).toBe(true);

    fireEvent.click(closeBtn);
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    // Attempt switching to login tab while register is pending
    fireEvent.click(screen.getByRole("tab", { name: "会员登录" }));
    expect(screen.getByLabelText("确认登录密码")).toBeTruthy();

    regPending.reject(new Error("注册失败"));

    await waitFor(() => {
      expect(closeBtn.disabled).toBe(false);
    });

    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("locks Antd StorefrontAuthModalView (AuthFormCore onSubmittingChange) while submitting, then unlocks after settle", async () => {
    vi.spyOn(api, "health").mockResolvedValue(LIVE_HEALTH);
    const loginPending = deferred<unknown>();
    vi.spyOn(api, "login").mockReturnValue(
      loginPending.promise as Promise<never>,
    );
    const onClose = vi.fn();

    render(
      <StorefrontAuthModalView
        open
        initialMode="login"
        onClose={onClose}
        onLoggedIn={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("账号名"), {
      target: { value: "antd_buyer_01" },
    });
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: "Abc9!xyz1234" },
    });
    fireEvent.click(screen.getByRole("button", { name: /立即登录/ }));

    await waitFor(() => {
      expect(api.login).toHaveBeenCalledTimes(1);
    });

    // When closable={!submitting}, close button is absent/hidden while submitting
    await waitFor(() => {
      expect(document.querySelector(".ant-modal-close")).toBeNull();
    });

    // Escape and mask click must NOT invoke onClose
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    const mask = document.querySelector(".ant-modal-wrap");
    if (mask) fireEvent.click(mask);
    expect(onClose).not.toHaveBeenCalled();

    // Mode switch is blocked while submitting
    const registerRadio = screen.getByText("免费注册");
    fireEvent.click(registerRadio);
    expect(screen.queryByLabelText("确认登录密码")).toBeNull();

    // Settle request -> close button reappears and closes modal
    loginPending.reject(new Error("登录失败"));

    await waitFor(() => {
      expect(document.querySelector(".ant-modal-close")).not.toBeNull();
    });
    fireEvent.click(document.querySelector(".ant-modal-close") as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Issue #564: Whitespace-only registration rejection & password space preservation", () => {
  it("isWeakPassword rejects 12-char alternating space+Tab and accepts strong passwords with surrounding spaces", () => {
    const alternatingWhitespace = " \t \t \t \t \t \t";
    expect(alternatingWhitespace.length).toBe(12);
    expect(isWeakPasswordAuthCore(alternatingWhitespace)).toBe(true);
    expect(isWeakPasswordStorefront(alternatingWhitespace)).toBe(true);

    expect(isWeakPasswordAuthCore("  Abc9!xyz12  ")).toBe(false);
    expect(isWeakPasswordStorefront("  Abc9!xyz12  ")).toBe(false);
  });

  it("StorefrontAuthModal blocks whitespace-only registration without calling API and preserves leading/trailing spaces on valid register & login", async () => {
    const registerSpy = vi
      .spyOn(storefrontApi, "register")
      .mockResolvedValue({} as never);
    const loginSpy = vi
      .spyOn(storefrontApi, "login")
      .mockResolvedValue({} as never);
    vi.spyOn(storefrontApi, "me").mockResolvedValue(TEST_USER);

    const qc = makeQueryClient();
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

    const alternatingWhitespace = " \t \t \t \t \t \t";
    fireEvent.change(screen.getByLabelText("账号名"), {
      target: { value: "buyer_ws_564" },
    });
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: alternatingWhitespace },
    });
    fireEvent.change(screen.getByLabelText("确认登录密码"), {
      target: { value: alternatingWhitespace },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即免费注册" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "密码不能全为空白字符",
      );
    });
    expect(registerSpy).not.toHaveBeenCalled();

    // Valid password with leading/trailing spaces must be preserved verbatim on register
    const spacedPassword = "  Abc9!xyz12  ";
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: spacedPassword },
    });
    fireEvent.change(screen.getByLabelText("确认登录密码"), {
      target: { value: spacedPassword },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即免费注册" }));

    await waitFor(() => {
      expect(registerSpy).toHaveBeenCalledWith("buyer_ws_564", spacedPassword);
    });

    // Switch to login and verify password with leading/trailing spaces is preserved verbatim
    fireEvent.click(screen.getByRole("tab", { name: "会员登录" }));
    fireEvent.change(screen.getByLabelText("账号名"), {
      target: { value: "  buyer_ws_564  " },
    });
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: spacedPassword },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即登录" }));

    await waitFor(() => {
      expect(loginSpy).toHaveBeenCalledWith("buyer_ws_564", spacedPassword);
    });
  });

  it("AuthFormCore blocks whitespace-only registration without calling API and preserves leading/trailing spaces on valid register & login", async () => {
    vi.spyOn(api, "health").mockResolvedValue(LIVE_HEALTH);
    const registerSpy = vi.spyOn(api, "register").mockResolvedValue({} as never);
    const loginSpy = vi.spyOn(api, "login").mockResolvedValue({} as never);
    vi.spyOn(api, "me").mockResolvedValue(TEST_USER);

    render(
      <AuthFormCore
        initialMode="register"
        headingContext="storefront"
        onLoggedIn={vi.fn()}
      />,
    );

    const alternatingWhitespace = " \t \t \t \t \t \t";
    fireEvent.change(screen.getByLabelText("账号名"), {
      target: { value: "core_ws_564" },
    });
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: alternatingWhitespace },
    });
    fireEvent.change(screen.getByLabelText("确认登录密码"), {
      target: { value: alternatingWhitespace },
    });
    fireEvent.click(screen.getByRole("button", { name: /立即免费注册/ }));

    await waitFor(() => {
      expect(screen.getByText("密码不能全为空白字符")).toBeTruthy();
    });
    expect(registerSpy).not.toHaveBeenCalled();

    // Valid password with leading/trailing spaces must be preserved verbatim on register
    const spacedPassword = "  Abc9!xyz12  ";
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: spacedPassword },
    });
    fireEvent.change(screen.getByLabelText("确认登录密码"), {
      target: { value: spacedPassword },
    });
    fireEvent.click(screen.getByRole("button", { name: /立即免费注册/ }));

    await waitFor(() => {
      expect(registerSpy).toHaveBeenCalledWith("core_ws_564", spacedPassword);
    });

    // Switch to login and verify password with leading/trailing spaces is preserved verbatim
    fireEvent.click(screen.getByText("会员登录"));
    fireEvent.change(screen.getByLabelText("账号名"), {
      target: { value: "  core_ws_564  " },
    });
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: spacedPassword },
    });
    fireEvent.click(screen.getByRole("button", { name: /立即登录/ }));

    await waitFor(() => {
      expect(loginSpy).toHaveBeenCalledWith("core_ws_564", spacedPassword);
    });
  });

  it("Mini-program login page passwordLogin() preserves password spaces verbatim while trimming login", async () => {
    const mpRoot = path.resolve(__dirname, "../../mini-program");
    const loginPagePath = path.join(mpRoot, "subpackages/service/pages/login/index.js");
    const uiPath = path.join(mpRoot, "utils/ui.js");

    const prevPageDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "Page",
    );
    const prevWxDescriptor = Object.getOwnPropertyDescriptor(globalThis, "wx");

    const ui = nodeRequire(uiPath) as {
      api: {
        request: (...args: unknown[]) => Promise<unknown>;
        setSession: (session: unknown) => void;
      };
      refreshCartBadge: () => void;
      go: (url: string) => void;
    };

    const origRequest = ui.api.request;
    const origSetSession = ui.api.setSession;
    const origRefreshCartBadge = ui.refreshCartBadge;
    const origGo = ui.go;

    const requestCalls: Array<{ url: string; method: string; body: unknown }> =
      [];
    const sessions: unknown[] = [];
    let navigateBackCalls = 0;

    let capturedPageDef: Record<string, unknown> | null = null;

    try {
      Object.defineProperty(globalThis, "wx", {
        configurable: true,
        writable: true,
        value: {
          navigateBack: () => {
            navigateBackCalls += 1;
          },
          showToast: () => undefined,
          getStorageSync: () => "",
          setStorageSync: () => undefined,
          removeStorageSync: () => undefined,
        },
      });
      Object.defineProperty(globalThis, "Page", {
        configurable: true,
        writable: true,
        value: (def: Record<string, unknown>) => {
          capturedPageDef = def;
        },
      });

      ui.api.request = async (url: unknown, method: unknown, body: unknown) => {
        requestCalls.push({
          url: String(url),
          method: String(method),
          body,
        });
        return { token: "tok_mp_buyer01", userId: "usr_mp_buyer01", platformRoles: [] };
      };
      ui.api.setSession = (session: unknown) => {
        sessions.push(session);
      };
      ui.refreshCartBadge = () => undefined;
      ui.go = () => undefined;

      delete nodeRequire.cache[nodeRequire.resolve(loginPagePath)];
      nodeRequire(loginPagePath);

      expect(capturedPageDef).not.toBeNull();
      const def = capturedPageDef as {
        data: Record<string, unknown>;
        passwordLogin: () => Promise<void>;
      };

      const pageInstance = {
        ...def,
        data: {
          ...def.data,
          dev: true,
          agreedPrivacy: true,
          login: "  buyer01  ",
          password: "  Abc9!xyz12  ",
        },
        setData(patch: Record<string, unknown>) {
          Object.assign(this.data, patch);
        },
      };

      await pageInstance.passwordLogin();

      expect(requestCalls).toHaveLength(1);
      expect(requestCalls[0]).toEqual({
        url: "/api/auth/login",
        method: "POST",
        body: {
          login: "buyer01",
          password: "  Abc9!xyz12  ",
        },
      });
      expect(sessions).toHaveLength(1);
      expect(navigateBackCalls).toBe(1);
      expect(pageInstance.data.password).toBe("");
    } finally {
      ui.api.request = origRequest;
      ui.api.setSession = origSetSession;
      ui.refreshCartBadge = origRefreshCartBadge;
      ui.go = origGo;
      if (prevPageDescriptor) {
        Object.defineProperty(globalThis, "Page", prevPageDescriptor);
      } else {
        delete (globalThis as Record<string, unknown>).Page;
      }
      if (prevWxDescriptor) {
        Object.defineProperty(globalThis, "wx", prevWxDescriptor);
      } else {
        delete (globalThis as Record<string, unknown>).wx;
      }
    }
  });
});
