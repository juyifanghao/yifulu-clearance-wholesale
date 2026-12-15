// @vitest-environment happy-dom

import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

configure({ asyncUtilTimeout: 8_000 });
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { BuyerCenterView } from "../src/pages/storefront/BuyerCenterView";
import { ImageSearchHelperModal } from "../src/pages/storefront/ImageSearchHelperModal";
import { ShopView } from "../src/pages/storefront/ShopView";
import { StorefrontApp } from "../src/pages/storefront/StorefrontApp";
import { OrderPhoto } from "../src/pages/storefront/StorefrontPrimitives";
import { SEARCH_KEYWORD_MAX_LENGTH } from "../src/pages/storefront/app/storefrontCatalogRules";
import {
  loadFavoriteIds,
  recordFootprintId,
  toggleFavoriteId,
} from "../src/pages/storefront/app/buyerQuickStorage";
import { BuyerFrequentItemsTab } from "../src/pages/storefront/buyer-center/BuyerFrequentItemsTab";
import { BuyerInquiriesTab } from "../src/pages/storefront/buyer-center/BuyerInquiriesTab";
import { createKeyedActionGate } from "../src/pages/storefront/buyer-center/buyerCenterGuards";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import { sortPickupPoints } from "../src/pages/storefront/storefrontFormat";
import {
  resolveStorefrontCapabilities,
  type CatalogItem,
  type PickupPointItem,
} from "../src/pages/storefront/storefrontTypes";
import { api } from "../src/services/api";
import type { CategoryOption, LiveUser } from "../src/types";

vi.mock("../src/app/PlatformWorkspaceContent", () => ({
  PlatformWorkspaceContent: ({ section }: { section: string }) => (
    <div data-testid="platform-workspace-shell">Platform ({section})</div>
  ),
}));

vi.mock("../src/app/MerchantWorkspaceContent", () => ({
  MerchantWorkspaceContent: ({ section }: { section: string }) => (
    <div data-testid="merchant-workspace-shell">Merchant ({section})</div>
  ),
}));

vi.mock("../src/app/StorefrontHost", () => ({
  StorefrontHost: () => <div data-testid="storefront-host-shell">Storefront</div>,
}));

vi.mock("../src/app/workspaceLazyPages", () => ({
  ConsoleThemeProvider: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  SupplierPortalPage: () => (
    <div data-testid="supplier-portal-shell">Supplier</div>
  ),
  LiveLogin: () => <div data-testid="live-login-gate">Login Gate</div>,
  LiveOnboarding: () => (
    <div data-testid="live-onboarding-gate">Onboarding Gate</div>
  ),
  WorkspaceLoadingFallback: () => (
    <div className="live-loading" data-testid="workspace-loading">
      Loading
    </div>
  ),
}));

function ensureDomObservers() {
  if (typeof window.ResizeObserver === "undefined") {
    class ResizeObserverStub {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(window, "ResizeObserver", {
      writable: true,
      configurable: true,
      value: ResizeObserverStub,
    });
  }
  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
}

const buyerUser: LiveUser = {
  id: "usr_buyer_fp_01",
  login: "buyer_fp",
  platformRoles: [],
  permissions: [],
  merchants: [],
  suppliers: [],
};

const platformReviewerUser: LiveUser = {
  id: "usr_platform_fp_01",
  login: "reviewer_fp",
  platformRoles: ["REVIEWER"],
  permissions: ["platform.merchant.review"],
  merchants: [],
  suppliers: [],
};

const sampleCatalog: CatalogItem[] = [
  {
    id: "lst_w_01",
    scene: "WHOLESALE",
    merchantId: "mer_01",
    merchantName: "易富路自营总仓",
    sellerType: "SELF_OPERATED",
    available: 120,
    availability: "AVAILABLE",
    title: "加厚周转箱 600x400",
    category: "GENERAL",
    priceCents: 1850,
    unit: "个",
    minOrderQty: 5,
    supportsSample: true,
    deliveryMethods: ["SHIP", "PICKUP"],
  },
  {
    id: "lst_w_02",
    scene: "WHOLESALE",
    merchantId: "mer_02",
    merchantName: "华东餐饮厨具仓",
    sellerType: "SELF_OPERATED",
    available: 80,
    availability: "AVAILABLE",
    title: "商用不锈钢保温餐车",
    category: "CATERING",
    priceCents: 68000,
    unit: "台",
    minOrderQty: 1,
    supportsSample: false,
    deliveryMethods: ["SHIP"],
  },
  {
    id: "lst_w_03",
    scene: "WHOLESALE",
    merchantId: "mer_01",
    merchantName: "易富路自营总仓",
    sellerType: "SELF_OPERATED",
    available: 500,
    availability: "AVAILABLE",
    title: "冷链保温泡沫箱 加厚款",
    category: "COLDCHAIN",
    priceCents: 990,
    unit: "箱",
    minOrderQty: 10,
    supportsSample: false,
    deliveryMethods: ["SHIP", "PICKUP"],
  },
];

const nineCategories: CategoryOption[] = [
  { code: "GENERAL", name: "日用百货", enabled: true },
  { code: "HARDWARE", name: "五金工具", enabled: true },
  { code: "APPAREL", name: "服装鞋帽", enabled: true },
  { code: "OFFICE", name: "办公文具", enabled: true },
  { code: "PACKAGING", name: "包装耗材", enabled: true },
  { code: "EQUIPMENT", name: "商用设备", enabled: true },
  { code: "DISPLAY", name: "展示陈列", enabled: true },
  { code: "CATERING", name: "餐饮器具", enabled: true },
  { code: "COLDCHAIN", name: "冷链耗材", enabled: true },
];

let unregisterClient: (() => void) | null = null;

function createRegisteredQueryClient() {
  const qc = createAppQueryClient();
  unregisterClient = registerAppQueryClient(qc);
  return qc;
}

function navigateHash(nextHash: string) {
  window.location.hash = nextHash;
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

beforeEach(() => {
  ensureDomObservers();
  window.location.hash = "#market";
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  unregisterClient?.();
  unregisterClient = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe("Issue #580: Single-writer workspace route redirect without ConsoleHost cache deadlock", () => {
  it("redirects cached ConsoleHost repeatedly across #merchant -> #supplier -> #market -> #supplier back to #platform", async () => {
    vi.spyOn(api, "hasSession").mockReturnValue(true);
    vi.spyOn(api, "health").mockResolvedValue({
      status: "UP",
      liveMode: false,
      pcStorefrontEnabled: true,
      enabledScenes: ["WHOLESALE", "CLEARANCE"],
      allowedSellerTypes: ["SELF_OPERATED", "FACTORY", "MERCHANT"],
    });
    vi.spyOn(api, "me").mockResolvedValue(platformReviewerUser);

    window.location.hash = "#platform";
    render(<App />);

    // 预热 ConsoleHost 分包缓存
    expect(
      await screen.findByTestId("platform-workspace-shell"),
    ).not.toBeNull();

    // 连续切换未授权工作空间 -> 商城 -> 再次访问未授权工作空间，不得死锁在 loading 态
    act(() => {
      navigateHash("#merchant");
    });
    await waitFor(() => {
      expect(window.location.hash).toBe("#platform");
      expect(screen.getByTestId("platform-workspace-shell")).not.toBeNull();
    });

    act(() => {
      navigateHash("#supplier");
    });
    await waitFor(() => {
      expect(window.location.hash).toBe("#platform");
      expect(screen.getByTestId("platform-workspace-shell")).not.toBeNull();
    });

    act(() => {
      navigateHash("#market");
    });
    await waitFor(() => {
      expect(screen.getByTestId("storefront-host-shell")).not.toBeNull();
    });

    act(() => {
      navigateHash("#supplier");
    });
    await waitFor(() => {
      expect(window.location.hash).toBe("#platform");
      expect(screen.getByTestId("platform-workspace-shell")).not.toBeNull();
    });
  });

  it("keeps pure buyer on backoffice onboarding gate instead of kicking to #platform", async () => {
    vi.spyOn(api, "hasSession").mockReturnValue(true);
    vi.spyOn(api, "health").mockResolvedValue({
      status: "UP",
      liveMode: false,
      pcStorefrontEnabled: true,
      enabledScenes: ["WHOLESALE"],
      allowedSellerTypes: ["SELF_OPERATED", "MERCHANT"],
    });
    vi.spyOn(api, "me").mockResolvedValue(buyerUser);

    window.location.hash = "#merchant";
    render(<App />);

    expect(await screen.findByTestId("live-onboarding-gate")).not.toBeNull();
    expect(window.location.hash).toBe("#merchant");
  });
});

describe("Issue #582: Pure wholesale workbench invoice count & partial failure '--'", () => {
  it("shows exact invoice count (0 and N) in pure wholesale mode without fetching quotes/appointments", async () => {
    const qc = createRegisteredQueryClient();
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes("/api/health")) {
        return Response.json({
          status: "UP",
          liveMode: false,
          pcStorefrontEnabled: true,
          enabledScenes: ["WHOLESALE"],
          allowedSellerTypes: ["SELF_OPERATED"],
        });
      }
      if (url.includes("/api/categories")) {
        return Response.json(nineCategories.slice(0, 7));
      }
      if (url.includes("/api/catalog")) {
        return Response.json({ items: sampleCatalog, nextCursor: null });
      }
      if (url.includes("/api/cart")) {
        return Response.json({
          id: "cart_1",
          version: 1,
          ownerId: buyerUser.id,
          items: [],
          merchantGroups: [],
        });
      }
      if (url.includes("view=orders")) {
        return Response.json({
          items: [
            {
              id: "ord_1",
              version: 1,
              ownerId: buyerUser.id,
              merchantId: "mer_01",
              scene: "WHOLESALE",
              lines: [],
              goodsCents: 1000,
              freightCents: 0,
              totalCents: 1000,
              delivery: { method: "SHIP" },
              state: "PENDING_PAYMENT",
              paymentState: "PENDING",
            },
            {
              id: "ord_2",
              version: 1,
              ownerId: buyerUser.id,
              merchantId: "mer_01",
              scene: "WHOLESALE",
              lines: [],
              goodsCents: 2000,
              freightCents: 0,
              totalCents: 2000,
              delivery: { method: "SHIP" },
              state: "PENDING_PAYMENT",
              paymentState: "PENDING",
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes("view=invoices")) {
        return Response.json({
          items: [
            {
              id: "inv_1",
              orderId: "ord_1",
              state: "ISSUED",
            },
            {
              id: "inv_2",
              orderId: "ord_2",
              state: "REQUESTED",
            },
            {
              id: "inv_3",
              orderId: "ord_3",
              state: "REQUESTED",
            },
          ],
          nextCursor: null,
        });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    render(
      <QueryClientProvider client={qc}>
        <StorefrontApp
          user={buyerUser}
          onUserChange={() => undefined}
          onSwitchWorkspace={() => undefined}
          onLogout={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    const workbench = await screen.findByLabelText("买家快捷工作台");
    await waitFor(() => {
      const pendingPayBtn = within(workbench).getByRole("button", {
        name: /待付款/,
      });
      const invoiceBtn = within(workbench).getByRole("button", {
        name: /开票记录/,
      });
      expect(pendingPayBtn.textContent).toContain("2");
      expect(invoiceBtn.textContent).toContain("3");
    });

    // 纯批发模式下不请求已关闭的清仓 quotes/appointments
    expect(requestedUrls.some((u) => u.includes("view=quotes"))).toBe(false);
    expect(requestedUrls.some((u) => u.includes("view=appointments"))).toBe(
      false,
    );
  });

  it("displays 0 for invoiceCount when invoices list is empty even if pending orders exist", async () => {
    const qc = createRegisteredQueryClient();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({
          status: "UP",
          liveMode: false,
          pcStorefrontEnabled: true,
          enabledScenes: ["WHOLESALE"],
          allowedSellerTypes: ["SELF_OPERATED"],
        });
      }
      if (url.includes("/api/categories")) {
        return Response.json(nineCategories.slice(0, 7));
      }
      if (url.includes("/api/catalog")) {
        return Response.json({ items: sampleCatalog, nextCursor: null });
      }
      if (url.includes("/api/cart")) {
        return Response.json({
          id: "cart_1",
          version: 1,
          ownerId: buyerUser.id,
          items: [],
          merchantGroups: [],
        });
      }
      if (url.includes("view=orders")) {
        return Response.json({
          items: [
            {
              id: "ord_1",
              version: 1,
              ownerId: buyerUser.id,
              merchantId: "mer_01",
              scene: "WHOLESALE",
              lines: [],
              goodsCents: 1000,
              freightCents: 0,
              totalCents: 1000,
              delivery: { method: "SHIP" },
              state: "PENDING_PAYMENT",
              paymentState: "PENDING",
            },
          ],
          nextCursor: null,
        });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    render(
      <QueryClientProvider client={qc}>
        <StorefrontApp
          user={buyerUser}
          onUserChange={() => undefined}
          onSwitchWorkspace={() => undefined}
          onLogout={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    const workbench = await screen.findByLabelText("买家快捷工作台");
    await waitFor(() => {
      const pendingPayBtn = within(workbench).getByRole("button", {
        name: /待付款/,
      });
      const invoiceBtn = within(workbench).getByRole("button", {
        name: /开票记录/,
      });
      expect(pendingPayBtn.textContent).toContain("1");
      expect(invoiceBtn.textContent).toContain("0");
    });
  });

  it("displays '--' for invoiceCount when invoices endpoint returns HTTP 500 while keeping real order counts", async () => {
    const qc = createRegisteredQueryClient();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({
          status: "UP",
          liveMode: false,
          pcStorefrontEnabled: true,
          enabledScenes: ["WHOLESALE"],
          allowedSellerTypes: ["SELF_OPERATED"],
        });
      }
      if (url.includes("/api/categories")) {
        return Response.json(nineCategories.slice(0, 7));
      }
      if (url.includes("/api/catalog")) {
        return Response.json({ items: sampleCatalog, nextCursor: null });
      }
      if (url.includes("/api/cart")) {
        return Response.json({
          id: "cart_1",
          version: 1,
          ownerId: buyerUser.id,
          items: [],
          merchantGroups: [],
        });
      }
      if (url.includes("view=orders")) {
        return Response.json({
          items: [
            {
              id: "ord_1",
              version: 1,
              ownerId: buyerUser.id,
              merchantId: "mer_01",
              scene: "WHOLESALE",
              lines: [],
              goodsCents: 1000,
              freightCents: 0,
              totalCents: 1000,
              delivery: { method: "SHIP" },
              state: "PENDING_PAYMENT",
              paymentState: "PENDING",
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes("view=invoices")) {
        return Response.json(
          { error: { code: "INTERNAL_ERROR", message: "boom" } },
          { status: 500 },
        );
      }
      return Response.json({ items: [], nextCursor: null });
    });

    render(
      <QueryClientProvider client={qc}>
        <StorefrontApp
          user={buyerUser}
          onUserChange={() => undefined}
          onSwitchWorkspace={() => undefined}
          onLogout={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    const workbench = await screen.findByLabelText("买家快捷工作台");
    await waitFor(() => {
      const pendingPayBtn = within(workbench).getByRole("button", {
        name: /待付款/,
      });
      const invoiceBtn = within(workbench).getByRole("button", {
        name: /开票记录/,
      });
      expect(pendingPayBtn.textContent).toContain("1");
      expect(invoiceBtn.textContent).toContain("--");
    });
  });
});

describe("Issue #583 & #616: Favorites badge 1:1 consistency, stale cleanup, and capability filter isolation", () => {
  it("syncs header/workbench badges with active items, clears stale favorites, preserves favorites under mixedBatchOnly filter, and collapses heroSeamless", async () => {
    const qc = createRegisteredQueryClient();
    // 预置 1 件在售收藏（不支持拿样 lst_w_02）+ 1 件已下架失效收藏（lst_removed_999）+ 1 条足迹（lst_w_02）
    toggleFavoriteId("lst_w_02", buyerUser.id);
    toggleFavoriteId("lst_removed_999", buyerUser.id);
    recordFootprintId("lst_w_02", buyerUser.id);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({
          status: "UP",
          liveMode: false,
          pcStorefrontEnabled: true,
          enabledScenes: ["WHOLESALE", "CLEARANCE"],
          allowedSellerTypes: ["SELF_OPERATED", "FACTORY", "MERCHANT"],
        });
      }
      if (url.includes("/api/categories")) {
        return Response.json(nineCategories);
      }
      if (url.includes("/api/catalog")) {
        if (url.includes("mixedBatchOnly=true")) {
          // 模拟 #616 服务端筛选只返回支持混批的 lst_w_01
          return Response.json({
            items: sampleCatalog
              .filter((it) => it.id === "lst_w_01")
              .map((it) => ({ ...it, supportsMixedBatch: true })),
            nextCursor: null,
          });
        }
        return Response.json({ items: sampleCatalog, nextCursor: null });
      }
      if (url.includes("/api/cart")) {
        return Response.json({
          id: "cart_1",
          version: 1,
          ownerId: buyerUser.id,
          items: [],
          merchantGroups: [],
        });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    render(
      <QueryClientProvider client={qc}>
        <StorefrontApp
          user={buyerUser}
          onUserChange={() => undefined}
          onSwitchWorkspace={() => undefined}
          onLogout={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    await screen.findByTestId("storefront-product-grid");

    // 顶栏与工作台收藏角标均只计有效在售商品数 1（非原始 2）
    const workbench = screen.getByLabelText("买家快捷工作台");
    const heroHeader = screen.getByTestId("storefront-hero-header");
    expect(
      within(workbench).getByRole("button", { name: /收藏/ }).textContent,
    ).toContain("1");
    expect(
      within(heroHeader).getByRole("button", { name: /收藏/ }).textContent,
    ).toContain("1");

    // 打开收藏弹窗 -> 看到有效 1 条 + 失效提示条并一键清理
    fireEvent.click(within(workbench).getByRole("button", { name: /收藏/ }));
    expect(await screen.findByText("我的收藏（1）")).not.toBeNull();
    expect(screen.getByText("有 1 件收藏商品已下架或失效")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /一键清理失效收藏/ }));

    await waitFor(() => {
      expect(screen.queryByTestId("stale-favorites-banner")).toBeNull();
      expect(loadFavoriteIds(buyerUser.id)).toEqual(["lst_w_02"]);
    });

    // 关闭弹窗并开启 #616 的「可混批」筛选
    fireEvent.click(screen.getByRole("button", { name: "关闭弹窗" }));
    const mixedPill = screen.getByTestId("filter-pill-mixed");
    fireEvent.click(mixedPill);

    // 验证 #616 heroSeamless 同步折叠且合法收藏/足迹（lst_w_02 不在混批筛选结果内）绝不蒸发！
    await waitFor(() => {
      expect(
        screen
          .getByTestId("storefront-page-shell")
          .getAttribute("data-hero-seamless"),
      ).toBe("false");
    });
    expect(
      within(heroHeader).getByRole("button", { name: /收藏/ }).textContent,
    ).toContain("1");
    expect(
      within(heroHeader).getByRole("button", { name: /足迹/ }).textContent,
    ).toContain("1");
  });
});

describe("Issues #584 & #585: Dynamic 9+ categories, disabled category hiding & zero raw codes", () => {
  it("reaches 8th+ enabled categories via '更多类目' and hides disabled DISPLAY/EQUIPMENT/PACKAGING across all entry points", async () => {
    const qc = createRegisteredQueryClient();
    const categoriesWithDisabled: CategoryOption[] = [
      { code: "GENERAL", name: "日用百货", enabled: true },
      { code: "HARDWARE", name: "五金工具", enabled: true },
      { code: "APPAREL", name: "服装鞋帽", enabled: true },
      { code: "OFFICE", name: "办公文具", enabled: true },
      { code: "CATERING", name: "餐饮器具", enabled: true },
      { code: "COLDCHAIN", name: "冷链耗材", enabled: true },
      { code: "LOGISTICS", name: "物流托盘", enabled: true },
      { code: "CLEANING_PRO", name: "物业保洁", enabled: true },
      { code: "BAKERY", name: "烘焙器具", enabled: true },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({
          status: "UP",
          liveMode: false,
          pcStorefrontEnabled: true,
          enabledScenes: ["WHOLESALE", "CLEARANCE"],
          allowedSellerTypes: ["SELF_OPERATED", "FACTORY", "MERCHANT"],
        });
      }
      if (url.includes("/api/categories")) {
        return Response.json(categoriesWithDisabled);
      }
      if (url.includes("/api/catalog")) {
        return Response.json({ items: sampleCatalog, nextCursor: null });
      }
      if (url.includes("/api/cart")) {
        return Response.json({
          id: "cart_1",
          version: 1,
          ownerId: buyerUser.id,
          items: [],
          merchantGroups: [],
        });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    render(
      <QueryClientProvider client={qc}>
        <StorefrontApp
          user={buyerUser}
          onUserChange={() => undefined}
          onSwitchWorkspace={() => undefined}
          onLogout={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    await screen.findByTestId("storefront-product-grid");

    // 停用的 DISPLAY / EQUIPMENT / PACKAGING 在左栏与场景卡联动隐藏，且第 8+ 类目自动补入左栏
    const categoryAside = screen.getByLabelText("全部分类导航");
    expect(within(categoryAside).queryByText("展示陈列")).toBeNull();
    expect(within(categoryAside).queryByText("包装耗材")).toBeNull();
    expect(within(categoryAside).queryByText("商用设备")).toBeNull();
    expect(within(categoryAside).getByText("烘焙器具")).not.toBeNull();

    const banner = screen.getByTestId("hero-fullwidth-banner");
    expect(within(banner).queryByText("撤场设备")).toBeNull();
    expect(within(banner).queryByText("爆款耗材")).toBeNull();

    // 顶栏下拉菜单同步隐藏已停用的 PACKAGING / EQUIPMENT
    const heroHeader = screen.getByTestId("storefront-hero-header");
    fireEvent.click(
      within(heroHeader).getByRole("button", { name: "源头厂货" }),
    );
    expect(screen.queryByRole("menuitem", { name: "爆款包装耗材" })).toBeNull();

    // 通过「更多类目」点选第 9 项「烘焙器具」，已选芯片显示中文名且无原始英文码
    const moreBtn = screen.getByTestId("catalog-more-categories-btn");
    fireEvent.click(moreBtn);
    const morePanel = screen.getByTestId("catalog-more-categories-panel");
    fireEvent.click(within(morePanel).getByRole("button", { name: "烘焙器具" }));

    await waitFor(() => {
      expect(screen.getByText("类目：烘焙器具")).not.toBeNull();
      expect(screen.queryByText(/BAKERY|DISPLAY|EQUIPMENT|PACKAGING/)).toBeNull();
    });
  });

  it("filters disabled shop categories out of ShopView header and filter bar", async () => {
    const qc = createRegisteredQueryClient();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/shops/mer_01")) {
        return Response.json({
          merchantId: "mer_01",
          shopName: "测试自营仓",
          sellerType: "SELF_OPERATED",
          categories: ["GENERAL", "DISPLAY", "DISABLED_CAT"],
          pickupPoints: [],
        });
      }
      if (url.includes("/api/catalog")) {
        return Response.json({
          items: [sampleCatalog[0]],
          nextCursor: null,
        });
      }
      return Response.json({});
    });

    render(
      <QueryClientProvider client={qc}>
        <ShopView
          merchantId="mer_01"
          categories={[{ code: "GENERAL", name: "日用百货", enabled: true }]}
          categoriesLoaded
          onBackToMarket={() => undefined}
          onSelectProduct={() => undefined}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("测试自营仓")).not.toBeNull();
    expect(screen.queryByText("展示陈列")).toBeNull();
    expect(screen.queryByText("DISABLED_CAT")).toBeNull();
    expect(screen.queryByText("优选品类")).toBeNull();
  });
});

describe("Issue #586: WHOLESALE + SELF_OPERATED restricted mode removes factory & clearance copy", () => {
  it("leaves zero residual '源头工厂直供', '撤场设备', '源头厂货', or '企业清仓' in restricted mode", async () => {
    const qc = createRegisteredQueryClient();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({
          status: "UP",
          liveMode: false,
          pcStorefrontEnabled: true,
          enabledScenes: ["WHOLESALE"],
          allowedSellerTypes: ["SELF_OPERATED"],
        });
      }
      if (url.includes("/api/categories")) {
        return Response.json(nineCategories.slice(0, 7));
      }
      if (url.includes("/api/catalog")) {
        return Response.json({ items: sampleCatalog, nextCursor: null });
      }
      if (url.includes("/api/cart")) {
        return Response.json({
          id: "cart_1",
          version: 1,
          ownerId: buyerUser.id,
          items: [],
          merchantGroups: [],
        });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    render(
      <QueryClientProvider client={qc}>
        <StorefrontApp
          user={null}
          onUserChange={() => undefined}
          onSwitchWorkspace={() => undefined}
          onLogout={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    await screen.findByTestId("storefront-product-grid");

    // 顶栏菜单标题切为自营直采且无「源头工厂直供」
    const heroHeader = screen.getByTestId("storefront-hero-header");
    const selfOpTrigger = within(heroHeader).getByRole("button", {
      name: "自营直采",
    });
    fireEvent.click(selfOpTrigger);
    expect(screen.queryByText(/源头工厂直供/)).toBeNull();
    expect(screen.queryByText(/源头厂货/)).toBeNull();
    expect(screen.queryByText(/撤场设备/)).toBeNull();
    expect(screen.queryByText(/企业清仓/)).toBeNull();

    // 首屏场景卡动态切换为「自营严选」「商用设备」
    const banner = screen.getByTestId("hero-fullwidth-banner");
    expect(within(banner).getByText("自营严选")).not.toBeNull();
    expect(within(banner).getByText("商用设备")).not.toBeNull();

    // 常购清单在纯批发模式下隐藏「企业清仓」胶囊
    const restrictedCaps = resolveStorefrontCapabilities({
      enabledScenes: ["WHOLESALE"],
      allowedSellerTypes: ["SELF_OPERATED"],
    });
    expect(restrictedCaps.factorySellerEnabled).toBe(false);
    expect(restrictedCaps.selfOperatedOnly).toBe(true);

    vi.spyOn(storefrontApi, "loadFrequentItems").mockResolvedValue({
      items: [],
    });
    render(
      <QueryClientProvider client={qc}>
        <BuyerFrequentItemsTab
          userId={buyerUser.id}
          capabilities={restrictedCaps}
          onOpenProductById={() => undefined}
          onOpenShop={() => undefined}
          onReorder={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole("button", { name: "企业清仓" })).toBeNull();
  });
});

describe("Issues #587, #588, #604 & #611: Responsive layout, ShopView retry/favorites, ImageSearch reset, pickup sort, media & clock", () => {
  it("uses 2-char '自提' pill with whitespace-nowrap, w-[64px] floating rail, and xl 5-col Bento breakpoint", async () => {
    const qc = createRegisteredQueryClient();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({
          status: "UP",
          liveMode: false,
          pcStorefrontEnabled: true,
          enabledScenes: ["WHOLESALE", "CLEARANCE"],
          allowedSellerTypes: ["SELF_OPERATED", "FACTORY", "MERCHANT"],
        });
      }
      if (url.includes("/api/categories")) {
        return Response.json(nineCategories.slice(0, 7));
      }
      if (url.includes("/api/catalog")) {
        return Response.json({ items: sampleCatalog, nextCursor: null });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    render(
      <QueryClientProvider client={qc}>
        <StorefrontApp
          user={null}
          onUserChange={() => undefined}
          onSwitchWorkspace={() => undefined}
          onLogout={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    await screen.findByTestId("storefront-product-grid");
    const workbench = screen.getByLabelText("买家快捷工作台");
    expect(within(workbench).getByText("自提").className).toContain(
      "whitespace-nowrap",
    );
    expect(within(workbench).queryByText("自提点")).toBeNull();

    const bentoRow = screen.getByTestId("hero-bento-row");
    expect(bentoRow.className).toContain("lg:grid-cols-3");
    expect(bentoRow.className).toContain("xl:grid-cols-[224px_");

    const rail = screen.getByLabelText("快捷工具栏");
    expect(rail.className).toContain("w-[64px]");
  });

  it("recovers ShopView from HTTP 500 via reload button, enforces 80-char search limit, and forwards favorites", async () => {
    const qc = createRegisteredQueryClient();
    let shopCalls = 0;
    const onToggleFavorite = vi.fn();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/shops/mer_retry")) {
        shopCalls += 1;
        if (shopCalls === 1) {
          return Response.json(
            { error: { code: "INTERNAL_ERROR", message: "temp error" } },
            { status: 500 },
          );
        }
        return Response.json({
          merchantId: "mer_retry",
          shopName: "重试成功店铺",
          sellerType: "SELF_OPERATED",
          categories: ["GENERAL"],
          pickupPoints: [],
        });
      }
      if (url.includes("/api/catalog")) {
        return Response.json({
          items: [sampleCatalog[0]],
          nextCursor: null,
        });
      }
      return Response.json({});
    });

    render(
      <QueryClientProvider client={qc}>
        <ShopView
          merchantId="mer_retry"
          categories={nineCategories.slice(0, 7)}
          favoriteIds={new Set<string>()}
          onToggleFavorite={onToggleFavorite}
          onBackToMarket={() => undefined}
          onSelectProduct={() => undefined}
        />
      </QueryClientProvider>,
    );

    const retryBtn = await screen.findByRole("button", { name: "重新加载" });
    fireEvent.click(retryBtn);

    expect(await screen.findByText("重试成功店铺")).not.toBeNull();
    const searchInput = screen.getByPlaceholderText("搜本店商品…");
    expect(searchInput.getAttribute("maxLength")).toBe(
      String(SEARCH_KEYWORD_MAX_LENGTH),
    );

    const favBtn = screen.getByRole("button", {
      name: `收藏 ${sampleCatalog[0].title}`,
    });
    fireEvent.click(favBtn);
    expect(onToggleFavorite).toHaveBeenCalledWith(sampleCatalog[0]);
  });

  it("resets ImageSearchHelperModal transient state on close and enforces 80-char maxLength", () => {
    const onSearchKeyword = vi.fn();
    const { rerender } = render(
      <ImageSearchHelperModal
        open
        onClose={() => undefined}
        onSearchKeyword={onSearchKeyword}
      />,
    );

    const input = screen.getByPlaceholderText(
      /例如：加厚周转箱/,
    ) as HTMLInputElement;
    expect(input.getAttribute("maxLength")).toBe(
      String(SEARCH_KEYWORD_MAX_LENGTH),
    );
    fireEvent.change(input, { target: { value: "A".repeat(100) } });
    expect(input.value).toHaveLength(SEARCH_KEYWORD_MAX_LENGTH);

    rerender(
      <ImageSearchHelperModal
        open={false}
        onClose={() => undefined}
        onSearchKeyword={onSearchKeyword}
      />,
    );
    rerender(
      <ImageSearchHelperModal
        open
        onClose={() => undefined}
        onSearchKeyword={onSearchKeyword}
      />,
    );

    const reopenedInput = screen.getByPlaceholderText(
      /例如：加厚周转箱/,
    ) as HTMLInputElement;
    expect(reopenedInput.value).toBe("");
  });

  it("sorts pickup points naturally across compound Chinese numerals 一号 < 二号 < 十号 < 十一号 < 二十号", () => {
    const points: PickupPointItem[] = [
      { id: "p5", merchantId: "m1", name: "二十号物流仓", address: "A", contactPhone: "1" },
      { id: "p4", merchantId: "m1", name: "十一号总仓", address: "B", contactPhone: "2" },
      { id: "p3", merchantId: "m1", name: "十号分仓", address: "C", contactPhone: "3" },
      { id: "p2", merchantId: "m1", name: "二号门店", address: "D", contactPhone: "4" },
      { id: "p1", merchantId: "m1", name: "一号门店", address: "E", contactPhone: "5" },
    ];
    expect(sortPickupPoints(points).map((p) => p.name)).toEqual([
      "一号门店",
      "二号门店",
      "十号分仓",
      "十一号总仓",
      "二十号物流仓",
    ]);
  });

  it("avoids anonymous /api/media requests for non-purchasable frequent items, expired inquiries, and shares cached OrderPhoto URL", async () => {
    const qc = createRegisteredQueryClient();
    vi.spyOn(storefrontApi, "loadFrequentItems").mockResolvedValue({
      items: [
        {
          listingId: "lst_off_01",
          scene: "WHOLESALE",
          merchantId: "mer_01",
          merchantName: "自营仓",
          title: "已下架常购商品",
          image: "ev_hidden_01",
          unitPriceCents: 1200,
          minOrderQty: 1,
          available: 0,
          purchasable: false,
          purchaseCount: 3,
          totalQuantity: 10,
          lastPurchasedAt: "2026-04-01T10:00:00Z",
        },
      ],
    });

    const { container: freqContainer } = render(
      <QueryClientProvider client={qc}>
        <BuyerFrequentItemsTab
          userId={buyerUser.id}
          onOpenProductById={() => undefined}
          onOpenShop={() => undefined}
          onReorder={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("已下架常购商品")).not.toBeNull();
    expect(freqContainer.querySelector('img[src*="/api/media/"]')).toBeNull();

    const gateRef = { current: createKeyedActionGate() };
    const { container: inqContainer } = render(
      <QueryClientProvider client={qc}>
        <BuyerInquiriesTab
          actionGateRef={gateRef}
          initialInquirySubTab="quotes"
          quotes={[
            {
              id: "q_exp_1",
              version: 1,
              ownerId: buyerUser.id,
              merchantId: "mer_01",
              lotId: "lot_exp_1",
              saleMode: "TAKE_ALL",
              quantity: 1,
              goodsTotalCents: 50000,
              state: "EXPIRED",
              _lotTitle: "已过期清仓批次",
              _expired: true,
              _actionable: false,
            },
          ]}
          appointments={[]}
          shopsById={{}}
          listingImages={{ lot_exp_1: "ev_lot_1" }}
          quoteNowMs={Date.now()}
          onReload={async () => undefined}
          onBackToMarket={() => undefined}
          onOpenProductById={() => undefined}
          onCheckoutWithQuote={() => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );
    expect(inqContainer.querySelector('img[src*="/api/media/"]')).toBeNull();

    const sharedUrl = "blob:http://127.0.0.1/shared-order-media";
    const apiFetchSpy = vi
      .spyOn(api, "fetchOrderMediaObjectUrl")
      .mockResolvedValue(sharedUrl);
    vi.spyOn(api, "getCachedOrderMediaUrl").mockReturnValue(undefined);
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <OrderPhoto
          orderId="ord_shared_1"
          listingId="lst_off_01"
          disclosureSnapshot={JSON.stringify({ images: ["ev_snap_9"] })}
          title="历史订单快照"
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(apiFetchSpy).toHaveBeenCalledWith("ord_shared_1", "ev_snap_9");
    });
    unmount();
    // 缓存句柄所有权由 apiCore 管理，组件卸载不得暴力 revokeObjectURL
    expect(revokeSpy).not.toHaveBeenCalled();
  });

  it("advances BuyerCenterView appointment expiry clock automatically across requestedAt via useExpiryClock (#611)", async () => {
    vi.useFakeTimers();
    const baseTime = new Date("2026-05-01T10:00:00Z").getTime();
    vi.setSystemTime(baseTime);

    const qc = createRegisteredQueryClient();
    const soonIso = new Date(baseTime + 3000).toISOString();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=appointments")) {
        return Response.json({
          items: [
            {
              id: "apt_clock_1",
              version: 1,
              ownerId: buyerUser.id,
              merchantId: "mer_01",
              lotId: "lot_clock_1",
              requestedAt: soonIso,
              state: "REQUESTED",
              _lotTitle: "即将过时看货设备",
            },
          ],
          nextCursor: null,
        });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    render(
      <QueryClientProvider client={qc}>
        <BuyerCenterView
          userId={buyerUser.id}
          activeTab="quotes"
          initialInquirySubTab="appointments"
          onTabChange={() => undefined}
          onBackToMarket={() => undefined}
          onOpenShop={() => undefined}
          onOpenProductById={() => undefined}
          onPayOrder={() => undefined}
          onCheckoutWithQuote={() => undefined}
          onReorder={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(screen.getByText("即将过时看货设备")).not.toBeNull();
    expect(screen.queryByText("预约已过期")).toBeNull();

    // 推进时钟跨过 requestedAt，useExpiryClock 触发自动翻转
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500);
    });
    expect(screen.getByText("预约已过期")).not.toBeNull();
  });
});
