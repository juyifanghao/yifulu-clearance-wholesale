import { type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { resolveAccessContext } from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { PlatformFinancePage } from "../src/pages/PlatformFinancePage";
import { ReconcileStatementModal } from "../src/pages/finance/reconciliation/ReconcileStatementModal";
import { useOrdersDetailActions } from "../src/pages/management/orders/useOrdersDetailActions";
import { collectPendingOrderMediaTasks } from "../src/pages/management/orders/ordersPageModel";
import { StorefrontApp } from "../src/pages/storefront/StorefrontApp";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type { CatalogDetail } from "../src/pages/storefront/storefrontTypes";
import { useFinanceVouchersQuery } from "../src/queries/financeQueries";
import { queryKeys } from "../src/queries/queryKeys";
import { api } from "../src/services/api";
import { httpClient } from "../src/services/httpClient";
import type { HealthStatus, LiveUser, Order } from "../src/types";

function makeCatalogDetail(id: string): CatalogDetail {
  return {
    id,
    spuId: "spu_perf_1",
    skuCode: `SKU-${id}`,
    merchantId: "mer_perf_1",
    merchantName: "易富路自营仓",
    sellerType: "SELF_OPERATED",
    scene: "WHOLESALE",
    category: "PACKAGING",
    title: `测试封箱胶带 ${id}`,
    description: "测试商品详情描述",
    priceCents: 1200,
    minOrderQty: 1,
    purchaseStep: 1,
    available: 100,
    availability: "AVAILABLE",
    unit: "箱",
    tiers: [{ threshold: 1, unitPriceCents: 1200 }],
    imageIds: [],
    deliveryMethods: ["EXPRESS"],
    specs: { 颜色: id === "lst_a" ? "透明" : "米黄" },
    siblingSkus: [
      {
        listingId: "lst_a",
        skuCode: "SKU-lst_a",
        specs: { 颜色: "透明" },
        available: 100,
        availability: "AVAILABLE",
        priceCents: 1200,
        minOrderQty: 1,
        purchaseStep: 1,
        tiers: [{ threshold: 1, unitPriceCents: 1200 }],
      },
      {
        listingId: "lst_b",
        skuCode: "SKU-lst_b",
        specs: { 颜色: "米黄" },
        available: 80,
        availability: "AVAILABLE",
        priceCents: 1300,
        minOrderQty: 1,
        purchaseStep: 1,
        tiers: [{ threshold: 1, unitPriceCents: 1300 }],
      },
    ],
  };
}

function makeOrder(id: string, evidenceId: string): Order {
  return {
    id,
    merchant: "测试商家",
    buyer: "测试买家",
    mode: "wholesale",
    item: "测试商品",
    amount: 100,
    delivery: "快递",
    status: "待发货",
    createdAt: "2026-12-31 10:00:00",
    evidenceId,
    lines: [
      {
        id: `line_${id}`,
        listingId: "lst_1",
        stockId: "stk_1",
        title: "测试商品",
        quantity: 1,
        amount: 100,
        evidenceId,
      },
    ],
  };
}

const FINANCE_USER: LiveUser = {
  id: "usr_fin_perf",
  login: "finance_perf",
  roles: ["PLATFORM_FINANCE"],
  permissions: [
    "platform.payment.verify",
    "platform.reconciliation.read",
    "platform.order.read",
  ],
  merchantIds: [],
} as LiveUser;

const FINANCE_ACCESS = resolveAccessContext({
  sessionChecking: false,
  workspace: "platform",
  liveUser: FINANCE_USER,
  currentMerchant: null,
});

const FINANCE_HEALTH: HealthStatus = {
  status: "ok",
  liveMode: false,
  wechatPayments: true,
  wechatPaySimulator: true,
  bankDualCheckThresholdCents: 500000,
} as HealthStatus;

beforeEach(() => {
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
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

describe("Wave 1 / PR-C1: admin-web performance polish", () => {
  it("useFinanceVouchersQuery merges SUBMITTED & PRE_VERIFIED only when unfiltered scan hits maxPages", async () => {
    const qc = createAppQueryClient();
    let allPages = 0;
    const calledStates: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input.toString(),
        "http://localhost",
      );
      const state = url.searchParams.get("state");
      if (!state) {
        allPages += 1;
        return Response.json({
          data: {
            items: [{ id: `v_all_${allPages}`, paymentId: `p_${allPages}`, state: "VERIFIED" }],
            nextCursor: `cur_${allPages + 1}`,
          },
        });
      }
      calledStates.push(state);
      if (state === "SUBMITTED") {
        return Response.json({
          data: {
            items: [{ id: "v_sub_tail", paymentId: "p_sub", state: "SUBMITTED" }],
            nextCursor: null,
          },
        });
      }
      if (state === "PRE_VERIFIED") {
        return Response.json({
          data: {
            items: [{ id: "v_pre_tail", paymentId: "p_pre", state: "PRE_VERIFIED" }],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () => useFinanceVouchersQuery("usr_fin_perf", true),
      { wrapper },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(allPages).toBe(50);
    expect(calledStates.sort()).toEqual(["PRE_VERIFIED", "SUBMITTED"]);
    expect(result.current.data?.some((v) => v.id === "v_sub_tail")).toBe(true);
    expect(result.current.data?.some((v) => v.id === "v_pre_tail")).toBe(true);
  });

  it("skips duplicate GET /api/catalog/:id on cold deep-link and aborts stale sibling request", async () => {
    window.location.hash = "#market/product/lst_a";
    const qc = createAppQueryClient();
    const calls: Array<{ id: string; signal?: AbortSignal }> = [];
    let abortObserved = false;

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
        return Response.json([{ code: "PACKAGING", name: "包装耗材", enabled: true }]);
      }
      if (url.includes("/api/shops/mer_perf_1")) {
        return Response.json({
          merchantId: "mer_perf_1",
          shopName: "易富路自营仓",
          sellerType: "SELF_OPERATED",
        });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    vi.spyOn(storefrontApi, "loadCatalogDetail").mockImplementation(
      async (id, signal) => {
        calls.push({ id, signal });
        if (id === "lst_a") return makeCatalogDetail("lst_a");
        if (id === "lst_b") {
          return await new Promise<CatalogDetail>((resolve, reject) => {
            signal?.addEventListener("abort", () => {
              abortObserved = true;
              reject(new DOMException("Aborted", "AbortError"));
            });
            setTimeout(() => resolve(makeCatalogDetail("lst_b")), 50);
          });
        }
        return makeCatalogDetail(id);
      },
    );

    const { unmount } = render(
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

    const siblingBtn = await screen.findByRole("button", { name: /^米黄/ });
    // Cold deep-link fetched lst_a exactly ONCE (no duplicate fetch inside ProductDetailModal)
    expect(calls.filter((c) => c.id === "lst_a")).toHaveLength(1);

    fireEvent.click(siblingBtn);
    await waitFor(() => {
      expect(calls.some((c) => c.id === "lst_b")).toBe(true);
    });
    const siblingCall = calls.find((c) => c.id === "lst_b");
    expect(siblingCall?.signal).toBeInstanceOf(AbortSignal);

    unmount();
    expect(abortObserved).toBe(true);
  });

  it("useOrdersDetailActions does not loop on failed media and checks getCachedOrderMediaUrl for detail lines", async () => {
    const order = makeOrder("ord_media_1", "ev_fail_1");
    const cachedTasks = collectPendingOrderMediaTasks({
      visible: [order],
      detailOrder: order,
      products: [],
      lazyMediaUrls: {},
      getCachedOrderMediaUrl: (orderId, evidenceId) =>
        orderId === "ord_media_1" && evidenceId === "ev_fail_1"
          ? "blob:cached-1"
          : undefined,
    });
    expect(cachedTasks).toEqual([]);

    const fetchSpy = vi
      .spyOn(api, "fetchOrderMediaObjectUrl")
      .mockRejectedValue(new Error("404 media"));
    vi.spyOn(api, "getCachedOrderMediaUrl").mockReturnValue(undefined);

    const qc = createAppQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
    const { rerender } = renderHook(
      ({ visible }) =>
        useOrdersDetailActions({
          visible,
          products: [],
          liveUserId: "usr_ops_1",
        }),
      {
        wrapper,
        initialProps: { visible: [order] },
      },
    );

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
    // Re-render with a new array reference for the same order -> must NOT retry failed key
    rerender({ visible: [{ ...order }] });
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("PlatformFinancePage auto-loads refunds on default payments tab for #738 late-refunded exception", async () => {
    const qc = createAppQueryClient();
    let refundsFetches = 0;

    vi.spyOn(api, "health").mockResolvedValue(FINANCE_HEALTH);
    vi.spyOn(httpClient, "request").mockImplementation(async (path) => {
      if (path.includes("/api/resources/finance/overview")) {
        return {
          totalPaidCents: 10000,
          refundedCents: 10000,
          pendingPayments: 0,
          pendingRefunds: 0,
          reconciliationMismatches: 0,
          pendingInvoices: 0,
        } as never;
      }
      if (path.includes("/api/resources/orders/ord_late_738")) {
        return { id: "ord_late_738", state: "CANCELLED" } as never;
      }
      return { items: [], nextCursor: null } as never;
    });
    vi.spyOn(httpClient, "queryPage").mockImplementation(async ({ view }) => {
      if (view === "payments") {
        return {
          items: [
            {
              id: "pay_late_738",
              orderId: "ord_late_738",
              ownerId: "usr_buyer_738",
              merchantId: "mer_self",
              channel: "WECHAT",
              amountCents: 10000,
              refundedCents: 10000,
              state: "SUCCEEDED",
              createdAt: "2026-12-30T10:00:00Z",
            },
          ],
          nextCursor: null,
        } as never;
      }
      if (view === "refunds") {
        refundsFetches += 1;
        return {
          items: [
            {
              id: "late_ref_738",
              version: 1,
              orderId: "ord_late_738",
              paymentId: "pay_late_738",
              ownerId: "usr_buyer_738",
              merchantId: "mer_self",
              amountCents: 10000,
              state: "SUCCEEDED",
            },
          ],
          nextCursor: null,
        } as never;
      }
      return { items: [], nextCursor: null } as never;
    });

    render(
      <QueryClientProvider client={qc}>
        <ConsoleThemeProvider surface="platform">
          <PlatformFinancePage
            merchants={[]}
            access={FINANCE_ACCESS}
            liveUserId={FINANCE_USER.id}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(refundsFetches).toBe(1);
      expect(screen.getByText("异常已退回")).toBeTruthy();
    });
  });

  it("PlatformFinancePage loads refunds when jumping straight to invoices tab and enforces activeRefundOrderIds hold", async () => {
    const qc = createAppQueryClient();
    let refundsFetches = 0;

    vi.spyOn(api, "health").mockResolvedValue(FINANCE_HEALTH);
    vi.spyOn(httpClient, "request").mockImplementation(async (path) => {
      if (path.includes("/api/resources/finance/overview")) {
        return {
          totalPaidCents: 50000,
          refundedCents: 0,
          pendingPayments: 0,
          pendingRefunds: 0,
          reconciliationMismatches: 0,
          pendingInvoices: 1,
        } as never;
      }
      return { items: [], nextCursor: null } as never;
    });
    vi.spyOn(httpClient, "queryPage").mockImplementation(async ({ view }) => {
      if (view === "payments") {
        return {
          items: [
            {
              id: "pay_clean_1",
              orderId: "ord_inv_hold_1",
              ownerId: "usr_buyer_1",
              merchantId: "mer_self",
              channel: "BANK",
              amountCents: 50000,
              refundedCents: 0,
              state: "SUCCEEDED",
              createdAt: "2026-12-30T10:00:00Z",
            },
          ],
          nextCursor: null,
        } as never;
      }
      if (view === "invoices") {
        return {
          items: [
            {
              id: "inv_hold_1",
              version: 1,
              orderId: "ord_inv_hold_1",
              ownerId: "usr_buyer_1",
              merchantId: "mer_self",
              sellerType: "SELF_OPERATED",
              buyerKind: "ENTERPRISE",
              invoiceType: "VAT_SPECIAL",
              title: "测试采购有限公司",
              taxId: "91440101MA59XXXXXX",
              email: "fin@example.com",
              amountCents: 50000,
              state: "REQUESTED",
            },
          ],
          nextCursor: null,
        } as never;
      }
      if (view === "refunds") {
        refundsFetches += 1;
        return {
          items: [
            {
              id: "ref_active_1",
              version: 1,
              orderId: "ord_inv_hold_1",
              paymentId: "pay_clean_1",
              afterSalesId: "as_hold_1",
              ownerId: "usr_buyer_1",
              merchantId: "mer_self",
              amountCents: 50000,
              state: "REQUESTED",
            },
          ],
          nextCursor: null,
        } as never;
      }
      return { items: [], nextCursor: null } as never;
    });

    render(
      <QueryClientProvider client={qc}>
        <ConsoleThemeProvider surface="platform">
          <PlatformFinancePage
            merchants={[]}
            access={FINANCE_ACCESS}
            liveUserId={FINANCE_USER.id}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "收款核验 (1)" })).toBeTruthy();
    });
    expect(refundsFetches).toBe(0);

    fireEvent.click(screen.getByRole("tab", { name: /自营开票/ }));

    await waitFor(() => {
      expect(refundsFetches).toBe(1);
      expect(screen.getByText("退款处理中，暂不可开票")).toBeTruthy();
    });
    const issueBtn = screen.getByRole("button", { name: "上传开票" });
    expect((issueBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it("ReconcileStatementModal disables prefill button while refundsLoading is true", () => {
    const qc = createAppQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ConsoleThemeProvider surface="platform">
          <ReconcileStatementModal
            userId={FINANCE_USER.id}
            knownMerchantIds={["mer_self"]}
            merchantNames={new Map([["mer_self", "自营仓"]])}
            payments={[]}
            refunds={[]}
            refundsLoading
            onClose={vi.fn()}
            onCompleted={vi.fn()}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const prefillBtn = screen.getByRole("button", { name: /退款流水加载中/ });
    expect((prefillBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it("syncs background-refreshed stock and price on cold deep-link revisit without overwriting edited qty", async () => {
    window.location.hash = "#market/product/lst_revisit";
    const qc = createAppQueryClient();

    const staleDetail: CatalogDetail = {
      ...makeCatalogDetail("lst_revisit"),
      title: "重访测试商品",
      priceCents: 1200,
      available: 100,
      tiers: [{ threshold: 1, unitPriceCents: 1200 }],
      siblingSkus: [],
    };
    const freshDetail: CatalogDetail = {
      ...staleDetail,
      priceCents: 980,
      available: 42,
      tiers: [{ threshold: 1, unitPriceCents: 980 }],
    };

    qc.setQueryData(
      queryKeys.buyer.resource(null, "catalog-detail", {
        listingId: "lst_revisit",
      }),
      staleDetail,
      { updatedAt: 1_000 },
    );

    let resolveRefetch!: (value: CatalogDetail) => void;
    const deferredRefetch = new Promise<CatalogDetail>((resolve) => {
      resolveRefetch = resolve;
    });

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
        return Response.json([{ code: "PACKAGING", name: "包装耗材", enabled: true }]);
      }
      if (url.includes("/api/shops/mer_perf_1")) {
        return Response.json({
          merchantId: "mer_perf_1",
          shopName: "易富路自营仓",
          sellerType: "SELF_OPERATED",
        });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    const loadSpy = vi
      .spyOn(storefrontApi, "loadCatalogDetail")
      .mockImplementation(() => deferredRefetch);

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

    const qtyInput = (await screen.findByLabelText("采购数量")) as HTMLInputElement;
    expect(screen.getByText(/可售\s*100/)).toBeTruthy();

    fireEvent.change(qtyInput, { target: { value: "15" } });
    expect(qtyInput.value).toBe("15");

    await act(async () => {
      resolveRefetch(freshDetail);
      await deferredRefetch;
    });

    await waitFor(() => {
      expect(screen.getByText(/可售\s*42/)).toBeTruthy();
      expect(screen.getAllByText(/9\.80/).length).toBeGreaterThan(0);
    });
    expect(qtyInput.value).toBe("15");
    expect(loadSpy).toHaveBeenCalledTimes(1);
  });

  it("closes open bid drawer when revisit background refresh marks clearance item sold out", async () => {
    window.location.hash = "#market/product/lst_clr_revisit?action=bid";
    const qc = createAppQueryClient();

    const staleClearance: CatalogDetail = {
      ...makeCatalogDetail("lst_clr_revisit"),
      scene: "CLEARANCE",
      negotiable: true,
      available: 5,
      siblingSkus: [],
    };
    const soldOutClearance: CatalogDetail = {
      ...staleClearance,
      available: 0,
      availability: "SOLD_OUT",
    };

    qc.setQueryData(
      queryKeys.buyer.resource(null, "catalog-detail", {
        listingId: "lst_clr_revisit",
      }),
      staleClearance,
      { updatedAt: 1_000 },
    );

    let resolveRefetch!: (value: CatalogDetail) => void;
    const deferredRefetch = new Promise<CatalogDetail>((resolve) => {
      resolveRefetch = resolve;
    });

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
        return Response.json([{ code: "PACKAGING", name: "包装耗材", enabled: true }]);
      }
      if (url.includes("/api/shops/mer_perf_1")) {
        return Response.json({
          merchantId: "mer_perf_1",
          shopName: "易富路自营仓",
          sellerType: "SELF_OPERATED",
        });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    vi.spyOn(storefrontApi, "loadCatalogDetail").mockImplementation(
      () => deferredRefetch,
    );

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

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "提交议价申请" })).toBeTruthy();
    });

    await act(async () => {
      resolveRefetch(soldOutClearance);
      await deferredRefetch;
    });

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "提交议价申请" })).toBeNull();
    });
  });

  it("useOrdersDetailActions clears failedKeysRef for current order prefix on handleRefreshDetailOrder", async () => {
    const order = makeOrder("ord_media_retry", "ev_retry_1");
    const fetchMediaSpy = vi
      .spyOn(api, "fetchOrderMediaObjectUrl")
      .mockRejectedValueOnce(new Error("transient 502"))
      .mockResolvedValueOnce("blob:recovered-1");
    vi.spyOn(api, "getCachedOrderMediaUrl").mockReturnValue(undefined);
    vi.spyOn(httpClient, "request").mockResolvedValue({
      id: "ord_media_retry",
      merchantId: "mer_1",
      ownerId: "usr_b_1",
      scene: "WHOLESALE",
      state: "PAID",
      deliveryMethod: "EXPRESS",
      totalAmountCents: 10000,
      createdAt: "2026-12-31T10:00:00Z",
      lines: [
        {
          id: "line_ord_media_retry",
          listingId: "lst_1",
          stockId: "stk_1",
          title: "测试商品",
          quantity: 1,
          amountCents: 10000,
          evidenceId: "ev_retry_1",
        },
      ],
    } as never);

    const qc = createAppQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () =>
        useOrdersDetailActions({
          visible: [order],
          products: [],
          liveUserId: "usr_ops_1",
        }),
      { wrapper },
    );

    await waitFor(() => {
      expect(fetchMediaSpy).toHaveBeenCalledTimes(1);
    });

    act(() => {
      result.current.setDetailOrder(order);
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMediaSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.handleRefreshDetailOrder();
    });

    await waitFor(() => {
      expect(fetchMediaSpy).toHaveBeenCalledTimes(2);
    });
  });
});
