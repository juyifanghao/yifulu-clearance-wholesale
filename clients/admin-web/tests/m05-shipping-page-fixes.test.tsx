// @vitest-environment happy-dom

import { StrictMode, createRef } from "react";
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
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import {
  MERCHANT_PERMISSION_CODES,
  resolveAccessContext,
  type AccessContext,
} from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { ShippingPage } from "../src/pages/merchant/ShippingPage";
import { PickupVerificationStation } from "../src/pages/merchant/shipping/PickupVerificationStation";
import {
  exportOrders,
  resolveShippingOrderStatusDisplay,
  tabForOrder,
} from "../src/pages/merchant/shipping/shippingHelpers";
import {
  INITIAL_FILTER_STATE,
  INITIAL_STATION_STATE,
  computeShippingCounts,
  filterShippingOrders,
} from "../src/pages/merchant/shipping/shippingPageModel";
import type { LiveUser, Order } from "../src/types";
import * as csvUtils from "../src/utils/csv";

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

function makeMerchantAccess(permissions: string[], role = "OWNER"): AccessContext {
  const merchantRecord = {
    id: "mer_m05_01",
    name: "杭州钱塘仓测试店铺",
    role,
    state: "ACTIVE",
    sellerType: "FACTORY" as const,
    permissions,
  };
  const user: LiveUser = {
    id: `usr_m05_${role.toLowerCase()}`,
    login: `m05_${role.toLowerCase()}`,
    roles: ["SELLER"],
    permissions,
    merchants: [merchantRecord],
    suppliers: [],
  };
  return resolveAccessContext({
    workspace: "merchant",
    liveUser: user,
    currentMerchant: merchantRecord,
  });
}

const fullMerchantAccess = makeMerchantAccess([...MERCHANT_PERMISSION_CODES], "OWNER");
const readOnlyMerchantAccess = makeMerchantAccess(
  ["merchant.dashboard.read", "merchant.order.read"],
  "VIEWER",
);

function makeOrder(overrides: Partial<Order>): Order {
  return {
    id: "ord_default",
    buyer: "周采购",
    merchant: "杭州钱塘仓测试店铺",
    merchantId: "mer_m05_01",
    mode: "wholesale",
    item: "304不锈钢工业桶",
    amount: 500,
    statusCode: "TO_SHIP",
    status: "待发货",
    createdAt: "2026-12-10 10:00",
    delivery: "物流",
    state: "ACTIVE",
    paymentState: "PAID",
    lines: [
      {
        id: "line_w1",
        listingId: "lst_w1",
        stockId: "stk_w1",
        title: "304不锈钢工业桶",
        quantity: 4,
        shipped: 0,
        received: 0,
        amount: 500,
        fulfillmentMode: "COMPANY_WAREHOUSE",
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

describe("Issue #542: Warehouse-scoped SSOT, ready-pickup exclusion, station count & CSV export", () => {
  it("classifies mixed orders by warehouse lines only and exports warehouse shipped qty", () => {
    const mixedWaitOrder = makeOrder({
      id: "ord_mixed_wait",
      statusCode: "PARTIALLY_SHIPPED",
      status: "部分发货",
      lines: [
        {
          id: "line_w",
          listingId: "lst_w",
          stockId: "stk_w",
          title: "公司自仓周转桶",
          quantity: 4,
          shipped: 0,
          received: 0,
          amount: 400,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
        {
          id: "line_d",
          listingId: "lst_d",
          stockId: "stk_d",
          title: "供应商代发配件",
          quantity: 3,
          shipped: 3,
          received: 0,
          amount: 300,
          fulfillmentMode: "SUPPLIER_DROPSHIP",
        },
      ],
    });

    const mixedPartialOrder = makeOrder({
      id: "ord_mixed_partial",
      statusCode: "PARTIALLY_SHIPPED",
      status: "部分发货",
      lines: [
        {
          id: "line_w2",
          listingId: "lst_w2",
          stockId: "stk_w2",
          title: "公司自仓托盘",
          quantity: 4,
          shipped: 2,
          received: 0,
          amount: 400,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
        {
          id: "line_d2",
          listingId: "lst_d2",
          stockId: "stk_d2",
          title: "供应商代发螺母",
          quantity: 3,
          shipped: 0,
          received: 0,
          amount: 100,
          fulfillmentMode: "SUPPLIER_DROPSHIP",
        },
      ],
    });

    const mixedWarehouseDoneOrder = makeOrder({
      id: "ord_mixed_shipped",
      statusCode: "PARTIALLY_SHIPPED",
      status: "部分发货",
      lines: [
        {
          id: "line_w3",
          listingId: "lst_w3",
          stockId: "stk_w3",
          title: "公司自仓电机",
          quantity: 4,
          shipped: 4,
          received: 0,
          amount: 800,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
        {
          id: "line_d3",
          listingId: "lst_d3",
          stockId: "stk_d3",
          title: "供应商代发线缆",
          quantity: 3,
          shipped: 0,
          received: 0,
          amount: 200,
          fulfillmentMode: "SUPPLIER_DROPSHIP",
        },
      ],
    });

    const legacyNoLinesOrder = makeOrder({
      id: "ord_legacy_done",
      statusCode: "COMPLETED",
      status: "已完成",
      state: "COMPLETED",
      lines: [],
    });

    expect(tabForOrder(mixedWaitOrder)).toBe("WAIT");
    expect(tabForOrder(mixedPartialOrder)).toBe("PARTIAL");
    expect(tabForOrder(mixedWarehouseDoneOrder)).toBe("SHIPPED");
    expect(tabForOrder(legacyNoLinesOrder)).toBe("DONE");

    const allOrders = [
      mixedWaitOrder,
      mixedPartialOrder,
      mixedWarehouseDoneOrder,
      legacyNoLinesOrder,
    ];
    const counts = computeShippingCounts(allOrders, new Set());
    expect(counts).toEqual({
      WAIT: 1,
      PARTIAL: 1,
      PICKUP_WAIT: 0,
      SHIPPED: 1,
      AFTER_SALES: 0,
      DONE: 1,
    });

    expect(
      filterShippingOrders(
        allOrders,
        { ...INITIAL_FILTER_STATE, tab: "WAIT" },
        new Set(),
      ).map((o) => o.id),
    ).toEqual(["ord_mixed_wait"]);
    expect(
      filterShippingOrders(
        allOrders,
        { ...INITIAL_FILTER_STATE, tab: "PARTIAL" },
        new Set(),
      ).map((o) => o.id),
    ).toEqual(["ord_mixed_partial"]);
    expect(
      filterShippingOrders(
        allOrders,
        { ...INITIAL_FILTER_STATE, tab: "SHIPPED" },
        new Set(),
      ).map((o) => o.id),
    ).toEqual(["ord_mixed_shipped"]);

    const downloadSpy = vi
      .spyOn(csvUtils, "downloadCsvFile")
      .mockImplementation(() => undefined);
    exportOrders([mixedWaitOrder, mixedPartialOrder]);
    expect(downloadSpy).toHaveBeenCalledTimes(1);
    const [, , rows] = downloadSpy.mock.calls[0];
    expect(rows[0][4]).toBe(0);
    expect(rows[1][4]).toBe(2);
  });

  it("excludes ready-pickup orders from SHIPPED while keeping partial pickup orders in both PICKUP_WAIT and PARTIAL", () => {
    const fullReadyPickup = makeOrder({
      id: "ord_pickup_full",
      delivery: "自提",
      statusCode: "SHIPPED",
      status: "已发货",
      lines: [
        {
          id: "l_pf",
          listingId: "lst_pf",
          stockId: "stk_pf",
          title: "全备自提冷柜",
          quantity: 2,
          shipped: 2,
          received: 0,
          amount: 1000,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
      ],
    });
    const partialReadyPickup = makeOrder({
      id: "ord_pickup_partial",
      delivery: "自提",
      statusCode: "PARTIALLY_SHIPPED",
      status: "部分发货",
      lines: [
        {
          id: "l_pp",
          listingId: "lst_pp",
          stockId: "stk_pp",
          title: "分批自提货架",
          quantity: 4,
          shipped: 2,
          received: 0,
          amount: 1200,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
      ],
    });
    const shippedExpress = makeOrder({
      id: "ord_express_shipped",
      delivery: "物流",
      statusCode: "SHIPPED",
      status: "已发货",
      lines: [
        {
          id: "l_es",
          listingId: "lst_es",
          stockId: "stk_es",
          title: "快递已发零件",
          quantity: 2,
          shipped: 2,
          received: 0,
          amount: 300,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
      ],
    });

    const orders = [fullReadyPickup, partialReadyPickup, shippedExpress];
    const readyPickupIds = new Set(["ord_pickup_full", "ord_pickup_partial"]);

    const counts = computeShippingCounts(orders, readyPickupIds);
    expect(counts.PICKUP_WAIT).toBe(2);
    expect(counts.PARTIAL).toBe(1);
    expect(counts.SHIPPED).toBe(1);

    expect(
      filterShippingOrders(
        orders,
        { ...INITIAL_FILTER_STATE, tab: "SHIPPED" },
        readyPickupIds,
      ).map((o) => o.id),
    ).toEqual(["ord_express_shipped"]);
    expect(
      filterShippingOrders(
        orders,
        { ...INITIAL_FILTER_STATE, tab: "PICKUP_WAIT" },
        readyPickupIds,
      ).map((o) => o.id),
    ).toEqual(["ord_pickup_full", "ord_pickup_partial"]);
    expect(
      filterShippingOrders(
        orders,
        { ...INITIAL_FILTER_STATE, tab: "PARTIAL" },
        readyPickupIds,
      ).map((o) => o.id),
    ).toEqual(["ord_pickup_partial"]);
  });

  it("renders batch vs order count and loadError degradation in PickupVerificationStation", () => {
    const stationRef = createRef<HTMLDivElement>();
    const { rerender } = render(
      <ConsoleThemeProvider surface="merchant">
        <PickupVerificationStation
          stationRef={stationRef}
          readyPickupCount={3}
          readyPickupOrderCount={2}
          canVerifyPickup
          station={INITIAL_STATION_STATE}
          onCodeChange={() => undefined}
          onLookup={() => undefined}
          onResetPreview={() => undefined}
          onConfirmHandover={() => undefined}
        />
      </ConsoleThemeProvider>,
    );
    expect(screen.getByText("待自提 3 笔（2 单）")).toBeTruthy();

    rerender(
      <ConsoleThemeProvider surface="merchant">
        <PickupVerificationStation
          stationRef={stationRef}
          readyPickupCount={2}
          readyPickupOrderCount={2}
          canVerifyPickup
          station={INITIAL_STATION_STATE}
          onCodeChange={() => undefined}
          onLookup={() => undefined}
          onResetPreview={() => undefined}
          onConfirmHandover={() => undefined}
        />
      </ConsoleThemeProvider>,
    );
    expect(screen.getByText("待自提 2 笔")).toBeTruthy();

    rerender(
      <ConsoleThemeProvider surface="merchant">
        <PickupVerificationStation
          stationRef={stationRef}
          readyPickupCount={2}
          readyPickupOrderCount={2}
          loadError
          canVerifyPickup
          station={INITIAL_STATION_STATE}
          onCodeChange={() => undefined}
          onLookup={() => undefined}
          onResetPreview={() => undefined}
          onConfirmHandover={() => undefined}
        />
      </ConsoleThemeProvider>,
    );
    expect(screen.getByText("待自提 —")).toBeTruthy();
  });

  it("renders '去发货' (not '继续发货') for mixed order with 0 warehouse shipped qty", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      if (url.includes("view=orders")) {
        return Response.json({
          data: {
            items: [
              {
                id: "ord_mixed_ui",
                version: 1,
                merchantId: "mer_m05_01",
                scene: "WHOLESALE",
                state: "ACTIVE",
                paymentState: "PAID",
                goodsCents: 70000,
                freightCents: 0,
                totalCents: 70000,
                createdAt: "2026-12-10T02:00:00Z",
                delivery: {
                  method: "SHIP",
                  receiver: "吴经理",
                  phone: "13800001111",
                  address: "杭州钱塘区100号",
                },
                lines: [
                  {
                    lineId: "l_wh",
                    listingId: "lst_wh",
                    title: "自仓重型钢箱",
                    quantity: 4,
                    goodsCents: 40000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                  {
                    lineId: "l_ds",
                    listingId: "lst_ds",
                    title: "代发配件包",
                    quantity: 3,
                    goodsCents: 30000,
                    fulfillmentMode: "SUPPLIER_DROPSHIP",
                  },
                ],
                shipped: { l_ds: 3 },
                received: {},
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_m05_owner"
            merchantId="mer_m05_01"
            merchantName="杭州钱塘仓测试店铺"
            access={fullMerchantAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/自仓重型钢箱/)).toBeTruthy();
    expect(screen.getByText(/应发 4 · 已发 0/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "去发货" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "继续发货" })).toBeNull();
  });
});

describe("Issue #541 (List part): Partial pickup order shows '继续备货' alongside pickup code input", () => {
  it("renders '继续备货' button and opens OrderDrawer in ship mode for partially prepared pickup order", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      if (url.includes("view=orders")) {
        return Response.json({
          data: {
            items: [
              {
                id: "ord_pk_partial_541",
                version: 2,
                merchantId: "mer_m05_01",
                scene: "CLEARANCE",
                state: "ACTIVE",
                paymentState: "PAID",
                goodsCents: 120000,
                freightCents: 0,
                totalCents: 120000,
                createdAt: "2026-12-10T03:00:00Z",
                delivery: {
                  method: "PICKUP",
                  receiver: "林老板",
                  phone: "13900002222",
                  address: "杭州一仓自提点",
                },
                lines: [
                  {
                    lineId: "l_pk_p",
                    listingId: "lst_pk_p",
                    title: "分批自提展示柜",
                    quantity: 4,
                    goodsCents: 120000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: { l_pk_p: 2 },
                received: {},
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=shipments")) {
        return Response.json({
          data: {
            items: [
              {
                id: "shp_pk_ready_1",
                version: 1,
                merchantId: "mer_m05_01",
                orderId: "ord_pk_partial_541",
                method: "PICKUP",
                state: "READY",
                quantities: { l_pk_p: 2 },
                received: {},
                pickupLocation: "杭州一仓自提点",
                pickupExpiresAt: "2026-12-20T10:00:00Z",
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_m05_owner"
            merchantId="mer_m05_01"
            merchantName="杭州钱塘仓测试店铺"
            access={fullMerchantAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // Switch to PARTIAL tab and verify partial pickup order shows BOTH '继续备货' and inline pickup code input
    const partialTab = await screen.findByRole("tab", { name: "部分发货 (1)" });
    fireEvent.click(partialTab);
    expect(await screen.findByText(/分批自提展示柜/)).toBeTruthy();
    const continueBtn = screen.getByRole("button", { name: "继续备货" });
    expect(continueBtn).toBeTruthy();
    expect(screen.getByLabelText("列表快捷提货码输入")).toBeTruthy();

    fireEvent.click(continueBtn);
    expect(await screen.findByLabelText("自提门店地点")).toBeTruthy();
  });
});

describe("Issue #544: Single invalidation refetch (no double reload) & page 2 preservation", () => {
  it("preserves page 2 order after shipping and avoids firing a duplicate reload burst", async () => {
    let p2Shipped = false;
    let ordersFetchesAfterShip = 0;
    let shipmentsFetchesAfterShip = 0;
    let trackingShipFetches = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({
          data: {
            status: "UP",
            liveMode: true,
            waybillConfigured: false,
          },
        });
      }
      if (url.includes("view=orders")) {
        if (trackingShipFetches) ordersFetchesAfterShip += 1;
        if (url.includes("cursor=cursor_p2")) {
          return Response.json({
            data: {
              items: [
                {
                  id: "ord_p2_544",
                  version: p2Shipped ? 2 : 1,
                  merchantId: "mer_m05_01",
                  scene: "WHOLESALE",
                  state: p2Shipped ? "SHIPPED" : "ACTIVE",
                  paymentState: "PAID",
                  goodsCents: 50000,
                  freightCents: 0,
                  totalCents: 50000,
                  createdAt: "2026-12-09T01:00:00Z",
                  delivery: {
                    method: "SHIP",
                    receiver: "第二页客户",
                    phone: "13800003333",
                    address: "杭州市西湖区2号",
                  },
                  lines: [
                    {
                      lineId: "l_p2",
                      listingId: "lst_p2",
                      title: "第二页重型货架",
                      quantity: 2,
                      goodsCents: 50000,
                      fulfillmentMode: "COMPANY_WAREHOUSE",
                    },
                  ],
                  shipped: p2Shipped ? { l_p2: 2 } : {},
                  received: {},
                },
              ],
              nextCursor: null,
            },
          });
        }
        return Response.json({
          data: {
            items: [
              {
                id: "ord_p1_544",
                version: 1,
                merchantId: "mer_m05_01",
                scene: "WHOLESALE",
                state: "ACTIVE",
                paymentState: "PAID",
                goodsCents: 30000,
                freightCents: 0,
                totalCents: 30000,
                createdAt: "2026-12-10T01:00:00Z",
                delivery: {
                  method: "SHIP",
                  receiver: "第一页客户",
                  phone: "13800004444",
                  address: "杭州市滨江区1号",
                },
                lines: [
                  {
                    lineId: "l_p1",
                    listingId: "lst_p1",
                    title: "第一页周转箱",
                    quantity: 3,
                    goodsCents: 30000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: {},
                received: {},
              },
            ],
            nextCursor: "cursor_p2",
          },
        });
      }
      if (url.includes("view=shipments")) {
        if (trackingShipFetches) shipmentsFetchesAfterShip += 1;
        return Response.json({
          data: {
            items: p2Shipped
              ? [
                  {
                    id: "shp_p2_1",
                    version: 1,
                    merchantId: "mer_m05_01",
                    orderId: "ord_p2_544",
                    method: "SHIP",
                    carrier: "顺丰速运",
                    carrierCode: "SF",
                    trackingNo: "SF5440001",
                    quantities: { l_p2: 2 },
                    received: {},
                    state: "SHIPPED",
                  },
                ]
              : [],
            nextCursor: null,
          },
        });
      }
      if (url.includes("/api/commands/shipment.create")) {
        p2Shipped = true;
        trackingShipFetches = true;
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: {
            id: "shp_p2_1",
            orderId: "ord_p2_544",
            method: "SHIP",
            carrier: "顺丰速运",
            carrierCode: "SF",
            trackingNo: "SF5440001",
            quantities: { l_p2: 2 },
            received: {},
            state: "SHIPPED",
          },
        });
      }
      if (url.includes("/api/resources/orders/ord_p2_544")) {
        return Response.json({
          data: {
            id: "ord_p2_544",
            version: 2,
            merchantId: "mer_m05_01",
            scene: "WHOLESALE",
            state: "SHIPPED",
            paymentState: "PAID",
            goodsCents: 50000,
            freightCents: 0,
            totalCents: 50000,
            delivery: {
              method: "SHIP",
              receiver: "第二页客户",
              phone: "13800003333",
              address: "杭州市西湖区2号",
            },
            lines: [
              {
                lineId: "l_p2",
                listingId: "lst_p2",
                title: "第二页重型货架",
                quantity: 2,
                goodsCents: 50000,
                fulfillmentMode: "COMPANY_WAREHOUSE",
              },
            ],
            shipped: { l_p2: 2 },
            received: {},
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_m05_owner"
            merchantId="mer_m05_01"
            merchantName="杭州钱塘仓测试店铺"
            access={fullMerchantAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/第一页周转箱/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));
    expect(await screen.findByText(/第二页重型货架/)).toBeTruthy();

    const shipButtons = screen.getAllByRole("button", { name: "去发货" });
    fireEvent.click(shipButtons[1]);

    const trackingInput = await screen.findByLabelText("物流运单号");
    fireEvent.change(trackingInput, { target: { value: "SF5440001" } });
    fireEvent.click(screen.getByRole("button", { name: "确认发货" }));

    // Wait for mutation + single invalidation refetch to complete and auto-tab to SHIPPED
    await waitFor(() => {
      expect(screen.getByText(/已发货 \(1\)/)).toBeTruthy();
    });
    expect(screen.getByText(/待发货 \(1\)/)).toBeTruthy();
    expect(screen.getAllByText(/第二页重型货架/).length).toBeGreaterThanOrEqual(1);

    // Only 1 invalidation cycle: orders has 2 pages (2 calls total, NOT 4), shipments has 1 page (1 call total, NOT 2)
    expect(ordersFetchesAfterShip).toBe(2);
    expect(shipmentsFetchesAfterShip).toBe(1);
  });
});

describe("Issue #545: Refresh awaits outcome before Toast & consistent loadError degradation", () => {
  it("suppresses success Toast on refresh error and degrades KPI, station, and tab consistently", async () => {
    let failShipments = true;
    let shipmentsCalls = 0;
    const notifications: Array<{ text: string; tone?: string }> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      if (url.includes("view=shipments")) {
        shipmentsCalls += 1;
        if (failShipments) {
          return new Response(
            JSON.stringify({ message: "履约服务暂时不可用" }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_m05_owner"
            merchantId="mer_m05_01"
            merchantName="杭州钱塘仓测试店铺"
            access={fullMerchantAccess}
            onNotify={(text, tone) => notifications.push({ text, tone })}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("订单包裹状态同步失败")).toBeTruthy();
    expect(screen.getByText("待自提 —")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "待自提 (—)" })).toBeTruthy();

    await waitFor(() => {
      const btn = screen.getByRole("button", { name: /刷\s*新/ });
      expect((btn as HTMLButtonElement).disabled).toBe(false);
      expect(btn.classList.contains("ant-btn-loading")).toBe(false);
    });
    const callsBeforeRefresh = shipmentsCalls;

    // Click refresh while backend is still failing -> MUST NOT fire sync success Toast
    fireEvent.click(screen.getByRole("button", { name: /刷\s*新/ }));
    await waitFor(
      () => {
        expect(shipmentsCalls).toBeGreaterThan(callsBeforeRefresh);
        const btn = screen.getByRole("button", { name: /刷\s*新/ });
        expect((btn as HTMLButtonElement).disabled).toBe(false);
        expect(btn.classList.contains("ant-btn-loading")).toBe(false);
      },
      { timeout: 5000 },
    );
    expect(
      notifications.some((n) => n.text.includes("已同步最新发货与自提状态")),
    ).toBe(false);

    // Now backend recovers -> click refresh -> success Toast fires and degraded markers clear
    const callsBeforeRecovery = shipmentsCalls;
    failShipments = false;
    fireEvent.click(screen.getByRole("button", { name: /刷\s*新/ }));
    await waitFor(() => {
      expect(shipmentsCalls).toBeGreaterThan(callsBeforeRecovery);
      expect(
        notifications.some((n) => n.text === "已同步最新发货与自提状态"),
      ).toBe(true);
    });
    expect(screen.getByRole("tab", { name: "待自提 (0)" })).toBeTruthy();
  });
});

describe("Issue #547: Selection cleared on tab/filter change & read-only inline pickup input disabled", () => {
  it("clears selected rows when switching tab or changing filters", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      if (url.includes("view=orders")) {
        return Response.json({
          data: {
            items: [
              {
                id: "ord_sel_wait",
                version: 1,
                merchantId: "mer_m05_01",
                scene: "WHOLESALE",
                state: "ACTIVE",
                paymentState: "PAID",
                goodsCents: 20000,
                freightCents: 0,
                totalCents: 20000,
                createdAt: "2026-12-10T04:00:00Z",
                delivery: {
                  method: "SHIP",
                  receiver: "赵采购",
                  phone: "13800005555",
                  address: "杭州余杭区",
                },
                lines: [
                  {
                    lineId: "l_sel_1",
                    listingId: "lst_sel_1",
                    title: "待发测试商品",
                    quantity: 2,
                    goodsCents: 20000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: {},
                received: {},
              },
              {
                id: "ord_sel_done",
                version: 2,
                merchantId: "mer_m05_01",
                scene: "WHOLESALE",
                state: "COMPLETED",
                paymentState: "PAID",
                goodsCents: 30000,
                freightCents: 0,
                totalCents: 30000,
                createdAt: "2026-12-08T04:00:00Z",
                delivery: {
                  method: "SHIP",
                  receiver: "钱采购",
                  phone: "13800006666",
                  address: "杭州拱墅区",
                },
                lines: [
                  {
                    lineId: "l_sel_2",
                    listingId: "lst_sel_2",
                    title: "已完结测试商品",
                    quantity: 2,
                    goodsCents: 30000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: { l_sel_2: 2 },
                received: { l_sel_2: 2 },
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_m05_owner"
            merchantId="mer_m05_01"
            merchantName="杭州钱塘仓测试店铺"
            access={fullMerchantAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/待发测试商品/)).toBeTruthy();
    const checkboxes = screen.getAllByRole("checkbox");
    fireEvent.click(checkboxes[1]);
    expect(await screen.findByText("已选 1 笔订单")).toBeTruthy();

    // Switching tabs must clear selection
    fireEvent.click(screen.getByRole("tab", { name: "已完成 (1)" }));
    await waitFor(() => {
      expect(screen.queryByText(/已选 \d+ 笔订单/)).toBeNull();
    });

    // Select on DONE tab, then change search query -> selection must clear
    const doneCheckboxes = screen.getAllByRole("checkbox");
    fireEvent.click(doneCheckboxes[1]);
    expect(await screen.findByText("已选 1 笔订单")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("搜索订单"), {
      target: { value: "不存在的关键词" },
    });
    await waitFor(() => {
      expect(screen.queryByText(/已选 \d+ 笔订单/)).toBeNull();
    });
  });

  it("disables inline pickup code input and hides ship actions for read-only staff", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      if (url.includes("view=orders")) {
        return Response.json({
          data: {
            items: [
              {
                id: "ord_ro_express",
                version: 1,
                merchantId: "mer_m05_01",
                scene: "WHOLESALE",
                state: "ACTIVE",
                paymentState: "PAID",
                goodsCents: 10000,
                freightCents: 0,
                totalCents: 10000,
                createdAt: "2026-12-10T05:00:00Z",
                delivery: {
                  method: "SHIP",
                  receiver: "孙采购",
                  phone: "13800007777",
                  address: "杭州萧山区",
                },
                lines: [
                  {
                    lineId: "l_ro_e",
                    listingId: "lst_ro_e",
                    title: "只读测试快递单",
                    quantity: 1,
                    goodsCents: 10000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: {},
                received: {},
              },
              {
                id: "ord_ro_pickup",
                version: 2,
                merchantId: "mer_m05_01",
                scene: "CLEARANCE",
                state: "SHIPPED",
                paymentState: "PAID",
                goodsCents: 15000,
                freightCents: 0,
                totalCents: 15000,
                createdAt: "2026-12-10T06:00:00Z",
                delivery: {
                  method: "PICKUP",
                  receiver: "李自提",
                  phone: "13800008888",
                  address: "门店自提处",
                },
                lines: [
                  {
                    lineId: "l_ro_p",
                    listingId: "lst_ro_p",
                    title: "只读测试自提单",
                    quantity: 1,
                    goodsCents: 15000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: { l_ro_p: 1 },
                received: {},
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=shipments")) {
        return Response.json({
          data: {
            items: [
              {
                id: "shp_ro_pk",
                version: 1,
                merchantId: "mer_m05_01",
                orderId: "ord_ro_pickup",
                method: "PICKUP",
                state: "READY",
                quantities: { l_ro_p: 1 },
                received: {},
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_m05_viewer"
            merchantId="mer_m05_01"
            merchantName="杭州钱塘仓测试店铺"
            access={readOnlyMerchantAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/只读测试快递单/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "去发货" })).toBeNull();
    expect(
      (screen.getByLabelText("自提核销台提货码") as HTMLInputElement).disabled,
    ).toBe(true);

    // Switch to PICKUP_WAIT tab -> inline pickup input must be disabled with permission tooltip
    fireEvent.click(screen.getByRole("tab", { name: "待自提 (1)" }));
    const inlineInput = (await screen.findByLabelText(
      "列表快捷提货码输入",
    )) as HTMLInputElement;
    expect(inlineInput.disabled).toBe(true);
    expect(inlineInput.title).toBe("当前岗位无自提核销权限");
    expect(
      (
        screen.getByRole("button", {
          name: "核对交付数量",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

describe("Issues #597 & #602: Total-order after-sales dominance, pickup freeze guard & CSV status parity", () => {
  it("routes full-ready and partial-ready after-sales-blocked orders exclusively to AFTER_SALES without double-counting or vanishing, and exports matching CSV status", () => {
    const normalReadyPickup = makeOrder({
      id: "ord_normal_pickup",
      delivery: "自提",
      statusCode: "SHIPPED",
      status: "已发货",
      lines: [
        {
          id: "l_np",
          listingId: "lst_np",
          stockId: "stk_np",
          title: "正常待自提货架",
          quantity: 2,
          shipped: 2,
          received: 0,
          amount: 800,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
      ],
    });
    const fullReadyFrozenPickup = makeOrder({
      id: "ord_frozen_full_pickup",
      delivery: "自提",
      statusCode: "SHIPPED",
      status: "已发货",
      refundHeldCents: 80000,
      lines: [
        {
          id: "l_ffp",
          listingId: "lst_ffp",
          stockId: "stk_ffp",
          title: "全备妥售后冻结自提单",
          quantity: 2,
          shipped: 2,
          received: 0,
          amount: 800,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
      ],
    });
    const partialReadyFrozenPickup = makeOrder({
      id: "ord_frozen_partial_pickup",
      delivery: "自提",
      statusCode: "PARTIALLY_SHIPPED",
      status: "部分发货",
      refundHeldCents: 30000,
      lines: [
        {
          id: "l_fpp",
          listingId: "lst_fpp",
          stockId: "stk_fpp",
          title: "部分备妥售后冻结自提单",
          quantity: 4,
          shipped: 2,
          received: 0,
          amount: 1200,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
      ],
    });
    const shippedFrozenExpress = makeOrder({
      id: "ord_frozen_express_shipped",
      delivery: "物流",
      statusCode: "SHIPPED",
      status: "已发货",
      refundHeldCents: 20000,
      lines: [
        {
          id: "l_fes",
          listingId: "lst_fes",
          stockId: "stk_fes",
          title: "全发货售后冻结快递单",
          quantity: 1,
          shipped: 1,
          received: 0,
          amount: 200,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
      ],
    });

    // Total-order tab projection: all after-sales blocked orders MUST map to AFTER_SALES
    expect(tabForOrder(fullReadyFrozenPickup)).toBe("AFTER_SALES");
    expect(tabForOrder(partialReadyFrozenPickup)).toBe("AFTER_SALES");
    expect(tabForOrder(shippedFrozenExpress)).toBe("AFTER_SALES");

    const allOrders = [
      normalReadyPickup,
      fullReadyFrozenPickup,
      partialReadyFrozenPickup,
      shippedFrozenExpress,
    ];
    const readyIds = new Set([
      normalReadyPickup.id,
      fullReadyFrozenPickup.id,
      partialReadyFrozenPickup.id,
    ]);

    const counts = computeShippingCounts(allOrders, readyIds);
    expect(counts.PICKUP_WAIT).toBe(1);
    expect(counts.AFTER_SALES).toBe(3);
    expect(counts.SHIPPED).toBe(0);
    expect(counts.PARTIAL).toBe(0);

    expect(
      filterShippingOrders(
        allOrders,
        { ...INITIAL_FILTER_STATE, tab: "PICKUP_WAIT" },
        readyIds,
      ).map((o) => o.id),
    ).toEqual([normalReadyPickup.id]);
    expect(
      filterShippingOrders(
        allOrders,
        { ...INITIAL_FILTER_STATE, tab: "AFTER_SALES" },
        readyIds,
      ).map((o) => o.id),
    ).toEqual([
      fullReadyFrozenPickup.id,
      partialReadyFrozenPickup.id,
      shippedFrozenExpress.id,
    ]);

    // Single display projector parity across Table / Drawer / CSV
    expect(resolveShippingOrderStatusDisplay(normalReadyPickup, true).label).toBe(
      "待自提",
    );
    expect(
      resolveShippingOrderStatusDisplay(fullReadyFrozenPickup, true).label,
    ).toBe("售后冻结");

    const downloadSpy = vi
      .spyOn(csvUtils, "downloadCsvFile")
      .mockImplementation(() => undefined);
    exportOrders(
      [normalReadyPickup, fullReadyFrozenPickup, shippedFrozenExpress],
      readyIds,
    );
    expect(downloadSpy).toHaveBeenCalledTimes(1);
    const [, , rows] = downloadSpy.mock.calls[0];
    expect(rows[0][5]).toBe("待自提");
    expect(rows[1][5]).toBe("售后冻结");
    expect(rows[2][5]).toBe("售后冻结");
  });

  it("disables inline and drawer pickup verification for after-sales frozen pickup order while keeping extend-pickup accessible", async () => {
    let lookupCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      if (url.includes("/api/pickup-code/lookup")) {
        lookupCalls += 1;
        return Response.json({ data: {} });
      }
      if (url.includes("view=orders")) {
        return Response.json({
          data: {
            items: [
              {
                id: "ord_frozen_ui_597",
                version: 2,
                merchantId: "mer_m05_01",
                scene: "WHOLESALE",
                state: "ACTIVE",
                paymentState: "PAID",
                goodsCents: 60000,
                freightCents: 0,
                totalCents: 60000,
                refundBudget: { heldCents: { l_f597: 60000 }, freightHeld: 0 },
                createdAt: "2026-12-10T06:00:00Z",
                delivery: {
                  method: "PICKUP",
                  receiver: "冻结自提买家",
                  phone: "13800009911",
                  address: "杭州钱塘门店",
                },
                lines: [
                  {
                    lineId: "l_f597",
                    listingId: "lst_f597",
                    title: "全备妥冻结冷柜",
                    quantity: 2,
                    goodsCents: 60000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: { l_f597: 2 },
                received: {},
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=shipments")) {
        return Response.json({
          data: {
            items: [
              {
                id: "shp_f597",
                version: 1,
                merchantId: "mer_m05_01",
                orderId: "ord_frozen_ui_597",
                method: "PICKUP",
                state: "READY",
                pickupLocation: "杭州钱塘门店",
                pickupExpiresAt: "2026-12-20T12:00:00Z",
                quantities: { l_f597: 2 },
                received: {},
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_m05_owner"
            merchantId="mer_m05_01"
            merchantName="杭州钱塘仓测试店铺"
            access={fullMerchantAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("tab", { name: "售后冻结 (1)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "待自提 (0)" })).toBeTruthy();
    expect(screen.queryByText(/待自提 1 笔/)).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "售后冻结 (1)" }));
    const inlineInput = (await screen.findByLabelText(
      "列表快捷提货码输入",
    )) as HTMLInputElement;
    expect(inlineInput.disabled).toBe(true);
    const verifyBtn = screen.getByRole("button", {
      name: "核对交付数量",
    }) as HTMLButtonElement;
    expect(verifyBtn.disabled).toBe(true);
    fireEvent.keyDown(inlineInput, { key: "Enter", code: "Enter" });
    expect(lookupCalls).toBe(0);

    // Open OrderDrawer via unconditional 查看详情 button -> subtitle shows 售后冻结, pickup verify disabled, extend pickup enabled
    fireEvent.click(screen.getByRole("button", { name: "查看详情" }));
    expect(
      await screen.findByText(/该订单存在进行中的售后退款冻结，已暂停发货与自提核销/),
    ).toBeTruthy();
    const drawerInput = screen.getByLabelText(
      "抽屉内提货码核查",
    ) as HTMLInputElement;
    expect(drawerInput.disabled).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "核查并转至核销台",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "延长自提期限",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });
});

describe("Issues #594 & #614: Unconditional detail drawer reachability for owners & read-only freight viewers", () => {
  it("exposes 查看详情 alongside inline pickup verify for owners and degrades freight panel action to 查看详情 for read-only staff", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      if (url.includes("view=orders")) {
        return Response.json({
          data: {
            items: [
              {
                id: "ord_owner_full_pk",
                version: 2,
                merchantId: "mer_m05_01",
                scene: "WHOLESALE",
                state: "SHIPPED",
                paymentState: "PAID",
                goodsCents: 40000,
                freightCents: 0,
                totalCents: 40000,
                createdAt: "2026-12-10T06:00:00Z",
                delivery: {
                  method: "PICKUP",
                  receiver: "王老板",
                  phone: "13800001234",
                  address: "门店自提处",
                },
                lines: [
                  {
                    lineId: "l_opk",
                    listingId: "lst_opk",
                    title: "全备妥自提冷链箱",
                    quantity: 2,
                    goodsCents: 40000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: { l_opk: 2 },
                received: {},
              },
              {
                id: "ord_freight_ro_614",
                version: 1,
                merchantId: "mer_m05_01",
                scene: "WHOLESALE",
                state: "AWAITING_FREIGHT_QUOTE",
                paymentState: "UNPAID",
                goodsCents: 90000,
                freightCents: 0,
                totalCents: 90000,
                freightMode: "NEGOTIATED_FREIGHT",
                createdAt: "2026-12-10T07:00:00Z",
                delivery: {
                  method: "SHIP",
                  receiver: "大宗买家",
                  phone: "13900002222",
                  address: "宁波北仑区",
                },
                lines: [
                  {
                    lineId: "l_fr614",
                    listingId: "lst_fr614",
                    title: "重型龙门吊架",
                    quantity: 1,
                    goodsCents: 90000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: {},
                received: {},
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=shipments")) {
        return Response.json({
          data: {
            items: [
              {
                id: "shp_owner_full_pk",
                version: 1,
                merchantId: "mer_m05_01",
                orderId: "ord_owner_full_pk",
                method: "PICKUP",
                state: "READY",
                pickupLocation: "门店自提处",
                pickupExpiresAt: "2026-12-20T12:00:00Z",
                quantities: { l_opk: 2 },
                received: {},
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    // 1. Owner with canVerifyPickup MUST still see 查看详情 on fully prepared READY pickup order and reach 延长自提期限
    const ownerQc = createAppQueryClient();
    const { unmount } = render(
      <QueryClientProvider client={ownerQc}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_m05_owner"
            merchantId="mer_m05_01"
            merchantName="杭州钱塘仓测试店铺"
            access={fullMerchantAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole("tab", { name: "待自提 (1)" }));
    expect(await screen.findByText(/全备妥自提冷链箱/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "核对交付数量" })).toBeTruthy();
    const detailBtn = screen.getByRole("button", { name: "查看详情" });
    fireEvent.click(detailBtn);

    expect(await screen.findByText("订单详情")).toBeTruthy();
    const drawerDialog = screen.getByRole("dialog");
    expect(within(drawerDialog).getByText(/订单 #.*· 待自提/)).toBeTruthy();
    expect(
      within(drawerDialog).getByRole("button", { name: "延长自提期限" }),
    ).toBeTruthy();
    unmount();

    // 2. Read-only viewer (!canQuoteFreight) on #614 freight panel gets clickable 查看详情
    const viewerQc = createAppQueryClient();
    render(
      <QueryClientProvider client={viewerQc}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_m05_viewer"
            merchantId="mer_m05_01"
            merchantName="杭州钱塘仓测试店铺"
            access={readOnlyMerchantAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const freightPanel = await screen.findByTestId("merchant-freight-quote-panel");
    const freightDetailBtn = within(freightPanel).getByRole("button", {
      name: "查看详情",
    }) as HTMLButtonElement;
    expect(freightDetailBtn.disabled).toBe(false);
    fireEvent.click(freightDetailBtn);
    expect(await screen.findByTestId("order-freight-quote-card")).toBeTruthy();
  });
});

describe("Issue #595: Multi-batch pickup order lookup scope & stay on PICKUP_WAIT after partial handover", () => {
  it("accepts earlier batch pickup code inline, rejects other order's code, and stays on PICKUP_WAIT while another READY batch remains", async () => {
    let batch1Verified = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      if (url.includes("view=orders")) {
        return Response.json({
          data: {
            items: [
              {
                id: "ord_multi_pk_1",
                version: batch1Verified ? 3 : 2,
                merchantId: "mer_m05_01",
                scene: "WHOLESALE",
                state: "SHIPPED",
                paymentState: "PAID",
                goodsCents: 40000,
                freightCents: 0,
                totalCents: 40000,
                createdAt: "2026-12-10T06:00:00Z",
                delivery: {
                  method: "PICKUP",
                  receiver: "双批自提客户",
                  phone: "13800005555",
                  address: "门店自提处",
                },
                lines: [
                  {
                    lineId: "l_mp1",
                    listingId: "lst_mp1",
                    title: "双批自提钢架",
                    quantity: 4,
                    goodsCents: 40000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: { l_mp1: 4 },
                received: batch1Verified ? { l_mp1: 2 } : {},
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=shipments")) {
        return Response.json({
          data: {
            items: [
              {
                id: "shp_batch_2_newer",
                version: 1,
                merchantId: "mer_m05_01",
                orderId: "ord_multi_pk_1",
                method: "PICKUP",
                state: "READY",
                pickupLocation: "门店自提处",
                pickupExpiresAt: "2026-12-20T12:00:00Z",
                quantities: { l_mp1: 2 },
                received: {},
              },
              {
                id: "shp_batch_1_older",
                version: batch1Verified ? 2 : 1,
                merchantId: "mer_m05_01",
                orderId: "ord_multi_pk_1",
                method: "PICKUP",
                state: batch1Verified ? "RECEIVED" : "READY",
                pickupLocation: "门店自提处",
                pickupExpiresAt: "2026-12-20T12:00:00Z",
                quantities: { l_mp1: 2 },
                received: batch1Verified ? { l_mp1: 2 } : {},
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("/api/pickup-code/lookup")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          code?: string;
        };
        if (body.code === "99998888") {
          return Response.json({
            data: {
              shipmentId: "shp_other_order",
              orderId: "ord_other_999",
              merchantId: "mer_m05_01",
              receiver: "其他客户",
              phone: "13900001111",
              pickupLocation: "门店自提处",
              pickupExpiresAt: "2026-12-20T12:00:00Z",
              lines: [],
              willCompleteOrder: true,
            },
          });
        }
        return Response.json({
          data: {
            shipmentId: "shp_batch_1_older",
            orderId: "ord_multi_pk_1",
            merchantId: "mer_m05_01",
            receiver: "双批自提客户",
            phone: "13800005555",
            pickupLocation: "门店自提处",
            pickupExpiresAt: "2026-12-20T12:00:00Z",
            lines: [
              {
                lineId: "l_mp1",
                title: "双批自提钢架",
                shipmentQty: 2,
                orderedQty: 4,
                receivedQty: 0,
              },
            ],
            willCompleteOrder: false,
          },
        });
      }
      if (url.includes("/api/commands/shipment.pickup")) {
        batch1Verified = true;
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: {
            id: "shp_batch_1_older",
            orderId: "ord_multi_pk_1",
            method: "PICKUP",
            state: "RECEIVED",
            quantities: { l_mp1: 2 },
            received: { l_mp1: 2 },
          },
        });
      }
      if (url.includes("/api/resources/orders/ord_multi_pk_1")) {
        return Response.json({
          data: {
            id: "ord_multi_pk_1",
            version: 3,
            merchantId: "mer_m05_01",
            scene: "WHOLESALE",
            state: "SHIPPED",
            paymentState: "PAID",
            goodsCents: 40000,
            freightCents: 0,
            totalCents: 40000,
            delivery: {
              method: "PICKUP",
              receiver: "双批自提客户",
              phone: "13800005555",
              address: "门店自提处",
            },
            lines: [
              {
                lineId: "l_mp1",
                listingId: "lst_mp1",
                title: "双批自提钢架",
                quantity: 4,
                goodsCents: 40000,
                fulfillmentMode: "COMPANY_WAREHOUSE",
              },
            ],
            shipped: { l_mp1: 4 },
            received: { l_mp1: 2 },
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_m05_owner"
            merchantId="mer_m05_01"
            merchantName="杭州钱塘仓测试店铺"
            access={fullMerchantAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole("tab", { name: "待自提 (1)" }));
    expect(await screen.findByText("共 2 批待自提")).toBeTruthy();

    // 1. Entering another order's pickup code inline MUST be rejected with order-scope message
    const inlineInput = screen.getByLabelText(
      "列表快捷提货码输入",
    ) as HTMLInputElement;
    fireEvent.change(inlineInput, { target: { value: "99998888" } });
    fireEvent.click(screen.getByRole("button", { name: "核对交付数量" }));
    expect(
      await screen.findByText("提货码不属于当前订单，请重新核对"),
    ).toBeTruthy();

    // 2. Entering older batch 1 pickup code MUST succeed and clear inline input
    fireEvent.change(inlineInput, { target: { value: "11112222" } });
    fireEvent.click(screen.getByRole("button", { name: "核对交付数量" }));
    const handoverCard = await screen.findByRole("region", {
      name: "待交付商品核对卡片",
    });
    expect(
      within(handoverCard).getByText(/分批提货 · 本次核销后订单仍有未结明细/),
    ).toBeTruthy();
    expect(inlineInput.value).toBe("");

    // 3. Confirming handover of batch 1 MUST stay on PICKUP_WAIT (not jump to SHIPPED)
    fireEvent.click(
      within(handoverCard).getByRole("button", { name: /确认当面交付并核销/ }),
    );
    await waitFor(() => {
      expect(
        screen.queryByRole("region", { name: "待交付商品核对卡片" }),
      ).toBeNull();
    });
    const pickupTab = screen.getByRole("tab", { name: "待自提 (1)" });
    expect(pickupTab.getAttribute("aria-selected")).toBe("true");
  });
});

describe("Issue #598: Decoupled auto-tab mount under StrictMode & real merchant switch", () => {
  it("auto-selects PARTIAL on initial mount when WAIT === 0 && PARTIAL > 0, respects manual tab switch, and resets cleanly on merchant change", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      if (url.includes("view=orders")) {
        const isMerchantB = url.includes("merchantId=mer_m05_02");
        return Response.json({
          data: {
            items: [
              {
                id: isMerchantB ? "ord_b_partial" : "ord_a_partial",
                version: 1,
                merchantId: isMerchantB ? "mer_m05_02" : "mer_m05_01",
                scene: "WHOLESALE",
                state: "ACTIVE",
                paymentState: "PAID",
                goodsCents: 20000,
                freightCents: 0,
                totalCents: 20000,
                createdAt: "2026-12-10T06:00:00Z",
                delivery: {
                  method: "SHIP",
                  receiver: isMerchantB ? "B店客户" : "A店客户",
                  phone: "13800001122",
                  address: "杭州",
                },
                lines: [
                  {
                    lineId: isMerchantB ? "l_bp" : "l_ap",
                    listingId: "lst_p",
                    title: isMerchantB ? "B店部分发货件" : "A店部分发货件",
                    quantity: 4,
                    goodsCents: 20000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: isMerchantB ? { l_bp: 1 } : { l_ap: 1 },
                received: {},
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    const { rerender } = render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <ConsoleThemeProvider surface="merchant">
            <ShippingPage
              liveUserId="usr_m05_owner"
              merchantId="mer_m05_01"
              merchantName="A测试店铺"
              access={fullMerchantAccess}
              onNotify={() => undefined}
            />
          </ConsoleThemeProvider>
        </QueryClientProvider>
      </StrictMode>,
    );

    // Must auto-switch to PARTIAL even under StrictMode double-effect mount!
    await waitFor(() => {
      const partialTab = screen.getByRole("tab", { name: "部分发货 (1)" });
      expect(partialTab.getAttribute("aria-selected")).toBe("true");
    });
    expect(screen.getByText(/A店部分发货件/)).toBeTruthy();

    // User manually switches back to WAIT -> must NOT steal focus back to PARTIAL
    fireEvent.click(screen.getByRole("tab", { name: "待发货 (0)" }));
    await waitFor(() => {
      expect(
        screen.getByRole("tab", { name: "待发货 (0)" }).getAttribute("aria-selected"),
      ).toBe("true");
    });

    // Real merchant switch to mer_m05_02 -> resets manual flag and auto-switches to PARTIAL for merchant B
    rerender(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <ConsoleThemeProvider surface="merchant">
            <ShippingPage
              liveUserId="usr_m05_owner"
              merchantId="mer_m05_02"
              merchantName="B测试店铺"
              access={fullMerchantAccess}
              onNotify={() => undefined}
            />
          </ConsoleThemeProvider>
        </QueryClientProvider>
      </StrictMode>,
    );

    await waitFor(() => {
      expect(screen.getByText(/B店部分发货件/)).toBeTruthy();
      expect(
        screen
          .getByRole("tab", { name: "部分发货 (1)" })
          .getAttribute("aria-selected"),
      ).toBe("true");
    });
  });
});

describe("Issue #600: Cursor-paginated station count consistency & honest '+' prefix disclosure", () => {
  it("derives station batch and order count from the same actionableReadyPickupShipments set and discloses '+' prefix when hasMoreCursor is true", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      if (url.includes("view=orders")) {
        return Response.json({
          data: {
            items: [
              {
                id: "ord_p1_wait",
                version: 1,
                merchantId: "mer_m05_01",
                scene: "WHOLESALE",
                state: "ACTIVE",
                paymentState: "PAID",
                goodsCents: 10000,
                freightCents: 0,
                totalCents: 10000,
                createdAt: "2026-12-10T09:00:00Z",
                delivery: {
                  method: "SHIP",
                  receiver: "首页待发买家",
                  phone: "13800001001",
                  address: "杭州",
                },
                lines: [
                  {
                    lineId: "l_p1w",
                    listingId: "lst_p1w",
                    title: "首页待发物料",
                    quantity: 1,
                    goodsCents: 10000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: {},
                received: {},
              },
              {
                id: "ord_p1_pk",
                version: 2,
                merchantId: "mer_m05_01",
                scene: "WHOLESALE",
                state: "SHIPPED",
                paymentState: "PAID",
                goodsCents: 20000,
                freightCents: 0,
                totalCents: 20000,
                createdAt: "2026-12-10T08:00:00Z",
                delivery: {
                  method: "PICKUP",
                  receiver: "首页自提买家",
                  phone: "13800001002",
                  address: "门店自提处",
                },
                lines: [
                  {
                    lineId: "l_p1pk",
                    listingId: "lst_p1pk",
                    title: "首页自提物料",
                    quantity: 2,
                    goodsCents: 20000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: { l_p1pk: 2 },
                received: {},
              },
            ],
            nextCursor: "ord_cursor_p2",
          },
        });
      }
      if (url.includes("view=shipments") && url.includes("state=READY")) {
        return Response.json({
          data: {
            items: [
              {
                id: "shp_r_1",
                version: 1,
                merchantId: "mer_m05_01",
                orderId: "ord_p1_pk",
                method: "PICKUP",
                state: "READY",
                quantities: { l_p1pk: 2 },
                received: {},
              },
              {
                id: "shp_r_2",
                version: 1,
                merchantId: "mer_m05_01",
                orderId: "ord_p2_pk_offpage",
                method: "PICKUP",
                state: "READY",
                quantities: { l_p2pk: 1 },
                received: {},
              },
              {
                id: "shp_r_3",
                version: 1,
                merchantId: "mer_m05_01",
                orderId: "ord_p2_pk_offpage",
                method: "PICKUP",
                state: "READY",
                quantities: { l_p2pk: 1 },
                received: {},
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=shipments")) {
        return Response.json({
          data: {
            items: [
              {
                id: "shp_r_1",
                version: 1,
                merchantId: "mer_m05_01",
                orderId: "ord_p1_pk",
                method: "PICKUP",
                state: "READY",
                quantities: { l_p1pk: 2 },
                received: {},
              },
            ],
            nextCursor: "shp_cursor_p2",
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_m05_owner"
            merchantId="mer_m05_01"
            merchantName="杭州钱塘仓测试店铺"
            access={fullMerchantAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // 3 READY pickup shipments spanning 2 distinct orders (ord_p1_pk + ord_p2_pk_offpage) -> MUST be 3 笔（2 单）, NOT 3 笔（1 单）!
    expect(await screen.findByText("待自提 3 笔（2 单）")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "待发货 (1+)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "待自提 (1+)" })).toBeTruthy();
    expect(
      screen.getByText(
        "当前列表与页签计数基于已加载的前 2 笔订单，点击底部“加载更多”可加载全部历史订单",
      ),
    ).toBeTruthy();
  });
});
