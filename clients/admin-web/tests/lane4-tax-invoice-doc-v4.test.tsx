// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { OrderProcurementDocumentModal } from "../src/components/OrderProcurementDocumentModal";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { InvoicesSection } from "../src/pages/finance/InvoicesSection";
import { filterFinanceViews } from "../src/pages/finance/financePageModel";
import { OrderDrawer } from "../src/pages/merchant/shipping/OrderDrawer";
import { InvoiceRequestModal } from "../src/pages/storefront/BuyerCenterModals";
import { ShopView } from "../src/pages/storefront/ShopView";
import { BuyerInvoicesTab } from "../src/pages/storefront/buyer-center/BuyerInvoicesTab";
import { BuyerOrderCard } from "../src/pages/storefront/buyer-center/BuyerOrderCard";
import { createKeyedActionGate } from "../src/pages/storefront/buyer-center/buyerCenterGuards";
import { ProductDetailShopPanel } from "../src/pages/storefront/product-detail/ProductDetailShopPanel";
import {
  computeBuyerOrderInvoiceableCents,
  formatTaxPolicyDisclosure,
  invoiceStateLabelOf,
} from "../src/pages/storefront/storefrontFormat";
import { httpClient } from "../src/services/httpClient";
import type {
  BuyerOrder,
  InvoiceProfileItem,
  InvoiceRequestItem,
  ShopDetail,
} from "../src/domain/storefrontTypes";
import type { Order, PlatformInvoiceItem, Product } from "../src/types";

function renderWithQuery(ui: React.ReactElement) {
  const queryClient = createAppQueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <ConsoleThemeProvider>{ui}</ConsoleThemeProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const BASE_BUYER_ORDER: BuyerOrder = {
  id: "ord_lane4_001",
  version: 1,
  ownerId: "buyer_1",
  merchantId: "mer_factory_1",
  sellerType: "FACTORY",
  scene: "WHOLESALE",
  state: "ACTIVE",
  paymentState: "PAID",
  goodsCents: 100000,
  freightCents: 5000,
  totalCents: 105000,
  createdAt: "2026-12-14T08:00:00Z",
  lines: [
    {
      lineId: "l1",
      listingId: "off_1",
      title: "工业包装纸箱",
      quantity: 10,
      goodsCents: 100000,
    },
  ],
  delivery: {
    method: "SHIP",
    receiver: "采购员",
    phone: "13800001111",
    address: "杭州市滨江区",
  },
};

describe("Lane 4 V4 PC regressions (#649, #656, #668, #669, #673, #674, #675)", () => {
  it("#656 & #675: OrderProcurementDocumentModal localizes order/payment/fulfillment enums and wraps long clearance lines", async () => {
    vi.spyOn(httpClient, "request").mockResolvedValue({
      documentNo: "DOC-ORD_CL_1",
      antiCounterfeitSha256: "b".repeat(64),
      orderId: "ord_cl_1",
      scene: "CLEARANCE",
      orderState: "AWAITING_FREIGHT_CONFIRM",
      paymentState: "UNPAID",
      buyerId: "buyer_1",
      merchantId: "mer_1",
      sellerLegalName: "宁波机电清仓有限公司",
      shopName: "宁波机电清仓店",
      sellerType: "MERCHANT",
      payeeRefSummary: "wx***01",
      taxPromise: {
        supportedInvoiceTypes: ["NORMAL"],
        priceTaxInclusive: true,
        freightInvoicable: false,
        issueLeadDays: 5,
      },
      taxPromiseSummary:
        "报价含税 · 支持增值税普票 · 运费不计入开票 · 承诺 5 个工作日内开具",
      lines: [
        {
          lineId: "l1",
          listingId: "lot_1",
          title: "二手数控加工中心设备一批",
          specAndDisclosureSummary:
            "按件清仓；成色:二手设备；瑕疵披露:主轴轴承有明显异响需检修且导轨表面存在划痕；所在地:浙江省宁波市北仑区；交接:买方自备叉车吊装",
          quantity: 2,
          unitPriceCents: 500000,
          priceBasis: "清仓固定价",
          lineSubtotalCents: 1000000,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
      ],
      goodsCents: 1000000,
      freightCents: 35000,
      totalCents: 1035000,
      refundedCents: 0,
      netPaidCents: 0,
      deliveryMethod: "SHIP",
      fulfillmentModesSummary: "COMPANY_WAREHOUSE",
      orderCreatedAt: "2026-12-14T08:00:00Z",
      generatedAt: "2026-12-14T09:00:00Z",
    });

    renderWithQuery(
      <OrderProcurementDocumentModal
        orderId="ord_cl_1"
        surface="buyer"
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/DOC-ORD_CL_1/)).toBeTruthy();
    });
    expect(screen.getByText("待确认核定运费 / 待支付")).toBeTruthy();
    expect(screen.getByText(/快递物流配送 · 商家自有仓直发/)).toBeTruthy();
    expect(screen.getByText(/成色:二手设备/)).toBeTruthy();
    expect(screen.queryByText(/AWAITING_FREIGHT_CONFIRM/)).toBeNull();
    expect(screen.queryByText(/COMPANY_WAREHOUSE/)).toBeNull();
    expect(screen.queryByText(/USED_EQUIPMENT/)).toBeNull();
    expect(screen.getAllByText(/¥10,000/).length).toBeGreaterThan(0);
  });

  it("#675: Merchant OrderDrawer exposes 采购确认单 button wired to OrderProcurementDocumentModal", async () => {
    const reqSpy = vi.spyOn(httpClient, "request").mockResolvedValue({
      documentNo: "DOC-ORD_MER_1",
      antiCounterfeitSha256: "c".repeat(64),
      orderId: "ord_mer_1",
      scene: "WHOLESALE",
      orderState: "ACTIVE",
      paymentState: "PAID",
      buyerId: "buyer_1",
      merchantId: "mer_1",
      sellerLegalName: "商家公司",
      shopName: "商家店",
      sellerType: "MERCHANT",
      payeeRefSummary: "wx***02",
      taxPromise: {
        supportedInvoiceTypes: ["NORMAL"],
        priceTaxInclusive: true,
        freightInvoicable: true,
        issueLeadDays: 7,
      },
      taxPromiseSummary: "报价含税 · 支持增值税普票 · 运费可一并开票 · 承诺 7 个工作日内开具",
      lines: [],
      goodsCents: 50000,
      freightCents: 0,
      totalCents: 50000,
      refundedCents: 0,
      netPaidCents: 50000,
      deliveryMethod: "SHIP",
      fulfillmentModesSummary: "COMPANY_WAREHOUSE",
      orderCreatedAt: "2026-12-14T08:00:00Z",
      generatedAt: "2026-12-14T09:00:00Z",
    });

    const order: Order = {
      id: "ord_mer_1",
      merchantId: "mer_1",
      buyer: "采购员",
      phone: "13800001111",
      productId: "off_1",
      productName: "纸箱",
      quantity: 10,
      unit: "箱",
      amount: 500,
      goodsAmount: 500,
      freightAmount: 0,
      statusCode: "TO_SHIP",
      status: "待发货",
      createdAt: "2026-12-14 08:00",
      delivery: "物流",
      state: "ACTIVE",
      paymentState: "PAID",
      version: 1,
      lines: [
        {
          lineId: "l1",
          listingId: "off_1",
          title: "纸箱",
          quantity: 10,
          shipped: 0,
          received: 0,
          amount: 500,
          goodsCents: 50000,
          fulfillmentMode: "COMPANY_WAREHOUSE",
        },
      ],
      deliveryInfo: {
        receiver: "采购员",
        phone: "13800001111",
        address: "杭州市滨江区",
      },
    };
    const product: Product = {
      id: "off_1",
      name: "纸箱",
      scene: "批发",
      category: "PACKAGING",
      categoryName: "包装耗材",
      price: 50,
      unit: "箱",
      stock: 100,
      status: "在售",
    };

    renderWithQuery(
      <OrderDrawer
        liveUserId="seller_1"
        merchantId="mer_1"
        order={order}
        product={product}
        orderShipments={[]}
        mode="detail"
        canShip={true}
        canVerifyPickup={true}
        onModeChange={vi.fn()}
        onShipmentCreated={vi.fn()}
        onShipmentUpdated={vi.fn()}
        onPickupLookup={vi.fn()}
        onNotify={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const docBtn = screen.getByRole("button", { name: "采购确认单" });
    fireEvent.click(docBtn);

    await waitFor(() => {
      expect(screen.getByText(/DOC-ORD_MER_1/)).toBeTruthy();
    });
    expect(reqSpy).toHaveBeenCalledWith(
      "/api/orders/ord_mer_1/document",
      expect.any(Object),
      { surface: "merchant" },
    );
  });

  it("#668: computeBuyerOrderInvoiceableCents matches backend conservation & InvoiceRequestModal notes 不含运费", () => {
    const noFreightPolicy = {
      supportedInvoiceTypes: ["NORMAL"],
      priceTaxInclusive: true,
      freightInvoicable: false,
      issueLeadDays: 5,
    };
    // 1. Unrefunded: 105000 - 5000 = 100000
    expect(
      computeBuyerOrderInvoiceableCents(BASE_BUYER_ORDER, noFreightPolicy),
    ).toEqual({
      invoiceableCents: 100000,
      freightExcluded: true,
      unrefundedFreightCents: 5000,
    });
    // 2. Partial goods refund 20000: 105000 - 20000 - 5000 = 80000
    expect(
      computeBuyerOrderInvoiceableCents(
        {
          ...BASE_BUYER_ORDER,
          refundBudget: { refunded: 20000, freightPaid: 0 },
        },
        noFreightPolicy,
      ).invoiceableCents,
    ).toBe(80000);
    // 3. Full unshipped refund 105000 (freightPaid=5000) -> 0
    expect(
      computeBuyerOrderInvoiceableCents(
        {
          ...BASE_BUYER_ORDER,
          refundBudget: { refunded: 105000, freightPaid: 5000 },
        },
        noFreightPolicy,
      ).invoiceableCents,
    ).toBe(0);
    // 4. Full goods refund 100000 (freightPaid=0) -> 0
    expect(
      computeBuyerOrderInvoiceableCents(
        {
          ...BASE_BUYER_ORDER,
          refundBudget: { refunded: 100000, freightPaid: 0 },
        },
        noFreightPolicy,
      ).invoiceableCents,
    ).toBe(0);

    const profiles: InvoiceProfileItem[] = [
      {
        id: "prof_special",
        version: 0,
        invoiceType: "SPECIAL",
        buyerKind: "ENTERPRISE",
        title: "杭州专票企业",
        taxId: "91330100MA27123456",
        bankName: "招行",
        bankAccount: "123456",
        registerAddress: "杭州",
        registerPhone: "0571-88888888",
        state: "ACTIVE",
      },
      {
        id: "prof_normal",
        version: 0,
        invoiceType: "NORMAL",
        buyerKind: "ENTERPRISE",
        title: "杭州普票企业",
        taxId: "91330100MA27123456",
        state: "ACTIVE",
      },
    ];

    renderWithQuery(
      <InvoiceRequestModal
        order={{ ...BASE_BUYER_ORDER, taxPolicySnapshot: noFreightPolicy }}
        profiles={profiles}
        onClose={vi.fn()}
        onSubmitted={vi.fn()}
        onNotify={vi.fn()}
      />,
    );

    // #668: displays 1000.00 (excluding 50.00 freight) with explicit 不含运费 label
    expect(screen.getByText("可开票金额（不含运费）")).toBeTruthy();
    expect(screen.getByText(/¥1,?000\.00/)).toBeTruthy();
    expect(screen.getByText("- ¥50.00")).toBeTruthy();

    // #674: auto-selects supported NORMAL profile (never unsupported SPECIAL) and disables SPECIAL option
    const select = screen.getByLabelText("选择开票抬头") as HTMLSelectElement;
    expect(select.value).toBe("prof_normal");
    const specialOpt = screen.getByRole("option", {
      name: /杭州专票企业/,
    }) as HTMLOptionElement;
    expect(specialOpt.disabled).toBe(true);
    expect(screen.getByText(/卖家当前支持票种/)).toBeTruthy();
  });

  it("#669: Platform Finance isolates MERCHANT_DIRECT from self-operated tab and disables mutations in read-only audit view", () => {
    const selfInv: PlatformInvoiceItem = {
      id: "inv_self_1",
      version: 0,
      ownerId: "buyer_1",
      merchantId: "mer_self",
      orderId: "ord_self_1",
      amountCents: 30000,
      invoiceType: "NORMAL",
      buyerKind: "ENTERPRISE",
      title: "自营买家企业",
      state: "REQUESTED",
      issuerMode: "PLATFORM_SELF_OPERATED",
    };
    const directInv: PlatformInvoiceItem = {
      id: "inv_direct_1",
      version: 0,
      ownerId: "buyer_2",
      merchantId: "mer_third",
      orderId: "ord_third_1",
      amountCents: 45000,
      invoiceType: "NORMAL",
      buyerKind: "ENTERPRISE",
      title: "三方直开买家企业",
      state: "REQUESTED",
      issuerMode: "MERCHANT_DIRECT",
    };

    const filtered = filterFinanceViews({
      payments: [],
      refunds: [],
      reconciliations: [],
      invoices: [selfInv, directInv],
      wechatShippings: [],
      paymentById: new Map(),
      merchantNames: new Map(),
      query: "",
      channelFilter: "全部渠道",
    });
    expect(filtered.visibleInvoices.map((i) => i.id)).toEqual(["inv_self_1"]);
    expect(filtered.visibleMerchantDirectInvoices.map((i) => i.id)).toEqual([
      "inv_direct_1",
    ]);

    renderWithQuery(
      <InvoicesSection
        userId="fin_1"
        visibleInvoices={filtered.visibleInvoices}
        merchantDirectInvoices={filtered.visibleMerchantDirectInvoices}
        canReadPayments={true}
        canVerify={true}
        isMakerCheckerBlocked={() => false}
        onNotify={vi.fn()}
      />,
    );

    // Default self-operated view shows ONLY selfInv and actionable buttons
    expect(screen.getByText("自营买家企业")).toBeTruthy();
    expect(screen.queryByText("三方直开买家企业")).toBeNull();
    expect(screen.getByRole("button", { name: "上传开票" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^驳\s*回$/ })).toBeTruthy();

    // Switch to read-only merchant-direct audit pill
    fireEvent.click(
      screen.getByRole("button", { name: /商家直开（仅审计查看）（1）/ }),
    );
    expect(screen.getByText("三方直开买家企业")).toBeTruthy();
    expect(screen.queryByText("自营买家企业")).toBeNull();
    expect(screen.queryByRole("button", { name: "上传开票" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^驳\s*回$/ })).toBeNull();

    // Open detail drawer and verify it does NOT mislabel as 关联自营订单
    fireEvent.click(screen.getByRole("button", { name: "抬头详情" }));
    expect(screen.getByText("关联商家订单")).toBeTruthy();
    expect(screen.queryByText("关联自营订单")).toBeNull();
  });

  it("#673: ShopView and ProductDetailShopPanel disclose taxPolicy (both disabled and enabled)", async () => {
    const disabledDisclosure = formatTaxPolicyDisclosure(
      {
        supportedInvoiceTypes: [],
        priceTaxInclusive: true,
        freightInvoicable: true,
        issueLeadDays: 7,
      },
      "MERCHANT",
    );
    expect(disabledDisclosure?.supportsOnlineInvoicing).toBe(false);
    expect(disabledDisclosure?.summaryText).toContain("暂不支持线上电子开票");

    vi.spyOn(httpClient, "request").mockImplementation(async (path: string) => {
      if (path.includes("/api/shops/mer_tax_1")) {
        return {
          merchantId: "mer_tax_1",
          sellerType: "MERCHANT",
          shopName: "华东纸箱批发店",
          legalName: "华东包装有限公司",
          categories: ["PACKAGING"],
          pickupPoints: [],
          taxPolicy: {
            supportedInvoiceTypes: [],
            priceTaxInclusive: false,
            freightInvoicable: false,
            issueLeadDays: 7,
          },
        } as unknown as ShopDetail;
      }
      return { items: [] };
    });

    renderWithQuery(
      <ShopView
        merchantId="mer_tax_1"
        categories={[]}
        onBackToMarket={vi.fn()}
        onSelectProduct={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("shop-tax-policy-disclosure")).toBeTruthy();
    });
    expect(
      screen.getByTestId("shop-tax-policy-disclosure").textContent,
    ).toContain("报价不含税 · 暂不支持线上电子开票");

    cleanup();

    renderWithQuery(
      <ProductDetailShopPanel
        detail={{
          merchantId: "mer_tax_2",
          merchantName: "源头精密工厂店",
          sellerType: "FACTORY",
          scene: "WHOLESALE",
        }}
        taxPolicy={{
          supportedInvoiceTypes: ["NORMAL", "SPECIAL"],
          priceTaxInclusive: true,
          freightInvoicable: false,
          issueLeadDays: 5,
        }}
        pickupStores={[]}
        onOpenShop={vi.fn()}
      />,
    );

    const detailBox = screen.getByTestId("product-detail-tax-policy-disclosure");
    expect(detailBox.textContent).toContain("税票与开票政策");
    expect(detailBox.textContent).toContain(
      "报价含税 · 支持增值税普票/增值税专票 · 运费不计入开票 · 承诺 5 个工作日内开具",
    );
  });

  it("#674 & #649: BuyerInvoicesTab & BuyerOrderCard show issuerMode tags, 待商家开票, and mixed freight breakdown", () => {
    expect(invoiceStateLabelOf("REQUESTED", "MERCHANT_DIRECT").label).toBe(
      "待商家开票",
    );
    expect(
      invoiceStateLabelOf("REQUESTED", "PLATFORM_SELF_OPERATED").label,
    ).toBe("待财务开票");

    const merchantInv: InvoiceRequestItem = {
      id: "inv_m1",
      version: 0,
      orderId: BASE_BUYER_ORDER.id,
      amountCents: 100000,
      invoiceType: "NORMAL",
      buyerKind: "ENTERPRISE",
      title: "买家公司",
      state: "REQUESTED",
      issuerMode: "MERCHANT_DIRECT",
    };

    const gateRef = { current: createKeyedActionGate() };
    renderWithQuery(
      <BuyerInvoicesTab
        actionGateRef={gateRef}
        profiles={[]}
        invoices={[merchantInv]}
        ordersById={new Map([[BASE_BUYER_ORDER.id, BASE_BUYER_ORDER]])}
        invoicesError={null}
        profilesError={null}
        onOpenInvoiceModal={vi.fn()}
        onReload={vi.fn()}
        onNotify={vi.fn()}
      />,
    );

    expect(screen.getByText("商家直开")).toBeTruthy();
    expect(screen.getByText("待商家开票")).toBeTruthy();
    expect(screen.queryByText("待财务开票")).toBeNull();

    cleanup();

    // #649 mixed freight display + #674 merchant-direct badge on BuyerOrderCard
    const mixedFreightOrder: BuyerOrder = {
      ...BASE_BUYER_ORDER,
      freightCents: 1500,
      totalCents: 101500,
      freightMode: "FREIGHT_COLLECT",
      freightSettlement: "COLLECT_ON_DELIVERY",
    };
    renderWithQuery(
      <BuyerOrderCard
        order={mixedFreightOrder}
        orderPayment={undefined}
        latestVoucher={undefined}
        shop={{
          merchantId: "mer_factory_1",
          sellerType: "FACTORY",
          shopName: "源头工厂店",
          taxPolicy: {
            supportedInvoiceTypes: ["NORMAL"],
            priceTaxInclusive: true,
            freightInvoicable: false,
            issueLeadDays: 5,
          },
        }}
        orderShipments={[]}
        existingInv={merchantInv}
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

    expect(
      screen.getByText("含线上运费 ¥15.00 + 部分商品专线到付（线下付给物流商）"),
    ).toBeTruthy();
    expect(screen.getByText("商家直开")).toBeTruthy();
    expect(screen.getByText("待商家开票")).toBeTruthy();
  });
});
