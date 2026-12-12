import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatAfterSalesSummary,
  resolveAfterSalesActionLabel,
} from "../src/domain/afterSalesTimeline";
import {
  BASE_ERROR_MESSAGES,
  classifyErrorCode,
  resolveErrorMessage,
} from "../src/domain/errorCatalog";
import {
  STATE_META,
  isAmountBasedResolutionMode,
  resolveCounterOfferSubmission,
  resolveResolutionModeLabel,
} from "../src/pages/merchant/after-sales/afterSalesModel";
import {
  parseYuanInputToCents,
  validateCompensationLineAmounts,
} from "../src/pages/storefront/aftersales/afterSalesOpenModel";
import { BuyerAfterSalesTab } from "../src/pages/storefront/buyer-center/BuyerAfterSalesTab";
import { createKeyedActionGate } from "../src/pages/storefront/buyer-center/buyerCenterGuards";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type { BuyerAfterSales, BuyerOrder } from "../src/pages/storefront/storefrontTypes";

const require = createRequire(import.meta.url);
const mpRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../mini-program",
);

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

  it("renders BuyerAfterSalesTab COUNTER_OFFERED actions and calls confirmAfterSalesCounter", async () => {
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

    fireEvent.click(screen.getByRole("button", { name: /接受协商金额/ }));
    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalledWith("as_counter_ui_1", true);
      expect(onReload).toHaveBeenCalled();
    });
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
