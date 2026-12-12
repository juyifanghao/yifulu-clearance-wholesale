import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_STOREFRONT_CAPABILITIES } from "../src/domain/storefrontTypes";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { AuthFormCore } from "../src/pages/buyer/AuthFormCore";
import { StorefrontAuthModal } from "../src/pages/storefront/modals/StorefrontAuthModal";
import { StorefrontApp } from "../src/pages/storefront/StorefrontApp";
import { StorefrontHeader } from "../src/pages/storefront/StorefrontHeader";
import type { LiveUser } from "../src/types";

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

const regularBuyerUser: LiveUser = {
  id: "usr_buyer_560",
  login: "buyer_regular",
  platformRoles: [],
  permissions: [],
  merchants: [],
  suppliers: [],
};

const rejectedMerchantOwnerUser: LiveUser = {
  id: "usr_rejected_560",
  login: "rejected_owner",
  platformRoles: [],
  permissions: [],
  merchants: [
    {
      id: "mer_rejected_01",
      name: "未通过外部工厂",
      state: "REJECTED",
      sellerType: "FACTORY",
      owner: true,
      roles: ["OWNER"],
    },
  ],
  suppliers: [],
};

const rejectedMerchantWithPlatformUser: LiveUser = {
  ...rejectedMerchantOwnerUser,
  id: "usr_rejected_platform_560",
  login: "rejected_platform_admin",
  platformRoles: ["PLATFORM_ADMIN"],
};

const rejectedPlusActiveMerchantUser: LiveUser = {
  id: "usr_rejected_active_560",
  login: "mixed_merchant_owner",
  platformRoles: [],
  permissions: [],
  merchants: [
    {
      id: "mer_rejected_01",
      name: "未通过外部工厂",
      state: "REJECTED",
      sellerType: "FACTORY",
      owner: true,
      roles: ["OWNER"],
    },
    {
      id: "mer_self_01",
      name: "平台自营总仓",
      state: "ACTIVE",
      sellerType: "SELF_OPERATED",
      owner: true,
      roles: ["OWNER"],
    },
  ],
  suppliers: [],
};

const selfOperatedOnlyCapabilities = {
  ...DEFAULT_STOREFRONT_CAPABILITIES,
  allowedSellerTypes: ["SELF_OPERATED" as const],
  externalMerchantEntryEnabled: false,
};

const externalEnabledCapabilities = {
  ...DEFAULT_STOREFRONT_CAPABILITIES,
  externalMerchantEntryEnabled: true,
};

let unregisterClient: (() => void) | null = null;

function createRegisteredQueryClient() {
  const qc = createAppQueryClient();
  unregisterClient = registerAppQueryClient(qc);
  return qc;
}

function renderHeader({
  user,
  capabilities,
  onOpenShopApply = vi.fn(),
  onSwitchWorkspace = vi.fn(),
}: {
  user: LiveUser | null;
  capabilities: typeof DEFAULT_STOREFRONT_CAPABILITIES;
  onOpenShopApply?: ReturnType<typeof vi.fn>;
  onSwitchWorkspace?: ReturnType<typeof vi.fn>;
}) {
  return {
    onOpenShopApply,
    onSwitchWorkspace,
    ...render(
      <StorefrontHeader
        user={user}
        capabilities={capabilities}
        pageView="market"
        scene="ALL"
        keyword=""
        cartCount={0}
        onSceneChange={vi.fn()}
        onKeywordChange={vi.fn()}
        onClearKeyword={vi.fn()}
        onSearchSubmit={vi.fn()}
        onHotKeyword={vi.fn()}
        onGoHome={vi.fn()}
        onOpenCart={vi.fn()}
        onOpenBuyerCenter={vi.fn()}
        onOpenAuth={vi.fn()}
        onOpenShopApply={onOpenShopApply}
        onSwitchWorkspace={onSwitchWorkspace}
        onLogout={vi.fn()}
      />,
    ),
  };
}

beforeEach(() => {
  ensureDomObservers();
  window.location.hash = "#market";
});

afterEach(() => {
  cleanup();
  unregisterClient?.();
  unregisterClient = null;
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

describe("#560: StorefrontHeader gates external merchant entry & rejected resubmit in self-operated-only mode", () => {
  it("hides '重新申请开店' / '重新提交开店申请' completely for rejected merchant owner when externalMerchantEntryEnabled=false", () => {
    renderHeader({
      user: rejectedMerchantOwnerUser,
      capabilities: selfOperatedOnlyCapabilities,
    });

    expect(screen.queryByText("重新申请开店")).toBeNull();
    expect(screen.queryByText("重新提交开店申请")).toBeNull();
    expect(screen.queryByText("免费入驻")).toBeNull();
    expect(screen.queryByText("工厂/批发商免费入驻")).toBeNull();
    expect(screen.queryByText("商家工作台")).toBeNull();
    expect(screen.queryByText("工作台")).toBeNull();
  });

  it("hides '免费入驻' completely for regular buyer when externalMerchantEntryEnabled=false", () => {
    renderHeader({
      user: regularBuyerUser,
      capabilities: selfOperatedOnlyCapabilities,
    });

    expect(screen.queryByText("免费入驻")).toBeNull();
    expect(screen.queryByText("工厂/批发商免费入驻")).toBeNull();
    expect(screen.queryByText("重新申请开店")).toBeNull();
    expect(screen.queryByText("商家工作台")).toBeNull();
    expect(screen.queryByText("工作台")).toBeNull();
  });

  it("shows '工作台' dropdown with '平台后台' only (no resubmit button) for rejected merchant owner who also has platform role", () => {
    const { onSwitchWorkspace } = renderHeader({
      user: rejectedMerchantWithPlatformUser,
      capabilities: selfOperatedOnlyCapabilities,
    });

    expect(screen.queryByText("重新申请开店")).toBeNull();
    expect(screen.queryByText("免费入驻")).toBeNull();
    expect(screen.queryByText("商家工作台")).toBeNull();

    const trigger = screen.getByRole("button", { name: "工作台" });
    fireEvent.click(trigger);

    expect(screen.queryByText("重新提交开店申请")).toBeNull();
    expect(screen.queryByText("工厂/批发商免费入驻")).toBeNull();
    expect(screen.queryByText("进入商家工作台")).toBeNull();

    const platformItem = screen.getByRole("menuitem", { name: "平台后台" });
    fireEvent.click(platformItem);
    expect(onSwitchWorkspace).toHaveBeenCalledWith("platform");
  });

  it("allows entering active merchant workspace without resubmit when user has both active and rejected merchants in self-operated-only mode", () => {
    const { onSwitchWorkspace } = renderHeader({
      user: rejectedPlusActiveMerchantUser,
      capabilities: selfOperatedOnlyCapabilities,
    });

    const trigger = screen.getByRole("button", { name: "商家工作台" });
    fireEvent.click(trigger);

    expect(screen.queryByText("重新提交开店申请")).toBeNull();
    const enterMerchant = screen.getByRole("menuitem", {
      name: "进入商家工作台",
    });
    fireEvent.click(enterMerchant);
    expect(onSwitchWorkspace).toHaveBeenCalledWith("merchant");
  });

  it("preserves '重新申请开店' -> '重新提交开店申请' for rejected merchant owner when externalMerchantEntryEnabled=true", () => {
    const { onOpenShopApply } = renderHeader({
      user: rejectedMerchantOwnerUser,
      capabilities: externalEnabledCapabilities,
    });

    const trigger = screen.getByRole("button", { name: "重新申请开店" });
    fireEvent.click(trigger);

    const resubmit = screen.getByRole("menuitem", { name: "重新提交开店申请" });
    fireEvent.click(resubmit);
    expect(onOpenShopApply).toHaveBeenCalledTimes(1);
  });

  it("hides footer '工厂 / 批发商入驻' button in StorefrontApp when backend reports SELF_OPERATED only", async () => {
    const qc = createRegisteredQueryClient();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({
          status: "UP",
          liveMode: false,
          pcStorefrontEnabled: true,
          enabledScenes: ["WHOLESALE", "CLEARANCE"],
          allowedSellerTypes: ["SELF_OPERATED"],
        });
      }
      if (url.includes("/api/categories")) {
        return Response.json([]);
      }
      if (url.includes("/api/catalog")) {
        return Response.json({ items: [], nextCursor: null, hasMore: false });
      }
      if (url.includes("/api/cart")) {
        return Response.json({ items: [], totalQuantity: 0, totalCents: 0 });
      }
      return Response.json({});
    });

    render(
      <QueryClientProvider client={qc}>
        <StorefrontApp
          user={regularBuyerUser}
          sessionChecking={false}
          onUserChange={vi.fn()}
          onSwitchWorkspace={vi.fn()}
          onLogout={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.queryByText("免费入驻")).toBeNull();
      expect(screen.queryByText("工厂 / 批发商入驻")).toBeNull();
    });
  });
});

describe("#561: StorefrontAuthModal and AuthFormCore never overwrite HTTP 5xx with credential fallback", () => {
  function mockAuthFetch(loginHandler: () => Response) {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({
          status: "UP",
          liveMode: false,
          pcStorefrontEnabled: true,
        });
      }
      if (url.includes("/api/auth/login")) {
        return loginHandler();
      }
      return Response.json({});
    });
  }

  it("StorefrontAuthModal shows server unavailable guidance (not wrong-password fallback) on HTTP 500 INTERNAL_ERROR", async () => {
    const qc = createRegisteredQueryClient();
    mockAuthFetch(() =>
      Response.json(
        { code: "INTERNAL_ERROR", message: "db error" },
        { status: 500 },
      ),
    );

    render(
      <QueryClientProvider client={qc}>
        <StorefrontAuthModal
          open
          initialMode="login"
          onClose={vi.fn()}
          onLoggedIn={vi.fn()}
        />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText("账号名"), {
      target: { value: "demo_buyer_shop" },
    });
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: "ValidPassword123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即登录" }));

    await waitFor(() => {
      expect(
        screen.getByText("服务暂时不可用，请稍后重试"),
      ).toBeTruthy();
    });
    expect(screen.queryByText("账号或密码不正确，请重新输入")).toBeNull();
  });

  it("StorefrontAuthModal shows credential guidance on HTTP 401 INVALID_CREDENTIALS", async () => {
    const qc = createRegisteredQueryClient();
    mockAuthFetch(() =>
      Response.json(
        { code: "INVALID_CREDENTIALS", message: "invalid password" },
        { status: 401 },
      ),
    );

    render(
      <QueryClientProvider client={qc}>
        <StorefrontAuthModal
          open
          initialMode="login"
          onClose={vi.fn()}
          onLoggedIn={vi.fn()}
        />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText("账号名"), {
      target: { value: "demo_buyer_shop" },
    });
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: "WrongPassword123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即登录" }));

    await waitFor(() => {
      expect(
        screen.getByText("账号或密码不正确，请核对后重试"),
      ).toBeTruthy();
    });
  });

  it("AuthFormCore shows server unavailable guidance (not wrong-password fallback) on HTTP 500 INTERNAL_ERROR", async () => {
    mockAuthFetch(() =>
      Response.json(
        { code: "INTERNAL_ERROR", message: "db error" },
        { status: 500 },
      ),
    );

    render(<AuthFormCore initialMode="login" onLoggedIn={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("账号名"), {
      target: { value: "demo_buyer_shop" },
    });
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: "ValidPassword123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即登录" }));

    await waitFor(() => {
      expect(
        screen.getByText("服务暂时不可用，请稍后重试"),
      ).toBeTruthy();
    });
    expect(screen.queryByText("账号或密码不正确，请重新输入")).toBeNull();
  });

  it("AuthFormCore shows credential guidance on HTTP 401 INVALID_CREDENTIALS", async () => {
    mockAuthFetch(() =>
      Response.json(
        { code: "INVALID_CREDENTIALS", message: "invalid password" },
        { status: 401 },
      ),
    );

    render(<AuthFormCore initialMode="login" onLoggedIn={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("账号名"), {
      target: { value: "demo_buyer_shop" },
    });
    fireEvent.change(screen.getByLabelText("登录密码"), {
      target: { value: "WrongPassword123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即登录" }));

    await waitFor(() => {
      expect(
        screen.getByText("账号或密码不正确，请核对后重试"),
      ).toBeTruthy();
    });
  });
});
