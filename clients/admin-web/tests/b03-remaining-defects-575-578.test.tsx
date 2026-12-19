import { createRequire } from "node:module";
import path from "node:path";
import { useRef } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { ProductDetailModal } from "../src/pages/storefront/ProductDetailModal";
import { StorefrontApp } from "../src/pages/storefront/StorefrontApp";
import { useStorefrontCatalogAndBuyerData } from "../src/pages/storefront/app/useStorefrontCatalogAndBuyerData";
import { resolveInquiryPieceUnit } from "../src/pages/storefront/product-detail/ProductInquiryDrawer";
import {
  computeSteppedMatrixQty,
  snapSingleSkuQty,
} from "../src/pages/storefront/product-detail/productDetailMatrix";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import {
  itemUnitLabel,
  resolveClearancePieceUnit,
  snapQuantity,
} from "../src/pages/storefront/storefrontFormat";
import type {
  CartView,
  CatalogDetail,
  CatalogItem,
  SiblingSkuItem,
} from "../src/pages/storefront/storefrontTypes";
import type { LiveUser } from "../src/types";

const require = createRequire(import.meta.url);

function loadMiniProgramCatalogAndDetail() {
  const catalogPath = path.resolve(
    __dirname,
    "../../mini-program/utils/catalog.js",
  );
  const detailModelPath = path.resolve(
    __dirname,
    "../../mini-program/utils/detailModel.js",
  );
  delete require.cache[catalogPath];
  delete require.cache[detailModelPath];
  return {
    catalog: require(catalogPath) as {
      resolveClearancePieceUnit: (x: Record<string, unknown>) => string;
      stockText: (x: Record<string, unknown>) => string;
      decorateListing: (
        x: Record<string, unknown>,
      ) => Record<string, unknown>;
    },
    detailModel: require(detailModelPath) as {
      computeQuantityState: (
        rawQty: string | number,
        x: Record<string, unknown>,
      ) => { unitText: string; qtyHint: string; canSubmit: boolean };
    },
  };
}

function makeMultiSkuOddLowStockDetail(): CatalogDetail {
  const skuLow: SiblingSkuItem = {
    listingId: "sku_low_5",
    skuCode: "SKU-LOW-5",
    title: "低库5箱",
    specs: { 颜色: "象牙白" },
    priceCents: 6200,
    minOrderQty: 10,
    purchaseStep: 2,
    available: 5,
    availability: "AVAILABLE",
    unit: "箱",
    mixedGroupId: "mix_6",
    tiers: [
      { threshold: 10, unitPriceCents: 6200 },
      { threshold: 20, unitPriceCents: 5500 },
    ],
    fulfillmentMode: "SELF_WAREHOUSE",
    deliveryFeeCents: 1000,
  };
  const skuHigh: SiblingSkuItem = {
    listingId: "sku_high_40",
    skuCode: "SKU-HIGH-40",
    title: "常备40箱",
    specs: { 颜色: "经典黑" },
    priceCents: 6500,
    minOrderQty: 10,
    purchaseStep: 2,
    available: 40,
    availability: "AVAILABLE",
    unit: "箱",
    mixedGroupId: "mix_6",
    tiers: [
      { threshold: 10, unitPriceCents: 6500 },
      { threshold: 20, unitPriceCents: 5800 },
    ],
    fulfillmentMode: "SUPPLIER_DROPSHIP",
    deliveryFeeCents: 0,
  };
  return {
    id: "sku_low_5",
    merchantId: "mer_b03",
    merchantName: "易富路自营仓",
    sellerType: "SELF_OPERATED",
    scene: "WHOLESALE",
    category: "PACKAGING",
    title: "多规格混批包装箱",
    skuCode: "SKU-LOW-5",
    unit: "箱",
    priceCents: 6200,
    minOrderQty: 10,
    purchaseStep: 2,
    available: 5,
    availability: "AVAILABLE",
    mixedGroupId: "mix_6",
    mixedPolicy: {
      id: "mix_6",
      enabled: true,
      thresholdType: "QUANTITY",
      minimum: 6,
      quantityUnit: "箱",
      waiveSkuMinimum: true,
    },
    specs: { 颜色: "象牙白" },
    tiers: skuLow.tiers,
    deliveryMethods: ["EXPRESS"],
    deliveryFeeCents: 1000,
    fulfillmentMode: "SELF_WAREHOUSE",
    siblingSkus: [skuLow, skuHigh],
    pickupPoints: [],
  };
}

function makePieceClearanceDetail(
  overrides: Partial<CatalogDetail> = {},
): CatalogDetail {
  return {
    id: "lot_piece_table",
    merchantId: "mer_cl",
    merchantName: "华东商用设备清仓仓",
    sellerType: "SELF_OPERATED",
    scene: "CLEARANCE",
    saleMode: "PIECE",
    negotiable: true,
    category: "EQUIPMENT",
    title: "304不锈钢操作台清仓",
    skuCode: "TABLE-304",
    unit: "",
    priceCents: 42000,
    minOrderQty: 1,
    purchaseStep: 1,
    available: 10,
    availability: "AVAILABLE",
    assets: [{ name: "304不锈钢操作台", quantity: 10, unit: "台" }],
    deliveryMethods: ["EXPRESS"],
    deliveryFeeCents: 0,
    pickupPoints: [],
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "#market";
});

describe("B03 #575: Mixed-waived odd low-stock tier pill/card snapping", () => {
  it("snaps waived low-stock quantities to floor(max/step)*step and prevents odd-stock stepping", () => {
    expect(snapQuantity(10, 10, 2, 5, true)).toBe(4);
    expect(snapQuantity(20, 10, 2, 5, true)).toBe(4);
    expect(snapQuantity(10, 10, 2, 1, true)).toBe(0);
    expect(snapQuantity(10, 3, 2, 6, true)).toBe(5);
    expect(snapQuantity(10, 10, 2, 5, false)).toBe(5);

    expect(snapSingleSkuQty(10, 2, 10, 2, 5, true)).toBe(4);

    const lowSku = makeMultiSkuOddLowStockDetail().siblingSkus![0];
    expect(computeSteppedMatrixQty(lowSku, "0", 1, true)).toBe(2);
    expect(computeSteppedMatrixQty(lowSku, "2", 1, true)).toBe(4);
    expect(computeSteppedMatrixQty(lowSku, "4", 1, true)).toBe(4);
  });

  it("fills 4 (not 5) when clicking row tier pill on multi-SKU odd low-stock waived item and adds to cart cleanly", async () => {
    const qc = createAppQueryClient();
    const detail = makeMultiSkuOddLowStockDetail();
    const addedBatches: Array<Array<{ listingId: string; quantity: number }>> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/catalog/sku_low_5")) {
        return Response.json(detail);
      }
      if (url.includes("/api/shops/mer_b03")) {
        return Response.json({
          merchantId: "mer_b03",
          shopName: "易富路自营仓",
          sellerType: "SELF_OPERATED",
        });
      }
      return Response.json({});
    });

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

    const pillBtn = await screen.findByRole("button", {
      name: /10~19箱 ¥62\.00/,
    });
    fireEvent.click(pillBtn);

    const addCartBtn = screen.getByRole("button", { name: /加入进货单/ });
    fireEvent.click(addCartBtn);

    await waitFor(() => {
      expect(addedBatches.length).toBe(1);
    });
    expect(addedBatches[0]).toEqual([{ listingId: "sku_low_5", quantity: 4 }]);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("B03 #576: Guest odd-step Add-to-Cart waits for GET /api/cart after login before aligning", () => {
  it("fetches GET /api/cart first when latestCartRef is null post-login and submits aligned explicit quantity=5", async () => {
    const qc = createAppQueryClient();
    const callOrder: string[] = [];
    const batchChanges: Array<unknown> = [];

    const oddItem: CatalogItem = {
      id: "lst_odd_3_2",
      merchantId: "mer_odd",
      merchantName: "奇步长批发行",
      sellerType: "FACTORY",
      scene: "WHOLESALE",
      category: "PACKAGING",
      title: "奇步长缠绕膜",
      skuCode: "WRAP-3-2",
      unit: "箱",
      priceCents: 5000,
      minOrderQty: 3,
      purchaseStep: 2,
      available: 50,
      availability: "AVAILABLE",
      deliveryMethods: ["EXPRESS"],
      deliveryFeeCents: 0,
    };

    const serverCart: CartView = {
      id: "cart_u1",
      version: 2,
      ownerId: "u_buyer_1",
      items: [{ listingId: "lst_odd_3_2", quantity: 3, selected: true }],
      merchantGroups: [
        {
          merchantId: "mer_odd",
          merchantName: "奇步长批发行",
          sellerType: "FACTORY",
          merchantActive: true,
          mixedProgress: [],
          selectedCount: 1,
          selectedGoodsCents: 15000,
          canCheckout: true,
          lines: [
            {
              listingId: "lst_odd_3_2",
              merchantId: "mer_odd",
              quantity: 3,
              selected: true,
              title: "奇步长缠绕膜",
              unit: "箱",
              minOrderQty: 3,
              purchaseStep: 2,
              available: 50,
              unitPriceCents: 5000,
              lineSubtotalCents: 15000,
              statusCode: "OK",
            },
          ],
        },
      ],
    };

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ status: "UP", pcStorefrontEnabled: true }),
    );
    vi.spyOn(storefrontApi, "loadCategories").mockResolvedValue([]);
    vi.spyOn(storefrontApi, "loadCatalogPage").mockResolvedValue({
      items: [oddItem],
      nextCursor: null,
    });
    vi.spyOn(storefrontApi, "loadCart").mockImplementation(async () => {
      callOrder.push("GET /api/cart");
      return serverCart;
    });
    vi.spyOn(storefrontApi, "changeCartBatch").mockImplementation(
      async (mutations) => {
        callOrder.push("POST /api/commands/cart.batchChange");
        batchChanges.push(mutations);
        return {
          ...serverCart,
          version: 3,
          items: [{ listingId: "lst_odd_3_2", quantity: 5, selected: true }],
        };
      },
    );
    const addItemsSpy = vi.spyOn(storefrontApi, "addItemsToCart");

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => {
        const activeUserIdRef = useRef<string | null>(null);
        const hook = useStorefrontCatalogAndBuyerData({
          user: null as LiveUser | null,
          activeUserIdRef,
          requireLogin: () => undefined,
          onOpenCartDrawer: () => undefined,
          onNotify: () => undefined,
        });
        return { hook, activeUserIdRef };
      },
      { wrapper },
    );

    // Simulate post-login sync callback firing before React re-renders user & cartQuery
    result.current.activeUserIdRef.current = "u_buyer_1";
    await act(async () => {
      await result.current.hook.handleAddBatchToCart(
        [{ listingId: "lst_odd_3_2", quantity: 3 }],
        "idem-576",
      );
    });

    expect(callOrder).toEqual([
      "GET /api/cart",
      "POST /api/commands/cart.batchChange",
    ]);
    expect(addItemsSpy).not.toHaveBeenCalled();
    expect(batchChanges).toEqual([
      [{ listingId: "lst_odd_3_2", quantity: 5, selected: true }],
    ]);
  });
});

describe("B03 #577: Clearance PIECE custom asset unit unification across PC and Mini-Program", () => {
  it("unifies custom unit 台 across PC itemUnitLabel, ProductDetailModal, inquiry drawer, and Mini-Program models", async () => {
    const pieceDetail = makePieceClearanceDetail();
    expect(resolveClearancePieceUnit(pieceDetail.assets)).toBe("台");
    expect(itemUnitLabel(pieceDetail)).toBe("台");
    expect(resolveInquiryPieceUnit(pieceDetail, "件")).toBe("台");

    // Mixed asset units fall back to 件
    const mixedAssets = [
      { name: "操作台", quantity: 5, unit: "台" },
      { name: "配套餐具", quantity: 5, unit: "套" },
    ];
    expect(resolveClearancePieceUnit(mixedAssets)).toBe("件");
    expect(
      itemUnitLabel(makePieceClearanceDetail({ assets: mixedAssets })),
    ).toBe("件");

    // TAKE_ALL stays 批
    expect(
      itemUnitLabel(makePieceClearanceDetail({ saleMode: "TAKE_ALL" })),
    ).toBe("批");

    // Mini-Program parity
    const { catalog, detailModel } = loadMiniProgramCatalogAndDetail();
    const rawMp = {
      id: "lot_piece_table",
      scene: "CLEARANCE",
      saleMode: "PIECE",
      priceCents: 42000,
      available: 10,
      availability: "AVAILABLE",
      assets: [{ name: "304不锈钢操作台", quantity: 10, unit: "台" }],
    };
    expect(catalog.resolveClearancePieceUnit(rawMp)).toBe("台");
    expect(catalog.stockText(rawMp)).toBe("现货 10 台");
    const decorated = catalog.decorateListing(rawMp);
    expect(decorated.unitText).toBe("台");
    expect(decorated.moqBadge).toBe("1台起购");
    expect(detailModel.computeQuantityState(1, rawMp).unitText).toBe("台");

    // PC ProductDetailModal main region renders 台 consistently
    const qc = createAppQueryClient();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/catalog/lot_piece_table")) {
        return Response.json(pieceDetail);
      }
      if (url.includes("/api/shops/mer_cl")) {
        return Response.json({
          merchantId: "mer_cl",
          shopName: "华东商用设备清仓仓",
          sellerType: "SELF_OPERATED",
        });
      }
      return Response.json({});
    });

    render(
      <QueryClientProvider client={qc}>
        <ProductDetailModal
          initialItem={pieceDetail}
          categories={[{ code: "EQUIPMENT", name: "商用设备" }]}
          isLoggedIn
          onClose={() => undefined}
          onGoHome={() => undefined}
          onSelectCategory={() => undefined}
          onOpenShop={() => undefined}
          onBuyNow={() => undefined}
          onAddBatchToCart={async () => undefined}
          onActiveListingChange={() => undefined}
          onRequireLogin={(fn) => fn()}
          onOpenMyQuotes={() => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/1台起批/)).toBeTruthy();
    expect(screen.getByText(/可售 10台/)).toBeTruthy();
    expect(screen.getByText("/台")).toBeTruthy();
  });
});

describe("B03 #578: HTTP 500 fault tolerance for deep-link detail, retry button, and sibling switch rollback", () => {
  it("preserves product route with retryable error state on deep-link 500 instead of kicking to #market", async () => {
    window.location.hash = "#market/product/lst_deep_500";
    const qc = createAppQueryClient();
    const notices: string[] = [];
    let attempt = 0;

    const loadedItem = makePieceClearanceDetail({
      id: "lst_deep_500",
      title: "重试后恢复的清仓设备",
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({
          status: "UP",
          liveMode: false,
          pcStorefrontEnabled: true,
          enabledScenes: ["WHOLESALE", "CLEARANCE"],
          allowedSellerTypes: ["SELF_OPERATED", "FACTORY", "MERCHANT"],
        });
      }
      if (url.includes("/api/categories")) {
        return Response.json([{ code: "EQUIPMENT", name: "商用设备", enabled: true }]);
      }
      if (url.includes("/api/catalog")) {
        return Response.json({ items: [], nextCursor: null });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    vi.spyOn(storefrontApi, "loadCatalogDetail").mockImplementation(async () => {
      attempt += 1;
      if (attempt === 1) {
        const err = new Error("Internal Server Error") as Error & {
          status?: number;
        };
        err.status = 500;
        throw err;
      }
      return loadedItem;
    });

    render(
      <QueryClientProvider client={qc}>
        <StorefrontApp
          user={null}
          onUserChange={() => undefined}
          onSwitchWorkspace={() => undefined}
          onLogout={async () => undefined}
          onNotify={(msg) => notices.push(msg)}
        />
      </QueryClientProvider>,
    );

    const errorBox = await screen.findByTestId("product-load-error-state");
    expect(errorBox.textContent).toContain("商品详情加载失败");
    expect(window.location.hash).toBe("#market/product/lst_deep_500");
    expect(notices.some((m) => m.includes("已下架"))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "重新加载" }));

    expect(
      await screen.findByRole("heading", { name: /重试后恢复的清仓设备/ }),
    ).toBeTruthy();
    expect(attempt).toBeGreaterThanOrEqual(2);
  });

  it("provides retry button on list-open 500 and rolls back activeId on sibling SKU switch 500", async () => {
    const qc = createAppQueryClient();
    const baseDetail = makeMultiSkuOddLowStockDetail();
    const detailWithPickup: CatalogDetail = {
      ...baseDetail,
      deliveryMethods: ["EXPRESS", "PICKUP"],
      pickupPoints: [
        {
          id: "pp_1",
          name: "滨江一号自提仓",
          address: "杭州市滨江区江南大道88号",
          contactPhone: "13800001111",
          hours: "09:00-18:00",
          enabled: true,
        },
      ],
    };

    let low5Calls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/catalog/sku_low_5")) {
        low5Calls += 1;
        if (low5Calls === 1) {
          return new Response(
            JSON.stringify({ code: "INTERNAL_ERROR", message: "db down" }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }
        return Response.json(detailWithPickup);
      }
      if (url.includes("/api/catalog/sku_high_40")) {
        return new Response(
          JSON.stringify({ code: "INTERNAL_ERROR", message: "sibling 500" }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/shops/mer_b03")) {
        return Response.json({
          merchantId: "mer_b03",
          shopName: "易富路自营仓",
          sellerType: "SELF_OPERATED",
        });
      }
      return Response.json({});
    });

    render(
      <QueryClientProvider client={qc}>
        <ProductDetailModal
          initialItem={baseDetail}
          categories={[{ code: "PACKAGING", name: "包装耗材" }]}
          isLoggedIn
          onClose={() => undefined}
          onGoHome={() => undefined}
          onSelectCategory={() => undefined}
          onOpenShop={() => undefined}
          onBuyNow={() => undefined}
          onAddBatchToCart={async () => undefined}
          onActiveListingChange={() => undefined}
          onRequireLogin={(fn) => fn()}
          onOpenMyQuotes={() => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    // Scenario B: initial detail fetch 500 shows alert + retry button
    const retryBtn = await screen.findByRole("button", { name: "重新加载" });
    fireEvent.click(retryBtn);

    // After retry succeeds, pickup store is restored and alert clears
    expect(await screen.findByText(/滨江一号自提仓/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();

    // Scenario C: switching to sibling sku_high_40 hits 500 -> activeId rolls back to sku_low_5
    fireEvent.click(screen.getByRole("button", { name: /^经典黑/ }));

    expect(
      await screen.findByText("规格详情加载失败，请重试"),
    ).toBeTruthy();
    const ivoryBtn = screen.getByRole("button", { name: /^象牙白/ });
    const blackBtn = screen.getByRole("button", { name: /^经典黑/ });
    expect(ivoryBtn.textContent).toContain("当前");
    expect(blackBtn.textContent).not.toContain("当前");
  });

  it("keeps ProductDetailModal mounted without duplicate route fetch when cold deep-link switches to an uncached sibling SKU", async () => {
    window.location.hash = "#market/product/sku_low_5";
    const qc = createAppQueryClient();
    const lowDetail = makeMultiSkuOddLowStockDetail();
    const highSibling = lowDetail.siblingSkus!.find(
      (s) => s.listingId === "sku_high_40",
    )!;
    const highDetail: CatalogDetail = {
      ...lowDetail,
      id: highSibling.listingId,
      skuCode: highSibling.skuCode,
      specs: highSibling.specs,
      available: highSibling.available,
      minOrderQty: highSibling.minOrderQty,
      purchaseStep: highSibling.purchaseStep,
      tiers: highSibling.tiers,
    };

    const loadCalls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({
          status: "UP",
          liveMode: false,
          pcStorefrontEnabled: true,
          enabledScenes: ["WHOLESALE", "CLEARANCE"],
          allowedSellerTypes: ["SELF_OPERATED", "FACTORY", "MERCHANT"],
        });
      }
      if (url.includes("/api/categories")) {
        return Response.json([{ code: "PACKAGING", name: "包装耗材", enabled: true }]);
      }
      if (url.includes("/api/catalog?")) {
        return Response.json({ items: [], nextCursor: null });
      }
      if (url.includes("/api/shops/mer_b03")) {
        return Response.json({
          merchantId: "mer_b03",
          shopName: "易富路自营仓",
          sellerType: "SELF_OPERATED",
        });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    vi.spyOn(storefrontApi, "loadCatalogDetail").mockImplementation(async (id) => {
      loadCalls.push(id);
      if (id === "sku_low_5") return lowDetail;
      if (id === "sku_high_40") return highDetail;
      throw new Error(`unexpected listing ${id}`);
    });

    render(
      <QueryClientProvider client={qc}>
        <StorefrontApp
          user={null}
          onUserChange={() => undefined}
          onSwitchWorkspace={() => undefined}
          onLogout={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    const blackBtn = await screen.findByRole("button", { name: /^经典黑/ });
    const qtyInputBefore = screen.getAllByRole("spinbutton")[0] as HTMLInputElement;
    fireEvent.change(qtyInputBefore, { target: { value: "4" } });
    expect(qtyInputBefore.value).toBe("4");
    const callsBeforeSwitch = loadCalls.length;

    fireEvent.click(blackBtn);

    await waitFor(() => {
      expect(window.location.hash).toBe("#market/product/sku_high_40");
      expect(
        screen.getByRole("button", { name: /^经典黑/ }).textContent,
      ).toContain("当前");
    });

    // ProductDetailModal instance stayed mounted (same input DOM node & matrix qty preserved)
    expect(qtyInputBefore.isConnected).toBe(true);
    expect(qtyInputBefore.value).toBe("4");
    // Only the sibling fetch triggered by ProductDetailModal occurred (no extra route-level refetch)
    expect(loadCalls.slice(callsBeforeSwitch)).toEqual(["sku_high_40"]);
  });
});
