// @vitest-environment happy-dom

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
import { resolveCheckoutPrimaryAction } from "../src/domain/checkoutQuoteFallback";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { BuyerCenterView } from "../src/pages/storefront/BuyerCenterView";
import { CartDrawer } from "../src/pages/storefront/CartDrawer";
import { recordFootprintId } from "../src/pages/storefront/app/buyerQuickStorage";
import { BuyerAfterSalesTab } from "../src/pages/storefront/buyer-center/BuyerAfterSalesTab";
import { BuyerFrequentItemsTab } from "../src/pages/storefront/buyer-center/BuyerFrequentItemsTab";
import { BuyerInvoiceProfileForm } from "../src/pages/storefront/buyer-center/BuyerInvoiceProfileForm";
import { BuyerInvoicesTab } from "../src/pages/storefront/buyer-center/BuyerInvoicesTab";
import { createKeyedActionGate } from "../src/pages/storefront/buyer-center/buyerCenterGuards";
import { CheckoutConfirmStep } from "../src/pages/storefront/checkout/CheckoutConfirmStep";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type {
  BuyerAfterSales,
  BuyerOrder,
  CartMerchantGroup,
  CartView,
  CatalogItem,
  CheckoutQuoteView,
} from "../src/pages/storefront/storefrontTypes";
import { buildStorefrontCatalogQueryKey } from "../src/queries/storefrontQueries";
import type { LiveUser } from "../src/types";

configure({ asyncUtilTimeout: 8_000 });

let unregisterClient: (() => void) | null = null;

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

function createRegisteredQueryClient() {
  const qc = createAppQueryClient();
  unregisterClient = registerAppQueryClient(qc);
  return qc;
}

const BUYER_USER: LiveUser = {
  id: "u_batch3_buyer",
  login: "batch3_buyer",
  platformRoles: [],
  permissions: [],
  merchants: [],
  suppliers: [],
};

function makeGroup(
  merchantId: string,
  merchantName: string,
  listingId: string,
  title: string,
  options?: { canCheckout?: boolean; selectedCount?: number },
): CartMerchantGroup {
  const canCheckout = options?.canCheckout ?? true;
  const selectedCount = options?.selectedCount ?? 1;
  return {
    merchantId,
    merchantName,
    sellerType: "SELF_OPERATED",
    merchantActive: true,
    selectedCount,
    selectedGoodsCents: selectedCount > 0 ? 12000 : 0,
    canCheckout,
    mixedProgress: [],
    lines: [
      {
        listingId,
        merchantId,
        quantity: 2,
        seenVersion: 1,
        selected: selectedCount > 0,
        title,
        unit: "箱",
        minOrderQty: 2,
        purchaseStep: 1,
        unitPriceCents: 6000,
        lineSubtotalCents: 12000,
        available: 50,
        purchasable: true,
        statusCode: canCheckout ? "OK" : "BELOW_MINIMUM",
      },
    ],
  };
}

function makeCatalogItem(
  overrides: Partial<CatalogItem> & { id: string; title: string },
): CatalogItem {
  return {
    scene: "WHOLESALE",
    merchantId: "m_self",
    merchantName: "易富路自营总仓",
    sellerType: "SELF_OPERATED",
    available: 100,
    availability: "AVAILABLE",
    category: "PACKAGING",
    priceCents: 4500,
    unit: "箱",
    minOrderQty: 3,
    purchaseStep: 1,
    ...overrides,
  };
}

function mockEmptyBootstrapAndPreview(
  previewImpl: () => Promise<CheckoutQuoteView>,
  placeImpl?: () => Promise<BuyerOrder>,
) {
  const bootstrapSpy = vi
    .spyOn(storefrontApi, "loadBuyerCheckoutContext")
    .mockResolvedValue({
      lines: [
        {
          listingId: "lst_chk_1",
          scene: "WHOLESALE",
          title: "商用双层加厚纸箱",
          firstImage: "",
          quantity: 10,
          unit: "箱",
          unitPriceCents: 1000,
          lineGoodsCents: 10000,
          availability: "AVAILABLE",
          available: true,
          disclosureSummary: "",
        },
      ],
      merchantId: "m_self",
      shopName: "易富路自营总仓",
      legalName: "易富路自营总仓",
      servicePhone: "400-800-1688",
      pickupAddress: "杭州仓",
      sellerType: "SELF_OPERATED",
      taxPolicy: {
        supportedInvoiceTypes: ["NORMAL"],
        priceTaxInclusive: true,
        freightInvoicable: true,
        issueLeadDays: 7,
      },
      scene: "WHOLESALE",
      requiresDisclosureAck: false,
      allowShip: true,
      allowPickup: false,
      deliveryConflict: false,
      defaultMethod: "SHIP",
      availablePickupPoints: [],
      blockedReason: "",
      pickupUnavailableReason: "",
      savedAddresses: [],
    });
  const shopSpy = vi.spyOn(storefrontApi, "loadShop").mockResolvedValue({
    merchantId: "m_self",
    shopName: "易富路自营总仓",
    sellerType: "SELF_OPERATED",
    pickupPoints: [],
  });
  const previewSpy = vi
    .spyOn(storefrontApi, "previewCheckout")
    .mockImplementation(previewImpl);
  const placeSpy = placeImpl
    ? vi.spyOn(storefrontApi, "placeOrder").mockImplementation(placeImpl)
    : vi.spyOn(storefrontApi, "placeOrder").mockResolvedValue({
        id: "ord_batch3_1",
        version: 1,
        ownerId: BUYER_USER.id,
        merchantId: "m_self",
        scene: "WHOLESALE",
        state: "PENDING_PAYMENT",
        paymentState: "UNPAID",
        goodsCents: 10000,
        freightCents: 0,
        totalCents: 10000,
        delivery: {
          method: "SHIP",
          receiver: "林采购",
          phone: "13957108866",
          address: "杭州市滨江区江南大道588号",
        },
        lines: [],
      });
  return { bootstrapSpy, shopSpy, previewSpy, placeSpy };
}

beforeEach(() => {
  ensureDomObservers();
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  unregisterClient?.();
  unregisterClient = null;
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe("Batch 3 Module 5.1: CartDrawer secondary toolbar, sticky footer & empty-cart quick-add", () => {
  it("moves secondary actions beneath header and renders sticky bottom footer in single-shop mode", () => {
    const qc = createRegisteredQueryClient();
    const invalidLine = {
      listingId: "lst_invalid_1",
      merchantId: "m_self",
      quantity: 1,
      seenVersion: 1,
      selected: false,
      title: "已下架失效商品",
      unit: "件",
      minOrderQty: 1,
      purchaseStep: 1,
      unitPriceCents: 500,
      lineSubtotalCents: 500,
      available: 0,
      purchasable: false,
      statusCode: "UNPUBLISHED",
    };
    const singleGroup = makeGroup("m_self", "易富路自营总仓", "lst_ok_1", "在售纸箱");
    singleGroup.lines.push(invalidLine);

    const cart: CartView = {
      id: "cart_single",
      version: 2,
      ownerId: BUYER_USER.id,
      items: singleGroup.lines.map((l) => ({
        listingId: l.listingId,
        merchantId: l.merchantId,
        quantity: l.quantity,
        seenVersion: 1,
        selected: l.selected,
      })),
      merchantGroups: [singleGroup],
    };

    const onCheckoutGroup = vi.fn();

    render(
      <QueryClientProvider client={qc}>
        <CartDrawer
          open
          isLoggedIn
          cart={cart}
          loading={false}
          onClose={vi.fn()}
          onCartUpdated={vi.fn()}
          onReloadCart={vi.fn().mockResolvedValue(undefined)}
          onOpenShop={vi.fn()}
          onOpenProductById={vi.fn()}
          onCheckoutGroup={onCheckoutGroup}
          onOpenAuth={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const titleEl = screen.getByText("进货单");
    const headerBar = titleEl.closest("div.border-b");
    expect(headerBar).not.toBeNull();
    expect(within(headerBar as HTMLElement).queryByText("打印预算报批单")).toBeNull();

    expect(screen.getByRole("button", { name: "打印预算报批单" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "清理失效商品 (1)" }),
    ).toBeTruthy();

    const stickyFooter = screen.getByTestId("cart-drawer-sticky-footer");
    expect(within(stickyFooter).getByText(/已选 1 款/)).toBeTruthy();
    const checkoutButtons = screen.getAllByRole("button", { name: "去结算" });
    expect(checkoutButtons).toHaveLength(1);
    fireEvent.click(within(stickyFooter).getByRole("button", { name: "去结算" }));
    expect(onCheckoutGroup).toHaveBeenCalledTimes(1);
  });

  it("preserves per-group checkout footers when groups.length > 1", () => {
    const qc = createRegisteredQueryClient();
    const groupA = makeGroup("m_a", "商家A", "lst_a", "商品A");
    const groupB = makeGroup("m_b", "商家B", "lst_b", "商品B");
    const cart: CartView = {
      id: "cart_multi",
      version: 3,
      ownerId: BUYER_USER.id,
      items: [
        { listingId: "lst_a", merchantId: "m_a", quantity: 2, seenVersion: 1, selected: true },
        { listingId: "lst_b", merchantId: "m_b", quantity: 2, seenVersion: 1, selected: true },
      ],
      merchantGroups: [groupA, groupB],
    };

    render(
      <QueryClientProvider client={qc}>
        <CartDrawer
          open
          isLoggedIn
          cart={cart}
          loading={false}
          onClose={vi.fn()}
          onCartUpdated={vi.fn()}
          onReloadCart={vi.fn().mockResolvedValue(undefined)}
          onOpenShop={vi.fn()}
          onOpenProductById={vi.fn()}
          onCheckoutGroup={vi.fn()}
          onOpenAuth={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.queryByTestId("cart-drawer-sticky-footer")).toBeNull();
    expect(screen.getAllByRole("button", { name: "去结算" })).toHaveLength(2);
  });

  it("renders cached single-SKU wholesale candidates prioritized by footprints with zero extra HTTP requests and supports quick-add", async () => {
    const qc = createRegisteredQueryClient();
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const multiA = makeCatalogItem({ id: "lst_multi_1", title: "多规格A", spuId: "spu_multi" });
    const multiB = makeCatalogItem({ id: "lst_multi_2", title: "多规格B", spuId: "spu_multi" });
    const clearanceItem = makeCatalogItem({
      id: "lst_clr_1",
      title: "清仓冷柜",
      scene: "CLEARANCE",
      spuId: "spu_clr",
    });
    const soldOutItem = makeCatalogItem({
      id: "lst_out_1",
      title: "售罄耗材",
      available: 0,
      spuId: "spu_out",
    });
    const single1 = makeCatalogItem({ id: "lst_s1", title: "热销单款一", spuId: "spu_1", minOrderQty: 5 });
    const single2 = makeCatalogItem({ id: "lst_s2", title: "热销单款二", spuId: "spu_2", minOrderQty: 2 });
    const single3 = makeCatalogItem({ id: "lst_s3", title: "热销单款三", spuId: "spu_3", minOrderQty: 4 });
    const single4 = makeCatalogItem({ id: "lst_s4", title: "热销单款四", spuId: "spu_4", minOrderQty: 6 });
    const single5 = makeCatalogItem({ id: "lst_s5", title: "足迹优先单款五", spuId: "spu_5", minOrderQty: 8 });

    qc.setQueryData(buildStorefrontCatalogQueryKey({}), {
      pages: [
        {
          items: [
            multiA,
            multiB,
            clearanceItem,
            soldOutItem,
            single1,
            single2,
            single3,
            single4,
            single5,
          ],
          nextCursor: null,
        },
      ],
      pageParams: [null],
    });
    recordFootprintId("lst_s5", BUYER_USER.id);

    const updatedCart: CartView = {
      id: "cart_empty",
      version: 2,
      ownerId: BUYER_USER.id,
      items: [{ listingId: "lst_s5", merchantId: "m_self", quantity: 8, seenVersion: 1, selected: true }],
      merchantGroups: [makeGroup("m_self", "易富路自营总仓", "lst_s5", "足迹优先单款五")],
    };
    const addSpy = vi
      .spyOn(storefrontApi, "addItemsToCart")
      .mockResolvedValue(updatedCart);
    const onCartUpdated = vi.fn();
    const onNotify = vi.fn();
    const onOpenProductById = vi.fn();
    const onClose = vi.fn();

    render(
      <QueryClientProvider client={qc}>
        <CartDrawer
          open
          isLoggedIn
          cart={{
            id: "cart_empty",
            version: 1,
            ownerId: BUYER_USER.id,
            items: [],
            merchantGroups: [],
          }}
          loading={false}
          onClose={onClose}
          onCartUpdated={onCartUpdated}
          onReloadCart={vi.fn().mockResolvedValue(undefined)}
          onOpenShop={vi.fn()}
          onOpenProductById={onOpenProductById}
          onCheckoutGroup={vi.fn()}
          onOpenAuth={vi.fn()}
          onNotify={onNotify}
        />
      </QueryClientProvider>,
    );

    expect(fetchSpy).not.toHaveBeenCalled();

    const quickAddSection = screen.getByTestId("cart-empty-quick-add");
    expect(within(quickAddSection).getByText("近期浏览 / 热销快消快捷加购")).toBeTruthy();
    expect(within(quickAddSection).queryByText("多规格A")).toBeNull();
    expect(within(quickAddSection).queryByText("清仓冷柜")).toBeNull();
    expect(within(quickAddSection).queryByText("售罄耗材")).toBeNull();

    const addButtons = within(quickAddSection).getAllByRole("button", {
      name: "加入进货单",
    });
    expect(addButtons).toHaveLength(4);
    expect(within(quickAddSection).getByText("足迹优先单款五")).toBeTruthy();
    expect(within(quickAddSection).queryByText("热销单款四")).toBeNull();

    fireEvent.click(addButtons[0]);
    await waitFor(() => {
      expect(addSpy).toHaveBeenCalledWith([{ listingId: "lst_s5", quantity: 8 }]);
    });
    expect(onCartUpdated).toHaveBeenCalledWith(updatedCart);
    expect(onNotify).toHaveBeenCalledWith("已加入进货单", "success");

    fireEvent.click(within(quickAddSection).getByText("热销单款一"));
    expect(onClose).toHaveBeenCalled();
    expect(onOpenProductById).toHaveBeenCalledWith("lst_s1");
  });
});

describe("Batch 3 Module 5.2: Intuitive primary CTA, missing-field focus, 350ms debounce & fast-click freight safety", () => {
  it("resolveCheckoutPrimaryAction returns '提交订单' in initial unquoted state and keeps error/fallback labels intact", () => {
    expect(
      resolveCheckoutPrimaryAction({
        submitting: false,
        previewLoading: false,
        hasQuote: false,
        hasError: false,
        negotiatedQuoteFailed: false,
        hasCartChangeNotice: false,
        hasPriceDiffNotice: false,
        hasPendingHandle: false,
      }),
    ).toEqual({ mode: "REPREVIEW", label: "提交订单" });

    expect(
      resolveCheckoutPrimaryAction({
        submitting: false,
        previewLoading: false,
        hasQuote: false,
        hasError: true,
        negotiatedQuoteFailed: false,
        hasCartChangeNotice: false,
        hasPriceDiffNotice: false,
        hasPendingHandle: false,
      }),
    ).toEqual({ mode: "REPREVIEW", label: "重新计算价格" });

    expect(
      resolveCheckoutPrimaryAction({
        submitting: false,
        previewLoading: false,
        hasQuote: false,
        hasError: true,
        negotiatedQuoteFailed: true,
        hasCartChangeNotice: false,
        hasPriceDiffNotice: false,
        hasPendingHandle: false,
      }),
    ).toEqual({ mode: "FALLBACK_LISTING", label: "改按挂牌原价重新结算" });
  });

  it("focuses the first missing delivery input when clicking '提交订单' with incomplete fields", async () => {
    const qc = createRegisteredQueryClient();
    mockEmptyBootstrapAndPreview(async () => {
      throw new Error("should not preview when incomplete");
    });

    render(
      <QueryClientProvider client={qc}>
        <CheckoutConfirmStep
          user={BUYER_USER}
          selections={[{ listingId: "lst_chk_1", quantity: 10 }]}
          fromCart={false}
          health={{ status: "UP", liveMode: false }}
          shop={null}
          onShopLoaded={vi.fn()}
          onFallbackSellerType={vi.fn()}
          onMethodSync={vi.fn()}
          onClose={vi.fn()}
          onOrderCommitted={vi.fn()}
          onViewOrderInCenter={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const submitBtn = await screen.findByRole("button", { name: "提交订单" });
    const receiverInput = screen.getByPlaceholderText("请输入收货人姓名");
    const phoneInput = screen.getByPlaceholderText("请输入手机或固话号码");
    const addressInput = screen.getByPlaceholderText("省市区及街道门牌号");

    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(document.activeElement).toBe(receiverInput);
    });

    fireEvent.change(receiverInput, { target: { value: "林采购" } });
    fireEvent.click(screen.getByRole("button", { name: "提交订单" }));
    await waitFor(() => {
      expect(document.activeElement).toBe(phoneInput);
    });

    fireEvent.change(phoneInput, { target: { value: "13957108866" } });
    fireEvent.click(screen.getByRole("button", { name: "提交订单" }));
    await waitFor(() => {
      expect(document.activeElement).toBe(addressInput);
    });
  });

  it("auto-triggers 350ms debounced previewCheckout after filling valid SHIP delivery inputs without blur", async () => {
    const qc = createRegisteredQueryClient();
    const { previewSpy } = mockEmptyBootstrapAndPreview(async () => ({
      id: "q_debounced_1",
      merchantId: "m_self",
      scene: "WHOLESALE",
      goodsCents: 10000,
      freightCents: 1200,
      totalCents: 11200,
      expiresAt: "2099-12-31T23:59:59Z",
      delivery: {
        method: "SHIP",
        receiver: "林采购",
        phone: "13957108866",
        address: "杭州市滨江区江南大道588号",
      },
      lines: [
        {
          lineId: "ln_1",
          listingId: "lst_chk_1",
          stockId: "stk_1",
          title: "商用双层加厚纸箱",
          quantity: 10,
          goodsCents: 10000,
        },
      ],
    }));

    render(
      <QueryClientProvider client={qc}>
        <CheckoutConfirmStep
          user={BUYER_USER}
          selections={[{ listingId: "lst_chk_1", quantity: 10 }]}
          fromCart={false}
          health={{ status: "UP", liveMode: false }}
          shop={null}
          onShopLoaded={vi.fn()}
          onFallbackSellerType={vi.fn()}
          onMethodSync={vi.fn()}
          onClose={vi.fn()}
          onOrderCommitted={vi.fn()}
          onViewOrderInCenter={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const receiverInput = await screen.findByPlaceholderText("请输入收货人姓名");
    const phoneInput = screen.getByPlaceholderText("请输入手机或固话号码");
    const addressInput = screen.getByPlaceholderText("省市区及街道门牌号");

    vi.useFakeTimers();
    fireEvent.change(receiverInput, { target: { value: "林采购" } });
    fireEvent.change(phoneInput, { target: { value: "13957108866" } });
    fireEvent.change(addressInput, {
      target: { value: "杭州市滨江区江南大道588号" },
    });

    await act(async () => {
      vi.advanceTimersByTime(250);
    });
    expect(previewSpy).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    vi.useRealTimers();

    await waitFor(() => {
      expect(previewSpy).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText("¥12.00")).toBeTruthy();
  });

  it("stops for confirmation on fast-click when preview adds shipping freight, and seamlessly places order when totalCents is unchanged", async () => {
    const qc1 = createRegisteredQueryClient();
    const notifyFreight = vi.fn();
    const { previewSpy: previewFreightSpy, placeSpy: placeFreightSpy } =
      mockEmptyBootstrapAndPreview(async () => ({
        id: "q_fast_freight",
        merchantId: "m_self",
        scene: "WHOLESALE",
        goodsCents: 10000,
        freightCents: 1500,
        totalCents: 11500,
        expiresAt: "2099-12-31T23:59:59Z",
        delivery: {
          method: "SHIP",
          receiver: "林采购",
          phone: "13957108866",
          address: "杭州市滨江区江南大道588号",
        },
        lines: [
          {
            lineId: "ln_1",
            listingId: "lst_chk_1",
            stockId: "stk_1",
            title: "商用双层加厚纸箱",
            quantity: 10,
            goodsCents: 10000,
          },
        ],
      }));

    const { unmount } = render(
      <QueryClientProvider client={qc1}>
        <CheckoutConfirmStep
          user={BUYER_USER}
          selections={[{ listingId: "lst_chk_1", quantity: 10 }]}
          fromCart={false}
          health={{ status: "UP", liveMode: false }}
          shop={null}
          onShopLoaded={vi.fn()}
          onFallbackSellerType={vi.fn()}
          onMethodSync={vi.fn()}
          onClose={vi.fn()}
          onOrderCommitted={vi.fn()}
          onViewOrderInCenter={vi.fn()}
          onNotify={notifyFreight}
        />
      </QueryClientProvider>,
    );

    const receiver1 = await screen.findByPlaceholderText("请输入收货人姓名");
    fireEvent.change(receiver1, { target: { value: "林采购" } });
    fireEvent.change(screen.getByPlaceholderText("请输入手机或固话号码"), {
      target: { value: "13957108866" },
    });
    fireEvent.change(screen.getByPlaceholderText("省市区及街道门牌号"), {
      target: { value: "杭州市滨江区江南大道588号" },
    });

    fireEvent.click(screen.getByRole("button", { name: "提交订单" }));

    await waitFor(() => {
      expect(previewFreightSpy).toHaveBeenCalledTimes(1);
      expect(notifyFreight).toHaveBeenCalledWith(
        "运费与应付总额已核定，请确认金额后提交订单",
        "info",
      );
    });
    expect(placeFreightSpy).not.toHaveBeenCalled();

    unmount();
    unregisterClient?.();
    unregisterClient = null;
    vi.restoreAllMocks();

    // Case B: Free shipping (totalCents === estimatedGoodsCents) seamlessly submits in one click
    const qc2 = createRegisteredQueryClient();
    const onOrderCommitted = vi.fn();
    const { previewSpy: previewFreeSpy, placeSpy: placeFreeSpy } =
      mockEmptyBootstrapAndPreview(async () => ({
        id: "q_fast_free",
        merchantId: "m_self",
        scene: "WHOLESALE",
        goodsCents: 10000,
        freightCents: 0,
        totalCents: 10000,
        expiresAt: "2099-12-31T23:59:59Z",
        delivery: {
          method: "SHIP",
          receiver: "林采购",
          phone: "13957108866",
          address: "杭州市滨江区江南大道588号",
        },
        lines: [
          {
            lineId: "ln_1",
            listingId: "lst_chk_1",
            stockId: "stk_1",
            title: "商用双层加厚纸箱",
            quantity: 10,
            goodsCents: 10000,
          },
        ],
      }));

    render(
      <QueryClientProvider client={qc2}>
        <CheckoutConfirmStep
          user={BUYER_USER}
          selections={[{ listingId: "lst_chk_1", quantity: 10 }]}
          fromCart={false}
          health={{ status: "UP", liveMode: false }}
          shop={null}
          onShopLoaded={vi.fn()}
          onFallbackSellerType={vi.fn()}
          onMethodSync={vi.fn()}
          onClose={vi.fn()}
          onOrderCommitted={onOrderCommitted}
          onViewOrderInCenter={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const receiver2 = await screen.findByPlaceholderText("请输入收货人姓名");
    fireEvent.change(receiver2, { target: { value: "林采购" } });
    fireEvent.change(screen.getByPlaceholderText("请输入手机或固话号码"), {
      target: { value: "13957108866" },
    });
    fireEvent.change(screen.getByPlaceholderText("省市区及街道门牌号"), {
      target: { value: "杭州市滨江区江南大道588号" },
    });

    fireEvent.click(screen.getByRole("button", { name: "提交订单" }));

    await waitFor(() => {
      expect(previewFreeSpy).toHaveBeenCalledTimes(1);
      expect(placeFreeSpy).toHaveBeenCalledTimes(1);
      expect(onOrderCommitted).toHaveBeenCalledTimes(1);
    });
  });

  it("stops for confirmation on fast-click when preview reveals NEGOTIATED_FREIGHT even if totalCents equals estimatedGoodsCents", async () => {
    const qc = createRegisteredQueryClient();
    const onNotify = vi.fn();
    const { previewSpy, placeSpy } = mockEmptyBootstrapAndPreview(async () => ({
      id: "q_fast_negotiated",
      merchantId: "m_self",
      scene: "CLEARANCE",
      goodsCents: 10000,
      freightCents: 0,
      totalCents: 10000,
      freightMode: "NEGOTIATED_FREIGHT",
      freightSettlement: "PREPAID_ONLINE",
      freightPendingConfirmation: true,
      expiresAt: "2099-12-31T23:59:59Z",
      delivery: {
        method: "SHIP",
        receiver: "林采购",
        phone: "13957108866",
        address: "杭州市滨江区江南大道588号",
      },
      lines: [
        {
          lineId: "ln_1",
          listingId: "lst_chk_1",
          stockId: "stk_1",
          title: "商用双层加厚纸箱",
          quantity: 10,
          goodsCents: 10000,
        },
      ],
    }));

    render(
      <QueryClientProvider client={qc}>
        <CheckoutConfirmStep
          user={BUYER_USER}
          selections={[{ listingId: "lst_chk_1", quantity: 10 }]}
          fromCart={false}
          health={{ status: "UP", liveMode: false }}
          shop={null}
          onShopLoaded={vi.fn()}
          onFallbackSellerType={vi.fn()}
          onMethodSync={vi.fn()}
          onClose={vi.fn()}
          onOrderCommitted={vi.fn()}
          onViewOrderInCenter={vi.fn()}
          onNotify={onNotify}
        />
      </QueryClientProvider>,
    );

    const receiver = await screen.findByPlaceholderText("请输入收货人姓名");
    fireEvent.change(receiver, { target: { value: "林采购" } });
    fireEvent.change(screen.getByPlaceholderText("请输入手机或固话号码"), {
      target: { value: "13957108866" },
    });
    fireEvent.change(screen.getByPlaceholderText("省市区及街道门牌号"), {
      target: { value: "杭州市滨江区江南大道588号" },
    });

    fireEvent.click(screen.getByRole("button", { name: "提交订单" }));

    await waitFor(() => {
      expect(previewSpy).toHaveBeenCalledTimes(1);
      expect(onNotify).toHaveBeenCalledWith(
        "运费与应付总额已核定，请确认金额后提交订单",
        "info",
      );
    });
    expect(placeSpy).not.toHaveBeenCalled();
    expect(
      await screen.findByRole("button", { name: "提交锁单（待核运费）" }),
    ).toBeTruthy();
  });
});

describe("Batch 3 Module 6: Buyer Center segmented radios, unified empty states, after-sales filter pills & loading skeleton", () => {
  it("BuyerInvoiceProfileForm renders accessible radiogroup/radio pills without native select", () => {
    const gateRef = { current: createKeyedActionGate() };
    gateRef.current.activate();

    render(
      <BuyerInvoiceProfileForm
        actionGateRef={gateRef}
        onSaved={vi.fn().mockResolvedValue(undefined)}
        onNotify={vi.fn()}
      />,
    );

    expect(screen.queryAllByRole("combobox")).toHaveLength(0);
    expect(screen.getByRole("radiogroup", { name: "发票类型" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "抬头类型" })).toBeTruthy();

    const specialRadio = screen.getByRole("radio", { name: "增值税专用发票" });
    fireEvent.click(specialRadio);
    expect(specialRadio.getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByRole("radiogroup", { name: "抬头类型" })).toBeNull();
  });

  it("BuyerInvoicesTab & BuyerFrequentItemsTab render consistent SF_STATE_BOX empty states and CTAs", () => {
    const gateRef = { current: createKeyedActionGate() };
    const { unmount } = render(
      <BuyerInvoicesTab
        actionGateRef={gateRef}
        profiles={[]}
        invoices={[]}
        invoicesError={null}
        profilesError={null}
        onOpenInvoiceModal={vi.fn()}
        onReload={vi.fn().mockResolvedValue(undefined)}
        onNotify={vi.fn()}
      />,
    );

    expect(screen.getByText("暂无常用开票抬头")).toBeTruthy();
    expect(screen.getByText("暂无开票申请记录")).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "+ 新增开票抬头" }).length,
    ).toBeGreaterThanOrEqual(2);
    unmount();

    const qc = createRegisteredQueryClient();
    qc.setQueryData(
      ["buyer", BUYER_USER.id, "frequent-items", { scene: "" }],
      { items: [] },
    );
    const onBackToMarket = vi.fn();
    render(
      <QueryClientProvider client={qc}>
        <BuyerFrequentItemsTab
          userId={BUYER_USER.id}
          onOpenProductById={vi.fn()}
          onOpenShop={vi.fn()}
          onBackToMarket={onBackToMarket}
          onReorder={vi.fn().mockResolvedValue(undefined)}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText("暂无常购商品")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "去逛商城选品" }));
    expect(onBackToMarket).toHaveBeenCalledTimes(1);
  });

  it("BuyerAfterSalesTab renders empty state CTA and status filter capsule pills with empty-bucket reset", () => {
    const gateRef = { current: createKeyedActionGate() };
    const onBackToOrders = vi.fn();
    const { rerender } = render(
      <BuyerAfterSalesTab
        actionGateRef={gateRef}
        afterSales={[]}
        afterSalesError={null}
        onReload={vi.fn().mockResolvedValue(undefined)}
        onBackToOrders={onBackToOrders}
        onNotify={vi.fn()}
      />,
    );

    expect(screen.getByText("暂无售后与退款记录")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "前往我的订单" }));
    expect(onBackToOrders).toHaveBeenCalledTimes(1);

    const cases: BuyerAfterSales[] = [
      {
        id: "as_pending_1",
        version: 1,
        ownerId: BUYER_USER.id,
        merchantId: "m_1",
        orderId: "ord_1",
        type: "REFUND_ONLY",
        reason: "申请原因一",
        state: "APPLIED",
      },
      {
        id: "as_return_1",
        version: 1,
        ownerId: BUYER_USER.id,
        merchantId: "m_1",
        orderId: "ord_2",
        type: "RETURN_REFUND",
        reason: "申请原因二",
        state: "RETURN_REQUIRED",
      },
      {
        id: "as_done_1",
        version: 1,
        ownerId: BUYER_USER.id,
        merchantId: "m_1",
        orderId: "ord_3",
        type: "REFUND_ONLY",
        reason: "申请原因三",
        state: "REFUNDED",
      },
    ];

    rerender(
      <BuyerAfterSalesTab
        actionGateRef={gateRef}
        afterSales={cases}
        afterSalesError={null}
        onReload={vi.fn().mockResolvedValue(undefined)}
        onBackToOrders={onBackToOrders}
        onNotify={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "全部 (3)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "待处理/协商中 (1)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "待退货寄回 (1)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "平台介入中 (0)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "已完结 (1)" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "待退货寄回 (1)" }));
    expect(screen.getByText("申请原因二")).toBeTruthy();
    expect(screen.queryByText("申请原因一")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "平台介入中 (0)" }));
    expect(screen.getByText("当前筛选状态下暂无售后记录")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "查看全部售后" }));
    expect(screen.getByText("申请原因一")).toBeTruthy();
    expect(screen.getByText("申请原因二")).toBeTruthy();
    expect(screen.getByText("申请原因三")).toBeTruthy();
  });

  it("BuyerCenterView renders 3-card animate-pulse loading skeleton while active tab query is pending", async () => {
    const qc = createRegisteredQueryClient();
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () => new Promise(() => undefined),
    );

    render(
      <QueryClientProvider client={qc}>
        <BuyerCenterView
          userId={BUYER_USER.id}
          activeTab="orders"
          onTabChange={vi.fn()}
          onBackToMarket={vi.fn()}
          onOpenShop={vi.fn()}
          onOpenProductById={vi.fn()}
          onPayOrder={vi.fn()}
          onCheckoutWithQuote={vi.fn()}
          onReorder={vi.fn().mockResolvedValue(undefined)}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const skeleton = screen.getByTestId("buyer-center-loading-skeleton");
    expect(skeleton.getAttribute("role")).toBe("status");
    expect(skeleton.getAttribute("aria-busy")).toBe("true");
    expect(within(skeleton).getByText("正在加载…")).toBeTruthy();
    expect(skeleton.querySelectorAll(".animate-pulse")).toHaveLength(3);
  });
});
