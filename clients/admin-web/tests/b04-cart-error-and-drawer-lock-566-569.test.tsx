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
import { CartDrawer } from "../src/pages/storefront/CartDrawer";
import { StorefrontApp } from "../src/pages/storefront/StorefrontApp";
import { CatalogHeroSection } from "../src/pages/storefront/catalog/CatalogHeroSection";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
} from "../src/pages/storefront/app/storefrontCatalogRules";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import { buyerClient } from "../src/services/buyerClient";
import type { CartView } from "../src/pages/storefront/storefrontTypes";
import type { LiveUser } from "../src/types";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const BUYER_USER: LiveUser = {
  id: "u_b04_566",
  login: "buyer_b04_566",
  platformRoles: [],
  permissions: [],
  merchants: [],
  suppliers: [],
};

const SAMPLE_CART: CartView = {
  id: "cart_566",
  version: 3,
  ownerId: BUYER_USER.id,
  items: [
    { listingId: "lst_1", merchantId: "m_1", quantity: 10, seenVersion: 1, selected: true },
    { listingId: "lst_2", merchantId: "m_1", quantity: 10, seenVersion: 1, selected: true },
  ],
  merchantGroups: [
    {
      merchantId: "m_1",
      merchantName: "金华包装总厂",
      sellerType: "FACTORY",
      merchantActive: true,
      selectedCount: 2,
      selectedGoodsCents: 20000,
      canCheckout: true,
      mixedProgress: [],
      lines: [
        {
          listingId: "lst_1",
          merchantId: "m_1",
          quantity: 10,
          seenVersion: 1,
          selected: true,
          title: "加厚瓦楞纸箱 A款",
          unit: "箱",
          minOrderQty: 10,
          purchaseStep: 2,
          unitPriceCents: 1000,
          lineSubtotalCents: 10000,
          available: 50,
          purchasable: true,
          statusCode: "OK",
        },
        {
          listingId: "lst_2",
          merchantId: "m_1",
          quantity: 10,
          seenVersion: 1,
          selected: true,
          title: "透明封箱胶带 B款",
          unit: "箱",
          minOrderQty: 10,
          purchaseStep: 2,
          unitPriceCents: 1000,
          lineSubtotalCents: 10000,
          available: 50,
          purchasable: true,
          statusCode: "OK",
        },
      ],
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("B04 #566: Cart 500 error state & retry + buyerStats error awareness", () => {
  it("renders alert & retry button instead of fake empty cart when cartError is present and cart is null", () => {
    const onReloadCart = vi.fn().mockResolvedValue(undefined);
    const queryClient = createAppQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <CartDrawer
          open
          isLoggedIn
          cart={null}
          loading={false}
          cartError="服务暂时不可用，请稍后重试"
          onClose={vi.fn()}
          onCartUpdated={vi.fn()}
          onReloadCart={onReloadCart}
          onOpenShop={vi.fn()}
          onOpenProductById={vi.fn()}
          onCheckoutGroup={vi.fn()}
          onOpenAuth={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("进货单加载失败");
    expect(alert.textContent).toContain("服务暂时不可用，请稍后重试");
    expect(screen.queryByText("进货单还是空的")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
    expect(onReloadCart).toHaveBeenCalledTimes(1);
  });

  it("StorefrontApp surfaces GET /api/cart HTTP 500 inside CartDrawer and recovers real items on retry", async () => {
    let cartCalls = 0;
    vi.spyOn(buyerClient, "fetchStorefrontCapabilities").mockResolvedValue({
      enabledScenes: ["WHOLESALE", "CLEARANCE"],
      allowedSellerTypes: ["SELF_OPERATED", "FACTORY", "MERCHANT"],
      wholesaleEnabled: true,
      clearanceEnabled: true,
      externalMerchantEntryEnabled: true,
    });
    vi.spyOn(buyerClient, "loadCategories").mockResolvedValue([
      { code: "GENERAL", name: "日用百货" },
    ]);
    vi.spyOn(buyerClient, "loadCatalogPage").mockResolvedValue({
      items: [],
      nextCursor: null,
    });
    vi.spyOn(buyerClient, "loadBuyerOrders").mockResolvedValue([]);
    vi.spyOn(buyerClient, "loadBuyerQuotes").mockResolvedValue([]);
    vi.spyOn(buyerClient, "loadBuyerAppointments").mockResolvedValue([]);
    vi.spyOn(buyerClient, "loadCart").mockImplementation(async () => {
      cartCalls += 1;
      if (cartCalls <= 2) {
        const err = new Error("服务暂时不可用，请稍后重试") as Error & {
          status?: number;
          code?: string;
        };
        err.status = 500;
        err.code = "INTERNAL_ERROR";
        throw err;
      }
      return SAMPLE_CART;
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <StorefrontApp
          user={BUYER_USER}
          sessionChecking={false}
          onUserChange={vi.fn()}
          onSwitchWorkspace={vi.fn()}
          onLogout={vi.fn().mockResolvedValue(undefined)}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(cartCalls).toBeGreaterThanOrEqual(1);
    });

    const cartButtons = screen.getAllByRole("button", { name: /进货单/ });
    fireEvent.click(cartButtons[0]);

    const alert = await screen.findByRole("alert", {}, { timeout: 5000 });
    expect(alert.textContent).toContain("进货单加载失败");
    expect(screen.queryByText("进货单还是空的")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "重新加载" }));

    expect(await screen.findByText("加厚瓦楞纸箱 A款", {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText("进货单加载失败")).toBeNull();
  });

  it("CatalogHeroSection shows '--' and retry button instead of misleading zeros when buyerStatsError is set", () => {
    const onRetry = vi.fn();
    render(
      <CatalogHeroSection
        user={BUYER_USER}
        capabilities={DEFAULT_STOREFRONT_CAPABILITIES}
        selectedCategory=""
        heroSceneCards={[]}
        hotWholesaleItems={[]}
        clearanceBentoItems={[]}
        fastConsumableItems={[]}
        buyerStats={{
          pendingPay: 0,
          pendingReceive: 0,
          pendingPickup: 0,
          activeInquiries: 0,
          pendingQuoteCount: 0,
          pendingAppointmentCount: 0,
        }}
        buyerStatsError="采购统计读取失败"
        onRetryBuyerStats={onRetry}
        favoriteCount={0}
        footprintCount={0}
        onSelectCategory={vi.fn()}
        onSceneChange={vi.fn()}
        onTogglePickupOnly={vi.fn()}
        onScrollToCatalog={vi.fn()}
        onSelectProduct={vi.fn()}
        onOpenAuth={vi.fn()}
        onOpenBuyerCenter={vi.fn()}
        onSwitchMerchant={vi.fn()}
        onOpenFavorites={vi.fn()}
        onOpenFootprints={vi.fn()}
      />,
    );

    expect(screen.getAllByText("--").length).toBeGreaterThanOrEqual(4);
    expect(screen.getByRole("alert").textContent).toContain("采购统计读取失败");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("B04 #569: CartDrawer locks close/Esc/backdrop while write requests are in-flight", () => {
  it("blocks Escape, backdrop click, and close button while cart.batchChange is pending, then unlocks after settle", async () => {
    const pendingBatch = createDeferred<CartView>();
    vi.spyOn(storefrontApi, "changeCartBatch").mockReturnValue(
      pendingBatch.promise,
    );
    const onClose = vi.fn();
    const onCartUpdated = vi.fn();
    const queryClient = createAppQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <CartDrawer
          open
          isLoggedIn
          cart={SAMPLE_CART}
          loading={false}
          onClose={onClose}
          onCartUpdated={onCartUpdated}
          onReloadCart={vi.fn().mockResolvedValue(undefined)}
          onOpenShop={vi.fn()}
          onOpenProductById={vi.fn()}
          onCheckoutGroup={vi.fn()}
          onOpenAuth={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const shopAllCheckbox = screen.getByRole("checkbox", {
      name: "全选 金华包装总厂 商品",
    });
    fireEvent.click(shopAllCheckbox);

    const closeBtn = (await screen.findByRole("button", {
      name: "关闭进货单",
    })) as HTMLButtonElement;
    await waitFor(() => {
      expect(closeBtn.disabled).toBe(true);
    });

    fireEvent.click(closeBtn);
    fireEvent.keyDown(document, { key: "Escape" });
    const backdrop = document.querySelector(".fixed.inset-0.z-50");
    if (backdrop) {
      fireEvent.pointerDown(backdrop);
      fireEvent.click(backdrop);
    }
    expect(onClose).not.toHaveBeenCalled();

    pendingBatch.resolve({
      ...SAMPLE_CART,
      version: 4,
    });

    await waitFor(() => {
      expect(closeBtn.disabled).toBe(false);
    });
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
