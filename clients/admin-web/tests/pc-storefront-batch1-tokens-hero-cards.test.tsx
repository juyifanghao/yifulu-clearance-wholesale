import fs from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PortalHomeResponseDTO } from "../src/generated/contracts";
import { StorefrontHeader } from "../src/pages/storefront/StorefrontHeader";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  resolveStorefrontCapabilities,
} from "../src/pages/storefront/app/storefrontCatalogRules";
import {
  CatalogHeroSection,
  HeroFlashCountdown,
} from "../src/pages/storefront/catalog/CatalogHeroSection";
import { ProductCardGrid } from "../src/pages/storefront/catalog/ProductCardGrid";
import {
  buildCatalogSummary,
  resolveHeroCategoryShortcuts,
  resolveHotWholesaleTag,
  resolvePortalHotWholesaleItems,
} from "../src/pages/storefront/catalog/catalogGridModel";
import { formatStorefrontDisplayTitle } from "../src/pages/storefront/storefrontFormat";
import type {
  BuyerLiveStats,
  CatalogItem,
} from "../src/pages/storefront/storefrontTypes";
import type { CategoryOption, LiveUser } from "../src/types";

const TWELVE_LIVE_CATEGORIES: CategoryOption[] = [
  { code: "OFFICE", name: "办公文具", enabled: true },
  { code: "CLEAN", name: "个护家清", enabled: true },
  { code: "GENERAL", name: "日用百货", enabled: true },
  { code: "APPLIANCE", name: "家电数码", enabled: true },
  { code: "APPAREL", name: "服装鞋帽", enabled: true },
  { code: "PACKAGING", name: "包装耗材", enabled: true },
  { code: "LOGISTICS", name: "物流仓储", enabled: true },
  { code: "FURNITURE", name: "办公家具", enabled: true },
  { code: "HARDWARE", name: "五金工具", enabled: true },
  { code: "SAFETY", name: "劳保防护", enabled: true },
  { code: "DISPLAY", name: "展示陈列", enabled: true },
  { code: "EQUIPMENT", name: "商用设备", enabled: true },
];

const EMPTY_STATS: BuyerLiveStats = {
  pendingPay: 0,
  pendingReceive: 0,
  pendingPickup: 0,
  activeInquiries: 0,
  invoiceCount: 0,
  pendingAfterSales: 0,
};

const SAMPLE_SELF_OP_ITEM: CatalogItem = {
  id: "lst_self_01",
  scene: "WHOLESALE",
  merchantId: "mer_self",
  merchantName: "聚方自营总仓",
  sellerType: "SELF_OPERATED",
  fulfillmentMode: "COMPANY_WAREHOUSE",
  available: 120,
  availability: "AVAILABLE",
  title: "聚方自营 70g A4打印纸 8包整箱",
  category: "OFFICE",
  priceCents: 13800,
  unit: "箱",
  minOrderQty: 5,
  deliveryMethods: ["SHIP", "PICKUP"],
  supportsMixedBatch: true,
  freightPolicy: { mode: "FREIGHT_COLLECT" },
  tiers: [
    { threshold: 5, unitPriceCents: 13800 },
    { threshold: 20, unitPriceCents: 12800 },
  ],
};

const SAMPLE_DROPSHIP_ITEM: CatalogItem = {
  id: "lst_drop_02",
  scene: "WHOLESALE",
  merchantId: "mer_fac",
  merchantName: "源头包装厂",
  sellerType: "FACTORY",
  fulfillmentMode: "SUPPLIER_DROPSHIP",
  available: 80,
  availability: "AVAILABLE",
  title: "加厚瓦楞纸箱 5层特硬",
  category: "PACKAGING",
  priceCents: 450,
  unit: "个",
  minOrderQty: 50,
  deliveryMethods: ["SHIP"],
};

const SAMPLE_CLEARANCE_TAKE_ALL: CatalogItem = {
  id: "lst_clr_03",
  scene: "CLEARANCE",
  merchantId: "mer_clr",
  merchantName: "杭州撤场清仓仓",
  sellerType: "MERCHANT",
  available: 1,
  availability: "AVAILABLE",
  title: "聚方自营 不锈钢双层工作台 整批撤场清仓",
  category: "EQUIPMENT",
  priceCents: 380000,
  saleMode: "TAKE_ALL",
  negotiable: true,
  deliveryMethods: ["PICKUP"],
  disclosure: {
    condition: "USED_EQUIPMENT",
    publicLocation: "杭州余杭仓",
    flawHotspots: [
      { imageIndex: 0, xPercent: 30, yPercent: 40, label: "台面轻微划痕" },
      { imageIndex: 0, xPercent: 60, yPercent: 70, label: "桌脚焊点补漆" },
    ],
  },
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("PC Storefront Batch 1: Tokens, Meta, Title Formatting & Categories", () => {
  it("defines warning tokens in app.css and aligned SEO/theme-color metadata in index.html", () => {
    const adminWebRoot = path.resolve(__dirname, "..");
    const cssText = fs.readFileSync(
      path.join(adminWebRoot, "src/styles/app.css"),
      "utf-8",
    );
    const htmlText = fs.readFileSync(
      path.join(adminWebRoot, "index.html"),
      "utf-8",
    );

    expect(cssText).toContain("--color-status-warning-bg: #fffbeb;");
    expect(cssText).toContain("--color-status-warning-border: #fde68a;");
    expect(cssText).toContain("--color-brand-storefront-soft-hover:");
    expect(cssText).toContain("--color-brand-storefront-accent:");

    expect(htmlText).toContain('name="theme-color" content="#ff5000"');
    expect(htmlText).toContain('name="description"');
    expect(htmlText).toContain('property="og:title"');
    expect(htmlText).toContain('property="og:type" content="website"');
  });

  it("strips redundant self-operated title prefix while preserving non-prefixed titles", () => {
    expect(formatStorefrontDisplayTitle("聚方自营 70g A4打印纸")).toBe(
      "70g A4打印纸",
    );
    expect(formatStorefrontDisplayTitle("【聚方自营】加厚封箱胶带")).toBe(
      "加厚封箱胶带",
    );
    expect(formatStorefrontDisplayTitle("聚方好货自营·重型仓储货架")).toBe(
      "重型仓储货架",
    );
    expect(formatStorefrontDisplayTitle("五金工具套装 46件套")).toBe(
      "五金工具套装 46件套",
    );
    expect(
      formatStorefrontDisplayTitle("聚方自营 70g A4打印纸", {
        stripSelfOperatedPrefix: false,
      }),
    ).toBe("聚方自营 70g A4打印纸");
    expect(formatStorefrontDisplayTitle("聚方自营 ")).toBe("聚方自营");
  });

  it("deduplicates all 12 enabled live categories + 全部货源 without fake subcategories and caps at 16 cells", () => {
    const withDuplicatesAndDisabled: CategoryOption[] = [
      ...TWELVE_LIVE_CATEGORIES,
      { code: "OFFICE", name: "办公文具重复", enabled: true },
      { code: "DISABLED_CAT", name: "停用类目", enabled: false },
    ];
    const shortcuts = resolveHeroCategoryShortcuts(
      withDuplicatesAndDisabled,
      true,
    );

    expect(shortcuts).toHaveLength(13);
    expect(shortcuts.length).toBeLessThanOrEqual(16);
    const labels = shortcuts.map((s) => s.label);
    expect(labels).toContain("办公文具");
    expect(labels).toContain("商用设备");
    expect(labels).toContain("展示陈列");
    expect(labels).toContain("劳保防护");
    expect(labels[labels.length - 1]).toBe("全部货源");
    expect(labels).not.toContain("劳保安防");
    expect(labels).not.toContain("清洁收纳");
    expect(labels).not.toContain("停用类目");

    const twentyCategories: CategoryOption[] = Array.from(
      { length: 20 },
      (_, idx) => ({
        code: `CAT_${idx + 1}`,
        name: `类目${idx + 1}`,
        enabled: true,
      }),
    );
    const capped = resolveHeroCategoryShortcuts(twentyCategories, true);
    expect(capped).toHaveLength(16);
    expect(capped[15].categoryCode).toBe("ALL");
  });
});

describe("PC Storefront Batch 1: CatalogHeroSection Portal Integration, Skeletons & Countdown", () => {
  const baseHeroProps = {
    user: null,
    capabilities: DEFAULT_STOREFRONT_CAPABILITIES,
    visibleCategories: TWELVE_LIVE_CATEGORIES,
    categoriesLoaded: true,
    selectedCategory: "ALL",
    heroSceneCards: [
      { id: "factory" as const, label: "源头厂货", item: null },
      { id: "pickup" as const, label: "同城自提", item: null },
    ],
    hotWholesaleItems: [],
    clearanceBentoItems: [],
    fastConsumableItems: [],
    buyerStats: EMPTY_STATS,
    favoriteCount: 0,
    footprintCount: 0,
    onSelectCategory: vi.fn(),
    onSceneChange: vi.fn(),
    onTogglePickupOnly: vi.fn(),
    onScrollToCatalog: vi.fn(),
    onSelectProduct: vi.fn(),
    onOpenAuth: vi.fn(),
    onOpenBuyerCenter: vi.fn(),
    onSwitchMerchant: vi.fn(),
    onOpenFavorites: vi.fn(),
    onOpenFootprints: vi.fn(),
  };

  it("renders equal-height skeleton blocks when heroLoading=true instead of empty-state copy", () => {
    render(<CatalogHeroSection {...baseHeroProps} heroLoading={true} />);

    expect(screen.getByTestId("hero-hot-skeleton")).toBeTruthy();
    expect(screen.getByTestId("hero-clearance-skeleton")).toBeTruthy();
    expect(screen.getByTestId("hero-consumable-skeleton")).toBeTruthy();
    expect(screen.queryByText("暂无热榜货源")).toBeNull();
    expect(screen.queryByText("暂无专场货源")).toBeNull();
    expect(screen.queryByText("暂无耗材货源")).toBeNull();

    cleanup();
    render(<CatalogHeroSection {...baseHeroProps} heroLoading={false} />);
    expect(screen.getByText("暂无热榜货源")).toBeTruthy();
    expect(screen.getByText("暂无专场货源")).toBeTruthy();
    expect(screen.getByText("暂无耗材货源")).toBeTruthy();
  });

  it("renders dualChannels metrics, isolated countdown, widened 246px nav, and safely handles empty {} portalHome", () => {
    vi.useFakeTimers();
    const baseNow = new Date("2026-12-29T10:00:00Z").getTime();
    vi.setSystemTime(baseNow);

    const portalHome: PortalHomeResponseDTO = {
      allowedSellerTypes: ["SELF_OPERATED", "FACTORY", "MERCHANT"],
      banners: [],
      brandName: "聚方好货",
      dualChannels: {
        wholesaleCount: 48,
        clearanceCount: 12,
        clearanceNegotiableCount: 7,
        lowestWholesalePriceCents: 165,
      },
      enabledScenes: ["WHOLESALE", "CLEARANCE"],
      flashDeals: [],
      flashEndsAtEpochMs: baseNow + 3661_000,
      hotRankings: [
        {
          image: "",
          listingId: SAMPLE_SELF_OP_ITEM.id,
          merchantName: SAMPLE_SELF_OP_ITEM.merchantName,
          minOrderQty: 5,
          rank: 1,
          scene: "WHOLESALE",
          soldCount: 20,
          title: SAMPLE_SELF_OP_ITEM.title,
          unit: "箱",
          unitPriceCents: 13800,
        },
      ],
      kingkongCategories: [],
      legalEntityName: "聚方供应链",
      quickRebuy: [],
      serverNowEpochMs: baseNow,
      siteNotice: "",
      supportPhone: "400-800-1688",
    };

    const summary = buildCatalogSummary({
      allItems: [SAMPLE_SELF_OP_ITEM, SAMPLE_CLEARANCE_TAKE_ALL],
      categories: TWELVE_LIVE_CATEGORIES,
      categoriesLoaded: true,
      capabilities: DEFAULT_STOREFRONT_CAPABILITIES,
      portalHome,
      scene: "ALL",
      selectedCategory: "ALL",
      sellerFilter: "ALL",
      appliedKeyword: "",
      pickupOnly: false,
    });

    render(
      <CatalogHeroSection
        {...baseHeroProps}
        portalHome={portalHome}
        hotWholesaleItems={summary.hotWholesaleItems}
        clearanceBentoItems={summary.clearanceBentoItems}
        fastConsumableItems={summary.fastConsumableItems}
      />,
    );

    const metrics = screen.getByTestId("hero-dual-channel-metrics");
    expect(metrics.textContent).toContain("在售批发 48 款");
    expect(metrics.textContent).toContain("企业清仓 12 批（7 批可议价）");
    expect(metrics.textContent).toContain("低至 ¥1.65 起批");
    expect(screen.queryByText("400-800-1688")).toBeNull();

    const countdown = screen.getByTestId("hero-flash-countdown");
    expect(countdown.textContent).toContain("本场剩余 01:01:01");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(countdown.textContent).toContain("本场剩余 01:01:00");

    const bentoRow = screen.getByTestId("hero-bento-row");
    expect(bentoRow.className).toContain("xl:grid-cols-[246px_");
    const categoryAside = screen.getByLabelText("全部分类导航");
    expect(categoryAside.className).toContain("overflow-hidden");
    expect(categoryAside.className).not.toContain("overflow-y-auto");

    const workbench = screen.getByLabelText("买家快捷工作台");
    expect(within(workbench).getByText("欢迎来到聚方好货")).toBeTruthy();
    expect(within(workbench).getByText("源头直采")).toBeTruthy();
    expect(within(workbench).getByText("实拍验货")).toBeTruthy();
    expect(within(workbench).getByText("到店自提")).toBeTruthy();

    expect(screen.getByTestId("clearance-bento-negotiable").textContent).toBe(
      "可议价",
    );

    // Defensive check: empty {} portalHome must not throw
    cleanup();
    render(
      <CatalogHeroSection
        {...baseHeroProps}
        portalHome={{} as PortalHomeResponseDTO}
      />,
    );
    expect(screen.queryByTestId("hero-flash-countdown")).toBeNull();
  });

  it("excludes CLEARANCE items from hot wholesale column, populates disclosure.images for clearance-only fallback, and avoids mislabeling clearance tags", () => {
    const clearanceOnlyRanking = {
      image: "ev_clr_01",
      listingId: SAMPLE_CLEARANCE_TAKE_ALL.id,
      merchantName: SAMPLE_CLEARANCE_TAKE_ALL.merchantName,
      minOrderQty: 1,
      rank: 1,
      scene: "CLEARANCE",
      soldCount: 15,
      title: SAMPLE_CLEARANCE_TAKE_ALL.title,
      unit: "批",
      unitPriceCents: 120000,
    };
    const wholesaleRanking = {
      image: "ev_wh_01",
      listingId: SAMPLE_SELF_OP_ITEM.id,
      merchantName: SAMPLE_SELF_OP_ITEM.merchantName,
      minOrderQty: 5,
      rank: 2,
      scene: "WHOLESALE",
      soldCount: 8,
      title: SAMPLE_SELF_OP_ITEM.title,
      unit: "箱",
      unitPriceCents: 13800,
    };
    const summary = buildCatalogSummary({
      allItems: [SAMPLE_SELF_OP_ITEM, SAMPLE_CLEARANCE_TAKE_ALL],
      categories: TWELVE_LIVE_CATEGORIES,
      categoriesLoaded: true,
      capabilities: DEFAULT_STOREFRONT_CAPABILITIES,
      portalHome: {
        allowedSellerTypes: ["SELF_OPERATED"],
        banners: [],
        brandName: "聚方好货",
        dualChannels: {
          wholesaleCount: 1,
          clearanceCount: 1,
          clearanceNegotiableCount: 1,
          lowestWholesalePriceCents: 13800,
        },
        enabledScenes: ["WHOLESALE", "CLEARANCE"],
        flashDeals: [],
        flashEndsAtEpochMs: 0,
        hotRankings: [clearanceOnlyRanking, wholesaleRanking],
        kingkongCategories: [],
        legalEntityName: "聚方",
        quickRebuy: [],
        serverNowEpochMs: 0,
        siteNotice: "",
        supportPhone: "400-800-1688",
      },
      scene: "ALL",
      selectedCategory: "ALL",
      sellerFilter: "ALL",
      appliedKeyword: "",
      pickupOnly: false,
    });

    expect(summary.hotWholesaleItems.map((i) => i.id)).toEqual([
      SAMPLE_SELF_OP_ITEM.id,
    ]);
    expect(summary.clearanceBentoItems.map((i) => i.id)).toContain(
      SAMPLE_CLEARANCE_TAKE_ALL.id,
    );

    // Pure clearance mode synthetic item populates disclosure.images and never shows 批发特惠
    const clearanceFallback = resolvePortalHotWholesaleItems(
      {
        allowedSellerTypes: ["SELF_OPERATED"],
        banners: [],
        brandName: "聚方好货",
        dualChannels: {
          wholesaleCount: 0,
          clearanceCount: 1,
          clearanceNegotiableCount: 1,
          lowestWholesalePriceCents: 0,
        },
        enabledScenes: ["CLEARANCE"],
        flashDeals: [],
        flashEndsAtEpochMs: 0,
        hotRankings: [clearanceOnlyRanking],
        kingkongCategories: [],
        legalEntityName: "聚方",
        quickRebuy: [],
        serverNowEpochMs: 0,
        siteNotice: "",
        supportPhone: "400-800-1688",
      },
      [],
      [],
      false,
    );
    expect(clearanceFallback[0]?.disclosure?.images).toEqual(["ev_clr_01"]);
    expect(resolveHotWholesaleTag(clearanceFallback[0]!)).toBe("企业清仓");
    expect(resolveHotWholesaleTag(SAMPLE_CLEARANCE_TAKE_ALL)).not.toBe("批发特惠");
  });

  it("HeroFlashCountdown returns null for missing or expired timestamps", () => {
    const { container } = render(
      <HeroFlashCountdown flashEndsAtEpochMs={0} serverNowEpochMs={0} />,
    );
    expect(container.firstChild).toBeNull();
  });
});

describe("PC Storefront Batch 1: StorefrontHeader Account Menu Backoffice Entries", () => {
  const baseHeaderProps = {
    userId: null,
    capabilities: DEFAULT_STOREFRONT_CAPABILITIES,
    pageView: "market" as const,
    scene: "ALL" as const,
    keyword: "",
    cartCount: 0,
    onSceneChange: vi.fn(),
    onKeywordChange: vi.fn(),
    onClearKeyword: vi.fn(),
    onSearchSubmit: vi.fn(),
    onHotKeyword: vi.fn(),
    onGoHome: vi.fn(),
    onOpenCart: vi.fn(),
    onOpenBuyerCenter: vi.fn(),
    onOpenAuth: vi.fn(),
    onOpenShopApply: vi.fn(),
    onSwitchWorkspace: vi.fn(),
    onLogout: vi.fn(),
  };

  it("renders merchant/supplier/platform switch items at top of account dropdown and restores focus on Escape", () => {
    const onSwitchWorkspace = vi.fn();
    const powerUser: LiveUser = {
      id: "usr_power",
      login: "enterprise_super_long_username_01",
      roles: ["PLATFORM_ADMIN", "SUPPLIER", "MERCHANT"],
      permissions: ["platform.dashboard.view"],
      merchants: [{ id: "mer_1", name: "自营店", status: "ACTIVE" }],
      suppliers: [{ id: "sup_1", name: "合作厂", status: "ACTIVE" }],
    };

    render(
      <StorefrontHeader
        {...baseHeaderProps}
        user={powerUser}
        userId={powerUser.id}
        onSwitchWorkspace={onSwitchWorkspace}
      />,
    );

    const accountTrigger = screen.getByRole("button", {
      name: /enterprise_super_long_username_01/,
    });
    const loginSpan = within(accountTrigger).getByText(
      "enterprise_super_long_username_01",
    );
    expect(loginSpan.className).toContain("max-w-[160px]");

    fireEvent.click(accountTrigger);
    const menu = screen.getByRole("menu", { name: "会员账号菜单" });
    const items = within(menu).getAllByRole("menuitem");
    expect(items[0].textContent).toContain("进入商家工作台");
    expect(items[1].textContent).toContain("代发工作台");
    expect(items[2].textContent).toContain("平台后台");

    fireEvent.click(items[2]);
    expect(onSwitchWorkspace).toHaveBeenCalledWith("platform");

    // Re-open and press Escape -> closes and restores focus to trigger
    fireEvent.click(accountTrigger);
    expect(screen.getByRole("menu", { name: "会员账号菜单" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "会员账号菜单" })).toBeNull();
    expect(document.activeElement).toBe(accountTrigger);
  });

  it("hides external merchant entry for normal buyers in self-operated-only mode", () => {
    const selfOpCaps = resolveStorefrontCapabilities({
      enabledScenes: ["WHOLESALE"],
      allowedSellerTypes: ["SELF_OPERATED"],
    });
    const buyer: LiveUser = {
      id: "usr_buyer_only",
      login: "buyer_self_op",
      roles: ["BUYER"],
      permissions: [],
      merchants: [],
      suppliers: [],
    };

    render(
      <StorefrontHeader
        {...baseHeaderProps}
        user={buyer}
        userId={buyer.id}
        capabilities={selfOpCaps}
      />,
    );

    const accountTrigger = screen.getByRole("button", {
      name: /buyer_self_op/,
    });
    fireEvent.click(accountTrigger);
    const menu = screen.getByRole("menu", { name: "会员账号菜单" });
    expect(within(menu).queryByText("进入商家工作台")).toBeNull();
    expect(within(menu).queryByText("代发工作台")).toBeNull();
    expect(within(menu).queryByText("平台后台")).toBeNull();
    expect(screen.queryByText(/批发商免费入驻/)).toBeNull();
  });
});

describe("PC Storefront Batch 1: ProductCardGrid 5-Col Layout & B2B Decision Fields", () => {
  it("uses xl:grid-cols-5 2xl:grid-cols-6, exposes fulfillment/stock/flawHotspots, caps tags to 3, strips self-op prefix, and keeps unfavorited star visible", () => {
    render(
      <ProductCardGrid
        items={[
          SAMPLE_SELF_OP_ITEM,
          SAMPLE_DROPSHIP_ITEM,
          SAMPLE_CLEARANCE_TAKE_ALL,
        ]}
        favoriteIds={new Set<string>()}
        onSelectProduct={vi.fn()}
        onToggleFavorite={vi.fn()}
      />,
    );

    const grid = screen.getByTestId("storefront-product-grid");
    expect(grid.className).toContain("xl:grid-cols-5");
    expect(grid.className).toContain("2xl:grid-cols-6");

    // Self-operated visible title stripped while full title remains in aria-label & title
    expect(screen.getByText("70g A4打印纸 8包整箱")).toBeTruthy();
    expect(
      screen.getByLabelText("查看 聚方自营 70g A4打印纸 8包整箱"),
    ).toBeTruthy();

    // Fulfillment badges
    expect(screen.getByText("自营仓现货")).toBeTruthy();
    expect(screen.getByText("厂家代发")).toBeTruthy();

    // Stock labels
    expect(screen.getByText("现货 120 箱")).toBeTruthy();
    expect(screen.getByText("现货 80 个")).toBeTruthy();
    expect(screen.getByText("仅剩 1 整批")).toBeTruthy();

    // Clearance flawHotspots badge
    expect(screen.getByText("2处实拍打点")).toBeTruthy();

    // Secondary tags capped to max 3 per card
    const tagRows = screen.getAllByTestId("product-card-tags");
    for (const row of tagRows) {
      expect(row.children.length).toBeLessThanOrEqual(3);
    }

    // Unfavorited star button has touch-visible opacity-75 instead of opacity-0
    const starBtn = screen.getByRole("button", {
      name: `收藏 ${SAMPLE_DROPSHIP_ITEM.title}`,
    });
    expect(starBtn.className).toContain("opacity-75");
    expect(starBtn.className).not.toContain("opacity-0");
  });
});
