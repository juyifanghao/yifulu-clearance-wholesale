// @vitest-environment happy-dom

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { ReactElement } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { resolveAccessContext } from "../src/domain/accessControl";
import { resolveDashboardOrderVisualProduct } from "../src/domain/merchantStockAlert";
import { resolveWorkspaceIdentity } from "../src/app/AppWorkspaceHelpers";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { SettingsPage } from "../src/pages/management/SettingsPage";
import { buildOrderThumbProduct } from "../src/pages/management/orders/ordersPageModel";
import { AccountInfoPanel } from "../src/pages/management/settings/AccountInfoPanel";
import { filterFinanceViews } from "../src/pages/finance/financePageModel";
import { ReconciliationSection } from "../src/pages/finance/ReconciliationSection";
import { ReconcileStatementModal } from "../src/pages/finance/reconciliation/ReconcileStatementModal";
import {
  buildPrefillReconcileRows,
  validateReconcileSubmission,
} from "../src/pages/finance/reconciliation/reconcileStatementModel";
import { quoteVisualProduct } from "../src/pages/merchant/inquiries/inquiryHelpers";
import { orderVisualProduct } from "../src/pages/merchant/shipping/shippingHelpers";
import { buildPreviewProduct } from "../src/pages/products/editor/productEditorModel";
import { AfterSalesOpenModal } from "../src/pages/storefront/AfterSalesOpenModal";
import {
  buildPartialAssetReturnOpenPayload,
  extractClearanceTakeAllContext,
  validatePartialAssetReturnClaims,
} from "../src/pages/storefront/aftersales/afterSalesOpenModel";
import { BuyerOrderCard } from "../src/pages/storefront/buyer-center/BuyerOrderCard";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type { BuyerOrder } from "../src/pages/storefront/storefrontTypes";
import { api } from "../src/services/api";
import { buyerClient } from "../src/services/buyerClient";
import { httpClient } from "../src/services/httpClient";
import type {
  LiveUser,
  Order,
  PlatformPaymentItem,
  PlatformReconciliationItem,
  PlatformRefundItem,
  Quote,
} from "../src/types";

const require = createRequire(import.meta.url);
const adminWebRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(adminWebRoot, "../..");
const mpRoot = path.resolve(adminWebRoot, "../mini-program");

function renderWithQuery(ui: ReactElement) {
  const queryClient = createAppQueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <ConsoleThemeProvider surface="platform">{ui}</ConsoleThemeProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function buildTakeAllClearanceOrder(overrides?: Partial<BuyerOrder>): BuyerOrder {
  const snapshot = JSON.stringify({
    saleMode: "TAKE_ALL",
    assets: [
      { assetRef: "CHAIR-A", name: "人体工学办公椅", quantity: 100, unit: "把" },
      { assetRef: "DESK-B", name: "钢木主管桌", quantity: 20, unit: "张" },
    ],
    disclosure: { condition: "GOOD", defects: "局部轻微运输划痕" },
  });
  return {
    id: "ord_cl_takeall_001",
    version: 3,
    ownerId: "u_buyer_1",
    merchantId: "m_clearance_1",
    scene: "CLEARANCE",
    state: "ACTIVE",
    paymentState: "PAID",
    goodsCents: 1_200_000,
    freightCents: 0,
    totalCents: 1_200_000,
    createdAt: "2026-12-15T08:00:00Z",
    lines: [
      {
        lineId: "ln_cl_1",
        listingId: "lot_cl_1",
        stockId: "stk_cl_1",
        title: "杭州总部清仓办公家具整批",
        quantity: 1,
        goodsCents: 1_200_000,
        disclosureSnapshot: snapshot,
      },
    ],
    shipped: { ln_cl_1: 1 },
    received: { ln_cl_1: 1 },
    refundBudget: {
      heldQty: {},
      paidQty: {},
      heldCents: {},
      paidCents: {},
      freightHeld: 0,
      freightPaid: 0,
    },
    delivery: {
      method: "SHIP",
      receiver: "张经理",
      phone: "13800138000",
      address: "杭州市余杭区文一西路 998 号",
    },
    ...overrides,
  };
}

describe("Track P1-D: Web tech debt cleanup & PARTIAL_ASSET_RETURN buyer initiation", () => {
  it("mounts PiiEncryptionPanel in SettingsPage for platform ADMIN and triggers re-encryption", async () => {
    const adminUser: LiveUser = {
      id: "u_admin_1",
      login: "market_admin",
      displayName: "系统管理员",
      platformRoles: ["ADMIN"],
      permissions: ["platform.audit.read", "platform.role.manage"],
      merchants: [],
    };
    const access = resolveAccessContext({
      workspace: "platform",
      liveUser: adminUser,
    });
    const onNotify = vi.fn();

    vi.spyOn(api, "health").mockResolvedValue({
      status: "ok",
      liveMode: true,
      wechatPayments: true,
      wechatPaySimulator: false,
      bankTransfer: true,
      wechatShippingUpload: false,
      logisticsTrackingConfigured: false,
      waybillConfigured: false,
    });
    vi.spyOn(httpClient, "queryPage").mockResolvedValue({
      items: [],
      nextCursor: null,
    });
    const requestSpy = vi
      .spyOn(httpClient, "request")
      .mockImplementation(async (endpoint) => {
        if (endpoint === "/api/admin/pii-encryption-status") {
          return {
            sensitiveTypeCount: 3,
            unencryptedCount: 4,
            staleKeyCount: 2,
            activeKeyId: "k2",
            allowPlaintextRead: true,
            fullyEncrypted: false,
          };
        }
        if (endpoint === "/api/admin/reencrypt-pii") {
          return {
            reencrypted: 6,
            activeKeyId: "k2",
            batchLimit: 200,
            remainingUnencrypted: 0,
            remainingStaleKey: 0,
          };
        }
        throw new Error(`Unexpected endpoint: ${endpoint}`);
      });

    renderWithQuery(
      <SettingsPage
        isPlatform
        liveUser={adminUser}
        access={access}
        onNotify={onNotify}
      />,
    );

    expect(
      await screen.findByText("敏感数据信封加密与密钥轮换 (AES-256-GCM)"),
    ).toBeTruthy();
    expect(await screen.findByText("k2")).toBeTruthy();
    expect(screen.getByText("4 条")).toBeTruthy();
    expect(screen.getByText("2 条")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /执行在线重加密轮换/ }));
    await waitFor(() => {
      expect(requestSpy).toHaveBeenCalledWith(
        "/api/admin/reencrypt-pii",
        { method: "POST", body: JSON.stringify({ batchLimit: 200 }) },
        { surface: "platform" },
      );
      expect(onNotify).toHaveBeenCalledWith(
        expect.stringContaining("已按密钥 k2 重加密 6 条记录"),
        "success",
      );
    });
  });

  it("hides PiiEncryptionPanel and skips PII status query for non-admin platform staff", async () => {
    const reviewerUser: LiveUser = {
      id: "u_rev_1",
      login: "platform_reviewer",
      displayName: "审核专员",
      platformRoles: ["REVIEWER"],
      permissions: ["platform.clearance.review"],
      merchants: [],
    };
    const access = resolveAccessContext({
      workspace: "platform",
      liveUser: reviewerUser,
    });

    vi.spyOn(api, "health").mockResolvedValue({
      status: "ok",
      liveMode: true,
      wechatPayments: true,
      wechatPaySimulator: false,
      bankTransfer: true,
      wechatShippingUpload: false,
      logisticsTrackingConfigured: false,
      waybillConfigured: false,
    });
    const requestSpy = vi.spyOn(httpClient, "request");

    renderWithQuery(
      <SettingsPage isPlatform liveUser={reviewerUser} access={access} />,
    );

    await waitFor(() => {
      expect(screen.getByText("platform_reviewer")).toBeTruthy();
    });
    expect(
      screen.queryByText("敏感数据信封加密与密钥轮换 (AES-256-GCM)"),
    ).toBeNull();
    expect(requestSpy).not.toHaveBeenCalledWith(
      "/api/admin/pii-encryption-status",
      expect.anything(),
      expect.anything(),
    );
  });

  it("renders truthful production copy in AccountInfoPanel in liveMode or authenticated sessions, preserving demo copy only when !liveMode && !session", () => {
    const { rerender } = render(
      <ConsoleThemeProvider surface="platform">
        <AccountInfoPanel
          isPlatform
          liveUser={null}
          liveMode
          displayShopName="易富路双板块交易平台"
          activeRoles={[]}
          activePermissions={[]}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.getByText("当前已登录账号")).toBeTruthy();
    expect(
      screen.getByText("当前工作空间操作受平台角色与商家作用域权限控制。"),
    ).toBeTruthy();
    expect(screen.queryByText("当前演示会话")).toBeNull();
    expect(
      screen.queryByText("演示模式默认开放当前工作空间可见操作。"),
    ).toBeNull();

    // Authenticated user even with liveMode=false never falls back to demo copy
    rerender(
      <ConsoleThemeProvider surface="platform">
        <AccountInfoPanel
          isPlatform
          liveUser={{
            id: "u_staff",
            login: "",
            displayName: "运营",
            platformRoles: ["SUPPORT"],
            permissions: [],
            merchants: [],
          }}
          liveMode={false}
          displayShopName="易富路双板块交易平台"
          activeRoles={["客服"]}
          activePermissions={[]}
        />
      </ConsoleThemeProvider>,
    );
    expect(screen.getByText("当前已登录账号")).toBeTruthy();
    expect(
      screen.getByText("当前工作空间操作受平台角色与商家作用域权限控制。"),
    ).toBeTruthy();
    expect(screen.queryByText("当前演示会话")).toBeNull();

    // Only explicit !liveMode && !session preserves demo wording
    rerender(
      <ConsoleThemeProvider surface="platform">
        <AccountInfoPanel
          isPlatform
          liveUser={null}
          liveMode={false}
          displayShopName="易富路双板块交易平台"
          activeRoles={[]}
          activePermissions={[]}
        />
      </ConsoleThemeProvider>,
    );
    expect(screen.getByText("当前演示会话")).toBeTruthy();
    expect(
      screen.getByText("演示模式默认开放当前工作空间可见操作。"),
    ).toBeTruthy();
  });

  it("lazy-loads OrderProcurementDocumentModal in BuyerOrderCard without static antd import", async () => {
    const source = fs.readFileSync(
      path.join(
        adminWebRoot,
        "src/pages/storefront/buyer-center/BuyerOrderCard.tsx",
      ),
      "utf8",
    );
    expect(source).not.toMatch(/from\s+["']antd["']/);
    expect(source).not.toMatch(
      /import\s+\{[^}]*OrderProcurementDocumentModal[^}]*\}\s+from/,
    );
    expect(source).toContain("lazy(");
    expect(source).toContain("Suspense");

    const docRequestSpy = vi.spyOn(httpClient, "request").mockResolvedValue({
      documentNo: "DOC-LAZY-001",
      antiCounterfeitSha256: "a".repeat(64),
      orderId: "ord_cl_takeall_001",
      scene: "CLEARANCE",
      orderState: "ACTIVE",
      paymentState: "PAID",
      sellerType: "SELF_OPERATED",
      sellerLegalName: "易富路自营供应链有限公司",
      shopName: "易富路官方清仓仓",
      buyerId: "u_buyer_1",
      payeeRefSummary: "对公专户 8888",
      deliveryMethod: "SHIP",
      fulfillmentModesSummary: "COMPANY_WAREHOUSE",
      taxPromiseSummary: "支持普票/专票",
      generatedAt: "2026-12-15T09:00:00Z",
      orderCreatedAt: "2026-12-15T08:00:00Z",
      goodsCents: 1_200_000,
      freightCents: 0,
      totalCents: 1_200_000,
      refundedCents: 0,
      netPaidCents: 1_200_000,
      lines: [],
    });

    const order = buildTakeAllClearanceOrder();
    renderWithQuery(
      <BuyerOrderCard
        order={order}
        orderPayment={undefined}
        latestVoucher={undefined}
        shop={undefined}
        orderShipments={[]}
        existingInv={undefined}
        highlighted={false}
        pickupCodes={{}}
        quoteNowMs={Date.now()}
        actionBusyId=""
        onOpenShop={vi.fn()}
        onOpenProductById={vi.fn()}
        onCopyText={vi.fn()}
        onPickupCodeLoaded={vi.fn()}
        onPickupCodeError={vi.fn()}
        onOpenTracking={vi.fn()}
        onConfirmReceive={vi.fn()}
        onReorder={vi.fn()}
        onCancelOrder={vi.fn()}
        onPayOrder={vi.fn()}
        onOpenInvoiceModal={vi.fn()}
        onOpenAfterSales={vi.fn()}
      />,
    );

    // Before clicking 采购确认单, modal is NOT mounted and document API is NOT called
    expect(docRequestSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /采购确认单/ }));
    await waitFor(() => {
      expect(docRequestSpy).toHaveBeenCalledWith(
        "/api/orders/ord_cl_takeall_001/document",
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
        { surface: "buyer" },
      );
      expect(screen.getByText(/DOC-LAZY-001/)).toBeTruthy();
    });
  });

  it("removes hardcoded m-001 fallback across all 12 cleaned merchant source files", () => {
    const cleanedFiles = [
      "src/app/MerchantWorkspaceContent.tsx",
      "src/pages/merchant/OffersPage.tsx",
      "src/pages/merchant/ClearanceLotsPage.tsx",
      "src/pages/merchant/StoreSettingsPage.tsx",
      "src/pages/merchant/SuppliersPage.tsx",
      "src/pages/merchant/MerchantAfterSalesPage.tsx",
      "src/pages/management/orders/ordersPageModel.ts",
      "src/pages/products/editor/productEditorModel.ts",
      "src/app/AppWorkspaceHelpers.ts",
      "src/domain/merchantStockAlert.ts",
      "src/pages/merchant/inquiries/inquiryHelpers.ts",
      "src/pages/merchant/shipping/shippingHelpers.ts",
    ];
    for (const rel of cleanedFiles) {
      const text = fs.readFileSync(path.join(adminWebRoot, rel), "utf8");
      expect(text, `Hardcoded m-001 found in ${rel}`).not.toContain("m-001");
    }

    const preview = buildPreviewProduct("wholesale", {
      title: "测试商品",
      category: "GENERAL",
      price: "18.50",
      stock: "20",
    });
    expect(preview.merchantId).toBe("");

    const thumbOrder: Order = {
      id: "ord_no_mer",
      merchant: "测试商家",
      buyer: "买家A",
      item: "测试商品",
      mode: "wholesale",
      amount: 100,
      status: "待发货",
      createdAt: "2026-12-15 10:00",
    };
    const thumbProduct = buildOrderThumbProduct({
      order: thumbOrder,
      products: [],
      lazyMediaUrls: {},
      getCachedOrderMediaUrl: () => undefined,
    });
    expect(thumbProduct.merchantId).toBe("");

    expect(
      resolveWorkspaceIdentity({
        isPlatform: false,
        liveUser: null,
        currentMerchant: undefined,
        shopInfo: null,
      }).merchantId,
    ).toBe("");
    expect(resolveDashboardOrderVisualProduct(thumbOrder, []).merchantId).toBe(
      "",
    );
    expect(orderVisualProduct(thumbOrder, []).merchantId).toBe("");
    const sampleQuote: Quote = {
      id: "q_no_mer",
      lotId: "lot_1",
      buyer: "买家A",
      product: "办公椅",
      quantity: 10,
      target: 500,
      status: "待回复",
      expiresAt: "2026-12-20T00:00:00Z",
    };
    expect(quoteVisualProduct(sampleQuote, []).merchantId).toBe("");
  });

  it("supports platform-level reconciliation (merchantId: '') display, search, cross-merchant prefill, and submission", async () => {
    const platformRecon: PlatformReconciliationItem = {
      id: "recon_platform_001",
      version: 1,
      ownerId: "u_admin_1",
      merchantId: "",
      createdAt: "2026-12-16T02:00:00Z",
      sourceReference: "WX-PLATFORM-20261216",
      mismatches: [],
      comparedRows: 2,
      comparedPayments: 2,
      comparedRefunds: 0,
    };
    const merchantNames = new Map([["m_a", "宏达仓"], ["m_b", "源头厂"]]);

    const filtered = filterFinanceViews({
      payments: [],
      refunds: [],
      reconciliations: [platformRecon],
      invoices: [],
      wechatShippings: [],
      paymentById: new Map(),
      merchantNames,
      query: "平台级汇总",
      channelFilter: "全部渠道",
    });
    expect(filtered.visibleReconciliations).toHaveLength(1);

    renderWithQuery(
      <ReconciliationSection
        reconciliations={[platformRecon]}
        merchantNames={merchantNames}
        canReconcile
      />,
    );
    expect(screen.getByText("平台级汇总（跨商家）")).toBeTruthy();
    expect(screen.queryByText("未知商家")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "查看明细" }));
    expect(await screen.findByText(/渠道对账核对报告/)).toBeTruthy();
    expect(
      screen.getAllByText(/平台级汇总（跨商家）/).length,
    ).toBeGreaterThanOrEqual(2);

    const payments: PlatformPaymentItem[] = [
      {
        id: "pay_a",
        version: 1,
        ownerId: "u1",
        merchantId: "m_a",
        orderId: "ord_a",
        channel: "WECHAT",
        payeeRef: "wx_a",
        amountCents: 12000,
        state: "SUCCEEDED",
        providerTradeNo: "TX_A_001",
        paidAt: "2026-12-16T01:00:00Z",
        refundedCents: 0,
      },
      {
        id: "pay_b",
        version: 1,
        ownerId: "u2",
        merchantId: "m_b",
        orderId: "ord_b",
        channel: "WECHAT",
        payeeRef: "wx_b",
        amountCents: 25000,
        state: "SUCCEEDED",
        providerTradeNo: "TX_B_002",
        paidAt: "2026-12-16T01:30:00Z",
        refundedCents: 0,
      },
    ];
    const refunds: PlatformRefundItem[] = [];

    const prefillResult = buildPrefillReconcileRows(
      {
        merchantId: "",
        sourceRef: "WX-ALL-20261216",
        channel: "",
        payeeRef: "",
        periodStart: "",
        periodEnd: "",
      },
      payments,
      refunds,
    );
    expect(prefillResult.kind).toBe("ok");
    if (prefillResult.kind === "ok") {
      expect(prefillResult.rows.map((r) => r.providerTradeNo)).toEqual([
        "TX_A_001",
        "TX_B_002",
      ]);
      const validated = validateReconcileSubmission(
        {
          merchantId: "",
          sourceRef: "WX-ALL-20261216",
          channel: "",
          payeeRef: "",
          periodStart: "",
          periodEnd: "",
        },
        prefillResult.rows,
      );
      expect(validated.ok).toBe(true);
      if (validated.ok) {
        expect(validated.payload.merchantId).toBe("");
        expect(validated.payload.rows).toHaveLength(2);
      }
    }

    const commandSpy = vi
      .spyOn(httpClient, "command")
      .mockResolvedValue(platformRecon);
    const onCompleted = vi.fn();
    renderWithQuery(
      <ReconcileStatementModal
        userId="u_admin_1"
        knownMerchantIds={[]}
        merchantNames={merchantNames}
        payments={payments}
        refunds={refunds}
        onClose={vi.fn()}
        onCompleted={onCompleted}
        onNotify={vi.fn()}
      />,
    );

    expect(
      (await screen.findAllByText("平台级汇总（跨商家）")).length,
    ).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole("button", { name: "一键导入已入账流水" }));
    fireEvent.click(screen.getByRole("button", { name: "提交对账核对" }));

    await waitFor(() => {
      expect(commandSpy).toHaveBeenCalledWith(
        "finance.reconcile",
        expect.objectContaining({
          merchantId: "",
          rows: expect.arrayContaining([
            expect.objectContaining({ providerTradeNo: "TX_A_001" }),
            expect.objectContaining({ providerTradeNo: "TX_B_002" }),
          ]),
        }),
        expect.anything(),
      );
    });
  });

  it("validates and builds exact PC PARTIAL_ASSET_RETURN payload matching DamagedAssetClaimDTO", () => {
    const order = buildTakeAllClearanceOrder();
    const ctx = extractClearanceTakeAllContext(order);
    expect(ctx.isTakeAllClearance).toBe(true);
    expect(ctx.canPartialAssetReturn).toBe(true);
    expect(ctx.assets).toHaveLength(2);

    // Reject empty claims
    const emptyRes = validatePartialAssetReturnClaims(order, [], "部分椅子破损");
    expect(emptyRes.ok).toBe(false);

    // Reject unknown assetRef
    const unknownRes = validatePartialAssetReturnClaims(
      order,
      [
        {
          id: "c1",
          lineId: "ln_cl_1",
          assetRef: "NON-EXISTENT-999",
          damagedQty: "2",
          issueNote: "",
          amountYuan: "100",
        },
      ],
      "部分椅子破损",
    );
    expect(unknownRes.ok).toBe(false);

    // Reject cumulative qty exceeding lot asset quantity (60 + 50 > 100)
    const overQtyRes = validatePartialAssetReturnClaims(
      order,
      [
        {
          id: "c1",
          lineId: "ln_cl_1",
          assetRef: "CHAIR-A",
          damagedQty: "60",
          issueNote: "",
          amountYuan: "100",
        },
        {
          id: "c2",
          lineId: "ln_cl_1",
          assetRef: "CHAIR-A",
          damagedQty: "50",
          issueNote: "",
          amountYuan: "100",
        },
      ],
      "部分椅子破损",
    );
    expect(overQtyRes.ok).toBe(false);

    // Reject zero/negative or over-cap amount
    const zeroAmtRes = validatePartialAssetReturnClaims(
      order,
      [
        {
          id: "c1",
          lineId: "ln_cl_1",
          assetRef: "CHAIR-A",
          damagedQty: "5",
          issueNote: "",
          amountYuan: "0",
        },
      ],
      "部分椅子破损",
    );
    expect(zeroAmtRes.ok).toBe(false);

    const overCapRes = validatePartialAssetReturnClaims(
      order,
      [
        {
          id: "c1",
          lineId: "ln_cl_1",
          assetRef: "CHAIR-A",
          damagedQty: "5",
          issueNote: "",
          amountYuan: "12000.01",
        },
      ],
      "部分椅子破损",
    );
    expect(overCapRes.ok).toBe(false);

    // Valid multi-asset submission produces exact DamagedAssetClaimDTO fields
    const built = buildPartialAssetReturnOpenPayload({
      order,
      claims: [
        {
          id: "c1",
          lineId: "ln_cl_1",
          assetRef: "CHAIR-A",
          damagedQty: "5",
          issueNote: "扶手断裂",
          amountYuan: "600",
        },
        {
          id: "c2",
          lineId: "ln_cl_1",
          assetRef: "DESK-B",
          damagedQty: "1",
          issueNote: "桌面压损",
          amountYuan: "450.50",
        },
      ],
      reason: "退回损坏子资产并按明细索赔",
      evidenceIds: ["ev_img_1"],
    });
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.payload).toEqual({
        orderId: "ord_cl_takeall_001",
        type: "RETURN_REFUND",
        resolutionMode: "PARTIAL_ASSET_RETURN",
        requestedLineAmountsCents: { ln_cl_1: 105_050 },
        assetClaims: [
          { assetRef: "CHAIR-A", damagedQty: 5, agreedAmountCents: 60_000 },
          { assetRef: "DESK-B", damagedQty: 1, agreedAmountCents: 45_050 },
        ],
        includeFreight: false,
        reason:
          "退回损坏子资产并按明细索赔\n【受损子资产说明】CHAIR-A: 扶手断裂；DESK-B: 桌面压损",
        evidenceIds: ["ev_img_1"],
      });
      for (const claim of built.payload.assetClaims ?? []) {
        expect(Object.keys(claim).sort()).toEqual([
          "agreedAmountCents",
          "assetRef",
          "damagedQty",
        ]);
      }
    }
  });

  it("allows PC buyers to add/edit PARTIAL_ASSET_RETURN claims in AfterSalesOpenModal and submit even when pools fail", async () => {
    vi.spyOn(buyerClient, "loadAfterSalesPools").mockRejectedValue({
      status: 500,
      code: "INTERNAL_ERROR",
      message: "pools unavailable",
    });
    vi.spyOn(storefrontApi, "uploadBuyerEvidence").mockResolvedValue({
      id: "ev_pc_par_1",
    } as never);
    const openSpy = vi
      .spyOn(storefrontApi, "openAfterSales")
      .mockResolvedValue({ id: "as_pc_par_1" } as never);
    const onClose = vi.fn();
    const onSubmitted = vi.fn().mockResolvedValue(undefined);
    const onNotify = vi.fn();

    renderWithQuery(
      <AfterSalesOpenModal
        userId="u_buyer_1"
        order={buildTakeAllClearanceOrder()}
        shipments={[]}
        onClose={onClose}
        onSubmitted={onSubmitted}
        onNotify={onNotify}
      />,
    );

    const partialRadio = await screen.findByRole("radio", {
      name: /部分子资产退赔/,
    });
    fireEvent.click(partialRadio);

    // Fill first claim (CHAIR-A)
    fireEvent.change(screen.getByLabelText("第 1 条受损数量"), {
      target: { value: "5" },
    });
    fireEvent.change(screen.getByLabelText("第 1 条申请赔付（元）"), {
      target: { value: "600" },
    });
    fireEvent.change(screen.getByLabelText("第 1 条受损说明"), {
      target: { value: "5把椅子靠背开裂" },
    });

    // Add second claim (DESK-B)
    fireEvent.click(screen.getByRole("button", { name: "+ 添加受损子资产" }));
    fireEvent.change(screen.getByLabelText("第 2 条受损子资产"), {
      target: { value: "DESK-B" },
    });
    fireEvent.change(screen.getByLabelText("第 2 条受损数量"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText("第 2 条申请赔付（元）"), {
      target: { value: "300" },
    });

    fireEvent.change(
      screen.getByPlaceholderText(/请说明商品问题或退款协商情况/),
      { target: { value: "整批签收验货发现部分办公椅与主管桌受损" } },
    );
    const fileInput = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [new File(["img"], "chair-crack.jpg", { type: "image/jpeg" })],
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith({
        orderId: "ord_cl_takeall_001",
        type: "RETURN_REFUND",
        resolutionMode: "PARTIAL_ASSET_RETURN",
        requestedLineAmountsCents: { ln_cl_1: 90_000 },
        assetClaims: [
          { assetRef: "CHAIR-A", damagedQty: 5, agreedAmountCents: 60_000 },
          { assetRef: "DESK-B", damagedQty: 2, agreedAmountCents: 30_000 },
        ],
        includeFreight: false,
        reason:
          "整批签收验货发现部分办公椅与主管桌受损\n【受损子资产说明】CHAIR-A: 5把椅子靠背开裂",
        evidenceIds: ["ev_pc_par_1"],
      });
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("builds and validates Mini-Program PARTIAL_ASSET_RETURN payload and keeps WXML free of inline styles", () => {
    const afterSalesView = require(path.join(mpRoot, "utils/afterSalesView.js"));
    const wxml = fs.readFileSync(
      path.join(mpRoot, "pages/aftersales/index.wxml"),
      "utf8",
    );
    expect(wxml).not.toMatch(/\bstyle\s*=/);
    expect(wxml).toContain("PARTIAL_ASSET_RETURN");
    expect(wxml).toContain("部分子资产退赔");

    const order = buildTakeAllClearanceOrder();
    const formState = afterSalesView.buildOrderAfterSalesFormState(
      order,
      [],
      null,
      "REFUND_ONLY",
      false,
    );
    expect(formState.isTakeAllClearance).toBe(true);
    expect(formState.canPartialAssetReturn).toBe(true);
    expect(formState.clearanceAssets).toHaveLength(2);
    expect(formState.assetClaims).toHaveLength(1);

    // Reject empty claims
    expect(
      afterSalesView.validateAndBuildOpenPayload({
        orderId: order.id,
        order,
        resolutionMode: "PARTIAL_ASSET_RETURN",
        assetClaims: [],
        reason: "受损",
        evidenceIds: ["ev_mp_1"],
      }).ok,
    ).toBe(false);

    // Reject invalid unknown assetRef
    expect(
      afterSalesView.validateAndBuildOpenPayload({
        orderId: order.id,
        order,
        resolutionMode: "PARTIAL_ASSET_RETURN",
        assetClaims: [
          {
            assetRef: "UNKNOWN-ASSET",
            damagedQty: "1",
            amountYuan: "100",
          },
        ],
        reason: "受损",
        evidenceIds: ["ev_mp_1"],
      }).ok,
    ).toBe(false);

    // Reject amount exceeding remaining refundable cap
    expect(
      afterSalesView.validateAndBuildOpenPayload({
        orderId: order.id,
        order,
        resolutionMode: "PARTIAL_ASSET_RETURN",
        assetClaims: [
          {
            assetRef: "CHAIR-A",
            damagedQty: "5",
            amountYuan: "99999",
          },
        ],
        reason: "受损",
        evidenceIds: ["ev_mp_1"],
      }).ok,
    ).toBe(false);

    // Reject non-clearance order
    const wholesaleOrder = buildTakeAllClearanceOrder({ scene: "WHOLESALE" });
    expect(
      afterSalesView.validateAndBuildOpenPayload({
        orderId: wholesaleOrder.id,
        order: wholesaleOrder,
        resolutionMode: "PARTIAL_ASSET_RETURN",
        assetClaims: [
          {
            assetRef: "CHAIR-A",
            damagedQty: "1",
            amountYuan: "100",
          },
        ],
        reason: "受损",
        evidenceIds: ["ev_mp_1"],
      }).ok,
    ).toBe(false);

    // Valid Mini-Program PARTIAL_ASSET_RETURN payload matches DamagedAssetClaimDTO
    const built = afterSalesView.validateAndBuildOpenPayload({
      orderId: order.id,
      order,
      resolutionMode: "PARTIAL_ASSET_RETURN",
      assetClaims: [
        {
          id: "claim_1",
          lineId: "ln_cl_1",
          assetRef: "CHAIR-A",
          damagedQty: "5",
          issueNote: "扶手断裂",
          amountYuan: "600",
        },
        {
          id: "claim_2",
          lineId: "ln_cl_1",
          assetRef: "DESK-B",
          damagedQty: "1",
          issueNote: "",
          amountYuan: "200.25",
        },
      ],
      reason: "签收发现部分办公家具破损",
      evidenceIds: ["ev_mp_1"],
    });
    expect(built).toEqual({
      ok: true,
      payload: {
        orderId: "ord_cl_takeall_001",
        type: "RETURN_REFUND",
        resolutionMode: "PARTIAL_ASSET_RETURN",
        requestedLineAmountsCents: { ln_cl_1: 80_025 },
        assetClaims: [
          { assetRef: "CHAIR-A", damagedQty: 5, agreedAmountCents: 60_000 },
          { assetRef: "DESK-B", damagedQty: 1, agreedAmountCents: 20_025 },
        ],
        includeFreight: false,
        reason: "签收发现部分办公家具破损\n【受损子资产说明】CHAIR-A: 扶手断裂",
        evidenceIds: ["ev_mp_1"],
      },
    });
    for (const claim of built.payload.assetClaims) {
      expect(Object.keys(claim).sort()).toEqual([
        "agreedAmountCents",
        "assetRef",
        "damagedQty",
      ]);
    }
  });

  it("updates all 4 key docs to reflect PR #723 (fix/p0-launch-blockers) merged into main (c66d1ed0)", () => {
    const docs = [
      "README.md",
      "docs/README.md",
      "docs/operations/01-production-deployment-and-runbook.md",
      "docs/product/00-产品现状与规划.md",
    ];
    for (const rel of docs) {
      const content = fs.readFileSync(path.join(repoRoot, rel), "utf8");
      expect(content, `${rel} should mention #723`).toContain("#723");
      expect(content, `${rel} should mention c66d1ed0`).toContain("c66d1ed0");
    }
  });
});
