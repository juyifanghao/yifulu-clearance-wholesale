// @vitest-environment happy-dom

import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CatalogItemResponseDTOPublicAssetDTO,
  DisclosureResponseDTO,
  FlawHotspotDTO,
} from "../src/generated/contracts";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { ProductDetailModal } from "../src/pages/storefront/ProductDetailModal";
import { ProductDetailGallery } from "../src/pages/storefront/product-detail/ProductDetailGallery";
import { ProductDetailLowerTabs } from "../src/pages/storefront/product-detail/ProductDetailLowerTabs";
import { ProductInquiryDrawer } from "../src/pages/storefront/product-detail/ProductInquiryDrawer";
import { ProductSkuMatrixPanel } from "../src/pages/storefront/product-detail/ProductSkuMatrixPanel";
import type {
  CatalogDetail,
  ClearanceAssetItem,
  ClearanceDisclosureView,
  SiblingSkuItem,
} from "../src/pages/storefront/storefrontTypes";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderWithQueryClient(ui: React.ReactElement) {
  const qc = createAppQueryClient();
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const sampleHotspots: FlawHotspotDTO[] = [
  {
    id: "hs-1",
    part: "顶部冷凝器散热片",
    grade: "A",
    note: "散热翅片平整，无明显弯折变形",
    xPct: 24,
    yPct: 36,
  },
  {
    id: "hs-2",
    part: "右侧门封条下角",
    grade: "B",
    note: "边缘有轻微压痕，闭合气密性实测正常",
    xPct: 78,
    yPct: 68,
  },
];

describe("Batch 2: ProductSkuMatrixPanel dual-zone flex rows", () => {
  const skuA: SiblingSkuItem = {
    listingId: "sku_a",
    offerId: "sku_a",
    skuCode: "BOX-RED-L",
    title: "加厚周转箱",
    specs: { 颜色: "橘红", 规格: "大号" },
    unit: "箱",
    unitsPerPackage: 10,
    packagingSpecText: "10个/箱",
    referenceBaseUnitPriceText: "折合 ¥3.50/个",
    minOrderQty: 5,
    purchaseStep: 5,
    tiers: [
      { threshold: 5, unitPriceCents: 3500 },
      { threshold: 20, unitPriceCents: 3200 },
      { threshold: 50, unitPriceCents: 2900 },
    ],
    priceCents: 3500,
    deliveryFeeCents: 0,
    fulfillmentMode: "MERCHANT_STOCK",
    available: 25,
    availability: "AVAILABLE",
  };

  const skuB: SiblingSkuItem = {
    listingId: "sku_b",
    offerId: "sku_b",
    skuCode: "BOX-BLUE-L",
    title: "加厚周转箱",
    specs: { 颜色: "深蓝", 规格: "大号" },
    unit: "箱",
    minOrderQty: 5,
    purchaseStep: 5,
    tiers: [{ threshold: 5, unitPriceCents: 3600 }],
    priceCents: 3600,
    deliveryFeeCents: 1200,
    fulfillmentMode: "SUPPLIER_DROPSHIP",
    available: 100,
    availability: "AVAILABLE",
  };

  it("renders zero <table>, preserves aria-labels and 当前 badge, snaps tier pills, and enforces ceiling & delisted guards", () => {
    const onSelectActiveSku = vi.fn();
    const onChangeSkuDraft = vi.fn();
    const onStepSku = vi.fn();
    const onBlurSku = vi.fn();

    const { container, rerender } = render(
      <ProductSkuMatrixPanel
        activeId="sku_a"
        detail={{
          fulfillmentMode: "MERCHANT_STOCK",
          deliveryFeeCents: 0,
          freightPolicy: { mode: "FIXED", fixedFeeCents: 1200 },
        }}
        siblings={[skuA, skuB]}
        skuDrafts={{ sku_a: "20", sku_b: "0" }}
        delistedSiblingIds={new Set(["sku_b"])}
        onSelectActiveSku={onSelectActiveSku}
        onChangeSkuDraft={onChangeSkuDraft}
        onStepSku={onStepSku}
        onBlurSku={onBlurSku}
      />,
    );

    // Zero <table> elements, dual-zone flex list instead
    expect(container.querySelector("table")).toBeNull();
    expect(screen.getByRole("list")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);

    // Active badge & multi-unit packaging hint
    expect(screen.getByText("当前")).toBeTruthy();
    expect(screen.getByText("10个/箱 · 折合 ¥3.50/个")).toBeTruthy();

    // Preserved accessible names for E2E & regression tests
    expect(
      screen.getByRole("button", { name: "减少 橘红 · 大号" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("spinbutton", { name: "橘红 · 大号 采购数量" }),
    ).toBeTruthy();
    const plusA = screen.getByRole("button", {
      name: "增加 橘红 · 大号",
    }) as HTMLButtonElement;
    expect(plusA.disabled).toBe(false);

    // Active tier (qty=20 hits 20..49 tier) highlighted, clicking 50 tier clamps to available=25
    const activeTierBtn = screen.getByRole("button", {
      name: /20~49箱 ¥32\.00/,
    });
    expect(activeTierBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /≥50箱 ¥29\.00/ }));
    expect(onChangeSkuDraft).toHaveBeenCalledWith("sku_a", "25");

    // Delisted SKU disabled & labeled 已下架
    expect(screen.getByText("已下架")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "深蓝 · 大号" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("spinbutton", {
          name: "深蓝 · 大号 采购数量",
        }) as HTMLInputElement
      ).disabled,
    ).toBe(true);

    // Stock ceiling: rawQty=25 + step=5 > available=25 disables plus button
    rerender(
      <ProductSkuMatrixPanel
        activeId="sku_a"
        detail={{
          fulfillmentMode: "MERCHANT_STOCK",
          deliveryFeeCents: 0,
          freightPolicy: { mode: "FREE" },
        }}
        siblings={[skuA, skuB]}
        skuDrafts={{ sku_a: "25", sku_b: "0" }}
        onSelectActiveSku={onSelectActiveSku}
        onChangeSkuDraft={onChangeSkuDraft}
        onStepSku={onStepSku}
        onBlurSku={onBlurSku}
      />,
    );
    expect(
      (
        screen.getByRole("button", {
          name: "增加 橘红 · 大号",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("supports mixed-batch MOQ waiver when snapping wholesale tier pill", () => {
    const onChangeSkuDraft = vi.fn();
    const waivedSku: SiblingSkuItem = {
      ...skuA,
      available: 3,
      minOrderQty: 5,
      purchaseStep: 2,
      mixedGroupId: "mix_1",
      tiers: [
        { threshold: 5, unitPriceCents: 3500 },
        { threshold: 10, unitPriceCents: 3200 },
      ],
    };

    render(
      <ProductSkuMatrixPanel
        activeId="sku_a"
        detail={{
          fulfillmentMode: "MERCHANT_STOCK",
          mixedPolicy: {
            id: "mix_1",
            enabled: true,
            thresholdType: "QUANTITY",
            minimum: 10,
            waiveSkuMinimum: true,
            quantityUnit: "箱",
          },
        }}
        siblings={[waivedSku]}
        skuDrafts={{ sku_a: "0" }}
        onSelectActiveSku={vi.fn()}
        onChangeSkuDraft={onChangeSkuDraft}
        onStepSku={vi.fn()}
        onBlurSku={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /5~9箱 ¥35\.00/ }));
    expect(onChangeSkuDraft).toHaveBeenCalledWith("sku_a", "2");
  });
});

describe("Batch 2: ProductDetailGallery hotspots & fullscreen lightbox", () => {
  it("renders positioned hotspot pins, updates inspector on pin click without opening lightbox, and navigates/closes lightbox", async () => {
    const hotspotsWithInvalid: FlawHotspotDTO[] = [
      ...sampleHotspots,
      {
        id: "hs-clamped",
        part: "左下角踢脚板",
        grade: "C",
        note: "有磕碰掉漆痕迹",
        xPct: -12,
        yPct: 120,
      },
      {
        id: "hs-invalid",
        part: "",
        grade: "",
        note: "",
        xPct: 50,
        yPct: 50,
      },
    ];

    renderWithQueryClient(
      <ProductDetailGallery
        listingId="lot_101"
        category="EQUIPMENT"
        title="双门商用展示冷柜"
        images={["img_1", "img_2", "img_3"]}
        resetSeq={0}
        flawHotspots={hotspotsWithInvalid}
      />,
    );

    const pin1 = screen.getByTestId("flaw-hotspot-pin-1");
    const pin2 = screen.getByTestId("flaw-hotspot-pin-2");
    const pin3 = screen.getByTestId("flaw-hotspot-pin-3");
    expect(screen.queryByTestId("flaw-hotspot-pin-4")).toBeNull();

    expect(pin1.style.left).toBe("24%");
    expect(pin1.style.top).toBe("36%");
    expect(pin3.style.left).toBe("0%");
    expect(pin3.style.top).toBe("100%");

    // Initial inspector shows pin #1
    const inspector = screen.getByTestId("flaw-hotspot-inspector");
    expect(within(inspector).getByText("顶部冷凝器散热片")).toBeTruthy();
    expect(within(inspector).getByText("A级成色")).toBeTruthy();

    // Clicking pin #2 updates inspector and does NOT open lightbox
    fireEvent.click(pin2);
    expect(within(inspector).getByText("右侧门封条下角")).toBeTruthy();
    expect(within(inspector).getByText("B级轻瑕")).toBeTruthy();
    expect(
      within(inspector).getByText("边缘有轻微压痕，闭合气密性实测正常"),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();

    // Switching to secondary image hides pins & shows jump-back chip
    fireEvent.click(screen.getByRole("button", { name: "查看第 2 张实物图" }));
    expect(screen.queryByTestId("flaw-hotspot-pin-1")).toBeNull();
    const jumpBackBtn = screen.getByRole("button", {
      name: /主图含 3 处实拍打点/,
    });
    fireEvent.click(jumpBackBtn);
    expect(screen.getByTestId("flaw-hotspot-pin-1")).toBeTruthy();

    // Open lightbox from zoom button
    fireEvent.click(
      screen.getByRole("button", { name: "放大查看高清实物图" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: /高清实物图预览/,
    });
    expect(within(dialog).getByText("1 / 3")).toBeTruthy();

    // Next/prev buttons & keyboard ArrowRight / ArrowLeft navigation
    fireEvent.click(screen.getByRole("button", { name: "下一张实物图" }));
    expect(within(dialog).getByText("2 / 3")).toBeTruthy();

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(within(dialog).getByText("3 / 3")).toBeTruthy();

    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(within(dialog).getByText("2 / 3")).toBeTruthy();

    // Close lightbox with close button
    fireEvent.click(screen.getByRole("button", { name: "关闭高清预览" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // Reopen and close via Escape
    fireEvent.click(
      screen.getByRole("button", { name: "放大查看高清实物图" }),
    );
    expect(
      await screen.findByRole("dialog", { name: /高清实物图预览/ }),
    ).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });
});

describe("Batch 2: ProductDetailLowerTabs V11 fields & deduplication", () => {
  type ClearanceDisclosureExt = ClearanceDisclosureView &
    Partial<
      Pick<
        DisclosureResponseDTO,
        "flawHotspots" | "ownershipDeclaration" | "policyVersion"
      >
    >;
  type ClearanceAssetExt = ClearanceAssetItem &
    Partial<
      Pick<
        CatalogItemResponseDTOPublicAssetDTO,
        "assetRef" | "allocatedPriceCents"
      >
    >;

  const assets: ClearanceAssetExt[] = [
    {
      assetRef: "EQ-2026-001",
      name: "立式双门展示冷柜",
      quantity: 2,
      unit: "台",
      allocatedPriceCents: 380000,
    },
    {
      assetRef: "",
      name: "不锈钢操作台",
      quantity: 1,
      unit: "张",
      allocatedPriceCents: null,
    },
  ];

  const disclosure: ClearanceDisclosureExt = {
    condition: "USED_EQUIPMENT",
    manufactureYear: 2023,
    publicLocation: "苏州工业园3号仓",
    defects:
      "右门封条下角轻微压痕。冷凝器散热片已做除尘保养，现场支持通电测温。",
    handoverTerms: "自提免装卸费，专车发运由买方确认运费后安排叉车上车。",
    afterSalesTerms:
      "按清单实况交接，签收发现单件功能故障可按分摊货值折价退赔。",
    ownershipDeclaration:
      "本批设备为本店自购闭店资产，已结清全部货款且无抵押查封。",
    policyVersion: "V11-2026.12",
    flawHotspots: sampleHotspots,
  };

  const detail = {
    id: "lot_v11",
    scene: "CLEARANCE",
    merchantId: "mer_01",
    merchantName: "苏州仓储设备厂",
    available: 1,
    availability: "AVAILABLE",
    title: "闭店商用冷柜与操作台整批清仓",
    category: "EQUIPMENT",
    priceCents: 450000,
    disclosure,
    assets,
  } as CatalogDetail;

  it("renders concise direct bar, assetRef/allocatedPriceCents table, hotspot records, ownershipDeclaration, and policyVersion", () => {
    render(
      <ProductDetailLowerTabs
        detail={detail}
        isClearance
        unit="批"
        minQty={1}
        stepQty={1}
        mixedBanner=""
        deadlineInfo={{ dateText: "2026-12-31", remainText: "剩余 3 天" }}
      />,
    );

    const directBar = screen.getByTestId("clearance-disclosure-direct");
    expect(within(directBar).getByText("规范 V11-2026.12")).toBeTruthy();
    expect(within(directBar).getByText("已附合法权属声明")).toBeTruthy();
    expect(within(directBar).getByText("含 2 处瑕疵打点")).toBeTruthy();
    // Deduplication: full multi-sentence defects text does NOT appear verbatim in the top bar
    expect(directBar.textContent).not.toContain("冷凝器散热片已做除尘保养");

    // Tab 1: manifest with assetRef & allocatedPriceCents
    expect(screen.getByRole("columnheader", { name: "序号" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "资产编号" })).toBeTruthy();
    expect(
      screen.getByRole("columnheader", { name: "物品名称与规格" }),
    ).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "数量" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "单位" })).toBeTruthy();
    expect(
      screen.getByRole("columnheader", { name: "参考分摊货值" }),
    ).toBeTruthy();
    expect(screen.getByText("EQ-2026-001")).toBeTruthy();
    expect(screen.getByText("¥3,800.00")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(2);

    // Tab 2: condition with full defects & hotspot records
    fireEvent.click(screen.getByRole("tab", { name: "成色与验货说明" }));
    expect(
      screen.getByText(/冷凝器散热片已做除尘保养，现场支持通电测温/),
    ).toBeTruthy();
    expect(screen.getByText("实拍瑕疵打点记录（2 处）")).toBeTruthy();
    expect(screen.getByText("顶部冷凝器散热片")).toBeTruthy();
    expect(screen.getByText("右侧门封条下角")).toBeTruthy();

    // Tab 3: guarantee with explicit ownershipDeclaration & policyVersion
    fireEvent.click(screen.getByRole("tab", { name: "提货与交易保障" }));
    expect(screen.getByText("合法权属声明")).toBeTruthy();
    expect(
      screen.getByText(
        "本批设备为本店自购闭店资产，已结清全部货款且无抵押查封。",
      ),
    ).toBeTruthy();
    expect(screen.getByText("披露规范版本")).toBeTruthy();
    expect(screen.getByText("V11-2026.12")).toBeTruthy();
  });
});

describe("Batch 2: ProductInquiryDrawer 3-row textareas & ProductDetailModal responsive grid", () => {
  const clearanceDetail = {
    id: "lot_modal_1",
    scene: "CLEARANCE",
    saleMode: "TAKE_ALL",
    negotiable: true,
    merchantId: "mer_01",
    merchantName: "苏州仓储设备厂",
    available: 1,
    availability: "AVAILABLE",
    title: "商用冷柜清仓批次",
    category: "EQUIPMENT",
    priceCents: 380000,
    images: ["img_main"],
    disclosure: {
      condition: "USED_EQUIPMENT",
      flawHotspots: sampleHotspots,
    },
  } as CatalogDetail;

  it("renders 3-row <textarea> for both bidNote and visitNote", () => {
    const { rerender } = renderWithQueryClient(
      <ProductInquiryDrawer
        mode="bid"
        openToken={1}
        hidden={false}
        detail={clearanceDetail}
        isTakeAll
        safeQty={1}
        parsedQty={1}
        minQty={1}
        stepQty={1}
        unit="批"
        estTotalCents={380000}
        isLoggedIn
        onClose={vi.fn()}
        onRequireLogin={vi.fn()}
        onOpenMyQuotes={vi.fn()}
        onUnavailable={vi.fn()}
        onNotify={vi.fn()}
      />,
    );

    const bidNoteField = screen.getByPlaceholderText(
      "提货时间或采购说明",
    ) as HTMLTextAreaElement;
    expect(bidNoteField.tagName).toBe("TEXTAREA");
    expect(bidNoteField.getAttribute("rows")).toBe("3");

    rerender(
      <QueryClientProvider client={createAppQueryClient()}>
        <ProductInquiryDrawer
          mode="visit"
          openToken={2}
          hidden={false}
          detail={clearanceDetail}
          isTakeAll
          safeQty={1}
          parsedQty={1}
          minQty={1}
          stepQty={1}
          unit="批"
          estTotalCents={380000}
          isLoggedIn
          onClose={vi.fn()}
          onRequireLogin={vi.fn()}
          onOpenMyQuotes={vi.fn()}
          onUnavailable={vi.fn()}
          onNotify={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const visitNoteField = screen.getByPlaceholderText(
      "如：2人到场通电验货",
    ) as HTMLTextAreaElement;
    expect(visitNoteField.tagName).toBe("TEXTAREA");
    expect(visitNoteField.getAttribute("rows")).toBe("3");
    expect(visitNoteField.maxLength).toBe(1000);
  });

  it("uses 2-col lg / 3-col xl grid and wires clearance flawHotspots into gallery", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/catalog/lot_modal_1")) {
        return Response.json(clearanceDetail);
      }
      if (url.includes("/api/shops/mer_01")) {
        return Response.json({
          merchantId: "mer_01",
          shopName: "苏州仓储设备厂",
          sellerType: "FACTORY",
        });
      }
      return Response.json({});
    });

    const { container } = renderWithQueryClient(
      <ProductDetailModal
        initialItem={clearanceDetail}
        categories={[{ code: "EQUIPMENT", name: "商用设备" }]}
        isLoggedIn
        onClose={vi.fn()}
        onGoHome={vi.fn()}
        onSelectCategory={vi.fn()}
        onOpenShop={vi.fn()}
        onBuyNow={vi.fn()}
        onAddBatchToCart={async () => undefined}
        onRequireLogin={(fn) => fn()}
        onOpenMyQuotes={vi.fn()}
        onNotify={vi.fn()}
      />,
    );

    expect(await screen.findByTestId("flaw-hotspot-pin-1")).toBeTruthy();
    const grid = container.querySelector(
      ".lg\\:grid-cols-\\[340px_minmax\\(0\\,1fr\\)\\]",
    );
    expect(grid).toBeTruthy();
    expect(grid?.className).toContain(
      "xl:grid-cols-[360px_minmax(0,1fr)_244px]",
    );
    expect(container.querySelector(".lg\\:col-span-2.xl\\:col-span-1")).toBeTruthy();
  });
});
