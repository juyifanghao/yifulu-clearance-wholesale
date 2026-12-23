import { StrictMode, useState } from "react";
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
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { QuickSearchBar } from "../src/components/ui/QuickSearchBar";
import {
  resolveAccessContext,
  type AccessContext,
} from "../src/domain/accessControl";
import { buildPlatformDashboardViewModel } from "../src/domain/platformDashboardModel";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { useSearchSeedAutoPageLoad } from "../src/hooks/useSearchSeedAutoPageLoad";
import { PlatformDashboard } from "../src/pages/Dashboards";
import { ProductPage } from "../src/pages/Products";
import { OrderMiniTable } from "../src/pages/dashboards/OrderMiniTable";
import { PlatformCatalogPanel } from "../src/pages/dashboards/PlatformDashboardPanels";
import { matchesShippingOrderQuery } from "../src/pages/merchant/shipping/shippingPageModel";
import { searchPublishedCatalogQuickHits } from "../src/queries/platform/platformCatalogQueries";
import type { DashboardSummary, LiveUser, Product } from "../src/types";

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

function makePlatformAccess(
  permissions: string[],
  roles: string[] = ["ADMIN"],
): AccessContext {
  const user: LiveUser = {
    id: "usr_plat_test",
    login: "plat_test",
    roles,
    workspaces: ["platform"],
    platformRoles: roles,
    permissions,
    merchants: [],
    suppliers: [],
  };
  return resolveAccessContext({ workspace: "platform", liveUser: user });
}

function makeMerchantAccess(permissions: string[], owner = false): AccessContext {
  const merchant = {
    id: "mch_01",
    name: "测试批发店",
    state: "ACTIVE" as const,
    owner,
    roles: owner ? ["OWNER"] : ["STAFF"],
    permissions,
  };
  const user: LiveUser = {
    id: "usr_mch_test",
    login: "mch_test",
    roles: [],
    workspaces: ["merchant"],
    platformRoles: [],
    permissions: [],
    merchants: [merchant],
    suppliers: [],
  };
  return resolveAccessContext({
    workspace: "merchant",
    liveUser: user,
    currentMerchant: merchant,
  });
}

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("#783: Single-scene platform dashboard alignment", () => {
  it("uses enabled scene pending count and adapts catalog panel title when ENABLED_SCENES=WHOLESALE", () => {
    const access = makePlatformAccess([
      "platform.clearance.review",
      "platform.wholesale.review",
      "platform.catalog.manage",
    ]);
    const summary: DashboardSummary = {
      scope: "platform",
      merchantId: "",
      window: "7d",
      generatedAt: "2026-12-19T02:39:00Z",
      windowStart: "2026-12-12T02:39:00Z",
      pendingListingReviews: 5,
      pendingClearanceReviews: 2,
      pendingWholesaleReviews: 3,
      publishedClearanceListings: 4,
      publishedWholesaleListings: 6,
      publishedByCategory: { OFFICE: 6 },
    };

    const singleSceneVm = buildPlatformDashboardViewModel({
      products: [],
      summary,
      access,
      enabledScenes: ["WHOLESALE"],
      windowValue: "7d",
    });

    const pendingCard = singleSceneVm.statCards.find(
      (card) => card.key === "pendingProducts",
    );
    expect(pendingCard?.value).toBe("3");
    expect(pendingCard?.delta).toBe("批发待审 3 款");
    expect(
      singleSceneVm.todoItems.find((item) => item.key === "products")?.countLabel,
    ).toBe("3");
    expect(
      singleSceneVm.catalogPanel.pills.find((pill) => pill.key === "pending")
        ?.count,
    ).toBe(3);
    expect(singleSceneVm.catalogPanel.title).toBe("在售商品与热门类目分布");

    const dualSceneVm = buildPlatformDashboardViewModel({
      products: [],
      summary,
      access,
      enabledScenes: ["CLEARANCE", "WHOLESALE"],
      windowValue: "7d",
    });
    expect(dualSceneVm.catalogPanel.title).toBe("双板块与热门类目分布");
  });
});

describe("#784: Full-DB category aggregation, cold-start label hydration & narrow-card pills", () => {
  it("prefers authoritative summary.publishedByCategory over truncated first-page products", () => {
    const access = makePlatformAccess(["platform.catalog.manage"]);
    const firstPageSlice: Product[] = [
      {
        id: "p_1",
        title: "测试商品",
        mode: "clearance",
        status: "PUBLISHED",
        merchantId: "m_1",
        merchantName: "测试商家",
        category: "GENERAL",
        price: 100,
        stock: 10,
        sold: 0,
        updatedAt: "2026-12-19 10:00",
        cover: "测",
        accent: "orange",
      },
    ];
    const vm = buildPlatformDashboardViewModel({
      products: firstPageSlice,
      summary: {
        scope: "platform",
        merchantId: "",
        window: "7d",
        generatedAt: "2026-12-19T02:39:00Z",
        windowStart: "2026-12-12T02:39:00Z",
        publishedClearanceListings: 6,
        publishedWholesaleListings: 22,
        publishedByCategory: {
          OFFICE: 12,
          HARDWARE: 8,
          COLD_CHAIN: 5,
          PACKAGING: 3,
        },
      },
      categoryLabels: new Map([["COLD_CHAIN", "冷链商用冰柜"]]),
      access,
      enabledScenes: ["CLEARANCE", "WHOLESALE"],
      windowValue: "7d",
    });

    expect(vm.catalogPanel.categories).toEqual([
      { label: "办公文具", total: 12 },
      { label: "五金工具", total: 8 },
      { label: "冷链商用冰柜", total: 5 },
      { label: "包装耗材", total: 3 },
    ]);
  });

  it("re-renders custom category code into Chinese label when /api/categories resolves after /api/dashboard", async () => {
    const categoriesDeferred = createDeferred<Response>();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/dashboard?scope=platform")) {
        return Response.json({
          data: {
            scope: "platform",
            merchantId: "",
            window: "7d",
            generatedAt: "2026-12-19T02:39:00Z",
            windowStart: "2026-12-12T02:39:00Z",
            publishedClearanceListings: 2,
            publishedWholesaleListings: 3,
            publishedByCategory: {
              COLD_FREEZER_X: 5,
            },
          },
        });
      }
      if (url.endsWith("/api/categories")) {
        return categoriesDeferred.promise;
      }
      if (url.includes("view=categories")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (url.includes("view=listings") || url.includes("view=orders")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <PlatformDashboard
            liveUserId="usr_admin_cold"
            access={makePlatformAccess([
              "platform.catalog.manage",
              "platform.order.read",
            ])}
            windowValue="7d"
            onNavigate={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText("扩展类目（COLD_FREEZER_X）"),
    ).toBeTruthy();

    await act(async () => {
      categoriesDeferred.resolve(
        Response.json({
          data: [
            {
              code: "COLD_FREEZER_X",
              name: "冷链商用冰柜",
              scenes: ["WHOLESALE"],
              enabled: true,
              sortOrder: 1,
            },
          ],
        }),
      );
    });

    expect(await screen.findByText("冷链商用冰柜")).toBeTruthy();
    expect(screen.queryByText("扩展类目（COLD_FREEZER_X）")).toBeNull();
  });

  it("uses narrow-column responsive grid classes on PlatformCatalogPanel pills", () => {
    const { container } = render(
      <ConsoleThemeProvider surface="platform">
        <PlatformCatalogPanel
          catalogPanel={{
            title: "双板块与热门类目分布",
            authorized: true,
            canNavigateProducts: true,
            unauthorizedMessage: "",
            pills: [
              {
                key: "clearance",
                label: "企业清仓在售",
                count: 6,
                className: "",
              },
              {
                key: "wholesale",
                label: "批发市场在售",
                count: 22,
                className: "",
              },
              {
                key: "pending",
                label: "待审商品",
                count: 3,
                className: "",
              },
            ],
            categories: [],
            maxCategoryTotal: 1,
            emptyCategoriesMessage: "",
          }}
          onNavigate={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    const grid = container.querySelector(".xl\\:grid-cols-1");
    expect(grid).toBeTruthy();
    expect(grid?.className).toContain("2xl:grid-cols-3");
  });
});

describe("#785: QuickSearchBar RBAC hiding, dynamic placeholder & cross-page search", () => {
  it("hides QuickSearchBar completely and does not hijack Ctrl+K or '/' for zero-domain roles (FINANCE / staff-only merchant)", () => {
    const financeAccess = makePlatformAccess(
      ["platform.payment.verify", "platform.reconciliation.read"],
      ["FINANCE"],
    );
    const { container } = render(
      <QuickSearchBar
        workspace="platform"
        access={financeAccess}
        onNavigate={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();

    const ctrlK = new KeyboardEvent("keydown", {
      key: "k",
      ctrlKey: true,
      cancelable: true,
    });
    window.dispatchEvent(ctrlK);
    expect(ctrlK.defaultPrevented).toBe(false);

    const slash = new KeyboardEvent("keydown", {
      key: "/",
      cancelable: true,
    });
    window.dispatchEvent(slash);
    expect(slash.defaultPrevented).toBe(false);

    cleanup();
    const staffOnlyMerchant = makeMerchantAccess(["merchant.staff.manage"]);
    const { container: merchantContainer } = render(
      <QuickSearchBar
        workspace="merchant"
        access={staffOnlyMerchant}
        onNavigate={vi.fn()}
      />,
    );
    expect(merchantContainer.firstChild).toBeNull();
  });

  it("adapts placeholder to permitted search domains for partial roles", () => {
    const supportAccess = makePlatformAccess(
      ["platform.order.read", "platform.aftersales.decide"],
      ["SUPPORT"],
    );
    render(
      <QuickSearchBar
        workspace="platform"
        access={supportAccess}
        onNavigate={vi.fn()}
      />,
    );
    expect(
      (screen.getByLabelText("全局快捷搜索") as HTMLInputElement).placeholder,
    ).toBe("搜索订单…");

    cleanup();
    const reviewerAccess = makePlatformAccess(
      [
        "platform.merchant.review",
        "platform.clearance.review",
        "platform.wholesale.review",
      ],
      ["REVIEWER"],
    );
    render(
      <QuickSearchBar
        workspace="platform"
        access={reviewerAccess}
        onNavigate={vi.fn()}
      />,
    );
    expect(
      (screen.getByLabelText("全局快捷搜索") as HTMLInputElement).placeholder,
    ).toBe("搜索商品或商家…");
  });

  it("fetches page-2+ published products from /api/catalog, prevents stale-hit Enter race, deduplicates by ID before truncating, and routes order hints to orders", async () => {
    const onNavigate = vi.fn();
    const onSelectSearch = vi.fn();
    const adminAccess = makePlatformAccess([
      "platform.catalog.manage",
      "platform.order.read",
      "platform.merchant.review",
    ]);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/catalog?") && url.includes(encodeURIComponent("复印纸"))) {
        return Response.json({
          data: {
            items: [
              {
                id: "off_local_1",
                scene: "WHOLESALE",
                merchantId: "mch_01",
                merchantName: "本地已缓存店",
                title: "A4 70g 办公复印纸 5包/箱",
                category: "OFFICE",
                priceCents: 9800,
              },
              {
                id: "off_page2_101",
                scene: "WHOLESALE",
                merchantId: "mch_02",
                merchantName: "晨光文具批发行",
                title: "A4 70g 办公复印纸 5包/箱",
                category: "OFFICE",
                priceCents: 9600,
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const localDuplicateProduct: Product = {
      id: "off_local_1",
      listingId: "off_local_1",
      title: "A4 70g 办公复印纸 5包/箱",
      mode: "wholesale",
      status: "PUBLISHED",
      merchantId: "mch_01",
      merchantName: "本地已缓存店",
      category: "OFFICE",
      price: 98,
      stock: 50,
      sold: 0,
      updatedAt: "2026-12-19 10:00",
      cover: "A",
      accent: "blue",
    };

    render(
      <QuickSearchBar
        workspace="platform"
        access={adminAccess}
        products={[localDuplicateProduct]}
        orders={[]}
        merchants={[]}
        hasMore
        onSearchRemoteProducts={(keyword, options) =>
          searchPublishedCatalogQuickHits({
            keyword,
            surface: "platform",
            scene: options.scene,
            signal: options.signal,
          })
        }
        onNavigate={onNavigate}
        onSelectSearch={onSelectSearch}
      />,
    );

    const input = screen.getByLabelText("全局快捷搜索");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "复印纸" } });

    // Both local (off_local_1) and same-title different-ID remote (off_page2_101) must be kept
    await screen.findByRole("option", { name: /晨光文具批发行/ });
    expect(screen.getAllByRole("option").length).toBe(2);

    // Changing input must immediately clear previous remote hits during 200ms debounce (no stale Enter hijack)
    fireEvent.change(input, { target: { value: "ORD_PAGE2_999" } });
    expect(screen.queryByRole("option", { name: /晨光文具批发行/ })).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onNavigate).not.toHaveBeenCalled();

    // After remote search finishes empty, Enter routes order-shaped keywords to orders (not products)
    await screen.findByText(/在订单列表查找「ORD_PAGE2_999」/);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectSearch).toHaveBeenCalledWith("orders", "ORD_PAGE2_999");
    expect(onNavigate).toHaveBeenCalledWith("orders");

    // 11-digit mobile also routes Enter to orders
    onNavigate.mockClear();
    onSelectSearch.mockClear();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "13800138000" } });
    await screen.findByText(/在订单列表查找「13800138000」/);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectSearch).toHaveBeenCalledWith("orders", "13800138000");
    expect(onNavigate).toHaveBeenCalledWith("orders");

    // General keyword routes Enter to products
    onNavigate.mockClear();
    onSelectSearch.mockClear();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "钢制货架" } });
    await screen.findByText(/在商品列表查找「钢制货架」/);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectSearch).toHaveBeenCalledWith("products", "钢制货架");
    expect(onNavigate).toHaveBeenCalledWith("products");
  });

  it("exposes both wholesale and clearance jump targets in merchant dual-scene mode and hydrates categoryLabels without re-fetching", async () => {
    const onNavigate = vi.fn();
    const onSelectSearch = vi.fn();
    const onSearchRemoteProducts = vi.fn(async (keyword: string) => {
      if (keyword !== "冷链") return [];
      return [
        {
          id: "off_dup_1",
          mode: "wholesale" as const,
          title: "冷链风幕柜",
          category: "COLD_CHAIN_M",
          merchantName: "测试批发店",
          price: 1999,
        },
        {
          id: "off_dup_2",
          mode: "wholesale" as const,
          title: "冷链展示柜",
          category: "COLD_CHAIN_M",
          merchantName: "测试批发店",
          price: 2999,
        },
        {
          id: "off_new_3",
          mode: "wholesale" as const,
          title: "冷链卧式冰柜",
          category: "COLD_CHAIN_M",
          merchantName: "测试批发店",
          price: 3999,
        },
        {
          id: "lot_new_4",
          mode: "clearance" as const,
          title: "冷链清仓冰柜批",
          category: "COLD_CHAIN_M",
          merchantName: "测试批发店",
          price: 1500,
        },
        {
          id: "lot_new_5",
          mode: "clearance" as const,
          title: "冷链第五款",
          category: "COLD_CHAIN_M",
          merchantName: "测试批发店",
          price: 1200,
        },
      ];
    });
    const merchantOwner = makeMerchantAccess([], true);
    const localTwo: Product[] = [
      {
        id: "off_dup_1",
        listingId: "off_dup_1",
        title: "冷链风幕柜",
        mode: "wholesale",
        status: "PUBLISHED",
        merchantId: "mch_01",
        merchantName: "测试批发店",
        category: "COLD_CHAIN_M",
        price: 1999,
        stock: 5,
        sold: 0,
        updatedAt: "2026-12-19 10:00",
        cover: "冷",
        accent: "blue",
      },
      {
        id: "off_dup_2",
        listingId: "off_dup_2",
        title: "冷链展示柜",
        mode: "wholesale",
        status: "PUBLISHED",
        merchantId: "mch_01",
        merchantName: "测试批发店",
        category: "COLD_CHAIN_M",
        price: 2999,
        stock: 5,
        sold: 0,
        updatedAt: "2026-12-19 10:00",
        cover: "冷",
        accent: "blue",
      },
    ];

    const { rerender } = render(
      <QuickSearchBar
        workspace="merchant"
        access={merchantOwner}
        enabledScenes={["CLEARANCE", "WHOLESALE"]}
        products={localTwo}
        hasMore
        onSearchRemoteProducts={onSearchRemoteProducts}
        onNavigate={onNavigate}
        onSelectSearch={onSelectSearch}
      />,
    );

    const input = screen.getByLabelText("全局快捷搜索");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "冷链" } });

    // 2 local + 5 remote (2 overlapping IDs) -> dedup BEFORE truncating to 4 surfaces off_new_3 & lot_new_4
    await screen.findByRole("option", { name: /冷链清仓冰柜批/ });
    expect(screen.getAllByRole("option").length).toBe(4);
    expect(onSearchRemoteProducts).toHaveBeenCalledTimes(1);

    // Updating categoryLabels re-renders Chinese category label without re-invoking remote fetch
    rerender(
      <QuickSearchBar
        workspace="merchant"
        access={merchantOwner}
        enabledScenes={["CLEARANCE", "WHOLESALE"]}
        products={localTwo}
        hasMore
        categoryLabels={new Map([["COLD_CHAIN_M", "商用冷链设备"]])}
        onSearchRemoteProducts={onSearchRemoteProducts}
        onNavigate={onNavigate}
        onSelectSearch={onSelectSearch}
      />,
    );
    expect(screen.getAllByText(/商用冷链设备/).length).toBeGreaterThanOrEqual(4);
    expect(onSearchRemoteProducts).toHaveBeenCalledTimes(1);

    // Empty-hit fallback in merchant dual-scene mode exposes BOTH wholesale & clearance list jumps
    fireEvent.change(input, { target: { value: "撤场清仓批99" } });
    expect(
      await screen.findByRole("button", { name: /在批发商品列表查找「撤场清仓批99」/ }),
    ).toBeTruthy();
    const clearanceJump = screen.getByRole("button", {
      name: /在清仓批次列表查找「撤场清仓批99」/,
    });
    fireEvent.click(clearanceJump);
    expect(onSelectSearch).toHaveBeenCalledWith("clearance", "撤场清仓批99");
    expect(onNavigate).toHaveBeenCalledWith("clearance");
  });

  it("useSearchSeedAutoPageLoad respects StrictMode lock, maxPages cap, isError stop, and manual query override", async () => {
    const fetchNextPage = vi.fn(() => Promise.resolve());

    function HookHarness({
      seq,
      query,
      isError = false,
    }: {
      seq: number;
      query: string;
      isError?: boolean;
    }) {
      const [localQuery, setLocalQuery] = useState(query);
      const { loading, reachedPageLimit } = useSearchSeedAutoPageLoad({
        activeSeed: { seq, keyword: "目标关键词" },
        currentQuery: localQuery,
        matchedCount: 0,
        initialLoaded: true,
        hasNextPage: true,
        isFetchingNextPage: false,
        isError,
        fetchNextPage,
        maxPages: 2,
      });
      return (
        <div>
          <span data-testid="auto-loading">{String(loading)}</span>
          <span data-testid="auto-limit">{String(reachedPageLimit)}</span>
          <button type="button" onClick={() => setLocalQuery("手动改写")}>
            改词
          </button>
        </div>
      );
    }

    const { rerender } = render(
      <StrictMode>
        <HookHarness seq={1} query="目标关键词" />
      </StrictMode>,
    );

    // Even under StrictMode double-effect, maxPages=2 caps total fetchNextPage calls strictly at 2 and surfaces reachedPageLimit
    await waitFor(() => {
      expect(fetchNextPage).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByTestId("auto-loading").textContent).toBe("false");
    expect(screen.getByTestId("auto-limit").textContent).toBe("true");

    // New seq resets budget, but isError=true stops immediately without fetching
    fetchNextPage.mockClear();
    rerender(
      <StrictMode>
        <HookHarness seq={2} query="目标关键词" isError />
      </StrictMode>,
    );
    expect(fetchNextPage).not.toHaveBeenCalled();

    // Manual query edit stops auto-pagination cleanly
    fireEvent.click(screen.getByRole("button", { name: "改词" }));
    rerender(
      <StrictMode>
        <HookHarness seq={3} query="目标关键词" />
      </StrictMode>,
    );
    expect(fetchNextPage).not.toHaveBeenCalled();
  });

  it("auto-paginates landing page when QuickSearchBar jumps with searchSeed targeting a page-2 product", async () => {
    const requestedCursors: Array<string | null> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=listings")) {
        const parsed = new URL(url, "http://localhost");
        const cursor = parsed.searchParams.get("cursor");
        requestedCursors.push(cursor);
        if (!cursor) {
          return Response.json({
            data: {
              items: [
                {
                  id: "lst_p1_01",
                  scene: "WHOLESALE",
                  targetId: "off_p1_01",
                  stockId: "stk_p1_01",
                  merchantId: "mch_01",
                  _merchantName: "首屏商家",
                  _detail: {
                    id: "off_p1_01",
                    merchantId: "mch_01",
                    title: "首屏普通商品",
                    category: "GENERAL",
                    state: "PUBLISHED",
                    tiers: [{ minQty: 1, unitPriceCents: 1000 }],
                    updatedAt: "2026-12-19T01:00:00Z",
                  },
                },
              ],
              nextCursor: "cursor_page_2",
            },
          });
        }
        return Response.json({
          data: {
            items: [
              {
                id: "lst_p2_101",
                scene: "WHOLESALE",
                targetId: "off_p2_101",
                stockId: "stk_p2_101",
                merchantId: "mch_02",
                _merchantName: "晨光文具批发行",
                _detail: {
                  id: "off_p2_101",
                  merchantId: "mch_02",
                  title: "A4 70g 办公复印纸 5包/箱",
                  category: "OFFICE",
                  state: "PUBLISHED",
                  tiers: [{ minQty: 1, unitPriceCents: 9800 }],
                  updatedAt: "2026-12-18T01:00:00Z",
                },
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.endsWith("/api/categories")) {
        return Response.json({ data: [] });
      }
      if (url.includes("view=categories")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <ProductPage
            mode="all"
            isPlatform
            liveUserId="usr_admin_page2"
            access={makePlatformAccess([
              "platform.catalog.manage",
              "platform.wholesale.review",
            ])}
            searchSeed={{
              section: "products",
              keyword: "A4 70g 办公复印纸 5包/箱",
              seq: 1001,
            }}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("A4 70g 办公复印纸 5包/箱")).toBeTruthy();
    expect(requestedCursors).toEqual([null, "cursor_page_2"]);
  });

  it("matches merchant orders by #hex short code and receiver name consistently in QuickSearchBar and ShippingPage filter", () => {
    const merchantOrder = {
      id: "ord_12345678a1b2c3d4",
      buyer: "采购企业A",
      merchant: "测试批发店",
      item: "工业货架",
      mode: "wholesale" as const,
      amount: 1200,
      status: "待发货",
      statusCode: "TO_SHIP" as const,
      state: "ACTIVE",
      paymentState: "PAID",
      createdAt: "2026-12-19 10:00",
      deliveryInfo: {
        receiver: "林仓管",
        phone: "13900139000",
        address: "杭州市萧山区",
      },
    };

    expect(matchesShippingOrderQuery(merchantOrder, "#A1B2C3D4")).toBe(true);
    expect(matchesShippingOrderQuery(merchantOrder, "林仓管")).toBe(true);
    expect(matchesShippingOrderQuery(merchantOrder, "13900139000")).toBe(true);

    const onSelectSearch = vi.fn();
    render(
      <QuickSearchBar
        workspace="merchant"
        access={makeMerchantAccess(["merchant.order.read"])}
        orders={[merchantOrder]}
        onNavigate={vi.fn()}
        onSelectSearch={onSelectSearch}
      />,
    );

    const input = screen.getByLabelText("全局快捷搜索");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "林仓管" } });
    expect(screen.getByRole("option", { name: /工业货架/ })).toBeTruthy();

    fireEvent.change(input, { target: { value: "#A1B2C3D4" } });
    const hit = screen.getByRole("option", { name: /工业货架/ });
    fireEvent.click(hit);
    expect(onSelectSearch).toHaveBeenCalledWith(
      "orders",
      "ord_12345678a1b2c3d4",
    );
  });
});

describe("#786: OrderMiniTable error vs empty state & copy consistency", () => {
  it("renders '暂无订单记录' instead of '暂无成交订单记录' on normal empty state, and preserves cached orders even when error is set", () => {
    render(<OrderMiniTable orders={[]} />);
    expect(screen.getByText("暂无订单记录")).toBeTruthy();
    expect(screen.queryByText("暂无成交订单记录")).toBeNull();

    cleanup();
    render(
      <OrderMiniTable
        orders={[
          {
            id: "ord_cached_1",
            buyer: "已缓存客户",
            merchant: "测试商家",
            item: "已缓存电磁炉",
            mode: "wholesale",
            amount: 880,
            status: "已支付",
            createdAt: "2026-12-19 10:00",
          },
        ]}
        error="最新订单读取失败，请点击重新加载"
      />,
    );
    expect(screen.getByText("已缓存电磁炉")).toBeTruthy();
    expect(screen.queryByText("最新订单读取失败，请点击重新加载")).toBeNull();
  });

  it("renders localized failure state with retry instead of fake empty state when view=orders returns HTTP 500", async () => {
    let ordersCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/dashboard?scope=platform")) {
        return Response.json({
          data: {
            scope: "platform",
            merchantId: "",
            window: "7d",
            generatedAt: "2026-12-19T02:40:00Z",
            windowStart: "2026-12-12T02:40:00Z",
            paidOrders: 17,
            paidGmvCents: 1643900,
            publishedClearanceListings: 2,
            publishedWholesaleListings: 3,
          },
        });
      }
      if (url.includes("view=orders")) {
        ordersCalls += 1;
        return new Response(
          JSON.stringify({ code: "INTERNAL_ERROR", message: "db error" }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/categories")) {
        return Response.json({ data: [] });
      }
      if (url.includes("view=categories") || url.includes("view=listings")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <PlatformDashboard
            liveUserId="usr_admin_500"
            access={makePlatformAccess([
              "platform.order.read",
              "platform.reconciliation.read",
              "platform.catalog.manage",
            ])}
            windowValue="7d"
            onNavigate={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText("最新订单读取失败，请点击重新加载"),
    ).toBeTruthy();
    expect(screen.getByText("17 笔已付订单")).toBeTruthy();
    expect(screen.queryByText("暂无订单记录")).toBeNull();
    expect(screen.queryByText("暂无成交订单记录")).toBeNull();

    const retryButtons = screen.getAllByRole("button", { name: "重新加载" });
    const prevCalls = ordersCalls;
    fireEvent.click(retryButtons[retryButtons.length - 1]);
    await waitFor(() => {
      expect(ordersCalls).toBeGreaterThan(prevCalls);
    });
  });
});
