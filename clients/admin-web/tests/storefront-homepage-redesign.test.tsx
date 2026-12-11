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
    if (url.includes("/api/query")) {
      return Response.json({ items: [], nextCursor: null });
    }
    return Response.json({});
  });
}

describe("Storefront 1688-style Homepage Redesign", () => {
  it("renders warm-orange header with image-search helper, 2-col count-free categories, 3-col Bento, single-line filter bar, 6-col product grid, and unified rail", async () => {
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
    expect(productGrid.className).toContain("xl:grid-cols-6");

    // ① 顶栏以图找货与进货单实时角标
    const imageSearchBtn = screen.getByRole("button", { name: "以图找货" });
    expect(imageSearchBtn).toBeTruthy();
    expect(await screen.findByLabelText("进货单共 3 件")).toBeTruthy();

    // ② 左侧双列分类导航不包含个位数 SKU 统计，也不重复「全部货源」
    const categoryAside = screen.getByLabelText("全部分类导航");
    expect(within(categoryAside).queryByText(/^\d+款$/)).toBeNull();
    expect(within(categoryAside).queryByText("全部货源")).toBeNull();
    expect(within(categoryAside).getByText("日用百货")).toBeTruthy();
    expect(within(categoryAside).getByText("仓储货架")).toBeTruthy();
    expect(within(categoryAside).getByText("数码办公")).toBeTruthy();

    // ③ 中部黄金首屏：主 KV + 4 场景方卡 + 下层 3 列高密度榜单
    expect(screen.getByText("源头厂货 & 企业撤场清仓")).toBeTruthy();
    expect(screen.getByText("源头直采热榜")).toBeTruthy();
    expect(screen.getByText("企业撤场清仓")).toBeTruthy();
    expect(screen.getByText("爆款快消耗材")).toBeTruthy();

    // ④ 右侧买家工作台 4 宫格高频入口
    const workbench = screen.getByLabelText("买家快捷工作台");
    expect(within(workbench).getByText("收藏")).toBeTruthy();
    expect(within(workbench).getByText("足迹")).toBeTruthy();
    expect(within(workbench).getByText("自提点")).toBeTruthy();
    expect(within(workbench).getByText("专票")).toBeTruthy();
    expect(within(workbench).getByText("工厂/批发商免费入驻")).toBeTruthy();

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

    // 交互验证：以图找货弹窗诚实说明并可按关键词匹配站内货源
    fireEvent.click(imageSearchBtn);
    expect(
      await screen.findByText(/暂未接入云端图像识别算法/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "封箱胶带" }));
    await waitFor(() => {
      expect(screen.getByText(/搜索：封箱胶带/)).toBeTruthy();
    });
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
});
