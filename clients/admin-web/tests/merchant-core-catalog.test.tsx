import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import {
  MERCHANT_PERMISSION_CODES,
  resolveAccessContext,
} from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { MerchantApplyFormCore } from "../src/pages/buyer/MerchantApplyFormCore";
import { ClearanceLotsPage } from "../src/pages/merchant/ClearanceLotsPage";
import { MerchantDashboardPage } from "../src/pages/merchant/MerchantDashboardPage";
import { OffersPage } from "../src/pages/merchant/OffersPage";
import { StoreSettingsPage } from "../src/pages/merchant/StoreSettingsPage";
import type { LiveUser, Section } from "../src/types";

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

function createDeferred<T>() {
  let resolvePromise: (value: T | PromiseLike<T>) => void = () => undefined;
  let rejectPromise: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

const merchantRecord = {
  id: "mer_core_01",
  name: "义乌源头百货工厂仓",
  role: "OWNER",
  state: "ACTIVE",
  sellerType: "FACTORY",
  permissions: [...MERCHANT_PERMISSION_CODES],
};

const merchantOwnerUser: LiveUser = {
  id: "usr_mer_owner_01",
  login: "factory_owner",
  roles: ["SELLER"],
  permissions: [...MERCHANT_PERMISSION_CODES],
  merchants: [merchantRecord],
  suppliers: [],
};

const merchantAccess = resolveAccessContext({
  workspace: "merchant",
  liveUser: merchantOwnerUser,
  currentMerchant: merchantRecord,
});

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

describe("Wave F4a: MerchantDashboardPage Antd v6 KPIs & Todo Actions", () => {
  it("fetches merchant dashboard summary and datasets autonomously, renders todo statistics, and navigates to target sections", async () => {
    let dashboardSummaryCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("/api/dashboard?scope=merchant")) {
        dashboardSummaryCalls += 1;
        return Response.json({
          data: {
            scope: "merchant",
            merchantId: "mer_core_01",
            window: "7d",
            pendingQuotes: 4,
            pendingShipments: 7,
            pendingAfterSales: 2,
          },
        });
      }

      if (url.includes("view=orders")) {
        return Response.json({
          data: {
            items: [
              {
                id: "ord_mer_01",
                merchantId: "mer_core_01",
                buyerId: "usr_buyer_01",
                state: "PAID",
                totalCents: 128000,
                createdAt: new Date().toISOString(),
                items: [
                  {
                    listingId: "lst_w_01",
                    title: "加厚封箱胶带整箱装",
                    quantity: 10,
                    unitPriceCents: 12800,
                  },
                ],
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.includes("view=quotes") || url.includes("view=afterSales")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }

      if (url.includes("view=listings")) {
        return Response.json({
          data: {
            items: [
              {
                id: "lst_w_01",
                targetId: "off_w_01",
                stockId: "stk_w_01",
                merchantId: "mer_core_01",
                scene: "WHOLESALE",
                state: "PUBLISHED",
                version: 1,
                _merchantActive: true,
                _sellerType: "FACTORY",
                _inventory: { onHand: 8, reserved: 3, sold: 45, version: 1 },
                _detail: {
                  id: "off_w_01",
                  version: 1,
                  merchantId: "mer_core_01",
                  spuId: "spu_w_01",
                  skuCode: "TAPE-60",
                  title: "加厚封箱胶带整箱装",
                  category: "PACKAGING",
                  unit: "箱",
                  minOrderQty: 5,
                  purchaseStep: 5,
                  tiers: [{ threshold: 1, unitPriceCents: 12800 }],
                  deliveryMethods: ["SHIP"],
                  deliveryFeeCents: 0,
                  fulfillmentMode: "COMPANY_WAREHOUSE",
                },
              },
            ],
            nextCursor: null,
          },
        });
      }

      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    const visitedSections: Section[] = [];

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <MerchantDashboardPage
            liveUserId={merchantOwnerUser.id}
            merchantId="mer_core_01"
            merchantName="义乌源头百货工厂仓"
            userName="factory_owner"
            access={merchantAccess}
            onNavigate={(sec) => visitedSections.push(sec)}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(dashboardSummaryCalls).toBe(1);
    });

    expect(await screen.findByText("待报价")).toBeTruthy();
    expect(screen.getByText("待发货")).toBeTruthy();
    expect(screen.getByText("待处理售后")).toBeTruthy();
    expect(await screen.findByText("4")).toBeTruthy();
    expect(await screen.findByText("7")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /去报价/ }));
    expect(visitedSections).toContain("quotes");

    fireEvent.click(screen.getByRole("button", { name: /去发货/ }));
    expect(visitedSections).toContain("orders");
  });
});

describe("Wave F4a: OffersPage Tiered Pricing, Mixed-Batch Policy & Command Mutex", () => {
  it(
    "renders wholesale offers table and creates a mixed-batch policy via wholesale.mixed",
    async () => {
      let mixedPolicyCreated = false;
      const mixedCommands: unknown[] = [];

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();

        if (url.includes("view=listings")) {
          return Response.json({
            data: {
              items: [
                {
                  id: "lst_off_101",
                  targetId: "off_101",
                  stockId: "stk_101",
                  merchantId: "mer_core_01",
                  scene: "WHOLESALE",
                  state: "PUBLISHED",
                  version: 2,
                  _merchantActive: true,
                  _sellerType: "FACTORY",
                  _inventory: { onHand: 320, reserved: 20, sold: 85, version: 1 },
                  _detail: {
                    id: "off_101",
                    version: 2,
                    merchantId: "mer_core_01",
                    spuId: "spu_101",
                    skuCode: "CUP-500ML",
                    title: "500ml高透注塑奶茶杯整箱",
                    category: "PACKAGING",
                    unit: "箱",
                    minOrderQty: 10,
                    purchaseStep: 5,
                    tiers: [
                      { threshold: 1, unitPriceCents: 18000 },
                      { threshold: 50, unitPriceCents: 15000 },
                    ],
                    mixedGroupId: mixedPolicyCreated ? "mbp_01" : "",
                    deliveryMethods: ["SHIP", "PICKUP"],
                    deliveryFeeCents: 0,
                    description: "食品级PP材质耐高温",
                    images: ["ev_cup_1"],
                    specs: { 容量: "500ml", 装箱规格: "500只/箱" },
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                },
              ],
              nextCursor: null,
            },
          });
        }

        if (url.includes("view=mixed")) {
          return Response.json({
            data: {
              items: mixedPolicyCreated
                ? [
                    {
                      id: "mbp_01",
                      version: 1,
                      merchantId: "mer_core_01",
                      thresholdType: "QUANTITY",
                      minimum: 20,
                      waiveSkuMinimum: true,
                      quantityUnit: "箱",
                      enabled: true,
                    },
                  ]
                : [],
              nextCursor: null,
            },
          });
        }

        if (url.includes("/api/categories")) {
          return Response.json({
            data: [{ code: "PACKAGING", name: "包装耗材", enabled: true }],
          });
        }

        if (url.includes("/api/shops/mer_core_01")) {
          return Response.json({
            data: {
              merchantId: "mer_core_01",
              sellerType: "FACTORY",
              shopName: "义乌源头百货工厂仓",
              categories: ["PACKAGING"],
            },
          });
        }

        if (url.includes("view=suppliers")) {
          return Response.json({ data: { items: [], nextCursor: null } });
        }

        if (url.endsWith("/api/commands/wholesale.mixed")) {
          const body = JSON.parse(String(init?.body ?? "{}"));
          mixedCommands.push(body);
          mixedPolicyCreated = true;
          return Response.json({
            txOutcome: "COMMITTED",
            data: {
              id: "mbp_01",
              version: 1,
              merchantId: "mer_core_01",
              thresholdType: "QUANTITY",
              minimum: 20,
              waiveSkuMinimum: true,
              quantityUnit: "箱",
              enabled: true,
            },
          });
        }

        return Response.json({ data: {} });
      });

      const queryClient = createAppQueryClient();
      const onNotify = vi.fn();

      render(
        <QueryClientProvider client={queryClient}>
          <ConsoleThemeProvider surface="merchant">
            <OffersPage
              liveUserId={merchantOwnerUser.id}
              merchantId="mer_core_01"
              merchantName="义乌源头百货工厂仓"
              merchantState="ACTIVE"
              access={merchantAccess}
              onNotify={onNotify}
            />
          </ConsoleThemeProvider>
        </QueryClientProvider>,
      );

      expect(
        await screen.findByText("500ml高透注塑奶茶杯整箱"),
      ).toBeTruthy();
      expect(screen.getByText("2 档阶梯价")).toBeTruthy();
      expect(screen.getByText("300 箱")).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: /混批规则设置/ }));
      expect(await screen.findByText("新建混批规则组")).toBeTruthy();

      fireEvent.click(
        screen.getByRole("button", { name: "保存新增混批规则" }),
      );

      await waitFor(() => {
        expect(mixedCommands).toHaveLength(1);
      });
      expect(mixedCommands[0]).toMatchObject({
        merchantId: "mer_core_01",
        thresholdType: "QUANTITY",
        minimum: 20,
        waiveSkuMinimum: true,
        quantityUnit: "箱",
      });
      expect(await screen.findByText(/生效中/)).toBeTruthy();
    },
    15_000,
  );

  it(
    "reprices tiered pricing via QuoteEditor Form.List with double-click protection and invalidates catalog cache",
    async () => {
      let catalogFetchCount = 0;
      let repriced = false;
      const repriceCommands: unknown[] = [];
      const repriceDeferred = createDeferred<Response>();

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();

        if (url.includes("view=listings")) {
          catalogFetchCount += 1;
          return Response.json({
            data: {
              items: [
                {
                  id: "lst_off_101",
                  targetId: "off_101",
                  stockId: "stk_101",
                  merchantId: "mer_core_01",
                  scene: "WHOLESALE",
                  state: repriced ? "PENDING_REVIEW" : "PUBLISHED",
                  version: 2,
                  _merchantActive: true,
                  _sellerType: "FACTORY",
                  _inventory: { onHand: 320, reserved: 20, sold: 85, version: 1 },
                  _detail: {
                    id: "off_101",
                    version: repriced ? 3 : 2,
                    merchantId: "mer_core_01",
                    spuId: "spu_101",
                    skuCode: "CUP-500ML",
                    title: "500ml高透注塑奶茶杯整箱",
                    category: "PACKAGING",
                    unit: "箱",
                    minOrderQty: 10,
                    purchaseStep: 5,
                    tiers: repriced
                      ? [
                          { threshold: 1, unitPriceCents: 18000 },
                          { threshold: 50, unitPriceCents: 15000 },
                          { threshold: 100, unitPriceCents: 13800 },
                        ]
                      : [
                          { threshold: 1, unitPriceCents: 18000 },
                          { threshold: 50, unitPriceCents: 15000 },
                        ],
                    mixedGroupId: "",
                    deliveryMethods: ["SHIP", "PICKUP"],
                    deliveryFeeCents: 0,
                    description: "食品级PP材质耐高温",
                    images: ["ev_cup_1"],
                    specs: { 容量: "500ml", 装箱规格: "500只/箱" },
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                },
              ],
              nextCursor: null,
            },
          });
        }

        if (
          url.includes("view=mixed") ||
          url.includes("view=suppliers")
        ) {
          return Response.json({ data: { items: [], nextCursor: null } });
        }

        if (url.includes("/api/categories")) {
          return Response.json({
            data: [{ code: "PACKAGING", name: "包装耗材", enabled: true }],
          });
        }

        if (url.includes("/api/shops/mer_core_01")) {
          return Response.json({
            data: {
              merchantId: "mer_core_01",
              sellerType: "FACTORY",
              shopName: "义乌源头百货工厂仓",
              categories: ["PACKAGING"],
            },
          });
        }

        if (url.endsWith("/api/commands/wholesale.reprice")) {
          repriceCommands.push(JSON.parse(String(init?.body ?? "{}")));
          return repriceDeferred.promise;
        }

        return Response.json({ data: {} });
      });

      const queryClient = createAppQueryClient();
      const onNotify = vi.fn();

      render(
        <QueryClientProvider client={queryClient}>
          <ConsoleThemeProvider surface="merchant">
            <OffersPage
              liveUserId={merchantOwnerUser.id}
              merchantId="mer_core_01"
              merchantName="义乌源头百货工厂仓"
              merchantState="ACTIVE"
              access={merchantAccess}
              onNotify={onNotify}
            />
          </ConsoleThemeProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(await screen.findByText("500ml高透注塑奶茶杯整箱"));
      expect(
        await screen.findByText(/编辑商品与报价 · 货号 CUP-500ML/),
      ).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: /添加阶梯/ }));
      const tier3QtyInput = await screen.findByLabelText("第3档起订数量");
      const tier3PriceInput = await screen.findByLabelText("第3档单价");
      fireEvent.change(tier3QtyInput, { target: { value: "100" } });
      fireEvent.change(tier3PriceInput, { target: { value: "138" } });

      const saveRepriceBtn = screen.getByRole("button", {
        name: "保存并重新审核",
      });
      fireEvent.click(saveRepriceBtn);
      fireEvent.click(saveRepriceBtn);

      await waitFor(() => {
        expect(repriceCommands).toHaveLength(1);
      });
      expect(repriceCommands[0]).toMatchObject({
        offerId: "off_101",
        expectedVersion: 2,
        minOrderQty: 10,
        purchaseStep: 5,
        tiers: [
          { threshold: 1, unitPriceCents: 18000 },
          { threshold: 50, unitPriceCents: 15000 },
          { threshold: 100, unitPriceCents: 13800 },
        ],
      });

      repriced = true;
      await act(async () => {
        repriceDeferred.resolve(
          Response.json({
            txOutcome: "COMMITTED",
            data: { id: "off_101", version: 3 },
          }),
        );
        await repriceDeferred.promise;
      });

      await waitFor(() => {
        expect(catalogFetchCount).toBeGreaterThanOrEqual(2);
      });
      expect(await screen.findByText("3 档阶梯价")).toBeTruthy();
    },
    15_000,
  );
});

describe("Wave F4a: ClearanceLotsPage Asset Lines, Status Tags & Resubmit", () => {
  it("renders TAKE_ALL and PIECE clearance lots with asset breakdown, disclosure condition, status tags, and resubmit command", async () => {
    let resubmitted = false;
    const resubmitCommands: unknown[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("view=listings")) {
        return Response.json({
          data: {
            items: [
              {
                id: "lst_clr_201",
                targetId: "lot_201",
                stockId: "stk_clr_201",
                merchantId: "mer_core_01",
                scene: "CLEARANCE",
                state: "PUBLISHED",
                version: 1,
                _merchantActive: true,
                _inventory: { onHand: 1, reserved: 0, sold: 0, version: 1 },
                _detail: {
                  id: "lot_201",
                  version: 1,
                  merchantId: "mer_core_01",
                  title: "商超撤场不锈钢双温冷柜整批清仓",
                  category: "EQUIPMENT",
                  saleMode: "TAKE_ALL",
                  unitOrLotPriceCents: 680000,
                  negotiable: true,
                  assets: [
                    {
                      assetRef: "ast_1",
                      name: "双温展示冷柜",
                      quantity: 4,
                      unit: "台",
                    },
                    {
                      assetRef: "ast_2",
                      name: "不锈钢操作台",
                      quantity: 6,
                      unit: "张",
                    },
                  ],
                  disclosure: {
                    condition: "GOOD",
                    defects: "侧板有轻微搬运划痕，制冷正常",
                    manufactureYear: 2024,
                    publicLocation: "浙江金华义乌仓",
                    images: ["ev_clr_1"],
                    handoverTerms: "买家安排货拉拉现场装车",
                    afterSalesTerms: "现场通电验机后交割",
                    policyVersion: "vNext-D",
                  },
                  deliveryMethods: ["PICKUP"],
                  deliveryFeeCents: 0,
                  expiresAt: "2027-06-30T15:59:59Z",
                  fulfillmentMode: "COMPANY_WAREHOUSE",
                },
              },
              {
                id: "lst_clr_202",
                targetId: "lot_202",
                stockId: "stk_clr_202",
                merchantId: "mer_core_01",
                scene: "CLEARANCE",
                state: resubmitted ? "PENDING_REVIEW" : "REJECTED",
                reviewReason: resubmitted ? "" : "请补充实物铭牌与瑕疵特写图",
                version: 2,
                _merchantActive: true,
                _inventory: { onHand: 150, reserved: 10, sold: 40, version: 1 },
                _detail: {
                  id: "lot_202",
                  version: 1,
                  merchantId: "mer_core_01",
                  title: "库存尾货600型加厚周转箱拆卖",
                  category: "PACKAGING",
                  saleMode: "PIECE",
                  unitOrLotPriceCents: 1900,
                  negotiable: false,
                  assets: [
                    {
                      assetRef: "ast_3",
                      name: "600型加厚周转箱",
                      quantity: 200,
                      unit: "个",
                    },
                  ],
                  disclosure: {
                    condition: "NEW_UNUSED",
                    defects: "外包装纸箱压痕，箱体全新",
                    manufactureYear: 2025,
                    publicLocation: "浙江金华义乌仓",
                    images: ["ev_clr_2"],
                    handoverTerms: "物流直发或到仓自提",
                    afterSalesTerms: "破损包赔",
                    policyVersion: "vNext-D",
                  },
                  deliveryMethods: ["SHIP", "PICKUP"],
                  deliveryFeeCents: 0,
                  expiresAt: "2027-06-30T15:59:59Z",
                  fulfillmentMode: "COMPANY_WAREHOUSE",
                },
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.includes("/api/categories")) {
        return Response.json({
          data: [
            { code: "EQUIPMENT", name: "商用设备", enabled: true },
            { code: "PACKAGING", name: "包装耗材", enabled: true },
          ],
        });
      }

      if (url.includes("/api/shops/mer_core_01")) {
        return Response.json({
          data: {
            merchantId: "mer_core_01",
            sellerType: "FACTORY",
            shopName: "义乌源头百货工厂仓",
            categories: ["EQUIPMENT", "PACKAGING"],
          },
        });
      }

      if (url.includes("view=suppliers")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }

      if (url.endsWith("/api/commands/listing.resubmit")) {
        resubmitCommands.push(JSON.parse(String(init?.body ?? "{}")));
        resubmitted = true;
        return Response.json({
          txOutcome: "COMMITTED",
          data: { id: "lst_clr_202", state: "PENDING_REVIEW", version: 3 },
        });
      }

      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    const onNotify = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ClearanceLotsPage
            liveUserId={merchantOwnerUser.id}
            merchantId="mer_core_01"
            merchantState="ACTIVE"
            access={merchantAccess}
            onNotify={onNotify}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText("商超撤场不锈钢双温冷柜整批清仓"),
    ).toBeTruthy();
    expect(
      screen.getByText("明细：双温展示冷柜 × 4台、不锈钢操作台 × 6张"),
    ).toBeTruthy();
    expect(screen.getByText("整批打包")).toBeTruthy();
    expect(screen.getByText("支持议价")).toBeTruthy();
    expect(screen.getByText("按件销售")).toBeTruthy();
    expect(screen.getByText("请补充实物铭牌与瑕疵特写图")).toBeTruthy();
    expect(screen.getByText("已驳回")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "重新提审" }));
    await waitFor(() => {
      expect(resubmitCommands).toHaveLength(1);
    });
    expect(resubmitCommands[0]).toEqual({ listingId: "lst_clr_202" });
    expect(
      await screen.findByText("库存尾货600型加厚周转箱拆卖"),
    ).toBeTruthy();
  });
});

describe("Wave F4a: StoreSettingsPage & MerchantApplyFormCore", () => {
  it("renders StoreSettingsPage storefront profile and pickup points, and saves storefront settings via merchant.storefront", async () => {
    const storefrontCommands: unknown[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("/api/shops/mer_core_01")) {
        return Response.json({
          data: {
            merchantId: "mer_core_01",
            sellerType: "FACTORY",
            shopName: "义乌源头百货工厂仓",
            logoRef: "",
            intro: "源头工厂直供，支持混批与门店自提",
            servicePhone: "0579-85556666",
            pickupAddress: "义乌市国际商贸城一区东门总仓",
            categories: ["PACKAGING", "GENERAL"],
          },
        });
      }

      if (url.includes("view=pickupPoints")) {
        return Response.json({
          data: {
            items: [
              {
                id: "pp_01",
                version: 1,
                merchantId: "mer_core_01",
                name: "义乌国际商贸城一区自提点",
                address: "义乌市稠州北路118号一楼B2档",
                contactPhone: "13800138001",
                businessHours: "08:30-18:30",
                enabled: true,
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.includes("/api/resources/merchants/mer_core_01")) {
        return Response.json({
          data: {
            id: "mer_core_01",
            legalName: "义乌市精工百货制品有限公司",
            sellerType: "FACTORY",
            state: "ACTIVE",
            categories: ["PACKAGING", "GENERAL"],
            qualificationRef: "ev_qual_01",
            payeeRef: "MCH_PAYEE_01",
          },
        });
      }

      if (url.endsWith("/api/commands/merchant.storefront")) {
        storefrontCommands.push(JSON.parse(String(init?.body ?? "{}")));
        return Response.json({
          txOutcome: "COMMITTED",
          data: {
            merchantId: "mer_core_01",
            shopName: "义乌源头百货直营总仓",
            logoRef: "",
            intro: "源头工厂直供，支持混批与门店自提",
            servicePhone: "400-800-9988",
            pickupAddress: "义乌市国际商贸城一区东门总仓",
          },
        });
      }

      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    const onNotify = vi.fn();
    const onShopSaved = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <StoreSettingsPage
            merchantId="mer_core_01"
            merchantName="义乌源头百货工厂仓"
            merchantState="ACTIVE"
            liveUser={merchantOwnerUser}
            access={merchantAccess}
            onShopSaved={onShopSaved}
            onNotify={onNotify}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const shopNameInput = (await screen.findByLabelText(
      "店铺名称",
    )) as HTMLInputElement;
    await waitFor(() => {
      expect(shopNameInput.value).toBe("义乌源头百货工厂仓");
    });
    expect(screen.getByTestId("merchant-seller-type-badge").textContent).toBe(
      "工厂",
    );

    fireEvent.change(shopNameInput, {
      target: { value: "义乌源头百货直营总仓" },
    });
    fireEvent.change(screen.getByLabelText("客服电话"), {
      target: { value: "400-800-9988" },
    });

    fireEvent.click(screen.getByRole("button", { name: "保存店铺设置" }));

    await waitFor(() => {
      expect(storefrontCommands).toHaveLength(1);
    });
    expect(storefrontCommands[0]).toMatchObject({
      merchantId: "mer_core_01",
      shopName: "义乌源头百货直营总仓",
      servicePhone: "400-800-9988",
    });
    expect(onShopSaved).toHaveBeenCalledTimes(1);

    // 切换到自提门店页签校验门店表格渲染
    fireEvent.click(screen.getByRole("tab", { name: /自提门店 \(1\)/ }));
    expect(
      await screen.findByText("义乌国际商贸城一区自提点"),
    ).toBeTruthy();
    expect(screen.getByText("营业自提中")).toBeTruthy();
  });

  it("validates MerchantApplyFormCore inputs, uploads qualification evidence, and submits merchant.apply", async () => {
    const uploadedEvidences: unknown[] = [];
    const applyCommands: unknown[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.endsWith("/api/categories")) {
        return Response.json({
          data: [
            { code: "GENERAL", name: "日用百货", enabled: true },
            { code: "HARDWARE", name: "五金工具", enabled: true },
          ],
        });
      }

      if (url.endsWith("/api/evidence/upload")) {
        const body = init?.body;
        if (body instanceof FormData) {
          const uploadedFile = body.get("file");
          uploadedEvidences.push({
            purpose: String(body.get("purpose") ?? ""),
            mediaType: uploadedFile instanceof File ? uploadedFile.type : "",
            fileName: uploadedFile instanceof File ? uploadedFile.name : "",
          });
        }
        return Response.json({
          txOutcome: "COMMITTED",
          data: { id: "ev_license_901" },
        });
      }

      if (url.endsWith("/api/commands/merchant.apply")) {
        applyCommands.push(JSON.parse(String(init?.body ?? "{}")));
        return Response.json({
          txOutcome: "COMMITTED",
          data: {
            id: "mer_applied_901",
            legalName: "金华精工塑料包装制品厂",
            state: "APPLIED",
            categories: ["GENERAL", "HARDWARE"],
          },
        });
      }

      if (url.endsWith("/api/me")) {
        return Response.json({
          data: {
            id: "usr_new_applicant",
            login: "new_applicant",
            roles: ["BUYER"],
            permissions: [],
            merchants: [
              {
                id: "mer_applied_901",
                name: "金华精工塑料包装制品厂",
                role: "OWNER",
                state: "APPLIED",
              },
            ],
            suppliers: [],
          },
        });
      }

      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    const onApplied = vi.fn();
    const onNotify = vi.fn();

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MerchantApplyFormCore onApplied={onApplied} onNotify={onNotify} />
      </QueryClientProvider>,
    );

    const legalNameInput = await screen.findByLabelText("企业或个体名称");
    fireEvent.change(legalNameInput, {
      target: { value: "金华精工塑料包装制品厂" },
    });

    // 未上传营业执照时点击提交应拦截并提示
    fireEvent.click(
      screen.getByRole("button", { name: "提交免费开店申请" }),
    );
    expect(
      await screen.findByText("请上传清晰的营业执照照片"),
    ).toBeTruthy();
    expect(applyCommands).toHaveLength(0);

    // 点击快捷类目芯片增加 HARDWARE 类目并上传营业执照图片
    fireEvent.click(await screen.findByText("五金工具"));

    const fileInput = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    expect(fileInput).toBeTruthy();
    const licenseFile = new File(
      [new Uint8Array([137, 80, 78, 71])],
      "business-license.png",
      { type: "image/png" },
    );
    fireEvent.change(fileInput, { target: { files: [licenseFile] } });

    fireEvent.click(
      screen.getByRole("button", { name: "提交免费开店申请" }),
    );

    await waitFor(() => {
      expect(applyCommands).toHaveLength(1);
    });
    expect(uploadedEvidences).toHaveLength(1);
    expect(uploadedEvidences[0]).toMatchObject({
      purpose: "QUALIFICATION",
      mediaType: "image/png",
    });
    expect(applyCommands[0]).toEqual({
      legalName: "金华精工塑料包装制品厂",
      qualificationRef: "ev_license_901",
      categories: ["GENERAL", "HARDWARE"],
    });
    await waitFor(() => {
      expect(onApplied).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "usr_new_applicant",
          merchants: [
            expect.objectContaining({
              id: "mer_applied_901",
              state: "APPLIED",
            }),
          ],
        }),
      );
    });
  });
});
