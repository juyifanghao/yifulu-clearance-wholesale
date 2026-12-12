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
import {
  computeNextSteppedQty,
  computeSnappedDraftQty,
  isLineWaiveEligibleInGroup,
  minAllowedForLine,
} from "../src/pages/storefront/cart/cartDrawerModel";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type {
  CartLineView,
  CartMerchantGroup,
  CartView,
} from "../src/pages/storefront/storefrontTypes";

function makeUnselectedWaiveGroup(): {
  group: CartMerchantGroup;
  skuA: CartLineView;
  skuB: CartLineView;
  skuNonWaivedLowStock: CartLineView;
} {
  const skuA: CartLineView = {
    listingId: "sku_a_567",
    merchantId: "m_mix",
    quantity: 6,
    seenVersion: 1,
    selected: false,
    title: "混批SKU-A（足库存）",
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 2,
    unitPriceCents: 5000,
    lineSubtotalCents: 30000,
    available: 50,
    mixedGroupId: "mix_grp_1",
    waiveSkuMinimum: true,
    purchasable: true,
    statusCode: "BELOW_MINIMUM",
  };
  const skuB: CartLineView = {
    listingId: "sku_b_567",
    merchantId: "m_mix",
    quantity: 4,
    seenVersion: 1,
    selected: false,
    title: "混批SKU-B（低库存）",
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 2,
    unitPriceCents: 5000,
    lineSubtotalCents: 20000,
    available: 8,
    mixedGroupId: "mix_grp_1",
    waiveSkuMinimum: true,
    purchasable: true,
    statusCode: "BELOW_MINIMUM",
  };
  const skuNonWaivedLowStock: CartLineView = {
    listingId: "sku_c_567",
    merchantId: "m_mix",
    quantity: 4,
    seenVersion: 1,
    selected: false,
    title: "非免单款低库存SKU-C",
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 2,
    unitPriceCents: 5000,
    lineSubtotalCents: 20000,
    available: 8,
    mixedGroupId: "mix_grp_no_waive",
    waiveSkuMinimum: false,
    purchasable: true,
    statusCode: "BELOW_MINIMUM",
  };
  const group: CartMerchantGroup = {
    merchantId: "m_mix",
    merchantName: "混批工厂店",
    sellerType: "FACTORY",
    merchantActive: true,
    lines: [skuA, skuB, skuNonWaivedLowStock],
    mixedProgress: [], // 全部取消勾选后后端返回空数组
    selectedCount: 0,
    selectedGoodsCents: 0,
    canCheckout: false,
  };
  return { group, skuA, skuB, skuNonWaivedLowStock };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("B04 #567: Unselected waive-eligible mixed-group stepping & low-stock clamping", () => {
  it("keeps waive eligibility and step increments (6->8, 4->6) when all mixed-group items are unselected", () => {
    const { group, skuA, skuB, skuNonWaivedLowStock } =
      makeUnselectedWaiveGroup();

    expect(isLineWaiveEligibleInGroup(group, skuA)).toBe(true);
    expect(minAllowedForLine(group, skuA)).toBe(2);
    expect(computeNextSteppedQty(group, skuA, "6", 1)).toBe(8);
    expect(computeNextSteppedQty(group, skuA, "6", -1)).toBe(4);

    expect(isLineWaiveEligibleInGroup(group, skuB)).toBe(true);
    expect(minAllowedForLine(group, skuB)).toBe(2);
    expect(computeNextSteppedQty(group, skuB, "4", 1)).toBe(6);
    expect(computeNextSteppedQty(group, skuB, "4", -1)).toBe(2);
    expect(computeNextSteppedQty(group, skuB, "8", 1)).toBe(8);

    // 非免单款且 available(8) < minOrderQty(10)：绝对不得反向撑大到 10 超出库存
    expect(isLineWaiveEligibleInGroup(group, skuNonWaivedLowStock)).toBe(false);
    expect(minAllowedForLine(group, skuNonWaivedLowStock)).toBe(10);
    expect(computeNextSteppedQty(group, skuNonWaivedLowStock, "4", 1)).toBe(4);
    expect(computeSnappedDraftQty(group, skuNonWaivedLowStock, "12")).toBe(8);
  });

  it("enables minus & steps SKU-A to 8 and SKU-B to 6, disables plus on non-waived low-stock SKU-C, and rolls back draftQtys on 409 error", async () => {
    const { group, skuA, skuB, skuNonWaivedLowStock } =
      makeUnselectedWaiveGroup();
    const cart: CartView = {
      id: "cart_567",
      version: 5,
      ownerId: "u_buyer_567",
      items: group.lines.map((l) => ({
        listingId: l.listingId,
        merchantId: l.merchantId,
        quantity: l.quantity,
        seenVersion: 1,
        selected: false,
      })),
      merchantGroups: [group],
    };

    const changeCartSpy = vi
      .spyOn(storefrontApi, "changeCart")
      .mockImplementation(async (payload) => {
        if (payload.listingId === skuB.listingId) {
          const err = new Error("当前商品可售现货不足，请调低数量或刷新库存") as Error & {
            status?: number;
            code?: string;
          };
          err.status = 409;
          err.code = "INSUFFICIENT_STOCK";
          throw err;
        }
        return {
          ...cart,
          version: cart.version + 1,
        };
      });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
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

    const minusButtons = screen.getAllByRole("button", { name: "减少数量" }) as HTMLButtonElement[];
    const plusButtons = screen.getAllByRole("button", { name: "增加数量" }) as HTMLButtonElement[];

    // SKU-A (qty=6, minAllowed=2): - 可点，点 + 应发 quantity=8（而非 10）
    expect(minusButtons[0].disabled).toBe(false);
    expect(plusButtons[0].disabled).toBe(false);

    // SKU-B (qty=4, avail=8, minAllowed=2): - / + 均可点
    expect(minusButtons[1].disabled).toBe(false);
    expect(plusButtons[1].disabled).toBe(false);

    // SKU-C (非免单款 qty=4, avail=8 < minOrderQty=10): + 必须禁用，避免发 10 撞 409
    expect(plusButtons[2].disabled).toBe(true);

    // 点 SKU-A + -> 发送 quantity=8
    fireEvent.click(plusButtons[0]);
    await waitFor(() => {
      expect(changeCartSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          listingId: skuA.listingId,
          quantity: 8,
          selected: false,
        }),
      );
    });

    // 点 SKU-B + -> 发送 quantity=6，后端模拟 409 失败后输入框必须回滚至服务端真实值 4，且 -/+ 保持可点
    const skuBInput = screen.getByLabelText("混批SKU-B（低库存） 数量") as HTMLInputElement;
    expect(skuBInput.value).toBe("4");

    fireEvent.click(plusButtons[1]);
    await waitFor(() => {
      expect(changeCartSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          listingId: skuB.listingId,
          quantity: 6,
          selected: false,
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("当前商品可售现货不足");
      expect(skuBInput.value).toBe("4");
    });
    expect(minusButtons[1].disabled).toBe(false);
    expect(plusButtons[1].disabled).toBe(false);
  });
});
