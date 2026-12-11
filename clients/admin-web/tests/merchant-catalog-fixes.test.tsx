import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import {
  MERCHANT_PERMISSION_CODES,
  resolveAccessContext,
} from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { OffersPage } from "../src/pages/merchant/OffersPage";
import { WholesaleCreateDrawer } from "../src/pages/merchant/offers/WholesaleCreateDrawer";
import {
  makeDraftStorageKey,
  readSavedWholesaleDraft,
  writeSavedWholesaleDraft,
  type WholesaleSavedDraft,
} from "../src/pages/merchant/offers/offerHelpers";
import {
  buildSlidingPageWindow,
  paginateOffers,
  retainUnresolvedSelectionKeys,
} from "../src/pages/merchant/offers/offersCatalogModel";
import { validateQuoteProfileRevision } from "../src/pages/merchant/offers/quoteEditorModel";
import {
  validateAndBuildBatchRowPlans,
  validateSharedWholesaleFields,
  validateSingleWholesaleFields,
} from "../src/pages/merchant/offers/wholesaleCreateModel";
import { api } from "../src/services/api";
import type { LiveUser, Product, SupplierItem } from "../src/types";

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

const activeMerchant = {
  id: "mer_cat_01",
  name: "义乌源头百货工厂仓",
  role: "OWNER",
  state: "ACTIVE",
  sellerType: "FACTORY",
  permissions: [...MERCHANT_PERMISSION_CODES],
};

const ownerUser: LiveUser = {
  id: "usr_owner_a",
  login: "owner_a",
  roles: ["SELLER"],
  permissions: [...MERCHANT_PERMISSION_CODES],
  merchants: [activeMerchant],
  suppliers: [],
};

const ownerAccess = resolveAccessContext({
  workspace: "merchant",
  liveUser: ownerUser,
  currentMerchant: activeMerchant,
});

const createOnlyMerchant = {
  ...activeMerchant,
  role: "CATALOG_CREATOR",
  permissions: ["merchant.wholesale.create", "merchant.inventory.read"],
};

const createOnlyUser: LiveUser = {
  id: "usr_staff_create",
  login: "staff_create",
  roles: ["SELLER"],
  permissions: ["merchant.wholesale.create", "merchant.inventory.read"],
  merchants: [createOnlyMerchant],
  suppliers: [],
};

const createOnlyAccess = resolveAccessContext({
  workspace: "merchant",
  liveUser: createOnlyUser,
  currentMerchant: createOnlyMerchant,
});

const sampleSuppliers: SupplierItem[] = [
  {
    id: "sup_01",
    merchantId: "mer_cat_01",
    name: "义乌源头代发一厂",
    contactName: "张厂长",
    contactPhone: "13800138000",
    state: "ACTIVE",
    version: 1,
    hasApiKey: false,
  },
];

function makeRawListing(overrides: {
  id: string;
  title: string;
  state?: string;
  skuCode?: string;
  mixedGroupId?: string;
  fulfillmentMode?: "COMPANY_WAREHOUSE" | "SUPPLIER_DROPSHIP";
  supplierId?: string;
}) {
  const id = overrides.id;
  return {
    id: `lst_${id}`,
    targetId: id,
    stockId: `stk_${id}`,
    merchantId: "mer_cat_01",
    scene: "WHOLESALE",
    state: overrides.state ?? "PUBLISHED",
    version: 2,
    _merchantActive: true,
    _sellerType: "FACTORY",
    _inventory: { onHand: 220, reserved: 20, sold: 30, version: 1 },
    _detail: {
      id,
      version: 2,
      merchantId: "mer_cat_01",
      spuId: `spu_${id}`,
      skuCode: overrides.skuCode ?? `SKU-${id}`,
      title: overrides.title,
      category: "PACKAGING",
      unit: "箱",
      minOrderQty: 10,
      purchaseStep: 5,
      tiers: [
        { threshold: 1, unitPriceCents: 18000 },
        { threshold: 50, unitPriceCents: 15000 },
      ],
      mixedGroupId: overrides.mixedGroupId ?? "",
      deliveryMethods:
        overrides.fulfillmentMode === "SUPPLIER_DROPSHIP"
          ? ["SHIP"]
          : ["SHIP", "PICKUP"],
      deliveryFeeCents: 0,
      description: "食品级PP材质耐高温",
      images: ["ev_cup_1"],
      specs: { 容量: "500ml" },
      fulfillmentMode: overrides.fulfillmentMode ?? "COMPANY_WAREHOUSE",
      supplierId: overrides.supplierId ?? "",
      supplierSkuCode: "",
      supplierCostCents: null,
    },
  };
}

function makeSampleDraft(title: string): WholesaleSavedDraft {
  return {
    savedAt: "2026-12-11T00:00:00.000Z",
    publishMode: "SINGLE",
    category: "PACKAGING",
    title,
    appendSpecToTitle: true,
    spuId: "SPU-DRAFT-1",
    skuCode: "SKU-DRAFT-1",
    unit: "箱",
    minOrderQty: "10",
    purchaseStep: "5",
    tiers: [{ threshold: "1", unitPrice: "32.00" }],
    specs: [{ key: "规格", value: "大号" }],
    batchSpecKeys: ["规格"],
    batchRows: [],
    mixedGroupId: "",
    fulfillmentMode: "COMPANY_WAREHOUSE",
    supplierId: "",
    supplierSkuCode: "",
    supplierCostYuan: "",
    deliveryMethods: ["SHIP"],
    deliveryFeeYuan: "0",
    initialStock: "100",
    description: "草稿描述",
    images: [],
  };
}

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

describe("merchant-catalog pure models (#495, #496, #498, #500)", () => {
  it("computes sliding window pagination tokens for >5 pages without losing page 6/7", () => {
    expect(buildSlidingPageWindow(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(buildSlidingPageWindow(6, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(buildSlidingPageWindow(6, 12)).toEqual([
      1,
      "ellipsis-left",
      5,
      6,
      7,
      "ellipsis-right",
      12,
    ]);
    expect(buildSlidingPageWindow(11, 12)).toEqual([
      1,
      "ellipsis-left",
      8,
      9,
      10,
      11,
      12,
    ]);

    const items = Array.from({ length: 54 }, (_, i) => ({ id: `p_${i + 1}` }));
    const p6 = paginateOffers(items, 6, 8);
    expect(p6.pages).toBe(7);
    expect(p6.currentPage).toBe(6);
    expect(p6.pageRows.map((x) => x.id)).toEqual([
      "p_41",
      "p_42",
      "p_43",
      "p_44",
      "p_45",
      "p_46",
      "p_47",
      "p_48",
    ]);
    expect(p6.pageWindow).toContain(6);
    expect(p6.pageWindow).toContain(7);
  });

  it("retains only failed/unresolved selection keys after partial batch completion", () => {
    const targets = [
      { id: "off_a", listingId: "lst_off_a" },
      { id: "off_b", listingId: "lst_off_b" },
    ];
    expect(
      retainUnresolvedSelectionKeys(["off_a", "off_b"], targets, ["lst_off_a"]),
    ).toEqual(["off_b"]);
  });

  it("isolates wholesale draft localStorage keys by merchantId + userId and ignores legacy keys", () => {
    expect(makeDraftStorageKey("mer_1", "u_owner")).toBe(
      "yifulu.draft.wholesale.mer_1.u_owner",
    );
    expect(makeDraftStorageKey("mer_1", "")).toBe("");
    expect(makeDraftStorageKey("mer_1", undefined)).toBe("");

    // Legacy key without userId must never leak across accounts
    localStorage.setItem(
      "yifulu.draft.wholesale.mer_1",
      JSON.stringify(makeSampleDraft("旧版无userId草稿")),
    );
    writeSavedWholesaleDraft(
      "mer_1",
      makeSampleDraft("店长私密未提交草稿"),
      "u_owner",
    );

    expect(readSavedWholesaleDraft("mer_1", "u_staff")).toBeNull();
    expect(readSavedWholesaleDraft("mer_1", "u_owner")?.title).toBe(
      "店长私密未提交草稿",
    );

    // Logging out via api.clearSession clears the active session's tracked drafts
    api.clearSession();
    expect(readSavedWholesaleDraft("mer_1", "u_owner")).toBeNull();
  });

  it("enforces backend-matching field maxLength limits in quote & wholesale models", () => {
    const dummyProduct: Product = {
      id: "off_1",
      title: "测试商品",
      mode: "wholesale",
      status: "PUBLISHED",
      merchantId: "mer_1",
      merchantName: "商家",
      category: "PACKAGING",
      price: 10,
      stock: 10,
      updatedAt: "刚刚",
      cover: "测",
      accent: "#000",
    };

    const overTitle = validateQuoteProfileRevision(
      true,
      {
        revTitle: "A".repeat(161),
        revDesc: "desc",
        revSpecs: [],
        revDeliveryMethods: ["SHIP"],
        revDeliveryFeeYuan: "0",
        revFulfillmentMode: "COMPANY_WAREHOUSE",
        revSupplierId: "",
        revSupplierSkuCode: "",
        revSupplierCostYuan: "",
      },
      [{ id: "ev_1", name: "图1" }],
      dummyProduct,
    );
    expect(overTitle.ok).toBe(false);
    if (!overTitle.ok) expect(overTitle.error).toContain("160");

    const sharedBad = validateSharedWholesaleFields({
      canCreate: true,
      category: "PACKAGING",
      title: "B".repeat(161),
      spuId: "SPU-1",
      unit: "箱",
      selectedMixedPolicy: null,
      minOrderQty: "10",
      purchaseStep: "5",
      deliveryFeeYuan: "0",
      fulfillmentMode: "COMPANY_WAREHOUSE",
      supplierId: "",
      supplierCostYuan: "",
      deliveryMethods: new Set(["SHIP"]),
      imageCount: 1,
      tiers: [{ threshold: "1", unitPrice: "10" }],
    });
    expect(sharedBad.ok).toBe(false);

    const singleBad = validateSingleWholesaleFields({
      spuId: "SPU-1",
      skuCode: "S".repeat(81),
      title: "合法标题",
      unit: "箱",
      description: "",
      initialStock: "10",
      specs: [],
      moq: 10,
    });
    expect(singleBad.ok).toBe(false);

    const batchBad = validateAndBuildBatchRowPlans({
      batchSpecKeys: ["颜色"],
      batchRows: [
        {
          rowId: "r1",
          idempotencyKey: "k1",
          specValues: { 颜色: "V".repeat(81) },
          skuCode: "SKU-1",
          overrideBasePriceYuan: "",
          stock: "10",
          supplierSkuCode: "",
          overrideSupplierCostYuan: "",
          status: "IDLE",
          errorMsg: "",
        },
      ],
      title: "标题",
      appendSpecToTitle: false,
      description: "",
      unit: "箱",
      fulfillmentMode: "COMPANY_WAREHOUSE",
      supplierSkuCode: "",
      shared: {
        moq: 10,
        step: 5,
        feeCents: 0,
        resolvedCostCents: null,
        activeMethods: ["SHIP"],
        parsedTiers: [{ threshold: 1, unitPriceCents: 1000 }],
      },
    });
    expect(batchBad.ok).toBe(false);
  });
});

describe("merchant-catalog UI fixes (#493, #495-#501, #510)", () => {
  it(
    "#493 & #498 & #501: revises PUBLISHED offer atomically without pre-suspend, clears error on input, and keeps error pinned above footer",
    async () => {
      const commandCalls: string[] = [];
      let reviseAttempts = 0;

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("view=listings")) {
          return Response.json({
            data: {
              items: [
                makeRawListing({
                  id: "off_pub_1",
                  title: "在售原味奶茶杯整箱",
                  state: "PUBLISHED",
                }),
              ],
              nextCursor: null,
            },
          });
        }
        if (url.includes("view=mixed")) {
          return Response.json({ data: { items: [], nextCursor: null } });
        }
        if (url.includes("view=suppliers")) {
          return Response.json({
            data: { items: sampleSuppliers, nextCursor: null },
          });
        }
        if (url.includes("/api/categories")) {
          return Response.json({
            data: [{ code: "PACKAGING", name: "包装耗材", enabled: true }],
          });
        }
        if (url.includes("/api/shops/mer_cat_01")) {
          return Response.json({
            data: {
              merchantId: "mer_cat_01",
              sellerType: "FACTORY",
              shopName: "义乌源头百货工厂仓",
              categories: ["PACKAGING"],
            },
          });
        }
        if (url.includes("/api/commands/")) {
          commandCalls.push(url);
          if (url.endsWith("/api/commands/wholesale.revise")) {
            reviseAttempts += 1;
            if (reviseAttempts === 1) {
              return Response.json(
                { code: "INVALID_TITLE", message: "INVALID_TITLE" },
                { status: 422 },
              );
            }
            return Response.json({
              txOutcome: "COMMITTED",
              data: {
                id: "off_pub_1",
                version: 3,
                merchantId: "mer_cat_01",
                spuId: "spu_off_pub_1",
                skuCode: "SKU-off_pub_1",
                title: "修正后的合规标题",
                category: "PACKAGING",
                unit: "箱",
                minOrderQty: 10,
                purchaseStep: 5,
                tiers: [{ threshold: 1, unitPriceCents: 18000 }],
                mixedGroupId: "",
                deliveryMethods: ["SHIP", "PICKUP"],
                deliveryFeeCents: 0,
                description: "食品级PP材质耐高温",
                images: ["ev_cup_1"],
                specs: { 容量: "500ml" },
                fulfillmentMode: "COMPANY_WAREHOUSE",
              },
            });
          }
        }
        return Response.json({ data: {} });
      });

      const queryClient = createAppQueryClient();
      const onNotify = vi.fn();

      render(
        <QueryClientProvider client={queryClient}>
          <ConsoleThemeProvider surface="merchant">
            <OffersPage
              liveUserId={ownerUser.id}
              merchantId="mer_cat_01"
              merchantName="义乌源头百货工厂仓"
              merchantState="ACTIVE"
              access={ownerAccess}
              onNotify={onNotify}
            />
          </ConsoleThemeProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(await screen.findByText("在售原味奶茶杯整箱"));
      const drawerTitle = await screen.findByText(/编辑商品与报价/);
      const drawerEl = drawerTitle.closest(".ant-drawer") as HTMLElement;
      expect(drawerEl).toBeTruthy();
      const drawerScope = within(drawerEl);

      fireEvent.click(drawerScope.getByRole("tab", { name: "商品资料与代发" }));
      const titleInput = await drawerScope.findByLabelText("编辑商品标题");
      expect(titleInput.getAttribute("maxlength")).toBe("160");

      // #501: dirty close confirmation via footer Cancel button
      fireEvent.change(titleInput, { target: { value: "临时修改的标题" } });
      fireEvent.click(drawerScope.getByText("取 消"));
      const dirtyDialog = await drawerScope.findByRole("alertdialog", {
        name: "未保存修改关闭确认",
      });
      expect(dirtyDialog).toBeTruthy();
      fireEvent.click(within(dirtyDialog).getByText("继续编辑"));

      // #493: First submit fails -> NO listing.suspend sent, error rendered pinned in drawer footer
      fireEvent.click(drawerScope.getByText("下架并保存修改"));

      await waitFor(() => {
        const footerAlert = document.querySelector(
          ".ant-drawer-footer [role='alert']",
        );
        expect(footerAlert).toBeTruthy();
      });
      expect(
        commandCalls.filter((u) => u.endsWith("/api/commands/listing.suspend")),
      ).toHaveLength(0);
      expect(
        commandCalls.filter((u) => u.endsWith("/api/commands/wholesale.revise")),
      ).toHaveLength(1);

      // #498: Editing input clears the old error immediately
      fireEvent.change(titleInput, { target: { value: "修正后的合规标题" } });
      await waitFor(() => {
        expect(
          document.querySelector(".ant-drawer-footer [role='alert']"),
        ).toBeNull();
      });

      // Second submit succeeds atomically without deadlock
      fireEvent.click(drawerScope.getByText("下架并保存修改"));
      await waitFor(() => {
        expect(
          commandCalls.filter((u) =>
            u.endsWith("/api/commands/wholesale.revise"),
          ),
        ).toHaveLength(2);
      });
      expect(
        commandCalls.filter((u) => u.endsWith("/api/commands/listing.suspend")),
      ).toHaveLength(0);
      expect(onNotify).toHaveBeenCalledWith(
        "已自动下架并保存商品资料修改，进入重新审核",
        "success",
      );
    },
    30_000,
  );

  it(
    "#510 & #496: sends scene=WHOLESALE, supports page 6/7 pagination, and marks KPI/tabs/mixed-drawer when nextCursor != null",
    async () => {
      const listingUrls: string[] = [];
      const items54 = Array.from({ length: 54 }, (_, idx) =>
        makeRawListing({
          id: `off_p_${idx + 1}`,
          title: `批发商品第${idx + 1}号`,
          mixedGroupId: idx < 2 ? "mbp_1" : "",
        }),
      );

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("view=listings")) {
          listingUrls.push(url);
          return Response.json({
            data: {
              items: items54,
              nextCursor: "cursor_page_2",
            },
          });
        }
        if (url.includes("view=mixed")) {
          return Response.json({
            data: {
              items: [
                {
                  id: "mbp_1",
                  version: 1,
                  merchantId: "mer_cat_01",
                  thresholdType: "QUANTITY",
                  minimum: 20,
                  waiveSkuMinimum: true,
                  quantityUnit: "箱",
                  enabled: true,
                },
              ],
              nextCursor: null,
            },
          });
        }
        if (url.includes("view=suppliers")) {
          return Response.json({ data: { items: [], nextCursor: null } });
        }
        if (url.includes("/api/categories")) {
          return Response.json({
            data: [{ code: "PACKAGING", name: "包装耗材", enabled: true }],
          });
        }
        if (url.includes("/api/shops/mer_cat_01")) {
          return Response.json({
            data: {
              merchantId: "mer_cat_01",
              sellerType: "FACTORY",
              shopName: "义乌源头百货工厂仓",
              categories: ["PACKAGING"],
            },
          });
        }
        return Response.json({ data: {} });
      });

      const queryClient = createAppQueryClient();
      render(
        <QueryClientProvider client={queryClient}>
          <ConsoleThemeProvider surface="merchant">
            <OffersPage
              liveUserId={ownerUser.id}
              merchantId="mer_cat_01"
              merchantName="义乌源头百货工厂仓"
              merchantState="ACTIVE"
              access={ownerAccess}
              onNotify={vi.fn()}
            />
          </ConsoleThemeProvider>
        </QueryClientProvider>,
      );

      expect(await screen.findByText("批发商品第1号")).toBeTruthy();

      // #510: Server-side scene=WHOLESALE query param
      expect(listingUrls.length).toBeGreaterThanOrEqual(1);
      expect(listingUrls[0]).toContain("scene=WHOLESALE");

      // #496: KPI / Tabs / Banner annotate partial cursor load
      expect(screen.getByText(/全部 \(54\+\)/)).toBeTruthy();
      expect(
        screen.getByText(/当前仅统计已加载的 54\+ 款批发商品/),
      ).toBeTruthy();

      // #496: Navigate to page 7 directly and then page 6; active page highlighted & rows rendered
      const page7Item = document.querySelector(".ant-pagination-item-7");
      expect(page7Item).toBeTruthy();
      fireEvent.click(within(page7Item as HTMLElement).getByRole("button"));
      expect(await screen.findByText("批发商品第54号")).toBeTruthy();
      expect(
        document
          .querySelector(".ant-pagination-item-7")
          ?.className.includes("ant-pagination-item-active"),
      ).toBe(true);

      const page6Item = document.querySelector(".ant-pagination-item-6");
      expect(page6Item).toBeTruthy();
      fireEvent.click(within(page6Item as HTMLElement).getByRole("button"));
      expect(await screen.findByText("批发商品第41号")).toBeTruthy();
      expect(
        document
          .querySelector(".ant-pagination-item-6")
          ?.className.includes("ant-pagination-item-active"),
      ).toBe(true);

      // #501: Actions column uses sticky right pinning so 1093px viewports never clip it
      expect(
        document.querySelector(
          ".ant-table-cell-fix-right, .ant-table-cell-fix-end",
        ),
      ).toBeTruthy();

      // #496: MixedBatchPolicyDrawer annotates partial count as 2+
      fireEvent.click(screen.getByRole("button", { name: /混批规则设置/ }));
      expect(await screen.findByText(/2\+/)).toBeTruthy();
      expect(screen.getAllByText(/仅统计已加载/).length).toBeGreaterThanOrEqual(
        1,
      );
    },
    30_000,
  );

  it(
    "#495 & #497: batch partial failure syncs succeeded item & retains failed selection, tab switch clears selection, and suspend requires Popconfirm with 1 summary toast",
    async () => {
      const states = new Map<string, string>([
        ["off_a", "SUSPENDED"],
        ["off_b", "REJECTED"],
        ["off_c", "PUBLISHED"],
        ["off_d", "PUBLISHED"],
      ]);
      const suspendCalls: string[] = [];

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("view=listings")) {
          return Response.json({
            data: {
              items: [
                makeRawListing({
                  id: "off_a",
                  title: "待提审商品A",
                  state: states.get("off_a"),
                }),
                makeRawListing({
                  id: "off_b",
                  title: "代发异常商品B",
                  state: states.get("off_b"),
                }),
                makeRawListing({
                  id: "off_c",
                  title: "在售商品C",
                  state: states.get("off_c"),
                }),
                makeRawListing({
                  id: "off_d",
                  title: "在售商品D",
                  state: states.get("off_d"),
                }),
              ],
              nextCursor: null,
            },
          });
        }
        if (url.includes("view=mixed") || url.includes("view=suppliers")) {
          return Response.json({ data: { items: [], nextCursor: null } });
        }
        if (url.includes("/api/categories")) {
          return Response.json({
            data: [{ code: "PACKAGING", name: "包装耗材", enabled: true }],
          });
        }
        if (url.includes("/api/shops/mer_cat_01")) {
          return Response.json({
            data: {
              merchantId: "mer_cat_01",
              sellerType: "FACTORY",
              shopName: "义乌源头百货工厂仓",
              categories: ["PACKAGING"],
            },
          });
        }
        if (url.endsWith("/api/commands/listing.resubmit")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            listingId: string;
          };
          if (body.listingId === "lst_off_a") {
            states.set("off_a", "PENDING_REVIEW");
            return Response.json({
              txOutcome: "COMMITTED",
              data: { id: "lst_off_a", state: "PENDING_REVIEW" },
            });
          }
          return Response.json(
            { code: "SUPPLIER_NOT_ACTIVE", message: "关联代发供应商已停用" },
            { status: 422 },
          );
        }
        if (url.endsWith("/api/commands/listing.suspend")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            listingId: string;
          };
          suspendCalls.push(body.listingId);
          const id = body.listingId.replace(/^lst_/, "");
          states.set(id, "SUSPENDED");
          return Response.json({
            txOutcome: "COMMITTED",
            data: { id: body.listingId, state: "SUSPENDED" },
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
              liveUserId={ownerUser.id}
              merchantId="mer_cat_01"
              merchantName="义乌源头百货工厂仓"
              merchantState="ACTIVE"
              access={ownerAccess}
              onNotify={onNotify}
            />
          </ConsoleThemeProvider>
        </QueryClientProvider>,
      );

      expect(await screen.findByText("待提审商品A")).toBeTruthy();

      // #498: Search box has maxLength=100
      const searchInput = screen.getByLabelText("搜索报价商品");
      expect(searchInput.getAttribute("maxlength")).toBe("100");

      // Select A & B and click batch resubmit -> A succeeds, B fails
      const rowA = screen.getByText("待提审商品A").closest("tr")!;
      const rowB = screen.getByText("代发异常商品B").closest("tr")!;
      fireEvent.click(within(rowA).getByRole("checkbox"));
      fireEvent.click(within(rowB).getByRole("checkbox"));

      expect(screen.getByText(/已选择/)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "批量重新提审" }));

      await waitFor(() => {
        expect(onNotify).toHaveBeenCalledWith(
          expect.stringMatching(/已提交 1 项，失败 1 项/),
          "warning",
        );
      });
      // Only 1 summary toast emitted, A unchecked while B stays checked for retry
      expect(onNotify).toHaveBeenCalledTimes(1);
      await waitFor(() => {
        expect(
          within(screen.getByText("代发异常商品B").closest("tr")!).getByRole<HTMLInputElement>(
            "checkbox",
          ).checked,
        ).toBe(true);
        expect(
          within(screen.getByText("待提审商品A").closest("tr")!).getByRole<HTMLInputElement>(
            "checkbox",
          ).checked,
        ).toBe(false);
      });
      // A is now PENDING_REVIEW in UI
      expect(screen.getByText(/待审核 \(1\)/)).toBeTruthy();

      // #497: Switching tab clears selection completely
      fireEvent.click(screen.getByRole("tab", { name: /在售/ }));
      await waitFor(() => {
        expect(screen.queryByRole("button", { name: "批量下架" })).toBeNull();
      });

      // #497: Select C & D -> batch suspend opens Popconfirm first, then executes with 1 summary toast
      const rowC = (await screen.findByText("在售商品C")).closest("tr")!;
      const rowD = screen.getByText("在售商品D").closest("tr")!;
      fireEvent.click(within(rowC).getByRole("checkbox"));
      fireEvent.click(within(rowD).getByRole("checkbox"));

      onNotify.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "批量下架" }));
      // Must NOT have called listing.suspend before confirmation
      expect(suspendCalls).toHaveLength(0);

      const confirmSuspendBtn = await screen.findByRole("button", {
        name: "确认下架",
      });
      fireEvent.click(confirmSuspendBtn);

      await waitFor(() => {
        expect(suspendCalls).toEqual(["lst_off_c", "lst_off_d"]);
      });
      expect(onNotify).toHaveBeenCalledTimes(1);
      expect(onNotify).toHaveBeenCalledWith("已批量下架 2 款商品", "success");
    },
    30_000,
  );

  it(
    "#499: locks all write entries for SUSPENDED merchant and makes QuoteEditor pricing tab fully readOnly/disabled for create-only staff",
    async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("view=listings")) {
          return Response.json({
            data: {
              items: [
                makeRawListing({
                  id: "off_f1",
                  title: "冻结店铺驳回商品",
                  state: "REJECTED",
                }),
              ],
              nextCursor: null,
            },
          });
        }
        if (url.includes("view=mixed") || url.includes("view=suppliers")) {
          return Response.json({ data: { items: [], nextCursor: null } });
        }
        if (url.includes("/api/categories")) {
          return Response.json({
            data: [{ code: "PACKAGING", name: "包装耗材", enabled: true }],
          });
        }
        if (url.includes("/api/shops/mer_cat_01")) {
          return Response.json({
            data: {
              merchantId: "mer_cat_01",
              sellerType: "FACTORY",
              shopName: "义乌源头百货工厂仓",
              categories: ["PACKAGING"],
            },
          });
        }
        return Response.json({ data: {} });
      });

      // Scenario A: Frozen merchant (SUSPENDED)
      const queryClientA = createAppQueryClient();
      render(
        <QueryClientProvider client={queryClientA}>
          <ConsoleThemeProvider surface="merchant">
            <OffersPage
              liveUserId={ownerUser.id}
              merchantId="mer_cat_01"
              merchantName="义乌源头百货工厂仓"
              merchantState="SUSPENDED"
              access={ownerAccess}
              onNotify={vi.fn()}
            />
          </ConsoleThemeProvider>
        </QueryClientProvider>,
      );

      expect(await screen.findByText("冻结店铺驳回商品")).toBeTruthy();
      expect(screen.getByText(/当前店铺非营业状态/)).toBeTruthy();
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: /发布批发商品/ })
          .disabled,
      ).toBe(true);
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "调库存" })
          .disabled,
      ).toBe(true);
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "重新提审" })
          .disabled,
      ).toBe(true);
      expect(screen.queryByRole("button", { name: "发同款新规格" })).toBeNull();

      // Open read-only mixed policy drawer
      fireEvent.click(screen.getByRole("button", { name: /混批规则（只读）/ }));
      expect(
        await screen.findByText(/当前店铺非营业状态，混批规则仅支持只读查看/),
      ).toBeTruthy();
      expect(
        screen.getByRole<HTMLButtonElement>("button", {
          name: "保存新增混批规则",
        }).disabled,
      ).toBe(true);

      cleanup();

      // Scenario B: Staff without merchant.wholesale.edit (create-only)
      const queryClientB = createAppQueryClient();
      render(
        <QueryClientProvider client={queryClientB}>
          <ConsoleThemeProvider surface="merchant">
            <OffersPage
              liveUserId={createOnlyUser.id}
              merchantId="mer_cat_01"
              merchantName="义乌源头百货工厂仓"
              merchantState="ACTIVE"
              access={createOnlyAccess}
              onNotify={vi.fn()}
            />
          </ConsoleThemeProvider>
        </QueryClientProvider>,
      );

      expect(await screen.findByText("冻结店铺驳回商品")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "查看报价" }));

      expect(
        await screen.findByText(/当前岗位无商品编辑权限，仅支持只读查看/),
      ).toBeTruthy();

      const moqInput = screen.getByLabelText<HTMLInputElement>("最小起批量");
      const stepInput = screen.getByLabelText<HTMLInputElement>("加购步长");
      const tier1Price = screen.getByLabelText<HTMLInputElement>("第1档单价");
      const tier2Qty = screen.getByLabelText<HTMLInputElement>("第2档起订数量");
      const tier2Price = screen.getByLabelText<HTMLInputElement>("第2档单价");
      const addTierBtn = screen.getByRole<HTMLButtonElement>("button", {
        name: /添加阶梯/,
      });
      const delTier2Btn = screen.getByRole<HTMLButtonElement>("button", {
        name: "删除第2档",
      });

      expect(moqInput.disabled).toBe(true);
      expect(moqInput.readOnly).toBe(true);
      expect(stepInput.disabled).toBe(true);
      expect(stepInput.readOnly).toBe(true);
      expect(tier1Price.disabled).toBe(true);
      expect(tier2Qty.disabled).toBe(true);
      expect(tier2Price.disabled).toBe(true);
      expect(addTierBtn.disabled).toBe(true);
      expect(delTier2Btn.disabled).toBe(true);
    },
    30_000,
  );

  it(
    "#500 & #501: isolates WholesaleCreateDrawer drafts by userId and locks dropship SHIP checkbox checked+disabled",
    async () => {
      writeSavedWholesaleDraft(
        "mer_cat_01",
        makeSampleDraft("店长机密草稿标题"),
        "usr_owner_a",
      );

      const queryClient = createAppQueryClient();

      // Render as staff -> must NOT see owner's draft
      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <ConsoleThemeProvider surface="merchant">
            <WholesaleCreateDrawer
              liveUserId="usr_staff_create"
              merchantId="mer_cat_01"
              merchantName="义乌源头百货工厂仓"
              categoryOptions={[
                { code: "PACKAGING", name: "包装耗材", enabled: true },
              ]}
              approvedCategories={["PACKAGING"]}
              suppliers={sampleSuppliers}
              mixedPolicies={[]}
              canCreate
              onOpenMixedSettings={vi.fn()}
              onClose={vi.fn()}
              onBatchItemCreated={vi.fn()}
              onCompleted={vi.fn()}
            />
          </ConsoleThemeProvider>
        </QueryClientProvider>,
      );

      expect(screen.queryByLabelText("未提交草稿提示")).toBeNull();

      // #498: Verify maxLength attributes
      expect(
        screen.getByLabelText("批发商品标题").getAttribute("maxlength"),
      ).toBe("160");
      expect(
        screen.getByLabelText("商品详情描述").getAttribute("maxlength"),
      ).toBe("3000");

      // #501: Switch to dropship -> SHIP checkbox is checked AND disabled, PICKUP is disabled & unchecked
      fireEvent.click(screen.getByText("厂家一件代发"));
      await waitFor(() => {
        const shipCheckbox = screen.getByLabelText<HTMLInputElement>("快递物流发货");
        const pickupCheckbox = screen.getByLabelText<HTMLInputElement>("支持到店自提");
        expect(shipCheckbox.checked).toBe(true);
        expect(shipCheckbox.disabled).toBe(true);
        expect(pickupCheckbox.checked).toBe(false);
        expect(pickupCheckbox.disabled).toBe(true);
      });
      expect(screen.getByLabelText("厂家货号").getAttribute("maxlength")).toBe(
        "80",
      );

      // Switch to owner -> DOES see owner's draft
      rerender(
        <QueryClientProvider client={queryClient}>
          <ConsoleThemeProvider surface="merchant">
            <WholesaleCreateDrawer
              liveUserId="usr_owner_a"
              merchantId="mer_cat_01"
              merchantName="义乌源头百货工厂仓"
              categoryOptions={[
                { code: "PACKAGING", name: "包装耗材", enabled: true },
              ]}
              approvedCategories={["PACKAGING"]}
              suppliers={sampleSuppliers}
              mixedPolicies={[]}
              canCreate
              onOpenMixedSettings={vi.fn()}
              onClose={vi.fn()}
              onBatchItemCreated={vi.fn()}
              onCompleted={vi.fn()}
            />
          </ConsoleThemeProvider>
        </QueryClientProvider>,
      );

      await act(async () => {
        expect(await screen.findByLabelText("未提交草稿提示")).toBeTruthy();
      });
      expect(screen.getByText(/店长机密草稿标题/)).toBeTruthy();
    },
    15_000,
  );
});
