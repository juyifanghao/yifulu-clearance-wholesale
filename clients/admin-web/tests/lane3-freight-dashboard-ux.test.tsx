// @vitest-environment happy-dom

import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolvePendingOrderCount } from "../src/app/AppWorkspaceHelpers";
import { resolveConsoleSectionBadges } from "../src/components/console/ConsoleLayout";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { resolveAccessContext } from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { MerchantDashboardTodoAndKpi } from "../src/pages/merchant/dashboard/MerchantDashboardTodoAndKpi";
import {
  buildMerchantDashboardViewModel,
  buildOrderDistribution,
} from "../src/pages/merchant/dashboard/merchantDashboardModel";
import {
  OrderFreightQuoteCard,
  combinedFreightNoteLength,
  splitFreightQuoteNote,
} from "../src/pages/merchant/shipping/OrderFreightQuoteCard";
import { StorefrontFreightPolicyCard } from "../src/pages/merchant/store-settings/StorefrontFreightPolicyCard";
import { CheckoutNoticesAndSummary } from "../src/pages/storefront/checkout/CheckoutNoticesAndSummary";
import { CheckoutModal } from "../src/pages/storefront/CheckoutModal";
import type { DashboardSummary, LiveUser, Order } from "../src/types";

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

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

const merchantOwnerUser: LiveUser = {
  id: "usr_l3_owner",
  login: "l3_owner",
  platformRoles: [],
  merchants: [
    {
      id: "mer_l3_01",
      name: "重工大宗批采仓",
      state: "ACTIVE",
      sellerType: "FACTORY",
      owner: true,
      roles: ["OWNER"],
      permissions: [
        "merchant.shop.edit",
        "merchant.order.read",
        "merchant.order.ship",
        "merchant.quote.reply",
        "merchant.aftersales.read",
        "merchant.inventory.read",
      ],
    },
  ],
};

const merchantAccess = resolveAccessContext({
  workspace: "merchant",
  liveUser: merchantOwnerUser,
  currentMerchant: merchantOwnerUser.merchants[0],
});

describe("Lane 3 regressions (#649, #653, #655, #657, #658)", () => {
  it("#649: displays exact online freight + partial freight-collect copy in CheckoutNoticesAndSummary without hardcoding ¥0.00", () => {
    const baseProps = {
      shop: null,
      activeSelections: [{ listingId: "off_1", quantity: 1 }],
      pricingLines: [],
      method: "SHIP" as const,
      fromCart: true,
      previewLoading: false,
      submitting: false,
      verifyingPending: false,
      negotiatedQuoteFailure: null,
      commercialDisclosures: [],
      cartChangeNotice: null,
      priceDiffNotice: null,
      pendingHandle: null,
      canReplayActiveHandle: false,
      error: null,
      displayGoodsCents: 40000,
      displayFreightCents: 1500,
      displayTotalCents: 41500,
      primaryAction: { mode: "SUBMIT" as const, label: "提交订单" },
      onReturnToCart: vi.fn(),
      onVerifyPendingOrder: vi.fn(),
      onReplayActiveHandle: vi.fn(),
      onUnlockPendingHandle: vi.fn(),
      onFallbackToListingPrice: vi.fn(),
      onPlaceOrder: vi.fn(),
      onClose: vi.fn(),
    };

    const { rerender } = render(
      <CheckoutNoticesAndSummary
        {...baseProps}
        quote={{
          id: "q_mixed",
          merchantId: "mer_l3_01",
          scene: "WHOLESALE",
          goodsCents: 40000,
          freightCents: 1500,
          totalCents: 41500,
          freightMode: "MIXED",
          freightSettlement: "COLLECT_ON_DELIVERY",
          estimatedFreightMinCents: 8000,
          estimatedFreightMaxCents: 15000,
          freightNote: "德邦专线到付",
          lines: [],
        }}
      />,
    );

    const banner = screen.getByTestId("checkout-freight-collect-banner");
    expect(banner.textContent).toContain("线上运费 ¥15.00");
    expect(banner.textContent).not.toContain("线上运费 ¥0.00");
    expect(
      screen.getByText(
        "线上运费 ¥15.00 + 部分商品专线到付（线下付给物流商）",
      ),
    ).toBeTruthy();

    rerender(
      <CheckoutNoticesAndSummary
        {...baseProps}
        displayFreightCents={0}
        displayTotalCents={40000}
        quote={{
          id: "q_pure_collect",
          merchantId: "mer_l3_01",
          scene: "WHOLESALE",
          goodsCents: 40000,
          freightCents: 0,
          totalCents: 40000,
          freightMode: "FREIGHT_COLLECT",
          freightSettlement: "COLLECT_ON_DELIVERY",
          lines: [],
        }}
      />,
    );

    expect(
      screen.getByText("¥0.00（专线运费到付，线下付给物流商）"),
    ).toBeTruthy();
  });

  it("#653: splits freightNote on ｜ once, enforces combined 500-char limit, and clears dirty state on submit", async () => {
    expect(splitFreightQuoteNote("初始条款｜首次备注")).toEqual({
      handlingTerms: "初始条款",
      note: "首次备注",
    });
    expect(combinedFreightNoteLength("初始条款", "首次备注")).toBe(9);

    const payloads: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/commands/order.quoteFreight")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        payloads.push(body);
        return Response.json({
          txOutcome: "COMMITTED",
          data: {
            id: "ord_neg_653",
            merchantId: "mer_l3_01",
            state: "AWAITING_FREIGHT_CONFIRM",
            paymentState: "UNPAID",
            goodsCents: 100000,
            freightCents: body.freightCents,
            totalCents: 100000 + Number(body.freightCents ?? 0),
            freightMode: "NEGOTIATED_FREIGHT",
            freightNote: `${body.handlingTerms}｜${body.note}`,
            lines: [
              {
                lineId: "l1",
                title: "重型设备",
                quantity: 1,
                goodsCents: 100000,
              },
            ],
          },
        });
      }
      return Response.json({ data: {} });
    });

    const initialOrder: Order = {
      id: "ord_neg_653",
      buyer: "王采购",
      merchant: "重工大宗批采仓",
      merchantId: "mer_l3_01",
      mode: "wholesale",
      item: "重型设备 × 1",
      amount: 1000,
      goodsCents: 100000,
      freightCents: 15000,
      totalCents: 115000,
      freightMode: "NEGOTIATED_FREIGHT",
      freightNote: "初始条款｜首次备注",
      statusCode: "AWAITING_FREIGHT_CONFIRM",
      status: "待确认运费",
      state: "AWAITING_FREIGHT_CONFIRM",
      paymentState: "UNPAID",
      createdAt: "2026-12-14 10:00",
      delivery: "物流",
      lines: [],
    };

    const stateHistory: Array<{ busy: boolean; dirty: boolean }> = [];
    const onStateChange = vi.fn((s: { busy: boolean; dirty: boolean }) => {
      stateHistory.push(s);
    });
    const onNotify = vi.fn();
    const queryClient = createAppQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <OrderFreightQuoteCard
            liveUserId="usr_l3_owner"
            merchantId="mer_l3_01"
            order={initialOrder}
            canQuoteFreight
            onStateChange={onStateChange}
            onNotify={onNotify}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const termsEl = screen.getByLabelText("核定装卸条款") as HTMLTextAreaElement;
    const noteEl = screen.getByLabelText("核定运费备注") as HTMLInputElement;
    expect(termsEl.value).toBe("初始条款");
    expect(noteEl.value).toBe("首次备注");

    // Combined 300 + 1 + 250 = 551 > 500 -> submit button disabled and counter warns
    fireEvent.change(termsEl, { target: { value: "条".repeat(300) } });
    fireEvent.change(noteEl, { target: { value: "备".repeat(250) } });
    expect(screen.getByTestId("order-quote-note-counter").textContent).toContain(
      "已超出上限",
    );
    const submitBtn = screen.getByRole("button", {
      name: "更新核定运费并通知买家",
    }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    // Valid edit -> submits cleanly and resets dirty back to false immediately
    fireEvent.change(screen.getByLabelText("核定运费金额"), {
      target: { value: "360.00" },
    });
    fireEvent.change(termsEl, { target: { value: "专车直达含装车" } });
    fireEvent.change(noteEl, { target: { value: "48小时内发车" } });
    expect(submitBtn.disabled).toBe(false);

    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(payloads).toHaveLength(1);
    });
    expect(payloads[0]).toMatchObject({
      orderId: "ord_neg_653",
      freightCents: 36000,
      handlingTerms: "专车直达含装车",
      note: "48小时内发车",
    });
    await waitFor(() => {
      expect(stateHistory[stateHistory.length - 1]).toEqual({
        busy: false,
        dirty: false,
      });
    });
  });

  it("#655: CheckoutModal shows negotiated-freight 3-step bar instead of '2. 在线收银台' / '3. 等待发货' when locked", async () => {
    const buyerUser: LiveUser = {
      id: "usr_buyer_655",
      login: "buyer_655",
      platformRoles: [],
      merchants: [],
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({
          status: "UP",
          liveMode: false,
          pcStorefrontEnabled: true,
          wechatPaySimulator: true,
        });
      }
      if (url.endsWith("/api/buyer/checkout-context")) {
        return Response.json({
          lines: [
            {
              listingId: "off_neg_655",
              scene: "WHOLESALE",
              title: "龙门加工中心",
              firstImage: "",
              quantity: 1,
              unit: "台",
              unitPriceCents: 200000,
              lineGoodsCents: 200000,
              availability: "AVAILABLE",
              available: true,
              disclosureSummary: "",
            },
          ],
          merchantId: "mer_l3_01",
          shopName: "重工大宗批采仓",
          legalName: "重工大宗批采仓",
          servicePhone: "400-800-0655",
          pickupAddress: "杭州市萧山区工业园1号",
          sellerType: "FACTORY",
          taxPolicy: {
            supportedInvoiceTypes: ["NORMAL"],
            priceTaxInclusive: true,
            freightInvoicable: true,
            issueLeadDays: 7,
          },
          scene: "WHOLESALE",
          requiresDisclosureAck: false,
          allowShip: true,
          allowPickup: false,
          deliveryConflict: false,
          defaultMethod: "SHIP",
          availablePickupPoints: [],
          blockedReason: "",
          pickupUnavailableReason: "",
          savedAddresses: [
            {
              id: "addr_655",
              version: 1,
              receiver: "陈工",
              phone: "13900001111",
              address: "杭州市萧山区工业园1号",
              isDefault: true,
              createdAt: "2026-12-10T08:00:00Z",
              updatedAt: "2026-12-10T08:00:00Z",
            },
          ],
        });
      }
      if (url.endsWith("/api/commands/checkout.preview")) {
        return Response.json({
          data: {
            id: "prev_neg_655",
            merchantId: "mer_l3_01",
            scene: "WHOLESALE",
            goodsCents: 200000,
            freightCents: 0,
            totalCents: 200000,
            freightMode: "NEGOTIATED_FREIGHT",
            freightSettlement: "PREPAID_ONLINE",
            freightPendingConfirmation: true,
            handlingTerms: "整车直达，买方自备吊车",
            delivery: {
              method: "SHIP",
              receiver: "陈工",
              phone: "13900001111",
              address: "杭州市萧山区工业园1号",
            },
            lines: [
              {
                listingId: "off_neg_655",
                title: "龙门加工中心",
                quantity: 1,
                unitPriceCents: 200000,
                goodsCents: 200000,
              },
            ],
          },
        });
      }
      if (url.endsWith("/api/commands/order.place")) {
        return Response.json({
          txOutcome: "COMMITTED",
          data: {
            id: "ord_neg_655",
            merchantId: "mer_l3_01",
            state: "AWAITING_FREIGHT_QUOTE",
            paymentState: "UNPAID",
            goodsCents: 200000,
            freightCents: 0,
            totalCents: 200000,
            freightMode: "NEGOTIATED_FREIGHT",
            freightNote: "整车直达，买方自备吊车",
            delivery: {
              method: "SHIP",
              receiver: "陈工",
              phone: "13900001111",
              address: "杭州市萧山区工业园1号",
            },
            lines: [
              {
                lineId: "l1",
                listingId: "off_neg_655",
                title: "龙门加工中心",
                quantity: 1,
                goodsCents: 200000,
              },
            ],
          },
        });
      }
      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <CheckoutModal
          user={buyerUser}
          selections={[{ listingId: "off_neg_655", quantity: 1 }]}
          onClose={vi.fn()}
          onViewOrderInCenter={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const submitBtn = await screen.findByRole("button", {
      name: "提交锁单（待核运费）",
    });
    fireEvent.click(submitBtn);

    await screen.findByText("1. 确认锁单");
    expect(screen.getByText("2. 商家核定运费")).toBeTruthy();
    expect(screen.getByText("3. 确认运费并支付")).toBeTruthy();
    expect(screen.queryByText("2. 在线收银台")).toBeNull();
    expect(screen.queryByText("3. 等待发货")).toBeNull();
  });

  it("#657 + #658: StorefrontFreightPolicyCard omits English enum suffixes and listingId jargon, and resolves listing titles", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=listings") && url.includes("scene=WHOLESALE")) {
        return Response.json({
          data: {
            items: [
              {
                id: "off_heavy_01",
                scene: "WHOLESALE",
                merchantId: "mer_l3_01",
                state: "PUBLISHED",
                _detail: {
                  id: "off_heavy_01",
                  merchantId: "mer_l3_01",
                  title: "304不锈钢操作台",
                  skuCode: "SKU-304-A",
                  state: "PUBLISHED",
                  unit: "台",
                  minOrderQty: 1,
                  purchaseStep: 1,
                  tiers: [{ minQuantity: 1, unitPriceCents: 50000 }],
                  deliveryMethods: ["SHIP"],
                  deliveryFeeCents: 0,
                },
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=listings") && url.includes("scene=CLEARANCE")) {
        return Response.json({
          data: {
            items: [
              {
                id: "lot_clr_09",
                scene: "CLEARANCE",
                merchantId: "mer_l3_01",
                state: "PUBLISHED",
                _detail: {
                  id: "lot_clr_09",
                  merchantId: "mer_l3_01",
                  title: "二手双门商用冰柜",
                  state: "PUBLISHED",
                  saleMode: "PIECE",
                  unitOrLotPriceCents: 180000,
                  deliveryMethods: ["SHIP"],
                  deliveryFeeCents: 0,
                },
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <StorefrontFreightPolicyCard
            liveUserId="usr_l3_owner"
            merchantId="mer_l3_01"
            freightConfig={{
              defaultPolicy: { mode: "FIXED", fixedFeeCents: 1500 },
              listingPolicies: {
                off_heavy_01: { mode: "NEGOTIATED_FREIGHT", handlingTerms: "含装车" },
              },
            }}
            canEdit
            loading={false}
            hasLoadError={false}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    await screen.findByText(/304不锈钢操作台/);
    const text = container.textContent ?? "";
    expect(text).not.toContain("（FIXED）");
    expect(text).not.toContain("（NEGOTIATED_FREIGHT）");
    expect(text).not.toContain("listingId");
    expect(text).not.toContain("lst_xxx");
  });

  it("#658: surfaces AWAITING_FREIGHT_QUOTE in merchant dashboard todo alert, order distribution, and sidebar orders badge", () => {
    const summary: DashboardSummary = {
      scope: "merchant",
      merchantId: "mer_l3_01",
      window: "7d",
      pendingShipments: 2,
      pendingQuotes: 1,
      pendingAfterSales: 0,
      ordersByState: {
        COMPLETED: 10,
        ACTIVE: 2,
        AWAITING_FREIGHT_QUOTE: 3,
        AWAITING_FREIGHT_CONFIRM: 2,
        PENDING_PAYMENT: 1,
        CANCELLED: 1,
      },
    };

    // 1. Order distribution splits AWAITING_FREIGHT_QUOTE & AWAITING_FREIGHT_CONFIRM out of 其他状态
    const dist = buildOrderDistribution(summary);
    expect(dist.total).toBe(19);
    const byLabel = Object.fromEntries(
      dist.segments.map((s) => [s.label, s.count]),
    );
    expect(byLabel["待核定运费"]).toBe(3);
    expect(byLabel["待确认运费"]).toBe(2);
    expect(byLabel["其他状态"]).toBe(0);

    // 2. Sidebar orders badge & AppWorkspaceHelpers include AWAITING_FREIGHT_QUOTE
    const badges = resolveConsoleSectionBadges("merchant", summary);
    expect(badges.orders).toBe(5);
    expect(
      resolvePendingOrderCount({
        isPlatform: false,
        orderList: [],
        dashboardSummary: summary,
      }),
    ).toBe(5);

    // 3. Dashboard view model + todo reminder alert with one-click navigation to orders
    const vm = buildMerchantDashboardViewModel({
      products: [],
      orders: [],
      quotes: [],
      afterSales: [],
      summary,
      access: merchantAccess,
      range: 7,
      windowValue: "7d",
      hasMoreProducts: false,
      canLoadMoreProducts: false,
    });
    expect(vm.pendingFreightQuoteCount).toBe(3);
    expect(vm.pendingFreightConfirmCount).toBe(2);

    const onNavigate = vi.fn();
    render(
      <ConsoleThemeProvider surface="merchant">
        <MerchantDashboardTodoAndKpi
          pendingQuoteCount={vm.pendingQuoteCount}
          pendingAppointmentCount={vm.pendingAppointmentCount}
          pendingShipmentCount={vm.pendingShipmentCount}
          pendingFreightQuoteCount={vm.pendingFreightQuoteCount}
          pendingFreightConfirmCount={vm.pendingFreightConfirmCount}
          pendingAfterSalesCount={vm.pendingAfterSalesCount}
          canQuotes={vm.canQuotes}
          canOrders={vm.canOrders}
          canShipOrders={vm.canShipOrders}
          canAfterSales={vm.canAfterSales}
          showMoney={false}
          todaySales={0}
          windowSales={0}
          range={7}
          onNavigate={onNavigate}
        />
      </ConsoleThemeProvider>,
    );

    const reminder = screen.getByTestId("merchant-freight-quote-reminder");
    expect(reminder.textContent).toContain("3");
    expect(reminder.textContent).toContain("2 笔待买家确认运费");
    fireEvent.click(screen.getByRole("button", { name: /前往核定运费/ }));
    expect(onNavigate).toHaveBeenCalledWith("orders");
  });
});
