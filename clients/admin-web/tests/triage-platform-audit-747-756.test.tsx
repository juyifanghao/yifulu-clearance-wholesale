// @vitest-environment happy-dom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleLayout } from "../src/components/console/ConsoleLayout";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import type { AccessContext } from "../src/domain/accessControl";
import {
  buildPlatformFinanceTodoItem,
  resolvePlatformFinanceQueueCount,
} from "../src/domain/platformFinanceTodo";
import { MerchantsPage } from "../src/pages/management/MerchantsPage";
import { MerchantDetailDrawer } from "../src/pages/management/merchants/MerchantDetailDrawer";
import { computeOfferStatusCounts } from "../src/pages/merchant/offers/offerHelpers";
import {
  mergeWholesaleCatalogItems,
  resolveOfferStatusLabel,
} from "../src/pages/merchant/offers/offersCatalogModel";
import { ProductInspectionDrawer } from "../src/pages/products/ProductInspectionDrawer";
import { ProductTable } from "../src/pages/products/ProductTable";
import { buildProductStatusTabs } from "../src/pages/products/productHelpers";
import {
  fetchAllPlatformCategories,
  fetchScopedProductsPage,
} from "../src/queries/platform/platformCatalogQueries";
import { api } from "../src/services/api";
import { mapProduct } from "../src/services/apiProductMapper";
import { httpClient } from "../src/services/httpClient";
import type { Merchant, Product } from "../src/types";
import { formatCategory } from "../src/utils/format";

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

function makeQc() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
}

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const BASE_WHOLESALE_PRODUCT: Product = {
  id: "offer-1",
  listingId: "offer-1",
  stockId: "stk-1",
  offerId: "offer-1",
  title: "头层牛皮切尔西短靴",
  mode: "wholesale",
  status: "PENDING_REVIEW",
  merchantId: "m-1",
  merchantName: "温州鞋业源头厂",
  category: "GENERAL",
  price: 880,
  stock: 200,
  sold: 12,
  updatedAt: "2026-12-17 10:00",
  cover: "头",
  accent: "mint",
  minOrderQty: 1,
  purchaseStep: 1,
  unit: "箱",
  baseUnit: "双",
  unitsPerPackage: 24,
  sampleUnitPriceCents: 9900,
  maxSampleQty: 3,
  tiers: [
    { threshold: 1, unitPrice: 960 },
    { threshold: 5, unitPrice: 880 },
  ],
};

describe("Issue #747: ARCHIVED product status handling across platform and merchant", () => {
  it("maps ARCHIVED listing state to ARCHIVED instead of PENDING_REVIEW and isolates counts/actions", () => {
    const mapped = mapProduct(
      {
        id: "lst-arch-1",
        targetId: "offer-arch-1",
        stockId: "stk-arch-1",
        merchantId: "m-1",
        scene: "WHOLESALE",
        state: "ARCHIVED",
        reason: "商家归档清理",
        version: 2,
        contentVersion: 2,
      } as never,
      {
        id: "offer-arch-1",
        version: 2,
        title: "已归档旧款纸箱",
        category: "GENERAL",
        unit: "箱",
        minOrderQty: 1,
        purchaseStep: 1,
        tiers: [{ threshold: 1, unitPriceCents: 5000 }],
      } as never,
      { onHand: 0, reserved: 0, sold: 0, version: 0 } as never,
      "测试商行",
      0,
    );

    expect(mapped.status).toBe("ARCHIVED");
    expect(resolveOfferStatusLabel(mapped.status)).toBe("已归档");

    const tabs = buildProductStatusTabs([
      BASE_WHOLESALE_PRODUCT,
      mapped,
    ]);
    expect(tabs.find((t) => t.key === "待审核")?.count).toBe(1);
    expect(tabs.find((t) => t.key === "已归档")?.count).toBe(1);

    const activeOffers = mergeWholesaleCatalogItems([], [BASE_WHOLESALE_PRODUCT, mapped], {
      catalogLoaded: true,
    });
    expect(activeOffers).toHaveLength(1);
    expect(activeOffers[0].id).toBe("offer-1");

    const counts = computeOfferStatusCounts([BASE_WHOLESALE_PRODUCT, mapped]);
    expect(counts.all).toBe(1);
    expect(counts.pending).toBe(1);
    expect(counts.abnormal).toBe(0);

    render(
      <ConsoleThemeProvider surface="platform" appComponent={false}>
        <ProductTable
          mode="wholesale"
          isPlatform
          query=""
          category="全部类目"
          categories={["GENERAL"]}
          status="全部状态"
          statusTabs={tabs}
          filtered={[mapped]}
          selectedIds={new Set()}
          allFilteredSelected={false}
          canManageCatalog
          memberMerchantIds={[]}
          loading={false}
          statusBusy={false}
          hasMoreProducts={false}
          loadingMoreProducts={false}
          canReviewProduct={() => true}
          onQueryChange={vi.fn()}
          onCategoryChange={vi.fn()}
          onStatusChange={vi.fn()}
          onToggleSelectAll={vi.fn()}
          onToggleSelectRow={vi.fn()}
          onOpenDetail={vi.fn()}
          onStatus={vi.fn()}
          onOpenReject={vi.fn()}
          onOpenSuspend={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.getAllByText("已归档").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "通过" })).toBeNull();
    expect(screen.queryByRole("button", { name: "驳回" })).toBeNull();
  });
});

describe("Issue #748: scene-scoped listings query, REVIEWER GMV masking, and authoritative merchant KPIs", () => {
  it("passes scene param when fetching scoped platform clearance listings", async () => {
    const queryPageSpy = vi
      .spyOn(httpClient, "queryPage")
      .mockResolvedValue({ items: [], nextCursor: null });

    await fetchScopedProductsPage({
      scope: "platform",
      scene: "CLEARANCE",
    });

    expect(queryPageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        view: "listings",
        scope: "platform",
        extraParams: { scene: "CLEARANCE" },
      }),
    );
  });

  it("masks GMV for REVIEWER without order read permission and uses dashboard authoritative merchant KPIs", async () => {
    const reviewerAccess: AccessContext = {
      kind: "authenticated",
      scope: "platform",
      userId: "reviewer-1",
      platformRoles: ["REVIEWER"],
      permissions: ["platform.merchant.review"],
      memberMerchantIds: [],
    };

    const merchantRow = {
      id: "m-101",
      ownerId: "u-owner-1",
      legalName: "宁波百货源头厂",
      state: "ACTIVE",
      sellerType: "FACTORY",
      categories: ["GENERAL"],
      payeeRef: "PAYEE-1",
      qualificationRef: "QUAL-1",
      reason: "",
      _shopName: "宁波百货源头厂",
      _servicePhone: "13800138000",
      _pickupPointCount: 1,
    };

    vi.spyOn(api, "health").mockResolvedValue({
      status: "ok",
      liveMode: true,
      allowedSellerTypes: ["FACTORY", "MERCHANT", "SELF_OPERATED"],
    } as never);

    vi.spyOn(httpClient, "request").mockImplementation(async (path: string) => {
      if (path.includes("/api/dashboard")) {
        return {
          scope: "platform",
          activeMerchants: 91,
          pendingMerchantReviews: 14,
          suspendedMerchants: 0,
        } as never;
      }
      return {} as never;
    });

    vi.spyOn(httpClient, "queryPage").mockResolvedValue({
      items: [merchantRow] as never[],
      nextCursor: "cursor-page-2",
    });

    const qc = makeQc();
    render(
      <QueryClientProvider client={qc}>
        <ConsoleThemeProvider surface="platform" appComponent={false}>
          <MerchantsPage
            liveUserId="reviewer-1"
            access={reviewerAccess}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("宁波百货源头厂")).toBeTruthy();
    });

    expect(screen.getByText("无订单权限")).toBeTruthy();
    expect(screen.queryByText("0 笔已付")).toBeNull();
    expect(screen.getByRole("button", { name: /待审核商家（14）/ })).toBeTruthy();

    const detailMerchant: Merchant = {
      id: "m-101",
      name: "宁波百货源头厂",
      owner: "账号 u-own",
      category: "GENERAL",
      status: "ACTIVE",
      products: 12,
      publishedProducts: 10,
      paidAmount: 0,
      paidOrderCount: 0,
      joinedAt: "2026-12-01",
      logo: "宁",
    };

    render(
      <ConsoleThemeProvider surface="platform" appComponent={false}>
        <MerchantDetailDrawer
          detailMerchant={detailMerchant}
          canReviewMerchant
          canReadOrders={false}
          onClose={vi.fn()}
          onOpenReview={vi.fn()}
          onOpenGovernance={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.getByText("—（无订单读取权限）")).toBeTruthy();
  });
});

describe("Issue #750: expired pending clearance lot disables approval and flags expiry", () => {
  const expiredPendingLot: Product = {
    id: "lot-exp-1",
    listingId: "lot-exp-1",
    title: "过期待审冷柜清仓批次",
    mode: "clearance",
    status: "PENDING_REVIEW",
    merchantId: "m-1",
    merchantName: "杭州资产处置商",
    category: "EQUIPMENT",
    price: 5000,
    stock: 3,
    sold: 0,
    updatedAt: "2026-12-10 10:00",
    cover: "过",
    accent: "blue",
    saleMode: "PIECE",
    expiresAt: "2026-12-12 00:00",
    expiresAtIso: "2026-12-12T00:00:00Z",
    expired: true,
  };

  it("shows expiry tag and disables approve button in both table and inspection drawer", () => {
    render(
      <ConsoleThemeProvider surface="platform" appComponent={false}>
        <ProductTable
          mode="clearance"
          isPlatform
          query=""
          category="全部类目"
          categories={["EQUIPMENT"]}
          status="全部状态"
          statusTabs={buildProductStatusTabs([expiredPendingLot])}
          filtered={[expiredPendingLot]}
          selectedIds={new Set()}
          allFilteredSelected={false}
          canManageCatalog
          memberMerchantIds={[]}
          loading={false}
          statusBusy={false}
          hasMoreProducts={false}
          loadingMoreProducts={false}
          canReviewProduct={() => true}
          onQueryChange={vi.fn()}
          onCategoryChange={vi.fn()}
          onStatusChange={vi.fn()}
          onToggleSelectAll={vi.fn()}
          onToggleSelectRow={vi.fn()}
          onOpenDetail={vi.fn()}
          onStatus={vi.fn()}
          onOpenReject={vi.fn()}
          onOpenSuspend={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.getByText("已过有效期")).toBeTruthy();
    const approveBtn = screen.getByRole("button", { name: "通过" });
    expect((approveBtn as HTMLButtonElement).disabled).toBe(true);
    const rejectBtn = screen.getByRole("button", { name: "驳回" });
    expect((rejectBtn as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("Issue #751: platform category dictionary registration and non-silent 500 handling", () => {
  it("registers dynamic category labels into global formatter and propagates HTTP 500", async () => {
    vi.spyOn(httpClient, "request").mockResolvedValue([
      { code: "FOOTWEAR_P02", name: "鞋靴箱包专场", scenes: ["WHOLESALE"], sortOrder: 1, enabled: true },
    ] as never);
    vi.spyOn(httpClient, "queryPage").mockResolvedValue({
      items: [
        { code: "BOOTS_P02", name: "真皮短靴", parentCode: "FOOTWEAR_P02", scenes: ["WHOLESALE"], sortOrder: 2, enabled: true },
      ] as never[],
      nextCursor: null,
    });

    const categories = await fetchAllPlatformCategories();
    expect(categories).toHaveLength(2);
    expect(formatCategory("FOOTWEAR_P02")).toBe("鞋靴箱包专场");
    expect(formatCategory("BOOTS_P02")).toBe("真皮短靴");

    vi.spyOn(httpClient, "request").mockRejectedValue(new Error("HTTP 500 Internal Server Error"));
    await expect(fetchAllPlatformCategories()).rejects.toThrow("500");
  });
});

describe("Issue #753: ProductInspectionDrawer packaging, sampling, tier price, and async approve", () => {
  it("renders dual-layer packaging, sample policy, non-misleading tier header, and awaits approval before closing", async () => {
    const onClose = vi.fn();
    let resolveApprove!: (ok: boolean) => void;
    const onApprove = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveApprove = resolve;
        }),
    );

    render(
      <ConsoleThemeProvider surface="platform" appComponent={false}>
        <ProductInspectionDrawer
          detailProduct={BASE_WHOLESALE_PRODUCT}
          isPlatform
          memberMerchantIds={[]}
          canReviewProduct={() => true}
          canSuspendProduct={() => true}
          onClose={onClose}
          onApprove={onApprove}
          onOpenReject={vi.fn()}
          onOpenSuspend={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.getByText(/¥880 起/)).toBeTruthy();
    expect(screen.getByText(/1箱起批 · 首档 ¥960\/箱/)).toBeTruthy();
    expect(screen.getByText(/1 箱 = 24 双/)).toBeTruthy();
    expect(screen.getByText(/支持拿样 · ¥99\/双 · 限购 3 双/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /审核通过并上架/ }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    // Failed approval (e.g. 409 version conflict) must keep drawer open
    resolveApprove(false);
    await waitFor(() => {
      expect(onClose).not.toHaveBeenCalled();
    });

    // Successful approval closes drawer after promise settles
    const onApproveOk = vi.fn().mockResolvedValue(true);
    cleanup();
    render(
      <ConsoleThemeProvider surface="platform" appComponent={false}>
        <ProductInspectionDrawer
          detailProduct={BASE_WHOLESALE_PRODUCT}
          isPlatform
          memberMerchantIds={[]}
          canReviewProduct={() => true}
          canSuspendProduct={() => true}
          onClose={onClose}
          onApprove={onApproveOk}
          onOpenReject={vi.fn()}
          onOpenSuspend={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /审核通过并上架/ }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});

describe("Issue #756: platform finance todo includes unresolved reconciliation mismatches", () => {
  it("counts reconciliationMismatches in queue badge and displays them in subtitle when positive", () => {
    const summaryWithMismatches = {
      pendingBankVouchers: 0,
      pendingRefunds: 0,
      pendingInvoices: 0,
      reconciliationMismatches: 9,
    };
    expect(resolvePlatformFinanceQueueCount(summaryWithMismatches)).toBe(9);
    const todo = buildPlatformFinanceTodoItem(summaryWithMismatches);
    expect(todo.countLabel).toBe("9");
    expect(todo.subtitle).toBe("水单 0 · 退款 0 · 开票 0 · 对账差异 9");

    const summaryClean = {
      pendingBankVouchers: 2,
      pendingRefunds: 1,
      pendingInvoices: 3,
      reconciliationMismatches: 0,
    };
    expect(resolvePlatformFinanceQueueCount(summaryClean)).toBe(6);
    expect(buildPlatformFinanceTodoItem(summaryClean).subtitle).toBe(
      "水单 2 · 退款 1 · 开票 3",
    );
  });
});

describe("Issue #755 (item 4): ConsoleLayout responsive toggle wrapper and collapsed badge dot", () => {
  it("wraps mobile/desktop menu toggles outside .ant-btn and renders red dot when sidebar is collapsed", () => {
    const platformAccess: AccessContext = {
      kind: "authenticated",
      scope: "platform",
      userId: "admin-1",
      platformRoles: ["ADMIN"],
      permissions: [
        "platform.merchant.review",
        "platform.clearance.review",
        "platform.payment.verify",
        "platform.reconciliation.read",
      ],
      memberMerchantIds: [],
    };

    render(
      <ConsoleLayout
        surface="platform"
        section="dashboard"
        access={platformAccess}
        availableWorkspaces={["platform"]}
        dashboardSummary={{
          pendingMerchantReviews: 3,
          pendingBankVouchers: 0,
          pendingRefunds: 0,
          pendingInvoices: 0,
          reconciliationMismatches: 4,
        }}
        onWorkspaceChange={vi.fn()}
        onSectionChange={vi.fn()}
      >
        <div>内容</div>
      </ConsoleLayout>,
    );

    const mobileBtn = screen.getByRole("button", { name: "展开菜单" });
    expect(mobileBtn.className).not.toContain("lg:hidden");
    expect(mobileBtn.parentElement?.className).toContain("lg:hidden");

    const collapseBtn = screen.getByRole("button", { name: "收起侧边栏" });
    expect(collapseBtn.className).not.toContain("lg:inline-flex");
    expect(collapseBtn.parentElement?.className).toContain("hidden");
    expect(collapseBtn.parentElement?.className).toContain("lg:inline-flex");

    fireEvent.click(collapseBtn);
    expect(screen.getByTestId("collapsed-badge-merchants")).toBeTruthy();
    expect(screen.getByTestId("collapsed-badge-finance")).toBeTruthy();
  });
});
