// @vitest-environment happy-dom

import { createRequire } from "node:module";
import path from "node:path";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import {
  resolveAccessContext,
  type AccessContext,
} from "../src/domain/accessControl";
import { resolveBuyerOrderStatus } from "../src/domain/buyerOrderView";
import {
  classifyErrorCode,
  resolveErrorMessage,
} from "../src/domain/errorCatalog";
import {
  deriveOrderStatusCode,
  isOrderAwaitingFreight,
  isOrderPaidActive,
  mapTradeOrder,
  orderPaymentStateFallbackLabel,
} from "../src/domain/orderModel";
import { ShippingPage } from "../src/pages/merchant/ShippingPage";
import { StoreSettingsPage } from "../src/pages/merchant/StoreSettingsPage";
import { BuyerOrdersTab } from "../src/pages/storefront/buyer-center/BuyerOrdersTab";
import { createKeyedActionGate } from "../src/pages/storefront/buyer-center/buyerCenterGuards";
import { CheckoutModal } from "../src/pages/storefront/CheckoutModal";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import type { LiveUser, Order } from "../src/types";

const requireCjs = createRequire(import.meta.url);
const mpErrors = requireCjs(
  path.resolve(__dirname, "../../mini-program/utils/errors.js"),
);
const mpCheckoutContext = requireCjs(
  path.resolve(__dirname, "../../mini-program/utils/checkoutContext.js"),
);
const mpOrderView = requireCjs(
  path.resolve(__dirname, "../../mini-program/utils/orderView.js"),
);
const mpListingAvail = requireCjs(
  path.resolve(__dirname, "../../mini-program/utils/listingAvailability.js"),
);
const mpFormat = requireCjs(
  path.resolve(__dirname, "../../mini-program/utils/format.js"),
);

const merchantOwnerUser: LiveUser = {
  id: "usr_m_owner",
  login: "merchant_owner",
  platformRoles: [],
  merchants: [
    {
      id: "mer_freight_01",
      name: "义乌重型设备仓",
      state: "ACTIVE",
      sellerType: "FACTORY",
      owner: true,
      roles: ["OWNER"],
      permissions: [
        "merchant.shop.edit",
        "merchant.order.read",
        "merchant.order.ship",
        "merchant.quote.reply",
        "merchant.pickup.verify",
      ],
    },
  ],
};

const merchantAccess: AccessContext = resolveAccessContext({
  workspace: "merchant",
  liveUser: merchantOwnerUser,
  currentMerchant: merchantOwnerUser.merchants[0],
});

const buyerUser: LiveUser = {
  id: "usr_buyer_p2",
  login: "buyer_p2",
  platformRoles: [],
  merchants: [],
};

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

describe("Slice-2B: Freight Modes, Negotiated Order Lock, and Clearance Disclosure Lock", () => {
  it("translates all 5 new Slice-2B error codes in Web errorCatalog and Mini-Program errors.js", () => {
    const newCodes = [
      "CLEARANCE_DISCLOSURE_ACK_REQUIRED",
      "INVALID_FREIGHT_POLICY",
      "INVALID_PURCHASE_PURPOSE",
      "ORDER_FREIGHT_NOT_CONFIRMABLE",
      "ORDER_FREIGHT_NOT_QUOTABLE",
    ] as const;

    for (const code of newCodes) {
      expect(classifyErrorCode(code)).not.toBe("SERVER");
      for (const surface of ["platform", "merchant", "buyer"] as const) {
        const msg = resolveErrorMessage(code, surface);
        expect(msg).toBeTruthy();
        expect(msg).toMatch(/[\u4e00-\u9fff]/);
      }
      const mpMsg = mpErrors.message(code, 422);
      expect(mpMsg).toMatch(/[\u4e00-\u9fff]/);
      expect(mpMsg).not.toBe("提交内容未通过校验，请核对填写项后重试");
    }
  });

  it("projects AWAITING_FREIGHT_QUOTE and AWAITING_FREIGHT_CONFIRM as non-payable cancellable states", () => {
    const quoteOrder = mapTradeOrder({
      id: "ord_neg_q1",
      merchantId: "mer_freight_01",
      state: "AWAITING_FREIGHT_QUOTE",
      paymentState: "UNPAID",
      goodsCents: 120000,
      freightCents: 0,
      totalCents: 120000,
      freightMode: "NEGOTIATED_FREIGHT",
      freightSettlement: "PREPAID_ONLINE",
      freightNote: "专车发运，买方自备叉车",
      purchasePurpose: "PERSONAL_USE",
      lines: [{ lineId: "l1", title: "二手冷柜", quantity: 1, goodsCents: 120000 }],
    });
    expect(quoteOrder.statusCode).toBe("AWAITING_FREIGHT_QUOTE");
    expect(quoteOrder.status).toBe("待核定运费");
    expect(isOrderAwaitingFreight(quoteOrder)).toBe(true);
    expect(isOrderPaidActive(quoteOrder)).toBe(false);
    expect(orderPaymentStateFallbackLabel(quoteOrder)).toBe("待核定运费");

    expect(
      deriveOrderStatusCode({
        state: "AWAITING_FREIGHT_CONFIRM",
        paymentState: "UNPAID",
        totalQuantity: 1,
        shippedQuantity: 0,
      }),
    ).toBe("AWAITING_FREIGHT_CONFIRM");

    const buyerQuoteView = resolveBuyerOrderStatus({
      state: "AWAITING_FREIGHT_QUOTE",
      paymentState: "UNPAID",
      totalCents: 120000,
      freightCents: 0,
    });
    expect(buyerQuoteView.canPay).toBe(false);
    expect(buyerQuoteView.canCancel).toBe(true);
    expect(buyerQuoteView.label).toBe("待商家核定运费");

    const buyerConfirmView = resolveBuyerOrderStatus({
      state: "AWAITING_FREIGHT_CONFIRM",
      paymentState: "UNPAID",
      totalCents: 138000,
      freightCents: 18000,
      freightNote: "含出库装车",
    });
    expect(buyerConfirmView.canPay).toBe(false);
    expect(buyerConfirmView.canCancel).toBe(true);
    expect(buyerConfirmView.label).toBe("待确认核定运费");
    expect(buyerConfirmView.paymentNotice?.text).toContain("180.00");
    expect(buyerConfirmView.paymentNotice?.text).toContain("1,380.00");
  });

  it("saves storefront negotiated freight policy via merchant.freightPolicy in StoreSettingsPage", async () => {
    const freightPayloads: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/shops/mer_freight_01")) {
        return Response.json({
          data: {
            merchantId: "mer_freight_01",
            sellerType: "FACTORY",
            shopName: "义乌重型设备仓",
            logoRef: "",
            intro: "工业清仓设备",
            servicePhone: "400-800-0011",
            pickupAddress: "义乌总仓",
            categories: ["EQUIPMENT"],
          },
        });
      }
      if (url.includes("/api/resources/storefronts/mer_freight_01")) {
        return Response.json({
          data: {
            id: "mer_freight_01",
            merchantId: "mer_freight_01",
            shopName: "义乌重型设备仓",
            freightConfig: {
              defaultPolicy: {
                mode: "NEGOTIATED_FREIGHT",
                handlingTerms: "原装卸条款",
              },
              listingPolicies: {},
            },
          },
        });
      }
      if (url.includes("view=pickupPoints")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (url.includes("/api/resources/merchants/mer_freight_01")) {
        return Response.json({
          data: {
            id: "mer_freight_01",
            legalName: "义乌重型设备有限公司",
            sellerType: "FACTORY",
            state: "ACTIVE",
            categories: ["EQUIPMENT"],
          },
        });
      }
      if (url.endsWith("/api/commands/merchant.freightPolicy")) {
        freightPayloads.push(
          JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        );
        return Response.json({
          txOutcome: "COMMITTED",
          data: { id: "mer_freight_01", merchantId: "mer_freight_01" },
        });
      }
      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    const onNotify = vi.fn();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <StoreSettingsPage
            merchantId="mer_freight_01"
            merchantName="义乌重型设备仓"
            merchantState="ACTIVE"
            liveUser={merchantOwnerUser}
            access={merchantAccess}
            onNotify={onNotify}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const freightTab = await screen.findByRole("tab", {
      name: "运费模式配置",
    });
    fireEvent.click(freightTab);

    const termsInput = (await screen.findByLabelText(
      "装卸条款说明",
    )) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(termsInput.value).toBe("原装卸条款");
    });

    fireEvent.change(termsInput, {
      target: { value: "整车直发，卖家负责装车，买家负责到厂卸货及吊装" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存店铺运费策略" }));

    await waitFor(() => {
      expect(freightPayloads).toHaveLength(1);
    });
    expect(freightPayloads[0]).toMatchObject({
      merchantId: "mer_freight_01",
      defaultPolicy: {
        mode: "NEGOTIATED_FREIGHT",
        handlingTerms: "整车直发，卖家负责装车，买家负责到厂卸货及吊装",
      },
    });
  });

  it("enforces clearance disclosure ack checkbox, submits purchasePurpose, and enters locked state for NEGOTIATED_FREIGHT", async () => {
    const queryClient = createAppQueryClient();

    const placePayloads: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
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
              listingId: "lot_clr_1",
              scene: "CLEARANCE",
              title: "二手商用双门冷柜",
              firstImage: "",
              quantity: 1,
              unit: "台",
              unitPriceCents: 200000,
              lineGoodsCents: 200000,
              availability: "AVAILABLE",
              available: true,
              disclosureSummary: "USED_EQUIPMENT｜侧面有轻微划痕",
            },
          ],
          merchantId: "mer_freight_01",
          shopName: "义乌重型设备仓",
          legalName: "义乌重型设备仓",
          servicePhone: "0579-88881234",
          pickupAddress: "义乌市国际陆港物流园8号",
          sellerType: "FACTORY",
          taxPolicy: {
            supportedInvoiceTypes: ["NORMAL"],
            priceTaxInclusive: true,
            freightInvoicable: true,
            issueLeadDays: 7,
          },
          scene: "CLEARANCE",
          requiresDisclosureAck: true,
          allowShip: true,
          allowPickup: false,
          deliveryConflict: false,
          defaultMethod: "SHIP",
          availablePickupPoints: [],
          blockedReason: "",
          pickupUnavailableReason: "",
          savedAddresses: [
            {
              id: "addr_p2",
              version: 1,
              receiver: "李采购",
              phone: "13957109988",
              address: "浙江省杭州市滨江区江南大道100号",
              isDefault: true,
              createdAt: "2026-12-10T08:00:00Z",
              updatedAt: "2026-12-10T08:00:00Z",
            },
          ],
        });
      }
      if (url.includes("/api/commands/checkout.preview")) {
        return Response.json({
          data: {
            id: "preview_neg_clr_1",
            merchantId: "mer_freight_01",
            scene: "CLEARANCE",
            goodsCents: 200000,
            freightCents: 0,
            totalCents: 200000,
            freightMode: "NEGOTIATED_FREIGHT",
            freightSettlement: "PREPAID_ONLINE",
            freightPendingConfirmation: true,
            handlingTerms: "整车发运，买方自备叉车",
            requiresDisclosureAck: true,
            disclosureSummaryDigest: "disc_abc1234567890",
            expiresAt: "2099-12-31T23:59:59Z",
            delivery: {
              method: "SHIP",
              receiver: "李采购",
              phone: "13957109988",
              address: "浙江省杭州市滨江区江南大道100号",
            },
            lines: [
              {
                lineId: "ln_1",
                listingId: "lot_clr_1",
                stockId: "stk_1",
                title: "二手商用双门冷柜",
                quantity: 1,
                goodsCents: 200000,
              },
            ],
            pricingBreakdown: [],
          },
        });
      }
      if (url.includes("/api/commands/order.place")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        placePayloads.push(body);
        return Response.json({
          data: {
            id: "ord_locked_neg_1",
            merchantId: "mer_freight_01",
            scene: "CLEARANCE",
            state: "AWAITING_FREIGHT_QUOTE",
            paymentState: "UNPAID",
            goodsCents: 200000,
            freightCents: 0,
            totalCents: 200000,
            freightMode: "NEGOTIATED_FREIGHT",
            freightSettlement: "PREPAID_ONLINE",
            freightNote: "整车发运，买方自备叉车",
            purchasePurpose: "PERSONAL_USE",
            disclosureAckDigest: "disc_abc1234567890",
            disclosureAckAt: "2026-12-12T10:00:00Z",
            delivery: {
              method: "SHIP",
              receiver: "李采购",
              phone: "13957109988",
              address: "浙江省杭州市滨江区江南大道100号",
            },
            lines: [
              {
                lineId: "ln_1",
                listingId: "lot_clr_1",
                stockId: "stk_1",
                title: "二手商用双门冷柜",
                quantity: 1,
                goodsCents: 200000,
              },
            ],
          },
        });
      }
      return Response.json({});
    });

    render(
      <QueryClientProvider client={queryClient}>
        <CheckoutModal
          user={buyerUser}
          selections={[{ listingId: "lot_clr_1", quantity: 1 }]}
          fromCart={false}
          onClose={() => undefined}
          onViewOrderInCenter={() => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByTestId("checkout-negotiated-freight-banner", undefined, {
        timeout: 5000,
      }),
    ).toBeTruthy();
    expect(screen.getByTestId("clearance-disclosure-ack-box")).toBeTruthy();

    // Select PERSONAL_USE
    fireEvent.click(screen.getByRole("radio", { name: /个人自用/ }));

    // Clicking submit without checking disclosure box must be blocked client-side
    fireEvent.click(
      screen.getByRole("button", { name: "提交锁单（待核运费）" }),
    );
    expect(
      await screen.findByText(/请先阅读并勾选确认清仓商品成色/),
    ).toBeTruthy();
    expect(placePayloads).toHaveLength(0);

    // Check disclosure checkbox and submit
    fireEvent.click(
      screen.getByLabelText("确认知悉清仓商品瑕疵与交接售后条款"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "提交锁单（待核运费）" }),
    );

    await waitFor(() => {
      expect(placePayloads).toHaveLength(1);
    });
    expect(placePayloads[0]).toMatchObject({
      purchasePurpose: "PERSONAL_USE",
      disclosureAcknowledged: true,
      expectedTotalCents: 200000,
      expectedPreviewId: "preview_neg_clr_1",
    });

    // Must land on locked-awaiting-freight confirmation screen, NOT payment step
    expect(
      await screen.findByText("锁单成功，已预占库存 · 等待商家核定运费"),
    ).toBeTruthy();
  });

  it("hides pickup tab when heavy clearance lacks pickup points (allowShip=true) and blocks checkout when pickup-only lacks points", async () => {
    const baseCtx = {
      lines: [
        {
          listingId: "lot_heavy_nopoint",
          scene: "CLEARANCE",
          title: "整批重型机床",
          firstImage: "",
          quantity: 1,
          unit: "批",
          unitPriceCents: 120000,
          lineGoodsCents: 120000,
          availability: "AVAILABLE",
          available: true,
          disclosureSummary: "USED_EQUIPMENT｜轻微磨损",
        },
      ],
      merchantId: "mer_freight_01",
      shopName: "义乌重型设备仓",
      legalName: "义乌重型设备仓",
      servicePhone: "0579-88881234",
      pickupAddress: "义乌市国际陆港物流园8号",
      sellerType: "FACTORY",
      taxPolicy: {
        supportedInvoiceTypes: ["NORMAL"],
        priceTaxInclusive: true,
        freightInvoicable: true,
        issueLeadDays: 7,
      },
      scene: "CLEARANCE",
      requiresDisclosureAck: false,
      deliveryConflict: false,
      availablePickupPoints: [],
      pickupUnavailableReason: "该整批重货暂无支持的自提网点",
      savedAddresses: [],
    };

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/health")) {
          return Response.json({ status: "UP", liveMode: false, pcStorefrontEnabled: true });
        }
        if (url.endsWith("/api/buyer/checkout-context")) {
          return Response.json({
            ...baseCtx,
            allowShip: true,
            allowPickup: false,
            defaultMethod: "SHIP",
            blockedReason: "",
          });
        }
        return Response.json({});
      });

    const qc1 = createAppQueryClient();
    const { unmount } = render(
      <QueryClientProvider client={qc1}>
        <CheckoutModal
          user={buyerUser}
          selections={[{ listingId: "lot_heavy_nopoint", quantity: 1 }]}
          fromCart={false}
          onClose={() => undefined}
          onViewOrderInCenter={() => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("整批重型机床")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /门店自提/ })).toBeNull();
    expect(screen.getByText("客服电话：0579-88881234")).toBeTruthy();
    unmount();

    fetchSpy.mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ status: "UP", liveMode: false, pcStorefrontEnabled: true });
      }
      if (url.endsWith("/api/buyer/checkout-context")) {
        return Response.json({
          ...baseCtx,
          allowShip: false,
          allowPickup: false,
          defaultMethod: "",
          blockedReason: "该整批重货暂无支持的自提网点",
        });
      }
      return Response.json({});
    });

    const qc2 = createAppQueryClient();
    render(
      <QueryClientProvider client={qc2}>
        <CheckoutModal
          user={buyerUser}
          selections={[{ listingId: "lot_heavy_nopoint", quantity: 1 }]}
          fromCart={false}
          onClose={() => undefined}
          onViewOrderInCenter={() => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    const blocked = await screen.findByTestId("checkout-unavailable-state");
    expect(blocked.textContent).toContain("该整批重货暂无支持的自提网点");
  });

  it("shows checkout-unavailable-state and calls onListingUnavailable (not delivery conflict) for a single unavailable listing", async () => {
    const onListingUnavailable = vi.fn();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ status: "UP", liveMode: false, pcStorefrontEnabled: true });
      }
      if (url.endsWith("/api/buyer/checkout-context")) {
        return Response.json({
          lines: [
            {
              listingId: "lst_suspended_01",
              scene: "WHOLESALE",
              title: "商品已下架或暂不可售",
              firstImage: "",
              quantity: 1,
              unit: "",
              unitPriceCents: 0,
              lineGoodsCents: 0,
              availability: "UNAVAILABLE",
              available: false,
              disclosureSummary: "",
            },
          ],
          merchantId: "mer_freight_01",
          shopName: "义乌重型设备仓",
          legalName: "义乌重型设备仓",
          servicePhone: "0579-88881234",
          pickupAddress: "义乌市国际陆港物流园8号",
          sellerType: "FACTORY",
          taxPolicy: {
            supportedInvoiceTypes: ["NORMAL"],
            priceTaxInclusive: true,
            freightInvoicable: true,
            issueLeadDays: 7,
          },
          scene: "WHOLESALE",
          requiresDisclosureAck: false,
          allowShip: false,
          allowPickup: false,
          deliveryConflict: false,
          defaultMethod: "",
          availablePickupPoints: [],
          blockedReason: "商品已下架或暂不可售",
          pickupUnavailableReason: "所选商品不支持自提",
          savedAddresses: [],
        });
      }
      return Response.json({});
    });

    const qc = createAppQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <CheckoutModal
          user={buyerUser}
          selections={[{ listingId: "lst_suspended_01", quantity: 1 }]}
          fromCart={false}
          onListingUnavailable={onListingUnavailable}
          onClose={() => undefined}
          onViewOrderInCenter={() => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    const unavailable = await screen.findByTestId("checkout-unavailable-state");
    expect(unavailable.textContent).toContain("商品已下架或暂不可售");
    expect(screen.queryByTestId("checkout-delivery-conflict")).toBeNull();
    expect(onListingUnavailable).toHaveBeenCalledTimes(1);
  });

  it("submits merchant order.quoteFreight in ShippingPage and buyer order.confirmFreight in BuyerOrdersTab", async () => {
    const quotePayloads: Array<Record<string, unknown>> = [];
    const confirmPayloads: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/commands/order.quoteFreight")) {
        quotePayloads.push(
          JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        );
        return Response.json({
          txOutcome: "COMMITTED",
          data: {
            id: "ord_quote_ui_1",
            merchantId: "mer_freight_01",
            scene: "CLEARANCE",
            state: "AWAITING_FREIGHT_CONFIRM",
            paymentState: "UNPAID",
            goodsCents: 200000,
            freightCents: 38000,
            totalCents: 238000,
            freightMode: "NEGOTIATED_FREIGHT",
            freightSettlement: "PREPAID_ONLINE",
            freightNote: "6.8米高栏专车直达",
            delivery: {
              method: "SHIP",
              receiver: "李采购",
              phone: "13957109988",
              address: "杭州滨江",
            },
            lines: [
              {
                lineId: "ln_1",
                listingId: "lot_clr_1",
                stockId: "stk_1",
                title: "二手冷柜",
                quantity: 1,
                goodsCents: 200000,
              },
            ],
          },
        });
      }
      if (url.endsWith("/api/commands/order.confirmFreight")) {
        confirmPayloads.push(
          JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        );
        return Response.json({
          txOutcome: "COMMITTED",
          data: {
            id: "ord_quote_ui_1",
            merchantId: "mer_freight_01",
            scene: "CLEARANCE",
            state: "PENDING_PAYMENT",
            paymentState: "UNPAID",
            goodsCents: 200000,
            freightCents: 38000,
            totalCents: 238000,
            delivery: {
              method: "SHIP",
              receiver: "李采购",
              phone: "13957109988",
              address: "杭州滨江",
            },
            lines: [
              {
                lineId: "ln_1",
                listingId: "lot_clr_1",
                stockId: "stk_1",
                title: "二手冷柜",
                quantity: 1,
                goodsCents: 200000,
              },
            ],
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const awaitingOrder: Order = {
      id: "ord_quote_ui_1",
      buyer: "李采购",
      merchant: "义乌重型设备仓",
      merchantId: "mer_freight_01",
      mode: "clearance",
      item: "二手冷柜 × 1",
      amount: 2000,
      goodsCents: 200000,
      freightCents: 0,
      totalCents: 200000,
      freightMode: "NEGOTIATED_FREIGHT",
      freightNote: "专车发运",
      statusCode: "AWAITING_FREIGHT_QUOTE",
      status: "待核定运费",
      state: "AWAITING_FREIGHT_QUOTE",
      paymentState: "UNPAID",
      createdAt: "2026-12-12 10:00",
      delivery: "物流",
      lines: [
        {
          id: "ln_1",
          listingId: "lot_clr_1",
          stockId: "stk_1",
          title: "二手冷柜",
          quantity: 1,
          shipped: 0,
          received: 0,
          amount: 2000,
        },
      ],
    };

    const queryClient = createAppQueryClient();
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_m_owner"
            merchantId="mer_freight_01"
            merchantName="义乌重型设备仓"
            orders={[awaitingOrder]}
            access={merchantAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByTestId("merchant-freight-quote-panel", undefined, {
        timeout: 5000,
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "录入核定运费" }));

    const freightInput = await screen.findByLabelText("核定运费金额");
    fireEvent.change(freightInput, { target: { value: "380.00" } });
    fireEvent.change(screen.getByLabelText("核定装卸条款"), {
      target: { value: "6.8米高栏专车直达" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "提交核定运费并通知买家" }),
    );

    await waitFor(() => {
      expect(quotePayloads).toHaveLength(1);
    });
    expect(quotePayloads[0]).toMatchObject({
      orderId: "ord_quote_ui_1",
      freightCents: 38000,
      handlingTerms: "6.8米高栏专车直达",
    });

    unmount();

    // Now buyer confirms freight in BuyerOrdersTab
    const actionGateRef = { current: createKeyedActionGate() };
    const onPayOrder = vi.fn();
    render(
      <BuyerOrdersTab
        actionGateRef={actionGateRef}
        initialOrderBucket="ALL"
        orders={[
          {
            id: "ord_quote_ui_1",
            version: 2,
            ownerId: "usr_buyer_p2",
            merchantId: "mer_freight_01",
            scene: "CLEARANCE",
            goodsCents: 200000,
            freightCents: 38000,
            totalCents: 238000,
            freightMode: "NEGOTIATED_FREIGHT",
            freightSettlement: "PREPAID_ONLINE",
            freightNote: "6.8米高栏专车直达",
            purchasePurpose: "PERSONAL_USE",
            state: "AWAITING_FREIGHT_CONFIRM",
            paymentState: "UNPAID",
            delivery: {
              method: "SHIP",
              receiver: "李采购",
              phone: "13957109988",
              address: "杭州滨江",
            },
            lines: [
              {
                lineId: "ln_1",
                listingId: "lot_clr_1",
                stockId: "stk_1",
                title: "二手冷柜",
                quantity: 1,
                goodsCents: 200000,
              },
            ],
          },
        ]}
        shipments={[]}
        shopsById={{}}
        paymentByOrderId={new Map()}
        latestVoucherByOrderId={new Map()}
        invoicesByOrder={new Map()}
        bucketCounts={{
          ALL: 1,
          PENDING_PAY: 1,
          PENDING_SHIP: 0,
          PENDING_RECEIVE: 0,
          PENDING_PICKUP: 0,
          EXCEPTION: 0,
          DONE: 0,
        }}
        pickupCodes={{}}
        quoteNowMs={Date.now()}
        ordersError={null}
        onReload={async () => undefined}
        onBackToMarket={() => undefined}
        onOpenShop={() => undefined}
        onOpenProductById={() => undefined}
        onCopyText={() => undefined}
        onPickupCodeLoaded={() => undefined}
        onPickupCodeError={() => undefined}
        onOpenTracking={() => undefined}
        onPayOrder={onPayOrder}
        onReorder={async () => undefined}
        onOpenInvoiceModal={() => undefined}
        onOpenAfterSales={() => undefined}
        onNotify={() => undefined}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "确认运费并去付款" }),
    );
    await waitFor(() => {
      expect(confirmPayloads).toHaveLength(1);
    });
    expect(confirmPayloads[0]).toEqual({
      orderId: "ord_quote_ui_1",
      accept: true,
      expectedTotalCents: 238000,
    });
    expect(onPayOrder).toHaveBeenCalledTimes(1);
  });

  it("projects freight collect, negotiated lock, and disclosure fields in mini-program utilities", () => {
    const patch = mpCheckoutContext.projectServerPreviewPatch({
      q: {
        id: "preview_mp_1",
        goodsCents: 50000,
        freightCents: 0,
        totalCents: 50000,
        freightMode: "FREIGHT_COLLECT",
        freightSettlement: "COLLECT_ON_DELIVERY",
        estimatedFreightMinCents: 8000,
        estimatedFreightMaxCents: 12000,
        freightNote: "德邦专线到付",
        requiresDisclosureAck: true,
        disclosureSummaryDigest: "disc_mp_1",
        delivery: { method: "SHIP", receiver: "王五", phone: "13800138000", address: "上海" },
        lines: [{ lineId: "l1", listingId: "lot_1", title: "清仓机床", quantity: 1, goodsCents: 50000 }],
      },
      payload: { delivery: { method: "SHIP" } },
      data: {
        sellerType: "FACTORY",
        shopName: "工厂仓",
        fulfillmentModes: ["COMPANY_WAREHOUSE"],
        method: "SHIP",
        previewItems: [{ listingId: "lot_1", title: "清仓机床", quantity: 1, unit: "台" }],
        selections: [{ listingId: "lot_1", quantity: 1 }],
      },
      prevShown: null,
      preserveCartNotice: false,
      uiHelper: mpFormat,
      buildDisclosureView: mpListingAvail.buildDisclosureView,
    });

    expect(patch.quote.isFreightCollect).toBe(true);
    expect(patch.quote.estimatedFreightRangeText).toBe("预估 ¥80.00 ~ ¥120.00");
    expect(patch.quote.requiresDisclosureAck).toBe(true);
    expect(patch.disclosureView.freightRule).toContain("专线运费到付");
    expect(patch.disclosureAcknowledged).toBe(false);

    const placeBody = mpCheckoutContext.buildPlaceOrderPayload(
      patch.quote,
      [{ listingId: "lot_1", quantity: 1 }],
      false,
      { purchasePurpose: "PERSONAL_USE", disclosureAcknowledged: true },
    );
    expect(placeBody.purchasePurpose).toBe("PERSONAL_USE");
    expect(placeBody.disclosureAcknowledged).toBe(true);

    const detail = mpOrderView.decorateOrderDetail(
      {
        id: "ord_mp_neg_1",
        state: "AWAITING_FREIGHT_CONFIRM",
        paymentState: "UNPAID",
        goodsCents: 50000,
        freightCents: 15000,
        totalCents: 65000,
        freightMode: "NEGOTIATED_FREIGHT",
        freightSettlement: "PREPAID_ONLINE",
        freightNote: "含装车费",
        purchasePurpose: "STORE_RESTOCK",
        disclosureAckAt: "2026-12-12T02:00:00Z",
        delivery: { method: "SHIP", receiver: "王五", phone: "13800138000", address: "上海" },
        lines: [{ lineId: "l1", title: "清仓机床", quantity: 1, goodsCents: 50000 }],
      },
      [],
    );
    expect(detail.stateText).toBe("待确认核定运费");
    expect(detail.awaitingFreightConfirm).toBe(true);
    expect(detail.purchasePurposeText).toBe("个体门店进货");
    expect(detail.disclosureAckAtText).toBe("2026-12-12 10:00");
    expect(detail.progressSteps[1]).toEqual({
      label: "待确认运费",
      status: "current",
    });
  });
});
