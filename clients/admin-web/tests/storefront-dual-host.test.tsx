import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { BuyerCenterView } from "../src/pages/storefront/BuyerCenterView";
import { CheckoutModal } from "../src/pages/storefront/CheckoutModal";
import { ProductDetailModal } from "../src/pages/storefront/ProductDetailModal";
import { StorefrontApp } from "../src/pages/storefront/StorefrontApp";
import type {
  CatalogDetail,
  CatalogItem,
} from "../src/pages/storefront/storefrontTypes";
import type { LiveUser } from "../src/types";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(__dirname, "../src");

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

const buyerUser: LiveUser = {
  id: "usr_buyer_e2",
  login: "demo_buyer_shop",
  roles: ["BUYER"],
  permissions: [],
  merchants: [],
  suppliers: [],
};

const sampleWholesaleItemA: CatalogItem = {
  id: "lst_wh_red",
  spuId: "spu_box_01",
  skuCode: "BOX-RED-L",
  scene: "WHOLESALE",
  merchantId: "mer_self_01",
  merchantName: "易富路自营总仓",
  sellerType: "SELF_OPERATED",
  available: 200,
  availability: "AVAILABLE",
  title: "加厚周转收纳箱",
  category: "PACKAGING",
  priceCents: 1200,
  unit: "个",
  minOrderQty: 10,
  purchaseStep: 5,
  deliveryMethods: ["SHIP", "PICKUP"],
  publicUrl: "https://cdn.example.com/public/box-red.webp",
  specs: { 颜色: "橘红", 尺码: "大号" },
  tiers: [
    { threshold: 10, unitPriceCents: 1200 },
    { threshold: 50, unitPriceCents: 1000 },
  ],
};

const sampleWholesaleItemB: CatalogItem = {
  ...sampleWholesaleItemA,
  id: "lst_wh_blue",
  skuCode: "BOX-BLUE-L",
  specs: { 颜色: "深蓝", 尺码: "大号" },
  publicUrl: "https://cdn.example.com/public/box-blue.webp",
};

const sampleClearanceItem: CatalogItem = {
  id: "lst_cl_oven",
  scene: "CLEARANCE",
  merchantId: "mer_fac_02",
  merchantName: "浙江商用厨具工厂",
  sellerType: "FACTORY",
  available: 1,
  availability: "AVAILABLE",
  title: "商用双层不锈钢电烤箱整批",
  category: "EQUIPMENT",
  priceCents: 188000,
  saleMode: "TAKE_ALL",
  negotiable: true,
  deliveryMethods: ["PICKUP"],
  publicUrl: "https://cdn.example.com/public/oven.webp",
  disclosure: {
    condition: "DISPLAY_SAMPLE",
    publicLocation: "杭州余杭仓",
  },
};

let unregisterClient: (() => void) | null = null;

beforeEach(() => {
  ensureDomObservers();
  window.location.hash = "#market";
});

afterEach(() => {
  cleanup();
  unregisterClient?.();
  unregisterClient = null;
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

function createRegisteredQueryClient() {
  const qc = createAppQueryClient();
  unregisterClient = registerAppQueryClient(qc);
  return qc;
}

describe("Phase E-2: Legacy CSS Zeroing & Dual-Host Boundary", () => {
  it("confirms storefront.css, all styles/storefront/*.css, 00-design-tokens.css, StorefrontIcons.tsx, and legacy epoch loaders are physically deleted and full Tailwind v4 Preflight is active", () => {
    const retiredFiles = [
      "storefront.css",
      "styles/storefront",
      "styles/storefront/01-base-header-hero.css",
      "styles/storefront/02-cards-and-controls.css",
      "styles/storefront/03-detail-and-shop.css",
      "styles/storefront/04-cart-and-checkout.css",
      "styles/storefront/05-buyer-center-auth-footer.css",
      "styles/storefront/06-u1-matrix-and-toolbar.css",
      "styles/storefront/07-u1-cart-checkout-buyer.css",
      "styles/storefront/08-u1-disclosures-responsive.css",
      "styles/storefront/09-invoice-history.css",
      "styles/storefront/10-detail-status-and-logo.css",
      "styles/storefront/11-sticky-subpage-nav.css",
      "styles/00-design-tokens.css",
      "pages/storefront/StorefrontIcons.tsx",
      "pages/storefront/buyer-center/buyerCenterLoader.ts",
      "utils/useRequestEpoch.ts",
    ];

    for (const rel of retiredFiles) {
      expect(
        fs.existsSync(path.join(srcRoot, rel)),
        `Expected legacy file/dir to be deleted: ${rel}`,
      ).toBe(false);
    }

    const appCss = fs.readFileSync(
      path.join(srcRoot, "styles/app.css"),
      "utf8",
    );
    expect(appCss).toMatch(/@import\s+["']tailwindcss["']/);
    expect(appCss).toContain("@theme");
    expect(appCss).toContain("--color-brand-storefront: #ff5000;");

    const storefrontHostSrc = fs.readFileSync(
      path.join(srcRoot, "app/StorefrontHost.tsx"),
      "utf8",
    );
    expect(storefrontHostSrc).not.toMatch(/from\s+["']antd["']/);
    expect(storefrontHostSrc).not.toMatch(
      /from\s+["'][^"']*ConsoleThemeProvider["']/,
    );
  });
});

describe("Phase E-2: Storefront Browsing, Scene/Category Filtering & SKU Matrix Cart Batch", () => {
  it("renders catalog items with OSS CDN publicUrl and filters across wholesale and clearance tabs", async () => {
    const qc = createRegisteredQueryClient();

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
        return Response.json([
          { code: "PACKAGING", name: "包装耗材", enabled: true },
          { code: "EQUIPMENT", name: "商用设备", enabled: true },
        ]);
      }
      if (url.includes("/api/catalog")) {
        return Response.json({
          items: [sampleWholesaleItemA, sampleClearanceItem],
          nextCursor: null,
        });
      }
      if (url.includes("/api/cart")) {
        return Response.json({
          id: "cart_1",
          version: 1,
          ownerId: buyerUser.id,
          items: [],
          merchantGroups: [],
        });
      }
      if (url.includes("/api/query")) {
        return Response.json({ items: [], nextCursor: null });
      }
      return Response.json({});
    });

    render(
      <QueryClientProvider client={qc}>
        <StorefrontApp
          user={buyerUser}
          onUserChange={() => undefined}
          onSwitchWorkspace={() => undefined}
          onLogout={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findAllByText("加厚周转收纳箱")).toBeTruthy();
    expect(screen.getAllByText("商用双层不锈钢电烤箱整批")).toBeTruthy();

    const cdnImgs = screen.getAllByAltText(
      "加厚周转收纳箱",
    ) as HTMLImageElement[];
    expect(cdnImgs[0]?.src).toBe("https://cdn.example.com/public/box-red.webp");

    const clearanceTab = screen.getByRole("tab", { name: /企业清仓/ });
    fireEvent.click(clearanceTab);

    await waitFor(() => {
      expect(screen.queryByAltText("加厚周转收纳箱")).toBeNull();
      expect(
        screen.getAllByText("商用双层不锈钢电烤箱整批").length,
      ).toBeGreaterThan(0);
    });
  });

  it("supports multi-SKU matrix quantity stepping and batch add-to-cart", async () => {
    const qc = createRegisteredQueryClient();
    const detailWithSiblings: CatalogDetail = {
      ...sampleWholesaleItemA,
      siblingSkus: [
        {
          listingId: "lst_wh_red",
          offerId: "off_1",
          skuCode: "BOX-RED-L",
          title: "加厚周转收纳箱",
          specs: { 颜色: "橘红", 尺码: "大号" },
          unit: "个",
          minOrderQty: 10,
          purchaseStep: 5,
          tiers: sampleWholesaleItemA.tiers ?? [],
          priceCents: 1200,
          available: 200,
          availability: "AVAILABLE",
        },
        {
          listingId: "lst_wh_blue",
          offerId: "off_2",
          skuCode: "BOX-BLUE-L",
          title: "加厚周转收纳箱",
          specs: { 颜色: "深蓝", 尺码: "大号" },
          unit: "个",
          minOrderQty: 10,
          purchaseStep: 5,
          tiers: sampleWholesaleItemB.tiers ?? [],
          priceCents: 1200,
          available: 150,
          availability: "AVAILABLE",
        },
      ],
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/catalog/lst_wh_red")) {
        return Response.json(detailWithSiblings);
      }
      if (url.includes("/api/shops/mer_self_01")) {
        return Response.json({
          merchantId: "mer_self_01",
          shopName: "易富路自营总仓",
          sellerType: "SELF_OPERATED",
        });
      }
      return Response.json({});
    });

    const addedBatches: Array<Array<{ listingId: string; quantity: number }>> =
      [];

    render(
      <QueryClientProvider client={qc}>
        <ProductDetailModal
          initialItem={sampleWholesaleItemA}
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

    const redPlusBtn = await screen.findByRole("button", {
      name: "增加 橘红 · 大号",
    });
    const bluePlusBtn = screen.getByRole("button", {
      name: "增加 深蓝 · 大号",
    });

    fireEvent.click(redPlusBtn);
    fireEvent.click(bluePlusBtn);

    const addCartBtn = screen.getByRole("button", { name: /加入进货单/ });
    fireEvent.click(addCartBtn);

    await waitFor(() => {
      expect(addedBatches.length).toBe(1);
    });
    expect(addedBatches[0]).toEqual([
      { listingId: "lst_wh_red", quantity: 15 },
      { listingId: "lst_wh_blue", quantity: 10 },
    ]);
  });
});

describe("Phase E-2: CheckoutModal expectedTotalCents & PRICE_CHANGED Auto-Refresh", () => {
  it("previews quote, catches PRICE_CHANGED on order.place, auto-refreshes quote with diff banner, and retries with updated expectedTotalCents", async () => {
    const qc = createRegisteredQueryClient();

    let previewCalls = 0;
    const placePayloads: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({
          status: "UP",
          liveMode: false,
          pcStorefrontEnabled: true,
          wechatPaySimulator: true,
          wechatPayMode: "SIMULATOR",
        });
      }
      if (url.endsWith("/api/buyer/checkout-context")) {
        return Response.json({
          lines: [
            {
              listingId: "lst_wh_red",
              scene: "WHOLESALE",
              title: "加厚周转收纳箱",
              firstImage: "",
              quantity: 10,
              unit: "个",
              unitPriceCents: 1200,
              lineGoodsCents: 12000,
              availability: "AVAILABLE",
              available: true,
              disclosureSummary: "",
            },
          ],
          merchantId: "mer_self_01",
          shopName: "易富路自营总仓",
          legalName: "杭州易富路商贸有限公司",
          servicePhone: "400-800-0001",
          pickupAddress: "杭州市滨江区江南大道588号",
          sellerType: "SELF_OPERATED",
          taxPolicy: {
            supportedInvoiceTypes: ["NORMAL", "SPECIAL"],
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
          savedAddresses: [
            {
              id: "addr_1",
              version: 1,
              receiver: "王采购",
              phone: "13957106688",
              address: "杭州市滨江区江南大道588号",
              isDefault: true,
              createdAt: "2026-12-10T08:00:00Z",
              updatedAt: "2026-12-10T08:00:00Z",
            },
          ],
        });
      }
      if (url.includes("/api/commands/checkout.preview")) {
        previewCalls += 1;
        const nextGoods = previewCalls === 1 ? 12000 : 13500;
        return Response.json({
          data: {
            id: `chk_quote_${previewCalls}`,
            merchantId: "mer_self_01",
            goodsCents: nextGoods,
            freightCents: 0,
            totalCents: nextGoods,
            expiresAt: "2099-12-31T23:59:59Z",
            delivery: {
              method: "SHIP",
              receiver: "王采购",
              phone: "13957106688",
              address: "杭州市滨江区江南大道588号",
            },
            lines: [
              {
                listingId: "lst_wh_red",
                title: "加厚周转收纳箱",
                quantity: 10,
                goodsCents: nextGoods,
                fulfillmentMode: "SELF_WAREHOUSE",
              },
            ],
            pricingBreakdown: [
              {
                listingId: "lst_wh_red",
                quantity: 10,
                unitPriceCents: nextGoods / 10,
                goodsCents: nextGoods,
                pricingSource: "TIER",
              },
            ],
          },
        });
      }
      if (url.includes("/api/commands/order.place")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        placePayloads.push(body);
        if (placePayloads.length === 1) {
          return new Response(
            JSON.stringify({
              txOutcome: "REJECTED",
              code: "PRICE_CHANGED",
              message: "商品价格刚刚发生调整，请确认最新金额",
            }),
            {
              status: 409,
              headers: { "Content-Type": "application/json" },
            },
          );
        }
        return Response.json({
          data: {
            id: "ord_placed_e2",
            merchantId: "mer_self_01",
            sellerType: "SELF_OPERATED",
            scene: "WHOLESALE",
            state: "PENDING_PAYMENT",
            paymentState: "UNPAID",
            goodsCents: 13500,
            freightCents: 0,
            totalCents: 13500,
            delivery: {
              method: "SHIP",
              receiver: "王采购",
              phone: "13957106688",
              address: "杭州市滨江区江南大道588号",
            },
            lines: [
              {
                lineId: "ln_1",
                listingId: "lst_wh_red",
                title: "加厚周转收纳箱",
                quantity: 10,
                goodsCents: 13500,
              },
            ],
          },
        });
      }
      return Response.json({});
    });

    const createdOrders: string[] = [];

    render(
      <QueryClientProvider client={qc}>
        <CheckoutModal
          user={buyerUser}
          selections={[{ listingId: "lst_wh_red", quantity: 10 }]}
          fromCart={false}
          onClose={() => undefined}
          onOrderCreated={(order) => createdOrders.push(order.id)}
          onViewOrderInCenter={() => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    const submitBtn = await screen.findByRole("button", { name: "提交订单" });
    await waitFor(() => {
      expect(previewCalls).toBe(1);
    });

    fireEvent.click(submitBtn);

    expect(
      await screen.findByText(/应付总额由 ¥120\.00 变更为 ¥135\.00/),
    ).toBeTruthy();
    expect(placePayloads[0]?.expectedTotalCents).toBe(12000);
    expect(placePayloads[0]?.expectedPreviewId).toBe("chk_quote_1");
    expect(previewCalls).toBe(2);

    const confirmNewPriceBtn = screen.getByRole("button", {
      name: "确认新价并提交",
    });
    fireEvent.click(confirmNewPriceBtn);

    expect(await screen.findByText("订单已生成，请完成付款")).toBeTruthy();
    expect(placePayloads[1]?.expectedTotalCents).toBe(13500);
    expect(placePayloads[1]?.expectedPreviewId).toBe("chk_quote_2");
    expect(createdOrders).toEqual(["ord_placed_e2"]);
  });
});

describe("Phase E-2: BuyerCenterView & InvoiceHistory Tailwind v4 Migration", () => {
  it("loads buyer center invoices via TanStack Query and toggles InvoiceHistory PDF records", async () => {
    const qc = createRegisteredQueryClient();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=invoices")) {
        return Response.json({
          items: [
            {
              id: "inv_e2_01",
              version: 2,
              orderId: "ord_placed_e2",
              state: "ISSUED",
              invoiceType: "NORMAL",
              title: "杭州滨江集采贸易有限公司",
              amountCents: 13500,
              invoiceNo: "INV20261210001",
              evidenceId: "evi_pdf_01",
              history: [
                {
                  kind: "BLUE",
                  number: "INV20261210001",
                  amountCents: 13500,
                  evidenceId: "evi_pdf_01",
                  issuedAt: "2026-12-10T03:00:00Z",
                },
              ],
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes("/api/resources/invoices/inv_e2_01")) {
        return Response.json({
          id: "inv_e2_01",
          history: [
            {
              kind: "BLUE",
              number: "INV20261210001",
              amountCents: 13500,
              evidenceId: "evi_pdf_01",
              issuedAt: "2026-12-10T03:00:00Z",
            },
          ],
        });
      }
      if (url.includes("/api/query")) {
        return Response.json({ items: [], nextCursor: null });
      }
      return Response.json({});
    });

    render(
      <QueryClientProvider client={qc}>
        <BuyerCenterView
          userId={buyerUser.id}
          activeTab="invoices"
          onTabChange={() => undefined}
          onBackToMarket={() => undefined}
          onOpenShop={() => undefined}
          onOpenProductById={() => undefined}
          onPayOrder={() => undefined}
          onCheckoutWithQuote={() => undefined}
          onReorder={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText(/杭州滨江集采贸易有限公司/),
    ).toBeTruthy();

    const toggleHistoryBtn = screen.getByRole("button", {
      name: /查看票据历史/,
    });
    fireEvent.click(toggleHistoryBtn);

    expect(await screen.findByRole("button", { name: /查看 PDF/ })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /收起票据历史/ }),
    ).toBeTruthy();
  });
});
