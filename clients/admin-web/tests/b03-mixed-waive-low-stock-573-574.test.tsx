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
import { ProductDetailModal } from "../src/pages/storefront/ProductDetailModal";
import {
  defaultInitialQty,
  evaluateSingleSkuQty,
} from "../src/pages/storefront/product-detail/productDetailQtyRules";
import type { CatalogDetail, CatalogItem } from "../src/pages/storefront/storefrontTypes";

const require = createRequire(import.meta.url);

function loadMiniProgramDetailModel() {
  const detailModelPath = path.resolve(
    __dirname,
    "../../mini-program/utils/detailModel.js",
  );
  const catalogPath = path.resolve(
    __dirname,
    "../../mini-program/utils/catalog.js",
  );
  delete require.cache[detailModelPath];
  delete require.cache[catalogPath];
  return require(detailModelPath) as {
    isSingleSkuMixedWaived: (x: Record<string, unknown>) => boolean;
    buildDetailViewState: (
      raw: Record<string, unknown>,
      categoryNames: Record<string, string>,
      cartCount: number,
    ) => { decorated: Record<string, unknown>; defaultQty: number; patch: Record<string, unknown> };
    computeQuantityState: (
      rawQty: string | number,
      x: Record<string, unknown>,
    ) => {
      qty: string;
      qtyHint: string;
      cartHint: string;
      canMinus: boolean;
      canPlus: boolean;
      canSubmit: boolean;
      canAddToCart: boolean;
    };
    isPrecheckSoldOut: (latest: Record<string, unknown>) => boolean;
  };
}

function loadMiniProgramDetailPage() {
  const detailPagePath = path.resolve(
    __dirname,
    "../../mini-program/subpackages/catalog/pages/detail/index.js",
  );
  const detailModelPath = path.resolve(
    __dirname,
    "../../mini-program/utils/detailModel.js",
  );
  const uiPath = path.resolve(__dirname, "../../mini-program/utils/ui.js");
  const storage = new Map<string, unknown>();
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
    navigateTo: () => undefined,
    switchTab: () => undefined,
    setTabBarBadge: () => undefined,
    removeTabBarBadge: () => undefined,
    showToast: () => undefined,
    stopPullDownRefresh: () => undefined,
  };

  delete require.cache[detailPagePath];
  delete require.cache[detailModelPath];
  const ui = require(uiPath);
  require(detailPagePath);

  const instance: Record<string, any> = {
    ...pageConfig,
    data: structuredClone(pageConfig!.data),
    setData(patch: Record<string, unknown>) {
      Object.assign(this.data, patch);
    },
  };

  const restore = () => {
    delete require.cache[detailPagePath];
    delete require.cache[detailModelPath];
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

  return { instance, ui, restore };
}

function makeMultiSkuMiniProgramPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: "lst_mp_low_tail",
    merchantId: "mer_mix_01",
    shopName: "华东包装源头厂",
    sellerType: "FACTORY",
    scene: "WHOLESALE",
    category: "PACKAGING",
    title: "加厚瓦楞纸箱 5号尾货",
    skuCode: "BOX-05",
    unit: "箱",
    priceCents: 3500,
    minOrderQty: 10,
    purchaseStep: 2,
    available: 5,
    availability: "AVAILABLE",
    status: "PUBLISHED",
    mixedGroupId: "mix_box_6",
    mixedPolicy: {
      id: "mix_box_6",
      enabled: true,
      thresholdType: "QUANTITY",
      minimum: 6,
      quantityUnit: "箱",
      waiveSkuMinimum: true,
    },
    specs: { 型号: "5号" },
    tiers: [{ threshold: 10, unitPriceCents: 3500 }],
    deliveryMethods: ["EXPRESS"],
    deliveryFeeCents: 0,
    siblingSkus: [
      {
        listingId: "lst_mp_low_tail",
        skuCode: "BOX-05",
        title: "5号",
        specs: { 型号: "5号" },
        priceCents: 3500,
        available: 5,
        availability: "AVAILABLE",
      },
      {
        listingId: "lst_mp_normal",
        skuCode: "BOX-06",
        title: "6号",
        specs: { 型号: "6号" },
        priceCents: 4200,
        available: 40,
        availability: "AVAILABLE",
      },
    ],
    ...overrides,
  };
}

function makePcSingleSkuLowStockItem(
  overrides: Partial<CatalogDetail> = {},
): CatalogDetail {
  return {
    id: "lst_pc_single_low",
    merchantId: "mer_mix_02",
    merchantName: "易富路自营仓",
    sellerType: "SELF_OPERATED",
    scene: "WHOLESALE",
    category: "PACKAGING",
    title: "工业打包带 卷装尾货",
    skuCode: "TAPE-01",
    unit: "箱",
    priceCents: 6800,
    minOrderQty: 10,
    purchaseStep: 2,
    available: 4,
    availability: "AVAILABLE",
    mixedGroupId: "mix_tape_6",
    mixedPolicy: {
      id: "mix_tape_6",
      enabled: true,
      thresholdType: "QUANTITY",
      minimum: 6,
      quantityUnit: "箱",
      waiveSkuMinimum: true,
    },
    specs: { 宽度: "12mm" },
    tiers: [
      { threshold: 10, unitPriceCents: 6800 },
      { threshold: 50, unitPriceCents: 6200 },
    ],
    deliveryMethods: ["EXPRESS"],
    deliveryFeeCents: 0,
    siblingSkus: [],
    pickupPoints: [],
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("B03 #573: Mini-Program multi-SKU mixed-batch waive & low-stock tail purchase", () => {
  it("allows multi-SKU waiveSkuMinimum listing with step <= available < minOrderQty to default to step and add to cart", () => {
    const detailModel = loadMiniProgramDetailModel();
    const raw = makeMultiSkuMiniProgramPayload();

    expect(detailModel.isSingleSkuMixedWaived(raw)).toBe(true);
    expect(detailModel.isPrecheckSoldOut(raw)).toBe(false);

    const view = detailModel.buildDetailViewState(raw, { PACKAGING: "包装耗材" }, 0);
    expect(view.defaultQty).toBe(2);

    const initialQtyState = detailModel.computeQuantityState(
      view.defaultQty,
      view.decorated,
    );
    expect(initialQtyState.qty).toBe("2");
    expect(initialQtyState.cartHint).toBe("");
    expect(initialQtyState.canAddToCart).toBe(true);
    expect(initialQtyState.canSubmit).toBe(false);
    expect(initialQtyState.canMinus).toBe(false);
    expect(initialQtyState.canPlus).toBe(true);

    const steppedState = detailModel.computeQuantityState(4, view.decorated);
    expect(steppedState.cartHint).toBe("");
    expect(steppedState.canAddToCart).toBe(true);
    expect(steppedState.canMinus).toBe(true);
    expect(steppedState.canPlus).toBe(false);

    const invalidStepState = detailModel.computeQuantityState(3, view.decorated);
    expect(invalidStepState.canAddToCart).toBe(false);
    expect(invalidStepState.cartHint).toContain("整数倍");

    const overStockState = detailModel.computeQuantityState(6, view.decorated);
    expect(overStockState.canAddToCart).toBe(false);
    expect(overStockState.cartHint).toContain("最多 5箱");
  });

  it("allows AMOUNT threshold multi-SKU waiveSkuMinimum policy and still rejects unit-mismatched / disabled / unwaived policies", () => {
    const detailModel = loadMiniProgramDetailModel();

    const amountWaived = makeMultiSkuMiniProgramPayload({
      mixedPolicy: {
        id: "mix_amt",
        enabled: true,
        thresholdType: "AMOUNT",
        minimum: 50000,
        waiveSkuMinimum: true,
      },
      mixedGroupId: "mix_amt",
    });
    expect(detailModel.isSingleSkuMixedWaived(amountWaived)).toBe(true);

    const unitMismatch = makeMultiSkuMiniProgramPayload({
      unit: "箱",
      mixedPolicy: {
        id: "mix_box_6",
        enabled: true,
        thresholdType: "QUANTITY",
        minimum: 6,
        quantityUnit: "件",
        waiveSkuMinimum: true,
      },
    });
    expect(detailModel.isSingleSkuMixedWaived(unitMismatch)).toBe(false);
    expect(detailModel.isPrecheckSoldOut(unitMismatch)).toBe(true);
    const mismatchView = detailModel.buildDetailViewState(unitMismatch, {}, 0);
    expect(mismatchView.defaultQty).toBe(10);
    expect(
      detailModel.computeQuantityState(2, mismatchView.decorated).canAddToCart,
    ).toBe(false);

    const notWaived = makeMultiSkuMiniProgramPayload({
      mixedPolicy: {
        id: "mix_box_6",
        enabled: true,
        thresholdType: "QUANTITY",
        minimum: 6,
        quantityUnit: "箱",
        waiveSkuMinimum: false,
      },
    });
    expect(detailModel.isSingleSkuMixedWaived(notWaived)).toBe(false);

    const groupMismatch = makeMultiSkuMiniProgramPayload({
      mixedGroupId: "mix_other",
    });
    expect(detailModel.isSingleSkuMixedWaived(groupMismatch)).toBe(false);
  });

  it("steps quantity from 2 to 4 cleanly in pages/detail/index.js for multi-SKU low-stock waived item", async () => {
    const mp = loadMiniProgramDetailPage();
    try {
      const raw = makeMultiSkuMiniProgramPayload();
      vi.spyOn(mp.ui.api, "request").mockImplementation(async (url: string) => {
        if (url === "/api/catalog/lst_mp_low_tail") return raw;
        if (url === "/api/categories") return [{ code: "PACKAGING", name: "包装耗材" }];
        return {};
      });

      await mp.instance.load("lst_mp_low_tail");
      expect(mp.instance.data.qty).toBe("2");
      expect(mp.instance.data.canAddToCart).toBe(true);
      expect(mp.instance.data.canSubmit).toBe(false);

      mp.instance.plus();
      expect(mp.instance.data.qty).toBe("4");
      expect(mp.instance.data.canAddToCart).toBe(true);
      expect(mp.instance.data.canPlus).toBe(false);

      mp.instance.minus();
      expect(mp.instance.data.qty).toBe("2");
      expect(mp.instance.data.canMinus).toBe(false);
    } finally {
      mp.restore();
    }
  });
});

describe("B03 #574: PC single-SKU mixed-waived low-stock initial quantity & modal first paint", () => {
  it("falls back defaultInitialQty to purchaseStep only for single-SKU mixed-waived items with step <= available < min", () => {
    const lowStock = makePcSingleSkuLowStockItem();
    expect(defaultInitialQty(lowStock)).toBe(2);

    const evalLow = evaluateSingleSkuQty({
      detail: lowStock,
      isClearance: false,
      isTakeAll: false,
      parsedQty: defaultInitialQty(lowStock),
      minQty: lowStock.minOrderQty ?? 1,
      stepQty: lowStock.purchaseStep ?? 1,
      unit: lowStock.unit ?? "箱",
    });
    expect(evalLow.addCartError).toBe("");
    expect(evalLow.canAddCart).toBe(true);
    expect(evalLow.canBuyNow).toBe(false);
    expect(evalLow.waiveCartHint).toContain("低于单款起批量");

    // Stock sufficient -> keep minOrderQty
    expect(defaultInitialQty(makePcSingleSkuLowStockItem({ available: 20 }))).toBe(10);

    // Stock below step -> do not fall back to step
    expect(defaultInitialQty(makePcSingleSkuLowStockItem({ available: 1 }))).toBe(10);

    // Non-waived policy -> keep minOrderQty
    expect(
      defaultInitialQty(
        makePcSingleSkuLowStockItem({
          mixedPolicy: {
            id: "mix_tape_6",
            enabled: true,
            thresholdType: "QUANTITY",
            minimum: 6,
            quantityUnit: "箱",
            waiveSkuMinimum: false,
          },
        }),
      ),
    ).toBe(10);

    // Quantity unit mismatch -> keep minOrderQty and disable single-SKU waive
    const unitMismatch = makePcSingleSkuLowStockItem({
      mixedPolicy: {
        id: "mix_tape_6",
        enabled: true,
        thresholdType: "QUANTITY",
        minimum: 6,
        quantityUnit: "件",
        waiveSkuMinimum: true,
      },
    });
    expect(defaultInitialQty(unitMismatch)).toBe(10);
    expect(
      evaluateSingleSkuQty({
        detail: unitMismatch,
        isClearance: false,
        isTakeAll: false,
        parsedQty: 2,
        minQty: 10,
        stepQty: 2,
        unit: "箱",
      }).canAddCart,
    ).toBe(false);

    // Multi-SKU wholesale -> single-SKU default stays minOrderQty (matrix handles drafts)
    expect(
      defaultInitialQty(
        makePcSingleSkuLowStockItem({
          siblingSkus: [
            {
              listingId: "lst_pc_single_low",
              skuCode: "TAPE-01",
              title: "12mm",
              specs: { 宽度: "12mm" },
              priceCents: 6800,
              minOrderQty: 10,
              purchaseStep: 2,
              available: 4,
              availability: "AVAILABLE",
              unit: "箱",
              tiers: [],
            },
            {
              listingId: "lst_pc_sibling",
              skuCode: "TAPE-02",
              title: "15mm",
              specs: { 宽度: "15mm" },
              priceCents: 7200,
              minOrderQty: 10,
              purchaseStep: 2,
              available: 20,
              availability: "AVAILABLE",
              unit: "箱",
              tiers: [],
            },
          ],
        }),
      ),
    ).toBe(10);

    // Clearance TAKE_ALL -> always 1
    expect(
      defaultInitialQty({
        scene: "CLEARANCE",
        saleMode: "TAKE_ALL",
        minOrderQty: 10,
      } as CatalogItem),
    ).toBe(1);
  });

  it("renders ProductDetailModal with initial qty=2, zero red alert, enabled Add-to-Cart, and disabled Buy-Now", async () => {
    const qc = createAppQueryClient();
    const detail = makePcSingleSkuLowStockItem();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/catalog/lst_pc_single_low")) {
        return Response.json(detail);
      }
      if (url.includes("/api/shops/mer_mix_02")) {
        return Response.json({
          merchantId: "mer_mix_02",
          shopName: "易富路自营仓",
          sellerType: "SELF_OPERATED",
        });
      }
      return Response.json({});
    });

    const addedBatches: Array<Array<{ listingId: string; quantity: number }>> = [];

    render(
      <QueryClientProvider client={qc}>
        <ProductDetailModal
          initialItem={detail}
          categories={[{ code: "PACKAGING", name: "包装耗材" }]}
          isLoggedIn
          onClose={() => undefined}
          onGoHome={() => undefined}
          onSelectCategory={() => undefined}
          onOpenShop={() => undefined}
          onBuyNow={() => undefined}
          onAddBatchToCart={async (entries) => {
            addedBatches.push(entries);
          }}
          onActiveListingChange={() => undefined}
          onRequireLogin={(fn) => fn()}
          onOpenMyQuotes={() => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    const qtyInput = (await screen.findByLabelText("采购数量")) as HTMLInputElement;
    await waitFor(() => {
      expect(qtyInput.value).toBe("2");
    });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("低于单款起批量");

    const addCartBtn = screen.getByRole("button", { name: /加入进货单/ });
    const buyNowBtn = screen.getByRole("button", { name: /立即订购/ });
    expect((addCartBtn as HTMLButtonElement).disabled).toBe(false);
    expect((buyNowBtn as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(addCartBtn);
    await waitFor(() => {
      expect(addedBatches.length).toBe(1);
    });
    expect(addedBatches[0]).toEqual([
      { listingId: "lst_pc_single_low", quantity: 2 },
    ]);
  });
});
