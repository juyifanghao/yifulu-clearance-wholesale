import { useRef, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ResolvedCommercialDisclosures } from "../src/domain/listingAvailability";
import { StorefrontRecoveryBanner } from "../src/pages/storefront/app/StorefrontRecoveryBanner";
import { CheckoutNoticesAndSummary } from "../src/pages/storefront/checkout/CheckoutNoticesAndSummary";
import { useCheckoutOrderSubmission } from "../src/pages/storefront/checkout/useCheckoutOrderSubmission";
import { executeCheckoutSubmit } from "../src/pages/storefront/checkoutTxController";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type {
  BuyerOrder,
  CheckoutQuoteView,
  CheckoutSelection,
} from "../src/pages/storefront/storefrontTypes";
import {
  readPendingCheckoutHandle,
  reconcilePendingCheckoutHandle,
  saveTxHandle,
  type CommandReceiptResult,
  type TxRecoveryHandle,
} from "../src/services/txRecoveryStore";
import type { LiveUser } from "../src/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

const TEST_USER: LiveUser = {
  id: "buyer-552",
  login: "buyer552",
  platformRoles: [],
  merchants: [],
};

const TEST_SELECTIONS: CheckoutSelection[] = [
  { listingId: "lst-1", quantity: 10 },
];

const TEST_QUOTE: CheckoutQuoteView = {
  id: "quote-stateless-1",
  merchantId: "mer-1",
  scene: "WHOLESALE",
  lines: [
    {
      lineId: "line-1",
      listingId: "lst-1",
      stockId: "stk-1",
      title: "保温收纳箱",
      quantity: 10,
      goodsCents: 10000,
    },
  ],
  delivery: {
    method: "SHIP",
    receiver: "王采购",
    phone: "13957106688",
    address: "杭州市滨江区江南大道588号",
  },
  goodsCents: 10000,
  freightCents: 0,
  totalCents: 10000,
  expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
};

const TEST_DISCLOSURES: ResolvedCommercialDisclosures = {
  sellerTypeKnown: true,
  effectiveSellerType: "MERCHANT",
  isSelfOperated: false,
  legalName: "义乌源头工厂",
  sellerAndPayeeText: "义乌源头工厂",
  fulfillmentText: "自有仓直发",
  mixedFulfillment: false,
  freightRuleText: "满额包邮",
  invoiceRuleText: "支持增值税电子发票",
};

const FORBIDDEN_JARGON = ["幂等凭证", "只读回执", "只读核对"];

function makeReceipt(
  overrides: Partial<CommandReceiptResult>,
): CommandReceiptResult {
  return {
    status: "NOT_FOUND",
    command: "order.place",
    idempotencyKey: "tx-key-552",
    resultId: null,
    resultType: null,
    resultState: null,
    committedAt: null,
    serverNow: "2026-12-12T00:00:00Z",
    quoteStatus: "UNKNOWN",
    ...overrides,
  };
}

function makeOrder(id = "ord-552"): BuyerOrder {
  return {
    id,
    version: 1,
    ownerId: TEST_USER.id,
    merchantId: "mer-1",
    scene: "WHOLESALE",
    lines: TEST_QUOTE.lines,
    goodsCents: 10000,
    freightCents: 0,
    totalCents: 10000,
    delivery: TEST_QUOTE.delivery,
    state: "WAIT_PAY",
    createdAt: "2026-12-12T00:00:00Z",
    updatedAt: "2026-12-12T00:00:00Z",
  } as BuyerOrder;
}

describe("B05 Checkout recovery (#552, #553, #557)", () => {
  it("reconcilePendingCheckoutHandle returns NOT_FOUND_UNCOMMITTED when receipt is NOT_FOUND with quoteStatus UNKNOWN or null", async () => {
    const handle = saveTxHandle({
      userId: TEST_USER.id,
      command: "order.place",
      key: "key-stateless-unknown",
      summary: "1 款商品",
    });
    expect(handle).not.toBeNull();

    const unknownOutcome = await reconcilePendingCheckoutHandle(
      TEST_USER.id,
      handle as TxRecoveryHandle,
      {
        queryCommandReceipt: vi.fn().mockResolvedValue(
          makeReceipt({
            idempotencyKey: "key-stateless-unknown",
            status: "NOT_FOUND",
            quoteStatus: "UNKNOWN",
          }),
        ),
        loadOrderDetail: vi.fn().mockResolvedValue(null),
      },
    );
    expect(unknownOutcome.outcome).toBe("NOT_FOUND_UNCOMMITTED");
    expect(readPendingCheckoutHandle(TEST_USER.id)?.key).toBe(
      "key-stateless-unknown",
    );

    const nullOutcome = await reconcilePendingCheckoutHandle(
      TEST_USER.id,
      handle as TxRecoveryHandle,
      {
        queryCommandReceipt: vi.fn().mockResolvedValue(
          makeReceipt({
            idempotencyKey: "key-stateless-unknown",
            status: "NOT_FOUND",
            quoteStatus: null,
          }),
        ),
        loadOrderDetail: vi.fn().mockResolvedValue(null),
      },
    );
    expect(nullOutcome.outcome).toBe("NOT_FOUND_UNCOMMITTED");
    expect(readPendingCheckoutHandle(TEST_USER.id)?.key).toBe(
      "key-stateless-unknown",
    );
  });

  it("executeCheckoutSubmit clears handle on fresh 401 REJECTED, but preserves handle on replay 401 (#553)", async () => {
    const unauthorizedRejected = Object.assign(new Error("登录已过期"), {
      status: 401,
      code: "UNAUTHORIZED",
      txOutcome: "REJECTED" as const,
    });

    const freshOutcome = await executeCheckoutSubmit({
      userId: TEST_USER.id,
      quoteId: "quote-fresh",
      placeOrder: vi.fn().mockRejectedValue(unauthorizedRejected),
    });
    expect(freshOutcome.outcome).toBe("REJECTED");
    expect(readPendingCheckoutHandle(TEST_USER.id)).toBeNull();

    const existing = saveTxHandle({
      userId: TEST_USER.id,
      command: "order.place",
      key: "key-replay-401",
      quoteId: "quote-replay",
      summary: "1 款商品",
    }) as TxRecoveryHandle;

    const replayOutcomeByStatus = await executeCheckoutSubmit({
      userId: TEST_USER.id,
      quoteId: "quote-replay",
      existingHandle: existing,
      placeOrder: vi.fn().mockRejectedValue(unauthorizedRejected),
    });
    expect(replayOutcomeByStatus.outcome).toBe("UNKNOWN");
    expect(readPendingCheckoutHandle(TEST_USER.id)?.key).toBe("key-replay-401");

    const codeOnlyUnauthorized = Object.assign(new Error("登录失效"), {
      code: "UNAUTHORIZED",
      txOutcome: "REJECTED" as const,
    });
    const replayOutcomeByCode = await executeCheckoutSubmit({
      userId: TEST_USER.id,
      quoteId: "quote-replay",
      existingHandle: existing,
      placeOrder: vi.fn().mockRejectedValue(codeOnlyUnauthorized),
    });
    expect(replayOutcomeByCode.outcome).toBe("UNKNOWN");
    expect(readPendingCheckoutHandle(TEST_USER.id)?.key).toBe("key-replay-401");
  });

  it("CheckoutNoticesAndSummary + useCheckoutOrderSubmission unblocks NOT_FOUND + UNKNOWN with replay and unlock (#552, #557)", async () => {
    saveTxHandle({
      userId: TEST_USER.id,
      command: "order.place",
      key: "key-modal-552",
      summary: "1 款商品",
    });

    const queryReceiptSpy = vi
      .spyOn(storefrontApi, "queryCommandReceipt")
      .mockResolvedValue(
        makeReceipt({
          idempotencyKey: "key-modal-552",
          status: "NOT_FOUND",
          quoteStatus: "UNKNOWN",
        }),
      );
    const placeOrderSpy = vi
      .spyOn(storefrontApi, "placeOrder")
      .mockResolvedValue(makeOrder("ord-replayed"));

    const requestServerPreview = vi.fn().mockResolvedValue({
      quote: TEST_QUOTE,
      priceChanged: false,
    });
    const onNotify = vi.fn();
    const onOrderCommitted = vi.fn();

    function CheckoutHarness() {
      const [error, setError] = useState("");
      const activeSelectionsRef = useRef<CheckoutSelection[]>(TEST_SELECTIONS);
      const submission = useCheckoutOrderSubmission({
        user: TEST_USER,
        fromCart: false,
        method: "SHIP",
        pickupPointCount: 0,
        pickupPointId: "",
        contact: {
          receiver: "王采购",
          phone: "13957106688",
          address: "杭州市滨江区江南大道588号",
        },
        activeSelectionsRef,
        quote: TEST_QUOTE,
        quotedSignature: "sig-1",
        currentSignature: "sig-1",
        negotiatedQuoteFailure: null,
        requestServerPreview,
        syncFromLatestCartAndRePreview: vi.fn().mockResolvedValue(undefined),
        onFallbackToListingPrice: vi.fn().mockResolvedValue(undefined),
        clearQuote: vi.fn(),
        clearDiffNotices: vi.fn(),
        setError,
        onListingUnavailableBlocked: vi.fn(),
        onPersistShipAddress: vi.fn(),
        onOrderCommitted,
        onViewOrderInCenter: vi.fn(),
        onNotify,
      });

      return (
        <CheckoutNoticesAndSummary
          shop={null}
          details={[]}
          activeSelections={TEST_SELECTIONS}
          quote={TEST_QUOTE}
          pricingLines={[]}
          method="SHIP"
          fromCart={false}
          previewLoading={false}
          submitting={submission.submitting}
          verifyingPending={submission.verifyingPending}
          negotiatedQuoteFailure={null}
          commercialDisclosures={TEST_DISCLOSURES}
          cartChangeNotice={null}
          priceDiffNotice={null}
          pendingHandle={submission.pendingHandle}
          canReplayActiveHandle={submission.canReplayActiveHandle}
          canUnlockActiveHandle={submission.canUnlockActiveHandle}
          error={error}
          displayGoodsCents={10000}
          displayFreightCents={0}
          displayTotalCents={10000}
          primaryAction={{ mode: "PLACE", label: "提交订单" }}
          onVerifyPendingOrder={() => void submission.handleVerifyPendingOrder()}
          onReplayActiveHandle={() => void submission.handleReplayActiveHandle()}
          onUnlockPendingHandle={submission.handleUnlockPendingHandle}
          onFallbackToListingPrice={vi.fn()}
          onPlaceOrder={() => void submission.handlePlaceOrder()}
          onClose={vi.fn()}
        />
      );
    }

    const { container } = render(<CheckoutHarness />);

    expect(screen.getByTestId("checkout-unknown-panel")).toBeTruthy();
    const primaryBtn = screen.getByRole("button", { name: "提交订单" });
    expect((primaryBtn as HTMLButtonElement).disabled).toBe(true);

    // Jargon check before verify
    for (const jargon of FORBIDDEN_JARGON) {
      expect(container.textContent).not.toContain(jargon);
    }

    fireEvent.click(screen.getByTestId("checkout-verify-btn"));

    await waitFor(() => {
      expect(queryReceiptSpy).toHaveBeenCalledWith(
        "order.place",
        "key-modal-552",
        undefined,
      );
      expect(screen.getByTestId("checkout-replay-btn")).toBeTruthy();
      expect(screen.getByTestId("checkout-unlock-btn")).toBeTruthy();
    });

    expect(screen.getByTestId("checkout-replay-btn").textContent).toBe(
      "重新提交订单",
    );
    expect(screen.getByTestId("checkout-unlock-btn").textContent).toBe(
      "解除锁定，重新结算",
    );
    expect(
      screen.getByText(
        "暂未查到该笔订单的提交记录，您可以直接重新提交，或解除锁定后重新确认价格下单。",
      ),
    ).toBeTruthy();

    // Jargon check after verify
    for (const jargon of FORBIDDEN_JARGON) {
      expect(container.textContent).not.toContain(jargon);
    }

    // Unlock clears localStorage handle and re-enables primary submit button
    fireEvent.click(screen.getByTestId("checkout-unlock-btn"));

    await waitFor(() => {
      expect(readPendingCheckoutHandle(TEST_USER.id)).toBeNull();
      expect(screen.queryByTestId("checkout-unknown-panel")).toBeNull();
    });
    expect(
      (screen.getByRole("button", { name: "提交订单" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    expect(onNotify).toHaveBeenCalledWith(
      "已解除锁定，请确认价格后重新下单",
      "info",
    );
    expect(requestServerPreview).toHaveBeenCalledWith(undefined, true, true);
    expect(placeOrderSpy).not.toHaveBeenCalled();
  });

  it("CheckoutNoticesAndSummary replay reuses original idempotency key even when handle has no quoteId", async () => {
    saveTxHandle({
      userId: TEST_USER.id,
      command: "order.place",
      key: "key-replay-reuse",
      summary: "1 款商品",
    });

    vi.spyOn(storefrontApi, "queryCommandReceipt").mockResolvedValue(
      makeReceipt({
        idempotencyKey: "key-replay-reuse",
        status: "NOT_FOUND",
        quoteStatus: "UNKNOWN",
      }),
    );
    const committedOrder = makeOrder("ord-replayed-2");
    const placeOrderSpy = vi
      .spyOn(storefrontApi, "placeOrder")
      .mockResolvedValue(committedOrder);
    const onOrderCommitted = vi.fn();

    function ReplayHarness() {
      const [error, setError] = useState("");
      const activeSelectionsRef = useRef<CheckoutSelection[]>(TEST_SELECTIONS);
      const submission = useCheckoutOrderSubmission({
        user: TEST_USER,
        fromCart: false,
        method: "SHIP",
        pickupPointCount: 0,
        pickupPointId: "",
        contact: {
          receiver: "王采购",
          phone: "13957106688",
          address: "杭州市滨江区江南大道588号",
        },
        activeSelectionsRef,
        quote: TEST_QUOTE,
        quotedSignature: "sig-1",
        currentSignature: "sig-1",
        negotiatedQuoteFailure: null,
        requestServerPreview: vi.fn().mockResolvedValue({
          quote: TEST_QUOTE,
          priceChanged: false,
        }),
        syncFromLatestCartAndRePreview: vi.fn().mockResolvedValue(undefined),
        onFallbackToListingPrice: vi.fn().mockResolvedValue(undefined),
        clearQuote: vi.fn(),
        clearDiffNotices: vi.fn(),
        setError,
        onListingUnavailableBlocked: vi.fn(),
        onPersistShipAddress: vi.fn(),
        onOrderCommitted,
        onViewOrderInCenter: vi.fn(),
        onNotify: vi.fn(),
      });

      return (
        <CheckoutNoticesAndSummary
          shop={null}
          details={[]}
          activeSelections={TEST_SELECTIONS}
          quote={TEST_QUOTE}
          pricingLines={[]}
          method="SHIP"
          fromCart={false}
          previewLoading={false}
          submitting={submission.submitting}
          verifyingPending={submission.verifyingPending}
          negotiatedQuoteFailure={null}
          commercialDisclosures={TEST_DISCLOSURES}
          cartChangeNotice={null}
          priceDiffNotice={null}
          pendingHandle={submission.pendingHandle}
          canReplayActiveHandle={submission.canReplayActiveHandle}
          canUnlockActiveHandle={submission.canUnlockActiveHandle}
          error={error}
          displayGoodsCents={10000}
          displayFreightCents={0}
          displayTotalCents={10000}
          primaryAction={{ mode: "PLACE", label: "提交订单" }}
          onVerifyPendingOrder={() => void submission.handleVerifyPendingOrder()}
          onReplayActiveHandle={() => void submission.handleReplayActiveHandle()}
          onUnlockPendingHandle={submission.handleUnlockPendingHandle}
          onFallbackToListingPrice={vi.fn()}
          onPlaceOrder={() => void submission.handlePlaceOrder()}
          onClose={vi.fn()}
        />
      );
    }

    render(<ReplayHarness />);
    fireEvent.click(screen.getByTestId("checkout-verify-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("checkout-replay-btn")).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId("checkout-replay-btn"));
    await waitFor(() => {
      expect(placeOrderSpy).toHaveBeenCalledTimes(1);
      expect(onOrderCommitted).toHaveBeenCalledWith(committedOrder, []);
    });
    expect(placeOrderSpy.mock.calls[0]?.[1]).toBe("key-replay-reuse");
    expect(readPendingCheckoutHandle(TEST_USER.id)).toBeNull();
  });

  it("StorefrontRecoveryBanner reveals unlock button on NOT_FOUND + UNKNOWN and contains zero dev jargon (#552, #557)", async () => {
    saveTxHandle({
      userId: TEST_USER.id,
      command: "order.place",
      key: "key-banner-552",
      summary: "2 款商品",
    });

    const queryReceiptSpy = vi
      .spyOn(storefrontApi, "queryCommandReceipt")
      .mockResolvedValue(
        makeReceipt({
          idempotencyKey: "key-banner-552",
          status: "NOT_FOUND",
          quoteStatus: "UNKNOWN",
        }),
      );
    const onNotify = vi.fn();
    const onOrderCommitted = vi.fn();

    function BannerHarness() {
      const activeUserIdRef = useRef<string | null>(TEST_USER.id);
      return (
        <StorefrontRecoveryBanner
          user={TEST_USER}
          hidden={false}
          sessionResetEpoch={0}
          activeUserIdRef={activeUserIdRef}
          onOrderCommitted={onOrderCommitted}
          onNotify={onNotify}
        />
      );
    }

    const { container } = render(<BannerHarness />);

    expect(screen.getByTestId("storefront-tx-recovery-banner")).toBeTruthy();
    expect(screen.getByTestId("storefront-tx-verify-btn").textContent).toBe(
      "查询提交结果",
    );
    expect(screen.queryByTestId("storefront-tx-replay-btn")).toBeNull();

    for (const jargon of FORBIDDEN_JARGON) {
      expect(container.textContent).not.toContain(jargon);
    }

    fireEvent.click(screen.getByTestId("storefront-tx-verify-btn"));

    await waitFor(() => {
      expect(queryReceiptSpy).toHaveBeenCalledWith(
        "order.place",
        "key-banner-552",
        undefined,
      );
      expect(screen.getByTestId("storefront-tx-replay-btn")).toBeTruthy();
    });

    expect(screen.getByTestId("storefront-tx-replay-btn").textContent).toBe(
      "解除锁定，重新结算",
    );
    expect(onNotify).toHaveBeenCalledWith(
      "暂未查到已生成的订单，可点击「解除锁定，重新结算」继续下单，或稍后再查询",
      "info",
    );

    for (const jargon of FORBIDDEN_JARGON) {
      expect(container.textContent).not.toContain(jargon);
    }

    fireEvent.click(screen.getByTestId("storefront-tx-replay-btn"));

    await waitFor(() => {
      expect(readPendingCheckoutHandle(TEST_USER.id)).toBeNull();
      expect(screen.queryByTestId("storefront-tx-recovery-banner")).toBeNull();
    });
    expect(onNotify).toHaveBeenCalledWith(
      "未查到已生成的订单，已解除锁定，请重新确认价格后下单",
      "info",
    );
  });
});
