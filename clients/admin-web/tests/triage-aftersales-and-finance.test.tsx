import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import {
  MERCHANT_PERMISSION_CODES,
  resolveAccessContext,
} from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { PlatformFinancePage } from "../src/pages/PlatformFinancePage";
import { AfterSalesArbitrationForm } from "../src/pages/management/aftersales/AfterSalesArbitrationForm";
import { MerchantAfterSalesPage } from "../src/pages/merchant/MerchantAfterSalesPage";
import { AfterSalesActionForms } from "../src/pages/merchant/after-sales/AfterSalesActionForms";
import { AfterSalesCaseDrawer } from "../src/pages/merchant/after-sales/AfterSalesCaseDrawer";
import { resolveInspectSubmission } from "../src/pages/merchant/after-sales/afterSalesModel";
import {
  useFinanceRemoteOrderStatesQuery,
  useFinanceVouchersQuery,
} from "../src/queries/financeQueries";
import {
  isPartialRefundRequestError,
  merchantOpsQueryKeys,
  useInspectMerchantReturnMutation,
  useReviewMerchantAfterSalesMutation,
  type MerchantAfterSalesDetail,
} from "../src/queries/merchantOpsQueries";
import { queryKeys } from "../src/queries/queryKeys";
import type { LiveUser, Merchant } from "../src/types";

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

function createDeferred<T>() {
  let resolvePromise: (value: T | PromiseLike<T>) => void = () => undefined;
  let rejectPromise: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const merchantRecord = {
  id: "mer_triage_01",
  name: "钱塘工品厂",
  state: "ACTIVE",
  role: "OWNER",
  permissions: [...MERCHANT_PERMISSION_CODES],
};

const merchantOwnerUser: LiveUser = {
  id: "usr_mer_triage_01",
  login: "merchant_owner",
  roles: ["SELLER"],
  permissions: [...MERCHANT_PERMISSION_CODES],
  merchants: [merchantRecord],
  suppliers: [],
};

const merchantAccess = resolveAccessContext({
  sessionChecking: false,
  workspace: "merchant",
  liveUser: merchantOwnerUser,
  currentMerchant: merchantRecord,
});

const financeAdminUser: LiveUser = {
  id: "usr_fin_triage_01",
  login: "finance_admin",
  roles: ["PLATFORM_FINANCE"],
  permissions: [
    "platform.payment.verify",
    "platform.reconciliation.read",
    "platform.order.read",
  ],
  merchants: [],
  suppliers: [],
};

const financeAccess = resolveAccessContext({
  sessionChecking: false,
  workspace: "platform",
  liveUser: financeAdminUser,
  currentMerchant: null,
});

function buildAfterSalesDetail(
  overrides: Partial<MerchantAfterSalesDetail> = {},
): MerchantAfterSalesDetail {
  return {
    id: "as_triage_01",
    version: 1,
    ownerId: "usr_buyer_01",
    merchantId: "mer_triage_01",
    orderId: "ord_triage_01",
    type: "REFUND_ONLY",
    resolutionMode: "NEGOTIATED_COMPENSATION",
    state: "APPLIED",
    reason: "外观轻微划痕协商折价",
    evidenceIds: [],
    lineQuantities: { line_1: 2 },
    lineCents: { line_1: 18000 },
    lineTitles: {
      line_1: "304不锈钢工业级重型铰链加厚防锈长款测试商品标题",
    },
    freightCents: 0,
    totalRefundCents: 18000,
    orderTotalCents: 36000,
    orderLinesSummary: "304不锈钢工业级重型铰链 × 2",
    buyerDisplay: "张采购",
    returnCarrier: "",
    returnTracking: "",
    refundId: "",
    createdAt: "2026-12-10T03:00:00Z",
    timeline: [],
    ...overrides,
  };
}

describe("#710: Compound after-sales review/inspect + refund partial failure recovery", () => {
  it("invalidates all 4 merchant query prefixes and throws contextual partial error when step 2 refund.request fails after review or inspect", async () => {
    const queryClient = createAppQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (
        url.endsWith("/api/commands/aftersales.review") ||
        url.endsWith("/api/commands/aftersales.inspect")
      ) {
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: { id: "as_partial_01", state: "APPROVED", version: 2 },
        });
      }
      if (url.endsWith("/api/commands/refund.request")) {
        return Response.json(
          { error: { code: "INTERNAL_ERROR", message: "退款通道服务暂时不可用" } },
          { status: 500 },
        );
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result: reviewHook } = renderHook(
      () => useReviewMerchantAfterSalesMutation("usr_mer_triage_01", "mer_triage_01"),
      { wrapper },
    );

    let reviewError: unknown = null;
    try {
      await reviewHook.current.submitAsync({
        afterSalesId: "as_partial_01",
        approve: true,
        reason: "同意退款",
        alsoRequestRefund: true,
      });
    } catch (err) {
      reviewError = err;
    }

    expect(isPartialRefundRequestError(reviewError)).toBe(true);
    if (isPartialRefundRequestError(reviewError)) {
      expect(reviewError.partialRefundRequestFailed).toBe(true);
      expect(reviewError.step1Action).toBe("review");
      expect(reviewError.message).toContain(
        "审核已通过，但发起退款失败，请点击下方「立即发起退款」重试",
      );
    }

    const expectedKeys = [
      merchantOpsQueryKeys.afterSalesCasesPrefix("usr_mer_triage_01", "mer_triage_01"),
      queryKeys.merchant.resourcePrefix("usr_mer_triage_01", "mer_triage_01", "afterSales"),
      queryKeys.merchant.resourcePrefix("usr_mer_triage_01", "mer_triage_01", "orders"),
      queryKeys.merchant.resourcePrefix("usr_mer_triage_01", "mer_triage_01", "dashboard"),
    ];
    for (const key of expectedKeys) {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: key });
    }

    invalidateSpy.mockClear();

    const { result: inspectHook } = renderHook(
      () => useInspectMerchantReturnMutation("usr_mer_triage_01", "mer_triage_01"),
      { wrapper },
    );

    let inspectError: unknown = null;
    try {
      await inspectHook.current.submitAsync({
        afterSalesId: "as_partial_01",
        approved: true,
        note: "拆箱验货无误",
        alsoRequestRefund: true,
      });
    } catch (err) {
      inspectError = err;
    }

    expect(isPartialRefundRequestError(inspectError)).toBe(true);
    if (isPartialRefundRequestError(inspectError)) {
      expect(inspectError.partialRefundRequestFailed).toBe(true);
      expect(inspectError.step1Action).toBe("inspect");
      expect(inspectError.message).toContain(
        "验货已通过，但发起退款失败，请点击下方「立即发起退款」重试",
      );
    }
    for (const key of expectedKeys) {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: key });
    }
  });

  it("refreshes MerchantAfterSalesPage drawer into APPROVED state with single-step refund button and error alert when step 2 fails", async () => {
    let caseState: "APPLIED" | "APPROVED" | "REFUNDING" = "APPLIED";
    let caseVersion = 1;
    let refundFailOnce = true;
    const commandsCalled: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("/api/shops/mer_triage_01")) {
        return Response.json({ data: { merchantId: "mer_triage_01", shopName: "钱塘工品厂" } });
      }

      if (url.includes("view=aftersales")) {
        return Response.json({
          data: {
            items: [
              {
                id: "as_recover_01",
                version: caseVersion,
                ownerId: "usr_buyer_01",
                merchantId: "mer_triage_01",
                orderId: "ord_recover_01",
                type: "REFUND_ONLY",
                allocation: {
                  quantities: { l1: 1 },
                  cents: { l1: 12000 },
                  freightCents: 0,
                },
                reason: "部分配件缺失申请退款",
                evidenceIds: [],
                state: caseState,
                createdAt: "2026-12-10T02:00:00Z",
                timeline: [],
                _order: {
                  totalCents: 24000,
                  delivery: { receiver: "陈采购", phone: "13800001111" },
                  lines: [{ lineId: "l1", title: "工业气动接头", quantity: 2 }],
                },
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.endsWith("/api/commands/aftersales.review")) {
        commandsCalled.push("aftersales.review");
        caseState = "APPROVED";
        caseVersion = 2;
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: { id: "as_recover_01", state: "APPROVED", version: 2 },
        });
      }

      if (url.endsWith("/api/commands/refund.request")) {
        commandsCalled.push("refund.request");
        if (refundFailOnce) {
          refundFailOnce = false;
          return Response.json(
            { error: { code: "INTERNAL_ERROR", message: "银行网关超时" } },
            { status: 500 },
          );
        }
        caseState = "REFUNDING";
        caseVersion = 3;
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: { id: "ref_recover_01", state: "REQUESTED" },
        });
      }

      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    const notifySpy = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <MerchantAfterSalesPage
            liveUserId={merchantOwnerUser.id}
            merchantId="mer_triage_01"
            merchantState="ACTIVE"
            access={merchantAccess}
            onNotify={notifySpy}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("部分配件缺失申请退款")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "处理售后" }));
    fireEvent.click(await screen.findByRole("button", { name: "同意并立即退款" }));

    // Drawer refreshes to APPROVED showing single-step refund retry button AND contextual error alert
    const retryRefundBtn = await screen.findByRole("button", {
      name: "立即发起退款",
    });
    expect(retryRefundBtn).toBeTruthy();
    expect(
      screen.getByText(/审核已通过，但发起退款失败，请点击下方「立即发起退款」重试/),
    ).toBeTruthy();
    expect(commandsCalled).toEqual(["aftersales.review", "refund.request"]);

    // Retrying calls ONLY refund.request (not aftersales.review again)
    fireEvent.click(retryRefundBtn);
    await waitFor(() => {
      expect(commandsCalled).toEqual([
        "aftersales.review",
        "refund.request",
        "refund.request",
      ]);
    });
  });
});

describe("#711 & #725: Explicit inline width on AntD v6 <Input prefix='¥'>", () => {
  it("sets explicit inline width: 160px on AfterSalesActionForms counter-offer input and preserves flex-1 title container", () => {
    const detail = buildAfterSalesDetail();
    const { container } = render(
      <ConsoleThemeProvider surface="merchant">
        <AfterSalesActionForms
          detail={detail}
          canReview
          canRefundRequest
          reviewNote=""
          inspectNote=""
          counterAmountsYuan={{ line_1: "120.00" }}
          busyAction={null}
          onReviewNoteChange={vi.fn()}
          onInspectNoteChange={vi.fn()}
          onCounterLineAmountYuanChange={vi.fn()}
          onClearError={vi.fn()}
          onReview={vi.fn()}
          onCounterOffer={vi.fn()}
          onInspect={vi.fn()}
          onRefundRequest={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    const input = screen.getByLabelText(/协商还价金额/);
    const affixWrapper = input.closest(".ant-input-affix-wrapper") as HTMLElement | null;
    expect(affixWrapper).not.toBeNull();
    expect(affixWrapper?.style.width).toBe("160px");
    expect(affixWrapper?.className).toContain("shrink-0");
    expect(affixWrapper?.className).not.toContain("w-40");

    const titleEl = screen.getByText(
      detail.lineTitles?.line_1 ?? "304不锈钢工业级重型铰链加厚防锈长款测试商品标题",
    );
    expect(titleEl.parentElement?.className).toContain("min-w-0");
    expect(titleEl.parentElement?.className).toContain("flex-1");
    expect(container.querySelector(".ant-input-affix-wrapper")).toBe(affixWrapper);
  });

  it("sets explicit inline width: 160px on AfterSalesArbitrationForm amount input and preserves flex-1 title container", () => {
    render(
      <ConsoleThemeProvider surface="platform">
        <AfterSalesArbitrationForm
          isSelfArbitration={false}
          canDecide
          caseBusy={false}
          decidingReturnedGoods={false}
          isAmountBased
          requestedLineCents={{ line_1: 18000 }}
          lineTitles={{ line_1: "仲裁商品行工业级不锈钢法兰" }}
          arbitratedAmountsYuan={{ line_1: "150.00" }}
          decisionApprove
          returnDisposition="ACCEPT_RETURN"
          decisionReason=""
          onSelectApprove={vi.fn()}
          onReturnDispositionChange={vi.fn()}
          onArbitratedLineAmountYuanChange={vi.fn()}
          onReasonChange={vi.fn()}
          onSubmit={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    const input = screen.getByLabelText(/仲裁核定金额/);
    const affixWrapper = input.closest(".ant-input-affix-wrapper") as HTMLElement | null;
    expect(affixWrapper).not.toBeNull();
    expect(affixWrapper?.style.width).toBe("160px");
    expect(affixWrapper?.className).toContain("shrink-0");
    expect(affixWrapper?.className).not.toContain("w-40");

    const titleEl = screen.getByText("仲裁商品行工业级不锈钢法兰");
    expect(titleEl.parentElement?.className).toContain("min-w-0");
    expect(titleEl.parentElement?.className).toContain("flex-1");
  });
});

describe("#712: Split inspection accept vs reject loading spinner", () => {
  it("resolves distinct busyKey values for accept, reject, and acceptAndRefund", () => {
    const acceptRes = resolveInspectSubmission({
      canReview: true,
      inspectNote: "验收完好",
      decision: "accept",
    });
    const rejectRes = resolveInspectSubmission({
      canReview: true,
      inspectNote: "退回货物严重损坏",
      decision: "reject",
    });
    const refundRes = resolveInspectSubmission({
      canReview: true,
      inspectNote: "验收完好并退款",
      decision: "acceptAndRefund",
    });

    expect(acceptRes.ok && acceptRes.busyKey).toBe("inspect-accept");
    expect(rejectRes.ok && rejectRes.busyKey).toBe("inspect-reject");
    expect(refundRes.ok && refundRes.busyKey).toBe("inspect-refund");
  });

  it("spins ONLY '拒收并记录原因' when reject inspection is in flight, NOT '仅确认验货通过'", async () => {
    const inspectDeferred = createDeferred<Response>();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/commands/aftersales.inspect")) {
        return inspectDeferred.promise;
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    const detail = buildAfterSalesDetail({
      id: "as_inspect_spin_01",
      type: "RETURN_REFUND",
      state: "RETURN_IN_TRANSIT",
      returnCarrier: "顺丰速运",
      returnTracking: "SF12345678",
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <AfterSalesCaseDrawer
            liveUserId={merchantOwnerUser.id}
            merchantId="mer_triage_01"
            detail={detail}
            storefront={null}
            canReview
            canRefundRequest
            onNotify={vi.fn()}
            onClose={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const acceptBtn = screen.getByRole("button", { name: "仅确认验货通过" });
    const rejectBtn = screen.getByRole("button", { name: "拒收并记录原因" });

    fireEvent.click(rejectBtn);

    await waitFor(() => {
      expect(rejectBtn.textContent).toContain("提交中…");
      expect(rejectBtn.className).toContain("ant-btn-loading");
    });

    // Accept button must NOT show loading spinner or "提交中…" — only be disabled
    expect(acceptBtn.textContent).toBe("仅确认验货通过");
    expect(acceptBtn.className).not.toContain("ant-btn-loading");
    expect((acceptBtn as HTMLButtonElement).disabled).toBe(true);

    inspectDeferred.resolve(
      Response.json({
        ok: true,
        txOutcome: "COMMITTED",
        data: { id: "as_inspect_spin_01", state: "REJECTED", version: 2 },
      }),
    );

    await waitFor(() => {
      expect(rejectBtn.className).not.toContain("ant-btn-loading");
    });
  });
});

describe("#709: MerchantAfterSalesPage hot refresh error preserves rows & cold error uses native protection", () => {
  it("preserves already-loaded rows and KPI counts when hot refresh returns 500 while showing retryable error banner", async () => {
    let failCasesFetch = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/shops/mer_triage_01")) {
        return Response.json({ data: { merchantId: "mer_triage_01", shopName: "钱塘工品厂" } });
      }
      if (url.includes("view=aftersales")) {
        if (failCasesFetch) {
          return Response.json(
            { error: { code: "INTERNAL_ERROR", message: "售后列表服务波动" } },
            { status: 500 },
          );
        }
        return Response.json({
          data: {
            items: [
              {
                id: "as_hot_01",
                version: 1,
                ownerId: "usr_buyer_01",
                merchantId: "mer_triage_01",
                orderId: "ord_hot_01",
                type: "REFUND_ONLY",
                allocation: { quantities: { l1: 1 }, cents: { l1: 8800 }, freightCents: 0 },
                reason: "热刷新保留工单测试记录",
                evidenceIds: [],
                state: "APPLIED",
                createdAt: "2026-12-10T01:00:00Z",
                timeline: [],
                _order: {
                  totalCents: 8800,
                  lines: [{ lineId: "l1", title: "测试阀门套件", quantity: 1 }],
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
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <MerchantAfterSalesPage
            liveUserId={merchantOwnerUser.id}
            merchantId="mer_triage_01"
            merchantState="ACTIVE"
            access={merchantAccess}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("热刷新保留工单测试记录")).toBeTruthy();

    failCasesFetch = true;
    fireEvent.click(screen.getByRole("button", { name: /刷新工单/ }));

    expect(await screen.findByText("读取售后工单失败")).toBeTruthy();
    // Already-loaded row MUST remain visible on screen
    expect(screen.getByText("热刷新保留工单测试记录")).toBeTruthy();
    // Retry button is present in ConsoleTableCard error banner
    expect(screen.getByRole("button", { name: /重\s*试/ })).toBeTruthy();
    // KPI count should NOT collapse to "—" during hot refresh error
    expect(screen.queryByText("当前没有匹配的售后工单")).toBeNull();
  });

  it("shows ConsoleTableCard native cold-error message instead of fake empty state on initial 500", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/shops/mer_triage_01")) {
        return Response.json({ data: { merchantId: "mer_triage_01", shopName: "钱塘工品厂" } });
      }
      if (url.includes("view=aftersales")) {
        return Response.json(
          { error: { code: "INTERNAL_ERROR", message: "数据库连接异常" } },
          { status: 500 },
        );
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <MerchantAfterSalesPage
            liveUserId={merchantOwnerUser.id}
            merchantId="mer_triage_01"
            merchantState="ACTIVE"
            access={merchantAccess}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("读取售后工单失败")).toBeTruthy();
    expect(
      screen.getByText("数据读取异常，请点击上方「重试」重新加载"),
    ).toBeTruthy();
    expect(screen.queryByText("当前没有匹配的售后工单")).toBeNull();
  });
});

describe("#726: Finance cursor pagination & HTTP 500 error propagation", () => {
  it("paginates useFinanceVouchersQuery across nextCursor pages and propagates HTTP 500 errors", async () => {
    const queryClient = createAppQueryClient();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input.toString(),
        "http://localhost",
      );
      const state = url.searchParams.get("state");
      const cursor = url.searchParams.get("cursor");

      if (!state) {
        if (!cursor) {
          return Response.json({
            data: {
              items: [{ id: "v_all_1", paymentId: "p1", state: "VERIFIED" }],
              nextCursor: "cur_all_2",
            },
          });
        }
        return Response.json({
          data: {
            items: [{ id: "v_all_2", paymentId: "p2", state: "VERIFIED" }],
            nextCursor: null,
          },
        });
      }

      if (state === "SUBMITTED") {
        if (!cursor) {
          return Response.json({
            data: {
              items: [{ id: "v_sub_1", paymentId: "p3", state: "SUBMITTED" }],
              nextCursor: "cur_sub_2",
            },
          });
        }
        return Response.json({
          data: {
            items: [{ id: "v_sub_2", paymentId: "p4", state: "SUBMITTED" }],
            nextCursor: null,
          },
        });
      }

      if (state === "PRE_VERIFIED") {
        if (!cursor) {
          return Response.json({
            data: {
              items: [{ id: "v_pre_1", paymentId: "p5", state: "PRE_VERIFIED" }],
              nextCursor: "cur_pre_2",
            },
          });
        }
        return Response.json({
          data: {
            items: [{ id: "v_pre_2", paymentId: "p6", state: "PRE_VERIFIED" }],
            nextCursor: null,
          },
        });
      }

      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => useFinanceVouchersQuery("usr_fin_triage_01", true),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(result.current.data?.map((v) => v.id).sort()).toEqual([
      "v_all_1",
      "v_all_2",
      "v_pre_1",
      "v_pre_2",
      "v_sub_1",
      "v_sub_2",
    ]);

    // Now verify HTTP 500 on PRE_VERIFIED propagates (not swallowed)
    const queryClientErr = createAppQueryClient();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input.toString(),
        "http://localhost",
      );
      if (url.searchParams.get("state") === "PRE_VERIFIED") {
        return Response.json(
          { error: { code: "INTERNAL_ERROR", message: "凭证查询异常" } },
          { status: 500 },
        );
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const wrapperErr = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClientErr}>{children}</QueryClientProvider>
    );
    const { result: errResult } = renderHook(
      () => useFinanceVouchersQuery("usr_fin_triage_01", true),
      { wrapper: wrapperErr },
    );

    await waitFor(() => {
      expect(errResult.current.isError).toBe(true);
    });
    expect(errResult.current.error).toBeTruthy();
  });

  it("paginates useFinanceRemoteOrderStatesQuery across nextCursor pages and propagates HTTP 500 to PlatformFinancePage", async () => {
    const queryClient = createAppQueryClient();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input.toString(),
        "http://localhost",
      );
      const state = url.searchParams.get("state");
      const cursor = url.searchParams.get("cursor");

      if (state === "CLOSING") {
        if (!cursor) {
          return Response.json({
            data: {
              items: [{ id: "ord_close_1", state: "CLOSING" }],
              nextCursor: "cur_close_2",
            },
          });
        }
        return Response.json({
          data: {
            items: [{ id: "ord_close_2", state: "CLOSING" }],
            nextCursor: null,
          },
        });
      }

      if (state === "PAYMENT_EXCEPTION") {
        if (!cursor) {
          return Response.json({
            data: {
              items: [{ id: "ord_exc_1", state: "PAYMENT_EXCEPTION" }],
              nextCursor: "cur_exc_2",
            },
          });
        }
        return Response.json({
          data: {
            items: [{ id: "ord_exc_2", state: "PAYMENT_EXCEPTION" }],
            nextCursor: null,
          },
        });
      }

      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => useFinanceRemoteOrderStatesQuery("usr_fin_triage_01", true),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(result.current.data).toEqual({
      ord_close_1: "CLOSING",
      ord_close_2: "CLOSING",
      ord_exc_1: "PAYMENT_EXCEPTION",
      ord_exc_2: "PAYMENT_EXCEPTION",
    });

    // Verify PlatformFinancePage surfaces retryable error alert when PAYMENT_EXCEPTION lookup returns 500
    const pageQueryClient = createAppQueryClient();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input.toString(),
        "http://localhost",
      );
      if (url.pathname === "/api/health") {
        return Response.json({
          data: { status: "UP", mode: "live", liveMode: true },
        });
      }
      if (url.pathname === "/api/dashboard") {
        return Response.json({
          data: {
            pendingPayments: 0,
            pendingRefunds: 0,
            pendingInvoices: 0,
          },
        });
      }
      if (
        url.pathname === "/api/query" &&
        url.searchParams.get("view") === "orders" &&
        url.searchParams.get("state") === "PAYMENT_EXCEPTION"
      ) {
        return Response.json(
          { error: { code: "INTERNAL_ERROR", message: "异常订单查询故障" } },
          { status: 500 },
        );
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const merchants: Merchant[] = [];
    render(
      <QueryClientProvider client={pageQueryClient}>
        <ConsoleThemeProvider surface="platform">
          <PlatformFinancePage
            merchants={merchants}
            access={financeAccess}
            liveUserId={financeAdminUser.id}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("财务账单加载失败")).toBeTruthy();
    expect(screen.getByRole("button", { name: /重\s*试/ })).toBeTruthy();
  });
});
