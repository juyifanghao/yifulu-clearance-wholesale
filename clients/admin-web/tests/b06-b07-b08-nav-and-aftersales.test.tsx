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
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { BuyerCenterView } from "../src/pages/storefront/BuyerCenterView";
import { StorefrontApp } from "../src/pages/storefront/StorefrontApp";
import {
  createInitialStorefrontRouteState,
  storefrontRouteReducer,
} from "../src/pages/storefront/app/storefrontRouteReducer";
import { BuyerAfterSalesTab } from "../src/pages/storefront/buyer-center/BuyerAfterSalesTab";
import { createKeyedActionGate } from "../src/pages/storefront/buyer-center/buyerCenterGuards";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import {
  buildBuyerOrderHash,
  parseStorefrontHash,
} from "../src/pages/storefront/storefrontRouting";
import type {
  BuyerAfterSales,
  BuyerOrder,
  BuyerQuote,
  ShopDetail,
} from "../src/pages/storefront/storefrontTypes";
import type { LiveUser } from "../src/types";

configure({ asyncUtilTimeout: 8_000 });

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
  id: "usr_buyer_b7_01",
  login: "buyer_b7",
  platformRoles: [],
  permissions: [],
  merchants: [],
  suppliers: [],
};

const sampleShops: Record<string, ShopDetail> = {
  mer_self_01: {
    merchantId: "mer_self_01",
    shopName: "易富路自营总仓",
    sellerType: "SELF_OPERATED",
  },
};

const sampleOrders: BuyerOrder[] = [
  {
    id: "ord_unpaid_01",
    version: 1,
    ownerId: buyerUser.id,
    merchantId: "mer_self_01",
    sellerType: "SELF_OPERATED",
    scene: "WHOLESALE",
    state: "PENDING_PAYMENT",
    paymentState: "UNPAID",
    goodsCents: 12000,
    freightCents: 0,
    totalCents: 12000,
    createdAt: "2026-05-03T10:00:00Z",
    shipped: {},
    received: {},
    lines: [
      {
        lineId: "ln_1",
        listingId: "lst_w_01",
        title: "待付款加厚周转箱",
        unitPriceCents: 1200,
        quantity: 10,
        subtotalCents: 12000,
      },
    ],
  },
  {
    id: "ord_quote_02",
    version: 2,
    ownerId: buyerUser.id,
    merchantId: "mer_self_01",
    sellerType: "SELF_OPERATED",
    scene: "CLEARANCE",
    state: "COMPLETED",
    paymentState: "PAID",
    goodsCents: 58000,
    freightCents: 0,
    totalCents: 58000,
    createdAt: "2026-05-02T10:00:00Z",
    shipped: { ln_2: 1 },
    received: { ln_2: 1 },
    lines: [
      {
        lineId: "ln_2",
        listingId: "lot_clr_02",
        title: "议价成交重型液压机",
        unitPriceCents: 58000,
        quantity: 1,
        subtotalCents: 58000,
      },
    ],
  },
  {
    id: "ord_af_03",
    version: 2,
    ownerId: buyerUser.id,
    merchantId: "mer_self_01",
    sellerType: "SELF_OPERATED",
    scene: "WHOLESALE",
    state: "ACTIVE",
    paymentState: "PAID",
    goodsCents: 26000,
    freightCents: 0,
    totalCents: 26000,
    createdAt: "2026-05-01T10:00:00Z",
    shipped: {},
    received: {},
    lines: [
      {
        lineId: "ln_3",
        listingId: "lst_w_03",
        title: "售后关联不锈钢保温车",
        unitPriceCents: 26000,
        quantity: 1,
        subtotalCents: 26000,
      },
    ],
  },
];

let unregisterClient: (() => void) | null = null;

function createRegisteredQueryClient() {
  const qc = createAppQueryClient();
  unregisterClient = registerAppQueryClient(qc);
  return qc;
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

describe("Issue #626: Storefront hash parsing, cross-tab order highlight, bucket reset & scrollIntoView", () => {
  it("parses #market/buyer/orders?order=<id> while keeping plain #market/buyer/orders backward-compatible", () => {
    const plain = parseStorefrontHash("#market/buyer/orders");
    expect(plain).toEqual({
      view: "buyer-center",
      buyerTab: "orders",
    });
    expect(plain && "highlightOrderId" in plain).toBe(false);

    const emptyOrderParam = parseStorefrontHash(
      "#market/buyer/orders?order=%20%20",
    );
    expect(emptyOrderParam).toEqual({
      view: "buyer-center",
      buyerTab: "orders",
    });
    expect(emptyOrderParam && "highlightOrderId" in emptyOrderParam).toBe(
      false,
    );

    const withOrder = parseStorefrontHash(
      "#market/buyer/orders?order=ord_123",
    );
    expect(withOrder).toEqual({
      view: "buyer-center",
      buyerTab: "orders",
      highlightOrderId: "ord_123",
    });

    const encodedOrder = parseStorefrontHash(
      "#market/buyer/orders?foo=1&order=%20ord%2F88%2B9%20",
    );
    expect(encodedOrder).toEqual({
      view: "buyer-center",
      buyerTab: "orders",
      highlightOrderId: "ord/88+9",
    });

    expect(buildBuyerOrderHash("ord_123")).toBe(
      "#market/buyer/orders?order=ord_123",
    );
    expect(buildBuyerOrderHash("  ")).toBe("#market/buyer/orders");

    // Cold boot & APPLY_PARSED_ROUTE preserve highlightOrderId and force buyerOrderBucket = ALL
    window.location.hash = "#market/buyer/orders?order=ord_boot_99";
    const bootState = createInitialStorefrontRouteState();
    expect(bootState.pageView).toBe("buyer-center");
    expect(bootState.buyerTab).toBe("orders");
    expect(bootState.buyerOrderBucket).toBe("ALL");
    expect(bootState.highlightOrderId).toBe("ord_boot_99");

    const dirtyBucketState = {
      ...bootState,
      buyerOrderBucket: "PENDING_PAY" as const,
      highlightOrderId: "",
    };
    const syncedState = storefrontRouteReducer(dirtyBucketState, {
      type: "APPLY_PARSED_ROUTE",
      parsed: {
        view: "buyer-center",
        buyerTab: "orders",
        highlightOrderId: "ord_hash_77",
      },
    });
    expect(syncedState.highlightOrderId).toBe("ord_hash_77");
    expect(syncedState.buyerOrderBucket).toBe("ALL");

    const clearedOnTabSwitch = storefrontRouteReducer(syncedState, {
      type: "SET_BUYER_TAB",
      tab: "aftersales",
    });
    expect(clearedOnTabSwitch.highlightOrderId).toBe("");
  });

  it("jumps from BuyerInquiriesTab CONSUMED quote and BuyerAfterSalesTab linked order to BuyerOrdersTab (ALL bucket), highlights ONLY target card, and invokes scrollIntoView", async () => {
    const qc = createRegisteredQueryClient();
    const scrolledOrderIds: Array<{
      id: string | undefined;
      options: ScrollIntoViewOptions | boolean | undefined;
    }> = [];
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (
      options?: ScrollIntoViewOptions | boolean,
    ) {
      scrolledOrderIds.push({
        id: (this as HTMLElement).dataset.buyerOrderId,
        options,
      });
    };

    const consumedQuotes: BuyerQuote[] = [
      {
        id: "qt_consumed_626",
        version: 3,
        ownerId: buyerUser.id,
        merchantId: "mer_self_01",
        lotId: "lot_clr_02",
        saleMode: "TAKE_ALL",
        quantity: 1,
        goodsTotalCents: 58000,
        state: "CONSUMED",
        orderId: "ord_quote_02",
        _lotTitle: "议价成交重型液压机",
      },
    ];

    const afterSalesList: BuyerAfterSales[] = [
      {
        id: "af_link_626",
        version: 1,
        ownerId: buyerUser.id,
        merchantId: "mer_self_01",
        orderId: "ord_af_03",
        type: "REFUND_ONLY",
        reason: "规格拍错申请退款",
        state: "APPLIED",
        allocation: { ln_3: 26000 },
      },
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
        return Response.json([
          { code: "GENERAL", name: "日用百货", enabled: true },
        ]);
      }
      if (url.includes("/api/catalog")) {
        return Response.json({ items: [], nextCursor: null });
      }
      if (url.includes("/api/cart")) {
        return Response.json({
          id: "cart_b7",
          version: 1,
          ownerId: buyerUser.id,
          items: [],
          merchantGroups: [],
        });
      }
      if (url.includes("/api/shops/")) {
        return Response.json(sampleShops.mer_self_01);
      }
      if (url.includes("view=orders")) {
        return Response.json({ items: sampleOrders, nextCursor: null });
      }
      if (url.includes("view=quotes")) {
        return Response.json({ items: consumedQuotes, nextCursor: null });
      }
      if (url.includes("view=aftersales")) {
        return Response.json({ items: afterSalesList, nextCursor: null });
      }
      if (url.includes("/api/query")) {
        return Response.json({ items: [], nextCursor: null });
      }
      return Response.json({});
    });

    try {
      window.location.hash = "#market/buyer/orders";
      const { container } = render(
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

      expect(await screen.findByText("待付款加厚周转箱")).not.toBeNull();
      expect(screen.getByText("议价成交重型液压机")).not.toBeNull();
      expect(screen.getByText("售后关联不锈钢保温车")).not.toBeNull();

      // Switch to sub-bucket "待付款" first to verify cross-tab jump resets back to ALL
      fireEvent.click(screen.getByRole("tab", { name: /待付款/ }));
      expect(screen.queryByText("议价成交重型液压机")).toBeNull();

      // 1) B07 -> B06: Switch to "议价与看货" and click "查看订单 ›" on CONSUMED quote
      fireEvent.click(screen.getByRole("button", { name: /议价与看货/ }));
      const viewOrderBtn = await screen.findByRole("button", {
        name: /查看订单/,
      });
      scrolledOrderIds.length = 0;
      fireEvent.click(viewOrderBtn);

      expect(await screen.findByText("议价成交重型液压机")).not.toBeNull();
      expect(screen.getByText("待付款加厚周转箱")).not.toBeNull();
      expect(screen.getByText("售后关联不锈钢保温车")).not.toBeNull();
      expect(window.location.hash).toBe(
        "#market/buyer/orders?order=ord_quote_02",
      );

      const quoteOrderWrapper = container.querySelector<HTMLElement>(
        '[data-buyer-order-id="ord_quote_02"]',
      );
      const unpaidOrderWrapper = container.querySelector<HTMLElement>(
        '[data-buyer-order-id="ord_unpaid_01"]',
      );
      const afOrderWrapper = container.querySelector<HTMLElement>(
        '[data-buyer-order-id="ord_af_03"]',
      );
      expect(quoteOrderWrapper).not.toBeNull();
      expect(
        quoteOrderWrapper
          ?.querySelector("article")
          ?.className.includes("border-brand-storefront"),
      ).toBe(true);
      expect(
        quoteOrderWrapper
          ?.querySelector("article")
          ?.className.includes("ring-2"),
      ).toBe(true);
      expect(
        unpaidOrderWrapper
          ?.querySelector("article")
          ?.className.includes("border-brand-storefront"),
      ).toBe(false);
      expect(
        afOrderWrapper
          ?.querySelector("article")
          ?.className.includes("border-brand-storefront"),
      ).toBe(false);

      await waitFor(() => {
        expect(scrolledOrderIds).toContainEqual({
          id: "ord_quote_02",
          options: { behavior: "smooth", block: "center" },
        });
      });

      // 2) B08 -> B06: Switch to "售后与退款" and click "关联订单 ..."
      fireEvent.click(screen.getByRole("button", { name: /售后与退款/ }));
      const linkedOrderBtn = await screen.findByRole("button", {
        name: /关联订单/,
      });
      scrolledOrderIds.length = 0;
      fireEvent.click(linkedOrderBtn);

      expect(await screen.findByText("售后关联不锈钢保温车")).not.toBeNull();
      expect(window.location.hash).toBe(
        "#market/buyer/orders?order=ord_af_03",
      );

      const nextAfWrapper = container.querySelector<HTMLElement>(
        '[data-buyer-order-id="ord_af_03"]',
      );
      const nextQuoteWrapper = container.querySelector<HTMLElement>(
        '[data-buyer-order-id="ord_quote_02"]',
      );
      const nextUnpaidWrapper = container.querySelector<HTMLElement>(
        '[data-buyer-order-id="ord_unpaid_01"]',
      );
      expect(
        nextAfWrapper
          ?.querySelector("article")
          ?.className.includes("border-brand-storefront"),
      ).toBe(true);
      expect(
        nextAfWrapper?.querySelector("article")?.className.includes("ring-2"),
      ).toBe(true);
      expect(
        nextQuoteWrapper
          ?.querySelector("article")
          ?.className.includes("border-brand-storefront"),
      ).toBe(false);
      expect(
        nextUnpaidWrapper
          ?.querySelector("article")
          ?.className.includes("border-brand-storefront"),
      ).toBe(false);

      await waitFor(() => {
        expect(scrolledOrderIds).toContainEqual({
          id: "ord_af_03",
          options: { behavior: "smooth", block: "center" },
        });
      });

      // 3) Direct URL hashchange to #market/buyer/orders?order=ord_unpaid_01
      scrolledOrderIds.length = 0;
      act(() => {
        window.location.hash = "#market/buyer/orders?order=ord_unpaid_01";
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      });

      await waitFor(() => {
        const unpaidArticle = container
          .querySelector('[data-buyer-order-id="ord_unpaid_01"]')
          ?.querySelector("article");
        expect(
          unpaidArticle?.className.includes("border-brand-storefront"),
        ).toBe(true);
        expect(scrolledOrderIds).toContainEqual({
          id: "ord_unpaid_01",
          options: { behavior: "smooth", block: "center" },
        });
      });
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });
});

describe("Issues #628 & #629: BuyerAfterSalesTab inline dispute/return form state guard & cancel draft cleanup", () => {
  it("#628: removes inline dispute appeal input and submit button when a REJECTED after-sales request is withdrawn to closed", async () => {
    const withdrawSpy = vi
      .spyOn(storefrontApi, "withdrawAfterSales")
      .mockResolvedValue({ ok: true } as never);

    function Harness() {
      const [gate] = useState(() => {
        const g = createKeyedActionGate();
        g.activate();
        return { current: g };
      });
      const [records, setRecords] = useState<BuyerAfterSales[]>([
        {
          id: "af_rej_628",
          version: 2,
          ownerId: buyerUser.id,
          merchantId: "mer_self_01",
          orderId: "ord_af_03",
          type: "REFUND_ONLY",
          reason: "外包装挤压变形",
          decisionReason: "签收单无异常记录",
          reviewDeadline: "2026-05-15T10:00:00Z",
          state: "REJECTED",
          allocation: { ln_3: 26000 },
        },
      ]);

      return (
        <BuyerAfterSalesTab
          actionGateRef={gate}
          afterSales={records}
          shopsById={sampleShops}
          afterSalesError={null}
          onReload={async () => {
            setRecords((prev) =>
              prev.map((item) =>
                item.id === "af_rej_628"
                  ? { ...item, state: "WITHDRAWN" }
                  : item,
              ),
            );
          }}
          onNotify={() => undefined}
        />
      );
    }

    render(<Harness />);

    expect(screen.getByText("商家已驳回")).not.toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "申请平台客服介入" }),
    );

    const appealInput = screen.getByPlaceholderText(
      /请说明需要平台客服核实的情况/,
    ) as HTMLInputElement;
    fireEvent.change(appealInput, {
      target: { value: "开箱视频显示内胆凹陷，申请平台核实" },
    });
    expect(appealInput.value).toBe("开箱视频显示内胆凹陷，申请平台核实");
    expect(
      screen.getByRole("button", { name: "确认提交介入" }),
    ).not.toBeNull();

    // Click "撤回申请" and confirm popconfirm
    fireEvent.click(screen.getByRole("button", { name: "撤回申请" }));
    expect(screen.getByText("确认撤回售后？")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "确定" }));

    await waitFor(() => {
      expect(withdrawSpy).toHaveBeenCalledWith("af_rej_628");
      expect(screen.getByText(/已撤回关闭|已关闭/)).not.toBeNull();
    });

    expect(
      screen.queryByPlaceholderText(/请说明需要平台客服核实的情况/),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "确认提交介入" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "申请平台客服介入" }),
    ).toBeNull();
  });

  it("#629: clears return tracking draft and dispute appeal draft on clicking '取消'", () => {
    const gate = createKeyedActionGate();
    gate.activate();
    const gateRef = { current: gate };

    const records: BuyerAfterSales[] = [
      {
        id: "af_return_629",
        version: 2,
        ownerId: buyerUser.id,
        merchantId: "mer_self_01",
        orderId: "ord_af_03",
        type: "RETURN_REFUND",
        reason: "型号不匹配需退货",
        state: "RETURN_REQUIRED",
        allocation: { ln_3: 26000 },
      },
      {
        id: "af_dispute_629",
        version: 2,
        ownerId: buyerUser.id,
        merchantId: "mer_self_01",
        orderId: "ord_quote_02",
        type: "REFUND_ONLY",
        reason: "配件缺失申请补退",
        state: "REJECTED",
        allocation: { ln_2: 5000 },
      },
    ];

    render(
      <BuyerAfterSalesTab
        actionGateRef={gateRef}
        afterSales={records}
        shopsById={sampleShops}
        afterSalesError={null}
        onReload={async () => undefined}
        onNotify={() => undefined}
      />,
    );

    // 1) "填写退货运单号" -> type tracking number & custom carrier -> "取消" -> reopen -> empty tracking & default carrier
    fireEvent.click(screen.getByRole("button", { name: "填写退货运单号" }));
    const carrierInput = screen.getByLabelText(/快递公司/) as HTMLInputElement;
    const trackingInput = screen.getByPlaceholderText(
      "请输入快递单号",
    ) as HTMLInputElement;
    fireEvent.change(carrierInput, { target: { value: "德邦物流" } });
    fireEvent.change(trackingInput, { target: { value: "DPK9988776655" } });
    expect(carrierInput.value).toBe("德邦物流");
    expect(trackingInput.value).toBe("DPK9988776655");

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByPlaceholderText("请输入快递单号")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "填写退货运单号" }));
    const reopenedCarrier = screen.getByLabelText(
      /快递公司/,
    ) as HTMLInputElement;
    const reopenedTracking = screen.getByPlaceholderText(
      "请输入快递单号",
    ) as HTMLInputElement;
    expect(reopenedTracking.value).toBe("");
    expect(reopenedCarrier.value).toBe("顺丰速运");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    // 2) "申请平台客服介入" -> type appeal text -> "取消" -> reopen -> empty appeal input
    fireEvent.click(
      screen.getByRole("button", { name: "申请平台客服介入" }),
    );
    const appealInput = screen.getByPlaceholderText(
      /请说明需要平台客服核实的情况/,
    ) as HTMLInputElement;
    fireEvent.change(appealInput, {
      target: { value: "尚未提交但准备取消的申诉草稿" },
    });
    expect(appealInput.value).toBe("尚未提交但准备取消的申诉草稿");

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(
      screen.queryByPlaceholderText(/请说明需要平台客服核实的情况/),
    ).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "申请平台客服介入" }),
    );
    const reopenedAppeal = screen.getByPlaceholderText(
      /请说明需要平台客服核实的情况/,
    ) as HTMLInputElement;
    expect(reopenedAppeal.value).toBe("");
  });

  it("#631 safeguard: registers apt._lot.expiresAt alongside apt.requestedAt in BuyerCenterView expiry clock", async () => {
    vi.useFakeTimers();
    const baseMs = new Date("2026-05-01T10:00:00Z").getTime();
    vi.setSystemTime(baseMs);

    const qc = createRegisteredQueryClient();
    const lotDeadlineIso = new Date(baseMs + 2500).toISOString();
    const laterRequestedIso = new Date(baseMs + 3600_000).toISOString();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=quotes")) {
        return Response.json({
          items: [
            {
              id: "qt_sync_631",
              version: 1,
              ownerId: buyerUser.id,
              merchantId: "mer_self_01",
              lotId: "lot_631",
              saleMode: "TAKE_ALL",
              quantity: 1,
              goodsTotalCents: 0,
              state: "REQUESTED",
              // Quote expires much later; clock wake-up at +2.5s proves apt._lot.expiresAt was registered
              expiresAt: new Date(baseMs + 7200_000).toISOString(),
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes("view=appointments")) {
        return Response.json({
          items: [
            {
              id: "apt_lot_631",
              version: 1,
              ownerId: buyerUser.id,
              merchantId: "mer_self_01",
              lotId: "lot_631",
              requestedAt: laterRequestedIso,
              state: "ACCEPTED",
              _lotTitle: "临期清仓测试批次",
              _lot: {
                id: "lot_631",
                expiresAt: lotDeadlineIso,
              },
            },
          ],
          nextCursor: null,
        });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    const timeoutSpy = vi.spyOn(window, "setTimeout");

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
    expect(screen.getByText("临期清仓测试批次")).not.toBeNull();

    // useExpiryClock schedules a timer near lotDeadlineIso (~2500ms + small buffer), well under 10s
    const scheduledDelays = timeoutSpy.mock.calls
      .map((call) => Number(call[1] ?? 0))
      .filter((ms) => ms >= 2000 && ms <= 5000);
    expect(scheduledDelays.length).toBeGreaterThan(0);
  });
});
