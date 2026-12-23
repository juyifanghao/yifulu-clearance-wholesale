// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { OrderProcurementDocumentModal } from "../src/components/OrderProcurementDocumentModal";
import { resolveErrorMessage } from "../src/domain/errorCatalog";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import {
  MerchantReadinessBanner,
  MerchantTaxAndInvoicePanel,
} from "../src/pages/merchant/dashboard/MerchantReadinessAndInvoicePanel";
import { BuyerOrderCard } from "../src/pages/storefront/buyer-center/BuyerOrderCard";
import type { MerchantQualificationView } from "../src/queries/merchantQueries";
import { httpClient } from "../src/services/httpClient";
import type { BuyerOrder, ShopDetail } from "../src/domain/storefrontTypes";
import type { PlatformInvoiceItem } from "../src/types";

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

describe("Slice-2C: Merchant readiness, tax policy, direct invoicing & procurement document", () => {
  it("resolves all new Slice-2C error codes while preserving INVOICE_SELF_OPERATED_ONLY", () => {
    expect(resolveErrorMessage("INVOICE_SELF_OPERATED_ONLY", "platform")).toBe(
      "仅平台自营订单支持在系统内申请开票",
    );
    expect(resolveErrorMessage("INVOICE_SELF_OPERATED_ONLY", "buyer")).toBe(
      "仅聚方好货自营订单支持在线申请电子发票，商家订单请联系店铺开具",
    );
    expect(resolveErrorMessage("INVOICE_TYPE_NOT_SUPPORTED_BY_SELLER", "buyer")).toContain(
      "不支持开具所选类型",
    );
    expect(resolveErrorMessage("SELF_OPERATED_INVOICE_POLICY_REQUIRED", "merchant")).toContain(
      "自营店铺",
    );
    expect(resolveErrorMessage("INVALID_INVOICE_LEAD_DAYS", "merchant")).toContain("1 到 90");
    expect(resolveErrorMessage("INVALID_MERCHANT_READINESS", "platform")).toContain("经营就绪");
    expect(resolveErrorMessage("INVALID_INVOICE_ISSUER_MODE", "platform")).toContain("开票义务主体");
  });

  it("renders MerchantReadinessBanner for APPROVED_PENDING_PAYEE and READY_FOR_TRADE", () => {
    const pendingQual: MerchantQualificationView = {
      id: "mer_1",
      legalName: "测试工厂有限公司",
      sellerType: "FACTORY",
      state: "ACTIVE",
      categories: ["GENERAL"],
      qualificationRef: "file_q1",
      payeeRef: "",
      reason: "",
      taxPolicy: {
        supportedInvoiceTypes: [],
        priceTaxInclusive: true,
        freightInvoicable: true,
        issueLeadDays: 7,
      },
      readinessState: "APPROVED_PENDING_PAYEE",
      readinessMissingItems: ["尚未绑定合规收款账户引用（payeeRef）"],
    };

    const { rerender } = renderWithQuery(
      <MerchantReadinessBanner qualification={pendingQual} />,
    );
    expect(screen.getByText("待配收款")).toBeTruthy();
    expect(screen.getByText(/尚未绑定合规收款账户引用/)).toBeTruthy();

    rerender(
      <QueryClientProvider client={createAppQueryClient()}>
        <ConsoleThemeProvider>
          <MerchantReadinessBanner
            qualification={{
              ...pendingQual,
              payeeRef: "wx_mch_1",
              readinessState: "READY_FOR_TRADE",
              readinessMissingItems: [],
              taxPolicy: {
                supportedInvoiceTypes: ["NORMAL", "SPECIAL"],
                priceTaxInclusive: true,
                freightInvoicable: false,
                issueLeadDays: 5,
              },
            }}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText("经营就绪")).toBeTruthy();
    expect(screen.getByText(/增值税普票 \/ 增值税专票/)).toBeTruthy();
  });

  it("saves shop tax policy via merchant.taxPolicy and isolates self-bought invoices", async () => {
    const cmdSpy = vi
      .spyOn(httpClient, "command")
      .mockResolvedValue({ id: "mer_direct" } as never);
    const onNotify = vi.fn();
    const qualification: MerchantQualificationView = {
      id: "mer_direct",
      legalName: "源头贸易有限公司",
      sellerType: "MERCHANT",
      state: "ACTIVE",
      categories: ["GENERAL"],
      qualificationRef: "file_q2",
      payeeRef: "wx_mch_2",
      reason: "",
      taxPolicy: {
        supportedInvoiceTypes: ["NORMAL"],
        priceTaxInclusive: true,
        freightInvoicable: true,
        issueLeadDays: 7,
      },
      readinessState: "READY_FOR_TRADE",
      readinessMissingItems: [],
    };
    const invoices: PlatformInvoiceItem[] = [
      {
        id: "inv_ord_1",
        version: 0,
        ownerId: "buyer_other",
        merchantId: "mer_direct",
        orderId: "ord_1",
        amountCents: 25000,
        invoiceType: "NORMAL",
        buyerKind: "ENTERPRISE",
        title: "采购企业A",
        state: "REQUESTED",
        issuerMode: "MERCHANT_DIRECT",
      },
      {
        id: "inv_ord_self",
        version: 0,
        ownerId: "seller_1",
        merchantId: "mer_direct",
        orderId: "ord_self",
        amountCents: 12000,
        invoiceType: "NORMAL",
        buyerKind: "PERSONAL",
        title: "自买订单",
        state: "REQUESTED",
        issuerMode: "MERCHANT_DIRECT",
      },
    ];

    renderWithQuery(
      <MerchantTaxAndInvoicePanel
        liveUserId="seller_1"
        merchantId="mer_direct"
        qualification={qualification}
        invoices={invoices}
        canEditShop={true}
        canManageInvoices={true}
        onNotify={onNotify}
      />,
    );

    expect(screen.getByText("待处理 2 笔")).toBeTruthy();
    expect(screen.getByText("禁止自买自开")).toBeTruthy();
    expect(screen.getByText("开具蓝票")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "保存税票政策" }));
    await waitFor(() => {
      expect(cmdSpy).toHaveBeenCalledWith(
        "merchant.taxPolicy",
        {
          merchantId: "mer_direct",
          supportedInvoiceTypes: ["NORMAL"],
          priceTaxInclusive: true,
          freightInvoicable: true,
          issueLeadDays: 7,
        },
        expect.objectContaining({ surface: "merchant" }),
      );
    });
  });

  it("loads and prints authoritative OrderProcurementDocumentModal", async () => {
    const reqSpy = vi.spyOn(httpClient, "request").mockResolvedValue({
      documentNo: "DOC-ORD_99",
      antiCounterfeitSha256: "a".repeat(64),
      orderId: "ord_99",
      scene: "WHOLESALE",
      orderState: "ACTIVE",
      paymentState: "PAID",
      buyerId: "buyer_99",
      merchantId: "mer_99",
      sellerLegalName: "义乌源头百货有限公司",
      shopName: "义乌源头批发店",
      sellerType: "FACTORY",
      payeeRefSummary: "wx***99",
      taxPromise: {
        supportedInvoiceTypes: ["NORMAL", "SPECIAL"],
        priceTaxInclusive: true,
        freightInvoicable: true,
        issueLeadDays: 5,
      },
      taxPromiseSummary: "报价含税 · 支持增值税普票/增值税专票 · 运费可一并开票 · 承诺 5 个工作日内开具",
      lines: [
        {
          lineId: "line_1",
          listingId: "off_1",
          title: "标准工业收纳箱",
          specAndDisclosureSummary: "货号:BOX-01；规格:颜色:蓝；单位:箱",
          quantity: 10,
          unitPriceCents: 3500,
          priceBasis: "TIER_10",
          lineSubtotalCents: 35000,
          fulfillmentMode: "MERCHANT_STOCK",
        },
      ],
      goodsCents: 35000,
      freightCents: 1500,
      totalCents: 36500,
      refundedCents: 0,
      netPaidCents: 36500,
      deliveryMethod: "SHIP",
      fulfillmentModesSummary: "MERCHANT_STOCK",
      orderCreatedAt: "2026-12-10T08:00:00Z",
      generatedAt: "2026-12-10T09:00:00Z",
    });
    const printSpy = vi.fn();
    Object.defineProperty(window, "print", {
      value: printSpy,
      configurable: true,
      writable: true,
    });

    renderWithQuery(
      <OrderProcurementDocumentModal
        orderId="ord_99"
        surface="buyer"
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/DOC-ORD_99/)).toBeTruthy();
    });
    expect(reqSpy).toHaveBeenCalledWith(
      "/api/orders/ord_99/document",
      expect.any(Object),
      { surface: "buyer" },
    );
    expect(screen.getByText("义乌源头百货有限公司")).toBeTruthy();
    expect(screen.getByText("a".repeat(64))).toBeTruthy();
    expect(screen.getByText("标准工业收纳箱")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /打印确认单/ }));
    expect(printSpy).toHaveBeenCalledTimes(1);
  });

  it("shows online invoice request and procurement document buttons on BuyerOrderCard for invoicing-enabled merchant", () => {
    const order: BuyerOrder = {
      id: "ord_mer_inv_1",
      version: 1,
      ownerId: "buyer_1",
      merchantId: "mer_factory_1",
      sellerType: "FACTORY",
      scene: "WHOLESALE",
      state: "ACTIVE",
      paymentState: "PAID",
      goodsCents: 50000,
      freightCents: 0,
      totalCents: 50000,
      createdAt: "2026-12-10T08:00:00Z",
      lines: [
        {
          lineId: "l1",
          listingId: "off_1",
          title: "源头工厂货品",
          quantity: 10,
          goodsCents: 50000,
        },
      ],
      delivery: {
        method: "SHIP",
        receiver: "张三",
        phone: "13800001111",
        address: "浙江省杭州市滨江区",
      },
    };
    const shop: ShopDetail = {
      merchantId: "mer_factory_1",
      sellerType: "FACTORY",
      shopName: "源头工厂旗舰店",
      taxPolicy: {
        supportedInvoiceTypes: ["NORMAL"],
        priceTaxInclusive: true,
        freightInvoicable: true,
        issueLeadDays: 5,
      },
      readinessState: "READY_FOR_TRADE",
      readinessMissingItems: [],
    };
    const onOpenInvoiceModal = vi.fn();
    const enrichedOrder = {
      ...order,
      _shopName: shop.shopName,
      _sellerType: shop.sellerType,
      _taxPolicy: shop.taxPolicy,
    };

    renderWithQuery(
      <BuyerOrderCard
        order={enrichedOrder}
        highlighted={false}
        pickupCodes={{}}
        actionBusyId=""
        onOpenShop={vi.fn()}
        onCopyText={vi.fn()}
        onPickupCodeLoaded={vi.fn()}
        onPickupCodeError={vi.fn()}
        onOpenTracking={vi.fn()}
        onConfirmReceive={vi.fn()}
        onReorder={vi.fn()}
        onCancelOrder={vi.fn()}
        onPayOrder={vi.fn()}
        onOpenInvoiceModal={onOpenInvoiceModal}
        onOpenAfterSales={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: /采购确认单/ })).toBeTruthy();
    const invoiceBtn = screen.getByRole("button", { name: "申请开票" });
    fireEvent.click(invoiceBtn);
    expect(onOpenInvoiceModal).toHaveBeenCalledWith({
      order: enrichedOrder,
      existingInvoice: null,
    });
  });
});
