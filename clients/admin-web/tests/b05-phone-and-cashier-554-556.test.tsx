import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { BuyerAddressBookPanel } from "../src/pages/storefront/BuyerAddressBookPanel";
import {
  isValidContactPhone,
  validateAddressDraft,
} from "../src/pages/storefront/address-book/addressBookFormModel";
import { CheckoutPaymentStep } from "../src/pages/storefront/checkout/CheckoutPaymentStep";
import { validateCheckoutDeliveryInput } from "../src/pages/storefront/checkout/checkoutQuotePricing";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import { buyerClient } from "../src/services/buyerClient";
import type {
  BuyerOrder,
  BuyerPayment,
  ShopDetail,
} from "../src/pages/storefront/storefrontTypes";
import type { HealthStatus, LiveUser } from "../src/types";

const INVALID_PHONES = ["-------", "abc@@@", "123456", "+-()   ", "12345"];
const VALID_PHONES = [
  "13800138000",
  "+86 138-0013-8000",
  "(0571) 88886666",
];

function makeOrder(overrides: Partial<BuyerOrder> = {}): BuyerOrder {
  return {
    id: "ord_cashier_556",
    version: 1,
    ownerId: "u_buyer_1",
    merchantId: "m_self",
    scene: "WHOLESALE",
    lines: [],
    goodsCents: 18000,
    freightCents: 0,
    totalCents: 18000,
    delivery: {
      method: "SHIP",
      receiver: "张三",
      phone: "13800138000",
      address: "浙江省杭州市上城区四季青市场 1 号",
    },
    state: "CREATED",
    paymentState: "UNPAID",
    sellerType: "SELF_OPERATED",
    createdAt: "2026-12-10T08:00:00Z",
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

function makeUser(): LiveUser {
  return {
    id: "u_buyer_1",
    login: "buyer1",
    platformRoles: [],
    merchants: [],
  };
}

function makeShop(): ShopDetail {
  return {
    merchantId: "m_self",
    sellerType: "SELF_OPERATED",
    shopName: "易富路自营仓",
  };
}

function makeHealth(overrides: Partial<HealthStatus> = {}): HealthStatus {
  return {
    status: "UP",
    liveMode: false,
    testPayments: true,
    bankTransfer: true,
    wechatPayments: true,
    wechatPaySimulator: true,
    wechatPayMode: "SIMULATOR",
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe("B05 #554: PC Web unified phone validation & address book protection", () => {
  it("accepts valid phones and rejects malformed phones in isValidContactPhone and validateAddressDraft", () => {
    for (const phone of INVALID_PHONES) {
      expect(isValidContactPhone(phone)).toBe(false);
      expect(
        validateAddressDraft({
          receiver: "张三",
          phone,
          address: "浙江省杭州市上城区四季青市场 1 号",
        }),
      ).toEqual({ ok: false, error: "请填写有效的收货人联系电话" });
    }

    for (const phone of VALID_PHONES) {
      expect(isValidContactPhone(phone)).toBe(true);
      expect(
        validateAddressDraft({
          receiver: "张三",
          phone,
          address: "浙江省杭州市上城区四季青市场 1 号",
        }).ok,
      ).toBe(true);
    }
  });

  it("rejects malformed phones in validateCheckoutDeliveryInput and accepts valid formats", () => {
    for (const phone of INVALID_PHONES) {
      expect(
        validateCheckoutDeliveryInput({
          contact: {
            receiver: "张三",
            phone,
            address: "浙江省杭州市上城区四季青市场 1 号",
          },
          method: "SHIP",
          pickupPointCount: 0,
          pickupPointId: "",
        }),
      ).toEqual({
        ok: false,
        message:
          "请填写有效的联系手机或固话号码（至少 7 位数字，仅支持数字及 + - ( ) 空格）",
      });
    }

    for (const phone of VALID_PHONES) {
      const res = validateCheckoutDeliveryInput({
        contact: {
          receiver: "张三",
          phone,
          address: "浙江省杭州市上城区四季青市场 1 号",
        },
        method: "SHIP",
        pickupPointCount: 0,
        pickupPointId: "",
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.contact.phone).toBe(phone.trim());
      }
    }
  });

  it("blocks invalid phones in BuyerAddressBookPanel before calling cloud saveBuyerAddress", async () => {
    const userId = "u_b05_addr_guard";
    vi.spyOn(buyerClient, "loadBuyerAddresses").mockResolvedValue([
      {
        id: "addr_existing",
        version: 1,
        receiver: "老客户",
        phone: "13800138000",
        address: "浙江省杭州市上城区九堡街道 88 号",
        isDefault: true,
        createdAt: "2026-12-10T08:00:00Z",
        updatedAt: "2026-12-10T08:00:00Z",
      },
    ]);
    const saveSpy = vi
      .spyOn(storefrontApi, "saveBuyerAddress")
      .mockResolvedValue({
        id: "addr_new",
        version: 1,
        receiver: "合法联系人",
        phone: "13800138000",
        address: "浙江省杭州市西湖区文三路 100 号",
        isDefault: false,
        createdAt: "2026-12-10T08:00:00Z",
        updatedAt: "2026-12-10T08:00:00Z",
      });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <BuyerAddressBookPanel userId={userId} onNotify={vi.fn()} />
      </QueryClientProvider>,
    );

    await screen.findByText("老客户");
    fireEvent.click(screen.getByRole("button", { name: "+ 新增收货地址" }));

    const receiverInput = screen.getByPlaceholderText("如：王主管 / 采购仓管");
    const phoneInput = screen.getByPlaceholderText("13800138000");
    const addressInput = screen.getByPlaceholderText(
      "如：浙江省杭州市上城区九堡四季青服装交易中心 A 区 208 室",
    );

    fireEvent.change(receiverInput, { target: { value: "异常手机号测试" } });
    fireEvent.change(addressInput, {
      target: { value: "浙江省杭州市西湖区文三路 100 号" },
    });

    for (const phone of INVALID_PHONES) {
      fireEvent.change(phoneInput, { target: { value: phone } });
      fireEvent.click(screen.getByRole("button", { name: "保存收货地址" }));
      expect(screen.getByText("请填写有效的收货人联系电话")).toBeTruthy();
      expect(saveSpy).not.toHaveBeenCalled();
    }

    fireEvent.change(phoneInput, { target: { value: VALID_PHONES[1] } });
    fireEvent.click(screen.getByRole("button", { name: "保存收货地址" }));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });
    expect(saveSpy).toHaveBeenCalledWith({
      id: "",
      receiver: "异常手机号测试",
      phone: VALID_PHONES[1],
      address: "浙江省杭州市西湖区文三路 100 号",
      isDefault: false,
    });
  });
});

describe("B05 #556 & #555: CheckoutPaymentStep lookup failure tolerance and WebP hint", () => {
  it("hides all payment entries on reopened-order payment lookup failure and recovers after retry", async () => {
    const order = makeOrder();
    const bankPayment: BuyerPayment = {
      id: "pay_bank_556",
      orderId: order.id,
      merchantId: order.merchantId,
      channel: "BANK",
      amountCents: order.totalCents,
      state: "PENDING",
    };

    const loadSpy = vi
      .spyOn(storefrontApi, "loadBuyerPayments")
      .mockRejectedValueOnce(new Error("HTTP 500 Internal Server Error"))
      .mockResolvedValueOnce([bankPayment]);

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <CheckoutPaymentStep
          user={makeUser()}
          initialOrder={order}
          placedOrder={order}
          health={makeHealth()}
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
      expect(screen.getByTestId("cashier-payment-lookup-error")).toBeTruthy();
    });
    expect(
      screen.getByText(
        "支付方式状态加载失败，暂无法确认该订单已选支付通道，请重试加载后再付款。",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("微信支付收银")).toBeNull();
    expect(screen.queryByText("对公银行转账")).toBeNull();

    const retryBtn = screen.getByTestId("cashier-payment-lookup-retry-btn");
    expect(retryBtn.textContent).toBe("重新加载支付方式");

    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(screen.queryByTestId("cashier-payment-lookup-error")).toBeNull();
      expect(screen.getByText("对公银行转账")).toBeTruthy();
    });

    expect(loadSpy).toHaveBeenCalledTimes(2);
    expect(loadSpy).toHaveBeenNthCalledWith(1, expect.any(AbortSignal), {
      orderId: order.id,
    });
    expect(loadSpy).toHaveBeenNthCalledWith(2, expect.any(AbortSignal), {
      orderId: order.id,
    });
    expect(screen.queryByText("微信支付收银")).toBeNull();
    expect(
      screen.getByText("支持 JPG / PNG / WebP，不超过 2MB"),
    ).toBeTruthy();
  });
});
