import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import type { AccessContext } from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { AfterSalesPage } from "../src/pages/management/AfterSalesPage";
import { AfterSalesDetailDrawer } from "../src/pages/management/aftersales/AfterSalesDetailDrawer";
import { WholesaleCreateDrawer } from "../src/pages/merchant/offers/WholesaleCreateDrawer";
import { ProductTable } from "../src/pages/products/ProductTable";
import { InvoiceRequestModal } from "../src/pages/storefront/BuyerCenterModals";
import { BuyerCenterNav } from "../src/pages/storefront/buyer-center/BuyerCenterNav";
import { BuyerInvoicesTab } from "../src/pages/storefront/buyer-center/BuyerInvoicesTab";
import { BuyerOrderCard } from "../src/pages/storefront/buyer-center/BuyerOrderCard";
import { createKeyedActionGate } from "../src/pages/storefront/buyer-center/buyerCenterGuards";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type {
  BuyerOrder,
  InvoiceProfileItem,
  InvoiceRequestItem,
} from "../src/pages/storefront/storefrontTypes";
import type { AfterSalesItem, Product } from "../src/types";

beforeAll(() => {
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
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeOrder(overrides: Partial<BuyerOrder> = {}): BuyerOrder {
  return {
    id: "ord_drill_001",
    version: 1,
    ownerId: "u_buyer_1",
    merchantId: "m_self",
    state: "ACTIVE",
    paymentState: "PAID",
    goodsTotalCents: 20000,
    freightCents: 0,
    totalCents: 20000,
    refundedCents: 0,
    refundedFreightCents: 0,
    currency: "CNY",
    deliveryMethod: "SHIP",
    lines: [],
    createdAt: "2026-12-20T08:00:00Z",
    updatedAt: "2026-12-20T08:00:00Z",
    _taxPolicy: {
      supportedInvoiceTypes: ["NORMAL", "SPECIAL"],
      invoiceIncludesFreight: false,
    },
    ...overrides,
  } as BuyerOrder;
}

function makeProfile(overrides: Partial<InvoiceProfileItem> = {}): InvoiceProfileItem {
  return {
    id: "prof_saved_1",
    ownerId: "u_buyer_1",
    invoiceType: "NORMAL",
    buyerKind: "ENTERPRISE",
    title: "杭州聚方测试有限公司",
    taxId: "91330102MA27TEST01",
    email: "fin@test.example",
    bankName: "",
    bankAccount: "",
    registerAddress: "",
    registerPhone: "",
    createdAt: "2026-12-10T08:00:00Z",
    updatedAt: "2026-12-10T08:00:00Z",
    ...overrides,
  } as InvoiceProfileItem;
}

function makeRedFlushedInvoice(
  overrides: Partial<InvoiceRequestItem> = {},
): InvoiceRequestItem {
  return {
    id: "inv_red_001",
    version: 2,
    ownerId: "u_buyer_1",
    merchantId: "m_self",
    orderId: "ord_drill_001",
    amountCents: 20000,
    invoiceType: "NORMAL",
    buyerKind: "ENTERPRISE",
    title: "杭州聚方测试有限公司",
    taxId: "91330102MA27TEST01",
    email: "fin@test.example",
    bankName: "",
    bankAccount: "",
    registerAddress: "",
    registerPhone: "",
    state: "RED_FLUSHED",
    invoiceNo: "BLUE-20261220-001",
    evidenceId: "ev_blue_1",
    issuedBy: "u_fin",
    issuedAt: "2026-12-20T09:00:00Z",
    rejectReason: "",
    redFlushReason: "买家全额退款触发红冲",
    redFlushInvoiceNo: "RED-20261225-001",
    redFlushEvidenceId: "ev_red_pdf_1",
    redFlushedBy: "u_fin",
    redFlushedAt: "2026-12-25T09:00:00Z",
    createdAt: "2026-12-20T08:00:00Z",
    updatedAt: "2026-12-25T09:00:00Z",
    history: [],
    ...overrides,
  };
}

describe("Web drill P1/P2 polish fixes", () => {
  it("P1-#3: InvoiceRequestModal auto-selects first matching profile when profiles load asynchronously", async () => {
    const order = makeOrder();
    const savedProfile = makeProfile();
    const { rerender } = render(
      <InvoiceRequestModal
        order={order}
        profiles={[]}
        onClose={vi.fn()}
        onSubmitted={vi.fn().mockResolvedValue(undefined)}
        onNotify={vi.fn()}
      />,
    );

    // Initially no profiles exist yet, so the new profile form is rendered.
    expect(screen.getByPlaceholderText("请输入企业全称或个人姓名")).toBeTruthy();

    // Async query finishes and passes saved profiles while user has not edited anything.
    rerender(
      <InvoiceRequestModal
        order={order}
        profiles={[savedProfile]}
        onClose={vi.fn()}
        onSubmitted={vi.fn().mockResolvedValue(undefined)}
        onNotify={vi.fn()}
      />,
    );

    await waitFor(() => {
      const select = screen.getByRole("combobox", {
        name: /选择开票抬头/,
      }) as HTMLSelectElement;
      expect(select.value).toBe(savedProfile.id);
    });
    expect(screen.queryByPlaceholderText("请输入企业全称或个人姓名")).toBeNull();
  });

  it("P1-#3: InvoiceRequestModal does not override user input if user started typing before profiles arrived", async () => {
    const order = makeOrder();
    const savedProfile = makeProfile();
    const { rerender } = render(
      <InvoiceRequestModal
        order={order}
        profiles={[]}
        onClose={vi.fn()}
        onSubmitted={vi.fn().mockResolvedValue(undefined)}
        onNotify={vi.fn()}
      />,
    );

    const titleInput = screen.getByPlaceholderText("请输入企业全称或个人姓名");
    fireEvent.change(titleInput, { target: { value: "手动新抬头公司" } });

    rerender(
      <InvoiceRequestModal
        order={order}
        profiles={[savedProfile]}
        onClose={vi.fn()}
        onSubmitted={vi.fn().mockResolvedValue(undefined)}
        onNotify={vi.fn()}
      />,
    );

    await waitFor(() => {
      const select = screen.getByRole("combobox", {
        name: /选择开票抬头/,
      }) as HTMLSelectElement;
      expect(select.value).toBe("NEW");
    });
    expect((screen.getByPlaceholderText("请输入企业全称或个人姓名") as HTMLInputElement).value).toBe(
      "手动新抬头公司",
    );
  });

  it("P2-#2: renders 下载红字发票 in BuyerInvoicesTab and BuyerOrderCard when RED_FLUSHED has redFlushEvidenceId", async () => {
    const downloadSpy = vi
      .spyOn(storefrontApi, "downloadEvidenceFile")
      .mockResolvedValue(undefined);
    const gateRef = { current: createKeyedActionGate() };
    gateRef.current.activate();
    const redInv = makeRedFlushedInvoice();

    render(
      <BuyerInvoicesTab
        actionGateRef={gateRef}
        profiles={[makeProfile()]}
        invoices={[{ ...redInv, _order: makeOrder() }]}
        invoicesError={null}
        profilesError={null}
        onOpenInvoiceModal={vi.fn()}
        onReload={vi.fn().mockResolvedValue(undefined)}
        onNotify={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "下载红字发票" }));
    await waitFor(() => {
      expect(downloadSpy).toHaveBeenCalledWith(
        "ev_red_pdf_1",
        "红字发票-RED-20261225-001.pdf",
      );
    });

    cleanup();
    downloadSpy.mockClear();

    render(
      <BuyerOrderCard
        order={makeOrder({ _latestInvoice: redInv })}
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

    fireEvent.click(screen.getByRole("button", { name: "下载红字发票" }));
    await waitFor(() => {
      expect(downloadSpy).toHaveBeenCalledWith(
        "ev_red_pdf_1",
        "红字发票-RED-20261225-001.pdf",
      );
    });
  });

  it("P2-#1: ProductTable appends 起 after lowest tier price for multi-tier wholesale offers and WholesaleCreateDrawer shows self-operated submit copy", () => {
    const multiTierProduct: Product = {
      id: "off_multi_1",
      title: "多阶梯批发测试品",
      merchantId: "m_self",
      merchantName: "平台自营店",
      sellerType: "SELF_OPERATED",
      category: "GENERAL",
      mode: "wholesale",
      price: 68.5,
      minOrderQty: 10,
      unit: "箱",
      stock: 100,
      sold: 20,
      status: "PENDING_REVIEW",
      updatedAt: "2026-12-25 10:00",
      tiers: [
        { threshold: 10, unitPrice: 68.5 },
        { threshold: 50, unitPrice: 55.25 },
      ],
    };

    render(
      <ConsoleThemeProvider surface="platform" appComponent={false}>
        <ProductTable
          mode="wholesale"
          isPlatform
          query=""
          category="全部类目"
          categories={["GENERAL"]}
          status="全部状态"
          statusTabs={[{ key: "全部状态", label: "全部", count: 1 }]}
          filtered={[multiTierProduct]}
          selectedIds={new Set()}
          allFilteredSelected={false}
          canManageCatalog
          memberMerchantIds={[]}
          hasMoreProducts={false}
          loadingMoreProducts={false}
          canReviewProduct={() => true}
          onQueryChange={vi.fn()}
          onCategoryChange={vi.fn()}
          onStatusChange={vi.fn()}
          onToggleSelectAll={vi.fn()}
          onToggleSelectRow={vi.fn()}
          onOpenDetail={vi.fn()}
          onStatus={vi.fn()}
          onOpenReject={vi.fn()}
          onOpenSuspend={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.getByText("¥55.25 起")).toBeTruthy();

    cleanup();
    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant" appComponent={false}>
          <WholesaleCreateDrawer
            merchantId="m_self"
            merchantName="平台自营店"
            categoryOptions={[{ value: "GENERAL", label: "综合百货" }]}
            approvedCategories={["GENERAL"]}
            suppliers={[]}
            mixedPolicies={[]}
            canCreate
            isSelfOperated
            onOpenMixedSettings={vi.fn()}
            onClose={vi.fn()}
            onBatchItemCreated={vi.fn()}
            onCompleted={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByRole("button", { name: "确认发布并直接上架" })).toBeTruthy();
  });

  it("P2-#3 & P2-#6: AfterSalesPage uses 申诉说明 for DISPUTED and AfterSalesDetailDrawer shows explicit finance handoff notice for SUPPORT", () => {
    const supportAccess: AccessContext = {
      kind: "authenticated",
      scope: "platform",
      userId: "u_support_1",
      platformRoles: ["SUPPORT"],
      permissions: ["platform.aftersales.read", "platform.aftersales.review"],
      memberMerchantIds: [],
    };
    const disputedCase: AfterSalesItem = {
      id: "as_disputed_1",
      order: "ord_1001",
      merchantId: "m_1",
      merchant: "测试商家",
      buyer: "买家A",
      item: "测试货品",
      type: "仅退款",
      reason: "破损",
      decisionReason: "买家申请平台介入复核",
      status: "争议仲裁中",
      rawState: "DISPUTED",
      time: "2026-12-25 10:00",
    };
    const approvedCase: AfterSalesItem = {
      ...disputedCase,
      id: "as_approved_1",
      status: "已通过",
      rawState: "APPROVED",
    };

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform" appComponent={false}>
          <AfterSalesPage
            isPlatform
            items={[disputedCase]}
            access={supportAccess}
            liveUserId="u_support_1"
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText("申诉说明：买家申请平台介入复核")).toBeTruthy();

    cleanup();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform" appComponent={false}>
          <AfterSalesDetailDrawer
            activeCase={approvedCase}
            isPlatform
            liveUserId="u_support_1"
            access={supportAccess}
            canDecide
            canRequestPlatformRefund={false}
            canGoFinance={false}
            isSelfArbitration={() => false}
            onActiveCaseChange={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );
    expect(
      screen.getByText(
        "仲裁已通过，当前账号无财务开单权限，请交由平台财务在「财务与对账 → 退款执行」生成并完成退款。",
      ),
    ).toBeTruthy();
  });

  it("P2-#4: BuyerCenterNav adds explicit pending-orders tooltip on 我的订单 badge", () => {
    render(
      <BuyerCenterNav
        activeTab="orders"
        pendingOrdersCount={4}
        pendingInquiriesCount={0}
        onTabChange={vi.fn()}
      />,
    );
    const badge = screen.getByText("4");
    expect(badge.getAttribute("title")).toContain("待处理订单 4 笔");
  });
});
