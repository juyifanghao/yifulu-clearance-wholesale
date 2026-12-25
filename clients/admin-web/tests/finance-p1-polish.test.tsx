import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BankClaimModal } from "../src/components/BankClaimModal";
import { OrderProcurementDocumentModal } from "../src/components/OrderProcurementDocumentModal";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { CopyId } from "../src/components/ui";
import type { OrderProcurementDocumentResponseDTO } from "../src/generated/contracts";
import { InvoicesSection } from "../src/pages/finance/InvoicesSection";
import { PaymentsSection } from "../src/pages/finance/PaymentsSection";
import { formatFinanceRedFlushReason } from "../src/pages/finance/financePageModel";
import {
  InvoiceActionDrawer,
  extractOrderRefundHeldCents,
} from "../src/pages/finance/invoices/InvoiceActionDrawer";
import { BankVerificationDrawer } from "../src/pages/finance/payments/BankVerificationDrawer";
import { createInitialBankVerificationDraft } from "../src/pages/finance/payments/paymentsVerificationModel";
import { httpClient } from "../src/services/httpClient";
import type {
  PlatformInvoiceItem,
  PlatformPaymentItem,
  PlatformVoucherItem,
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

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
}

function makeInvoice(
  overrides: Partial<PlatformInvoiceItem> = {},
): PlatformInvoiceItem {
  return {
    id: "inv_ord_ca092df4-0001",
    version: 1,
    ownerId: "usr_buyer_1",
    merchantId: "mer_self",
    issuerMode: "PLATFORM_SELF_OPERATED",
    orderId: "ord_ca092df4-0001",
    amountCents: 120000,
    invoiceType: "NORMAL",
    buyerKind: "ENTERPRISE",
    title: "测试采购科技有限公司",
    taxId: "91330100MA2XXXXX1X",
    email: "finance@example.com",
    state: "REQUESTED",
    ...overrides,
  };
}

function makePayment(
  overrides: Partial<PlatformPaymentItem> = {},
): PlatformPaymentItem {
  return {
    id: "pay_ord_ca092df4-0001",
    version: 1,
    ownerId: "usr_buyer_1",
    merchantId: "mer_self",
    orderId: "ord_ca092df4-0001",
    channel: "BANK",
    payeeRef: "yifulu-self",
    amountCents: 600000,
    state: "PENDING",
    refundedCents: 0,
    ...overrides,
  };
}

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Finance P1 polish regressions", () => {
  it("hides maker bank serial, amount, and raw UUID in PRE_VERIFIED BankVerificationDrawer", () => {
    const payment = makePayment({ amountCents: 600000 });
    const voucher: PlatformVoucherItem = {
      id: "vou_dual_1",
      version: 2,
      ownerId: "usr_buyer_1",
      merchantId: "mer_self",
      paymentId: payment.id,
      evidenceIds: [],
      payerNote: "对公货款",
      state: "PRE_VERIFIED",
      bankReference: "BNK_SECRET_MAKER_999",
      submittedAt: "2026-12-25T06:00:00Z",
      preVerifiedBy: "usr_maker_00000000-1111-2222-3333-444444444444",
      preVerifiedAmountCents: 600000,
      preVerifiedReceivedAt: "2026-12-25T06:05:00Z",
    };

    render(
      <ConsoleThemeProvider>
        <BankVerificationDrawer
          target={{
            payment,
            voucher,
            initialDraft: createInitialBankVerificationDraft({
              bankAmountYuan: "",
              bankReceivedAt: "2026-12-25T14:05:00",
            }),
          }}
          merchantNames={new Map([["mer_self", "平台自营店"]])}
          dualCheckThresholdCents={500000}
          busy={false}
          submitError=""
          onClose={vi.fn()}
          onSubmitVerify={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.getByText(/初核财务员已登记初核记录/)).toBeTruthy();
    expect(screen.queryByText(/BNK_SECRET_MAKER_999/)).toBeNull();
    expect(
      screen.queryByText(/usr_maker_00000000-1111-2222-3333-444444444444/),
    ).toBeNull();
    const idCellText =
      screen.getByText("收款单 / 关联订单").closest("tr")?.textContent ?? "";
    expect(idCellText).toContain("收款");
    expect(idCellText).toContain("订单");
  });

  it("hides maker bank serial, amount, and raw UUID in BankClaimModal checker alert", () => {
    const preset = makePayment({
      amountCents: 612300,
      claimMakerBy: "usr_maker_99999999-aaaa-bbbb-cccc-dddddddddddd",
      claimMakerRef: "BNK_SECRET_CLAIM_888",
    });

    render(
      <ConsoleThemeProvider>
        <BankClaimModal
          open
          preset={preset}
          dualCheckThresholdCents={500000}
          onClose={vi.fn()}
          onSubmitClaim={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.getByText(/初核财务员已登记初核记录/)).toBeTruthy();
    expect(screen.queryByText(/BNK_SECRET_CLAIM_888/)).toBeNull();
    expect(
      screen.queryByText(/usr_maker_99999999-aaaa-bbbb-cccc-dddddddddddd/),
    ).toBeNull();
    expect(screen.queryByText(/¥6,123/)).toBeNull();
  });

  it("extracts refund hold cents and blocks PDF upload in InvoiceActionDrawer when refund is in progress", async () => {
    expect(extractOrderRefundHeldCents(null)).toBe(0);
    expect(
      extractOrderRefundHeldCents({ heldCents: { l1: 3000, l2: 2000 }, freightHeld: 500 }),
    ).toBe(5500);
    expect(extractOrderRefundHeldCents({ held: 4200 })).toBe(4200);

    vi.spyOn(httpClient, "request").mockResolvedValue({
      totalCents: 120000,
      refundBudget: { heldCents: { line_1: 20000 }, freightHeld: 1500 },
    } as never);
    const uploadSpy = vi.spyOn(httpClient, "uploadEvidence");

    render(
      <ConsoleThemeProvider>
        <QueryClientProvider client={makeQueryClient()}>
          <InvoiceActionDrawer
            userId="usr_fin_1"
            modal={{
              mode: "issue",
              item: makeInvoice(),
              defaultNo: "INV-20261225-001",
            }}
            isSpecial={false}
            onClose={vi.fn()}
            onNotify={vi.fn()}
            onOpenEvidencePdf={vi.fn().mockResolvedValue(undefined)}
          />
        </QueryClientProvider>
      </ConsoleThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("订单存在处理中的退款，暂不可开具发票")).toBeTruthy();
    });
    expect(screen.getByText(/¥215/)).toBeTruthy();
    const confirmBtn = screen.getByRole("button", { name: "确认开票" });
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(true);
    expect(uploadSpy).not.toHaveBeenCalled();
  });

  it("formats redFlushReason cleanly and guards REQUESTED row when activeRefundOrderIds matches", () => {
    expect(
      formatFinanceRedFlushReason(
        "订单退款触发待红冲:refund_as_87aaa602-1234-5678-90ab-cdef12345678",
      ),
    ).toBe("订单退款触发待红冲（关联退款单 #87AAA602）");
    expect(
      formatFinanceRedFlushReason(
        "订单退款触发待红冲:refund_as_87aaa602;订单退款触发待红冲:refund_as_87aaa602",
      ),
    ).toBe("订单退款触发待红冲（关联退款单 #87AAA602）");

    const requested = makeInvoice({ id: "inv_ord_hold1", orderId: "ord_hold1" });
    const redFlush = makeInvoice({
      id: "inv_ord_rf1",
      orderId: "ord_rf1",
      state: "RED_FLUSH_REQUIRED",
      invoiceNo: "INV-20261225-002",
      redFlushReason: "订单退款触发待红冲:refund_as_87aaa602-abcd",
    });

    render(
      <ConsoleThemeProvider>
        <InvoicesSection
          userId="usr_fin_1"
          visibleInvoices={[requested, redFlush]}
          activeRefundOrderIds={new Set(["ord_hold1"])}
          canReadPayments
          canVerify
          isMakerCheckerBlocked={() => false}
          onNotify={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.getByText("退款处理中，暂不可开票")).toBeTruthy();
    const issueBtn = screen.getByRole("button", { name: "上传开票" });
    expect((issueBtn as HTMLButtonElement).disabled).toBe(true);
    expect(
      screen.getByText(/订单退款触发待红冲（关联退款单 #87AAA602）/),
    ).toBeTruthy();
    expect(screen.queryByText(/refund_as_87aaa602-abcd/)).toBeNull();
  });

  it("renders full bank reference via CopyId full and distinguishes payment vs order IDs in PaymentsSection", () => {
    const payment = makePayment({
      state: "SUCCEEDED",
      providerTradeNo: "BNK20261225DRILL001",
      paidAt: "2026-12-25T06:56:00Z",
    });

    render(
      <ConsoleThemeProvider>
        <QueryClientProvider client={makeQueryClient()}>
          <CopyId id="BNK20261225DRILL001" full />
          <PaymentsSection
            userId="usr_fin_1"
            visiblePayments={[payment]}
            latestVoucherByPayment={new Map()}
            merchantNames={new Map([["mer_self", "平台自营店"]])}
            health={null}
            canVerify
            isMakerCheckerBlocked={() => false}
            onNotify={vi.fn()}
          />
        </QueryClientProvider>
      </ConsoleThemeProvider>,
    );

    expect(screen.getAllByText("BNK20261225DRILL001").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("收款").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("订单").length).toBeGreaterThanOrEqual(1);
    const timeEl = screen.getByText("2026-12-25 14:56");
    expect(timeEl.className).toContain("whitespace-nowrap");
  });

  it("cleans up raw buyer UUID and de***lf payee summary in OrderProcurementDocumentModal", async () => {
    const mockDoc: OrderProcurementDocumentResponseDTO = {
      documentNo: "DOC-ORD_SELF_1",
      antiCounterfeitSha256: "f".repeat(64),
      orderId: "ord_self_1",
      scene: "WHOLESALE",
      orderState: "ACTIVE",
      paymentState: "PAID",
      buyerId: "usr_a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      merchantId: "mer_self",
      sellerLegalName: "义乌自营贸易有限公司",
      shopName: "平台自营仓",
      sellerType: "SELF_OPERATED",
      payeeRefSummary: "de***lf",
      taxPromise: {
        supportedInvoiceTypes: ["NORMAL", "SPECIAL"],
        priceTaxInclusive: true,
        freightInvoicable: true,
        issueLeadDays: 5,
      },
      taxPromiseSummary: "报价含税 · 支持增值税普票/专票",
      lines: [],
      goodsCents: 10000,
      freightCents: 0,
      totalCents: 10000,
      refundedCents: 0,
      netPaidCents: 10000,
      deliveryMethod: "SHIP",
      fulfillmentModesSummary: "COMPANY_WAREHOUSE",
      orderCreatedAt: "2026-12-25T06:00:00Z",
      generatedAt: "2026-12-25T06:10:00Z",
    };
    vi.spyOn(httpClient, "request").mockResolvedValue(mockDoc);

    render(
      <ConsoleThemeProvider>
        <OrderProcurementDocumentModal
          orderId="ord_self_1"
          surface="platform"
          onClose={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/DOC-ORD_SELF_1/)).toBeTruthy();
    });
    expect(screen.getByText("采购账号 #A1B2C3D4")).toBeTruthy();
    expect(
      screen.queryByText(/usr_a1b2c3d4-e5f6-7890-abcd-ef1234567890/),
    ).toBeNull();
    expect(screen.getByText("平台自营结算户（默认收款户）")).toBeTruthy();
    expect(screen.queryByText("de***lf")).toBeNull();
  });
});
