import { createRequire } from "node:module";
import path from "node:path";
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
import { MixedBatchPolicyDrawer } from "../src/pages/merchant/offers/MixedBatchPolicyDrawer";
import { httpClient } from "../src/services/httpClient";

const require = createRequire(import.meta.url);

function loadMiniProgramCartPage() {
  const cartPagePath = path.resolve(
    __dirname,
    "../../mini-program/pages/cart/index.js",
  );
  const uiPath = path.resolve(__dirname, "../../mini-program/utils/ui.js");
  const storage = new Map<string, unknown>();
  const navigated: string[] = [];
  let pageConfig: Record<string, any> | null = null;

  const originalPage = (globalThis as Record<string, unknown>).Page;
  const originalWx = (globalThis as Record<string, unknown>).wx;

  (globalThis as Record<string, unknown>).Page = (cfg: Record<string, any>) => {
    pageConfig = cfg;
  };
  (globalThis as Record<string, unknown>).wx = {
    getStorageSync: (key: string) => storage.get(key),
    setStorageSync: (key: string, val: unknown) => {
      storage.set(key, val);
    },
    removeStorageSync: (key: string) => {
      storage.delete(key);
    },
    navigateTo: ({ url }: { url: string }) => {
      navigated.push(url);
    },
    switchTab: ({ url }: { url: string }) => {
      navigated.push(url);
    },
    setTabBarBadge: () => undefined,
    removeTabBarBadge: () => undefined,
    showToast: () => undefined,
  };

  delete require.cache[cartPagePath];
  const ui = require(uiPath);
  const originalGo = ui.go;
  ui.go = (url: string) => {
    navigated.push(url);
  };
  require(cartPagePath);

  const instance: Record<string, any> = {
    ...pageConfig,
    data: structuredClone(pageConfig!.data),
    setData(patch: Record<string, unknown>) {
      Object.assign(this.data, patch);
    },
  };

  const restore = () => {
    ui.go = originalGo;
    delete require.cache[cartPagePath];
    if (originalPage === undefined) {
      delete (globalThis as Record<string, unknown>).Page;
    } else {
      (globalThis as Record<string, unknown>).Page = originalPage;
    }
    if (originalWx === undefined) {
      delete (globalThis as Record<string, unknown>).wx;
    } else {
      (globalThis as Record<string, unknown>).wx = originalWx;
    }
  };

  return { instance, ui, storage, navigated, restore };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("B04 #568 & #567: Mini-Program cart checkout filter, checkoutHint & unselected waive step", () => {
  it("#568: excludes UNPUBLISHED selected line from checkout selections and avoids masking BELOW_MINIMUM in checkoutHint", async () => {
    const mp = loadMiniProgramCartPage();
    try {
      const requestSpy = vi.spyOn(mp.ui.api, "request").mockResolvedValueOnce({
        id: "cart_mp_568",
        version: 2,
        ownerId: "u_mp",
        items: [],
        merchantGroups: [
          {
            merchantId: "m_1",
            merchantName: "源头包装厂",
            sellerType: "FACTORY",
            merchantActive: true,
            mixedProgress: [],
            selectedCount: 2,
            selectedGoodsCents: 20000,
            canCheckout: true,
            lines: [
              {
                listingId: "lst_unpublished",
                merchantId: "m_1",
                quantity: 5,
                selected: true,
                title: "已下架商品",
                unit: "箱",
                minOrderQty: 2,
                purchaseStep: 1,
                available: 0,
                statusCode: "UNPUBLISHED",
              },
              {
                listingId: "lst_ok_1",
                merchantId: "m_1",
                quantity: 10,
                selected: true,
                title: "在售商品1",
                unit: "箱",
                minOrderQty: 5,
                purchaseStep: 1,
                available: 30,
                unitPriceCents: 1000,
                lineSubtotalCents: 10000,
                statusCode: "OK",
              },
              {
                listingId: "lst_ok_2",
                merchantId: "m_1",
                quantity: 10,
                selected: true,
                title: "在售商品2",
                unit: "箱",
                minOrderQty: 5,
                purchaseStep: 1,
                available: 30,
                unitPriceCents: 1000,
                lineSubtotalCents: 10000,
                statusCode: "OK",
              },
            ],
          },
          {
            merchantId: "m_2",
            merchantName: "五金批发行",
            sellerType: "MERCHANT",
            merchantActive: true,
            mixedProgress: [],
            selectedCount: 1,
            selectedGoodsCents: 3000,
            canCheckout: false,
            lines: [
              {
                listingId: "lst_m2_unpub",
                merchantId: "m_2",
                quantity: 5,
                selected: true,
                title: "排在前面的已下架商品",
                unit: "件",
                minOrderQty: 2,
                purchaseStep: 1,
                statusCode: "UNPUBLISHED",
              },
              {
                listingId: "lst_m2_below",
                merchantId: "m_2",
                quantity: 3,
                selected: true,
                title: "未满起批量的正常商品",
                unit: "件",
                minOrderQty: 10,
                purchaseStep: 1,
                available: 50,
                statusCode: "BELOW_MINIMUM",
              },
            ],
          },
        ],
      });

      await mp.instance.load();
      expect(requestSpy).toHaveBeenCalledWith("/api/cart");

      // #568 checkout(): 仅提取 2 款 OK 商品，不包含 UNPUBLISHED
      mp.instance.checkout({ currentTarget: { dataset: { id: "m_1" } } });
      expect(mp.storage.get("market.checkout.fromCart")).toBe(true);
      expect(mp.storage.get("market.checkout.selections")).toEqual([
        { listingId: "lst_ok_1", quantity: 10, quotationId: "" },
        { listingId: "lst_ok_2", quantity: 10, quotationId: "" },
      ]);
      expect(mp.navigated).toContain("/pages/checkout/index");

      // #568 checkoutHint: 不被前面的已下架行遮蔽，展示真实 BELOW_MINIMUM 文案
      const group2 = mp.instance.data.groups.find(
        (g: { merchantId: string }) => g.merchantId === "m_2",
      );
      expect(group2.checkoutHint).toBe(mp.ui.label("cartStatus", "BELOW_MINIMUM"));
      expect(group2.checkoutHint).not.toBe(mp.ui.label("cartStatus", "UNPUBLISHED"));
    } finally {
      mp.restore();
    }
  });

  it("resolves cart line thumb from firstImage via ui.mediaUrl with fallbackThumb preserved", async () => {
    const mp = loadMiniProgramCartPage();
    try {
      vi.spyOn(mp.ui.api, "request").mockResolvedValueOnce({
        id: "cart_mp_img",
        version: 1,
        ownerId: "u_mp",
        items: [],
        merchantGroups: [
          {
            merchantId: "m_img",
            merchantName: "源头包装厂",
            sellerType: "FACTORY",
            merchantActive: true,
            mixedProgress: [],
            selectedCount: 2,
            selectedGoodsCents: 2000,
            canCheckout: true,
            lines: [
              {
                listingId: "lst_with_img",
                merchantId: "m_img",
                quantity: 2,
                selected: true,
                title: "纸箱",
                skuCode: "BOX-1",
                firstImage: "ev_cart_img_01",
                available: 10,
                unitPriceCents: 500,
                lineSubtotalCents: 1000,
                statusCode: "OK",
              },
              {
                listingId: "lst_no_img",
                merchantId: "m_img",
                quantity: 2,
                selected: true,
                title: "纸箱",
                skuCode: "BOX-2",
                firstImage: "",
                available: 10,
                unitPriceCents: 500,
                lineSubtotalCents: 1000,
                statusCode: "OK",
              },
            ],
          },
        ],
      });

      await mp.instance.load();
      const lines = mp.instance.data.groups[0].lines;
      expect(lines[0].thumb).toBe(mp.ui.mediaUrl("lst_with_img", "ev_cart_img_01"));
      expect(lines[0].fallbackThumb).toBe("/assets/flagship/prod-box.webp");
      expect(lines[1].thumb).toBe(
        mp.ui.resolveFallbackProductImage({ title: "纸箱", category: "BOX-2" }, "WHOLESALE"),
      );
      expect(lines[1].fallbackThumb).toBe("/assets/flagship/prod-box.webp");
    } finally {
      mp.restore();
    }
  });

  it("#567: preserves waiveSkuMinimum step (6->8, canMinus=true) when all mixed-group items are unselected on Mini-Program", async () => {
    const mp = loadMiniProgramCartPage();
    try {
      vi.spyOn(mp.ui.api, "request").mockResolvedValue({
        id: "cart_mp_567",
        version: 4,
        ownerId: "u_mp",
        items: [],
        merchantGroups: [
          {
            merchantId: "m_mix",
            merchantName: "混批厂",
            sellerType: "FACTORY",
            merchantActive: true,
            mixedProgress: [],
            selectedCount: 0,
            selectedGoodsCents: 0,
            canCheckout: false,
            lines: [
              {
                listingId: "sku_mp_a",
                merchantId: "m_mix",
                quantity: 6,
                selected: false,
                title: "混批箱A",
                unit: "箱",
                minOrderQty: 10,
                purchaseStep: 2,
                available: 50,
                mixedGroupId: "mix_1",
                waiveSkuMinimum: true,
                statusCode: "BELOW_MINIMUM",
              },
            ],
          },
        ],
      });
      const cmdSpy = vi.spyOn(mp.ui.api, "command").mockResolvedValue({
        id: "cart_mp_567",
        version: 5,
        items: [],
        merchantGroups: [],
      });

      await mp.instance.load();
      const line = mp.instance.data.groups[0].lines[0];
      expect(line.lineWaived).toBe(true);
      expect(line.lineMinQty).toBe(2);
      expect(line.canMinus).toBe(true);

      await mp.instance.step({
        currentTarget: { dataset: { id: "sku_mp_a", delta: 1 } },
      });
      expect(cmdSpy).toHaveBeenCalledWith(
        "cart.change",
        expect.objectContaining({
          listingId: "sku_mp_a",
          quantity: 8,
          selected: false,
        }),
      );
    } finally {
      mp.restore();
    }
  });
});

describe("B04 #570: MixedBatchPolicyDrawer full-width InputNumber, truncated suffix & strict <=2 decimal validation", () => {
  it("renders full-width InputNumber with truncated long custom unit suffix and rejects 3-decimal amounts without rounding", async () => {
    const commandSpy = vi.spyOn(httpClient, "command").mockResolvedValue({
      id: "mix_new_570",
      merchantId: "m_570",
      thresholdType: "AMOUNT",
      minimum: 10005,
      waiveSkuMinimum: true,
      quantityUnit: "",
      enabled: true,
    } as never);

    const queryClient = createAppQueryClient();
    const onPolicyCreated = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <MixedBatchPolicyDrawer
          liveUserId="u_m570"
          merchantId="m_570"
          policies={[]}
          offerDetails={new Map()}
          canCreate
          onPolicyCreated={onPolicyCreated}
          onPublishWithPolicy={vi.fn()}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const longUnit = "超长自定义批发大件包装计价单位名称二十九字测试专用箱";
    const unitInput = screen.getByLabelText("混批计价单位");
    fireEvent.change(unitInput, { target: { value: longUnit } });

    const qtyInput = screen.getByLabelText("混批最低总数量");
    const inputNumberRoot = qtyInput.closest(".ant-input-number") as HTMLElement | null;
    expect(inputNumberRoot?.style.width).toBe("100%");

    const suffixEl = await screen.findByTitle(longUnit);
    expect(suffixEl.className).toContain("truncate");
    expect(suffixEl.className).toContain("max-w-[5.5rem]");

    // 切换按混批最低总金额
    fireEvent.click(screen.getByText("按混批最低总金额"));

    const amountInput = (await screen.findByLabelText(
      "混批最低总金额",
    )) as HTMLInputElement;
    expect(amountInput.maxLength).toBe(14);

    // 3 位小数 100.005 应前端拦截提示，绝不静默进位发送 10001
    fireEvent.change(amountInput, { target: { value: "100.005" } });
    fireEvent.click(screen.getByRole("button", { name: "保存新增混批规则" }));

    expect(
      await screen.findByText(/最多支持两位小数/),
    ).toBeTruthy();
    expect(commandSpy).not.toHaveBeenCalled();

    // 合法 2 位小数 100.05 应发送 minimum: 10005
    fireEvent.change(amountInput, { target: { value: "100.05" } });
    fireEvent.click(screen.getByRole("button", { name: "保存新增混批规则" }));

    await waitFor(() => {
      expect(commandSpy).toHaveBeenCalledWith(
        "wholesale.mixed",
        expect.objectContaining({
          merchantId: "m_570",
          thresholdType: "AMOUNT",
          minimum: 10005,
        }),
        expect.anything(),
      );
    });
  });
});
