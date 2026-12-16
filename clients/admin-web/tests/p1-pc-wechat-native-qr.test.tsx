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
  it("auto-generates Native QR SVG for non-self-operated shop, polls /api/wechat/query, and stops on PAID", async () => {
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
      .mockResolvedValueOnce({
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
      })
      .mockResolvedValueOnce({
        id: createdPayment.id,
        version: 2,
        ownerId: order.ownerId,
        merchantId: order.merchantId,
        orderId: order.id,
        channel: "WECHAT",
        payeeRef: "payee_factory_1",
        amountCents: order.totalCents,
        state: "SUCCEEDED",
        providerTradeNo: "WX_TX_NATIVE_01",
        paidAt: "2026-12-16T02:01:08Z",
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
      .mockResolvedValue({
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
    expect(nativePrepaySpy).toHaveBeenCalledWith(createdPayment.id);

    const svg = screen.getByTestId("wechat-native-qr-svg");
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.getAttribute("style")).toBeNull();
    expect(svg.querySelector("path")?.getAttribute("d")).toMatch(/^M/);
    expect(screen.getByText("请使用微信扫一扫完成支付")).toBeTruthy();
    expect(screen.getByTestId("wechat-native-refresh-btn")).toBeTruthy();
    expect(screen.getByTestId("wechat-native-sync-btn")).toBeTruthy();
    expect(screen.queryByText("对公银行转账")).toBeNull();

    // First 4s poll -> still PENDING
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    expect(queryPaySpy).toHaveBeenCalledTimes(1);
    expect(onPaymentCompleted).not.toHaveBeenCalled();

    // Second 4s poll -> SUCCEEDED -> triggers callbacks & stops polling
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    await waitFor(() => {
      expect(onPaymentCompleted).toHaveBeenCalledTimes(1);
    });
    expect(onOrderPaid).toHaveBeenCalledWith(order.id);
    expect(loadOrderSpy).toHaveBeenCalledWith(order.id);
    expect(onOrderUpdated).toHaveBeenCalled();

    // Further timer ticks must NOT continue polling after payment succeeded
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12000);
    });
    expect(queryPaySpy).toHaveBeenCalledTimes(2);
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
    expect(nativePrepaySpy).toHaveBeenCalledWith(simPayment.id);
    expect(screen.getByTestId("wechat-native-sandbox-badge").textContent).toBe(
      "模拟沙箱二维码（演示，不扣款）",
    );
    expect(screen.getByTestId("wechat-simulator-pay-btn")).toBeTruthy();
  });
});
