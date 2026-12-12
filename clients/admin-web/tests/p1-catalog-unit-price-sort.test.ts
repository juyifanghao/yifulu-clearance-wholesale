import { createRequire } from "node:module";
import path from "node:path";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sortCatalogItems } from "../src/pages/storefront/app/storefrontCatalogRules";
import { ProductCardGrid } from "../src/pages/storefront/catalog/ProductCardGrid";
import {
  formatTierColumns,
  itemUnitLabel,
  lowerWholesaleTierOf,
  minPurchaseTotalCentsOf,
  moqUnitPriceCentsOf,
} from "../src/pages/storefront/storefrontFormat";
import type { CatalogItem } from "../src/pages/storefront/storefrontTypes";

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
  const checkoutContextPath = path.resolve(
    __dirname,
    "../../mini-program/utils/checkoutContext.js",
  );
  const catalogPagerPath = path.resolve(
    __dirname,
    "../../mini-program/utils/catalogPager.js",
  );
  for (const modPath of [
    catalogPagerPath,
    checkoutContextPath,
    detailModelPath,
    catalogPath,
    uiPath,
  ]) {
    delete require.cache[modPath];
  }
  return {
    ui: require(uiPath) as {
      api: { request: (url: string) => Promise<unknown> };
      images: (x: unknown) => string[];
      specText: (specs: unknown) => string;
      decorateListing: (
        x: Record<string, unknown>,
        names?: Record<string, string>,
      ) => Record<string, unknown>;
    },
    catalog: require(catalogPath) as {
      stockText: (x: Record<string, unknown>) => string;
      decorateListing: (
        x: Record<string, unknown>,
        names?: Record<string, string>,
      ) => Record<string, unknown>;
      quantityHint: (
        qty: number,
        min: number,
        step: number,
        available: number,
        unit?: string,
      ) => string;
      resolveListingUnit: (x: Record<string, unknown>) => string;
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
      computeQuantityState: (
        rawQty: number | string,
        x: Record<string, unknown>,
      ) => {
        unitText: string;
        qtyHint: string;
        activeUnitPriceText: string;
        estSubtotalText: string;
        item: { tiers: Array<{ threshold: number; priceText: string }> };
      };
    },
    checkoutContext: require(checkoutContextPath) as {
      resolveCatalogSettlementContext: (
        settled: Array<{ status: string; value?: unknown; reason?: unknown }>,
        selections: Array<{
          listingId: string;
          quantity: number;
          quotationId?: string;
        }>,
        uiHelper: {
          images: (x: unknown) => string[];
          specText: (specs: unknown) => string;
        },
      ) => {
        previewItems: Array<{
          listingId: string;
          quantity: number;
          unit: string;
        }>;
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

describe("P1-01: Clearance custom unit (箱 / 整批) end-to-end consistency", () => {
  it("propagates 箱 across decorateListing, stockText, detailModel, resolveCatalogSettlementContext, and PC itemUnitLabel", () => {
    const { ui, catalog, detailModel, checkoutContext } =
      loadMiniProgramModules();

    const boxClearance = {
      id: "lot_box_120",
      scene: "CLEARANCE",
      saleMode: "PIECE",
      title: "304不锈钢保温餐盒尾货",
      category: "EQUIPMENT",
      unit: "箱",
      priceCents: 12_000,
      minPurchaseTotalCents: 12_000,
      available: 10,
      availability: "AVAILABLE",
      assets: [{ name: "保温餐盒整箱", quantity: 10, unit: "箱" }],
      disclosure: {
        condition: "NEW_OVERSTOCK",
        publicLocation: "杭州萧山仓",
        images: ["img_box_1"],
      },
    };

    expect(catalog.resolveListingUnit(boxClearance)).toBe("箱");
    expect(catalog.stockText(boxClearance)).toBe("现货 10 箱");

    const decorated = catalog.decorateListing(boxClearance);
    expect(decorated.unitText).toBe("箱");
    expect(decorated.priceText).toBe("120.00");
    expect(decorated.moqBadge).toBe("1箱起购");
    expect(decorated.stockText).toBe("现货 10 箱");
    expect(catalog.quantityHint(12, 1, 1, 10, decorated.unitText as string)).toBe(
      "超过当前可售库存（最多 10箱）",
    );

    // Detail view state + quantity state
    const detailView = detailModel.buildDetailViewState(boxClearance, {}, 0);
    expect(detailView.decorated.unitText).toBe("箱");
    const qtyState = detailModel.computeQuantityState(2, detailView.decorated);
    expect(qtyState.unitText).toBe("箱");
    expect(qtyState.activeUnitPriceText).toBe("120.00");
    expect(qtyState.estSubtotalText).toBe("240.00");

    // Checkout settlement context (including when only top-level unit is present or assets[0].unit is present)
    const settlementFromFull = checkoutContext.resolveCatalogSettlementContext(
      [{ status: "fulfilled", value: boxClearance }],
      [{ listingId: "lot_box_120", quantity: 3 }],
      ui,
    );
    expect(settlementFromFull.previewItems).toHaveLength(1);
    expect(settlementFromFull.previewItems[0].unit).toBe("箱");

    const boxAssetOnly = { ...boxClearance, unit: undefined };
    const settlementFromAsset = checkoutContext.resolveCatalogSettlementContext(
      [{ status: "fulfilled", value: boxAssetOnly }],
      [{ listingId: "lot_box_120", quantity: 2 }],
      ui,
    );
    expect(settlementFromAsset.previewItems[0].unit).toBe("箱");

    const takeAllClearance = {
      ...boxClearance,
      id: "lot_take_all",
      saleMode: "TAKE_ALL",
      unit: "整批",
    };
    expect(catalog.decorateListing(takeAllClearance).unitText).toBe("整批");
    const takeAllSettlement = checkoutContext.resolveCatalogSettlementContext(
      [{ status: "fulfilled", value: takeAllClearance }],
      [{ listingId: "lot_take_all", quantity: 1 }],
      ui,
    );
    expect(takeAllSettlement.previewItems[0].unit).toBe("整批");

    // PC Storefront unit resolution
    expect(itemUnitLabel(boxClearance as unknown as CatalogItem)).toBe("箱");
  });
});

describe("P1-02: Wholesale MOQ unit price (¥8.00) and minimum purchase total (¥80.00) consistency", () => {
  it("displays actual purchasable MOQ unit price ¥8.00 and 10件起批 · 最低 ¥80.00 on Mini-Program and PC ProductCardGrid", () => {
    const { catalog, detailModel } = loadMiniProgramModules();

    const strictMoqWholesale: CatalogItem = {
      id: "off_moq_10",
      scene: "WHOLESALE",
      merchantId: "mer_01",
      merchantName: "源头胶带直供厂",
      sellerType: "FACTORY",
      available: 200,
      availability: "AVAILABLE",
      title: "高粘封箱胶带整批特供",
      category: "PACKAGING",
      // Even if legacy/raw priceCents were 1000, client and backend resolve MOQ tier 800
      priceCents: 1_000,
      unit: "件",
      minOrderQty: 10,
      purchaseStep: 5,
      tiers: [
        { threshold: 1, unitPriceCents: 1_000 },
        { threshold: 10, unitPriceCents: 800 },
        { threshold: 100, unitPriceCents: 650 },
      ],
      deliveryMethods: ["SHIP"],
    };

    // Mini-Program decorateListing
    const decorated = catalog.decorateListing(
      strictMoqWholesale as unknown as Record<string, unknown>,
    );
    expect(decorated.priceCents).toBe(800);
    expect(decorated.moqUnitPriceCents).toBe(800);
    expect(decorated.minPurchaseTotalCents).toBe(8_000);
    expect(decorated.lowestUnitPriceCents).toBe(650);
    expect(decorated.mixedMoqWaivable).toBe(false);
    expect(decorated.priceText).toBe("8.00");
    expect(decorated.priceInt).toBe("8");
    expect(decorated.priceDec).toBe(".00");
    expect(decorated.moqBadge).toBe("10件起批 · 最低 ¥80.00");
    expect(decorated.tierHint).toBe("满100件 ¥6.50");

    // Mini-Program detail tier strip omits unreachable 1~9 ¥10.00 tier when not mixed-waivable
    const detailView = detailModel.buildDetailViewState(
      strictMoqWholesale as unknown as Record<string, unknown>,
      {},
      0,
    );
    const qtyState = detailModel.computeQuantityState(
      detailView.defaultQty,
      detailView.decorated,
    );
    expect(qtyState.activeUnitPriceText).toBe("8.00");
    expect(qtyState.estSubtotalText).toBe("80.00");
    expect(qtyState.item.tiers.map((t) => t.priceText)).toEqual([
      "8.00",
      "6.50",
    ]);

    // PC Storefront helpers + ProductCardGrid rendering
    expect(moqUnitPriceCentsOf(strictMoqWholesale)).toBe(800);
    expect(minPurchaseTotalCentsOf(strictMoqWholesale)).toBe(8_000);
    expect(lowerWholesaleTierOf(strictMoqWholesale)?.unitPriceCents).toBe(650);
    expect(
      formatTierColumns(
        strictMoqWholesale.tiers,
        strictMoqWholesale.minOrderQty,
        "件",
        false,
      ).map((c) => `${c.rangeLabel}:${c.priceCents}`),
    ).toEqual(["10~99件:800", "≥100件:650"]);

    render(
      React.createElement(ProductCardGrid, {
        items: [strictMoqWholesale],
        onSelectProduct: () => undefined,
      }),
    );
    expect(screen.getByText("8")).toBeTruthy();
    expect(screen.getByText("10件起批 · 最低 ¥80.00")).toBeTruthy();
    expect(screen.getByText("满100件 ¥6.50")).toBeTruthy();

    // PC sortCatalogItems sorts by effective MOQ unit price (800 vs 900), not unreachable tiers[0] or 1000-pc bulk tier
    const deceptiveBulkItem: CatalogItem = {
      ...strictMoqWholesale,
      id: "off_high_moq_price",
      title: "单件贵大货便宜",
      minOrderQty: 1,
      priceCents: 950,
      tiers: [
        { threshold: 1, unitPriceCents: 950 },
        { threshold: 500, unitPriceCents: 500 },
      ],
    };
    const sortedAsc = sortCatalogItems(
      [deceptiveBulkItem, strictMoqWholesale],
      "PRICE_ASC",
    );
    expect(sortedAsc.map((it) => it.id)).toEqual([
      "off_moq_10",
      "off_high_moq_price",
    ]);
  });
});

describe("P1-03: Mini-Program catalogPager server-side sortBy & inStockOnly with cursor reset", () => {
  it("resets cursor and rawItems on togglePriceSort / resetSort / toggleInStock and sends sortBy & inStockOnly to /api/catalog", async () => {
    const { ui, catalogPager } = loadMiniProgramModules();
    const requestedUrls: string[] = [];

    vi.spyOn(ui.api, "request").mockImplementation(async (url: string) => {
      requestedUrls.push(url);
      if (url.includes("inStockOnly=true") && url.includes("sortBy=PRICE_ASC")) {
        return {
          items: [
            {
              id: "off_2yuan_stock",
              scene: "WHOLESALE",
              title: "二元现货胶带",
              unit: "卷",
              minOrderQty: 5,
              purchaseStep: 5,
              priceCents: 200,
              moqUnitPriceCents: 200,
              minPurchaseTotalCents: 1_000,
              available: 100,
              availability: "AVAILABLE",
              tiers: [
                { threshold: 1, unitPriceCents: 500 },
                { threshold: 5, unitPriceCents: 200 },
              ],
            },
          ],
          nextCursor: "p:200:off_2yuan_stock",
        };
      }
      return {
        items: [
          {
            id: "off_default_1",
            scene: "WHOLESALE",
            title: "默认排序首屏商品",
            unit: "件",
            minOrderQty: 1,
            purchaseStep: 1,
            priceCents: 5_000,
            available: 10,
            availability: "AVAILABLE",
            tiers: [{ threshold: 1, unitPriceCents: 5_000 }],
          },
        ],
        nextCursor: "off_default_1",
      };
    });

    const handlers = catalogPager.createCatalogListHandlers();
    const page: Record<string, unknown> & {
      data: {
        scene: string;
        q: string;
        category: string;
        names: Record<string, string>;
        sortBy: string;
        onlyInStock: boolean;
        rawItems: Array<Record<string, unknown>>;
        items: Array<Record<string, unknown>>;
        cursor: string;
        loaded: boolean;
      };
      setData: (patch: Record<string, unknown>) => void;
      load: (cursor: string) => Promise<void>;
      togglePriceSort: () => Promise<void>;
      toggleInStock: () => Promise<void>;
      resetSort: () => Promise<void>;
      more: () => Promise<void>;
    } = Object.assign({}, handlers, {
      data: {
        scene: "WHOLESALE",
        q: "",
        category: "",
        names: {},
        sortBy: "DEFAULT",
        onlyInStock: false,
        rawItems: [],
        items: [],
        cursor: "",
        loaded: false,
      },
      setData(patch: Record<string, unknown>) {
        Object.assign(this.data, patch);
      },
      load(cursor: string) {
        return catalogPager.loadCatalogPage(this, {
          scene: this.data.scene,
          q: this.data.q,
          category: this.data.category,
          cursor,
        });
      },
    }) as never;

    // 1) Initial load: DEFAULT sort, inStockOnly omitted
    await page.load("");
    expect(requestedUrls[0]).toBe("/api/catalog?scene=WHOLESALE");
    expect(page.data.cursor).toBe("off_default_1");
    expect(page.data.rawItems).toHaveLength(1);

    // 2) Toggle inStockOnly -> clears cursor & rawItems, sends inStockOnly=true
    await page.toggleInStock();
    expect(page.data.onlyInStock).toBe(true);
    expect(requestedUrls[1]).toContain("scene=WHOLESALE");
    expect(requestedUrls[1]).toContain("inStockOnly=true");
    expect(requestedUrls[1]).not.toContain("cursor=");

    // 3) Toggle price sort -> switches to PRICE_ASC, resets cursor to page 1, receives ¥2 item & composite cursor
    await page.togglePriceSort();
    expect(page.data.sortBy).toBe("PRICE_ASC");
    expect(requestedUrls[2]).toContain("sortBy=PRICE_ASC");
    expect(requestedUrls[2]).toContain("inStockOnly=true");
    expect(requestedUrls[2]).not.toContain("cursor=");
    expect(page.data.cursor).toBe("p:200:off_2yuan_stock");
    expect(page.data.items).toHaveLength(1);
    expect(page.data.items[0].id).toBe("off_2yuan_stock");
    expect(page.data.items[0].priceText).toBe("2.00");

    // 4) Load next cursor page -> carries composite cursor + sortBy + inStockOnly
    await page.more();
    expect(requestedUrls[3]).toContain("sortBy=PRICE_ASC");
    expect(requestedUrls[3]).toContain("inStockOnly=true");
    expect(requestedUrls[3]).toContain(
      "cursor=" + encodeURIComponent("p:200:off_2yuan_stock"),
    );

    // 5) Toggle price sort again -> switches to PRICE_DESC, resets cursor
    await page.togglePriceSort();
    expect(page.data.sortBy).toBe("PRICE_DESC");
    expect(requestedUrls[4]).toContain("sortBy=PRICE_DESC");
    expect(requestedUrls[4]).not.toContain("cursor=");

    // 6) Reset sort -> returns to DEFAULT, omits sortBy, resets cursor
    await page.resetSort();
    expect(page.data.sortBy).toBe("DEFAULT");
    expect(requestedUrls[5]).not.toContain("sortBy=");
    expect(requestedUrls[5]).toContain("inStockOnly=true");
    expect(requestedUrls[5]).not.toContain("cursor=");
  });
});
