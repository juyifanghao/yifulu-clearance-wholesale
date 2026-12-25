import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrderUpdateAddressModal } from "../src/components/console/OrderFirefightingModals";
import { RoleBindingsSection } from "../src/components/RoleBindingsSection";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { formatAfterSalesSummary } from "../src/domain/afterSalesTimeline";
import { BASE_ERROR_MESSAGES } from "../src/domain/errorCatalog";
import {
  buildInventoryKpiSummary,
  getInventoryAdjustDisableReason,
} from "../src/domain/managementConsole";
import {
  buildMemberAccountIndex,
  buildQuickPickAccounts,
  type RoleBindingMemberItem,
} from "../src/domain/permissionMembers";
import { filterInventoryProducts } from "../src/pages/management/inventory/inventoryPageModel";
import { RoleBindingModal } from "../src/pages/management/permissions/RoleBindingModal";
import {
  fetchMerchantClearanceLotsPage,
  fetchMerchantWholesaleCatalogPage,
} from "../src/queries/merchantQueries";
import { unwrapJsonResponse } from "../src/services/apiBoundary";
import { httpClient } from "../src/services/httpClient";
import type { LiveUser, Order, Product } from "../src/types";
import { formatBuyerContact } from "../src/utils/format";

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

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

describe("P1 Admin Bugs #759 #760 #767 #769 #770", () => {
  beforeEach(() => {
    ensureDomObservers();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("#759: formatBuyerContact and formatAfterSalesSummary avoid rendering raw '***' receiver", () => {
    expect(formatBuyerContact("***", "137****2233", "采购商 #8A2F10")).toBe(
      "采购商 #8A2F10 · 137****2233",
    );
    expect(formatBuyerContact("***", "", "采购商 #8A2F10")).toBe(
      "采购商 #8A2F10",
    );
    expect(formatBuyerContact("郑先生", "137****2233", "采购商 #8A2F10")).toBe(
      "郑先生 · 137****2233",
    );

    const summary = formatAfterSalesSummary(
      {
        id: "as_759",
        version: 1,
        ownerId: "usr_8a2f1099",
        merchantId: "mer_1",
        orderId: "ord_759",
        type: "REFUND_ONLY",
        reason: "破损",
        state: "APPLIED",
        decisionReason: "",
        resolutionMode: "QUANTITY_REFUND",
        allocation: { quantities: { l1: 1 }, cents: { l1: 1000 }, freightCents: 0 },
        counterLineAmountsCents: {},
        assetClaims: [],
        evidenceIds: [],
        createdAt: "2026-12-20T01:00:00Z",
        reviewDeadline: "2026-12-23T01:00:00Z",
        timeline: [],
        _order: {
          id: "ord_759",
          delivery: {
            method: "SHIP",
            receiver: "***",
            phone: "137****2233",
            address: "***",
          },
          lines: [{ lineId: "l1", title: "测试商品", quantity: 1 }],
        },
      } as never,
    );
    expect(summary.buyer).toBe("采购商 #8A2F10 · 137****2233");
  });

  it("#760: OrderUpdateAddressModal keeps original masked phone when untouched/blank and submits phone: undefined", async () => {
    const cmdSpy = vi
      .spyOn(httpClient, "command")
      .mockResolvedValue({} as never);
    const onUpdated = vi.fn();
    const onClose = vi.fn();

    const maskedOrder: Order = {
      id: "ord_760_1",
      buyer: "张采购",
      merchant: "自营店",
      mode: "wholesale",
      item: "测试商品",
      qty: 2,
      amount: 100,
      delivery: "快递",
      status: "待发货",
      state: "ACTIVE",
      time: "2026-12-20",
      deliveryInfo: {
        receiver: "张采购",
        phone: "136****5678",
        address: "上海市浦东新区旧地址1号",
      },
      lines: [{ lineId: "l1", title: "测试商品", qty: 2, shipped: 0 }],
    } as Order;

    render(
      <ConsoleThemeProvider>
        <OrderUpdateAddressModal
          open
          order={maskedOrder}
          surface="platform"
          onClose={onClose}
          onUpdated={onUpdated}
        />
      </ConsoleThemeProvider>,
    );

    const phoneInput = screen.getByLabelText("新收货人手机号") as HTMLInputElement;
    expect(phoneInput.value).toBe("");

    fireEvent.change(screen.getByLabelText("新收货详细地址"), {
      target: { value: "上海市浦东新区张江路88号二期" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确认修改地址" }));

    await waitFor(() => expect(cmdSpy).toHaveBeenCalledTimes(1));
    expect(cmdSpy).toHaveBeenCalledWith(
      "order.updateShippingAddress",
      expect.objectContaining({
        orderId: "ord_760_1",
        receiver: "张采购",
        phone: undefined,
        address: "上海市浦东新区张江路88号二期",
      }),
      { surface: "platform" },
    );
    expect(onUpdated).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("#767: merchant wholesale/clearance mappers preserve ARCHIVED and inventory filters/KPI exclude ARCHIVED", async () => {
    vi.spyOn(httpClient, "queryPage").mockImplementation(async (params) => {
      if (params.view === "listings" && params.extraParams?.scene === "WHOLESALE") {
        return {
          items: [
            {
              id: "lst_w_arch",
              version: 2,
              merchantId: "mer_1",
              scene: "WHOLESALE",
              targetId: "off_arch",
              state: "ARCHIVED",
              reviewReason: "已归档清理",
              stockId: "stk_1",
              _detail: {
                id: "off_arch",
                version: 1,
                title: "已归档批发商品",
                skuCode: "ARCH-1234-SKU1",
                category: "GENERAL",
                minOrderQty: 1,
                purchaseStep: 1,
                tiers: [{ threshold: 1, unitPriceCents: 1000 }],
              },
              _inventory: { version: 1, onHand: 50, reserved: 0, sold: 0 },
            },
          ],
          nextCursor: null,
        } as never;
      }
      if (params.view === "listings" && params.extraParams?.scene === "CLEARANCE") {
        return {
          items: [
            {
              id: "lst_c_arch",
              version: 2,
              merchantId: "mer_1",
              scene: "CLEARANCE",
              targetId: "lot_arch",
              state: "ARCHIVED",
              _effectiveState: "ARCHIVED",
              reviewReason: "清仓归档",
              stockId: "stk_2",
              _detail: {
                id: "lot_arch",
                version: 1,
                title: "已归档清仓批次",
                category: "GENERAL",
                saleMode: "PIECE",
                unitOrLotPriceCents: 2000,
                assets: [],
                deliveryMethods: ["SHIP"],
                deliveryFeeCents: 0,
                expiresAt: "2027-01-01T00:00:00Z",
              },
              _inventory: { version: 1, onHand: 10, reserved: 0, sold: 0 },
            },
          ],
          nextCursor: null,
        } as never;
      }
      return { items: [], nextCursor: null } as never;
    });

    const wholesalePage = await fetchMerchantWholesaleCatalogPage({
      merchantId: "mer_1",
    });
    expect(wholesalePage.items).toHaveLength(1);
    expect(wholesalePage.items[0]?.status).toBe("ARCHIVED");

    const clearancePage = await fetchMerchantClearanceLotsPage({
      merchantId: "mer_1",
    });
    expect(clearancePage.items).toHaveLength(1);
    expect(clearancePage.items[0]?.listingState).toBe("ARCHIVED");
    expect(clearancePage.items[0]?.effectiveState).toBe("ARCHIVED");

    const products: Product[] = [
      {
        id: "p_live",
        title: "在售商品",
        mode: "wholesale",
        status: "PUBLISHED",
        merchantId: "mer_1",
        merchantName: "自营",
        category: "GENERAL",
        price: 10,
        stock: 20,
        sold: 5,
        updatedAt: "2026-12-20",
        cover: "在",
        accent: "orange",
      },
      {
        id: "p_arch",
        title: "已归档商品",
        mode: "wholesale",
        status: "ARCHIVED",
        merchantId: "mer_1",
        merchantName: "自营",
        category: "GENERAL",
        price: 10,
        stock: 99,
        sold: 0,
        updatedAt: "2026-12-20",
        cover: "归",
        accent: "orange",
      },
    ];

    expect(
      filterInventoryProducts(products, {
        modeTab: "all",
        query: "",
        stockFilter: "全部库存",
        warningLine: 5,
      }).map((p) => p.id),
    ).toEqual(["p_live"]);

    const kpi = buildInventoryKpiSummary({
      products,
      modeTab: "all",
      warningLine: 5,
      hasMoreProducts: false,
    });
    expect(kpi.loadedTotalCount).toBe(1);
    expect(kpi.availableStock).toBe(20);

    expect(
      getInventoryAdjustDisableReason(products[1]!, true),
    ).toContain("已归档");
  });

  it("#769: 422 TARGET_ACCOUNT_DISABLED does NOT log out current admin, and disabled merchant owners carry status in quick-pick index", async () => {
    expect(BASE_ERROR_MESSAGES.TARGET_ACCOUNT_DISABLED).toContain("目标成员账号");

    const onAccountDisabled = vi.fn();
    await expect(
      unwrapJsonResponse(
        new Response(
          JSON.stringify({ code: "TARGET_ACCOUNT_DISABLED", txOutcome: "REJECTED" }),
          { status: 422, headers: { "content-type": "application/json" } },
        ),
        { surface: "platform", onAccountDisabled },
      ),
    ).rejects.toThrow("目标成员账号");
    expect(onAccountDisabled).not.toHaveBeenCalled();

    // Control: 403 ACCOUNT_DISABLED still triggers session teardown
    await expect(
      unwrapJsonResponse(
        new Response(
          JSON.stringify({ code: "ACCOUNT_DISABLED", txOutcome: "REJECTED" }),
          { status: 403, headers: { "content-type": "application/json" } },
        ),
        { surface: "platform", onAccountDisabled },
      ),
    ).rejects.toThrow("当前账号已被停用");
    expect(onAccountDisabled).toHaveBeenCalledTimes(1);

    const merchants = [
      {
        ownerId: "usr_shop_disabled",
        name: "停用商行",
        ownerLogin: "shop_disabled_01",
        ownerStatus: "DISABLED" as const,
      },
      {
        ownerId: "usr_shop_active",
        name: "在营商行",
        ownerLogin: "shop_active_01",
        ownerStatus: "ACTIVE" as const,
      },
    ];
    const index = buildMemberAccountIndex(null, [], merchants);
    expect(index.get("usr_shop_disabled")?.status).toBe("DISABLED");
    expect(index.get("usr_shop_disabled")?.login).toBe("shop_disabled_01");
    expect(index.get("usr_shop_active")?.status).toBe("ACTIVE");

    const quick = buildQuickPickAccounts({ bindings: [], merchants });
    const disabledLabel = quick.find(([uid]) => uid === "usr_shop_disabled")?.[1];
    expect(disabledLabel).toContain("已停用");
  });

  it("#770: RoleBindingModal requires explicit high-privilege confirmation for ADMIN & RoleBindingsSection unlocks unbinding other ADMIN when activeAdminCount > 1", async () => {
    const cmdSpy = vi
      .spyOn(httpClient, "command")
      .mockResolvedValue({ id: "rb_new" } as never);
    const qc = makeQueryClient();
    const adminRole = {
      id: "ADMIN",
      code: "ADMIN",
      name: "系统管理员",
      scopeType: "PLATFORM" as const,
      permissions: ["platform.role.manage"],
      enabled: true,
    };
    const supportRole = {
      id: "SUPPORT",
      code: "SUPPORT",
      name: "平台客服",
      scopeType: "PLATFORM" as const,
      permissions: ["platform.order.read"],
      enabled: true,
    };
    const roleById = new Map([
      ["ADMIN", adminRole],
      ["SUPPORT", supportRole],
    ]);

    render(
      <QueryClientProvider client={qc}>
        <ConsoleThemeProvider>
          <RoleBindingModal
            request={{
              defaultScopeType: "PLATFORM",
              defaultScopeId: "",
              defaultRoleId: "ADMIN",
              prefillUserId: "usr_staff_770",
            }}
            isPlatform
            liveUserId="usr_admin_1"
            merchantId=""
            merchants={[]}
            remoteRoles={[adminRole, supportRole]}
            roleById={roleById}
            knownAccounts={[]}
            memberAccountIndex={new Map()}
            onClose={vi.fn()}
            onSaved={vi.fn()}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText(/高危提权警示/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "确认提交授权" }));
    expect(screen.getByText(/请先勾选下方二次确认/)).toBeTruthy();
    expect(cmdSpy).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByLabelText("我已核对目标账号，确认授予系统管理员最高权限"),
    );
    fireEvent.click(screen.getByRole("button", { name: "确认提交授权" }));
    await waitFor(() => expect(cmdSpy).toHaveBeenCalledTimes(1));

    cleanup();

    const liveAdmin: LiveUser = {
      id: "usr_admin_1",
      login: "admin_primary",
      platformRoles: ["ADMIN"],
      permissions: ["platform.role.manage"],
      merchants: [],
      suppliers: [],
    };
    const twoAdminBindings: RoleBindingMemberItem[] = [
      {
        id: "rb_a1",
        ownerId: "usr_admin_1",
        scopeType: "PLATFORM",
        scopeId: "",
        roleId: "ADMIN",
        enabled: true,
        ownerLogin: "admin_primary",
        ownerStatus: "ACTIVE",
      },
      {
        id: "rb_a2",
        ownerId: "usr_admin_2",
        scopeType: "PLATFORM",
        scopeId: "",
        roleId: "ADMIN",
        enabled: true,
        ownerLogin: "admin_secondary",
        ownerStatus: "ACTIVE",
      },
    ];

    render(
      <ConsoleThemeProvider>
        <RoleBindingsSection
          isPlatform
          isAdmin
          canManageRoles
          liveUser={liveAdmin}
          bindings={twoAdminBindings}
          roleById={roleById}
          merchantNameById={new Map()}
          loadError={null}
          keyword=""
          onKeywordChange={vi.fn()}
          onRefresh={vi.fn()}
          onManageUserStatus={vi.fn()}
          onToggleBinding={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    const selfUnbindBtn = within(rows[0]!).getByRole("button", {
      name: "解除绑定",
    }) as HTMLButtonElement;
    const otherUnbindBtn = within(rows[1]!).getByRole("button", {
      name: "解除绑定",
    }) as HTMLButtonElement;
    expect(selfUnbindBtn.disabled).toBe(true);
    expect(otherUnbindBtn.disabled).toBe(false);
  });
});
