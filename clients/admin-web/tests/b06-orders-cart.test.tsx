import { createRequire } from "node:module";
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
  computeBuyerOrderFulfillmentQuantities,
  resolveBuyerOrderStatus,
  summarizeBuyerOrderStats,
} from "../src/domain/buyerOrderView";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { BuyerCenterView } from "../src/pages/storefront/BuyerCenterView";
import { CartMerchantGroupCard } from "../src/pages/storefront/cart/CartMerchantGroupCard";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type {
  BuyerOrder,
  BuyerShipment,
  CartMerchantGroup,
} from "../src/pages/storefront/storefrontTypes";

const requireCjs = createRequire(import.meta.url);
const mpFormat = requireCjs("../../mini-program/utils/format.js") as {
  orderStateText: (order: unknown) => string;
};
const mpOrderView = requireCjs("../../mini-program/utils/orderView.js") as {
  buildProgressSteps: (
    order: unknown,
    shipments?: unknown[],
  ) => Array<{ label: string; status: string }>;
  decorateOrderDetail: (
    order: unknown,
    shipments?: unknown[],
  ) => {
    stateText: string;
    hasAfterSalesHold: boolean;
    heldRefundText: string;
    lines: Array<{ lineId: string; progressText: string }>;
  };
  attachShipmentLineItems: (
    order: unknown,
    shipments: unknown[],
  ) => Array<{
    id: string;
    fulfillmentSourceText: string;
    parcelTotalQty: number;
    parcelItems: Array<{ lineId: string; title: string; quantity: number }>;
  }>;
};

let unregisterClient: (() => void) | null = null;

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

function createRegisteredQueryClient() {
  const qc = createAppQueryClient();
  unregisterClient = registerAppQueryClient(qc);
  return qc;
}

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  unregisterClient?.();
  unregisterClient = null;
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

describe("B06 #417: Split-parcel partial shipment status, bucketing & KPI parity across PC and Mini-Program", () => {
  const baseSplitOrder: BuyerOrder = {
    id: "ord_split_417",
    version: 3,
    ownerId: "usr_buyer_1",
    merchantId: "mer_1",
    scene: "WHOLESALE",
    state: "ACTIVE",
    paymentState: "PAID",
    goodsCents: 16000,
    freightCents: 0,
    totalCents: 16000,
    delivery: {
      method: "SHIP",
      receiver: "李采购",
      phone: "13800001111",
      address: "杭州市萧山区商城北路88号",
    },
    lines: [
      {
        lineId: "ln_box",
        listingId: "lst_box",
        stockId: "stk_box",
        title: "五层加硬瓦楞纸箱",
        quantity: 10,
        goodsCents: 10000,
      },
      {
        lineId: "ln_tape",
        listingId: "lst_tape",
        stockId: "stk_tape",
        title: "高粘封箱胶带",
        quantity: 6,
        goodsCents: 6000,
      },
    ],
  };

  it("buckets first-parcel-in-transit as PENDING_RECEIVE ('部分发货 · 待收货'), then moves to PENDING_SHIP ('部分已签收 · 待发余货') and decrements pendingReceive KPI once signed", () => {
    const firstParcelInTransit: BuyerOrder = {
      ...baseSplitOrder,
      shipped: { ln_box: 4, ln_tape: 2 },
      received: {},
    };
    const statusInTransit = resolveBuyerOrderStatus(firstParcelInTransit);
    expect(statusInTransit.bucket).toBe("PENDING_RECEIVE");
    expect(statusInTransit.label).toBe("部分发货 · 待收货");
    expect(summarizeBuyerOrderStats([firstParcelInTransit])).toEqual({
      pendingPay: 0,
      pendingReceive: 1,
      pendingPickup: 0,
    });
    expect(mpFormat.orderStateText(firstParcelInTransit)).toBe(
      "部分发货 · 待收货",
    );
    expect(
      mpOrderView.buildProgressSteps(firstParcelInTransit, [
        { id: "sh_1", state: "SHIPPED" },
      ]),
    ).toEqual([
      { label: "提交订单", status: "done" },
      { label: "已付款", status: "done" },
      { label: "商家发货", status: "done" },
      { label: "已完成", status: "current" },
    ]);

    const firstParcelReceived: BuyerOrder = {
      ...baseSplitOrder,
      shipped: { ln_box: 4, ln_tape: 2 },
      received: { ln_box: 4, ln_tape: 2 },
    };
    const qtySummary =
      computeBuyerOrderFulfillmentQuantities(firstParcelReceived);
    expect(qtySummary.inTransitUnreceivedQty).toBe(0);
    expect(qtySummary.unshippedQty).toBe(10);

    const statusAfterFirstReceipt =
      resolveBuyerOrderStatus(firstParcelReceived);
    expect(statusAfterFirstReceipt.bucket).toBe("PENDING_SHIP");
    expect(statusAfterFirstReceipt.label).toBe("部分已签收 · 待发余货");
    expect(summarizeBuyerOrderStats([firstParcelReceived])).toEqual({
      pendingPay: 0,
      pendingReceive: 0,
      pendingPickup: 0,
    });

    expect(mpFormat.orderStateText(firstParcelReceived)).toBe(
      "部分已签收 · 待发余货",
    );
    expect(
      mpOrderView.buildProgressSteps(firstParcelReceived, [
        { id: "sh_1", state: "RECEIVED" },
      ]),
    ).toEqual([
      { label: "提交订单", status: "done" },
      { label: "已付款", status: "done" },
      { label: "商家发货", status: "current" },
      { label: "已完成", status: "" },
    ]);

    const mpDetail = mpOrderView.decorateOrderDetail(firstParcelReceived, [
      { id: "sh_1", state: "RECEIVED" },
    ]);
    expect(mpDetail.stateText).toBe("部分已签收 · 待发余货");
    expect(mpDetail.lines[0]?.progressText).toBe("已发 4 / 已收 4（待发 6）");
    expect(mpDetail.lines[1]?.progressText).toBe("已发 2 / 已收 2（待发 4）");
  });

  it("accounts for inTransitRefundedQty and unshippedRefundedQty when determining remaining in-transit and unshipped quantities", () => {
    const orderWithInTransitRefund: BuyerOrder = {
      ...baseSplitOrder,
      lines: [baseSplitOrder.lines[0]!],
      shipped: { ln_box: 4 },
      received: { ln_box: 2 },
      refundBudget: {
        inTransitRefundedQty: { ln_box: 2 },
        unshippedRefundedQty: { ln_box: 2 },
      },
    };
    const status = resolveBuyerOrderStatus(orderWithInTransitRefund);
    expect(status.bucket).toBe("PENDING_SHIP");
    expect(status.label).toBe("部分已签收 · 待发余货");
    expect(mpFormat.orderStateText(orderWithInTransitRefund)).toBe(
      "部分已签收 · 待发余货",
    );
  });
});

describe("B06 #418 & #421: Query error banners, no false '待门店备货' on shipments 500, appointments enrich=true, and Toast pickup errors", () => {
  const readyPickupOrder: BuyerOrder = {
    id: "ord_pickup_418",
    version: 2,
    ownerId: "usr_buyer_418",
    merchantId: "mer_self_01",
    sellerType: "SELF_OPERATED",
    scene: "WHOLESALE",
    state: "ACTIVE",
    paymentState: "PAID",
    goodsCents: 8000,
    freightCents: 0,
    totalCents: 8000,
    shipped: { ln_1: 4 },
    received: {},
    delivery: {
      method: "PICKUP",
      receiver: "张店长",
      phone: "13912345678",
      pickupPointName: "义乌国际商贸城自提点",
      address: "义乌市稠州北路118号",
    },
    lines: [
      {
        lineId: "ln_1",
        listingId: "lst_1",
        stockId: "stk_1",
        title: "商用不锈钢托盘",
        quantity: 4,
        goodsCents: 8000,
      },
    ],
  };

  it("surfaces shipmentsError banner & fulfillment retry strip, passes enrich=true for appointments, and never mislabels ready pickup orders as '待门店备货'", async () => {
    const qc = createRegisteredQueryClient();
    let shipmentsShouldFail = true;
    const queriedUrls: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      queriedUrls.push(url);
      if (url.includes("view=orders")) {
        return Response.json({ items: [readyPickupOrder], nextCursor: null });
      }
      if (url.includes("view=shipments")) {
        if (shipmentsShouldFail) {
          return new Response(
            JSON.stringify({ code: "INTERNAL_ERROR", message: "db down" }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }
        return Response.json({
          items: [
            {
              id: "shp_pickup_1",
              version: 1,
              ownerId: "usr_buyer_418",
              merchantId: "mer_self_01",
              orderId: readyPickupOrder.id,
              method: "PICKUP",
              state: "READY",
              quantities: { ln_1: 4 },
              received: {},
              pickupLocation: "义乌国际商贸城自提点",
              pickupExpiresAt: "2099-12-31T10:00:00Z",
            } satisfies BuyerShipment,
          ],
          nextCursor: null,
        });
      }
      if (url.includes("view=payments") && shipmentsShouldFail) {
        return new Response(
          JSON.stringify({ code: "INTERNAL_ERROR", message: "payments down" }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("view=vouchers") && shipmentsShouldFail) {
        return new Response(
          JSON.stringify({ code: "INTERNAL_ERROR", message: "vouchers down" }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/pickup-code/")) {
        return new Response(
          JSON.stringify({ message: "提货码服务临时异常" }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/shops/")) {
        return Response.json({
          merchantId: "mer_self_01",
          shopName: "易富路自营总仓",
          sellerType: "SELF_OPERATED",
        });
      }
      if (url.includes("/api/query")) {
        return Response.json({ items: [], nextCursor: null });
      }
      return Response.json({});
    });

    const notifications: Array<{ text: string; tone?: string }> = [];
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <BuyerCenterView
          userId="usr_buyer_418"
          activeTab="orders"
          onTabChange={() => undefined}
          onBackToMarket={() => undefined}
          onOpenShop={() => undefined}
          onOpenProductById={() => undefined}
          onPayOrder={() => undefined}
          onCheckoutWithQuote={() => undefined}
          onReorder={async () => undefined}
          onNotify={(text, tone) => notifications.push({ text, tone })}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/物流与履约信息加载失败：/)).toBeTruthy();
    expect(screen.getByText(/支付记录加载失败：/)).toBeTruthy();
    expect(screen.getByText(/对公转账水单加载失败：/)).toBeTruthy();
    expect(screen.getByText(/物流\/履约信息加载失败：/)).toBeTruthy();
    expect(
      screen.queryByText("待门店备货，完成后显示提货码"),
    ).toBeNull();
    expect(
      queriedUrls.some(
        (u) => u.includes("view=appointments") && u.includes("enrich=true"),
      ),
    ).toBe(true);

    shipmentsShouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "重试加载" }));

    const viewCodeBtn = await screen.findByRole("button", {
      name: "查看自提码",
    });
    expect(screen.queryByText(/物流与履约信息加载失败：/)).toBeNull();
    expect(screen.queryByText(/支付记录加载失败：/)).toBeNull();
    expect(screen.queryByText(/对公转账水单加载失败：/)).toBeNull();

    // #421: Clicking 查看自提码 when endpoint fails notifies via Toast and does not leave a lingering banner across tabs
    fireEvent.click(viewCodeBtn);
    await waitFor(() => {
      expect(notifications.some((n) => n.tone === "warning")).toBe(true);
    });

    rerender(
      <QueryClientProvider client={qc}>
        <BuyerCenterView
          userId="usr_buyer_418"
          activeTab="aftersales"
          onTabChange={() => undefined}
          onBackToMarket={() => undefined}
          onOpenShop={() => undefined}
          onOpenProductById={() => undefined}
          onPayOrder={() => undefined}
          onCheckoutWithQuote={() => undefined}
          onReorder={async () => undefined}
          onNotify={(text, tone) => notifications.push({ text, tone })}
        />
      </QueryClientProvider>,
    );

    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("B06 #419, #420, #422, #461 & #477: Freeze display, multi-parcel details, tracking search, 0-refundable guard & invoice download catch", () => {
  it("renders pickup after-sales freeze copy without blank verification box or contradictory countdown (#419 & #461)", async () => {
    const qc = createRegisteredQueryClient();
    const frozenPickupOrder: BuyerOrder = {
      id: "ord_frozen_419",
      version: 2,
      ownerId: "usr_buyer_419",
      merchantId: "mer_self_01",
      sellerType: "SELF_OPERATED",
      scene: "WHOLESALE",
      state: "ACTIVE",
      paymentState: "PAID",
      goodsCents: 8000,
      freightCents: 0,
      totalCents: 8000,
      shipped: { ln_1: 4 },
      received: {},
      refundBudget: {
        held: 8000,
        heldQty: { ln_1: 4 },
      },
      delivery: {
        method: "PICKUP",
        receiver: "陈采购",
        phone: "13700002222",
        pickupPointName: "杭州城北自提仓",
      },
      lines: [
        {
          lineId: "ln_1",
          listingId: "lst_1",
          stockId: "stk_1",
          title: "食品级周转筐",
          quantity: 4,
          goodsCents: 8000,
        },
      ],
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=orders")) {
        return Response.json({ items: [frozenPickupOrder], nextCursor: null });
      }
      if (url.includes("view=shipments")) {
        return Response.json({
          items: [
            {
              id: "shp_frozen_1",
              version: 1,
              ownerId: "usr_buyer_419",
              merchantId: "mer_self_01",
              orderId: frozenPickupOrder.id,
              method: "PICKUP",
              state: "READY",
              quantities: { ln_1: 4 },
              received: {},
              pickupLocation: "杭州城北自提仓",
              pickupExpiresAt: "2099-12-31T10:00:00Z",
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes("/api/query")) {
        return Response.json({ items: [], nextCursor: null });
      }
      return Response.json({});
    });

    render(
      <QueryClientProvider client={qc}>
        <BuyerCenterView
          userId="usr_buyer_419"
          activeTab="orders"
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

    expect(
      await screen.findByText("售后处理中 · 暂冻结核销/收货（冻结 ¥80.00）"),
    ).toBeTruthy();
    expect(screen.getByText("售后冻结 · 暂停自提")).toBeTruthy();
    expect(screen.getByText("售后处理中，核销码暂停出示")).toBeTruthy();
    expect(screen.queryByText(/前到店核销/)).toBeNull();
    // #461: 0 remaining refundable qty hides "申请售后" button
    expect(screen.queryByRole("button", { name: "申请售后" })).toBeNull();

    const mpDetail = mpOrderView.decorateOrderDetail(frozenPickupOrder, []);
    expect(mpDetail.hasAfterSalesHold).toBe(true);
    expect(mpDetail.heldRefundText).toBe("80.00");
  });

  it("renders per-parcel items, fulfillment mode badges, corrected tracking history, tracking search (#420, #422) and catches invoice PDF errors (#477)", async () => {
    const qc = createRegisteredQueryClient();
    const mixedOrder: BuyerOrder = {
      id: "ord_mixed_420",
      version: 3,
      ownerId: "usr_buyer_420",
      merchantId: "mer_self_01",
      sellerType: "SELF_OPERATED",
      scene: "WHOLESALE",
      state: "ACTIVE",
      paymentState: "PAID",
      goodsCents: 22000,
      freightCents: 0,
      totalCents: 22000,
      shipped: { ln_wh: 4, ln_ds: 6 },
      received: {},
      delivery: {
        method: "SHIP",
        receiver: "赵主管",
        phone: "13600003333",
        address: "宁波市鄞州区宁穿路200号",
      },
      lines: [
        {
          lineId: "ln_wh",
          listingId: "lst_wh",
          stockId: "stk_wh",
          title: "中心仓气泡膜整卷",
          quantity: 10,
          goodsCents: 10000,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
        {
          lineId: "ln_ds",
          listingId: "lst_ds",
          stockId: "stk_ds",
          title: "厂家直发打包带",
          quantity: 6,
          goodsCents: 12000,
          fulfillmentMode: "SUPPLIER_DROPSHIP",
        },
      ],
    };

    const rawShipments = [
      {
        id: "shp_wh_1",
        version: 2,
        ownerId: "usr_buyer_420",
        merchantId: "mer_self_01",
        orderId: mixedOrder.id,
        method: "SHIP",
        state: "SHIPPED",
        fulfillmentMode: "COMPANY_WAREHOUSE",
        quantities: { ln_wh: 4 },
        received: {},
        carrier: "圆通速递",
        trackingNo: "YTO2000000002",
        trackingCorrectionCount: 1,
        previousCarrier: "申通快递",
        previousTrackingNo: "STO1000000001",
      },
      {
        id: "shp_ds_2",
        version: 1,
        ownerId: "usr_buyer_420",
        merchantId: "mer_self_01",
        orderId: mixedOrder.id,
        method: "SHIP",
        state: "SHIPPED",
        fulfillmentMode: "SUPPLIER_DROPSHIP",
        quantities: { ln_ds: 6 },
        received: {},
        carrier: "京东物流",
        trackingNo: "JD3000000002",
      },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=orders")) {
        return Response.json({ items: [mixedOrder], nextCursor: null });
      }
      if (url.includes("view=shipments")) {
        return Response.json({ items: rawShipments, nextCursor: null });
      }
      if (url.includes("view=invoices")) {
        return Response.json({
          items: [
            {
              id: "inv_477",
              version: 1,
              orderId: mixedOrder.id,
              state: "ISSUED",
              invoiceType: "NORMAL",
              title: "宁波集采供应链有限公司",
              amountCents: 22000,
              invoiceNo: "INV477001",
              evidenceId: "evi_broken_pdf",
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes("/api/query")) {
        return Response.json({ items: [], nextCursor: null });
      }
      return Response.json({});
    });

    vi.spyOn(storefrontApi, "downloadEvidenceFile").mockRejectedValueOnce(
      new Error("OSS evidence unavailable"),
    );

    const notifications: Array<{ text: string; tone?: string }> = [];
    render(
      <QueryClientProvider client={qc}>
        <BuyerCenterView
          userId="usr_buyer_420"
          activeTab="orders"
          onTabChange={() => undefined}
          onBackToMarket={() => undefined}
          onOpenShop={() => undefined}
          onOpenProductById={() => undefined}
          onPayOrder={() => undefined}
          onCheckoutWithQuote={() => undefined}
          onReorder={async () => undefined}
          onNotify={(text, tone) => notifications.push({ text, tone })}
        />
      </QueryClientProvider>,
    );

    const parcel1Badge = await screen.findByText("包裹 1");
    const parcel2Badge = screen.getByText("包裹 2");
    expect(within(parcel1Badge.parentElement!).getByText("中心仓")).toBeTruthy();
    expect(
      within(parcel2Badge.parentElement!).getByText("厂家直发"),
    ).toBeTruthy();
    expect(screen.getByText("中心仓气泡膜整卷 ×4")).toBeTruthy();
    expect(screen.getByText("厂家直发打包带 ×6")).toBeTruthy();
    expect(
      screen.getByText(/原单号：申通快递 STO1000000001/),
    ).toBeTruthy();
    // #417 line progress on partially shipped order
    expect(screen.getByText("已发 4 / 已收 0（待发 6）")).toBeTruthy();
    expect(screen.getByText("已发 6 / 已收 0")).toBeTruthy();
    // Remaining refundable > 0 keeps "申请售后" visible
    expect(screen.getByRole("button", { name: "申请售后" })).toBeTruthy();

    // Mini-program parcel item mapping parity (#420)
    const mpShipments = mpOrderView.attachShipmentLineItems(
      mixedOrder,
      rawShipments,
    );
    expect(mpShipments[0]?.fulfillmentSourceText).toBe("中心仓");
    expect(mpShipments[0]?.parcelItems).toEqual([
      { lineId: "ln_wh", title: "中心仓气泡膜整卷", quantity: 4 },
    ]);
    expect(mpShipments[1]?.fulfillmentSourceText).toBe("厂家直发");
    expect(mpShipments[1]?.parcelItems).toEqual([
      { lineId: "ln_ds", title: "厂家直发打包带", quantity: 6 },
    ]);

    // #422: maxLength=100, updated placeholder, and search by trackingNo & previousTrackingNo
    const searchInput = screen.getByLabelText(
      "搜索采购订单",
    ) as HTMLInputElement;
    expect(searchInput.maxLength).toBe(100);
    expect(searchInput.placeholder).toBe(
      "搜商品名称 / 订单号 / 运单号 / 店铺…",
    );

    fireEvent.change(searchInput, { target: { value: "JD3000000002" } });
    expect(screen.getByText("厂家直发打包带")).toBeTruthy();

    fireEvent.change(searchInput, { target: { value: "STO1000000001" } });
    expect(screen.getByText("中心仓气泡膜整卷")).toBeTruthy();

    fireEvent.change(searchInput, { target: { value: "NO_SUCH_TRACKING" } });
    expect(screen.getByText("没有匹配的采购订单")).toBeTruthy();

    fireEvent.change(searchInput, { target: { value: "" } });

    // #477: Clicking "下载电子发票" catches rejection and emits friendly warning Toast
    const downloadBtn = await screen.findByRole("button", {
      name: "下载电子发票",
    });
    fireEvent.click(downloadBtn);
    await waitFor(() => {
      expect(notifications.some((n) => n.tone === "warning")).toBe(true);
    });
  });
});

describe("B06 #432: CartMerchantGroupCard delivery conflict long hint does not wrap '去结算' button", () => {
  it("applies min-w-0 flex-1 on summary container and shrink-0 whitespace-nowrap on checkout button", () => {
    const conflictGroup: CartMerchantGroup = {
      merchantId: "mer_cart_1",
      merchantName: "源头五金批发商行",
      sellerType: "FACTORY",
      selectedCount: 2,
      selectedGoodsCents: 15000,
      canCheckout: false,
      mixedProgress: [],
      lines: [
        {
          listingId: "lst_ship_only",
          merchantId: "mer_cart_1",
          merchantName: "源头五金批发商行",
          scene: "WHOLESALE",
          title: "仅快递重型手推车",
          quantity: 2,
          selected: true,
          purchasable: true,
          statusCode: "OK",
          unitPriceCents: 5000,
          lineGoodsCents: 10000,
          deliveryMethods: ["SHIP"],
        },
        {
          listingId: "lst_pickup_only",
          merchantId: "mer_cart_1",
          merchantName: "源头五金批发商行",
          scene: "WHOLESALE",
          title: "仅自提超长铝合金梯",
          quantity: 1,
          selected: true,
          purchasable: true,
          statusCode: "OK",
          unitPriceCents: 5000,
          lineGoodsCents: 5000,
          deliveryMethods: ["PICKUP"],
        },
      ],
    };

    render(
      <CartMerchantGroupCard
        group={conflictGroup}
        busyListingId=""
        batchBusy={false}
        imageMap={{}}
        draftQtys={{}}
        onOpenShop={() => undefined}
        onOpenProduct={() => undefined}
        onToggleShopAll={() => undefined}
        onRemoveSelectedInShop={() => undefined}
        onToggleLineSelected={() => undefined}
        onDraftChange={() => undefined}
        onStepQty={() => undefined}
        onCommitDraftQty={() => undefined}
        onRemoveLine={() => undefined}
        onFixQty={() => undefined}
        onCheckoutGroup={() => undefined}
      />,
    );

    const hintEl = screen.getByText(/配送方式冲突/);
    expect(hintEl).toBeTruthy();
    const summaryContainer = hintEl.parentElement;
    expect(summaryContainer?.className).toContain("min-w-0");
    expect(summaryContainer?.className).toContain("flex-1");

    const checkoutBtn = screen.getByRole("button", { name: "去结算" });
    expect(checkoutBtn.hasAttribute("disabled")).toBe(true);
    expect(checkoutBtn.className).toContain("shrink-0");
    expect(checkoutBtn.className).toContain("whitespace-nowrap");
  });
});
