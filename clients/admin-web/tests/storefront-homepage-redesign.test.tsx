import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { StorefrontApp } from "../src/pages/storefront/StorefrontApp";
import type { CatalogItem } from "../src/pages/storefront/storefrontTypes";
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

const buyerUser: LiveUser = {
  id: "usr_buyer_redesign",
  login: "buyer_demo_hj",
  roles: ["BUYER"],
  permissions: [],
  merchants: [],
  suppliers: [],
};

const sampleItems: CatalogItem[] = [
  {
    id: "lst_box_01",
    scene: "WHOLESALE",
    merchantId: "mer_01",
    merchantName: "易富路自营总仓",
    sellerType: "SELF_OPERATED",
    available: 500,
    availability: "AVAILABLE",
    title: "加厚塑料周转箱 仓储物流周转筐",
    category: "PACKAGING",
    priceCents: 1280,
    unit: "个",
    minOrderQty: 10,
    deliveryMethods: ["SHIP", "PICKUP"],
    tiers: [
      { threshold: 10, unitPriceCents: 1280 },
      { threshold: 50, unitPriceCents: 1080 },
    ],
  },
  {
    id: "lst_tool_02",
    scene: "WHOLESALE",
    merchantId: "mer_02",
    merchantName: "五金工具源头厂",
    sellerType: "FACTORY",
    available: 300,
    availability: "AVAILABLE",
    title: "五金工具套装 46件套",
    category: "HARDWARE",
    priceCents: 720,
    unit: "套",
    minOrderQty: 5,
    deliveryMethods: ["SHIP"],
    tiers: [
      { threshold: 5, unitPriceCents: 720 },
      { threshold: 20, unitPriceCents: 650 },
    ],
  },
  {
    id: "lst_table_03",
    scene: "CLEARANCE",
    merchantId: "mer_03",
    merchantName: "杭州餐饮设备清仓仓",
    sellerType: "MERCHANT",
    available: 2,
    availability: "AVAILABLE",
    title: "不锈钢双层工作台 厨房商用操作台",
    category: "EQUIPMENT",
    priceCents: 38000,
    negotiable: true,
    deliveryMethods: ["PICKUP"],
    disclosure: { condition: "NEAR_NEW", publicLocation: "杭州余杭仓" },
  },
  {
    id: "lst_coat_04",
    scene: "CLEARANCE",
    merchantId: "mer_04",
    merchantName: "劳保工装尾货仓",
    sellerType: "FACTORY",
    available: 60,
    availability: "AVAILABLE",
    title: "加厚耐磨劳保工作服 套装定制",
    category: "APPAREL",
    priceCents: 2850,
    saleMode: "TAKE_ALL",
    negotiable: true,
    deliveryMethods: ["SHIP", "PICKUP"],
  },
  {
    id: "lst_tape_05",
    scene: "WHOLESALE",
    merchantId: "mer_01",
    merchantName: "易富路自营总仓",
    sellerType: "SELF_OPERATED",
    available: 1200,
    availability: "AVAILABLE",
    title: "高粘性打包封箱胶带 4.5cm宽",
    category: "PACKAGING",
    priceCents: 165,
    unit: "卷",
    minOrderQty: 20,
    deliveryMethods: ["SHIP", "PICKUP"],
  },
  {
    id: "lst_rack_06",
    scene: "WHOLESALE",
    merchantId: "mer_05",
    merchantName: "重型货架直供厂",
    sellerType: "FACTORY",
    available: 80,
    availability: "AVAILABLE",
    title: "重型仓储货架 仓库五层置物架",
    category: "DISPLAY",
    priceCents: 15800,
    unit: "组",
    minOrderQty: 2,
    deliveryMethods: ["SHIP", "PICKUP"],
  },
];

let unregisterClient: (() => void) | null = null;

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

function mockStorefrontApis(cartCount = 2) {
  const favIds = new Set<string>();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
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
      return Response.json([
        { code: "GENERAL", name: "日用百货", enabled: true },
        { code: "HARDWARE", name: "五金工具", enabled: true },
        { code: "APPAREL", name: "服装鞋帽", enabled: true },
        { code: "OFFICE", name: "办公文具", enabled: true },
        { code: "PACKAGING", name: "包装耗材", enabled: true },
        { code: "EQUIPMENT", name: "商用设备", enabled: true },
        { code: "DISPLAY", name: "展示陈列", enabled: true },
      ]);
    }
    if (url.includes("/api/catalog")) {
      return Response.json({ items: sampleItems, nextCursor: null });
    }
    if (url.includes("/api/cart")) {
      return Response.json({
        id: "cart_1",
        version: 1,
        ownerId: buyerUser.id,
        items: Array.from({ length: cartCount }, (_, idx) => ({
          listingId: `lst_box_0${idx + 1}`,
          quantity: 10,
          unitPriceCents: 1280,
        })),
        merchantGroups: [],
      });
    }
    if (url.includes("/api/buyer/favorites")) {
      const items = [...favIds]
        .map((id) => sampleItems.find((it) => it.id === id))
        .filter((it): it is CatalogItem => Boolean(it))
        .map((it) => ({
          listingId: it.id,
          scene: it.scene,
          title: it.title,
          firstImage: it.images?.[0] ?? "",
          unitPriceCents: it.priceCents,
          unit: it.unit ?? "件",
          merchantId: it.merchantId,
          shopName: it.merchantName,
          sellerType: it.sellerType ?? "SELF_OPERATED",
          availability: it.availability,
          available: it.available > 0,
          status: "available",
          createdAt: "2026-12-19T00:00:00Z",
        }));
      return Response.json({ items, staleListingIds: [] });
    }
    if (url.includes("/api/commands/buyer.favoriteToggle")) {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as { listingId?: string };
      const id = parsed.listingId ?? "";
      const favorited = !favIds.has(id);
      if (favorited) favIds.add(id);
      else favIds.delete(id);
      return Response.json({
        data: { listingId: id, favorited, totalCount: favIds.size },
      });
    }
    if (url.includes("/api/query")) {
      return Response.json({ items: [], nextCursor: null });
    }
    return Response.json({});
  });
}

describe("Storefront 1688-style Homepage Redesign", () => {
  it("renders warm-orange header without fake image-search button, 2-col count-free categories, 3-col Bento, single-line filter bar, 6-col product grid, and unified rail", async () => {
    const qc = createAppQueryClient();
    unregisterClient = registerAppQueryClient(qc);
    mockStorefrontApis(3);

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

    // 等待商品流渲染
    const productGrid = await screen.findByTestId("storefront-product-grid");
    expect(productGrid.className).toContain("xl:grid-cols-5");
    expect(productGrid.className).toContain("2xl:grid-cols-6");

    // ① 顶栏：Logo 与 14px 下拉菜单居左，右侧无竖线双层图标矩阵 + 实时角标（Top 3 已下线伪“以图找货”入口）
    const heroHeader = screen.getByTestId("storefront-hero-header");
    expect(within(heroHeader).queryByText("|")).toBeNull();
    expect(within(heroHeader).queryByText("商城首页")).toBeNull();
    const topChannelNav = within(heroHeader).getByLabelText("顶部频道导航");
    expect(within(topChannelNav).getByRole("button", { name: "源头厂货" })).toBeTruthy();
    expect(within(topChannelNav).getByRole("button", { name: "企业清仓" })).toBeTruthy();
    expect(within(topChannelNav).getByRole("button", { name: "免费入驻" })).toBeTruthy();
    expect(within(heroHeader).getByRole("button", { name: "同城自提" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "以图找货" })).toBeNull();
    expect(await screen.findByLabelText("进货单共 3 件")).toBeTruthy();

    // ② 左侧双列紧凑分类导航（无多余「全部分类」标题行、无个位数 SKU 统计、按已启用类目去重 + 全部货源、零滚动条、13px 不截断）
    const categoryAside = screen.getByLabelText("全部分类导航");
    expect(categoryAside.className).toContain("xl:h-[332px]");
    expect(categoryAside.className).toContain("overflow-hidden");
    expect(within(categoryAside).queryByText("全部分类")).toBeNull();
    expect(within(categoryAside).queryByText(/^\d+款$/)).toBeNull();
    expect(within(categoryAside).getByText("全部货源")).toBeTruthy();
    const categoryButtons = within(categoryAside).getAllByRole("button");
    expect(categoryButtons).toHaveLength(8);
    expect(categoryButtons[0].className).toContain("h-[36px]");
    expect(categoryButtons[0].className).toContain("text-[13px]");
    expect(within(categoryAside).getByText("日用百货")).toBeTruthy();
    expect(within(categoryAside).getByText("五金工具")).toBeTruthy();
    expect(within(categoryAside).getByText("展示陈列")).toBeTruthy();
    expect(within(categoryAside).queryByText("清洁收纳")).toBeNull();

    // ③ 100% 全宽置顶主横幅（含 5 张场景方卡）+ 下层 332px 5 列等高榜单
    const fullBanner = screen.getByTestId("hero-fullwidth-banner");
    expect(within(fullBanner).getByText("源头厂货 & 企业撤场清仓")).toBeTruthy();
    expect(within(fullBanner).getByText("爆款耗材")).toBeTruthy();
    expect(screen.getByText("源头直采热榜")).toBeTruthy();
    expect(screen.getByText("企业撤场清仓")).toBeTruthy();
    expect(screen.getByText("爆款快消耗材")).toBeTruthy();

    // ④ 右侧买家工作台（332px 等高 + 唯一实心橙主按钮 + 底部 4 个 #F8FAFC 小胶囊）
    const workbench = screen.getByLabelText("买家快捷工作台");
    expect(workbench.className).toContain("xl:h-[332px]");
    expect(within(workbench).getByText("收藏")).toBeTruthy();
    expect(within(workbench).getByText("足迹")).toBeTruthy();
    expect(within(workbench).getByText("自提")).toBeTruthy();
    expect(within(workbench).getByText("专票")).toBeTruthy();
    expect(within(workbench).getByRole("button", { name: "进入买家中心" })).toBeTruthy();

    // ⑤ 中部精简单行筛选栏保留 role="tab" 语义，移除旧版「卖家类型」重型面板
    const filterSection = screen.getByLabelText("精选货源筛选导航");
    expect(within(filterSection).getByText("精选货源")).toBeTruthy();
    expect(within(filterSection).queryByText("卖家类型：")).toBeNull();
    expect(screen.getByRole("tab", { name: /源头批发/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /企业清仓/ })).toBeTruthy();

    // ⑦ 右侧悬浮工具栏单一收纳
    const rail = screen.getByLabelText("快捷工具栏");
    expect(within(rail).getByText("进货单")).toBeTruthy();
    expect(within(rail).getByText("我的订单")).toBeTruthy();
    expect(within(rail).getByText("议价看货")).toBeTruthy();
    expect(within(rail).getByText("回顶部")).toBeTruthy();

    // Top 3：不渲染伪“以图找货”弹窗提示
    expect(screen.queryByText(/暂未接入云端图像识别算法/)).toBeNull();
  });

  it("supports buyer favorites toggling and quick-list dialog from buyer workbench", async () => {
    const qc = createAppQueryClient();
    unregisterClient = registerAppQueryClient(qc);
    mockStorefrontApis(0);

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

    const favBtn = await screen.findByRole("button", {
      name: "收藏 五金工具套装 46件套",
    });
    fireEvent.click(favBtn);

    const workbench = screen.getByLabelText("买家快捷工作台");
    fireEvent.click(within(workbench).getByRole("button", { name: /收藏/ }));

    expect(await screen.findByText("我的收藏（1）")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "取消收藏 五金工具套装 46件套" }),
    ).toBeTruthy();
  });

  it("dissolves hero header into unified parent gradient and toggles the 60px white compact sticky bar past 140px scroll", async () => {
    const qc = createAppQueryClient();
    unregisterClient = registerAppQueryClient(qc);
    mockStorefrontApis(2);

    Object.defineProperty(window, "scrollY", {
      writable: true,
      configurable: true,
      value: 0,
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

    // 1. 外层父容器铺设多色标平滑渐变，红框 header 透明、非 sticky、无边框无阴影
    const pageShell = screen.getByTestId("storefront-page-shell");
    expect(pageShell.getAttribute("data-hero-seamless")).toBe("true");
    expect(pageShell.className).toContain("sf-hero-seamless-bg");

    const heroHeader = screen.getByTestId("storefront-hero-header");
    expect(heroHeader.className).toContain("bg-transparent");
    expect(heroHeader.className).not.toContain("sticky");
    expect(heroHeader.className).not.toContain("shadow-");
    expect(heroHeader.className).not.toContain("border-b");

    // 2. 60px 紧凑吸顶栏常驻 DOM，未滚动过 140px 时隐藏（-translate-y-full + opacity-0）
    const stickyBar = screen.getByTestId("storefront-compact-sticky-bar");
    expect(stickyBar.getAttribute("data-visible")).toBe("false");
    expect(stickyBar.className).toContain("h-[60px]");
    expect(stickyBar.className).toContain("-translate-y-full");
    expect(stickyBar.className).toContain("opacity-0");

    // 3. 向下滚动超过 140px 后，紧凑吸顶栏丝滑滑入（translate-y-0 + opacity-100 + 白底毛玻璃）
    Object.defineProperty(window, "scrollY", {
      writable: true,
      configurable: true,
      value: 200,
    });
    fireEvent.scroll(window);

    await waitFor(() => {
      expect(stickyBar.getAttribute("data-visible")).toBe("true");
    });
    expect(stickyBar.className).toContain("translate-y-0");
    expect(stickyBar.className).toContain("opacity-100");
    expect(stickyBar.className).toContain("bg-white/95");
    expect(stickyBar.className).toContain("backdrop-blur-[12px]");

    // 4. 紧凑吸顶栏专属内容：反相紧凑 Logo、2px #FF5500 搜索框、频道切换头、三项 B2B 快捷动作（无以图找货）
    expect(within(stickyBar).getByText("聚方好货")).toBeTruthy();
    expect(within(stickyBar).queryByRole("button", { name: "以图找货" })).toBeNull();
    expect(within(stickyBar).getByText("议价看货")).toBeTruthy();
    expect(within(stickyBar).getByText("我的订单")).toBeTruthy();
    expect(within(stickyBar).getByTestId("compact-cart-count").textContent).toBe(
      "2",
    );

    // 5. 吸顶栏内轻量频道切换「全部货源 ▾」可切至「清仓捡漏」，触发列表筛选并收起首屏渐变
    fireEvent.click(
      within(stickyBar).getByRole("button", { name: "切换搜索频道" }),
    );
    fireEvent.click(within(stickyBar).getByRole("option", { name: "清仓捡漏" }));

    await waitFor(() => {
      expect(pageShell.getAttribute("data-hero-seamless")).toBe("false");
      expect(screen.getByText(/频道：企业清仓/)).toBeTruthy();
    });

    // 6. 滚回顶部后，紧凑吸顶栏自动收起
    Object.defineProperty(window, "scrollY", {
      writable: true,
      configurable: true,
      value: 40,
    });
    fireEvent.scroll(window);

    await waitFor(() => {
      expect(stickyBar.getAttribute("data-visible")).toBe("false");
    });
  });

  it("renders guest buyer workbench with 3-col warm-apricot value props, sole orange login CTA, and zero meaningless zeros", async () => {
    const qc = createAppQueryClient();
    unregisterClient = registerAppQueryClient(qc);
    mockStorefrontApis(0);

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

    // 顶栏右侧呈现纯白「登录」按钮
    const heroHeader = screen.getByTestId("storefront-hero-header");
    expect(within(heroHeader).getByRole("button", { name: "登录" })).toBeTruthy();

    // 未登录右侧采购工作台：无四个 0、无商家入驻双橙按钮、三列价值点 + 唯一主按钮「立即登录」
    const workbench = screen.getByLabelText("买家快捷工作台");
    expect(within(workbench).getByText("欢迎来到聚方好货")).toBeTruthy();
    expect(within(workbench).queryByText("0")).toBeNull();
    expect(within(workbench).queryByText("工厂/批发商免费入驻")).toBeNull();
    const valueProps = within(workbench).getByTestId("workbench-value-props");
    expect(valueProps.className).toContain("bg-brand-storefront-soft");
    expect(within(valueProps).getByText("阶梯批价")).toBeTruthy();
    expect(within(valueProps).getByText("议价看货")).toBeTruthy();
    expect(within(valueProps).getByText("免邮自提")).toBeTruthy();
    expect(within(workbench).getByRole("button", { name: "立即登录" })).toBeTruthy();
  });
});
