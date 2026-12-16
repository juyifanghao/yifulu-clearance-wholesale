import { QueryClientProvider } from "@tanstack/react-query";
import {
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
  resolveAccessContext,
  resolveMerchantActionPolicy,
} from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { SuppliersPage } from "../src/pages/merchant/SuppliersPage";
import { SupplierDirectoryTab } from "../src/pages/merchant/suppliers/SupplierDirectoryTab";
import { SupplierReconciliationTab } from "../src/pages/merchant/suppliers/SupplierFulfillmentTabs";
import { SupplierMembersDrawer } from "../src/pages/merchant/suppliers/SupplierMembersDrawer";
import { SupplierPortalContentCard } from "../src/pages/supplier/SupplierPortalTables";
import { SupplierShipModal } from "../src/pages/supplier/SupplierShipModal";
import {
  INITIAL_SHIP_MODAL_STATE,
  INITIAL_VIEW_STATE,
} from "../src/pages/supplier/supplierPortalModel";
import type {
  FulfillmentDispatchItem,
  LiveUser,
  Merchant,
  SupplierItem,
  SupplierReconciliationReport,
  SupplierShipmentItem,
} from "../src/types";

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

function makeMerchantFixtures(merchantState: "ACTIVE" | "SUSPENDED" = "ACTIVE") {
  const merchant: Merchant = {
    id: "mer_m07_01",
    name: "测试代发店铺",
    status: merchantState,
    sellerType: "MERCHANT",
    categories: ["五金"],
    createdAt: "2026-12-01T00:00:00Z",
    contactPhone: "13800138000",
  };
  const user: LiveUser = {
    id: "usr_owner_01",
    username: "owner_m07",
    displayName: "店铺负责人",
    phone: "13800138000",
    platformRoles: [],
    merchants: [
      {
        id: merchant.id,
        name: merchant.name,
        owner: true,
        state: merchantState,
        roles: ["OWNER"],
        permissions: [
          "merchant.staff.manage",
          "merchant.order.read",
          "merchant.order.ship",
        ],
      },
    ],
    supplierIds: [],
    permissions: [],
  };
  const access = resolveAccessContext({
    sessionChecking: false,
    workspace: "merchant",
    isLive: true,
    liveUser: user,
    currentMerchant: user.merchants[0],
  });
  return { merchant, user, access };
}

const sampleSupplierWithKey: SupplierItem = {
  id: "sup_m07_01",
  version: 1,
  merchantId: "mer_m07_01",
  name: "宁波精工五金代发工厂".repeat(8),
  contactName: "陈厂长",
  contactPhone: "13900001111",
  state: "ACTIVE",
  memberUserIds: ["usr_op_01", "usr_op_02"],
  apiKeyPrefix: "sk_live_01",
  note: "超长备注测试信息".repeat(12),
};

const sampleSupplierWithoutKey: SupplierItem = {
  ...sampleSupplierWithKey,
  id: "sup_m07_02",
  name: "温州紧固件代发厂",
  apiKeyPrefix: "",
  note: "首签密钥测试",
};

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("M07 Suppliers & Supplier Portal Triage Fixes", () => {
  it("#695: allows stop-loss revoke & member removal for SUSPENDED merchant while keeping expansion locked", async () => {
    const { user, access } = makeMerchantFixtures("SUSPENDED");
    const policy = resolveMerchantActionPolicy(access);
    expect(policy.isMerchantActive).toBe(false);
    expect(policy.canManageSuppliers).toBe(false);
    expect(policy.canRevokeSupplierAccess).toBe(true);

    const noStaffAccess = resolveAccessContext({
      sessionChecking: false,
      workspace: "merchant",
      isLive: true,
      liveUser: {
        ...user,
        merchants: [
          {
            id: "mer_m07_01",
            name: "测试代发店铺",
            owner: false,
            state: "SUSPENDED",
            roles: ["STAFF"],
            permissions: ["merchant.order.read"],
          },
        ],
      },
      currentMerchant: { id: "mer_m07_01", state: "SUSPENDED" },
    });
    const noStaffPolicy = resolveMerchantActionPolicy(noStaffAccess);
    expect(noStaffPolicy.canManageSuppliers).toBe(false);
    expect(noStaffPolicy.canRevokeSupplierAccess).toBe(false);

    const queryClient = createAppQueryClient();
    const onManageMembers = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <SupplierDirectoryTab
            liveUserId={user.id}
            effectiveMerchantId="mer_m07_01"
            suppliers={[sampleSupplierWithKey]}
            canManageSuppliers={policy.canManageSuppliers}
            canRevokeSupplierAccess={policy.canRevokeSupplierAccess}
            onEdit={vi.fn()}
            onManageMembers={onManageMembers}
            onToggleState={vi.fn()}
            onKeyIssued={vi.fn()}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /编\s*辑/ }).disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /轮换密钥/ })
        .disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /停\s*用/ }).disabled,
    ).toBe(true);

    const membersBtn = screen.getByRole<HTMLButtonElement>("button", {
      name: /绑定账号/,
    });
    const revokeBtn = screen.getByRole<HTMLButtonElement>("button", {
      name: /^吊\s*销$/,
    });
    expect(membersBtn.disabled).toBe(false);
    expect(revokeBtn.disabled).toBe(false);

    fireEvent.click(membersBtn);
    expect(onManageMembers).toHaveBeenCalledWith(sampleSupplierWithKey);
  });

  it("#695 & #702: SupplierMembersDrawer enforces remove-only mode when SUSPENDED and maps 404/NOT_FOUND to user-specific error", async () => {
    const { user } = makeMerchantFixtures("SUSPENDED");
    const sentPayloads: Array<Record<string, unknown>> = [];
    let shouldFail404 = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/commands/supplier.setMembers")) {
        sentPayloads.push(
          JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        );
        if (shouldFail404) {
          return Response.json(
            {
              ok: false,
              code: "NOT_FOUND",
              message: "User not found",
            },
            { status: 404 },
          );
        }
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: { id: "sup_m07_01" },
        });
      }
      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    const onNotify = vi.fn();
    const onClose = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <SupplierMembersDrawer
            liveUserId={user.id}
            merchantId="mer_m07_01"
            supplier={sampleSupplierWithKey}
            allowAddMember={false}
            onNotify={onNotify}
            onClose={onClose}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      screen.getByText(
        "当前店铺处于停用态，仅允许移除已绑定代发操作员止损，暂不支持新增绑定。",
      ),
    ).toBeTruthy();

    const input = screen.getByLabelText("添加操作员账号 ID") as HTMLInputElement;
    const addBtn = screen.getByRole<HTMLButtonElement>("button", {
      name: /添加账号/,
    });
    expect(input.disabled).toBe(true);
    expect(addBtn.disabled).toBe(true);

    const dialog = screen.getByRole("dialog");
    const tag1 = within(dialog).getByText("usr_op_01").closest(".ant-tag");
    if (!tag1) throw new Error("Expected tag1 element");
    const closeIcon = tag1.querySelector(".ant-tag-close-icon");
    if (!closeIcon) throw new Error("Expected closeIcon element");
    fireEvent.click(closeIcon);

    await waitFor(() => {
      expect(within(dialog).queryByText("usr_op_01")).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: /保存授权绑定/ }));
    await waitFor(() => {
      expect(sentPayloads).toHaveLength(1);
    });
    expect(sentPayloads[0]).toEqual({
      supplierId: "sup_m07_01",
      memberUserIds: ["usr_op_02"],
    });

    cleanup();
    shouldFail404 = true;

    render(
      <QueryClientProvider client={createAppQueryClient()}>
        <ConsoleThemeProvider surface="merchant">
          <SupplierMembersDrawer
            liveUserId={user.id}
            merchantId="mer_m07_01"
            supplier={sampleSupplierWithKey}
            allowAddMember={true}
            onNotify={vi.fn()}
            onClose={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText("添加操作员账号 ID"), {
      target: { value: "usr_nonexistent" },
    });
    fireEvent.click(screen.getByRole("button", { name: /保存授权绑定/ }));

    expect(
      await screen.findByText("未找到对应的用户账号，请核对账号 ID 后重试"),
    ).toBeTruthy();
  });

  it("#696: filters SupplierReconciliationTab rows via top search box in SuppliersPage", async () => {
    const { user, access } = makeMerchantFixtures("ACTIVE");
    const report: SupplierReconciliationReport = {
      merchantId: "mer_m07_01",
      supplierId: "",
      generatedAt: "2026-12-10T00:00:00Z",
      summary: {
        rowCount: 2,
        pendingAttributionQty: 0,
        pendingUnshippedQty: 0,
        shippableQty: 0,
        orderedQty: 30,
        shippedQty: 30,
        receivedQty: 10,
        estimatedShippedCostCents: 50000,
        estimatedReceivedCostCents: 20000,
        refundedOrderCount: 0,
      },
      rows: [
        {
          dispatchId: "disp_alpha_01",
          merchantId: "mer_m07_01",
          supplierId: "sup_m07_01",
          supplierName: "宁波精工五金厂",
          orderId: "ord_alpha_99",
          scene: "WHOLESALE",
          lineId: "line_1",
          title: "不锈钢内六角螺栓",
          supplierSkuCode: "SKU-BOLT-88",
          pendingAttributionQty: 0,
          pendingUnshippedQty: 0,
          shippableQty: 0,
          orderedQty: 10,
          shippedQty: 10,
          receivedQty: 10,
          refundedQty: 0,
          netShippedQty: 10,
          netReceivedQty: 10,
          unitCostCents: 2000,
          shippedCostCents: 20000,
          receivedCostCents: 20000,
          dispatchState: "SHIPPED",
          orderState: "SHIPPED",
          paymentState: "PAID",
          trackingSummary: "顺丰速运:SF99887766(SUPPLIER_PORTAL)",
        },
        {
          dispatchId: "disp_beta_02",
          merchantId: "mer_m07_01",
          supplierId: "sup_m07_02",
          supplierName: "温州紧固件代发厂",
          orderId: "ord_beta_55",
          scene: "WHOLESALE",
          lineId: "line_2",
          title: "镀锌平垫片",
          supplierSkuCode: "SKU-WASHER-12",
          pendingAttributionQty: 0,
          pendingUnshippedQty: 0,
          shippableQty: 0,
          orderedQty: 20,
          shippedQty: 20,
          receivedQty: 0,
          refundedQty: 0,
          netShippedQty: 20,
          netReceivedQty: 0,
          unitCostCents: 1500,
          shippedCostCents: 30000,
          receivedCostCents: 0,
          dispatchState: "SHIPPED",
          orderState: "SHIPPED",
          paymentState: "PAID",
          trackingSummary: "中通快递:ZTO11223344(SUPPLIER_API)",
        },
      ],
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=suppliers")) {
        return Response.json({
          data: { items: [sampleSupplierWithoutKey], nextCursor: null },
        });
      }
      if (url.includes("view=dispatches")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (url.includes("/api/reports/supplier-reconciliation")) {
        return Response.json({ data: report });
      }
      return Response.json({ data: {} });
    });

    render(
      <QueryClientProvider client={createAppQueryClient()}>
        <ConsoleThemeProvider surface="merchant">
          <SuppliersPage
            liveUserId={user.id}
            merchantId="mer_m07_01"
            merchantState="ACTIVE"
            access={access}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole("tab", { name: /代发对账单/ }));
    expect(await screen.findByText(/不锈钢内六角螺栓/)).toBeTruthy();
    expect(screen.getByText(/镀锌平垫片/)).toBeTruthy();

    const searchInput = screen.getByPlaceholderText(
      "搜索派单号 / 订单号 / 供应商 / 商品 / 货号 / 运单号",
    );
    fireEvent.change(searchInput, { target: { value: "zto11223344" } });

    await waitFor(() => {
      expect(screen.queryByText(/不锈钢内六角螺栓/)).toBeNull();
    });
    expect(screen.getByText(/镀锌平垫片/)).toBeTruthy();

    fireEvent.change(searchInput, { target: { value: "NO_SUCH_ROW" } });
    expect(
      await screen.findByText("未找到匹配“NO_SUCH_ROW”的对账明细"),
    ).toBeTruthy();

    // Direct unit check on SupplierReconciliationTab
    cleanup();
    render(
      <ConsoleThemeProvider surface="merchant">
        <SupplierReconciliationTab report={report} query="sku-bolt-88" />
      </ConsoleThemeProvider>,
    );
    expect(screen.getByText(/不锈钢内六角螺栓/)).toBeTruthy();
    expect(screen.queryByText(/镀锌平垫片/)).toBeNull();
  });

  it("#697 & #701: constrains first column width/truncation and requires Popconfirm only when rotating an existing key", async () => {
    const apiCalls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      apiCalls.push(url);
      if (url.includes("/api-key")) {
        return Response.json({
          data: {
            supplierId: url.includes("sup_m07_01")
              ? "sup_m07_01"
              : "sup_m07_02",
            apiKey: "sk_test_new_9999",
            apiKeyPrefix: "sk_test",
          },
        });
      }
      return Response.json({ data: {} });
    });

    const onKeyIssued = vi.fn();
    render(
      <QueryClientProvider client={createAppQueryClient()}>
        <ConsoleThemeProvider surface="merchant">
          <SupplierDirectoryTab
            liveUserId="usr_owner_01"
            effectiveMerchantId="mer_m07_01"
            suppliers={[sampleSupplierWithKey, sampleSupplierWithoutKey]}
            canManageSuppliers={true}
            canRevokeSupplierAccess={true}
            onEdit={vi.fn()}
            onManageMembers={vi.fn()}
            onToggleState={vi.fn()}
            onKeyIssued={onKeyIssued}
            onNotify={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // #697: truncated name & note with title tooltips inside max-w-xs wrapper
    const nameEl = screen.getByTitle(sampleSupplierWithKey.name);
    expect(nameEl.className).toContain("truncate");
    expect(nameEl.closest(".max-w-xs")).toBeTruthy();
    const noteEl = screen.getByTitle(sampleSupplierWithKey.note ?? "");
    expect(noteEl.className).toContain("truncate");

    // #701: Rotating an existing key requires Popconfirm confirmation
    const rotateBtn = screen.getByRole("button", { name: /轮换密钥/ });
    fireEvent.click(rotateBtn);
    expect(
      apiCalls.filter((u) => u.includes("sup_m07_01/api-key")),
    ).toHaveLength(0);
    expect(await screen.findByText("确认轮换打单接口密钥？")).toBeTruthy();
    expect(
      screen.getByText(
        "轮换后原密钥将立即失效，已接入的外部 ERP/打单系统需同步更新新密钥。",
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "确认轮换" }));
    await waitFor(() => {
      expect(
        apiCalls.filter((u) => u.includes("sup_m07_01/api-key")),
      ).toHaveLength(1);
    });

    // Issuing first key calls immediately without Popconfirm
    const issueBtn = screen.getByRole("button", { name: /签发密钥/ });
    fireEvent.click(issueBtn);
    await waitFor(() => {
      expect(
        apiCalls.filter((u) => u.includes("sup_m07_02/api-key")),
      ).toHaveLength(1);
    });
  });

  it("#700: translates tracking state in SupplierPortalTables drawer and renders SIMULATOR sandbox Alert", () => {
    const shipment: SupplierShipmentItem = {
      id: "shp_m07_01",
      version: 1,
      orderId: "ord_m07_01",
      merchantId: "mer_m07_01",
      supplierId: "sup_m07_01",
      carrier: "顺丰速运",
      trackingNo: "SF1234567890",
      quantities: { line_1: 5 },
      received: {},
    };

    render(
      <ConsoleThemeProvider surface="merchant">
        <SupplierPortalContentCard
          view={{ ...INITIAL_VIEW_STATE, tab: "shipments" }}
          loading={false}
          loadingMoreDispatches={false}
          loadingMoreShipments={false}
          loadError={null}
          dispatches={[]}
          filteredDispatches={[]}
          shipments={[shipment]}
          filteredShipments={[shipment]}
          hasMoreDispatches={false}
          hasMoreShipments={false}
          trackingTarget={shipment}
          trackingData={{
            carrierCode: "SF",
            trackingNo: "SF1234567890",
            provider: "SIMULATOR",
            state: "OUT_FOR_DELIVERY",
            fetchedAt: "2026-12-10T08:00:00Z",
            events: [
              {
                time: "2026-12-10T08:00:00Z",
                status: "OUT_FOR_DELIVERY",
                location: "杭州市滨江区",
                description: "快件正在派送中",
              },
            ],
          }}
          trackingLoading={false}
          trackingError=""
          onPatchView={vi.fn()}
          onRetry={vi.fn()}
          onCopyAddress={vi.fn()}
          onOpenShipModal={vi.fn()}
          onOpenCorrectModal={vi.fn()}
          onOpenTrackingDrawer={vi.fn()}
          onCloseTrackingDrawer={vi.fn()}
          onLoadMoreDispatches={vi.fn()}
          onLoadMoreShipments={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(
      screen.getByText("模拟物流沙箱轨迹（SIMULATOR）· 非真实快递数据"),
    ).toBeTruthy();
    expect(screen.getByText("派送中")).toBeTruthy();
    expect(screen.queryByText("OUT_FOR_DELIVERY")).toBeNull();
  });

  it("#725: applies explicit inline width style on Input suffix='件' in SupplierShipModal", () => {
    const dispatch: FulfillmentDispatchItem = {
      id: "disp_m07_01",
      version: 1,
      orderId: "ord_m07_01",
      merchantId: "mer_m07_01",
      supplierId: "sup_m07_01",
      state: "PENDING",
      receiver: "李采购",
      phone: "13800138000",
      address: "浙江省杭州市滨江区",
      lines: [
        {
          lineId: "line_1",
          title: "超长名称工业紧固件高强度不锈钢内六角螺栓组",
          supplierSkuCode: "SKU-M8-100",
          quantity: 10,
        },
      ],
      shippableQty: { line_1: 10 },
      pendingAttributionQty: { line_1: 0 },
      pendingUnshippedQty: { line_1: 0 },
    };

    render(
      <ConsoleThemeProvider surface="merchant">
        <SupplierShipModal
          shipState={{
            ...INITIAL_SHIP_MODAL_STATE,
            item: dispatch,
            splitLines: true,
            lineQtys: { line_1: "10" },
          }}
          shipDirty={false}
          busy={false}
          waybillBusy={false}
          modalError=""
          copiedId={null}
          health={null}
          onPatch={vi.fn()}
          onToggleSplitLines={vi.fn()}
          onLineQtyChange={vi.fn()}
          onCopyAddress={vi.fn()}
          onIssueWaybill={vi.fn()}
          onRequestClose={vi.fn()}
          onDiscardClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    const qtyInput = screen.getByLabelText(
      "超长名称工业紧固件高强度不锈钢内六角螺栓组发货数量",
    );
    const affixWrapper = qtyInput.closest(".ant-input-affix-wrapper") as HTMLElement | null;
    if (!affixWrapper) throw new Error("Expected affixWrapper element");
    expect(affixWrapper.style.width).toBe("112px");
    expect(affixWrapper.className).toContain("shrink-0");
  });
});
