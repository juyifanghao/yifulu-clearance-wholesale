// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { ConsoleLayout } from "../src/components/console/ConsoleLayout";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { QuickSearchBar } from "../src/components/ui/QuickSearchBar";
import { resolveAccessContext, type AccessContext } from "../src/domain/accessControl";
import {
  buildInventoryKpiSummary,
  isProductLowStock,
} from "../src/domain/managementConsole";
import {
  reconcileMerchantLowStockOnCreate,
  reconcileMerchantLowStockSummary,
  resolveMerchantStockAlertState,
} from "../src/domain/merchantStockAlert";
import {
  deriveOrderStatusCode,
  isOrderAfterSalesBlocked,
  isOrderAwaitingShipment,
  isOrderMerchantPendingShipment,
  isOrderPaidActive,
  isOrderToShip,
  mapTradeOrder,
  resolveOrderStatusCode,
} from "../src/domain/orderModel";
import { buildPlatformDashboardViewModel } from "../src/domain/platformDashboardModel";
import { resolvePendingOrderCount } from "../src/app/AppWorkspaceHelpers";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { formatMerchantRole } from "../src/hooks/useConsoleSession";
import { MerchantDashboardPage } from "../src/pages/merchant/MerchantDashboardPage";
import { MerchantDashboardBottomPanels } from "../src/pages/merchant/dashboard/MerchantDashboardBottomPanels";
import { MerchantDashboardTodoAndKpi } from "../src/pages/merchant/dashboard/MerchantDashboardTodoAndKpi";
import {
  CHART_BASELINE_Y,
  buildMerchantDashboardViewModel,
  chartPath,
  computeChartCapsuleCoords,
  computeChartYAxisScale,
  formatDashboardQuoteMeta,
} from "../src/pages/merchant/dashboard/merchantDashboardModel";
import { OrderDrawerFooter } from "../src/pages/merchant/shipping/OrderDetailSummary";
import { tabForOrder } from "../src/pages/merchant/shipping/shippingHelpers";
import { computeShippingCounts } from "../src/pages/merchant/shipping/shippingPageModel";
import { PlatformDashboard } from "../src/pages/Dashboards";
import {
  merchantQueryKeys,
  useIssueMerchantQuoteMutation,
  useReviewMerchantAfterSalesMutation,
  useShipMerchantOrderMutation,
} from "../src/queries/merchantQueries";
import { useAdjustInventoryMutation } from "../src/queries/platform/platformCatalogQueries";
import { platformQueryKeys } from "../src/queries/platform/platformDashboardQueries";
import { useChangeMerchantSellerTypeMutation } from "../src/queries/platform/platformMerchantsQueries";
import { mapProduct } from "../src/services/apiProductMapper";
import type {
  DashboardSummary,
  LiveUser,
  Order,
  Product,
  Quote,
  Section,
} from "../src/types";

function makeMerchantAccess(
  permissions: string[],
  owner = false,
  roles: string[] = ["CUSTOM_ROLE"],
): AccessContext {
  const user: LiveUser = {
    id: "usr_m01_test",
    login: "m01_staff",
    workspaces: ["MERCHANT"],
    platformRoles: [],
    permissions: [],
    merchants: [
      {
        id: "mer_01",
        name: "易富路测试店铺有限公司",
        state: "ACTIVE",
        sellerType: "MERCHANT",
        owner,
        roles,
        permissions,
      },
    ],
  };
  return resolveAccessContext({
    sessionChecking: false,
    workspace: "merchant",
    liveUser: user,
    currentMerchant: user.merchants[0],
  });
}

function makePlatformAccess(permissions: string[]): AccessContext {
  const user: LiveUser = {
    id: "usr_plat_test",
    login: "plat_admin",
    workspaces: ["PLATFORM"],
    platformRoles: ["ADMIN"],
    permissions,
    merchants: [],
  };
  return resolveAccessContext({
    sessionChecking: false,
    workspace: "platform",
    liveUser: user,
    currentMerchant: undefined,
  });
}

function makeProduct(overrides: Partial<Product>): Product {
  return {
    id: "prod_1",
    listingId: "lst_1",
    stockId: "stk_1",
    title: "默认批发商品",
    mode: "wholesale",
    status: "PUBLISHED",
    merchantId: "mer_01",
    merchantName: "测试店铺",
    category: "GENERAL",
    price: 50,
    stock: 20,
    sold: 5,
    updatedAt: "2026-12-10 10:00",
    cover: "默",
    accent: "blue",
    minOrderQty: 1,
    replenishable: true,
    ...overrides,
  };
}

function makeOrder(overrides: Partial<Order>): Order {
  return {
    id: "ord_1001",
    buyer: "张先生 138****0001",
    merchant: "测试店铺",
    merchantId: "mer_01",
    mode: "wholesale",
    item: "商用纸箱 × 10",
    amount: 500,
    statusCode: "TO_SHIP",
    status: "待发货",
    createdAt: "2026-12-10 10:00",
    delivery: "物流",
    state: "ACTIVE",
    paymentState: "PAID",
    lines: [
      {
        id: "line_1",
        listingId: "lst_1",
        stockId: "stk_1",
        title: "商用纸箱",
        quantity: 10,
        shipped: 0,
        received: 0,
        amount: 500,
        fulfillmentMode: "COMPANY_WAREHOUSE",
      },
    ],
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

describe("#483: Low stock #330 parity, clearance unit & non-replenishable CTA", () => {
  it("aligns isProductLowStock, Inventory KPI, and merchantStockAlert strictly with #330 rules", () => {
    const nowMs = Date.parse("2026-12-10T12:00:00Z");
    const takeAllClearance = makeProduct({
      id: "clr_take_all",
      title: "整批买断清仓",
      mode: "clearance",
      saleMode: "TAKE_ALL",
      stock: 1,
      replenishable: false,
      unit: "批",
    });
    const pieceClearanceLow = makeProduct({
      id: "clr_piece_low",
      title: "按件清仓主机",
      mode: "clearance",
      saleMode: "PIECE",
      stock: 3,
      replenishable: false,
      unit: "台",
      expiresAtIso: "2026-12-20T00:00:00Z",
    });
    const expiredClearanceLow = makeProduct({
      id: "clr_expired",
      title: "已过期清仓设备",
      mode: "clearance",
      saleMode: "PIECE",
      stock: 2,
      replenishable: false,
      expired: true,
      effectiveState: "EXPIRED",
      expiresAtIso: "2026-12-01T00:00:00Z",
    });
    const suspendedWholesaleLow = makeProduct({
      id: "wh_suspended",
      title: "已下架低库存批发",
      mode: "wholesale",
      status: "SUSPENDED",
      stock: 2,
      minOrderQty: 5,
    });
    const highMoqWholesaleLow = makeProduct({
      id: "wh_high_moq",
      title: "高起批低余量批发",
      mode: "wholesale",
      status: "PUBLISHED",
      stock: 8,
      minOrderQty: 10,
      unit: "箱",
    });
    const sufficientWholesale = makeProduct({
      id: "wh_ok",
      title: "充足库存批发",
      mode: "wholesale",
      status: "PUBLISHED",
      stock: 12,
      minOrderQty: 10,
    });

    const products = [
      takeAllClearance,
      pieceClearanceLow,
      expiredClearanceLow,
      suspendedWholesaleLow,
      highMoqWholesaleLow,
      sufficientWholesale,
    ];

    expect(isProductLowStock(takeAllClearance, 5, nowMs)).toBe(false);
    expect(isProductLowStock(pieceClearanceLow, 5, nowMs)).toBe(true);
    expect(isProductLowStock(expiredClearanceLow, 5, nowMs)).toBe(false);
    expect(isProductLowStock(suspendedWholesaleLow, 5, nowMs)).toBe(false);
    expect(isProductLowStock(highMoqWholesaleLow, 5, nowMs)).toBe(true);
    expect(isProductLowStock(sufficientWholesale, 5, nowMs)).toBe(false);

    const kpi = buildInventoryKpiSummary({
      products,
      modeTab: "all",
      warningLine: 5,
      hasMoreProducts: false,
      nowMs,
    });
    expect(kpi.lowStockWarnings).toBe(2);

    const alertState = resolveMerchantStockAlertState({
      canInventory: true,
      products,
      summaryLowStockItems: 2,
      nowMs,
    });
    expect(alertState.kind).toBe("list");
    expect(alertState.items.map((item) => item.id)).toEqual([
      "clr_piece_low",
      "wh_high_moq",
    ]);

    const baseSummary: DashboardSummary = {
      scope: "merchant",
      merchantId: "mer_01",
      lowStockItems: 2,
    };
    expect(
      reconcileMerchantLowStockOnCreate({
        summary: baseSummary,
        createdProduct: suspendedWholesaleLow,
        nowMs,
      })?.lowStockItems,
    ).toBe(2);
    expect(
      reconcileMerchantLowStockOnCreate({
        summary: baseSummary,
        createdProduct: highMoqWholesaleLow,
        nowMs,
      })?.lowStockItems,
    ).toBe(3);
    expect(
      reconcileMerchantLowStockSummary({
        summary: baseSummary,
        previousProduct: highMoqWholesaleLow,
        updatedProduct: { ...highMoqWholesaleLow, stock: 15 },
        nowMs,
      })?.lowStockItems,
    ).toBe(1);
  });

  it("maps clearance asset unit via apiProductMapper and renders 查看 instead of 补货 for non-replenishable or read-only inventory", () => {
    const pieceMapped = mapProduct(
      {
        id: "lst_clr_1",
        targetId: "lot_clr_1",
        stockId: "stk_clr_1",
        merchantId: "mer_01",
        scene: "CLEARANCE",
        state: "PUBLISHED",
        version: 1,
      },
      {
        id: "lot_clr_1",
        merchantId: "mer_01",
        title: "二手变频空调",
        category: "EQUIPMENT",
        saleMode: "PIECE",
        unitOrLotPriceCents: 180000,
        assets: [{ name: "空调", quantity: 3, unit: "台" }],
      } as never,
      { id: "stk_clr_1", onHand: 3, reserved: 0, sold: 0, replenishable: false, version: 1 } as never,
      "测试店铺",
      0,
    );
    expect(pieceMapped.unit).toBe("台");
    expect(pieceMapped.replenishable).toBe(false);

    const takeAllMapped = mapProduct(
      {
        id: "lst_clr_2",
        targetId: "lot_clr_2",
        stockId: "stk_clr_2",
        merchantId: "mer_01",
        scene: "CLEARANCE",
        state: "PUBLISHED",
        version: 1,
      },
      {
        id: "lot_clr_2",
        merchantId: "mer_01",
        title: "整批办公椅",
        category: "FURNITURE",
        saleMode: "TAKE_ALL",
        unitOrLotPriceCents: 500000,
        assets: [{ name: "办公椅", quantity: 50, unit: "把" }],
      } as never,
      { id: "stk_clr_2", onHand: 1, reserved: 0, sold: 0, replenishable: false, version: 1 } as never,
      "测试店铺",
      1,
    );
    expect(takeAllMapped.unit).toBe("批");

    const wholesaleLow = makeProduct({
      id: "wh_low_1",
      title: "热销包装箱",
      stock: 4,
      minOrderQty: 5,
      unit: "箱",
      replenishable: true,
    });
    const stockAlert = resolveMerchantStockAlertState({
      canInventory: true,
      products: [pieceMapped, wholesaleLow],
      summaryLowStockItems: 2,
    });

    const { rerender } = render(
      <ConsoleThemeProvider surface="merchant">
        <MerchantDashboardBottomPanels
          products={[pieceMapped, wholesaleLow]}
          orders={[]}
          pendingQuotes={[]}
          pendingQuoteCount={0}
          stockAlert={stockAlert}
          canOrders
          canQuotes
          canInventory
          canAdjustInventory
          loadingMoreProducts={false}
          onNavigate={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.getByText(/台/)).toBeTruthy();
    expect(screen.getByText("补货")).toBeTruthy();
    expect(screen.getByText("查看")).toBeTruthy();

    rerender(
      <ConsoleThemeProvider surface="merchant">
        <MerchantDashboardBottomPanels
          products={[pieceMapped, wholesaleLow]}
          orders={[]}
          pendingQuotes={[]}
          pendingQuoteCount={0}
          stockAlert={stockAlert}
          canOrders
          canQuotes
          canInventory
          canAdjustInventory={false}
          loadingMoreProducts={false}
          onNavigate={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.queryByText("补货")).toBeNull();
    expect(screen.getAllByText("查看").length).toBeGreaterThanOrEqual(2);
  });
});

describe("#485: CLOSED order mapping & after-sales frozen shipment blocking", () => {
  it("maps paid CLOSED orders to CLOSED (never COMPLETED) and flags refundHeldCents orders as AFTER_SALES", () => {
    expect(
      deriveOrderStatusCode({
        state: "CLOSED",
        paymentState: "PAID",
        totalQuantity: 2,
        shippedQuantity: 0,
      }),
    ).toBe("CLOSED");
    expect(
      resolveOrderStatusCode({
        state: "CLOSED",
        paymentState: "PAID",
        status: "已完成",
      }),
    ).toBe("CLOSED");

    const closedRefundedOrder = mapTradeOrder({
      id: "ord_closed_paid",
      state: "CLOSED",
      paymentState: "PAID",
      totalCents: 20000,
      lines: [{ lineId: "l1", title: "测试货品", quantity: 2, goodsCents: 20000 }],
    });
    expect(closedRefundedOrder.statusCode).toBe("CLOSED");
    expect(closedRefundedOrder.status).toBe("已关闭");
    expect(isOrderPaidActive(closedRefundedOrder)).toBe(false);

    const frozenOrder = mapTradeOrder({
      id: "ord_frozen_as",
      state: "ACTIVE",
      paymentState: "PAID",
      totalCents: 20000,
      shipped: { l1: 0 },
      refundBudget: {
        heldCents: { l1: 20000 },
        freightHeld: 0,
        frozenUnshippedQty: { l1: 2 },
      },
      lines: [
        {
          lineId: "l1",
          title: "售后冻结商品",
          quantity: 2,
          goodsCents: 20000,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
      ],
    });
    expect(frozenOrder.refundHeldCents).toBe(20000);
    expect(frozenOrder.statusCode).toBe("AFTER_SALES");
    expect(isOrderAfterSalesBlocked(frozenOrder)).toBe(true);
    expect(isOrderToShip(frozenOrder)).toBe(false);
    expect(isOrderAwaitingShipment(frozenOrder)).toBe(false);
    expect(isOrderMerchantPendingShipment(frozenOrder)).toBe(false);
    expect(isOrderPaidActive(frozenOrder)).toBe(true);
    expect(tabForOrder(frozenOrder)).toBe("AFTER_SALES");

    const normalOrder = makeOrder({ id: "ord_normal" });
    const counts = computeShippingCounts([normalOrder, frozenOrder], new Set());
    expect(counts.WAIT).toBe(1);
    expect(counts.AFTER_SALES).toBe(1);

    render(
      <ConsoleThemeProvider surface="merchant">
        <OrderDrawerFooter
          order={normalOrder}
          mode="ship"
          canShip
          afterSalesBlocked
          remaining={2}
          busy={false}
          onModeChange={vi.fn()}
          onConfirmShipment={vi.fn()}
          onClose={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );
    const submitBtn = screen.getByRole("button", { name: "售后冻结禁发" });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("#484: RBAC honest placeholders, disabled links, read-only order CTA & pending fallback", () => {
  it("renders — for unauthorized KPIs and quotes panel, disables links with muted cursor, and switches read-only order CTA to 查看", () => {
    const shopOnlyAccess = makeMerchantAccess(["merchant.shop.edit"]);
    const vm = buildMerchantDashboardViewModel({
      products: [],
      orders: [],
      quotes: [],
      afterSales: [],
      summary: { scope: "merchant", merchantId: "mer_01" },
      access: shopOnlyAccess,
      range: 7,
      windowValue: "7d",
      hasMoreProducts: false,
      canLoadMoreProducts: false,
    });

    expect(vm.pendingQuoteCount).toBeNull();
    expect(vm.pendingShipmentCount).toBeNull();
    expect(vm.pendingAfterSalesCount).toBeNull();

    render(
      <ConsoleThemeProvider surface="merchant">
        <MerchantDashboardTodoAndKpi
          pendingQuoteCount={vm.pendingQuoteCount}
          pendingShipmentCount={vm.pendingShipmentCount}
          pendingAfterSalesCount={vm.pendingAfterSalesCount}
          canQuotes={vm.canQuotes}
          canOrders={vm.canOrders}
          canShipOrders={vm.canShipOrders}
          canAfterSales={vm.canAfterSales}
          showMoney={false}
          todaySales={0}
          windowSales={0}
          range={7}
          onNavigate={vi.fn()}
        />
        <MerchantDashboardBottomPanels
          products={[]}
          orders={[]}
          pendingQuotes={[]}
          pendingQuoteCount={vm.pendingQuoteCount}
          stockAlert={vm.stockAlert}
          canOrders={vm.canOrders}
          canShipOrders={vm.canShipOrders}
          canQuotes={vm.canQuotes}
          canInventory={vm.canInventory}
          loadingMoreProducts={false}
          onNavigate={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText("待处理询价 (—)")).toBeTruthy();
    expect(screen.getByText("库存预警 (—)")).toBeTruthy();

    const allOrdersBtn = screen.getByRole("button", { name: /全部订单/ });
    expect((allOrdersBtn as HTMLButtonElement).disabled).toBe(true);
    expect(allOrdersBtn.className).toContain("!cursor-not-allowed");

    cleanup();

    const readOnlyOrderAccess = makeMerchantAccess(["merchant.order.read"]);
    const pureDropship = makeOrder({
      id: "ord_ds",
      lines: [
        {
          id: "l_ds",
          listingId: "lst_ds",
          stockId: "stk_ds",
          title: "纯代发商品",
          quantity: 5,
          shipped: 0,
          received: 0,
          amount: 100,
          fulfillmentMode: "SUPPLIER_DROPSHIP",
        },
      ],
    });
    const frozenOrder = makeOrder({ id: "ord_fr", refundHeldCents: 5000 });
    const validOrder = makeOrder({ id: "ord_ok" });

    expect(
      resolvePendingOrderCount({
        isPlatform: false,
        orderList: [pureDropship, frozenOrder, validOrder],
        dashboardSummary: null,
      }),
    ).toBe(1);

    const roVm = buildMerchantDashboardViewModel({
      products: [],
      orders: [pureDropship, frozenOrder, validOrder],
      quotes: [],
      afterSales: [],
      summary: null,
      access: readOnlyOrderAccess,
      range: 7,
      windowValue: "7d",
      hasMoreProducts: false,
      canLoadMoreProducts: false,
    });
    expect(roVm.pendingShipmentCount).toBe(1);
    expect(roVm.canShipOrders).toBe(false);

    render(
      <ConsoleThemeProvider surface="merchant">
        <MerchantDashboardTodoAndKpi
          pendingQuoteCount={roVm.pendingQuoteCount}
          pendingShipmentCount={roVm.pendingShipmentCount}
          pendingAfterSalesCount={roVm.pendingAfterSalesCount}
          canQuotes={roVm.canQuotes}
          canOrders={roVm.canOrders}
          canShipOrders={roVm.canShipOrders}
          canAfterSales={roVm.canAfterSales}
          showMoney={false}
          todaySales={0}
          windowSales={0}
          range={7}
          onNavigate={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );
    expect(screen.queryByRole("button", { name: /去发货/ })).toBeNull();
    expect(screen.getByRole("button", { name: /查看/ })).toBeTruthy();
  });
});

describe("#486 & #487: Window switch stability & refresh error handling", () => {
  it("keeps dashboard chart mounted while transitioning 7d -> 30d and does not advance refreshedAt on HTTP 500", async () => {
    let resolve30d: ((value: Response) => void) | null = null;
    let shouldFailRefresh = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/dashboard?scope=merchant")) {
        if (shouldFailRefresh) {
          return new Response(
            JSON.stringify({ code: "INTERNAL_ERROR", message: "db error" }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("window=30d")) {
          return new Promise<Response>((resolve) => {
            resolve30d = resolve;
          });
        }
        return Response.json({
          data: {
            scope: "merchant",
            merchantId: "mer_01",
            window: "7d",
            pendingQuotes: 2,
            pendingShipments: 3,
            pendingAfterSales: 1,
            paidGmvCents: 120000,
            paidByDay: {
              "2026-12-10": { paidOrders: 2, paidGmvCents: 120000 },
            },
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    const ownerAccess = makeMerchantAccess([], true, []);
    const notifySpy = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <MerchantDashboardPage
            liveUserId="usr_m01_test"
            merchantId="mer_01"
            merchantName="源头精选店"
            access={ownerAccess}
            onNotify={notifySpy}
            onNavigate={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("成交额趋势")).toBeTruthy();
    const refreshedLabelBefore = screen.getByText(/更新于 /).textContent;

    fireEvent.click(screen.getByText("近 30 天"));
    await waitFor(() => {
      expect(resolve30d).not.toBeNull();
    });
    // Chart remains stably mounted during in-flight 30d fetch (no full-screen or full-page skeleton wipe)
    expect(screen.getByText("成交额趋势")).toBeTruthy();

    resolve30d?.(
      Response.json({
        data: {
          scope: "merchant",
          merchantId: "mer_01",
          window: "30d",
          pendingQuotes: 2,
          pendingShipments: 3,
          pendingAfterSales: 1,
          paidGmvCents: 450000,
          paidByDay: {
            "2026-12-10": { paidOrders: 4, paidGmvCents: 450000 },
          },
        },
      }),
    );

    await waitFor(() => {
      expect(screen.queryByText("更新中…")).toBeNull();
    });

    // Now simulate HTTP 500 on manual refresh
    shouldFailRefresh = true;
    fireEvent.click(screen.getByRole("button", { name: "刷新工作台" }));

    expect(await screen.findByText("刷新工作台数据失败")).toBeTruthy();
    expect(notifySpy).toHaveBeenCalled();
    expect(screen.getByText(/更新于 /).textContent).toBe(refreshedLabelBefore);
  });

  it("keeps PlatformDashboard chart mounted while switching 7d -> 30d", async () => {
    let resolve30d: ((value: Response) => void) | null = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/dashboard?scope=platform")) {
        if (url.includes("window=30d")) {
          return new Promise<Response>((resolve) => {
            resolve30d = resolve;
          });
        }
        return Response.json({
          data: {
            scope: "platform",
            window: "7d",
            paidGmvCents: 300000,
            paidOrders: 5,
            paidByDay: { "2026-12-10": { paidOrders: 5, paidGmvCents: 300000 } },
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    const access = makePlatformAccess([
      "platform.reconciliation.read",
      "platform.order.read",
    ]);

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <PlatformDashboard
            liveUserId="usr_plat_test"
            access={access}
            windowValue="7d"
            onWindowChange={vi.fn()}
            onNavigate={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("交易额与订单趋势")).toBeTruthy();

    rerender(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <PlatformDashboard
            liveUserId="usr_plat_test"
            access={access}
            windowValue="30d"
            onWindowChange={vi.fn()}
            onNavigate={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(resolve30d).not.toBeNull();
    });
    expect(screen.getByText("交易额与订单趋势")).toBeTruthy();
    resolve30d?.(
      Response.json({
        data: {
          scope: "platform",
          window: "30d",
          paidGmvCents: 900000,
          paidOrders: 15,
          paidByDay: { "2026-12-10": { paidOrders: 15, paidGmvCents: 900000 } },
        },
      }),
    );
  });
});

describe("#488: QuickSearchBar merchant order filter, seed forwarding & maxLength", () => {
  it("enforces maxLength=100, filters unpaid/closed/pure-dropship orders in merchant workspace, and forwards search keyword", () => {
    const access = makeMerchantAccess([], true, []);
    const onSelectSearch = vi.fn();
    const onNavigate = vi.fn();

    const paidOrder = makeOrder({ id: "ord_paid_visible", item: "工业纸箱" });
    const unpaidOrder = makeOrder({
      id: "ord_unpaid_hidden",
      item: "工业纸箱未付",
      statusCode: "PENDING_PAYMENT",
      status: "待付款",
      paymentState: "UNPAID",
    });
    const closedOrder = makeOrder({
      id: "ord_closed_hidden",
      item: "工业纸箱已关闭",
      statusCode: "CLOSED",
      status: "已关闭",
      state: "CLOSED",
    });
    const dropshipOrder = makeOrder({
      id: "ord_dropship_hidden",
      item: "工业纸箱纯代发",
      lines: [
        {
          id: "l_ds",
          listingId: "lst_ds",
          stockId: "stk_ds",
          title: "工业纸箱纯代发",
          quantity: 1,
          shipped: 0,
          received: 0,
          amount: 100,
          fulfillmentMode: "SUPPLIER_DROPSHIP",
        },
      ],
    });

    render(
      <QuickSearchBar
        workspace="merchant"
        access={access}
        orders={[paidOrder, unpaidOrder, closedOrder, dropshipOrder]}
        onNavigate={onNavigate}
        onSelectSearch={onSelectSearch}
      />,
    );

    const input = screen.getByLabelText("全局快捷搜索") as HTMLInputElement;
    expect(input.maxLength).toBe(100);

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "a".repeat(160) } });
    expect(input.value.length).toBe(100);

    fireEvent.change(input, { target: { value: "工业纸箱" } });
    expect(screen.getByText(/工业纸箱/)).toBeTruthy();
    expect(screen.queryByText(/工业纸箱未付/)).toBeNull();
    expect(screen.queryByText(/工业纸箱已关闭/)).toBeNull();
    expect(screen.queryByText(/工业纸箱纯代发/)).toBeNull();

    fireEvent.click(screen.getByRole("option"));
    expect(onSelectSearch).toHaveBeenCalledWith("orders", "ord_paid_visible");
    expect(onNavigate).toHaveBeenCalledWith("orders");
  });
});

describe("#489 & #462: Wholesale-only scene gating & sidebar after-sales badge", () => {
  it("hides clearance/quotes entries when ENABLED_SCENES=WHOLESALE and renders merchant after-sales badge", () => {
    const ownerAccess = makeMerchantAccess([], true, []);
    const { rerender } = render(
      <ConsoleLayout
        surface="merchant"
        section="dashboard"
        access={ownerAccess}
        enabledScenes={["WHOLESALE"]}
        dashboardSummary={{
          scope: "merchant",
          pendingShipments: 2,
          pendingAfterSales: 4,
          pendingQuotes: 3,
        }}
        onWorkspaceChange={vi.fn()}
        onSectionChange={vi.fn()}
      >
        <div>内容</div>
      </ConsoleLayout>,
    );

    expect(screen.queryByText("清仓批次")).toBeNull();
    expect(screen.queryByText("客户询盘")).toBeNull();
    expect(screen.getByText("商品与报价")).toBeTruthy();
    expect(screen.getByText("售后服务")).toBeTruthy();
    // #462: after-sales badge displays pendingAfterSales=4
    expect(screen.getByTitle("待处理 4 项")).toBeTruthy();

    rerender(
      <ConsoleLayout
        surface="platform"
        section="dashboard"
        access={makePlatformAccess([
          "platform.clearance.review",
          "platform.wholesale.review",
        ])}
        enabledScenes={["WHOLESALE"]}
        onWorkspaceChange={vi.fn()}
        onSectionChange={vi.fn()}
      >
        <div>平台内容</div>
      </ConsoleLayout>,
    );
    expect(screen.queryByText("企业清仓审核")).toBeNull();
    expect(screen.getByText("批发商品审核")).toBeTruthy();

    const platformVm = buildPlatformDashboardViewModel({
      products: [],
      summary: {
        scope: "platform",
        window: "7d",
        pendingClearanceReviews: 5,
        pendingWholesaleReviews: 2,
        publishedClearanceListings: 10,
        publishedWholesaleListings: 8,
      },
      access: makePlatformAccess([
        "platform.clearance.review",
        "platform.wholesale.review",
      ]),
      enabledScenes: ["WHOLESALE"],
      windowValue: "7d",
    });
    expect(platformVm.catalogPanel.pills.some((p) => p.key === "clearance")).toBe(false);
    expect(platformVm.catalogPanel.pills.some((p) => p.key === "wholesale")).toBe(true);
  });
});

describe("#490 & #491: Thumbnail sizing, SVG chart geometry, role names, quote time & appointments", () => {
  it("enforces fixed 36x36 thumbnail, aligned chart baseline/capsule/Y-axis, Chinese role labels, quote submitted time, and appointment entry", () => {
    // Chart geometry checks (#491)
    const zeroSeries = [
      { value: 0 },
      { value: 0 },
      { value: 0 },
    ];
    const zeroScale = computeChartYAxisScale(zeroSeries);
    expect(zeroScale.maxLabel).toBe("100");
    expect(zeroScale.midLabel).toBe("50");
    expect(zeroScale.maxLabel).not.toBe(zeroScale.midLabel);

    const tinyScale = computeChartYAxisScale([{ value: 1 }]);
    expect(tinyScale.maxLabel).toBe("2");
    expect(tinyScale.midLabel).toBe("1");

    const zeroPath = chartPath(zeroSeries, 620, 210, zeroScale.max);
    for (const pt of zeroPath.coordinates) {
      expect(pt.y).toBe(CHART_BASELINE_Y);
    }

    const rightCapsule = computeChartCapsuleCoords({ x: 620, y: 193 });
    expect(rightCapsule.rectX).toBe(508);
    expect(rightCapsule.rectX + 108).toBeLessThanOrEqual(620);
    expect(rightCapsule.textX).toBe(562);

    const leftCapsule = computeChartCapsuleCoords({ x: 0, y: 28 });
    expect(leftCapsule.rectX).toBe(4);
    expect(leftCapsule.textX).toBe(58);

    // Custom Chinese role name (#491)
    const customNameMap = new Map([["SHOPB_MGR", "B店运营主管"]]);
    expect(
      formatMerchantRole(
        {
          id: "mer_b",
          name: "B店",
          state: "ACTIVE",
          owner: false,
          roles: ["SHOPB_MGR"],
          permissions: ["merchant.staff.manage"],
        },
        customNameMap,
      ),
    ).toBe("B店运营主管");
    expect(
      formatMerchantRole({
        id: "mer_a",
        name: "A店",
        state: "ACTIVE",
        owner: false,
        roles: ["M01_INV_READ"],
        permissions: ["merchant.inventory.read"],
      }),
    ).toBe("库存查看专员");
    expect(
      formatMerchantRole({
        id: "mer_a",
        name: "A店",
        state: "ACTIVE",
        owner: false,
        roles: ["M01_PICKUP"],
        permissions: ["merchant.pickup.verify"],
      }),
    ).toBe("自提核销专员");

    // Quote meta (#491)
    const requestedQuote: Quote = {
      id: "q_1",
      buyer: "李采购",
      product: "清仓空压机",
      quantity: 2,
      target: 1500,
      status: "待回复",
      rawState: "REQUESTED",
      expires: "—",
      createdAt: "2026-12-10 09:30",
    };
    expect(formatDashboardQuoteMeta(requestedQuote)).toBe(
      "李采购 · 提交于 2026-12-10 09:30",
    );
    expect(
      formatDashboardQuoteMeta({ ...requestedQuote, createdAt: "近期提交" }),
    ).toBe("李采购 · 近期提交");

    // Thumbnail 36x36 (#490) + appointment reminder (#491)
    const visited: Section[] = [];
    const { container } = render(
      <ConsoleThemeProvider surface="merchant">
        <MerchantDashboardTodoAndKpi
          pendingQuoteCount={1}
          pendingAppointmentCount={2}
          pendingShipmentCount={1}
          pendingAfterSalesCount={0}
          canQuotes
          canAppointments
          canOrders
          canShipOrders
          canAfterSales
          showMoney={false}
          todaySales={0}
          windowSales={0}
          range={7}
          onNavigate={(sec) => visited.push(sec)}
        />
        <MerchantDashboardBottomPanels
          products={[]}
          orders={[makeOrder({ id: "ord_thumb_1" })]}
          pendingQuotes={[requestedQuote]}
          pendingQuoteCount={1}
          stockAlert={resolveMerchantStockAlertState({
            canInventory: true,
            products: [],
            summaryLowStockItems: 0,
          })}
          canOrders
          canShipOrders
          canQuotes
          canInventory
          loadingMoreProducts={false}
          onNavigate={(sec) => visited.push(sec)}
        />
      </ConsoleThemeProvider>,
    );

    const visual = container.querySelector(".mp-visual");
    expect(visual).not.toBeNull();
    expect(visual?.className).toContain("h-9");
    expect(visual?.className).toContain("w-9");
    expect(visual?.className).toContain("shrink-0");
    expect(visual?.className).toContain("flex-none");

    expect(screen.getByText(/待确认看货预约/)).toBeTruthy();
    expect(screen.getByText("李采购 · 提交于 2026-12-10 09:30")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /前往处理看货预约/ }));
    expect(visited).toContain("quotes");
  });
});

describe("#482: Cross-subpage write mutations invalidate dashboard summary automatically", () => {
  it("invalidates merchant dashboard on quote, shipment, after-sales, and merchant inventory adjustments, plus platform dashboard on merchant sellerType changes", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/commands/inventory.adjust")) {
        return Response.json({
          data: { id: "stk_1", onHand: 15, reserved: 0, sold: 0, version: 2, replenishable: true },
        });
      }
      if (url.includes("/api/commands/quotation.issue")) {
        return Response.json({ data: { id: "q_1", state: "ISSUED", version: 2 } });
      }
      if (url.includes("/api/commands/shipment.create")) {
        return Response.json({ data: { id: "shp_1", orderId: "ord_1001" } });
      }
      if (url.includes("/api/resources/orders/ord_1001")) {
        return Response.json({
          data: {
            id: "ord_1001",
            merchantId: "mer_01",
            state: "ACTIVE",
            paymentState: "PAID",
            totalCents: 50000,
            shipped: { line_1: 10 },
            lines: [{ lineId: "line_1", title: "商用纸箱", quantity: 10, goodsCents: 50000 }],
          },
        });
      }
      if (url.includes("/api/commands/aftersales.review")) {
        return Response.json({ data: { id: "as_1", state: "APPROVED" } });
      }
      if (url.includes("/api/commands/merchant.sellerType")) {
        return Response.json({
          data: { id: "mer_01", legalName: "测试公司", state: "ACTIVE", sellerType: "FACTORY" },
        });
      }
      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    function MutationHarness() {
      const adjustInv = useAdjustInventoryMutation("usr_m01_test");
      const issueQuote = useIssueMerchantQuoteMutation("usr_m01_test", "mer_01");
      const shipOrder = useShipMerchantOrderMutation("usr_m01_test", "mer_01");
      const reviewAs = useReviewMerchantAfterSalesMutation("usr_m01_test", "mer_01");
      const changeSellerType = useChangeMerchantSellerTypeMutation("usr_plat_test");

      return (
        <div>
          <button
            type="button"
            onClick={() =>
              void adjustInv.submitAsync({
                product: makeProduct({ id: "prod_1", stockId: "stk_1", merchantId: "mer_01" }),
                signedDelta: 5,
                reason: "日常入库补货",
                scope: "merchant",
                merchantId: "mer_01",
              })
            }
          >
            run-inv
          </button>
          <button
            type="button"
            onClick={() =>
              void issueQuote.submitAsync({
                quote: {
                  id: "q_1",
                  lotId: "lot_1",
                  buyer: "买家",
                  product: "设备",
                  quantity: 1,
                  target: 100,
                  status: "待回复",
                  expires: "—",
                },
                unitPrice: 100,
                expiresAt: "2026-12-15T00:00:00Z",
              })
            }
          >
            run-quote
          </button>
          <button
            type="button"
            onClick={() =>
              void shipOrder.submitAsync({
                order: makeOrder({ id: "ord_1001" }),
                quantities: { line_1: 10 },
                carrier: "顺丰速运",
                trackingNo: "SF1234567890",
                pickupLocation: "",
              })
            }
          >
            run-ship
          </button>
          <button
            type="button"
            onClick={() =>
              void reviewAs.submitAsync({
                afterSalesId: "as_1",
                approve: true,
                reason: "同意售后",
              })
            }
          >
            run-aftersales
          </button>
          <button
            type="button"
            onClick={() =>
              void changeSellerType.submitAsync({
                merchantId: "mer_01",
                sellerType: "FACTORY",
                reason: "升级源头工厂",
              })
            }
          >
            run-seller-type
          </button>
        </div>
      );
    }

    render(
      <QueryClientProvider client={queryClient}>
        <MutationHarness />
      </QueryClientProvider>,
    );

    const expectedMerchantDashboardPrefix = merchantQueryKeys.dashboardPrefix(
      "usr_m01_test",
      "mer_01",
    );
    const expectedPlatformDashboardPrefix =
      platformQueryKeys.dashboardPrefix("usr_plat_test");

    const hasInvalidated = (expectedKey: readonly unknown[]) =>
      invalidateSpy.mock.calls.some(
        ([arg]) => JSON.stringify(arg?.queryKey) === JSON.stringify(expectedKey),
      );

    fireEvent.click(screen.getByText("run-inv"));
    await waitFor(() => {
      expect(hasInvalidated(expectedMerchantDashboardPrefix)).toBe(true);
    });

    invalidateSpy.mockClear();
    fireEvent.click(screen.getByText("run-quote"));
    await waitFor(() => {
      expect(hasInvalidated(expectedMerchantDashboardPrefix)).toBe(true);
    });

    invalidateSpy.mockClear();
    fireEvent.click(screen.getByText("run-ship"));
    await waitFor(() => {
      expect(hasInvalidated(expectedMerchantDashboardPrefix)).toBe(true);
    });

    invalidateSpy.mockClear();
    fireEvent.click(screen.getByText("run-aftersales"));
    await waitFor(() => {
      expect(hasInvalidated(expectedMerchantDashboardPrefix)).toBe(true);
    });

    invalidateSpy.mockClear();
    fireEvent.click(screen.getByText("run-seller-type"));
    await waitFor(() => {
      expect(hasInvalidated(expectedPlatformDashboardPrefix)).toBe(true);
    });
  });
});
