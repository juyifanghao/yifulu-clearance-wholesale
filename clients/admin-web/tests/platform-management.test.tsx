import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlatformWorkspaceContent } from "../src/app/PlatformWorkspaceContent";
import {
  ConsoleLayout,
  resolveConsoleSectionBadges,
} from "../src/components/console/ConsoleLayout";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { resolveAccessContext } from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { PlatformDashboard } from "../src/pages/Dashboards";
import { ProductPage } from "../src/pages/Products";
import { MerchantsPage } from "../src/pages/management/MerchantsPage";
import { PermissionsPage } from "../src/pages/management/PermissionsPage";
import type { DashboardSummary, LiveUser, PlatformSection } from "../src/types";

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

function createDeferred<T>() {
  let resolvePromise: (value: T | PromiseLike<T>) => void = () => undefined;
  let rejectPromise: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

const platformAdminUser: LiveUser = {
  id: "usr_plat_admin",
  login: "platform_admin",
  roles: ["ADMIN"],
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

const platformAccess = resolveAccessContext({
  workspace: "platform",
  liveUser: platformAdminUser,
});

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

describe("Wave F3: ConsoleLayout Dual-Surface Shell & Lightweight Badges", () => {
  it("computes sidebar badges purely from dashboardSummary and renders ConsoleLayout navigation without 10-page serial order loops", async () => {
    const summary: DashboardSummary = {
      scope: "platform",
      window: "7d",
      pendingMerchantReviews: 3,
      pendingClearanceReviews: 5,
      pendingWholesaleReviews: 2,
      pendingShipments: 7,
      disputedAfterSales: 4,
      pendingPayments: 2,
      pendingRefunds: 1,
      openReconciliations: 0,
      pendingInvoices: 1,
      pendingWxShipments: 0,
    };

    const platformBadges = resolveConsoleSectionBadges("platform", summary);
    expect(platformBadges).toEqual({
      merchants: 3,
      clearance: 5,
      wholesale: 2,
      orders: 7,
      aftersales: 4,
      finance: 4,
    });

    const merchantBadges = resolveConsoleSectionBadges("merchant", {
      scope: "merchant",
      pendingShipments: 6,
      pendingQuotes: 2,
      pendingAfterSales: 1,
    });
    expect(merchantBadges).toEqual({
      orders: 6,
      quotes: 2,
      aftersales: 1,
    });

    let ordersQueryCalls = 0;
    let dashboardCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/dashboard?scope=platform")) {
        dashboardCalls += 1;
        return Response.json({ data: summary });
      }
      if (url.includes("view=orders")) {
        ordersQueryCalls += 1;
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (url.includes("view=roles") || url.includes("view=roleBindings")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (url.includes("view=merchants")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (url.endsWith("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    const access = platformAccess;
    const sectionChanges: PlatformSection[] = [];

    render(
      <QueryClientProvider client={queryClient}>
        <PlatformWorkspaceContent
          workspaceScopeKey="platform:usr_plat_admin"
          section="permissions"
          access={access}
          liveUser={platformAdminUser}
          availableWorkspaces={["platform", "merchant", "buyer"]}
          onWorkspaceChange={vi.fn()}
          onSectionChange={(next) => sectionChanges.push(next)}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(dashboardCalls).toBe(1);
    });
    // 核心性能验收：打开非订单页面时，侧栏角标仅消费轻量 dashboardSummary，绝不触发 10 页 1,000 单串行拉取
    expect(ordersQueryCalls).toBe(0);

    expect(
      await screen.findByText(
        "管理岗位角色定义、细粒度操作权限矩阵与成员账号授权绑定",
        {},
        { timeout: 6000 },
      ),
    ).toBeTruthy();

    const merchantsMenuItem = screen.getByText("商家管理");
    fireEvent.click(merchantsMenuItem);
    expect(sectionChanges).toContain("merchants");

    cleanup();

    // 同时验证商家面橙色主题切换不报错
    const onMerchantSection = vi.fn();
    render(
      <ConsoleLayout
        surface="merchant"
        section="dashboard"
        access={access}
        availableWorkspaces={["platform", "merchant"]}
        userName="义乌源头百货厂"
        userRoleLabel="商家主理人"
        dashboardSummary={{ scope: "merchant", pendingShipments: 2 }}
        onWorkspaceChange={vi.fn()}
        onSectionChange={onMerchantSection}
      >
        <div>商家内容区占位</div>
      </ConsoleLayout>,
    );
    expect(screen.getByText("商家内容区占位")).toBeTruthy();
  });
});

describe("Wave F3: PlatformDashboard Autonomous Query & Window Switch", () => {
  it("renders Ant Design v6 KPI cards, combo trend chart, and switches 7d/30d summary window", async () => {
    const requestedWindows: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/dashboard?scope=platform")) {
        const parsed = new URL(url, "http://localhost");
        const win = parsed.searchParams.get("window") ?? "7d";
        requestedWindows.push(win);
        return Response.json({
          data: {
            scope: "platform",
            window: win,
            paidGmvCents: win === "30d" ? 9800000 : 2560000,
            paidOrders: win === "30d" ? 84 : 23,
            activeMerchants: 12,
            pendingMerchantReviews: 2,
            publishedClearanceListings: 18,
            publishedWholesaleListings: 34,
            pendingClearanceReviews: 1,
            pendingWholesaleReviews: 2,
            pendingShipments: 4,
            disputedAfterSales: 1,
            dailySales: [
              { date: "2026-12-08", amountCents: 1200000, orderCount: 11 },
              { date: "2026-12-09", amountCents: 1360000, orderCount: 12 },
            ],
          },
        });
      }
      if (url.includes("view=orders")) {
        return Response.json({
          data: {
            items: [
              {
                id: "ord_7001",
                merchantId: "mer_01",
                buyerId: "usr_buyer_01",
                buyerName: "陈采购",
                totalAmountCents: 128000,
                paymentStatus: "PAID",
                fulfillmentStatus: "UNFULFILLED",
                deliveryMethod: "EXPRESS",
                createdAt: "2026-12-09T02:30:00Z",
                lines: [
                  {
                    lineId: "ln_1",
                    title: "商用电磁炉 3500W",
                    quantity: 4,
                    unitPriceCents: 32000,
                  },
                ],
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("/api/shops/mer_01")) {
        return Response.json({
          data: { merchantId: "mer_01", shopName: "顺德商用厨电厂" },
        });
      }
      if (url.includes("view=listings")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      return Response.json({ data: {} });
    });

    function Harness() {
      const [win, setWin] = useState<"7d" | "30d">("7d");
      return (
        <PlatformDashboard
          liveUserId={platformAdminUser.id}
          access={platformAccess}
          windowValue={win}
          onWindowChange={setWin}
          onNavigate={vi.fn()}
        />
      );
    }

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <Harness />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("经营概览")).toBeTruthy();
    expect(await screen.findByText("23 笔成交")).toBeTruthy();
    expect(await screen.findByText("商用电磁炉 3500W")).toBeTruthy();

    fireEvent.click(screen.getByText("近 30 天"));
    expect(await screen.findByText("84 笔成交")).toBeTruthy();
    expect(requestedWindows).toEqual(["7d", "30d"]);
  });
});

describe("Wave F3: MerchantsPage, ProductPage & PermissionsPage Mutations", () => {
  it("MerchantsPage blocks rapid double-click on merchant.review via useCommandMutation and auto-invalidates merchants cache", async () => {
    let approved = false;
    let merchantsQueryCount = 0;
    const reviewCommands: unknown[] = [];
    const reviewDeferred = createDeferred<Response>();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.endsWith("/api/health")) {
        return Response.json({
          data: {
            status: "UP",
            liveMode: false,
            allowedSellerTypes: ["MERCHANT", "FACTORY", "SELF_OPERATED"],
          },
        });
      }

      if (url.includes("view=merchants")) {
        merchantsQueryCount += 1;
        return Response.json({
          data: {
            items: [
              {
                id: "mer_pending_01",
                legalName: "泉州源头鞋服制造厂",
                ownerId: "usr_owner_88",
                servicePhone: "13900139000",
                categories: ["APPAREL"],
                state: approved ? "ACTIVE" : "APPLIED",
                sellerType: approved ? "FACTORY" : "MERCHANT",
                createdAt: "2026-12-08T08:00:00Z",
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.includes("view=listings") || url.includes("view=orders")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }

      if (url.endsWith("/api/commands/merchant.review")) {
        reviewCommands.push(JSON.parse(String(init?.body ?? "{}")));
        return reviewDeferred.promise;
      }

      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    const onNotify = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <MerchantsPage
            liveUserId={platformAdminUser.id}
            access={platformAccess}
            onNotify={onNotify}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("泉州源头鞋服制造厂")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "审核准入" }));
    expect(
      await screen.findByText("商家准入审核 · 泉州源头鞋服制造厂"),
    ).toBeTruthy();

    fireEvent.click(screen.getByText("源头工厂"));

    const confirmBtn = screen.getByRole("button", {
      name: /确认准入通过并生效/,
    });

    // 连续同步双击，验证 useCommandMutation inFlightRef 互斥锁只发一次命令
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(reviewCommands).toHaveLength(1);
    });
    expect(reviewCommands[0]).toMatchObject({
      merchantId: "mer_pending_01",
      approve: true,
      sellerType: "FACTORY",
    });

    approved = true;
    await act(async () => {
      reviewDeferred.resolve(
        Response.json({
          txOutcome: "COMMITTED",
          data: {
            id: "mer_pending_01",
            legalName: "泉州源头鞋服制造厂",
            ownerId: "usr_owner_88",
            categories: ["APPAREL"],
            state: "ACTIVE",
            sellerType: "FACTORY",
          },
        }),
      );
      await reviewDeferred.promise;
    });

    await waitFor(() => {
      expect(merchantsQueryCount).toBeGreaterThanOrEqual(2);
    });
    expect(await screen.findByText("变更类型")).toBeTruthy();
  });

  it("ProductPage + CategoryDictionaryModal saves category with double-click mutex and refreshes category list", async () => {
    let savedNewCategory = false;
    let categoriesFetchCount = 0;
    const categoryCommands: unknown[] = [];
    const saveCategoryDeferred = createDeferred<Response>();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("view=listings")) {
        return Response.json({
          data: {
            items: [
              {
                id: "lst_101",
                scene: "CLEARANCE",
                targetId: "lot_101",
                stockId: "stk_101",
                merchantId: "mer_01",
                category: "HARDWARE",
                status: "PENDING_REVIEW",
                _merchantName: "永康五金源头仓",
                _sellerType: "FACTORY",
                _merchantActive: true,
                _detail: {
                  id: "lot_101",
                  title: "工业级角磨机整箱清仓",
                  category: "HARDWARE",
                  priceCents: 6900,
                  originalPriceCents: 12900,
                  minOrderQty: 10,
                  unit: "台",
                },
                _inventory: {
                  id: "stk_101",
                  availableQty: 120,
                  reservedQty: 0,
                },
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.endsWith("/api/categories") || url.includes("view=categories")) {
        categoriesFetchCount += 1;
        const base = [
          {
            code: "HARDWARE",
            name: "五金工具",
            parentCode: "",
            scenes: ["CLEARANCE", "WHOLESALE"],
            sortOrder: 10,
            enabled: true,
          },
        ];
        if (savedNewCategory) {
          base.push({
            code: "OFFICE_SUPPLIES",
            name: "办公文具",
            parentCode: "",
            scenes: ["CLEARANCE", "WHOLESALE"],
            sortOrder: 20,
            enabled: true,
          });
        }
        return url.endsWith("/api/categories")
          ? Response.json({ data: base })
          : Response.json({ data: { items: base, nextCursor: null } });
      }

      if (url.endsWith("/api/commands/category.save")) {
        categoryCommands.push(JSON.parse(String(init?.body ?? "{}")));
        return saveCategoryDeferred.promise;
      }

      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <ProductPage
            mode="clearance"
            isPlatform
            liveUserId={platformAdminUser.id}
            access={platformAccess}
            onNotify={vi.fn()}
            onNavigate={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("工业级角磨机整箱清仓")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /类目管理/ }));
    expect(await screen.findByText("平台商品类目管理")).toBeTruthy();
    expect(await screen.findByText("HARDWARE")).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText("例如：五金工具"), {
      target: { value: "办公文具" },
    });
    fireEvent.change(
      screen.getByPlaceholderText("大写英文标识，如 HARDWARE"),
      {
        target: { value: "OFFICE_SUPPLIES" },
      },
    );

    const saveBtn = screen.getByRole("button", { name: /保存类目/ });
    fireEvent.click(saveBtn);
    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(categoryCommands).toHaveLength(1);
    });
    expect(categoryCommands[0]).toMatchObject({
      code: "OFFICE_SUPPLIES",
      name: "办公文具",
    });

    savedNewCategory = true;
    const prevCategoryFetches = categoriesFetchCount;
    await act(async () => {
      saveCategoryDeferred.resolve(
        Response.json({
          txOutcome: "COMMITTED",
          data: {
            code: "OFFICE_SUPPLIES",
            name: "办公文具",
            parentCode: "",
            scenes: ["CLEARANCE", "WHOLESALE"],
            sortOrder: 20,
            enabled: true,
            version: 1,
          },
        }),
      );
      await saveCategoryDeferred.promise;
    });

    await waitFor(() => {
      expect(categoriesFetchCount).toBeGreaterThan(prevCategoryFetches);
    });
    expect(await screen.findByText("OFFICE_SUPPLIES")).toBeTruthy();
  });

  it("PermissionsPage loads RBAC roles & bindings and creates a custom role with double-click mutex", async () => {
    let customRoleCreated = false;
    let rolesQueryCount = 0;
    const roleCreateCommands: unknown[] = [];
    const createRoleDeferred = createDeferred<Response>();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("view=roles")) {
        rolesQueryCount += 1;
        const items = [
          {
            id: "role_auditor_1",
            code: "MERCHANT_REVIEWER",
            name: "商家准入审核员",
            scopeType: "PLATFORM",
            scopeId: "GLOBAL",
            permissions: ["platform.merchant.read", "platform.merchant.review"],
            enabled: true,
          },
        ];
        if (customRoleCreated) {
          items.push({
            id: "role_catalog_2",
            code: "CATALOG_INSPECTOR",
            name: "商品巡检专员",
            scopeType: "PLATFORM",
            scopeId: "GLOBAL",
            permissions: ["platform.catalog.manage"],
            enabled: true,
          });
        }
        return Response.json({ data: { items, nextCursor: null } });
      }

      if (url.includes("view=roleBindings")) {
        return Response.json({
          data: {
            items: [
              {
                id: "rb_1",
                ownerId: "usr_staff_01",
                _ownerLogin: "auditor_zhang",
                _ownerStatus: "ACTIVE",
                roleId: "role_auditor_1",
                scopeType: "PLATFORM",
                scopeId: "GLOBAL",
                enabled: true,
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.includes("view=merchants")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }

      if (url.endsWith("/api/commands/role.create")) {
        roleCreateCommands.push(JSON.parse(String(init?.body ?? "{}")));
        return createRoleDeferred.promise;
      }

      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <PermissionsPage
            isPlatform
            access={platformAccess}
            liveUser={platformAdminUser}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      (await screen.findAllByText("商家准入审核员")).length,
    ).toBeGreaterThanOrEqual(1);
    expect(await screen.findByText("auditor_zhang")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /新建角色/ }));
    expect(await screen.findByPlaceholderText("例如：商品巡检专员")).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText("例如：商品巡检专员"), {
      target: { value: "商品巡检专员" },
    });
    fireEvent.change(
      screen.getByPlaceholderText("大写英文，如 CATALOG_AUDITOR"),
      {
        target: { value: "CATALOG_INSPECTOR" },
      },
    );

    const createBtn = screen.getByRole("button", { name: /创建角色/ });
    fireEvent.click(createBtn);
    fireEvent.click(createBtn);
    await waitFor(() => {
      expect(roleCreateCommands).toHaveLength(1);
    });
    expect(roleCreateCommands[0]).toMatchObject({
      code: "CATALOG_INSPECTOR",
      name: "商品巡检专员",
    });

    customRoleCreated = true;
    const beforeCount = rolesQueryCount;
    await act(async () => {
      createRoleDeferred.resolve(
        Response.json({
          txOutcome: "COMMITTED",
          data: {
            id: "role_catalog_2",
            code: "CATALOG_INSPECTOR",
            name: "商品巡检专员",
            scopeType: "PLATFORM",
            scopeId: "GLOBAL",
            permissions: ["platform.catalog.manage"],
            enabled: true,
          },
        }),
      );
      await createRoleDeferred.promise;
    });

    await waitFor(() => {
      expect(rolesQueryCount).toBeGreaterThan(beforeCount);
    });
    expect(await screen.findByText("商品巡检专员")).toBeTruthy();
  });
});
