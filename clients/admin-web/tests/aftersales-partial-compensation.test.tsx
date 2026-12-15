import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { resolveAccessContext } from "../src/domain/accessControl";
import {
  formatAfterSalesSummary,
  resolveAfterSalesActionLabel,
  summarizeAfterSalesLines,
} from "../src/domain/afterSalesTimeline";
import {
  BASE_ERROR_MESSAGES,
  classifyErrorCode,
  resolveErrorMessage,
} from "../src/domain/errorCatalog";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { AfterSalesArbitrationForm } from "../src/pages/management/aftersales/AfterSalesArbitrationForm";
import { AfterSalesDetailDrawer } from "../src/pages/management/aftersales/AfterSalesDetailDrawer";
import { AfterSalesActionForms } from "../src/pages/merchant/after-sales/AfterSalesActionForms";
import { AfterSalesCaseDrawer } from "../src/pages/merchant/after-sales/AfterSalesCaseDrawer";
import {
  STATE_META,
  computeAfterSalesCounts,
  filterAfterSalesCases,
  isAmountBasedResolutionMode,
  resolveAfterSalesCaseTab,
  resolveCounterOfferSubmission,
  resolveResolutionModeLabel,
} from "../src/pages/merchant/after-sales/afterSalesModel";
import { AfterSalesOpenModal } from "../src/pages/storefront/AfterSalesOpenModal";
import {
  INITIAL_AFTERSALES_DRAFT,
  afterSalesDraftReducer,
  computeOrderLineCaps,
  parseYuanInputToCents,
  validateCompensationLineAmounts,
} from "../src/pages/storefront/aftersales/afterSalesOpenModel";
import { BuyerAfterSalesTab } from "../src/pages/storefront/buyer-center/BuyerAfterSalesTab";
import { createKeyedActionGate } from "../src/pages/storefront/buyer-center/buyerCenterGuards";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type { BuyerAfterSales, BuyerOrder } from "../src/pages/storefront/storefrontTypes";
import type { MerchantAfterSalesDetail } from "../src/queries/merchantQueries";
import { buyerClient } from "../src/services/buyerClient";
import type { AfterSalesItem } from "../src/types";

const require = createRequire(import.meta.url);
const mpRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../mini-program",
);

beforeEach(() => {
  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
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
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SAMPLE_COMPENSATION_CODES = [
  "INVALID_RESOLUTION_MODE",
  "COMPENSATION_FREIGHT_NOT_SUPPORTED",
  "COMPENSATION_REQUIRES_FULFILLED_ORDER",
  "COMPENSATION_TYPE_MISMATCH",
  "INVALID_COMPENSATION_AMOUNT",
  "INVALID_COUNTER_OFFER",
  "COUNTER_OFFER_NOT_SUPPORTED",
  "INVALID_ASSET_CLAIMS",
] as const;

describe("Slice-2A partial compensation and counter-offer frontend contracts", () => {
  it("maps all 8 new compensation error codes to Chinese in web and mini-program catalogs", () => {
    const mpErrors = require(path.join(mpRoot, "utils/errors.js"));
    for (const code of SAMPLE_COMPENSATION_CODES) {
      expect(Object.hasOwn(BASE_ERROR_MESSAGES, code)).toBe(true);
      expect(classifyErrorCode(code, 422)).not.toBe("SERVER");
      for (const surface of ["platform", "merchant", "buyer"] as const) {
        const msg = resolveErrorMessage(code, surface);
        expect(msg).toBeTruthy();
        expect(/[\u4e00-\u9fff]/.test(msg!)).toBe(true);
        expect(msg).not.toMatch(/[A-Z0-9]+_[A-Z0-9_]+/);
      }
      const mpMsg = mpErrors.message(code, 422);
      expect(mpMsg).toBeTruthy();
      expect(/[\u4e00-\u9fff]/.test(mpMsg)).toBe(true);
      expect(mpMsg).not.toMatch(/[A-Z0-9]+_[A-Z0-9_]+/);
    }
  });

  it("validates buyer compensation Yuan amounts against shipped lines and remaining money budget", () => {
    const order = {
      id: "ord_take_all_1",
      lines: [
        {
          lineId: "ln_chairs",
          title: "100把办公椅整批清仓",
          quantity: 1,
          goodsCents: 1_200_000,
        },
      ],
      shipped: { ln_chairs: 1 },
      received: { ln_chairs: 1 },
      refundBudget: {
        heldQty: {},
        paidQty: {},
        heldCents: {},
        paidCents: { ln_chairs: 60_000 },
        freightHeld: 0,
        freightPaid: 0,
      },
    } as unknown as BuyerOrder;

    expect(parseYuanInputToCents("600.00")).toBe(60_000);
    expect(parseYuanInputToCents("12.345")).toBeNull();

    const valid = validateCompensationLineAmounts(order, { ln_chairs: "800" });
    expect(valid).toEqual({
      ok: true,
      requestedLineAmountsCents: { ln_chairs: 80_000 },
    });

    // Exceeds remaining money budget (1,200,000 - 60,000 = 1,140,000 cents = 11400 yuan)
    const exceed = validateCompensationLineAmounts(order, { ln_chairs: "11500" });
    expect(exceed.ok).toBe(false);

    // Unshipped order rejected
    const unshipped = { ...order, shipped: {} };
    const unshippedRes = validateCompensationLineAmounts(unshipped, {
      ln_chairs: "600",
    });
    expect(unshippedRes.ok).toBe(false);
  });

  it("validates merchant counter-offer rules and timeline labels across surfaces", () => {
    expect(STATE_META.COUNTER_OFFERED.label).toBe("待买家确认还价");
    expect(resolveResolutionModeLabel("NEGOTIATED_COMPENSATION")).toBe(
      "协商折价赔偿（不退货）",
    );
    expect(isAmountBasedResolutionMode("NEGOTIATED_COMPENSATION")).toBe(true);
    expect(isAmountBasedResolutionMode("PARTIAL_ASSET_RETURN")).toBe(true);
    expect(isAmountBasedResolutionMode("QUANTITY_REFUND")).toBe(false);

    const okCounter = resolveCounterOfferSubmission({
      canReview: true,
      reviewNote: "同意折价600元",
      lineCents: { ln_chairs: 80_000 },
      counterAmountsYuan: { ln_chairs: "600" },
    });
    expect(okCounter).toEqual({
      ok: true,
      effectiveReason: "同意折价600元",
      approvedOrCounterLineAmountsCents: { ln_chairs: 60_000 },
    });

    // Counter amount equal to requested total must be rejected
    const equalCounter = resolveCounterOfferSubmission({
      canReview: true,
      reviewNote: "原价",
      lineCents: { ln_chairs: 80_000 },
      counterAmountsYuan: { ln_chairs: "800" },
    });
    expect(equalCounter.ok).toBe(false);

    expect(resolveAfterSalesActionLabel("MERCHANT_COUNTER_OFFERED", "buyer")).toBe(
      "商家提出协商还价",
    );
    expect(resolveAfterSalesActionLabel("BUYER_ACCEPTED_COUNTER", "buyer")).toBe(
      "确认接受协商金额",
    );
    expect(resolveAfterSalesActionLabel("BUYER_REJECTED_COUNTER", "platform")).toBe(
      "买家拒绝协商金额",
    );

    const summary = formatAfterSalesSummary({
      id: "as_comp_1",
      version: 1,
      ownerId: "u_buyer",
      merchantId: "m_1",
      orderId: "ord_1",
      type: "REFUND_ONLY",
      resolutionMode: "NEGOTIATED_COMPENSATION",
      allocation: { quantities: { ln_chairs: 0 }, cents: { ln_chairs: 80_000 }, freightCents: 0 },
      counterLineAmountsCents: { ln_chairs: 60_000 },
      assetClaims: [{ assetRef: "CHAIR-A", damagedQty: 5, agreedAmountCents: 80_000 }],
      reason: "5把椅子损坏协商折价",
      evidenceIds: ["ev_1"],
      state: "COUNTER_OFFERED",
      decisionReason: "建议赔偿600元",
      returnCarrier: null,
      returnTracking: null,
      createdAt: "2026-12-12T08:00:00Z",
      reviewDeadline: "2026-12-19T08:00:00Z",
      timeline: [],
    });
    expect(summary.resolutionMode).toBe("NEGOTIATED_COMPENSATION");
    expect(summary.counterLineAmountsCents).toEqual({ ln_chairs: 60_000 });
    expect(summary.assetClaims).toEqual([
      { assetRef: "CHAIR-A", damagedQty: 5, agreedAmountCents: 80_000 },
    ]);
  });

  it("renders BuyerAfterSalesTab COUNTER_OFFERED actions with confirmation dialog before calling confirmAfterSalesCounter (#667)", async () => {
    const confirmSpy = vi
      .spyOn(storefrontApi, "confirmAfterSalesCounter")
      .mockResolvedValue({} as BuyerAfterSales);
    const onReload = vi.fn().mockResolvedValue(undefined);
    const onNotify = vi.fn();

    const counterCase: BuyerAfterSales = {
      id: "as_counter_ui_1",
      version: 1,
      ownerId: "u_buyer",
      merchantId: "m_1",
      orderId: "ord_take_all_1",
      type: "REFUND_ONLY",
      resolutionMode: "NEGOTIATED_COMPENSATION",
      allocation: { quantities: { ln_1: 0 }, cents: { ln_1: 80_000 }, freightCents: 0 },
      counterLineAmountsCents: { ln_1: 60_000 },
      assetClaims: [{ assetRef: "CHAIR-A", damagedQty: 5, agreedAmountCents: 80_000 }],
      reason: "5把办公椅破损",
      evidenceIds: [],
      state: "COUNTER_OFFERED",
      decisionReason: "协商折价赔偿600元",
      createdAt: "2026-12-12T08:00:00Z",
      timeline: [],
    };

    render(
      <BuyerAfterSalesTab
        actionGateRef={{ current: createKeyedActionGate() }}
        afterSales={[counterCase]}
        shopsById={{}}
        afterSalesError={null}
        onReload={onReload}
        onNotify={onNotify}
      />,
    );

    expect(screen.getByText("协商折价赔偿（不退货）")).toBeTruthy();
    expect(screen.getByText("商家已还价 · 待确认")).toBeTruthy();
    expect(screen.getByText(/CHAIR-A × 5/)).toBeTruthy();
    expect(screen.getByText(/商家协商还价金额/)).toBeTruthy();

    // Clicking accept opens confirmation dialog instead of firing API immediately
    fireEvent.click(screen.getByRole("button", { name: /接受协商金额/ }));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(await screen.findByText("确认接受商家协商赔偿方案")).toBeTruthy();
    expect(screen.getByText(/该操作不可撤销/)).toBeTruthy();

    // Canceling closes modal without firing API
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(confirmSpy).not.toHaveBeenCalled();

    // Confirming accept executes API
    fireEvent.click(screen.getByRole("button", { name: /接受协商金额/ }));
    fireEvent.click(await screen.findByRole("button", { name: "确认接受并退款" }));
    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalledWith("as_counter_ui_1", true);
      expect(onReload).toHaveBeenCalled();
    });

    // Reject also requires explicit confirmation
    confirmSpy.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "拒绝并可申诉" }));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(await screen.findByText("确认拒绝商家协商赔偿方案")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "确认拒绝协商" }));
    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalledWith("as_counter_ui_1", false);
    });
  });

  it("hides obsolete counter-offer highlight once case leaves COUNTER_OFFERED across buyer, merchant, and platform (#661)", () => {
    const refundedBuyerCase: BuyerAfterSales = {
      id: "as_refunded_661",
      version: 3,
      ownerId: "u_buyer",
      merchantId: "m_1",
      orderId: "ord_661",
      type: "REFUND_ONLY",
      resolutionMode: "NEGOTIATED_COMPENSATION",
      allocation: { quantities: { ln_1: 0 }, cents: { ln_1: 180_000 }, freightCents: 0 },
      counterLineAmountsCents: { ln_1: 100_000 },
      reason: "平台仲裁核定1800元",
      evidenceIds: [],
      state: "REFUNDED",
      decisionReason: "平台核定1800元",
      createdAt: "2026-12-12T08:00:00Z",
      timeline: [],
    };

    const { unmount } = render(
      <BuyerAfterSalesTab
        actionGateRef={{ current: createKeyedActionGate() }}
        afterSales={[refundedBuyerCase]}
        shopsById={{}}
        afterSalesError={null}
        onReload={vi.fn().mockResolvedValue(undefined)}
        onNotify={vi.fn()}
      />,
    );
    expect(screen.queryByText(/商家协商还价金额/)).toBeNull();
    expect(screen.getByText(/已退金额：/)).toBeTruthy();
    expect(screen.getByText(/¥1,800\.00/)).toBeTruthy();
    unmount();

    // Platform summary strips stale counterLineAmountsCents when not COUNTER_OFFERED
    const summary = formatAfterSalesSummary({
      id: "as_refunded_661",
      version: 3,
      ownerId: "u_buyer",
      merchantId: "m_1",
      orderId: "ord_661",
      type: "REFUND_ONLY",
      resolutionMode: "NEGOTIATED_COMPENSATION",
      allocation: { quantities: { ln_1: 0 }, cents: { ln_1: 180_000 }, freightCents: 0 },
      counterLineAmountsCents: { ln_1: 100_000 },
      reason: "仲裁核定",
      evidenceIds: ["ev_1"],
      state: "REFUNDED",
      decisionReason: "仲裁通过",
      returnCarrier: null,
      returnTracking: null,
      createdAt: "2026-12-12T08:00:00Z",
      reviewDeadline: "2026-12-19T08:00:00Z",
      timeline: [],
    });
    expect(summary.counterLineAmountsCents).toBeUndefined();

    // Merchant drawer hides obsolete counter-offer row even if legacy payload carries it
    const queryClient = createAppQueryClient();
    const merchantDetail: MerchantAfterSalesDetail = {
      id: "as_refunded_661",
      version: 3,
      ownerId: "u_buyer",
      merchantId: "m_1",
      orderId: "ord_661",
      type: "REFUND_ONLY",
      resolutionMode: "NEGOTIATED_COMPENSATION",
      quantities: { ln_1: 0 },
      lineCents: { ln_1: 180_000 },
      counterLineAmountsCents: { ln_1: 100_000 },
      freightCents: 0,
      totalRefundCents: 180_000,
      reason: "仲裁核定",
      evidenceIds: [],
      state: "REFUNDED",
      decisionReason: "平台仲裁核定1800元",
      returnCarrier: "",
      returnTracking: "",
      createdAt: "2026-12-12T08:00:00Z",
      reviewDeadline: "2026-12-19T08:00:00Z",
      timeline: [],
      orderLinesSummary: "工业电机（定额赔付 ¥1,800.00）",
      orderTotalCents: 300_000,
    };
    const { unmount: unmountMerchant } = render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <AfterSalesCaseDrawer
            liveUserId="u_m1"
            merchantId="m_1"
            detail={merchantDetail}
            storefront={null}
            canReview
            canRefundRequest
            onNotify={vi.fn()}
            onClose={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );
    expect(screen.queryByText("商家协商还价")).toBeNull();
    expect(screen.getByText("已退金额")).toBeTruthy();
    unmountMerchant();

    // Platform drawer hides obsolete counter-offer row even if legacy item carries it
    const platformItem: AfterSalesItem = {
      id: "as_refunded_661",
      order: "ord_661",
      buyer: "张采购",
      item: "工业电机（定额赔付 ¥1,800.00）",
      reason: "仲裁核定",
      status: "已处理",
      time: "2026-12-12 16:00",
      rawState: "REFUNDED",
      type: "REFUND_ONLY",
      resolutionMode: "NEGOTIATED_COMPENSATION",
      lineCents: { ln_1: 180_000 },
      counterLineAmountsCents: { ln_1: 100_000 },
      amount: 1800,
      decisionReason: "平台仲裁核定1800元",
      timeline: [],
    };
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <AfterSalesDetailDrawer
            activeCase={platformItem}
            isPlatform
            liveUserId="u_support"
            access={resolveAccessContext({
              userId: "u_support",
              roles: ["SUPPORT"],
              permissions: [],
            })}
            canDecide={false}
            canRequestPlatformRefund={false}
            canGoFinance={false}
            isSelfArbitration={() => false}
            onActiveCaseChange={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );
    expect(screen.queryByText("商家协商还价")).toBeNull();
    expect(screen.getByText("已退金额")).toBeTruthy();
  });

  it("excludes COUNTER_OFFERED from merchant PENDING review tab and routes it to WAITING_BUYER (#662)", () => {
    expect(STATE_META.COUNTER_OFFERED.tab).toBe("WAITING_BUYER");
    expect(STATE_META.APPLIED.tab).toBe("PENDING");

    const makeCase = (id: string, state: string): MerchantAfterSalesDetail => ({
      id,
      version: 1,
      ownerId: "u_b1",
      merchantId: "m_1",
      orderId: "ord_662",
      type: "REFUND_ONLY",
      resolutionMode: "NEGOTIATED_COMPENSATION",
      quantities: { l1: 0 },
      lineCents: { l1: 50_000 },
      freightCents: 0,
      totalRefundCents: 50_000,
      reason: "协商赔付",
      evidenceIds: [],
      state,
      decisionReason: "",
      returnCarrier: "",
      returnTracking: "",
      createdAt: "2026-12-12T08:00:00Z",
      reviewDeadline: "2026-12-19T08:00:00Z",
      timeline: [],
      orderLinesSummary: "商品A（定额赔付 ¥500.00）",
      orderTotalCents: 100_000,
    });

    const onlyCounter = [makeCase("as_c1", "COUNTER_OFFERED")];
    expect(resolveAfterSalesCaseTab(onlyCounter[0])).toBe("WAITING_BUYER");
    const counterOnlyCounts = computeAfterSalesCounts(onlyCounter);
    expect(counterOnlyCounts.PENDING).toBe(0);
    expect(counterOnlyCounts.WAITING_BUYER).toBe(1);
    expect(filterAfterSalesCases(onlyCounter, "PENDING", "")).toHaveLength(0);
    expect(filterAfterSalesCases(onlyCounter, "WAITING_BUYER", "")).toHaveLength(1);

    const mixed = [makeCase("as_c1", "COUNTER_OFFERED"), makeCase("as_a1", "APPLIED")];
    const mixedCounts = computeAfterSalesCounts(mixed);
    expect(mixedCounts.PENDING).toBe(1);
    expect(mixedCounts.WAITING_BUYER).toBe(1);
  });

  it("summarizes multi-SKU compensation lines from allocation.cents and renders product titles in merchant counter and platform arbitration forms (#663)", () => {
    const orderLines = [
      { lineId: "l1", title: "工业变频电机", quantity: 10 },
      { lineId: "l2", title: "精密液压阀", quantity: 20 },
    ];
    // Compensation mode has quantities=0; must only list l1 with compensation amount (not l2 or ×10)
    const summaryText = summarizeAfterSalesLines(
      orderLines,
      { l1: 0, l2: 0 },
      "订单商品",
      { l1: 50_000 },
    );
    expect(summaryText).toContain("工业变频电机");
    expect(summaryText).toContain("定额赔付");
    expect(summaryText).not.toContain("精密液压阀");
    expect(summaryText).not.toContain("× 10");

    const formatted = formatAfterSalesSummary(
      {
        id: "as_663",
        version: 1,
        ownerId: "u_b1",
        merchantId: "m_1",
        orderId: "ord_663",
        type: "REFUND_ONLY",
        resolutionMode: "NEGOTIATED_COMPENSATION",
        allocation: {
          quantities: { l1: 0 },
          cents: { l1: 50_000 },
          freightCents: 0,
        },
        reason: "电机外观磕碰",
        evidenceIds: ["ev_1"],
        state: "DISPUTED",
        decisionReason: "",
        returnCarrier: null,
        returnTracking: null,
        createdAt: "2026-12-12T08:00:00Z",
        reviewDeadline: "2026-12-19T08:00:00Z",
        timeline: [],
      },
      {
        id: "ord_663",
        lines: orderLines,
      } as never,
    );
    expect(formatted.item).toContain("工业变频电机");
    expect(formatted.item).not.toContain("精密液压阀");
    expect(formatted.lineTitles).toEqual({
      l1: "工业变频电机",
      l2: "精密液压阀",
    });

    // Merchant counter-offer form displays product titles next to each yuan input
    const merchantDetail: MerchantAfterSalesDetail = {
      id: "as_663_m",
      version: 1,
      ownerId: "u_b1",
      merchantId: "m_1",
      orderId: "ord_663",
      type: "REFUND_ONLY",
      resolutionMode: "NEGOTIATED_COMPENSATION",
      quantities: { l1: 0, l2: 0 },
      lineCents: { l1: 20_000, l2: 35_000 },
      lineTitles: { l1: "工业变频电机", l2: "精密液压阀" },
      freightCents: 0,
      totalRefundCents: 55_000,
      reason: "多SKU定额赔付",
      evidenceIds: [],
      state: "APPLIED",
      decisionReason: "",
      returnCarrier: "",
      returnTracking: "",
      createdAt: "2026-12-12T08:00:00Z",
      reviewDeadline: "2026-12-19T08:00:00Z",
      timeline: [],
      orderLinesSummary: "工业变频电机（定额赔付 ¥200.00）、精密液压阀（定额赔付 ¥350.00）",
      orderTotalCents: 100_000,
    };
    const { unmount } = render(
      <ConsoleThemeProvider surface="merchant">
        <AfterSalesActionForms
          detail={merchantDetail}
          canReview
          canRefundRequest
          reviewNote=""
          inspectNote=""
          counterAmountsYuan={{ l1: "200.00", l2: "350.00" }}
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
    expect(screen.getByText("工业变频电机")).toBeTruthy();
    expect(screen.getByText("精密液压阀")).toBeTruthy();
    expect(screen.getByLabelText("协商还价金额 工业变频电机")).toBeTruthy();
    expect(screen.getByLabelText("协商还价金额 精密液压阀")).toBeTruthy();
    unmount();

    // Platform arbitration form displays product titles next to each yuan input
    render(
      <ConsoleThemeProvider surface="platform">
        <AfterSalesArbitrationForm
          isSelfArbitration={false}
          canDecide
          caseBusy={false}
          decidingReturnedGoods={false}
          isAmountBased
          requestedLineCents={{ l1: 30_000, l2: 45_000 }}
          lineTitles={{ l1: "工业变频电机", l2: "精密液压阀" }}
          arbitratedAmountsYuan={{ l1: "300.00", l2: "450.00" }}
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
    expect(screen.getByText("工业变频电机")).toBeTruthy();
    expect(screen.getByText("精密液压阀")).toBeTruthy();
    expect(screen.getByLabelText("仲裁核定金额 工业变频电机")).toBeTruthy();
    expect(screen.getByLabelText("仲裁核定金额 精密液压阀")).toBeTruthy();
  });

  it("clamps fully compensated line to maxQty=0 in quantity refund mode and does not prefill non-zero qty (#664)", () => {
    const order = {
      id: "ord_664",
      lines: [
        { lineId: "ln_a", title: "SKU-A 已全额赔付", quantity: 4, goodsCents: 80_000 },
        { lineId: "ln_b", title: "SKU-B 正常商品", quantity: 6, goodsCents: 180_000 },
      ],
      shipped: { ln_a: 4, ln_b: 6 },
      received: { ln_a: 4, ln_b: 6 },
      refundBudget: {
        heldQty: {},
        paidQty: {},
        heldCents: {},
        paidCents: { ln_a: 80_000 },
        freightHeld: 0,
        freightPaid: 0,
      },
    } as unknown as BuyerOrder;

    // Even if snapshot is stale and still reports postReceiptAvailable=4, frontend clamps to 0
    const staleSnapshot = {
      orderId: "ord_664",
      lines: {
        ln_a: {
          wholeRemaining: 4,
          received: 4,
          postReceiptAvailable: 4,
          postReceiptOccupied: 0,
          unshippedAvailable: 0,
          inTransitByShipment: {},
          preReceiptAutoAvailable: 0,
          requiresPoolSelection: false,
          requiresShipmentSelection: false,
          blockedCode: "",
        },
        ln_b: {
          wholeRemaining: 6,
          received: 6,
          postReceiptAvailable: 6,
          postReceiptOccupied: 0,
          unshippedAvailable: 0,
          inTransitByShipment: {},
          preReceiptAutoAvailable: 0,
          requiresPoolSelection: false,
          requiresShipmentSelection: false,
          blockedCode: "",
        },
      },
    };

    const caps = computeOrderLineCaps(order, [], staleSnapshot, "REFUND_ONLY", "");
    expect(caps.ln_a.maxQty).toBe(0);
    expect(caps.ln_a.postReceiptAvailable).toBe(0);
    expect(caps.ln_a.caption).toContain("已全额赔付");
    expect(caps.ln_b.maxQty).toBe(6);

    const resetState = afterSalesDraftReducer(INITIAL_AFTERSALES_DRAFT, {
      type: "RESET_ORDER",
      order,
    });
    expect(resetState.afQtys.ln_a).toBe("0");
    expect(resetState.afQtys.ln_b).toBe("6");

    const appliedPoolsState = afterSalesDraftReducer(resetState, {
      type: "APPLY_INITIAL_POOLS",
      order,
      snapshot: staleSnapshot,
    });
    expect(appliedPoolsState.afQtys.ln_a).toBe("0");
    expect(appliedPoolsState.afQtys.ln_b).toBe("6");
  });

  it("allows NEGOTIATED_COMPENSATION submission in AfterSalesOpenModal even when /aftersales-pools fails with 500 (#665)", async () => {
    const queryClient = createAppQueryClient();
    vi.spyOn(buyerClient, "loadAfterSalesPools").mockRejectedValue({
      status: 500,
      code: "INTERNAL_ERROR",
      message: "pools service unavailable",
    });
    const uploadSpy = vi
      .spyOn(storefrontApi, "uploadBuyerEvidence")
      .mockResolvedValue({ id: "ev_665_1" } as never);
    const openSpy = vi
      .spyOn(storefrontApi, "openAfterSales")
      .mockResolvedValue({ id: "as_665_1" } as never);
    const onClose = vi.fn();
    const onSubmitted = vi.fn().mockResolvedValue(undefined);
    const onNotify = vi.fn();

    const order = {
      id: "ord_665",
      freightCents: 0,
      lines: [
        { lineId: "ln_665", title: "清仓办公椅整批", quantity: 1, goodsCents: 200_000 },
      ],
      shipped: { ln_665: 1 },
      received: { ln_665: 1 },
      refundBudget: {
        heldQty: {},
        paidQty: {},
        heldCents: {},
        paidCents: {},
        freightHeld: 0,
        freightPaid: 0,
      },
    } as unknown as BuyerOrder;

    render(
      <QueryClientProvider client={queryClient}>
        <AfterSalesOpenModal
          userId="u_buyer_665"
          order={order}
          shipments={[]}
          onClose={onClose}
          onSubmitted={onSubmitted}
          onNotify={onNotify}
        />
      </QueryClientProvider>,
    );

    // Wait for pools 500 error in default QUANTITY_REFUND mode
    expect(await screen.findByRole("button", { name: "重新核对" })).toBeTruthy();
    const submitBtn = screen.getByRole("button", { name: "提交售后申请" }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    // Switch to NEGOTIATED_COMPENSATION -> error banner disappears and submit button becomes enabled
    fireEvent.click(screen.getByRole("radio", { name: /协商定额折价赔偿/ }));
    expect(screen.queryByRole("button", { name: "重新核对" })).toBeNull();
    expect(submitBtn.disabled).toBe(false);

    // Fill amount, reason, and upload a photo -> submit succeeds
    fireEvent.change(screen.getByLabelText("清仓办公椅整批 索赔金额（元）"), {
      target: { value: "500" },
    });
    fireEvent.change(
      screen.getByPlaceholderText(/请说明商品问题或退款协商情况/),
      { target: { value: "部分椅子运输刮伤申请折价500元" } },
    );
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const mockFile = new File(["img"], "damage.jpg", { type: "image/jpeg" });
    fireEvent.change(fileInput, { target: { files: [mockFile] } });

    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledTimes(1);
      expect(openSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: "ord_665",
          type: "REFUND_ONLY",
          resolutionMode: "NEGOTIATED_COMPENSATION",
          requestedLineAmountsCents: { ln_665: 50_000 },
          includeFreight: false,
          evidenceIds: ["ev_665_1"],
        }),
      );
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("triggers merchant AfterSalesCaseDrawer dirty close guard when counterAmountsYuan is modified (#667)", async () => {
    const onClose = vi.fn();
    const queryClient = createAppQueryClient();
    const detail: MerchantAfterSalesDetail = {
      id: "as_dirty_667",
      version: 1,
      ownerId: "u_b1",
      merchantId: "m_1",
      orderId: "ord_667",
      type: "REFUND_ONLY",
      resolutionMode: "NEGOTIATED_COMPENSATION",
      quantities: { ln_1: 0 },
      lineCents: { ln_1: 80_000 },
      lineTitles: { ln_1: "整批办公椅" },
      freightCents: 0,
      totalRefundCents: 80_000,
      reason: "5把椅子破损",
      evidenceIds: [],
      state: "APPLIED",
      decisionReason: "",
      returnCarrier: "",
      returnTracking: "",
      createdAt: "2026-12-12T08:00:00Z",
      reviewDeadline: "2026-12-19T08:00:00Z",
      timeline: [],
      orderLinesSummary: "整批办公椅（定额赔付 ¥800.00）",
      orderTotalCents: 1_200_000,
    };

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <AfterSalesCaseDrawer
            liveUserId="u_m1"
            merchantId="m_1"
            detail={detail}
            storefront={null}
            canReview
            canRefundRequest
            onNotify={vi.fn()}
            onClose={onClose}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const counterInput = screen.getByLabelText("协商还价金额 整批办公椅") as HTMLInputElement;
    expect(counterInput.value).toBe("800.00");
    fireEvent.change(counterInput, { target: { value: "600.00" } });

    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/当前填写的审核说明或协商还价金额尚未提交/),
    ).toBeTruthy();
  });

  it("decorates and validates mini-program negotiated compensation and counter-offer state", () => {
    const afterSalesView = require(path.join(mpRoot, "utils/afterSalesView.js"));

    const decorated = afterSalesView.decorateCase({
      id: "as_mp_1",
      orderId: "ord_mp_1",
      type: "REFUND_ONLY",
      resolutionMode: "NEGOTIATED_COMPENSATION",
      state: "COUNTER_OFFERED",
      allocation: { quantities: { ln_1: 0 }, cents: { ln_1: 80_000 }, freightCents: 0 },
      counterLineAmountsCents: { ln_1: 60_000 },
      assetClaims: [{ assetRef: "CHAIR-A", damagedQty: 5, agreedAmountCents: 80_000 }],
      reason: "5把椅子破损",
      evidenceIds: ["ev_1"],
      createdAt: "2026-12-12T08:00:00Z",
      timeline: [
        {
          occurredAt: "2026-12-12T08:05:00Z",
          actorRole: "MERCHANT",
          action: "MERCHANT_COUNTER_OFFERED",
          targetState: "COUNTER_OFFERED",
          note: "建议折价600元",
        },
      ],
    });
    expect(decorated.isCompensationMode).toBe(true);
    expect(decorated.resolutionModeText).toBe("协商折价赔偿（不退货）");
    expect(decorated.stateText).toBe("商家已还价 · 待确认");
    expect(decorated.counterAmountText).toBe("600.00");
    expect(decorated.canWithdraw).toBe(true);
    expect(decorated.timelineView[0].actionText).toBe("商家提出协商还价");

    const built = afterSalesView.validateAndBuildOpenPayload({
      orderId: "ord_mp_1",
      type: "REFUND_ONLY",
      resolutionMode: "NEGOTIATED_COMPENSATION",
      rows: [
        {
          id: "ln_1",
          canCompensate: true,
          remainingCents: 1_200_000,
          claimYuan: "800",
        },
      ],
      reason: "5把椅子破损折价",
      evidenceIds: ["ev_1"],
    });
    expect(built).toEqual({
      ok: true,
      payload: {
        orderId: "ord_mp_1",
        type: "REFUND_ONLY",
        resolutionMode: "NEGOTIATED_COMPENSATION",
        requestedLineAmountsCents: { ln_1: 80_000 },
        includeFreight: false,
        reason: "5把椅子破损折价",
        evidenceIds: ["ev_1"],
      },
    });
  });
});
