import { createRequire } from "node:module";
import path from "node:path";
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_STOREFRONT_CAPABILITIES } from "../src/pages/storefront/app/storefrontCatalogRules";
import {
  filterAndSortCatalogItems,
  INITIAL_STOREFRONT_FILTER_STATE,
  storefrontFilterReducer,
} from "../src/pages/storefront/app/storefrontFilterReducer";
import { CatalogFilterBar } from "../src/pages/storefront/catalog/CatalogFilterBar";
import { ProductCardGrid } from "../src/pages/storefront/catalog/ProductCardGrid";
import { isCatalogHeroCollapsed } from "../src/pages/storefront/catalog/catalogGridModel";
import { ProductDetailPriceBanner } from "../src/pages/storefront/product-detail/ProductDetailPriceBanner";
import type {
  CatalogDetail,
  CatalogItem,
} from "../src/pages/storefront/storefrontTypes";
import { validateSharedWholesaleFields } from "../src/pages/merchant/offers/wholesaleCreateModel";
import { buildWholesaleCreateCommandPayload } from "../src/pages/merchant/offers/wholesaleCreateSubmit";
import {
  buildInitialQuoteProfileValues,
  validateQuoteProfileRevision,
} from "../src/pages/merchant/offers/quoteEditorModel";
import {
  createInitialClearanceCreateState,
  validateClearanceCreateForm,
} from "../src/pages/merchant/clearance/clearanceCreateModel";
import {
  createInitialClearanceReviseState,
  deriveReviseInitialInputs,
  validateClearanceReviseForm,
} from "../src/pages/merchant/clearance/clearanceReviseModel";
import type { MerchantClearanceLotRecord } from "../src/queries/merchantQueries";
import type { Product } from "../src/types";

const require = createRequire(import.meta.url);

function loadMiniProgramModules() {
  const uiPath = path.resolve(__dirname, "../../mini-program/utils/ui.js");
  const catalogPath = path.resolve(
    __dirname,
    "../../mini-program/utils/catalog.js",
  );
  const detailModelPath = path.resolve(
    __dirname,
    "../../mini-program/utils/detailModel.js",
  );
  const catalogPagerPath = path.resolve(
    __dirname,
    "../../mini-program/utils/catalogPager.js",
  );
  for (const modPath of [
    catalogPagerPath,
    detailModelPath,
    catalogPath,
    uiPath,
  ]) {
    delete require.cache[modPath];
  }
  return {
    ui: require(uiPath) as {
      api: { request: (url: string) => Promise<unknown> };
    },
    catalog: require(catalogPath) as {
      decorateListing: (
        x: Record<string, unknown>,
        names?: Record<string, string>,
      ) => Record<string, unknown>;
      filterAndSortListings: (
        rawItems: Record<string, unknown>[],
        opts?: Record<string, unknown>,
      ) => Record<string, unknown>[];
    },
    detailModel: require(detailModelPath) as {
      buildDetailViewState: (
        raw: Record<string, unknown>,
        names: Record<string, string>,
        cartCount: number,
      ) => {
        decorated: Record<string, unknown>;
        defaultQty: number;
        patch: Record<string, unknown>;
      };
    },
    catalogPager: require(catalogPagerPath) as {
      createCatalogListHandlers: (
        refreshMethod?: "reload" | "search",
      ) => Record<string, (...args: unknown[]) => unknown>;
      loadCatalogPage: (
        page: Record<string, unknown>,
        params: Record<string, unknown>,
        extraPatch?: Record<string, unknown>,
      ) => Promise<void>;
    },
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SAMPLE_WHOLESALE_ITEM: CatalogItem = {
  id: "off_drink_24",
  scene: "WHOLESALE",
  merchantId: "m_1",
  merchantName: "杭州食品源头厂",
  sellerType: "FACTORY",
  available: 120,
  availability: "AVAILABLE",
  title: "苏打气泡水整箱批",
  category: "GENERAL",
  unit: "箱",
  baseUnit: "瓶",
  unitsPerPackage: 24,
  packagingSpecText: "1箱 = 24瓶",
  referenceBaseUnitPriceText: "折合 ¥5.00/瓶",
  supportsSingleUnit: false,
  supportsSampleBuy: true,
  sampleUnitPriceCents: 1_500,
  maxSampleQty: 2,
  supportsMixedBatch: true,
  supportsInspection: false,
  minOrderQty: 5,
  purchaseStep: 1,
  tiers: [
    { threshold: 1, unitPriceCents: 13_000 },
    { threshold: 5, unitPriceCents: 12_000 },
  ],
  priceCents: 12_000,
  moqUnitPriceCents: 12_000,
  minPurchaseTotalCents: 60_000,
  lowestUnitPriceCents: 12_000,
  mixedMoqWaivable: false,
  deliveryMethods: ["SHIP", "PICKUP"],
  deliveryFeeCents: 0,
};

const PIECE_CLEARANCE_ITEM: CatalogItem = {
  id: "lot_bakery_12",
  scene: "CLEARANCE",
  merchantId: "m_2",
  merchantName: "自营清仓中心",
  sellerType: "SELF_OPERATED",
  available: 18,
  availability: "AVAILABLE",
  title: "烘焙礼盒尾货按箱清仓",
  category: "EQUIPMENT",
  saleMode: "PIECE",
  unit: "箱",
  baseUnit: "盒",
  unitsPerPackage: 12,
  packagingSpecText: "1箱 = 12盒",
  referenceBaseUnitPriceText: "折合 ¥8.33/盒",
  supportsSingleUnit: true,
  supportsSampleBuy: false,
  supportsMixedBatch: false,
  supportsInspection: true,
  priceCents: 10_000,
  minPurchaseTotalCents: 10_000,
  negotiable: true,
  deliveryMethods: ["PICKUP"],
  deliveryFeeCents: 0,
};

const TAKE_ALL_CLEARANCE_ITEM: CatalogItem = {
  id: "lot_take_all",
  scene: "CLEARANCE",
  merchantId: "m_2",
  merchantName: "自营清仓中心",
  sellerType: "SELF_OPERATED",
  available: 1,
  availability: "AVAILABLE",
  title: "整店冷柜打包清仓",
  category: "EQUIPMENT",
  saleMode: "TAKE_ALL",
  unit: "整批",
  baseUnit: "整批",
  unitsPerPackage: 1,
  supportsSingleUnit: false,
  supportsSampleBuy: false,
  supportsMixedBatch: false,
  supportsInspection: true,
  priceCents: 68_000,
  minPurchaseTotalCents: 68_000,
  negotiable: true,
  deliveryMethods: ["PICKUP"],
  deliveryFeeCents: 0,
};

describe("Slice-2D PC storefront capability filters, packaging conversion, and sample badges", () => {
  it("filters items accurately across singleUnitOnly, sampleOnly, mixedBatchOnly, inspectionOnly and collapses hero", () => {
    const all = [
      SAMPLE_WHOLESALE_ITEM,
      PIECE_CLEARANCE_ITEM,
      TAKE_ALL_CLEARANCE_ITEM,
    ];

    const singleState = storefrontFilterReducer(
      INITIAL_STOREFRONT_FILTER_STATE,
      { type: "SET_SINGLE_UNIT_ONLY", singleUnitOnly: true },
    );
    expect(filterAndSortCatalogItems(all, singleState).map((x) => x.id)).toEqual(
      ["lot_bakery_12"],
    );
    expect(isCatalogHeroCollapsed(singleState)).toBe(true);

    const sampleState = storefrontFilterReducer(
      INITIAL_STOREFRONT_FILTER_STATE,
      { type: "SET_SAMPLE_ONLY", sampleOnly: true },
    );
    expect(filterAndSortCatalogItems(all, sampleState).map((x) => x.id)).toEqual(
      ["off_drink_24"],
    );

    const mixedState = storefrontFilterReducer(
      INITIAL_STOREFRONT_FILTER_STATE,
      { type: "SET_MIXED_BATCH_ONLY", mixedBatchOnly: true },
    );
    expect(filterAndSortCatalogItems(all, mixedState).map((x) => x.id)).toEqual(
      ["off_drink_24"],
    );

    const inspectState = storefrontFilterReducer(
      INITIAL_STOREFRONT_FILTER_STATE,
      { type: "SET_INSPECTION_ONLY", inspectionOnly: true },
    );
    expect(
      filterAndSortCatalogItems(all, inspectState).map((x) => x.id),
    ).toEqual(["lot_bakery_12", "lot_take_all"]);

    const reset = storefrontFilterReducer(inspectState, { type: "RESET_ALL" });
    expect(reset.singleUnitOnly).toBe(false);
    expect(reset.sampleOnly).toBe(false);
    expect(reset.mixedBatchOnly).toBe(false);
    expect(reset.inspectionOnly).toBe(false);
    expect(isCatalogHeroCollapsed(reset)).toBe(false);
  });

  it("renders 3 capability filter capsules in CatalogFilterBar (hiding unbuyable sample pill) and fires toggles", () => {
    const onToggleSingle = vi.fn();
    const onToggleSample = vi.fn();
    const onToggleMixed = vi.fn();
    const onToggleInspection = vi.fn();

    render(
      <CatalogFilterBar
        capabilities={DEFAULT_STOREFRONT_CAPABILITIES}
        visibleCategories={[]}
        sellerFilterOptions={[]}
        scene="ALL"
        sceneCounts={{ all: 3, wholesale: 1, clearance: 2 }}
        selectedCategory="ALL"
        sellerFilter="ALL"
        appliedKeyword=""
        pickupOnly={false}
        singleUnitOnly={false}
        sampleOnly={false}
        mixedBatchOnly={false}
        inspectionOnly={false}
        sortBy="RECOMMENDED"
        filteredCount={1}
        hasAnyFilter={true}
        onSceneChange={vi.fn()}
        onSelectCategory={vi.fn()}
        onSellerFilterChange={vi.fn()}
        onClearKeyword={vi.fn()}
        onTogglePickupOnly={vi.fn()}
        onToggleSingleUnitOnly={onToggleSingle}
        onToggleSampleOnly={onToggleSample}
        onToggleMixedBatchOnly={onToggleMixed}
        onToggleInspectionOnly={onToggleInspection}
        onSortChange={vi.fn()}
        onResetFilters={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("filter-pill-sample")).toBeNull();
    fireEvent.click(screen.getByTestId("filter-pill-single-unit"));
    fireEvent.click(screen.getByTestId("filter-pill-mixed"));
    fireEvent.click(screen.getByTestId("filter-pill-inspection"));

    expect(onToggleSingle).toHaveBeenCalledWith(true);
    expect(onToggleSample).not.toHaveBeenCalled();
    expect(onToggleMixed).toHaveBeenCalledWith(true);
    expect(onToggleInspection).toHaveBeenCalledWith(true);
  });

  it("renders packaging conversion text and hides static sample badge on ProductCardGrid and ProductDetailPriceBanner", () => {
    render(
      <ProductCardGrid
        items={[SAMPLE_WHOLESALE_ITEM, TAKE_ALL_CLEARANCE_ITEM]}
        onSelectProduct={vi.fn()}
      />,
    );

    const packHints = screen.getAllByTestId("product-card-packaging");
    expect(packHints).toHaveLength(1);
    expect(packHints[0].textContent).toContain("1箱 = 24瓶");
    expect(packHints[0].textContent).toContain("折合 ¥5.00/瓶");

    expect(screen.queryByTestId("product-card-sample-badge")).toBeNull();
    expect(screen.queryByText(/支持拿样/)).toBeNull();

    cleanup();

    const detail: CatalogDetail = { ...SAMPLE_WHOLESALE_ITEM };
    render(
      <ProductDetailPriceBanner
        detail={detail}
        isClearance={false}
        isTakeAll={false}
        isMultiSku={false}
        loading={false}
        unit="箱"
        tierCols={[
          {
            threshold: 5,
            priceCents: 12_000,
            rangeLabel: "≥5箱",
            clickQty: 5,
          },
        ]}
        matchedTier={{ threshold: 5, unitPriceCents: 12_000 }}
        mixedBanner=""
        deadlineInfo={null}
        onSelectTierThreshold={vi.fn()}
      />,
    );

    expect(screen.getByTestId("detail-packaging-hint").textContent).toContain(
      "1箱 = 24瓶 · 折合 ¥5.00/瓶（按箱结算）",
    );
    expect(screen.queryByTestId("detail-sample-badge")).toBeNull();
    expect(screen.queryByTestId("product-detail-sample-badge")).toBeNull();
    expect(screen.queryByText(/支持拿样/)).toBeNull();
  });
});

describe("Slice-2D merchant listing packaging & sample form validation", () => {
  it("validates wholesale create/revise packaging conversion and sample policy fields", () => {
    const baseInput = {
      canCreate: true,
      category: "GENERAL",
      title: "苏打气泡水整箱批",
      spuId: "SPU-01",
      unit: "箱",
      baseUnit: "瓶",
      unitsPerPackage: "24",
      sampleUnitPriceYuan: "15.00",
      maxSampleQty: "2",
      selectedMixedPolicy: null,
      minOrderQty: "5",
      purchaseStep: "1",
      deliveryFeeYuan: "0",
      fulfillmentMode: "COMPANY_WAREHOUSE" as const,
      supplierId: "",
      supplierCostYuan: "",
      deliveryMethods: new Set(["SHIP"] as const),
      imageCount: 1,
      tiers: [{ threshold: "1", unitPrice: "120.00" }],
    };

    const okRes = validateSharedWholesaleFields(baseInput);
    expect(okRes.ok).toBe(true);
    if (!okRes.ok) return;
    expect(okRes.value.baseUnit).toBe("瓶");
    expect(okRes.value.unitsPerPackage).toBe(24);
    expect(okRes.value.sampleUnitPriceCents).toBe(1_500);
    expect(okRes.value.maxSampleQty).toBe(2);

    const payload = buildWholesaleCreateCommandPayload({
      merchantId: "m_1",
      spuId: "SPU-01",
      skuCode: "SKU-01",
      title: "苏打气泡水整箱批",
      category: "GENERAL",
      unit: "箱",
      mixedGroupId: "",
      specs: {},
      stock: 100,
      description: "整箱直供",
      images: [{ id: "ev_1", name: "a.jpg" }],
      fulfillmentMode: "COMPANY_WAREHOUSE",
      supplierId: "",
      supplierSkuCode: "",
      tiers: okRes.value.parsedTiers,
      shared: okRes.value,
    });
    expect(payload.baseUnit).toBe("瓶");
    expect(payload.unitsPerPackage).toBe(24);
    expect(payload.sampleUnitPriceCents).toBe(1_500);
    expect(payload.maxSampleQty).toBe(2);

    const missingBase = validateSharedWholesaleFields({
      ...baseInput,
      baseUnit: "",
      unitsPerPackage: "24",
    });
    expect(missingBase.ok).toBe(false);

    const partialSample = validateSharedWholesaleFields({
      ...baseInput,
      sampleUnitPriceYuan: "15.00",
      maxSampleQty: "",
    });
    expect(partialSample.ok).toBe(false);

    const mockProduct: Product = {
      id: "off_1",
      title: "苏打气泡水",
      mode: "wholesale",
      status: "PUBLISHED",
      merchantId: "m_1",
      merchantName: "测试商家",
      category: "GENERAL",
      price: 120,
      stock: 50,
      sold: 0,
      updatedAt: "刚刚",
      cover: "苏",
      accent: "mint",
      unit: "箱",
      baseUnit: "瓶",
      unitsPerPackage: 24,
      sampleUnitPriceCents: 1_500,
      maxSampleQty: 2,
      minOrderQty: 5,
    };

    const initProfile = buildInitialQuoteProfileValues({
      product: mockProduct,
      suppliers: [],
    });
    expect(initProfile.values.revBaseUnit).toBe("瓶");
    expect(initProfile.values.revUnitsPerPackage).toBe("24");
    expect(initProfile.values.revSampleUnitPriceYuan).toBe("15.00");
    expect(initProfile.values.revMaxSampleQty).toBe("2");

    // 清空包装与拿样后，修订请求显式发送重置值（unitsPerPackage=1, maxSampleQty=0）
    const cleared = validateQuoteProfileRevision(
      true,
      {
        ...initProfile.values,
        revBaseUnit: "",
        revUnitsPerPackage: "",
        revSampleUnitPriceYuan: "",
        revMaxSampleQty: "",
      },
      [{ id: "ev_1", name: "a.jpg" }],
      mockProduct,
    );
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect(cleared.value.baseUnit).toBe("");
    expect(cleared.value.unitsPerPackage).toBe(1);
    expect(cleared.value.sampleUnitPriceCents).toBeNull();
    expect(cleared.value.maxSampleQty).toBe(0);
  });

  it("validates clearance create/revise packaging conversion for PIECE mode", () => {
    const form = createInitialClearanceCreateState("EQUIPMENT", []);
    form.title = "烘焙礼盒按箱清仓";
    form.pieceUnit = "箱";
    form.baseUnit = "盒";
    form.unitsPerPackage = "12";
    form.images = [{ id: "ev_1", name: "lot.jpg" }];

    const created = validateClearanceCreateForm({
      form,
      merchantId: "m_1",
      seedSuffix: "001",
      canCreate: true,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.payload.baseUnit).toBe("盒");
    expect(created.payload.unitsPerPackage).toBe(12);

    const lot: MerchantClearanceLotRecord = {
      lotId: "lot_1",
      listingId: "lot_1",
      stockId: "lot_1",
      merchantId: "m_1",
      title: "烘焙礼盒按箱清仓",
      category: "EQUIPMENT",
      saleMode: "PIECE",
      assets: [{ assetRef: "A1", name: "礼盒", quantity: 10, unit: "箱" }],
      unitOrLotPriceCents: 10_000,
      negotiable: true,
      disclosure: {
        condition: "NEW_OVERSTOCK",
        defects: "外箱轻微压痕",
        manufactureYear: 2025,
        publicLocation: "杭州仓",
        images: ["ev_1"],
        handoverTerms: "自提或快递",
        afterSalesTerms: "清仓标准售后",
        policyVersion: "vNext-D",
        ownershipDeclaration: "合法所有",
      },
      deliveryMethods: ["SHIP"],
      deliveryFeeCents: 0,
      expiresAt: new Date(Date.now() + 10 * 86400_000).toISOString(),
      fulfillmentMode: "COMPANY_WAREHOUSE",
      supplierId: "",
      supplierSkuCode: "",
      supplierCostCents: null,
      baseUnit: "盒",
      unitsPerPackage: 12,
      lotVersion: 1,
      listingState: "PUBLISHED",
      listingVersion: 1,
      reviewReason: "",
      hasInventory: true,
      onHand: 10,
      reserved: 0,
      sold: 0,
      inventoryVersion: 1,
    };

    const reviseInit = createInitialClearanceReviseState(
      lot,
      [],
      deriveReviseInitialInputs(lot),
    );
    expect(reviseInit.baseUnit).toBe("盒");
    expect(reviseInit.unitsPerPackage).toBe("12");

    const revised = validateClearanceReviseForm({
      form: { ...reviseInit, unitsPerPackage: "6" },
      lot,
    });
    expect(revised.ok).toBe(true);
    if (!revised.ok) return;
    expect(revised.payload.baseUnit).toBe("盒");
    expect(revised.payload.unitsPerPackage).toBe(6);
  });
});

describe("Slice-2D WeChat Mini-Program packaging display and server capability filter pagination", () => {
  it("decorates packagingBadge & sampleBadge in catalog.js and detailModel.js", () => {
    const { catalog, detailModel } = loadMiniProgramModules();
    const decorated = catalog.decorateListing(
      SAMPLE_WHOLESALE_ITEM as unknown as Record<string, unknown>,
    );
    expect(decorated.packagingBadge).toBe("1箱 = 24瓶 · 折合 ¥5.00/瓶");
    expect(decorated.sampleBadge).toBe("支持拿样 ¥15.00");
    expect(decorated.sampleDetailText).toBe("支持拿样 ¥15.00/箱 · 限购 2箱");
    expect(decorated.supportsSampleBuy).toBe(true);
    expect(decorated.supportsMixedBatch).toBe(true);

    const detailView = detailModel.buildDetailViewState(
      {
        ...SAMPLE_WHOLESALE_ITEM,
        siblingSkus: [
          {
            listingId: "off_drink_24",
            skuCode: "SKU-DRINK-24",
            title: "苏打气泡水整箱批",
            specs: { 口味: "原味" },
            unit: "箱",
            unitsPerPackage: 24,
            packagingSpecText: "1箱 = 24瓶",
            referenceBaseUnitPriceText: "折合 ¥5.00/瓶",
            supportsSampleBuy: true,
            sampleUnitPriceCents: 1_500,
            priceCents: 12_000,
            available: 120,
          },
        ],
      },
      {},
      0,
    );
    expect(detailView.patch.packagingText).toBe("1箱 = 24瓶 · 折合 ¥5.00/瓶");
    expect(detailView.patch.sampleText).toBe("支持拿样 ¥15.00/箱 · 限购 2箱");
    const siblings = detailView.patch.siblingList as Array<
      Record<string, unknown>
    >;
    expect(siblings[0].packagingBadge).toBe("1箱 = 24瓶 · 折合 ¥5.00/瓶");
    expect(siblings[0].sampleBadge).toBe("支持拿样 ¥15.00");
  });

  it("resets cursor and forwards singleUnitOnly/sampleOnly/mixedBatchOnly/inspectionOnly to /api/catalog", async () => {
    const { ui, catalogPager } = loadMiniProgramModules();
    const requestedUrls: string[] = [];
    vi.spyOn(ui.api, "request").mockImplementation(async (url: string) => {
      requestedUrls.push(url);
      return { items: [SAMPLE_WHOLESALE_ITEM], nextCursor: "next_1" };
    });

    const handlers = catalogPager.createCatalogListHandlers();
    const page: Record<string, unknown> = {
      data: {
        names: {},
        rawItems: [{ id: "stale_item" }],
        items: [{ id: "stale_item" }],
        cursor: "old_cursor",
        sortBy: "DEFAULT",
        onlyInStock: false,
        singleUnitOnly: false,
        sampleOnly: false,
        mixedBatchOnly: false,
        inspectionOnly: false,
      },
      setData(patch: Record<string, unknown>) {
        Object.assign(this.data as Record<string, unknown>, patch);
      },
      applyView(rows: unknown[], extra: Record<string, unknown>) {
        handlers.applyView.call(this, rows, extra);
      },
      load(cursor: string) {
        return catalogPager.loadCatalogPage(this, { cursor });
      },
    };

    await handlers.toggleSampleOnly.call(page);
    expect((page.data as Record<string, unknown>).sampleOnly).toBe(true);
    expect(requestedUrls[0]).toContain("sampleOnly=true");
    expect(requestedUrls[0]).not.toContain("cursor=old_cursor");

    await handlers.toggleMixedBatchOnly.call(page);
    expect(requestedUrls[1]).toContain("sampleOnly=true");
    expect(requestedUrls[1]).toContain("mixedBatchOnly=true");

    await handlers.toggleSingleUnit.call(page);
    expect(requestedUrls[2]).toContain("singleUnitOnly=true");

    await handlers.toggleInspectionOnly.call(page);
    expect(requestedUrls[3]).toContain("inspectionOnly=true");
  });
});
