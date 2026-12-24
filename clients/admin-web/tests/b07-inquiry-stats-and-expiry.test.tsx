import { createRequire } from "node:module";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resolveBuyerAppointmentValidity,
  summarizeBuyerInquiryStats,
  type EnrichedBuyerAppointment,
} from "../src/domain/buyerInquiryValidity";
import type {
  BuyerAppointment,
  BuyerQuote,
  CatalogDetail,
  ShopDetail,
} from "../src/domain/storefrontTypes";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { BuyerCenterView } from "../src/pages/storefront/BuyerCenterView";
import { createKeyedActionGate } from "../src/pages/storefront/buyer-center/buyerCenterGuards";
import { BuyerInquiriesTab } from "../src/pages/storefront/buyer-center/BuyerInquiriesTab";
import { buyerTabFromSegment } from "../src/pages/storefront/storefrontRouting";
import { useStorefrontBuyerStatsQuery } from "../src/queries/storefrontQueries";
import { buyerClient } from "../src/services/buyerClient";

configure({ asyncUtilTimeout: 8_000 });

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

function BuyerStatsProbe({ userId }: { userId: string }) {
  const statsQuery = useStorefrontBuyerStatsQuery(userId, {
    clearanceEnabled: true,
    enabled: true,
  });
  return (
    <div data-testid="homepage-stats-probe">
      <span data-testid="probe-status">{statsQuery.status}</span>
      <span data-testid="probe-active-inquiries">
        {statsQuery.data?.activeInquiries === null ||
        statsQuery.data?.activeInquiries === undefined
          ? "null"
          : String(statsQuery.data.activeInquiries)}
      </span>
      <span data-testid="probe-pending-quotes">
        {statsQuery.data?.pendingQuoteCount === null ||
        statsQuery.data?.pendingQuoteCount === undefined
          ? "null"
          : String(statsQuery.data.pendingQuoteCount)}
      </span>
      <span data-testid="probe-pending-appointments">
        {statsQuery.data?.pendingAppointmentCount === null ||
        statsQuery.data?.pendingAppointmentCount === undefined
          ? "null"
          : String(statsQuery.data.pendingAppointmentCount)}
      </span>
      <span data-testid="probe-inquiries-error">
        {String(Boolean(statsQuery.data?.inquiriesError))}
      </span>
    </div>
  );
}

function mockBuyerCenterEmptySurfaces() {
  vi.spyOn(buyerClient, "loadBuyerPage").mockResolvedValue({
    items: [],
    nextCursor: null,
  });
  vi.spyOn(buyerClient, "loadBuyerPayments").mockResolvedValue([]);
  vi.spyOn(buyerClient, "loadInvoiceProfiles").mockResolvedValue([]);
  vi.spyOn(buyerClient, "loadShop").mockImplementation(
    async (merchantId): Promise<ShopDetail> => ({
      merchantId,
      shopName: "嘉兴智能清仓示范仓",
      sellerType: "FACTORY",
      categories: ["INDUSTRIAL"],
    }),
  );
  vi.spyOn(buyerClient, "loadCatalogDetail").mockImplementation(
    async (listingId): Promise<CatalogDetail> =>
      ({
        id: listingId,
        listingId,
        lotId: listingId,
        scene: "CLEARANCE",
        merchantId: "mer_627",
        merchantName: "嘉兴智能清仓示范仓",
        sellerType: "FACTORY",
        title: `清仓批次-${listingId}`,
        category: "INDUSTRIAL",
        listingState: "PUBLISHED",
        priceCents: 100_000,
        available: 5,
        minOrderQty: 1,
        unit: "台",
        images: [],
      }) as unknown as CatalogDetail,
  );
}

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  window.location.hash = "";
});

describe("B07 Buyer Inquiry Stats Parity & Real-Time Appointment Expiry (#627, #631)", () => {
  it("#627: useStorefrontBuyerStatsQuery matches BuyerCenterNav '议价与看货' badge 1:1 (3 + 2 = 5 instead of 1 + 5 = 6) on mixed quotes & appointments and preserves error honesty", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const nowMs = Date.parse("2026-12-14T08:00:00Z");
    vi.setSystemTime(nowMs);

    const futureQuoteExp = new Date(nowMs + 48 * 3600_000).toISOString();
    const futureAptTime = new Date(nowMs + 24 * 3600_000).toISOString();
    const pastAptTime = new Date(nowMs - 15 * 60_000).toISOString();

    const mixedQuotes: BuyerQuote[] = [
      {
        id: "qt_627_requested",
        version: 1,
        ownerId: "usr_627",
        merchantId: "mer_627",
        lotId: "lot_q_req",
        saleMode: "PIECE",
        quantity: 2,
        goodsTotalCents: 0,
        state: "REQUESTED",
        _lotTitle: "在售待回复冲床批次",
        _effectiveState: "REQUESTED",
        _actionable: true,
      },
      {
        id: "qt_627_issued",
        version: 2,
        ownerId: "usr_627",
        merchantId: "mer_627",
        lotId: "lot_q_iss",
        saleMode: "TAKE_ALL",
        quantity: 1,
        goodsTotalCents: 268_000,
        state: "ISSUED",
        expiresAt: futureQuoteExp,
        _lotTitle: "在售商家已报价注塑机",
        _effectiveState: "ISSUED",
        _actionable: true,
      },
      {
        id: "qt_627_accepted",
        version: 3,
        ownerId: "usr_627",
        merchantId: "mer_627",
        lotId: "lot_q_acc",
        saleMode: "PIECE",
        quantity: 4,
        goodsTotalCents: 120_000,
        state: "ACCEPTED",
        expiresAt: futureQuoteExp,
        _lotTitle: "已确认待下单空压机",
        _effectiveState: "ACCEPTED",
        _actionable: true,
      },
      {
        id: "qt_627_soldout",
        version: 2,
        ownerId: "usr_627",
        merchantId: "mer_627",
        lotId: "lot_q_oos",
        saleMode: "TAKE_ALL",
        quantity: 1,
        goodsTotalCents: 199_000,
        state: "ISSUED",
        expiresAt: futureQuoteExp,
        _lotTitle: "已被抢订售罄折弯机",
        _invalidReason: "OUT_OF_STOCK",
        _actionable: false,
      },
      {
        id: "qt_627_suspended",
        version: 2,
        ownerId: "usr_627",
        merchantId: "mer_627",
        lotId: "lot_q_down",
        saleMode: "PIECE",
        quantity: 3,
        goodsTotalCents: 0,
        state: "REQUESTED",
        _lotTitle: "已下架暂停可售剪板机",
        _effectiveState: "INVALIDATED",
        _invalidReason: "LOT_UNAVAILABLE",
        _actionable: false,
      },
      {
        id: "qt_627_consumed",
        version: 4,
        ownerId: "usr_627",
        merchantId: "mer_627",
        lotId: "lot_q_done",
        saleMode: "PIECE",
        quantity: 2,
        goodsTotalCents: 88_000,
        state: "CONSUMED",
        orderId: "ord_627_deal",
        _lotTitle: "已转订单激光焊机",
        _effectiveState: "CONSUMED",
        _actionable: false,
      },
      {
        id: "qt_627_withdrawn",
        version: 2,
        ownerId: "usr_627",
        merchantId: "mer_627",
        lotId: "lot_q_wd",
        saleMode: "PIECE",
        quantity: 1,
        goodsTotalCents: 0,
        state: "WITHDRAWN",
        _lotTitle: "买家主动撤回叉车议价",
        _effectiveState: "WITHDRAWN",
        _actionable: false,
      },
    ];

    const mixedAppointments: BuyerAppointment[] = [
      {
        id: "apt_627_requested",
        version: 1,
        ownerId: "usr_627",
        merchantId: "mer_627",
        lotId: "lot_a_req",
        requestedAt: futureAptTime,
        state: "REQUESTED",
        _lotTitle: "待商家确认有效看货批次",
        _effectiveState: "REQUESTED",
        _actionable: true,
      },
      {
        id: "apt_627_accepted",
        version: 2,
        ownerId: "usr_627",
        merchantId: "mer_627",
        lotId: "lot_a_acc",
        requestedAt: futureAptTime,
        state: "ACCEPTED",
        reply: "欢迎到仓验机",
        _lotTitle: "商家已确认接待有效看货批次",
        _effectiveState: "ACCEPTED",
        _actionable: false,
      },
      {
        id: "apt_627_expired",
        version: 1,
        ownerId: "usr_627",
        merchantId: "mer_627",
        lotId: "lot_a_exp",
        requestedAt: pastAptTime,
        state: "REQUESTED",
        _lotTitle: "已过到场时间看货预约",
      },
      {
        id: "apt_627_soldout",
        version: 1,
        ownerId: "usr_627",
        merchantId: "mer_627",
        lotId: "lot_a_oos",
        requestedAt: futureAptTime,
        state: "REQUESTED",
        _lotTitle: "关联批次已售罄看货预约",
        _lot: {
          id: "lot_a_oos",
          listingState: "PUBLISHED",
          available: 0,
        },
      },
      {
        id: "apt_627_suspended",
        version: 2,
        ownerId: "usr_627",
        merchantId: "mer_627",
        lotId: "lot_a_down",
        requestedAt: futureAptTime,
        state: "ACCEPTED",
        _lotTitle: "关联批次已下架看货预约",
        _lot: {
          id: "lot_a_down",
          listingState: "SUSPENDED",
          available: 3,
        },
      },
    ];

    mockBuyerCenterEmptySurfaces();
    vi.spyOn(buyerClient, "loadBuyerPage").mockImplementation(async (view) => {
      if (view === "quotes") return { items: mixedQuotes as never[], nextCursor: null };
      if (view === "appointments") return { items: mixedAppointments as never[], nextCursor: null };
      return { items: [], nextCursor: null };
    });
    const dashboardSpy = vi
      .spyOn(buyerClient, "loadBuyerDashboardStats")
      .mockResolvedValue({
        pendingPay: 0,
        pendingReceive: 0,
        pendingPickup: 0,
        pendingQuotes: 3,
        pendingAppointments: 2,
        pendingAfterSales: 0,
        invoiceCount: 0,
      });

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    render(
      <QueryClientProvider client={queryClient}>
        <BuyerStatsProbe userId="usr_627" />
        <BuyerCenterView
          userId="usr_627"
          activeTab="quotes"
          initialInquirySubTab="quotes"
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

    // Homepage buyer workbench stats query must produce 3 + 2 = 5 (NOT 1 + 5 = 6)
    expect(screen.getByTestId("probe-status").textContent).toBe("success");
    expect(screen.getByTestId("probe-pending-quotes").textContent).toBe("3");
    expect(screen.getByTestId("probe-pending-appointments").textContent).toBe(
      "2",
    );
    expect(screen.getByTestId("probe-active-inquiries").textContent).toBe("5");
    expect(screen.getByTestId("probe-inquiries-error").textContent).toBe(
      "false",
    );

    // Buyer Center left navigation "议价与看货" badge must match 1:1 with value "5"
    const navAside = screen.getByText("买家采购中心").closest("aside");
    expect(navAside).toBeTruthy();
    const inquiriesNavBtn = within(navAside as HTMLElement).getByRole(
      "button",
      { name: /议价与看货/ },
    );
    const navBadge = inquiriesNavBtn.querySelector("em");
    expect(navBadge?.textContent).toBe("5");

    // Partial failure / error-honesty rule: if dashboard omits pendingAppointments,
    // activeInquiries = null & inquiriesError = true while fulfilled pendingQuoteCount stays 3
    cleanup();

    dashboardSpy.mockResolvedValueOnce({
      pendingPay: 0,
      pendingReceive: 0,
      pendingPickup: 0,
      pendingQuotes: 3,
      pendingAppointments: null,
      pendingAfterSales: 0,
      invoiceCount: 0,
    });

    const partialClient = createAppQueryClient();
    registerAppQueryClient(partialClient);
    render(
      <QueryClientProvider client={partialClient}>
        <BuyerStatsProbe userId="usr_627_partial" />
      </QueryClientProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(screen.getByTestId("probe-status").textContent).toBe("success");
    expect(screen.getByTestId("probe-inquiries-error").textContent).toBe(
      "true",
    );
    expect(screen.getByTestId("probe-active-inquiries").textContent).toBe(
      "null",
    );
    expect(screen.getByTestId("probe-pending-quotes").textContent).toBe("3");
    expect(screen.getByTestId("probe-pending-appointments").textContent).toBe(
      "null",
    );
  });

  it("#631: staying on BuyerCenterView '#market/buyer/inquiries' -> '预约看货记录' across requestedAt = now + 10s flips '待商家确认' -> '预约已过期', hides '取消预约', and decrements sidebar '议价与看货' badge without reload", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const nowMs = Date.parse("2026-12-14T09:00:00Z");
    vi.setSystemTime(nowMs);

    window.location.hash = "#market/buyer/inquiries";
    const seg = window.location.hash.split("/").pop() ?? "";
    const parsedBuyerTab = buyerTabFromSegment(seg) ?? "quotes";
    expect(parsedBuyerTab).toBe("quotes");

    const quotes: BuyerQuote[] = [
      {
        id: "qt_631_keep",
        version: 2,
        ownerId: "usr_631",
        merchantId: "mer_627",
        lotId: "lot_631_q",
        saleMode: "PIECE",
        quantity: 2,
        goodsTotalCents: 150_000,
        state: "ISSUED",
        expiresAt: new Date(nowMs + 3600_000).toISOString(),
        _lotTitle: "常驻有效报价测试批次",
        _effectiveState: "ISSUED",
        _actionable: true,
      },
    ];
    const appointments: BuyerAppointment[] = [
      {
        id: "apt_631_expiring_10s",
        version: 1,
        ownerId: "usr_631",
        merchantId: "mer_627",
        lotId: "lot_631_apt",
        requestedAt: new Date(nowMs + 10_000).toISOString(),
        message: "10秒后到场验机",
        state: "REQUESTED",
        _lotTitle: "10秒临期到场看货数控车床",
        _effectiveState: "REQUESTED",
        _actionable: true,
      },
    ];

    mockBuyerCenterEmptySurfaces();
    const loadPageSpy = vi
      .spyOn(buyerClient, "loadBuyerPage")
      .mockImplementation(async (view) => {
        if (view === "quotes") return { items: quotes as never[], nextCursor: null };
        if (view === "appointments") return { items: appointments as never[], nextCursor: null };
        return { items: [], nextCursor: null };
      });

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    render(
      <QueryClientProvider client={queryClient}>
        <BuyerCenterView
          userId="usr_631"
          activeTab={parsedBuyerTab}
          initialInquirySubTab="quotes"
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

    const initialQuoteCalls = loadPageSpy.mock.calls.filter(([v]) => v === "quotes").length;
    const initialAptCalls = loadPageSpy.mock.calls.filter(([v]) => v === "appointments").length;
    expect(initialAptCalls).toBe(1);

    // Initially: 1 actionable quote + 1 actionable appointment => sidebar badge = 2
    const navAside = screen.getByText("买家采购中心").closest("aside")!;
    const inquiriesNavBtn = within(navAside).getByRole("button", {
      name: /议价与看货/,
    });
    expect(inquiriesNavBtn.querySelector("em")?.textContent).toBe("2");

    // Switch to "预约看货记录" tab
    fireEvent.click(screen.getByRole("tab", { name: /预约看货记录/ }));
    expect(screen.getByText("10秒临期到场看货数控车床")).toBeTruthy();
    expect(screen.getByText("待商家确认")).toBeTruthy();
    expect(screen.getByRole("button", { name: "取消预约" })).toBeTruthy();

    // Advance fake clock by 11,000ms (crossing requestedAt = now + 10,000ms + 250ms buffer) with ZERO network reload
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });

    expect(loadPageSpy.mock.calls.filter(([v]) => v === "quotes").length).toBe(initialQuoteCalls);
    expect(loadPageSpy.mock.calls.filter(([v]) => v === "appointments").length).toBe(initialAptCalls);

    expect(screen.queryByText("待商家确认")).toBeNull();
    expect(screen.getByText("预约已过期")).toBeTruthy();
    expect(
      screen.getByText("已超过预约到场时间，如需现场查验请重新发起预约"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "取消预约" })).toBeNull();

    // Sidebar "议价与看货" badge decrements automatically from 2 -> 1
    expect(inquiriesNavBtn.querySelector("em")?.textContent).toBe("1");
  });

  it("#631: dynamic apt._lot.expiresAt rollover and apt._lot stock/listingState invalidation update BuyerInquiriesTab, domain stats, and mini-program quotes page identically", async () => {
    const baseMs = Date.parse("2026-12-14T10:00:00Z");
    const lotExpiryIso = new Date(baseMs + 10_000).toISOString();
    const laterArrivalIso = new Date(baseMs + 3600_000).toISOString();

    const reqAptWithExpiringLot: EnrichedBuyerAppointment = {
      id: "apt_lot_exp_req",
      version: 1,
      ownerId: "usr_631",
      merchantId: "mer_627",
      lotId: "lot_exp_10s",
      requestedAt: laterArrivalIso,
      state: "REQUESTED",
      _lotTitle: "批次10秒截止待确认看货",
      _effectiveState: "REQUESTED",
      _actionable: true,
      _lot: {
        id: "lot_exp_10s",
        listingState: "PUBLISHED",
        available: 4,
        expiresAt: lotExpiryIso,
      },
    };
    const accAptWithExpiringLot: EnrichedBuyerAppointment = {
      id: "apt_lot_exp_acc",
      version: 2,
      ownerId: "usr_631",
      merchantId: "mer_627",
      lotId: "lot_exp_10s_b",
      requestedAt: laterArrivalIso,
      state: "ACCEPTED",
      _lotTitle: "批次10秒截止已确认接待",
      _effectiveState: "ACCEPTED",
      _lot: {
        id: "lot_exp_10s_b",
        listingState: "PUBLISHED",
        available: 2,
        expiresAt: lotExpiryIso,
      },
    };

    // Before lot.expiresAt: both count as pending appointments
    expect(
      summarizeBuyerInquiryStats(
        [],
        [reqAptWithExpiringLot, accAptWithExpiringLot],
        baseMs,
      ),
    ).toEqual({
      pendingQuoteCount: 0,
      pendingAppointmentCount: 2,
      activeInquiries: 2,
    });

    const gateRef = { current: createKeyedActionGate() };
    gateRef.current.activate();
    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <BuyerInquiriesTab
          actionGateRef={gateRef}
          initialInquirySubTab="appointments"
          quotes={[]}
          appointments={[reqAptWithExpiringLot, accAptWithExpiringLot]}
          quoteNowMs={baseMs}
          quotesError={null}
          appointmentsError={null}
          onSyncQuoteNow={() => undefined}
          onReload={async () => undefined}
          onBackToMarket={() => undefined}
          onOpenProductById={() => undefined}
          onCheckoutWithQuote={() => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText("待商家确认")).toBeTruthy();
    expect(screen.getByText("已确认接待")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "取消预约" })).toHaveLength(2);

    // Advance clock past apt._lot.expiresAt (while requestedAt is still 59m50s in the future)
    const afterLotExpiredMs = baseMs + 11_000;
    const reqAfter = resolveBuyerAppointmentValidity(
      reqAptWithExpiringLot,
      afterLotExpiredMs,
    );
    const accAfter = resolveBuyerAppointmentValidity(
      accAptWithExpiringLot,
      afterLotExpiredMs,
    );
    expect(reqAfter).toMatchObject({
      effectiveState: "EXPIRED",
      invalidReason: "LOT_EXPIRED",
      countsAsPendingAppointment: false,
      canCancel: false,
      label: "批次已过期",
    });
    expect(accAfter).toMatchObject({
      effectiveState: "EXPIRED",
      invalidReason: "LOT_EXPIRED",
      countsAsPendingAppointment: false,
      canCancel: false,
      label: "看货已过时",
    });
    expect(
      summarizeBuyerInquiryStats(
        [],
        [reqAptWithExpiringLot, accAptWithExpiringLot],
        afterLotExpiredMs,
      ),
    ).toEqual({
      pendingQuoteCount: 0,
      pendingAppointmentCount: 0,
      activeInquiries: 0,
    });

    rerender(
      <QueryClientProvider client={queryClient}>
        <BuyerInquiriesTab
          actionGateRef={gateRef}
          initialInquirySubTab="appointments"
          quotes={[]}
          appointments={[reqAptWithExpiringLot, accAptWithExpiringLot]}
          quoteNowMs={afterLotExpiredMs}
          quotesError={null}
          appointmentsError={null}
          onSyncQuoteNow={() => undefined}
          onReload={async () => undefined}
          onBackToMarket={() => undefined}
          onOpenProductById={() => undefined}
          onCheckoutWithQuote={() => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText("批次已过期")).toBeTruthy();
    expect(screen.getByText("看货已过时")).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: "取消预约" })).toHaveLength(
      0,
    );

    // Dynamic _lot stock / listingState checks without _invalidReason
    expect(
      resolveBuyerAppointmentValidity(
        {
          ...reqAptWithExpiringLot,
          _lot: { listingState: "PUBLISHED", available: 0 },
        },
        baseMs,
      ),
    ).toMatchObject({
      effectiveState: "INVALIDATED",
      invalidReason: "OUT_OF_STOCK",
      countsAsPendingAppointment: false,
      canCancel: false,
      label: "批次已售罄",
    });
    expect(
      resolveBuyerAppointmentValidity(
        {
          ...reqAptWithExpiringLot,
          _lot: { listingState: "SUSPENDED", available: 3 },
        },
        baseMs,
      ),
    ).toMatchObject({
      effectiveState: "INVALIDATED",
      invalidReason: "LOT_UNAVAILABLE",
      countsAsPendingAppointment: false,
      canCancel: false,
      label: "批次已下架失效",
    });

    // Mini-program cross-end parity: pages/quotes/index.js flips appointment on _lot.expiresAt rollover
    const req = createRequire(import.meta.url);
    const uiPath = req.resolve("../../mini-program/utils/ui.js");
    const quotesPagePath = req.resolve(
      "../../mini-program/subpackages/service/pages/quotes/index.js",
    );
    const originalUiCache = req.cache[uiPath];
    delete req.cache[quotesPagePath];

    let capturedPageDef: Record<string, unknown> | null = null;
    const g = globalThis as Record<string, unknown>;
    const prevPage = g.Page;
    g.Page = (def: Record<string, unknown>) => {
      capturedPageDef = def;
    };

    vi.useFakeTimers({ shouldAdvanceTime: false });
    vi.setSystemTime(baseMs);

    req.cache[uiPath] = {
      id: uiPath,
      filename: uiPath,
      loaded: true,
      exports: {
        api: {
          session: () => ({ token: "tok_mp_631", userId: "usr_631" }),
          all: async (view: string) => {
            if (view === "appointments") {
              return [
                {
                  id: "apt_mp_lot_exp",
                  lotId: "lot_mp_exp_10s",
                  requestedAt: laterArrivalIso,
                  state: "REQUESTED",
                  _lotTitle: "小程序10秒批次截止预约",
                  _lot: {
                    expiresAt: lotExpiryIso,
                    listingState: "PUBLISHED",
                    available: 2,
                  },
                },
              ];
            }
            return [];
          },
          request: async () => null,
        },
        run: async (_ctx: unknown, fn: () => Promise<void>) => fn(),
        money: (cents: number) => (Number(cents || 0) / 100).toFixed(2),
        state: (s: string) => s,
        shortId: (id: string) => String(id).slice(-4),
        timeText: (iso: string) => iso || "",
        images: () => [],
        label: (_group: string, s: string) =>
          s === "REQUESTED" ? "待商家确认" : s,
        go: () => undefined,
      },
    } as NodeModule;

    try {
      req(quotesPagePath);
      const pageInstance = {
        ...capturedPageDef,
        data: { ...(capturedPageDef?.data as Record<string, unknown>) },
        setData(patch: Record<string, unknown>) {
          Object.assign(this.data, patch);
        },
      } as unknown as {
        data: { appointments: Array<Record<string, unknown>> };
        load: () => Promise<void>;
        clearExpiryTimer: () => void;
      };

      await pageInstance.load();
      expect(pageInstance.data.appointments[0].stateText).toBe("待商家确认");
      expect(pageInstance.data.appointments[0].canCancel).toBe(true);

      await vi.advanceTimersByTimeAsync(11_000);
      expect(pageInstance.data.appointments[0].stateText).toBe("批次已过期");
      expect(pageInstance.data.appointments[0].canCancel).toBe(false);
      pageInstance.clearExpiryTimer();
    } finally {
      if (prevPage === undefined) delete g.Page;
      else g.Page = prevPage;
      delete req.cache[quotesPagePath];
      if (originalUiCache) req.cache[uiPath] = originalUiCache;
      else delete req.cache[uiPath];
    }
  });

  it("mini-program cross-end parity: aftersales withdraw clears drafts, invoices deleteProfile resets active edit/selection, and order pickup code preserves displayed code while busy or under aftersales hold", async () => {
    const req = createRequire(import.meta.url);
    const uiPath = req.resolve("../../mini-program/utils/ui.js");
    const aftersalesPagePath = req.resolve(
      "../../mini-program/subpackages/service/pages/aftersales/index.js",
    );
    const invoicesPagePath = req.resolve(
      "../../mini-program/subpackages/service/pages/invoices/index.js",
    );
    const orderPagePath = req.resolve(
      "../../mini-program/subpackages/trade/pages/order/index.js",
    );
    const originalUiCache = req.cache[uiPath];
    const g = globalThis as Record<string, unknown>;
    const prevPage = g.Page;
    const prevWx = g.wx;

    let capturedDef: Record<string, unknown> | null = null;
    g.Page = (def: Record<string, unknown>) => {
      capturedDef = def;
    };
    g.wx = {
      showModal: ({ success }: { success: (r: { confirm: boolean }) => void }) =>
        success({ confirm: true }),
      showToast: () => undefined,
      chooseInvoiceTitle: undefined,
    };

    const commands: Array<{ name: string; body: unknown }> = [];
    let pickupRequests = 0;

    req.cache[uiPath] = {
      id: uiPath,
      filename: uiPath,
      loaded: true,
      exports: {
        api: {
          session: () => ({ token: "tok_mp_parity", userId: "usr_mp" }),
          requireLogin: () => true,
          command: async (name: string, body: unknown) => {
            commands.push({ name, body });
            return { ok: true };
          },
          all: async () => [],
          request: async (url: string) => {
            if (url.startsWith("/api/pickup-code/")) {
              pickupRequests += 1;
              return { code: "88990011" };
            }
            return {};
          },
        },
        run: async (
          ctx: { data: { busy?: boolean }; setData: (p: Record<string, unknown>) => void },
          fn: () => Promise<void>,
        ) => {
          if (ctx.data.busy) return;
          ctx.setData({ busy: true });
          try {
            await fn();
          } finally {
            ctx.setData({ busy: false });
          }
        },
        form: () => ({}),
        money: (cents: number) => (Number(cents || 0) / 100).toFixed(2),
        state: (s: string) => s,
        shortId: (id: string) => String(id).slice(-4),
        timeText: (iso: string) => iso || "",
        images: () => [],
        label: (_g: string, s: string) => s,
        go: () => undefined,
        copyText: () => undefined,
        prefetchOrderMedia: async () => ({}),
        fallbackOrderThumb: () => undefined,
      },
    } as NodeModule;

    try {
      // 1) aftersales withdraw clears unsaved dispute/return drafts
      delete req.cache[aftersalesPagePath];
      req(aftersalesPagePath);
      const afPage = {
        ...capturedDef,
        data: {
          ...(capturedDef?.data as Record<string, unknown>),
          id: "af_mp_01",
          reason: "争议草稿残留",
          carrier: "顺丰速运",
          trackingNo: "SF123456789",
        },
        load: async () => undefined,
        setData(patch: Record<string, unknown>) {
          Object.assign(this.data, patch);
        },
      } as unknown as {
        data: Record<string, unknown>;
        withdraw: () => Promise<void>;
      };
      await afPage.withdraw();
      expect(commands).toContainEqual({
        name: "aftersales.withdraw",
        body: { afterSalesId: "af_mp_01" },
      });
      expect(afPage.data.reason).toBe("");
      expect(afPage.data.carrier).toBe("");
      expect(afPage.data.trackingNo).toBe("");

      // 2) invoices deleteProfile resets editingId/formOpen & selectedProfileId when matching deleted profile
      delete req.cache[invoicesPagePath];
      req(invoicesPagePath);
      const invPage = {
        ...capturedDef,
        data: {
          ...(capturedDef?.data as Record<string, unknown>),
          formOpen: true,
          editingId: "prof_del_1",
          selectedProfileId: "prof_del_1",
        },
        load: async () => undefined,
        setData(patch: Record<string, unknown>) {
          Object.assign(this.data, patch);
        },
      } as unknown as {
        data: Record<string, unknown>;
        deleteProfile: (e: { currentTarget: { dataset: { id: string } } }) => Promise<void>;
      };
      await invPage.deleteProfile({
        currentTarget: { dataset: { id: "prof_del_1" } },
      });
      expect(invPage.data.formOpen).toBe(false);
      expect(invPage.data.editingId).toBe("");
      expect(invPage.data.selectedProfileId).toBe("__INLINE__");

      // 3) order code() does not wipe displayed pickup code while busy or under afterSalesHold
      delete req.cache[orderPagePath];
      req(orderPagePath);
      const ordPage = {
        ...capturedDef,
        data: {
          ...(capturedDef?.data as Record<string, unknown>),
          busy: true,
          pickup: "66778899",
          order: { id: "ord_mp_1", hasAfterSalesHold: false },
          shipments: [
            {
              id: "shp_mp_1",
              shortNo: "#mp_1",
              method: "PICKUP",
              state: "READY",
              pickupQty: 2,
              pickupExpired: false,
            },
          ],
        },
        setData(patch: Record<string, unknown>) {
          Object.assign(this.data, patch);
        },
      } as unknown as {
        data: Record<string, unknown>;
        code: (e: { currentTarget: { dataset: { id: string } } }) => Promise<void>;
      };

      await ordPage.code({ currentTarget: { dataset: { id: "shp_mp_1" } } });
      expect(ordPage.data.pickup).toBe("66778899");
      expect(pickupRequests).toBe(0);

      ordPage.data.busy = false;
      ordPage.data.order = { id: "ord_mp_1", hasAfterSalesHold: true };
      await ordPage.code({ currentTarget: { dataset: { id: "shp_mp_1" } } });
      expect(ordPage.data.pickup).toBe("66778899");
      expect(pickupRequests).toBe(0);
    } finally {
      if (prevPage === undefined) delete g.Page;
      else g.Page = prevPage;
      if (prevWx === undefined) delete g.wx;
      else g.wx = prevWx;
      delete req.cache[aftersalesPagePath];
      delete req.cache[invoicesPagePath];
      delete req.cache[orderPagePath];
      if (originalUiCache) req.cache[uiPath] = originalUiCache;
      else delete req.cache[uiPath];
    }
  });
});
