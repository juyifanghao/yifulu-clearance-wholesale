// @vitest-environment happy-dom
import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { CheckoutPaymentStep } from "../src/pages/storefront/checkout/CheckoutPaymentStep";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import { buyerClient } from "../src/services/buyerClient";
import type {
  BuyerOrder,
  BuyerPayment,
  ShopDetail,
} from "../src/pages/storefront/storefrontTypes";
import type { HealthStatus, LiveUser } from "../src/types";
import { generateQrSvg } from "../src/utils/qrSvg";

function makeOrder(overrides: Partial<BuyerOrder> = {}): BuyerOrder {
  return {
    id: "ord_native_qr_001",
    version: 1,
    ownerId: "u_pc_buyer_1",
    merchantId: "m_factory_1",
    scene: "WHOLESALE",
    lines: [],
    goodsCents: 35600,
    freightCents: 0,
    totalCents: 35600,
    delivery: {
      method: "SHIP",
      receiver: "李采购",
      phone: "13900139000",
      address: "浙江省杭州市上城区四季青批发市场 88 号",
    },
    state: "PENDING_PAYMENT",
    paymentState: "UNPAID",
    sellerType: "FACTORY",
    createdAt: "2026-12-16T02:00:00Z",
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

function makeUser(): LiveUser {
  return {
    id: "u_pc_buyer_1",
    login: "pc_buyer_01",
    platformRoles: [],
    merchants: [],
  };
}

function makeShop(overrides: Partial<ShopDetail> = {}): ShopDetail {
  return {
    merchantId: "m_factory_1",
    sellerType: "FACTORY",
    shopName: "义乌源头工厂直供店",
    ...overrides,
  };
}

function makeLiveWechatHealth(
  overrides: Partial<HealthStatus> = {},
): HealthStatus {
  return {
    status: "UP",
    liveMode: true,
    testPayments: false,
    bankTransfer: true,
    wechatPayments: true,
    wechatPaySimulator: false,
    wechatPayMode: "DIRECT",
    ...overrides,
  };
}

function makeSimulatorWechatHealth(
  overrides: Partial<HealthStatus> = {},
): HealthStatus {
  return {
    status: "UP",
    liveMode: false,
    testPayments: false,
    bankTransfer: true,
    wechatPayments: true,
    wechatPaySimulator: true,
    wechatPayMode: "SIMULATOR",
    ...overrides,
  };
}

function assertValidFinderPattern(
  modules: ReadonlyArray<ReadonlyArray<boolean>>,
  top: number,
  left: number,
) {
  for (let dr = 0; dr < 7; dr += 1) {
    for (let dc = 0; dc < 7; dc += 1) {
      const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const center = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      expect(modules[top + dr]?.[left + dc]).toBe(border || center);
    }
  }
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
});

describe("P1-A: Pure-TS ISO/IEC 18004 QR SVG generator (qrSvg.ts)", () => {
  it("generates deterministic QR matrix with valid finder, timing, dark module, and SVG path", () => {
    const payload = "weixin://wxpay/bizpayurl?pr=SIM_0123456789abcdef01234567";
    const first = generateQrSvg(payload);
    const second = generateQrSvg(payload);

    expect(first).toEqual(second);
    expect(first.version).toBeGreaterThanOrEqual(3);
    expect(first.version).toBeLessThanOrEqual(10);
    expect(first.size).toBe(first.version * 4 + 17);
    expect(first.modules.length).toBe(first.size);
    for (const row of first.modules) {
      expect(row.length).toBe(first.size);
    }

    // All three 7x7 finder patterns
    assertValidFinderPattern(first.modules, 0, 0);
    assertValidFinderPattern(first.modules, 0, first.size - 7);
    assertValidFinderPattern(first.modules, first.size - 7, 0);

    // Timing patterns on row 6 and col 6
    for (let i = 8; i < first.size - 8; i += 1) {
      expect(first.modules[6]?.[i]).toBe(i % 2 === 0);
      expect(first.modules[i]?.[6]).toBe(i % 2 === 0);
    }

    // Mandatory dark module at (4 * version + 9, 8)
    expect(first.modules[4 * first.version + 9]?.[8]).toBe(true);

    // Compact SVG path data matches dark modules
    expect(first.pathData.startsWith("M")).toBe(true);
    expect(first.pathData).toMatch(/^([M\d\s]+h\d+v1h-\d+z)+$/);
  });

  it("handles versions 1 through 10 and rejects empty or oversized payloads", () => {
    const v1 = generateQrSvg("hello");
    expect(v1.version).toBe(1);
    expect(v1.size).toBe(21);

    // Version 7+ (includes 18-bit version info blocks) and max capacity 213 bytes (V10-M)
    const v7Plus = generateQrSvg("A".repeat(120));
    expect(v7Plus.version).toBeGreaterThanOrEqual(7);
    expect(v7Plus.size).toBe(v7Plus.version * 4 + 17);
    assertValidFinderPattern(v7Plus.modules, 0, 0);

    const v10Max = generateQrSvg("x".repeat(213));
    expect(v10Max.version).toBe(10);
    expect(v10Max.size).toBe(57);

    expect(() => generateQrSvg("")).toThrow(RangeError);
    expect(() => generateQrSvg("x".repeat(214))).toThrow(RangeError);
  });
});

describe("P1-A: CheckoutPaymentStep WeChat Native QR flow", () => {
  it("auto-generates Native QR SVG with 4-module quiet zone for FACTORY shop, polls loadOrderDetail every 4s without hammering /api/wechat/query, and stops on PAID", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const order = makeOrder({ sellerType: "FACTORY" });
    const createdPayment: BuyerPayment = {
      id: "pay_wx_native_01",
      orderId: order.id,
      merchantId: order.merchantId,
      channel: "WECHAT",
      amountCents: order.totalCents,
      state: "PENDING",
    };

    const createPaySpy = vi
      .spyOn(storefrontApi, "createPayment")
      .mockResolvedValue(createdPayment);
    const nativePrepaySpy = vi
      .spyOn(storefrontApi, "prepareNativeWechatPay")
      .mockResolvedValue({
        codeUrl: "weixin://wxpay/bizpayurl?pr=LIVE_NATIVE_TEST_01",
        outTradeNo: "out_native_01",
        simulated: false,
        expiresAt: order.expiresAt ?? "2026-12-16T02:30:00Z",
      });
    const queryPaySpy = vi
      .spyOn(storefrontApi, "queryWechatPayment")
      .mockResolvedValue({
        id: createdPayment.id,
        version: 1,
        ownerId: order.ownerId,
        merchantId: order.merchantId,
        orderId: order.id,
        channel: "WECHAT",
        payeeRef: "payee_factory_1",
        amountCents: order.totalCents,
        state: "PENDING",
        providerTradeNo: null,
        paidAt: null,
        refundedCents: 0,
        voucherDeadlineAt: null,
        verificationDeadlineAt: null,
        prepayRequestedAt: "2026-12-16T02:01:00Z",
        claimMakerBy: null,
        claimMakerRef: null,
        claimMakerReceivedAt: null,
      });
    const loadOrderSpy = vi
      .spyOn(storefrontApi, "loadOrderDetail")
      .mockResolvedValueOnce({
        ...order,
        state: "PENDING_PAYMENT",
        paymentState: "UNPAID",
      })
      .mockResolvedValueOnce({
        ...order,
        state: "PAID",
        paymentState: "PAID",
      });

    const onOrderPaid = vi.fn();
    const onPaymentCompleted = vi.fn();
    const onOrderUpdated = vi.fn();
    const queryClient = createAppQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <CheckoutPaymentStep
          user={makeUser()}
          initialOrder={null}
          placedOrder={order}
          health={makeLiveWechatHealth()}
          shop={makeShop()}
          onShopLoaded={vi.fn()}
          onOrderUpdated={onOrderUpdated}
          onOrderPaid={onOrderPaid}
          onPaymentCompleted={onPaymentCompleted}
          onViewOrderInCenter={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("wechat-native-qr-svg")).toBeTruthy();
    });

    expect(createPaySpy).toHaveBeenCalledWith(order.id, "WECHAT");
    expect(nativePrepaySpy).toHaveBeenCalledWith(
      createdPayment.id,
      expect.any(AbortSignal),
    );

    const svg = screen.getByTestId("wechat-native-qr-svg");
    const expectedQr = generateQrSvg("weixin://wxpay/bizpayurl?pr=LIVE_NATIVE_TEST_01");
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.getAttribute("style")).toBeNull();
    expect(svg.getAttribute("viewBox")).toBe(
      `-4 -4 ${expectedQr.size + 8} ${expectedQr.size + 8}`,
    );
    const bgRect = svg.querySelector("rect");
    expect(bgRect?.getAttribute("x")).toBe("-4");
    expect(bgRect?.getAttribute("y")).toBe("-4");
    expect(bgRect?.getAttribute("width")).toBe(String(expectedQr.size + 8));
    expect(bgRect?.getAttribute("height")).toBe(String(expectedQr.size + 8));
    expect(svg.querySelector("path")?.getAttribute("d")).toMatch(/^M/);
    expect(screen.getByText("请使用微信扫一扫完成支付")).toBeTruthy();
    expect(screen.getByTestId("wechat-native-refresh-btn")).toBeTruthy();
    expect(screen.getByTestId("wechat-native-sync-btn")).toBeTruthy();
    expect(screen.queryByText("对公银行转账")).toBeNull();

    // First 4s poll -> read-only loadOrderDetail only (no /api/wechat/query call!)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    expect(loadOrderSpy).toHaveBeenCalledTimes(1);
    expect(loadOrderSpy).toHaveBeenCalledWith(order.id, expect.any(AbortSignal));
    expect(queryPaySpy).not.toHaveBeenCalled();
    expect(onPaymentCompleted).not.toHaveBeenCalled();

    // Second 4s poll -> loadOrderDetail returns PAID -> triggers callbacks & stops polling
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    await waitFor(() => {
      expect(onPaymentCompleted).toHaveBeenCalledTimes(1);
    });
    expect(loadOrderSpy).toHaveBeenCalledTimes(2);
    expect(queryPaySpy).not.toHaveBeenCalled();
    expect(onOrderPaid).toHaveBeenCalledWith(order.id);
    expect(onOrderUpdated).toHaveBeenCalled();

    // Further timer ticks must NOT continue polling after payment succeeded
    await act(async () => {
      await vi.advanceTimersByTimeAsync(24000);
    });
    expect(loadOrderSpy).toHaveBeenCalledTimes(2);
    expect(queryPaySpy).not.toHaveBeenCalled();
  });

  it("keeps polling interval intact across parent re-renders with fresh callbacks, triggers low-frequency /api/wechat/query on 6th poll, handles CLOSED, and surfaces manual sync 429/503 errors", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const order = makeOrder({
      id: "ord_native_qr_poll_rerender",
      sellerType: "MERCHANT",
    });
    const createdPayment: BuyerPayment = {
      id: "pay_wx_native_merchant_01",
      orderId: order.id,
      merchantId: order.merchantId,
      channel: "WECHAT",
      amountCents: order.totalCents,
      state: "PENDING",
    };

    const createPaySpy = vi
      .spyOn(storefrontApi, "createPayment")
      .mockResolvedValue(createdPayment);
    vi.spyOn(storefrontApi, "prepareNativeWechatPay").mockResolvedValue({
      codeUrl: "weixin://wxpay/bizpayurl?pr=MERCHANT_NATIVE_01",
      outTradeNo: "out_merchant_01",
      simulated: false,
      expiresAt: order.expiresAt ?? "2026-12-16T02:30:00Z",
    });
    const loadOrderSpy = vi
      .spyOn(storefrontApi, "loadOrderDetail")
      .mockResolvedValue({
        ...order,
        state: "PENDING_PAYMENT",
        paymentState: "UNPAID",
      });
    const queryPaySpy = vi
      .spyOn(storefrontApi, "queryWechatPayment")
      .mockRejectedValueOnce({
        status: 429,
        code: "RATE_LIMITED",
        message: "Too Many Requests",
      })
      .mockResolvedValueOnce({
        id: createdPayment.id,
        version: 2,
        ownerId: order.ownerId,
        merchantId: order.merchantId,
        orderId: order.id,
        channel: "WECHAT",
        payeeRef: "payee_merchant_1",
        amountCents: order.totalCents,
        state: "CLOSED",
        providerTradeNo: null,
        paidAt: null,
        refundedCents: 0,
        voucherDeadlineAt: null,
        verificationDeadlineAt: null,
        prepayRequestedAt: "2026-12-16T02:01:00Z",
        claimMakerBy: null,
        claimMakerRef: null,
        claimMakerReceivedAt: null,
      });

    const queryClient = createAppQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <CheckoutPaymentStep
          user={makeUser()}
          initialOrder={null}
          placedOrder={order}
          health={makeLiveWechatHealth()}
          shop={makeShop({ sellerType: "MERCHANT" })}
          onShopLoaded={vi.fn()}
          onOrderUpdated={vi.fn()}
          onOrderPaid={vi.fn()}
          onPaymentCompleted={vi.fn()}
          onViewOrderInCenter={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // MERCHANT sellerType auto-generates Native QR without manual click
    await waitFor(() => {
      expect(screen.getByTestId("wechat-native-qr-svg")).toBeTruthy();
    });
    expect(createPaySpy).toHaveBeenCalledWith(order.id, "WECHAT");

    // Manual sync surfaces 429 error instead of claiming "暂未查询到支付完成回执"
    const notifyFn = vi.fn();
    rerender(
      <QueryClientProvider client={queryClient}>
        <CheckoutPaymentStep
          user={makeUser()}
          initialOrder={null}
          placedOrder={order}
          health={makeLiveWechatHealth()}
          shop={makeShop({ sellerType: "MERCHANT" })}
          onShopLoaded={vi.fn()}
          onOrderUpdated={vi.fn()}
          onOrderPaid={vi.fn()}
          onPaymentCompleted={vi.fn()}
          onViewOrderInCenter={vi.fn()}
          onNotify={notifyFn}
        />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByTestId("wechat-native-sync-btn"));
    await waitFor(() => {
      expect(screen.getByText(/操作过于频繁，请稍候几秒再试/)).toBeTruthy();
    });
    expect(notifyFn).not.toHaveBeenCalledWith(
      expect.stringContaining("暂未查询到支付完成回执"),
      expect.anything(),
    );

    // Advance 3 polls (12s) -> 3 loadOrderDetail calls, 0 extra queryWechatPayment calls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12100);
    });
    expect(queryPaySpy).toHaveBeenCalledTimes(1);

    // Re-render parent with brand-new callback props at 12.1s: polling interval must NOT reset!
    const onOrderUpdatedFresh = vi.fn();
    rerender(
      <QueryClientProvider client={queryClient}>
        <CheckoutPaymentStep
          user={makeUser()}
          initialOrder={null}
          placedOrder={{ ...order }}
          health={makeLiveWechatHealth()}
          shop={makeShop({ sellerType: "MERCHANT" })}
          onShopLoaded={vi.fn()}
          onOrderUpdated={onOrderUpdatedFresh}
          onOrderPaid={vi.fn()}
          onPaymentCompleted={vi.fn()}
          onViewOrderInCenter={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // Advance 8s (polls 4 & 5 at 16s & 20s): still only loadOrderDetail, still no queryWechatPayment
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(queryPaySpy).toHaveBeenCalledTimes(1);

    // Advance 4s (poll 6 at 24s): triggers low-frequency queryWechatPayment -> returns CLOSED -> stops polling & shows error
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    await waitFor(() => {
      expect(queryPaySpy).toHaveBeenCalledTimes(2);
    });
    expect(queryPaySpy).toHaveBeenLastCalledWith(
      createdPayment.id,
      expect.any(AbortSignal),
    );
    expect(screen.getByText(/微信支付单已关闭/)).toBeTruthy();
    expect(onOrderUpdatedFresh).toHaveBeenCalled();

    const loadCallsAtClose = loadOrderSpy.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12000);
    });
    expect(loadOrderSpy.mock.calls.length).toBe(loadCallsAtClose);
    expect(queryPaySpy).toHaveBeenCalledTimes(2);
  });

  it("aborts in-flight native-prepay on order switch and never gets locked out from generating the next order QR", async () => {
    const order1 = makeOrder({ id: "ord_switch_1", sellerType: "FACTORY" });
    const order2 = makeOrder({ id: "ord_switch_2", sellerType: "MERCHANT" });

    let capturedSignal1: AbortSignal | undefined;
    let resolvePrepay1!: (value: {
      codeUrl: string;
      outTradeNo: string;
      simulated: boolean;
      expiresAt: string;
    }) => void;
    const prepay1Promise = new Promise<{
      codeUrl: string;
      outTradeNo: string;
      simulated: boolean;
      expiresAt: string;
    }>((resolve) => {
      resolvePrepay1 = resolve;
    });

    vi.spyOn(storefrontApi, "createPayment").mockImplementation(
      async (orderId) => ({
        id: `pay_${orderId}`,
        orderId,
        merchantId: "m_factory_1",
        channel: "WECHAT",
        amountCents: 35600,
        state: "PENDING",
      }),
    );
    const nativePrepaySpy = vi
      .spyOn(storefrontApi, "prepareNativeWechatPay")
      .mockImplementation((paymentId, signal) => {
        if (paymentId === "pay_ord_switch_1") {
          capturedSignal1 = signal;
          return prepay1Promise;
        }
        return Promise.resolve({
          codeUrl: "weixin://wxpay/bizpayurl?pr=ORDER_TWO_QR_99",
          outTradeNo: "out_ord_switch_2",
          simulated: false,
          expiresAt: order2.expiresAt ?? "2026-12-16T02:30:00Z",
        });
      });

    const queryClient = createAppQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <CheckoutPaymentStep
          user={makeUser()}
          initialOrder={null}
          placedOrder={order1}
          health={makeLiveWechatHealth()}
          shop={makeShop()}
          onShopLoaded={vi.fn()}
          onOrderUpdated={vi.fn()}
          onPaymentCompleted={vi.fn()}
          onViewOrderInCenter={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(nativePrepaySpy).toHaveBeenCalledWith(
        "pay_ord_switch_1",
        expect.any(AbortSignal),
      );
    });
    expect(capturedSignal1?.aborted).toBe(false);

    rerender(
      <QueryClientProvider client={queryClient}>
        <CheckoutPaymentStep
          user={makeUser()}
          initialOrder={null}
          placedOrder={order2}
          health={makeLiveWechatHealth()}
          shop={makeShop({ sellerType: "MERCHANT" })}
          onShopLoaded={vi.fn()}
          onOrderUpdated={vi.fn()}
          onPaymentCompleted={vi.fn()}
          onViewOrderInCenter={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(capturedSignal1?.aborted).toBe(true);
    await waitFor(() => {
      expect(screen.getByTestId("wechat-native-qr-svg")).toBeTruthy();
    });
    expect(nativePrepaySpy).toHaveBeenCalledWith(
      "pay_ord_switch_2",
      expect.any(AbortSignal),
    );

    // Late settlement of order 1 prepay must not clobber order 2 QR
    resolvePrepay1({
      codeUrl: "weixin://wxpay/bizpayurl?pr=STALE_ORDER_1",
      outTradeNo: "out_stale_1",
      simulated: false,
      expiresAt: order1.expiresAt ?? "2026-12-16T02:30:00Z",
    });
    const expectedQr2 = generateQrSvg("weixin://wxpay/bizpayurl?pr=ORDER_TWO_QR_99");
    expect(
      screen.getByTestId("wechat-native-qr-svg").getAttribute("viewBox"),
    ).toBe(`-4 -4 ${expectedQr2.size + 8} ${expectedQr2.size + 8}`);
  });

  it("blocks premature WECHAT payment creation while initialShopQuery is resolving sellerType for reopened order", async () => {
    const reopenedOrder = makeOrder({
      id: "ord_reopen_self_pending",
      merchantId: "m_self_wait",
      sellerType: undefined,
    });
    vi.spyOn(storefrontApi, "loadBuyerPayments").mockResolvedValue([]);
    let resolveShop!: (shop: ShopDetail) => void;
    const loadShopSpy = vi
      .spyOn(buyerClient, "loadShop")
      .mockImplementation(
        () =>
          new Promise<ShopDetail>((resolve) => {
            resolveShop = resolve;
          }),
      );
    const createPaySpy = vi.spyOn(storefrontApi, "createPayment");

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <CheckoutPaymentStep
          user={makeUser()}
          initialOrder={reopenedOrder}
          placedOrder={reopenedOrder}
          health={makeLiveWechatHealth({ bankTransfer: true })}
          shop={null}
          onShopLoaded={vi.fn()}
          onOrderUpdated={vi.fn()}
          onPaymentCompleted={vi.fn()}
          onViewOrderInCenter={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("正在同步订单已选支付方式…")).toBeTruthy();
    await waitFor(() => {
      expect(loadShopSpy).toHaveBeenCalledWith(
        "m_self_wait",
        expect.any(AbortSignal),
      );
    });
    expect(createPaySpy).not.toHaveBeenCalled();

    await act(async () => {
      resolveShop({
        merchantId: "m_self_wait",
        sellerType: "SELF_OPERATED",
        shopName: "自营旗舰仓",
      });
    });

    await waitFor(() => {
      expect(screen.getByText("对公银行转账")).toBeTruthy();
    });
    expect(createPaySpy).not.toHaveBeenCalled();
  });

  it("updates polling copy to prompt manual sync/refresh after reaching NATIVE_QR_MAX_POLLS", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const order = makeOrder({
      id: "ord_native_max_polls",
      sellerType: "FACTORY",
      expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    });
    const createdPayment: BuyerPayment = {
      id: "pay_wx_max_polls",
      orderId: order.id,
      merchantId: order.merchantId,
      channel: "WECHAT",
      amountCents: order.totalCents,
      state: "PENDING",
    };

    vi.spyOn(storefrontApi, "createPayment").mockResolvedValue(createdPayment);
    vi.spyOn(storefrontApi, "prepareNativeWechatPay").mockResolvedValue({
      codeUrl: "weixin://wxpay/bizpayurl?pr=MAX_POLLS_01",
      outTradeNo: "out_max_polls",
      simulated: false,
      expiresAt: order.expiresAt ?? "2026-12-16T04:00:00Z",
    });
    vi.spyOn(storefrontApi, "loadOrderDetail").mockResolvedValue({
      ...order,
      state: "PENDING_PAYMENT",
      paymentState: "UNPAID",
    });
    vi.spyOn(storefrontApi, "queryWechatPayment").mockResolvedValue({
      id: createdPayment.id,
      version: 1,
      ownerId: order.ownerId,
      merchantId: order.merchantId,
      orderId: order.id,
      channel: "WECHAT",
      payeeRef: "payee_factory_1",
      amountCents: order.totalCents,
      state: "PENDING",
      providerTradeNo: null,
      paidAt: null,
      refundedCents: 0,
      voucherDeadlineAt: null,
      verificationDeadlineAt: null,
      prepayRequestedAt: "2026-12-16T02:01:00Z",
      claimMakerBy: null,
      claimMakerRef: null,
      claimMakerReceivedAt: null,
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <CheckoutPaymentStep
          user={makeUser()}
          initialOrder={null}
          placedOrder={order}
          health={makeLiveWechatHealth()}
          shop={makeShop()}
          onShopLoaded={vi.fn()}
          onOrderUpdated={vi.fn()}
          onPaymentCompleted={vi.fn()}
          onViewOrderInCenter={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("wechat-native-qr-svg")).toBeTruthy();
    });
    expect(screen.getByTestId("wechat-native-poll-status").textContent).toContain(
      "每 4 秒自动同步到账状态",
    );

    for (let i = 0; i < 180; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000);
      });
    }

    await waitFor(() => {
      const statusText =
        screen.getByTestId("wechat-native-poll-status").textContent ?? "";
      expect(statusText).toContain("同步状态");
      expect(statusText).toContain("刷新二维码");
    });
  });

  it("renders sandbox QR preview alongside one-click simulator pay button and keeps bank transfer available for self-operated shops", async () => {
    const order = makeOrder({
      id: "ord_self_sim_01",
      merchantId: "m_self",
      sellerType: "SELF_OPERATED",
    });
    const simPayment: BuyerPayment = {
      id: "pay_wx_sim_01",
      orderId: order.id,
      merchantId: order.merchantId,
      channel: "WECHAT",
      amountCents: order.totalCents,
      state: "PENDING",
    };

    const createPaySpy = vi
      .spyOn(storefrontApi, "createPayment")
      .mockResolvedValue(simPayment);
    const nativePrepaySpy = vi
      .spyOn(storefrontApi, "prepareNativeWechatPay")
      .mockResolvedValue({
        codeUrl: "weixin://wxpay/bizpayurl?pr=SIM_out_sim_01",
        outTradeNo: "out_sim_01",
        simulated: true,
        expiresAt: order.expiresAt ?? "2026-12-16T02:30:00Z",
      });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <CheckoutPaymentStep
          user={makeUser()}
          initialOrder={null}
          placedOrder={order}
          health={makeSimulatorWechatHealth()}
          shop={makeShop({
            merchantId: "m_self",
            sellerType: "SELF_OPERATED",
            shopName: "易富路自营仓",
          })}
          onShopLoaded={vi.fn()}
          onOrderUpdated={vi.fn()}
          onPaymentCompleted={vi.fn()}
          onViewOrderInCenter={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // Self-operated shop with bank transfer keeps both options available until user picks a channel
    expect(screen.getByText("对公银行转账")).toBeTruthy();
    expect(screen.getByTestId("wechat-native-generate-btn")).toBeTruthy();
    expect(screen.getByTestId("wechat-simulator-pay-btn")).toBeTruthy();
    expect(createPaySpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("wechat-native-generate-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("wechat-native-qr-svg")).toBeTruthy();
    });
    expect(createPaySpy).toHaveBeenCalledWith(order.id, "WECHAT");
    expect(nativePrepaySpy).toHaveBeenCalledWith(
      simPayment.id,
      expect.any(AbortSignal),
    );
    expect(screen.getByTestId("wechat-native-sandbox-badge").textContent).toBe(
      "模拟沙箱二维码（演示，不扣款）",
    );
    expect(screen.getByTestId("wechat-simulator-pay-btn")).toBeTruthy();
  });
});
