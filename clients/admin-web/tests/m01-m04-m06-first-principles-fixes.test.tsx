import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

configure({ asyncUtilTimeout: 8_000 });
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MerchantWorkspaceContent } from "../src/app/MerchantWorkspaceContent";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { QuickSearchBar } from "../src/components/ui/QuickSearchBar";
import {
  MERCHANT_PERMISSION_CODES,
  resolveAccessContext,
  type AccessContext,
} from "../src/domain/accessControl";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { InventoryPage } from "../src/pages/management/InventoryPage";
import { ClearanceLotsPage } from "../src/pages/merchant/ClearanceLotsPage";
import { InquiriesPage } from "../src/pages/merchant/InquiriesPage";
import { OffersPage } from "../src/pages/merchant/OffersPage";
import { StoreSettingsPage } from "../src/pages/merchant/StoreSettingsPage";
import { SuppliersPage } from "../src/pages/merchant/SuppliersPage";
import { ClearanceCreateDrawer } from "../src/pages/merchant/clearance/ClearanceCreateDrawer";
import { AppointmentReplyDrawer } from "../src/pages/merchant/inquiries/AppointmentReplyDrawer";
import { InquiryReplyDrawer } from "../src/pages/merchant/inquiries/InquiryReplyDrawer";
import type { EnrichedMerchantAppointmentItem } from "../src/pages/merchant/inquiries/inquiryHelpers";
import { QuoteEditor } from "../src/pages/merchant/offers/QuoteEditor";
import { api } from "../src/services/api";
import type {
  LiveUser,
  PlatformSection,
  Product,
  Quote,
} from "../src/types";
import {
  formatCategories,
  formatCategory,
  registerCategoryLabels,
} from "../src/utils/format";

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
  if (typeof window.getComputedStyle === "function") {
    const originalGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (element: Element) => originalGetComputedStyle(element),
    );
  }
}

function makeMerchantUserAndAccess(options?: {
  merchantId?: string;
  merchantState?: string;
  owner?: boolean;
  permissions?: readonly string[];
  roles?: string[];
}): { user: LiveUser; access: AccessContext } {
  const merchantId = options?.merchantId ?? "mer_w3_01";
  const merchantState = options?.merchantState ?? "ACTIVE";
  const owner = options?.owner ?? true;
  const permissions = options?.permissions
    ? [...options.permissions]
    : [...MERCHANT_PERMISSION_CODES];
  const merchant = {
    id: merchantId,
    name: "义乌智造源头仓",
    state: merchantState,
    sellerType: "FACTORY" as const,
    owner,
    roles: options?.roles ?? (owner ? ["OWNER"] : ["CATALOG"]),
    permissions,
  };
  const user: LiveUser = {
    id: "usr_w3_01",
    login: "w3_tester",
    platformRoles: [],
    permissions: [],
    merchants: [merchant],
    suppliers: [],
  };
  const access = resolveAccessContext({
    workspace: "merchant",
    liveUser: user,
    currentMerchant: merchant,
  });
  return { user, access };
}

function makeRawWholesaleListing(overrides: {
  id?: string;
  offerId?: string;
  title?: string;
  state?: string;
  skuCode?: string;
} = {}) {
  const offerId = overrides.offerId ?? "off_wh_01";
  const listingId = overrides.id ?? `lst_${offerId}`;
  return {
    id: listingId,
    targetId: offerId,
    stockId: `stk_${offerId}`,
    merchantId: "mer_w3_01",
    scene: "WHOLESALE",
    state: overrides.state ?? "PUBLISHED",
    version: 1,
    _merchantActive: true,
    _sellerType: "FACTORY",
    _inventory: { onHand: 500, reserved: 0, sold: 20, version: 1 },
    _detail: {
      id: offerId,
      version: 1,
      merchantId: "mer_w3_01",
      spuId: `spu_${offerId}`,
      skuCode: overrides.skuCode ?? `SKU-${offerId}`,
      title: overrides.title ?? "加厚五层瓦楞纸箱",
      category: "PACKAGING",
      unit: "件",
      minOrderQty: 50,
      purchaseStep: 10,
      tiers: [{ threshold: 50, unitPriceCents: 380 }],
      deliveryMethods: ["SHIP", "PICKUP"],
      deliveryFeeCents: 0,
      description: "高强度瓦楞纸箱",
      images: [],
      specs: {},
      fulfillmentMode: "COMPANY_WAREHOUSE",
      supplierId: "",
      supplierSkuCode: "",
      supplierCostCents: null,
    },
  };
}

function makeRawClearanceListing(overrides: {
  id?: string;
  lotId?: string;
  listingId?: string;
  title?: string;
  state?: string;
  expiresAt?: string;
} = {}) {
  const lotId = overrides.lotId ?? "lot_cl_01";
  const listingId = overrides.listingId ?? overrides.id ?? `lst_${lotId}`;
  return {
    id: listingId,
    targetId: lotId,
    stockId: `stk_${lotId}`,
    merchantId: "mer_w3_01",
    scene: "CLEARANCE",
    state: overrides.state ?? "PUBLISHED",
    version: 1,
    _merchantActive: true,
    _inventory: { onHand: 8, reserved: 0, sold: 0, version: 1 },
    _detail: {
      id: lotId,
      version: 1,
      merchantId: "mer_w3_01",
      title: overrides.title ?? "静音螺杆空压机尾货批次",
      category: "EQUIPMENT",
      saleMode: "PIECE",
      assets: [{ assetRef: "ast_1", name: "螺杆空压机", quantity: 8, unit: "台" }],
      unitOrLotPriceCents: 185000,
      negotiable: true,
      disclosure: {
        condition: "NEW_OVERSTOCK",
        defects: "全新未拆封库存尾货",
        manufactureYear: 2025,
        publicLocation: "浙江义乌仓",
        images: [],
        handoverTerms: "物流或自提",
        afterSalesTerms: "当场验货交割",
        policyVersion: "vNext-D-2026",
        ownershipDeclaration: "合法完整处分权",
      },
      deliveryMethods: ["SHIP", "PICKUP"],
      deliveryFeeCents: 0,
      expiresAt: overrides.expiresAt ?? "2028-06-30T15:59:59Z",
      fulfillmentMode: "COMPANY_WAREHOUSE",
    },
  };
}

function makeSampleQuote(overrides: Partial<Quote> = {}): Quote {
  return {
    id: "quo_w3_01",
    lotId: "lot_cl_01",
    merchantId: "mer_w3_01",
    buyer: "华东采购中心",
    product: "静音螺杆空压机尾货批次",
    quantity: 5,
    unit: "台",
    target: 1600,
    status: "待回复",
    rawState: "REQUESTED",
    effectiveState: "REQUESTED",
    actionable: true,
    expires: "2028-06-30 23:59",
    expiresAtIso: "2028-06-30T15:59:59Z",
    lotExpiresAtIso: "2028-07-05T15:59:59Z",
    message: "申请 5 台批量专享价",
    version: 1,
    ...overrides,
  };
}

function makeSampleAppointment(
  overrides: Partial<EnrichedMerchantAppointmentItem> = {},
): EnrichedMerchantAppointmentItem {
  return {
    id: "apt_w3_01",
    lotId: "lot_cl_01",
    lotTitle: "静音螺杆空压机尾货批次",
    merchantId: "mer_w3_01",
    buyerId: "usr_buyer_01",
    buyerDisplay: "张经理 · 138****0001",
    requestedAt: "2028-06-20T06:00:00Z",
    state: "REQUESTED",
    message: "想预约周三下午现场验货",
    reply: "",
    version: 1,
    ...overrides,
  };
}

const sampleClearanceProduct: Product = {
  id: "lot_cl_01",
  listingId: "lst_cl_01",
  title: "静音螺杆空压机尾货批次",
  mode: "clearance",
  status: "PUBLISHED",
  merchantId: "mer_w3_01",
  merchantName: "义乌智造源头仓",
  category: "EQUIPMENT",
  price: 1850,
  stock: 8,
  sold: 0,
  updatedAt: "2026-12-10 10:00",
  cover: "清",
  accent: "orange",
};

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
});

describe("Worktree W3 first-principles regressions (#606-#611)", () => {
  it("#607: quick search genuinely filters OffersPage & ClearanceLotsPage, resets sub-tabs, clears ghost replay on section switch, and enforces clearance vs wholesale permissions", async () => {
    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);
    const { user, access } = makeMerchantUserAndAccess();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/shops/mer_w3_01")) {
        return Response.json({
          data: {
            merchantId: "mer_w3_01",
            sellerType: "FACTORY",
            shopName: "义乌智造源头仓",
            categories: ["PACKAGING", "EQUIPMENT"],
          },
        });
      }
      if (url.includes("/api/categories")) {
        return Response.json({
          data: [
            { code: "PACKAGING", name: "包装耗材", enabled: true },
            { code: "EQUIPMENT", name: "商用设备", enabled: true },
          ],
        });
      }
      if (url.includes("view=listings") && url.includes("scene=WHOLESALE")) {
        return Response.json({
          data: {
            items: [
              makeRawWholesaleListing({
                id: "lst_wh_match",
                offerId: "off_wh_match",
                title: "加厚五层瓦楞纸箱",
                state: "PUBLISHED",
              }),
              makeRawWholesaleListing({
                id: "lst_wh_other",
                offerId: "off_wh_other",
                title: "透明封箱胶带卷",
                state: "PUBLISHED",
              }),
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=listings") && url.includes("scene=CLEARANCE")) {
        return Response.json({
          data: {
            items: [
              makeRawClearanceListing({
                id: "lst_cl_match",
                lotId: "lot_cl_match",
                listingId: "lst_cl_match",
                title: "静音螺杆空压机尾货批次",
              }),
              makeRawClearanceListing({
                id: "lst_cl_other",
                lotId: "lot_cl_other",
                listingId: "lst_cl_other",
                title: "商用冰柜撤场处理",
              }),
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=listings")) {
        return Response.json({
          data: {
            items: [
              makeRawWholesaleListing({
                id: "lst_wh_match",
                offerId: "off_wh_match",
                title: "加厚五层瓦楞纸箱",
                state: "PUBLISHED",
              }),
              makeRawClearanceListing({
                id: "lst_cl_match",
                lotId: "lot_cl_match",
                listingId: "lst_cl_match",
                title: "静音螺杆空压机尾货批次",
              }),
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=mixed") || url.includes("view=suppliers")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (url.includes("view=orders")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (url.includes("/api/dashboard?scope=merchant")) {
        return Response.json({
          data: {
            scope: "merchant",
            merchantId: "mer_w3_01",
            window: "7d",
            pendingShipments: 0,
            pendingQuotes: 0,
            pendingAppointments: 0,
            pendingAfterSales: 0,
            paidGmvCents: 0,
            paidByDay: {},
          },
        });
      }
      return Response.json({ data: {} });
    });

    function Harness() {
      const [section, setSection] = useState<PlatformSection>("products");
      return (
        <QueryClientProvider client={queryClient}>
          <ConsoleThemeProvider surface="merchant">
            <MerchantWorkspaceContent
              workspaceScopeKey="mer_w3_01"
              section={section}
              access={access}
              liveUser={user}
              currentMerchant={user.merchants[0]}
              availableWorkspaces={["merchant"]}
              onSelectMerchant={vi.fn()}
              onWorkspaceChange={vi.fn()}
              onSectionChange={setSection}
              onNotify={vi.fn()}
            />
          </ConsoleThemeProvider>
        </QueryClientProvider>
      );
    }

    render(<Harness />);
    expect(await screen.findByText("加厚五层瓦楞纸箱")).toBeTruthy();
    expect(screen.getByText("透明封箱胶带卷")).toBeTruthy();

    // Switch OffersPage to "已下架" sub-tab first (which hides both published items)
    fireEvent.click(screen.getByRole("tab", { name: /已下架/ }));
    expect(screen.queryByText("加厚五层瓦楞纸箱")).toBeNull();

    // Use top QuickSearchBar to jump to the wholesale product -> must reset tab to "all" & filter list!
    const quickInput = screen.getByLabelText("全局快捷搜索");
    fireEvent.focus(quickInput);
    fireEvent.change(quickInput, { target: { value: "瓦楞纸箱" } });
    const whOption = await screen.findByRole("option", { name: /加厚五层瓦楞纸箱/ });
    fireEvent.click(whOption);

    await waitFor(() => {
      const pageSearch = screen.getByLabelText<HTMLInputElement>("搜索报价商品");
      expect(pageSearch.value).toBe("加厚五层瓦楞纸箱");
    });
    expect(await screen.findByText("加厚五层瓦楞纸箱")).toBeTruthy();
    expect(screen.queryByText("透明封箱胶带卷")).toBeNull();
    // Static out-of-sync shell banner must no longer exist
    expect(screen.queryByText(/已携带顶栏快捷搜索关键词/)).toBeNull();

    // Now QuickSearch a clearance lot -> navigates to ClearanceLotsPage & filters!
    fireEvent.focus(quickInput);
    fireEvent.change(quickInput, { target: { value: "空压机" } });
    const clOption = await screen.findByRole("option", { name: /静音螺杆空压机尾货批次/ });
    fireEvent.click(clOption);

    await waitFor(() => {
      const clSearch = screen.getByLabelText<HTMLInputElement>("搜索清仓批次");
      expect(clSearch.value).toBe("静音螺杆空压机尾货批次");
    });
    expect(await screen.findByText("静音螺杆空压机尾货批次")).toBeTruthy();
    expect(screen.queryByText("商用冰柜撤场处理")).toBeNull();

    // Switch away to Wholesale via sidebar/menu and return to Clearance -> no ghost replay!
    fireEvent.click(screen.getByText("商品与报价"));
    await waitFor(() => {
      const pageSearch = screen.getByLabelText<HTMLInputElement>("搜索报价商品");
      expect(pageSearch.value).toBe("");
    });
    fireEvent.click(screen.getByText("清仓批次"));
    await waitFor(() => {
      const clSearch = screen.getByLabelText<HTMLInputElement>("搜索清仓批次");
      expect(clSearch.value).toBe("");
    });
    expect(await screen.findByText("商用冰柜撤场处理")).toBeTruthy();

    cleanup();

    // Verify QuickSearchBar separates wholesale vs clearance section permissions
    const { access: wholesaleOnlyAccess } = makeMerchantUserAndAccess({
      owner: false,
      permissions: ["merchant.wholesale.edit"],
    });
    render(
      <QuickSearchBar
        workspace="merchant"
        access={wholesaleOnlyAccess}
        products={[
          sampleClearanceProduct,
          {
            ...sampleClearanceProduct,
            id: "wh_only_01",
            title: "静音批发包装箱",
            mode: "wholesale",
          },
        ]}
        onNavigate={vi.fn()}
      />,
    );
    const barInput = screen.getByLabelText("全局快捷搜索");
    fireEvent.focus(barInput);
    fireEvent.change(barInput, { target: { value: "静音" } });
    expect(screen.getByRole("option", { name: /静音批发包装箱/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /静音螺杆空压机尾货批次/ })).toBeNull();
  }, 20_000);

  it("#609: clicking dashboard appointment reminder opens InquiriesPage directly on appointments tab (both full-access & clearance-edit-only roles)", async () => {
    const scenarios = [
      {
        label: "owner with quotes + appointments",
        owner: true,
        permissions: [...MERCHANT_PERMISSION_CODES],
      },
      {
        label: "clearance-edit-only staff without quote read",
        owner: false,
        permissions: ["merchant.clearance.edit"],
      },
    ];

    for (const scenario of scenarios) {
      cleanup();
      const queryClient = createAppQueryClient();
      registerAppQueryClient(queryClient);
      const { user, access } = makeMerchantUserAndAccess({
        owner: scenario.owner,
        permissions: scenario.permissions,
      });

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/dashboard?scope=merchant")) {
          return Response.json({
            data: {
              scope: "merchant",
              merchantId: "mer_w3_01",
              window: "7d",
              pendingShipments: 0,
              pendingQuotes: 2,
              pendingAppointments: 1,
              pendingAfterSales: 0,
              paidGmvCents: 0,
              paidByDay: {},
            },
          });
        }
        if (url.includes("view=appointments")) {
          return Response.json({
            data: {
              items: [
                {
                  id: "apt_pending_01",
                  lotId: "lot_cl_01",
                  _lotTitle: "待确认现场看货冷库机组",
                  merchantId: "mer_w3_01",
                  ownerId: "usr_buyer_01",
                  requestedAt: "2028-06-20T06:00:00Z",
                  state: "REQUESTED",
                  message: "预约看货",
                  version: 1,
                },
              ],
              nextCursor: null,
            },
          });
        }
        if (url.includes("view=quotes")) {
          return Response.json({ data: { items: [], nextCursor: null } });
        }
        if (url.includes("view=listings") || url.includes("view=orders") || url.includes("view=aftersales") || url.includes("view=invoices")) {
          return Response.json({ data: { items: [], nextCursor: null } });
        }
        if (url.includes("/api/shops/mer_w3_01")) {
          return Response.json({
            data: {
              merchantId: "mer_w3_01",
              sellerType: "FACTORY",
              shopName: "义乌智造源头仓",
              categories: ["EQUIPMENT"],
            },
          });
        }
        if (url.includes("/api/resources/merchants/mer_w3_01")) {
          return Response.json({
            data: {
              id: "mer_w3_01",
              name: "义乌智造源头仓",
              state: "ACTIVE",
              sellerType: "FACTORY",
              categories: ["EQUIPMENT"],
            },
          });
        }
        return Response.json({ data: {} });
      });

      function NavHarness() {
        const [section, setSection] = useState<PlatformSection>("dashboard");
        return (
          <QueryClientProvider client={queryClient}>
            <ConsoleThemeProvider surface="merchant">
              <MerchantWorkspaceContent
                workspaceScopeKey={`mer_w3_01_${scenario.label}`}
                section={section}
                access={access}
                liveUser={user}
                currentMerchant={user.merchants[0]}
                availableWorkspaces={["merchant"]}
                onSelectMerchant={vi.fn()}
                onWorkspaceChange={vi.fn()}
                onSectionChange={setSection}
                onNotify={vi.fn()}
              />
            </ConsoleThemeProvider>
          </QueryClientProvider>
        );
      }

      render(<NavHarness />);
      const reminderBtn = await screen.findByRole("button", {
        name: /前往处理看货预约/,
      });
      fireEvent.click(reminderBtn);

      const appointmentsTab = await screen.findByRole("tab", {
        name: /实地看货预约/,
      });
      await waitFor(() => {
        expect(appointmentsTab.getAttribute("aria-selected")).toBe("true");
      });
      const pendingSubTab = await screen.findByRole("tab", {
        name: /^待确认/,
      });
      expect(pendingSubTab.getAttribute("aria-selected")).toBe("true");
      expect(await screen.findByText("待确认现场看货冷库机组")).toBeTruthy();
      vi.restoreAllMocks();
      ensureDomObservers();
    }
  }, 20_000);

  it("#610: SUSPENDED merchant enforces unified action policy across M02, M03, M04, and M06 (suspend allowed, expansion/edit/inventory/supplier writes disabled)", async () => {
    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);
    const { user, access } = makeMerchantUserAndAccess({
      merchantState: "SUSPENDED",
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=listings") && url.includes("scene=CLEARANCE")) {
        return Response.json({
          data: {
            items: [
              makeRawClearanceListing({
                id: "lst_cl_pub",
                lotId: "lot_cl_pub",
                listingId: "lst_cl_pub",
                title: "暂停店铺在售清仓批次",
                state: "PUBLISHED",
              }),
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=listings") && url.includes("scene=WHOLESALE")) {
        return Response.json({
          data: {
            items: [
              makeRawWholesaleListing({
                id: "lst_wh_pub",
                offerId: "off_wh_pub",
                title: "暂停店铺在售批发商品",
                state: "PUBLISHED",
              }),
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=suppliers")) {
        return Response.json({
          data: {
            items: [
              {
                id: "sup_01",
                merchantId: "mer_w3_01",
                name: "合作代发工厂A",
                state: "ACTIVE",
                contactName: "王厂长",
                contactPhone: "13800008888",
                memberUserIds: [],
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=dispatches") || url.includes("view=mixed")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (url.includes("reconciliation")) {
        return Response.json({
          data: {
            rows: [],
            summary: {
              estimatedShippedCostCents: 0,
              shippedQty: 0,
              estimatedReceivedCostCents: 0,
              refundedOrderCount: 0,
            },
          },
        });
      }
      if (url.includes("view=appointments")) {
        return Response.json({
          data: {
            items: [
              {
                id: "apt_susp_01",
                lotId: "lot_cl_pub",
                _lotTitle: "暂停店铺待确认看货批次",
                merchantId: "mer_w3_01",
                ownerId: "usr_b1",
                requestedAt: "2028-06-20T06:00:00Z",
                state: "REQUESTED",
                version: 1,
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("/api/categories")) {
        return Response.json({
          data: [
            { code: "PACKAGING", name: "包装耗材", enabled: true },
            { code: "EQUIPMENT", name: "商用设备", enabled: true },
          ],
        });
      }
      if (url.includes("/api/shops/mer_w3_01")) {
        return Response.json({
          data: {
            merchantId: "mer_w3_01",
            sellerType: "FACTORY",
            shopName: "义乌智造源头仓",
            categories: ["PACKAGING", "EQUIPMENT"],
          },
        });
      }
      return Response.json({ data: {} });
    });

    // 1. M03 ClearanceLotsPage: row shows "查看", drawer title shows "查看清仓批次", "下架" stays enabled, create disabled
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ClearanceLotsPage
            liveUserId={user.id}
            merchantId="mer_w3_01"
            merchantState="SUSPENDED"
            access={access}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("暂停店铺在售清仓批次")).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /发布清仓批次/ })
        .disabled,
    ).toBe(true);
    const viewLotBtn = screen.getByRole("button", { name: /查\s*看/ });
    expect(screen.queryByRole("button", { name: /编\s*辑/ })).toBeNull();
    const suspendLotBtn = screen.getByRole<HTMLButtonElement>("button", {
      name: /下\s*架/,
    });
    expect(suspendLotBtn.disabled).toBe(false);
    fireEvent.click(viewLotBtn);
    expect(await screen.findByText(/查看清仓批次/)).toBeTruthy();
    expect(screen.queryByText(/编辑清仓批次/)).toBeNull();

    cleanup();

    // 2. M02 OffersPage: row shows "查看报价", "下架" stays enabled, create/stock disabled
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <OffersPage
            liveUserId={user.id}
            merchantId="mer_w3_01"
            merchantName="义乌智造源头仓"
            merchantState="SUSPENDED"
            access={access}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("暂停店铺在售批发商品")).toBeTruthy();
    expect(screen.getByRole("button", { name: "查看报价" })).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /发布批发商品/ })
        .disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "调库存" }).disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /下\s*架/ }).disabled,
    ).toBe(false);

    cleanup();

    // 3. M04 InquiriesPage: quote row shows "查看报价", appointment row shows "查看详情"
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiriesPage
            liveUserId={user.id}
            merchantId="mer_w3_01"
            merchantState="SUSPENDED"
            access={access}
            quotes={[makeSampleQuote({ status: "待回复" })]}
            products={[sampleClearanceProduct]}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByRole("button", { name: "查看报价" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "去报价" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /实地看货预约/ }));
    expect(await screen.findByText("暂停店铺待确认看货批次")).toBeTruthy();
    expect(screen.getByRole("button", { name: "查看详情" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "回复接待" })).toBeNull();

    cleanup();

    // 4. M06 InventoryPage & SuppliersPage: write controls disabled with suspended banner
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InventoryPage
            liveUserId={user.id}
            merchantId="mer_w3_01"
            merchantState="SUSPENDED"
            access={access}
            products={[
              {
                ...sampleClearanceProduct,
                id: "wh_inv_01",
                mode: "wholesale",
                title: "暂停店铺库存商品",
              },
            ]}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText(/当前店铺未处于营业状态/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "调整库存" })
        .disabled,
    ).toBe(true);

    cleanup();

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <SuppliersPage
            liveUserId={user.id}
            merchantId="mer_w3_01"
            merchantState="SUSPENDED"
            access={access}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("合作代发工厂A")).toBeTruthy();
    expect(screen.getByText(/当前店铺未处于营业状态/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /新增代发供应商/ })
        .disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /编\s*辑/ }).disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "签发密钥" })
        .disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /停\s*用/ }).disabled,
    ).toBe(true);
  }, 20_000);

  it("#611: ClearanceLotsPage auto-flips expiring lots via useExpiryClock (12s short expiry & 65min cross-1h multi-hop)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const baseMs = Date.parse("2026-12-14T10:00:00Z");
    vi.setSystemTime(baseMs);

    const shortExpiryIso = new Date(baseMs + 12_000).toISOString();
    const longExpiryIso = new Date(baseMs + 65 * 60_000).toISOString();

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);
    const { user, access } = makeMerchantUserAndAccess();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=listings")) {
        return Response.json({
          data: {
            items: [
              makeRawClearanceListing({
                id: "lst_short",
                lotId: "lot_short",
                listingId: "lst_short",
                title: "12秒到期清仓批次",
                expiresAt: shortExpiryIso,
              }),
              makeRawClearanceListing({
                id: "lst_long",
                lotId: "lot_long",
                listingId: "lst_long",
                title: "65分钟跨小时清仓批次",
                expiresAt: longExpiryIso,
              }),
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
          data: [{ code: "EQUIPMENT", name: "商用设备", enabled: true }],
        });
      }
      if (url.includes("/api/shops/mer_w3_01")) {
        return Response.json({
          data: {
            merchantId: "mer_w3_01",
            sellerType: "FACTORY",
            shopName: "义乌智造源头仓",
            categories: ["EQUIPMENT"],
          },
        });
      }
      return Response.json({ data: {} });
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ClearanceLotsPage
            liveUserId={user.id}
            merchantId="mer_w3_01"
            merchantState="ACTIVE"
            access={access}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // Flush promises for initial fetch under fake timers
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(screen.getByText("12秒到期清仓批次")).toBeTruthy();
    expect(screen.getByText("65分钟跨小时清仓批次")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /下\s*架/ })).toHaveLength(2);

    // Advance 13 seconds -> 12s lot flips to EXPIRED and loses its "下架" button
    await act(async () => {
      await vi.advanceTimersByTimeAsync(13_000);
    });
    expect(screen.getAllByRole("button", { name: /下\s*架/ })).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "在售 (1)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "已过期 (1)" })).toBeTruthy();

    // Advance 60 minutes (first hop of multi-hop 1h horizon) -> 65m lot is still on sale
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 60_000);
    });
    expect(screen.getAllByRole("button", { name: /下\s*架/ })).toHaveLength(1);

    // Advance another 6 minutes -> second hop completes, 65m lot flips to EXPIRED!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6 * 60_000);
    });
    expect(screen.queryAllByRole("button", { name: /下\s*架/ })).toHaveLength(0);
    expect(screen.getByRole("tab", { name: "在售 (0)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "已过期 (2)" })).toBeTruthy();
  });

  it("#606 & #603: InquiriesPage handles cold & warm 500 errors without fake zeros, StoreSettingsPage rejects fake ACTIVE & preserves cached logo URL, QuoteEditor blocks submit on detail 500, and formatCategory registers dynamic categories", async () => {
    // 1. Cold 500 on InquiriesPage quotes -> "—" everywhere, error Alert + Retry, no misleading empty text
    const queryClientCold = createAppQueryClient();
    registerAppQueryClient(queryClientCold);
    const { user, access } = makeMerchantUserAndAccess();

    let failQuotes = true;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=quotes")) {
        if (failQuotes) {
          return new Response(
            JSON.stringify({ code: "INTERNAL_ERROR", message: "议价服务暂不可用" }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }
        return Response.json({
          data: {
            items: [
              {
                id: "quo_live_01",
                lotId: "lot_cl_01",
                merchantId: "mer_w3_01",
                ownerId: "usr_b1",
                _lotTitle: "热刷新保留议价空压机",
                quantity: 4,
                unit: "台",
                goodsTotalCents: 600000,
                state: "REQUESTED",
                _effectiveState: "REQUESTED",
                _actionable: true,
                expiresAt: "2028-06-30T15:59:59Z",
                version: 1,
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=listings") || url.includes("view=appointments")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      return Response.json({ data: {} });
    });

    render(
      <QueryClientProvider client={queryClientCold}>
        <ConsoleThemeProvider surface="merchant">
          <InquiriesPage
            liveUserId={user.id}
            merchantId="mer_w3_01"
            merchantState="ACTIVE"
            access={access}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("读取清仓议价单失败")).toBeTruthy();
    expect(screen.getByRole("tab", { name: /清仓议价单 \(—\)/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "待报价 (—)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "已报价 (—)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "已接受 / 已成交 (—)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "已关闭 (—)" })).toBeTruthy();
    expect(screen.queryByText("当前没有匹配的询盘")).toBeNull();

    // Retry succeeds -> row appears; then warm refresh 500 preserves existing row + shows error Alert!
    failQuotes = false;
    fireEvent.click(screen.getByRole("button", { name: /重\s*试/ }));
    expect(await screen.findByText("热刷新保留议价空压机")).toBeTruthy();

    failQuotes = true;
    fireEvent.click(screen.getByRole("button", { name: /刷新询盘/ }));
    expect(await screen.findByText("读取清仓议价单失败")).toBeTruthy();
    expect(screen.getByText("热刷新保留议价空压机")).toBeTruthy();

    cleanup();

    // 2. StoreSettingsPage qualification 500 -> error Alert + Retry, NEVER fakes ACTIVE / 平台统一托管清分
    const queryClientSettings = createAppQueryClient();
    registerAppQueryClient(queryClientSettings);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/resources/merchants/mer_w3_01")) {
        return new Response(
          JSON.stringify({ code: "INTERNAL_ERROR", message: "资质查询超时" }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/shops/mer_w3_01")) {
        return Response.json({
          data: {
            merchantId: "mer_w3_01",
            sellerType: "FACTORY",
            shopName: "义乌智造源头仓",
            categories: ["EQUIPMENT"],
          },
        });
      }
      if (url.includes("view=pickup-points")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      return Response.json({ data: {} });
    });

    render(
      <QueryClientProvider client={queryClientSettings}>
        <ConsoleThemeProvider surface="merchant">
          <StoreSettingsPage
            merchantId="mer_w3_01"
            merchantName="义乌智造源头仓"
            merchantState="ACTIVE"
            liveUser={user}
            access={access}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole("tab", { name: "主体资质与收款账户" }));
    expect(await screen.findByText("主体资质与收款账户读取失败")).toBeTruthy();
    const qualPanel = screen.getByRole("tabpanel");
    expect(within(qualPanel).queryByText("准入状态")).toBeNull();
    expect(within(qualPanel).queryByText("平台统一托管清分")).toBeNull();
    expect(within(qualPanel).queryByText("营业中")).toBeNull();

    // Also verify cached CDN URL protection for logo upload helper (#603 clone)
    const cdnUrl = "https://cdn.example.com/evidence/ev_logo_cdn.png";
    api.cacheEvidenceUrl("ev_logo_cdn", cdnUrl);
    expect(api.getCachedEvidenceUrl("ev_logo_cdn")).toBe(cdnUrl);

    cleanup();

    // 3. QuoteEditor detail 500 -> shows error Alert + disables save buttons
    const queryClientEditor = createAppQueryClient();
    registerAppQueryClient(queryClientEditor);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/resources/offers/")) {
        return new Response(
          JSON.stringify({ code: "INTERNAL_ERROR", message: "详情读取失败" }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      return Response.json({ data: {} });
    });

    render(
      <QueryClientProvider client={queryClientEditor}>
        <ConsoleThemeProvider surface="merchant">
          <QuoteEditor
            liveUserId={user.id}
            suppliers={[]}
            product={{
              ...sampleClearanceProduct,
              id: "off_err_01",
              offerId: "off_err_01",
              mode: "wholesale",
              skuCode: "SKU-ERR-01",
            }}
            canEdit
            onClose={vi.fn()}
            onSaved={vi.fn()}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText("商品详情读取失败，暂不可保存修订"),
    ).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "保存并重新审核" })
        .disabled,
    ).toBe(true);

    // 4. Dynamic category registration & friendly fallback in formatCategory
    expect(formatCategory("UNREGISTERED_CAT_10")).toBe(
      "扩展类目（UNREGISTERED_CAT_10）",
    );
    registerCategoryLabels([{ code: "COLD_CHAIN_10", name: "冷链保鲜设备" }]);
    expect(formatCategory("COLD_CHAIN_10")).toBe("冷链保鲜设备");
    expect(formatCategories(["EQUIPMENT", "COLD_CHAIN_10"])).toBe(
      "商用设备 · 冷链保鲜设备",
    );
  }, 20_000);

  it("#608: InquiryReplyDrawer, AppointmentReplyDrawer, and ClearanceCreateDrawer show sticky alertdialog on dirty close and NEVER discard on second close click or Esc", async () => {
    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    // 1. InquiryReplyDrawer
    const onCloseInquiry = vi.fn();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiryReplyDrawer
            liveUserId="usr_w3_01"
            merchantId="mer_w3_01"
            quote={makeSampleQuote()}
            product={sampleClearanceProduct}
            canReply
            isMerchantActive
            onChange={vi.fn()}
            onNotify={vi.fn()}
            onClose={onCloseInquiry}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const priceInput = screen.getByLabelText("含税报价单价");
    fireEvent.change(priceInput, { target: { value: "1550" } });

    const inquiryCloseBtns = screen.getAllByRole("button", { name: /关\s*闭/ });
    const inquiryFooterClose = inquiryCloseBtns[inquiryCloseBtns.length - 1];
    fireEvent.click(inquiryFooterClose);

    const inquiryDialog = await screen.findByRole("alertdialog");
    expect(inquiryDialog.textContent).toContain("未提交");
    expect(onCloseInquiry).not.toHaveBeenCalled();

    // Second close click & Escape MUST NOT discard or close!
    fireEvent.click(inquiryFooterClose);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onCloseInquiry).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeTruthy();

    // Explicit discard button closes the drawer
    fireEvent.click(
      within(inquiryDialog).getByRole("button", { name: "放弃修改并关闭" }),
    );
    expect(onCloseInquiry).toHaveBeenCalledTimes(1);

    cleanup();

    // 2. AppointmentReplyDrawer
    const onCloseAppointment = vi.fn();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <AppointmentReplyDrawer
            liveUserId="usr_w3_01"
            merchantId="mer_w3_01"
            appointment={makeSampleAppointment()}
            canReply
            isMerchantActive
            lotTitleMap={new Map([["lot_cl_01", "静音螺杆空压机尾货批次"]])}
            onReplied={vi.fn()}
            onNotify={vi.fn()}
            onClose={onCloseAppointment}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const replyBox = screen.getByLabelText("看货预约回复内容");
    fireEvent.change(replyBox, { target: { value: "欢迎周三下午2点到仓验货" } });

    const aptCloseBtns = screen.getAllByRole("button", { name: /关\s*闭/ });
    const aptCloseBtn = aptCloseBtns[aptCloseBtns.length - 1];
    fireEvent.click(aptCloseBtn);
    const aptDialog = await screen.findByRole("alertdialog");
    expect(onCloseAppointment).not.toHaveBeenCalled();

    fireEvent.click(aptCloseBtn);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onCloseAppointment).not.toHaveBeenCalled();

    fireEvent.click(
      within(aptDialog).getByRole("button", { name: "放弃修改并关闭" }),
    );
    expect(onCloseAppointment).toHaveBeenCalledTimes(1);

    cleanup();

    // 3. ClearanceCreateDrawer
    const onCloseCreate = vi.fn();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ClearanceCreateDrawer
            liveUserId="usr_w3_01"
            merchantId="mer_w3_01"
            categoryOptions={[
              { code: "EQUIPMENT", name: "商用设备", enabled: true },
            ]}
            approvedCategories={["EQUIPMENT"]}
            suppliers={[]}
            canCreate
            onClose={onCloseCreate}
            onCreated={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const titleInput = screen.getByLabelText("清仓批次标题");
    fireEvent.change(titleInput, { target: { value: "新建测试清仓批次草稿" } });

    const cancelBtn = screen.getByRole("button", { name: /取\s*消/ });
    fireEvent.click(cancelBtn);
    const createDialog = await screen.findByRole("alertdialog");
    expect(onCloseCreate).not.toHaveBeenCalled();

    // Repeated cancel click & Esc MUST NOT discard!
    fireEvent.click(cancelBtn);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onCloseCreate).not.toHaveBeenCalled();

    fireEvent.click(
      within(createDialog).getByRole("button", { name: "放弃修改并关闭" }),
    );
    expect(onCloseCreate).toHaveBeenCalledTimes(1);
  }, 20_000);
});
