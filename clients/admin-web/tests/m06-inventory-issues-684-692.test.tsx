import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  configure,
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
  type AccessContext,
} from "../src/domain/accessControl";
import {
  MAX_INVENTORY_ON_HAND,
  buildInventoryKpiSummary,
  getInventoryAdjustDisableReason,
  validateInventoryAdjustment,
} from "../src/domain/managementConsole";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { InventoryPage } from "../src/pages/management/InventoryPage";
import { buildInventoryTabItems } from "../src/pages/management/inventory/inventoryPageModel";
import { StockAdjustDrawer } from "../src/pages/merchant/offers/StockAdjustDrawer";
import {
  applyAdjustedInventoryToProduct,
  mapProduct,
} from "../src/services/apiProductMapper";
import type { LiveUser, Product } from "../src/types";

configure({ asyncUtilTimeout: 8_000 });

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
}): { user: LiveUser; access: AccessContext } {
  const merchantId = options?.merchantId ?? "mer_m06_01";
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
    roles: owner ? ["OWNER"] : ["CATALOG"],
    permissions,
  };
  const user: LiveUser = {
    id: "usr_m06_01",
    login: "m06_tester",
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

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: "wh_001",
    listingId: "lst_wh_001",
    stockId: "stk_wh_001",
    offerId: "wh_001",
    inventoryVersion: 3,
    title: "304不锈钢保温杯",
    mode: "wholesale",
    status: "PUBLISHED",
    effectiveState: "PUBLISHED",
    merchantId: "mer_m06_01",
    merchantName: "义乌智造源头仓",
    category: "HOME",
    price: 25,
    stock: 54,
    onHand: 54,
    reserved: 0,
    replenishable: true,
    refundRestockQuota: 0,
    sold: 12,
    updatedAt: "2026-12-15 10:00",
    cover: "保",
    accent: "mint",
    minOrderQty: 10,
    purchaseStep: 2,
    unit: "箱",
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function commandOkResponse(data: unknown): Response {
  return jsonResponse({ txOutcome: "COMMITTED", data }, 200);
}

function isModalOpen(): boolean {
  const dialog = screen.queryByRole("dialog");
  return dialog !== null && !dialog.className.includes("ant-zoom-leave");
}

describe("M06 Inventory Page & Modals regression tests (#684-#692)", () => {
  let queryClient = createAppQueryClient();
  let unregisterClient: (() => void) | null = null;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    ensureDomObservers();
    queryClient = createAppQueryClient();
    unregisterClient = registerAppQueryClient(queryClient);
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/resources/inventory/")) {
        return jsonResponse({
          id: "stk_wh_001",
          version: 3,
          merchantId: "mer_m06_01",
          onHand: 54,
          reserved: 0,
          sold: 12,
          refundRestockQuota: 0,
          replenishable: true,
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    unregisterClient?.();
    unregisterClient = null;
    queryClient.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("#684: enforces 1,000,000 upper bound via InputNumber max and client validation in both InventoryAdjustModal and StockAdjustDrawer", async () => {
    // 1. Domain validator blocks overflow delta and reserved-inclusive onHand overflow
    expect(
      validateInventoryAdjustment({
        product: makeProduct({ stock: 54, onHand: 54, reserved: 0 }),
        direction: "add",
        quantity: 2_147_483_647,
        reason: "超限测试",
      }),
    ).toBe("调整后实物在库总量不能超过 1,000,000");

    expect(
      validateInventoryAdjustment({
        product: makeProduct({ stock: 999_995, onHand: 1_000_000, reserved: 5 }),
        direction: "add",
        quantity: 1,
        reason: "预占边界测试",
      }),
    ).toBe("调整后实物在库总量不能超过 1,000,000");

    // 2. InventoryAdjustModal sets max=1000000 and blocks submit when onHand + qty > 1,000,000
    const { user, access } = makeMerchantUserAndAccess();
    const product = makeProduct({ stock: 54, onHand: 54, reserved: 0 });
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InventoryPage
            liveUserId={user.id}
            merchantId="mer_m06_01"
            merchantState="ACTIVE"
            access={access}
            products={[product]}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "调整库存" }));
    const modal = await screen.findByRole("dialog");
    const qtyInput = within(modal).getByRole("spinbutton", {
      name: "入库增加数量",
    });
    expect(qtyInput.getAttribute("aria-valuemax")).toBe(
      String(MAX_INVENTORY_ON_HAND),
    );

    fireEvent.change(qtyInput, { target: { value: "999950" } });
    fireEvent.click(within(modal).getByRole("button", { name: "确认更新库存" }));

    expect(
      await within(modal).findByText("调整后实物在库总量不能超过 1,000,000"),
    ).toBeTruthy();
    const commandCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes("/api/commands/inventory.adjust"),
    );
    expect(commandCalls).toHaveLength(0);

    cleanup();

    // 3. Sister component StockAdjustDrawer sets max=1000000 and blocks submit > 1,000,000
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <StockAdjustDrawer
            liveUserId={user.id}
            product={product}
            canAdjust
            onClose={vi.fn()}
            onAdjusted={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const drawerQtyInput = await screen.findByRole("spinbutton", {
      name: "本次调整数量",
    });
    expect(drawerQtyInput.getAttribute("aria-valuemax")).toBe(
      String(MAX_INVENTORY_ON_HAND),
    );
    await waitFor(() => {
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "确认更新库存" })
          .disabled,
      ).toBe(false);
    });

    fireEvent.change(drawerQtyInput, { target: { value: "999950" } });
    fireEvent.click(screen.getByRole("button", { name: "确认更新库存" }));

    expect(
      await screen.findByText("调整后实物在库总量不能超过 1,000,000"),
    ).toBeTruthy();
    const drawerCommandCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes("/api/commands/inventory.adjust"),
    );
    expect(drawerCommandCalls).toHaveLength(0);
  });

  it("#685: renders 已过期 status tag and disables 调整库存 button for expired clearance lots", () => {
    const { user, access } = makeMerchantUserAndAccess();
    const expiredLot = makeProduct({
      id: "lot_exp_01",
      stockId: "stk_exp_01",
      title: "已过期按件清仓批次",
      mode: "clearance",
      saleMode: "PIECE",
      status: "PUBLISHED",
      effectiveState: "EXPIRED",
      expired: true,
      expiresAtIso: "2025-01-01T00:00:00Z",
      stock: 3,
      onHand: 3,
      reserved: 0,
      replenishable: false,
      refundRestockQuota: 0,
    });

    expect(getInventoryAdjustDisableReason(expiredLot, true)).toBe(
      "该清仓批次已过期，暂不可调整库存",
    );

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InventoryPage
            liveUserId={user.id}
            merchantId="mer_m06_01"
            merchantState="ACTIVE"
            access={access}
            products={[expiredLot]}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText("已过期")).toBeTruthy();
    expect(screen.queryByText("已上架")).toBeNull();
    expect(screen.getByText("已过期不预警")).toBeTruthy();

    const adjustBtn = screen.getByRole<HTMLButtonElement>("button", {
      name: "调整库存",
    });
    expect(adjustBtn.disabled).toBe(true);
    expect(adjustBtn.title).toBe("该清仓批次已过期，暂不可调整库存");
  });

  it("#686: prunes disabled scene tabs, subtitle, KPI notes, and items in single-scene deployments", () => {
    const { user, access } = makeMerchantUserAndAccess();
    const wholesaleItem = makeProduct({
      id: "wh_s1",
      title: "纯批发在售商品",
      mode: "wholesale",
      stock: 20,
    });
    const legacyClearanceItem = makeProduct({
      id: "clr_legacy_s1",
      title: "遗留清仓批次",
      mode: "clearance",
      saleMode: "PIECE",
      stock: 3,
      replenishable: false,
    });

    // Pure WHOLESALE deployment
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InventoryPage
            liveUserId={user.id}
            merchantId="mer_m06_01"
            merchantState="ACTIVE"
            access={access}
            enabledScenes={["WHOLESALE"]}
            products={[wholesaleItem, legacyClearanceItem]}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(screen.queryByText(/双板块/)).toBeNull();
    expect(screen.getByRole("heading", { name: "库存与预警管理" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /清仓批次/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /批发商品 \(1\)/ })).toBeTruthy();
    expect(screen.queryByText(/不含整批\/过期清仓/)).toBeNull();
    expect(screen.queryByText(/清仓 0/)).toBeNull();
    expect(screen.getByText("纯批发在售商品")).toBeTruthy();
    expect(screen.queryByText("遗留清仓批次")).toBeNull();

    cleanup();

    // Pure CLEARANCE deployment
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InventoryPage
            liveUserId={user.id}
            merchantId="mer_m06_01"
            merchantState="ACTIVE"
            access={access}
            enabledScenes={["CLEARANCE"]}
            products={[wholesaleItem, legacyClearanceItem]}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(screen.queryByText(/双板块/)).toBeNull();
    expect(screen.getByRole("heading", { name: "库存与预警管理" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /批发商品/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /清仓批次 \(1\)/ })).toBeTruthy();
    expect(screen.queryByText(/批发 0/)).toBeNull();
    expect(screen.getByText("遗留清仓批次")).toBeTruthy();
    expect(screen.queryByText("纯批发在售商品")).toBeNull();
  });

  it("#687: disables 调整库存 for zero-stock zero-quota PIECE clearance lots and disables invalid directions in modal", async () => {
    const { user, access } = makeMerchantUserAndAccess();
    const zeroZeroLot = makeProduct({
      id: "lot_zero_01",
      stockId: "stk_zero_01",
      title: "清零无配额清仓件",
      mode: "clearance",
      saleMode: "PIECE",
      stock: 0,
      onHand: 0,
      reserved: 0,
      replenishable: false,
      refundRestockQuota: 0,
    });
    const reducibleOnlyLot = makeProduct({
      id: "lot_sub_01",
      stockId: "stk_sub_01",
      title: "仅可核减清仓件",
      mode: "clearance",
      saleMode: "PIECE",
      stock: 5,
      onHand: 5,
      reserved: 0,
      replenishable: false,
      refundRestockQuota: 0,
    });
    const restockOnlyLot = makeProduct({
      id: "lot_add_01",
      stockId: "stk_add_01",
      title: "零库存有返仓配额清仓件",
      mode: "clearance",
      saleMode: "PIECE",
      stock: 0,
      onHand: 0,
      reserved: 0,
      replenishable: false,
      refundRestockQuota: 2,
    });

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("stk_sub_01")) {
        return jsonResponse({
          id: "stk_sub_01",
          version: 2,
          merchantId: "mer_m06_01",
          onHand: 5,
          reserved: 0,
          sold: 1,
          refundRestockQuota: 0,
          replenishable: false,
        });
      }
      if (url.includes("stk_add_01")) {
        return jsonResponse({
          id: "stk_add_01",
          version: 2,
          merchantId: "mer_m06_01",
          onHand: 0,
          reserved: 0,
          sold: 3,
          refundRestockQuota: 2,
          replenishable: false,
        });
      }
      return jsonResponse({});
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InventoryPage
            liveUserId={user.id}
            merchantId="mer_m06_01"
            merchantState="ACTIVE"
            access={access}
            products={[zeroZeroLot, reducibleOnlyLot, restockOnlyLot]}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const rows = screen.getAllByRole("row");
    const zeroRow = rows.find((r) => r.textContent?.includes("清零无配额清仓件"));
    const subRow = rows.find((r) => r.textContent?.includes("仅可核减清仓件"));
    const addRow = rows.find((r) =>
      r.textContent?.includes("零库存有返仓配额清仓件"),
    );
    expect(zeroRow).toBeTruthy();
    expect(subRow).toBeTruthy();
    expect(addRow).toBeTruthy();

    // Zero stock + zero quota button is disabled
    const zeroBtn = within(zeroRow as HTMLElement).getByRole<HTMLButtonElement>(
      "button",
      { name: "调整库存" },
    );
    expect(zeroBtn.disabled).toBe(true);
    expect(zeroBtn.title).toBe(
      "当前清仓库存已清零且无退货返仓配额，不支持增减调整",
    );

    // Stock > 0, quota == 0 -> opens modal with "- 出库核减" selected and "+ 入库增加" disabled
    fireEvent.click(
      within(subRow as HTMLElement).getByRole("button", { name: "调整库存" }),
    );
    const subModal = await screen.findByRole("dialog");
    const addRadio = within(subModal).getByRole<HTMLInputElement>("radio", {
      name: "+ 入库增加",
    });
    const subRadio = within(subModal).getByRole<HTMLInputElement>("radio", {
      name: "- 出库核减",
    });
    expect(addRadio.disabled).toBe(true);
    expect(subRadio.disabled).toBe(false);
    expect(subRadio.checked).toBe(true);

    fireEvent.click(within(subModal).getByRole("button", { name: /取\s*消/ }));
    await waitFor(() => {
      expect(isModalOpen()).toBe(false);
    });

    // Stock == 0, quota > 0 -> opens modal with "+ 入库增加" selected and "- 出库核减" disabled
    fireEvent.click(
      within(addRow as HTMLElement).getByRole("button", { name: "调整库存" }),
    );
    await waitFor(() => {
      expect(screen.getByText(/调整商品库存 · 零库存有返仓配额清仓件/)).toBeTruthy();
    });
    const addModal = screen.getByRole("dialog");
    const addRadio2 = within(addModal).getByRole<HTMLInputElement>("radio", {
      name: "+ 入库增加",
    });
    const subRadio2 = within(addModal).getByRole<HTMLInputElement>("radio", {
      name: "- 出库核减",
    });
    expect(addRadio2.disabled).toBe(false);
    expect(addRadio2.checked).toBe(true);
    expect(subRadio2.disabled).toBe(true);
  });

  it("#688: hides fake all-0 KPI cards and fake empty table on cold-load HTTP 500, and recovers on reload", async () => {
    const { user, access } = makeMerchantUserAndAccess();
    let shouldFail = true;

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/query") && url.includes("view=listings")) {
        if (shouldFail) {
          return jsonResponse(
            { code: "INTERNAL_ERROR", message: "服务暂时不可用，请稍后重试" },
            500,
          );
        }
        return jsonResponse({
          items: [
            {
              id: "lst_ok_01",
              targetId: "wh_ok_01",
              stockId: "stk_ok_01",
              merchantId: "mer_m06_01",
              scene: "WHOLESALE",
              state: "PUBLISHED",
              version: 1,
              _merchantName: "义乌智造源头仓",
              _merchantActive: true,
              _detail: {
                id: "wh_ok_01",
                title: "恢复加载商品",
                category: "HOME",
                unit: "箱",
                minOrderQty: 5,
                purchaseStep: 1,
                tiers: [{ threshold: 5, unitPriceCents: 2500 }],
              },
              _inventory: {
                id: "stk_ok_01",
                version: 1,
                onHand: 30,
                reserved: 0,
                sold: 4,
                replenishable: true,
                refundRestockQuota: 0,
              },
            },
          ],
          nextCursor: null,
        });
      }
      return jsonResponse({});
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InventoryPage
            liveUserId={user.id}
            merchantId="mer_m06_01"
            merchantState="ACTIVE"
            access={access}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("库存商品数据读取失败")).toBeTruthy();
    expect(screen.queryByText("可售库存总量")).toBeNull();
    expect(screen.queryByText("低库存预警")).toBeNull();
    expect(screen.queryByText("没有匹配的库存商品")).toBeNull();
    expect(screen.queryByRole("tab", { name: /全部商品/ })).toBeNull();

    shouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "重新加载" }));

    expect(await screen.findByText("恢复加载商品")).toBeTruthy();
    expect(screen.getByText("可售库存总量")).toBeTruthy();
    expect(screen.queryByText("库存商品数据读取失败")).toBeNull();
  });

  it("#689: clears error on input edit, guards dirty close, enforces 500-char reason limit, and locks modal while submitting", async () => {
    const { user, access } = makeMerchantUserAndAccess();
    const product = makeProduct({ stock: 54, onHand: 54, reserved: 0 });
    let resolveCommand!: (res: Response) => void;

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/resources/inventory/")) {
        return jsonResponse({
          id: "stk_wh_001",
          version: 3,
          merchantId: "mer_m06_01",
          onHand: 54,
          reserved: 0,
          sold: 12,
          refundRestockQuota: 0,
          replenishable: true,
        });
      }
      if (url.includes("/api/commands/inventory.adjust")) {
        return new Promise<Response>((resolve) => {
          resolveCommand = resolve;
        });
      }
      return jsonResponse({});
    });

    // Domain validation also rejects >500-char reason
    expect(
      validateInventoryAdjustment({
        product,
        direction: "add",
        quantity: 5,
        reason: "测".repeat(501),
      }),
    ).toBe("调整原因说明不能超过 500 个字符");

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InventoryPage
            liveUserId={user.id}
            merchantId="mer_m06_01"
            merchantState="ACTIVE"
            access={access}
            products={[product]}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "调整库存" }));
    const modal = await screen.findByRole("dialog");

    // (c) Reason input has maxLength=500
    const reasonInput = within(modal).getByRole<HTMLInputElement>("textbox", {
      name: "调整原因说明",
    });
    expect(reasonInput.maxLength).toBe(500);

    // (a) Empty reason triggers error, and editing immediately clears it
    fireEvent.change(reasonInput, { target: { value: "" } });
    fireEvent.click(within(modal).getByRole("button", { name: "确认更新库存" }));
    expect(
      await within(modal).findByText("请填写库存盘点或调整原因"),
    ).toBeTruthy();

    fireEvent.change(reasonInput, { target: { value: "修改后有效原因" } });
    expect(
      within(modal).queryByText("请填写库存盘点或调整原因"),
    ).toBeNull();

    // (b) Dirty close guard: clicking 取消 prompts alertdialog, 继续编辑 keeps modal open
    fireEvent.click(within(modal).getByRole("button", { name: /取\s*消/ }));
    const confirmBar = await within(modal).findByRole("alertdialog", {
      name: "未保存修改关闭确认",
    });
    expect(confirmBar).toBeTruthy();
    fireEvent.click(within(confirmBar).getByRole("button", { name: "继续编辑" }));
    expect(
      within(modal).queryByRole("alertdialog", { name: "未保存修改关闭确认" }),
    ).toBeNull();
    expect(reasonInput.value).toBe("修改后有效原因");

    // (d) While submitting (adjustBusy=true), Cancel is disabled and close X is hidden
    expect(within(modal).getByRole("button", { name: "关闭" })).toBeTruthy();
    fireEvent.click(within(modal).getByRole("button", { name: "确认更新库存" }));
    await waitFor(() => {
      expect(
        within(modal).getByRole<HTMLButtonElement>("button", { name: /取\s*消/ })
          .disabled,
      ).toBe(true);
    });
    expect(within(modal).queryByRole("button", { name: "关闭" })).toBeNull();

    // Resolve mutation and verify modal closes cleanly
    resolveCommand(
      commandOkResponse({
        id: "stk_wh_001",
        version: 4,
        onHand: 64,
        reserved: 0,
        sold: 12,
        replenishable: true,
        refundRestockQuota: 0,
      }),
    );
    await waitFor(() => {
      expect(isModalOpen()).toBe(false);
    });

    // Re-open, dirty edit, then confirm discard closes modal
    fireEvent.click(screen.getByRole("button", { name: "调整库存" }));
    await waitFor(() => {
      expect(isModalOpen()).toBe(true);
    });
    const modal2 = screen.getByRole("dialog");
    fireEvent.change(
      within(modal2).getByRole("textbox", { name: "调整原因说明" }),
      { target: { value: "待放弃草稿" } },
    );
    fireEvent.click(within(modal2).getByRole("button", { name: /取\s*消/ }));
    const confirmBar2 = await within(modal2).findByRole("alertdialog", {
      name: "未保存修改关闭确认",
    });
    fireEvent.click(
      within(confirmBar2).getByRole("button", { name: "放弃修改并关闭" }),
    );
    await waitFor(() => {
      expect(isModalOpen()).toBe(false);
    });
  });

  it("#690: maps and displays onHand & reserved in table/modal, fetches live snapshot on open, and submits live expectedVersion", async () => {
    // 1. Mapper preserves onHand and reserved
    const mapped = mapProduct(
      {
        id: "lst_r_01",
        targetId: "wh_r_01",
        stockId: "stk_r_01",
        merchantId: "mer_m06_01",
        scene: "WHOLESALE",
        state: "PUBLISHED",
        version: 1,
      },
      {
        id: "wh_r_01",
        title: "含预占库存商品",
        category: "HOME",
        unit: "箱",
        minOrderQty: 1,
        purchaseStep: 1,
        tiers: [{ threshold: 1, unitPriceCents: 1800 }],
      },
      {
        id: "stk_r_01",
        version: 3,
        onHand: 10,
        reserved: 5,
        sold: 2,
        replenishable: true,
        refundRestockQuota: 0,
      },
      "义乌智造源头仓",
      0,
    );
    expect(mapped.onHand).toBe(10);
    expect(mapped.reserved).toBe(5);
    expect(mapped.stock).toBe(5);

    const adjusted = applyAdjustedInventoryToProduct(mapped, 5, {
      id: "stk_r_01",
      version: 4,
      onHand: 15,
      reserved: 5,
      sold: 2,
      replenishable: true,
      refundRestockQuota: 0,
    });
    expect(adjusted.onHand).toBe(15);
    expect(adjusted.reserved).toBe(5);
    expect(adjusted.stock).toBe(10);

    // 2. Table shows 实物在库 & 锁定待发; modal fetches live snapshot (version 9, onHand 12, reserved 5)
    let submittedPayload: Record<string, unknown> | null = null;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/resources/inventory/stk_r_01")) {
        return jsonResponse({
          id: "stk_r_01",
          version: 9,
          merchantId: "mer_m06_01",
          onHand: 12,
          reserved: 5,
          sold: 2,
          refundRestockQuota: 0,
          replenishable: true,
        });
      }
      if (url.includes("/api/commands/inventory.adjust")) {
        submittedPayload = JSON.parse(String(init?.body ?? "{}"));
        return commandOkResponse({
          id: "stk_r_01",
          version: 10,
          onHand: 22,
          reserved: 5,
          sold: 2,
          refundRestockQuota: 0,
          replenishable: true,
        });
      }
      return jsonResponse({});
    });

    const { user, access } = makeMerchantUserAndAccess();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InventoryPage
            liveUserId={user.id}
            merchantId="mer_m06_01"
            merchantState="ACTIVE"
            access={access}
            products={[mapped]}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText(/实物在库 10 · 锁定待发 5/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "调整库存" }));
    const modal = await screen.findByRole("dialog");

    // Live snapshot values (onHand 12, reserved 5, available 7, preview 7 + 10 = 17)
    await waitFor(() => {
      expect(within(modal).getByText("实物在库")).toBeTruthy();
      expect(within(modal).getByText("锁定待发")).toBeTruthy();
      expect(within(modal).getByText("当前可售")).toBeTruthy();
      expect(within(modal).getByText("调整后预计可售")).toBeTruthy();
      expect(within(modal).getByText("17 箱")).toBeTruthy();
    });

    fireEvent.click(within(modal).getByRole("button", { name: "确认更新库存" }));
    await waitFor(() => {
      expect(submittedPayload).not.toBeNull();
    });
    expect(submittedPayload).toMatchObject({
      stockId: "stk_r_01",
      expectedVersion: 9,
      delta: 10,
    });
  });

  it("#691: distinguishes SUSPENDED merchant read-only tooltip from RBAC no-permission tooltip", () => {
    const product = makeProduct();

    // Case 1: Owner (has merchant.inventory.adjust) in SUSPENDED merchant
    const suspendedOwner = makeMerchantUserAndAccess({
      merchantState: "SUSPENDED",
      owner: true,
    });
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InventoryPage
            liveUserId={suspendedOwner.user.id}
            merchantId="mer_m06_01"
            merchantState="SUSPENDED"
            access={suspendedOwner.access}
            products={[product]}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const suspendedBtn = screen.getByRole<HTMLButtonElement>("button", {
      name: "调整库存",
    });
    expect(suspendedBtn.disabled).toBe(true);
    expect(suspendedBtn.title).toBe("当前店铺未处于营业状态，暂不可调整库存");

    cleanup();

    // Case 2: Active merchant staff WITHOUT merchant.inventory.adjust permission
    const activeReadOnlyStaff = makeMerchantUserAndAccess({
      merchantState: "ACTIVE",
      owner: false,
      permissions: MERCHANT_PERMISSION_CODES.filter(
        (code) => code !== "merchant.inventory.adjust",
      ),
    });
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InventoryPage
            liveUserId={activeReadOnlyStaff.user.id}
            merchantId="mer_m06_01"
            merchantState="ACTIVE"
            access={activeReadOnlyStaff.access}
            products={[product]}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const noPermBtn = screen.getByRole<HTMLButtonElement>("button", {
      name: "调整库存",
    });
    expect(noPermBtn.disabled).toBe(true);
    expect(noPermBtn.title).toBe("当前账号无库存盘点调整权限");
  });

  it("#692: preserves + truncation indicator on KPI managed count and sub-scene tabs when hasMoreProducts is true", () => {
    const products = [
      makeProduct({ id: "wh_p1", title: "批发款A", mode: "wholesale" }),
      makeProduct({ id: "wh_p2", title: "批发款B", mode: "wholesale" }),
      makeProduct({
        id: "clr_p1",
        title: "清仓款C",
        mode: "clearance",
        saleMode: "PIECE",
        replenishable: false,
      }),
    ];

    // Pure domain & tab model assertions
    const kpiWholesale = buildInventoryKpiSummary({
      products,
      modeTab: "wholesale",
      warningLine: 5,
      hasMoreProducts: true,
    });
    expect(kpiWholesale.managedCountDisplay).toBe("2+");
    const tabs = buildInventoryTabItems(kpiWholesale);
    expect(tabs.map((t) => `${t.label} (${t.count})`)).toEqual([
      "全部商品 (3+)",
      "批发商品 (2+)",
      "清仓批次 (1+)",
    ]);

    // Rendered page interaction across all/wholesale/clearance tabs
    const { user, access } = makeMerchantUserAndAccess();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InventoryPage
            liveUserId={user.id}
            merchantId="mer_m06_01"
            merchantState="ACTIVE"
            access={access}
            products={products}
            hasMoreProducts
            onLoadMoreProducts={vi.fn()}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByRole("tab", { name: "全部商品 (3+)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "批发商品 (2+)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "清仓批次 (1+)" })).toBeTruthy();
    expect(screen.getByText("3+")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "批发商品 (2+)" }));
    expect(screen.getByText("2+")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "清仓批次 (1+)" }));
    expect(screen.getByText("1+")).toBeTruthy();
  });
});
