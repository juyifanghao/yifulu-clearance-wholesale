import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BankClaimModal } from "../src/components/BankClaimModal";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { resolveAccessContext } from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { PlatformFinancePage } from "../src/pages/PlatformFinancePage";
import { InvoicesSection } from "../src/pages/finance/InvoicesSection";
import { PaymentsSection } from "../src/pages/finance/PaymentsSection";
import { filterFinanceViews } from "../src/pages/finance/financePageModel";
import { BankVerificationDrawer } from "../src/pages/finance/payments/BankVerificationDrawer";
import { PaymentActionModals } from "../src/pages/finance/payments/PaymentActionModals";
import {
  buildBankVerificationCommandPayload,
  createInitialBankVerificationDraft,
} from "../src/pages/finance/payments/paymentsVerificationModel";
import { ReconciliationDetailDrawer } from "../src/pages/finance/reconciliation/ReconciliationDetailDrawer";
import { filterOrders } from "../src/pages/management/orders/ordersPageModel";
import { BuyerSecurityModal } from "../src/pages/storefront/buyer-center/BuyerSecurityModal";
import { api } from "../src/services/api";
import { httpClient } from "../src/services/httpClient";
import type {
  HealthStatus,
  LiveUser,
  Order,
  PlatformInvoiceItem,
  PlatformPaymentItem,
  PlatformReconciliationItem,
  PlatformRefundItem,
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

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeQc() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
}

const HEALTH_WITH_WECHAT: HealthStatus = {
  status: "ok",
  liveMode: false,
  wechatPayments: true,
  wechatPaySimulator: true,
  bankDualCheckThresholdCents: 500000,
} as HealthStatus;

const FINANCE_USER: LiveUser = {
  id: "usr_fin_738",
  login: "finance_738",
  roles: ["PLATFORM_FINANCE"],
  permissions: [
    "platform.payment.verify",
    "platform.reconciliation.read",
    "platform.order.read",
  ],
  merchants: [],
  suppliers: [],
};

const FINANCE_ACCESS = resolveAccessContext({
  sessionChecking: false,
  workspace: "platform",
  liveUser: FINANCE_USER,
  currentMerchant: null,
});

describe("#738 & #739: PaymentsSection late refunded exception status & WeChat CLOSING close flow", () => {
  it("shows REFUNDED_EXCEPTION (not green 已到账) after late refund completes and excludes exception payments from 已到账 count", () => {
    const qc = makeQc();
    const payments: PlatformPaymentItem[] = [
      {
        id: "pay_normal_01",
        orderId: "ord_normal_01",
        ownerId: "usr_buyer_1",
        merchantId: "mer_1",
        channel: "BANK",
        state: "SUCCEEDED",
        amountCents: 12000,
        refundedCents: 0,
        payeeRef: "payee_1",
        providerTradeNo: "BANK_OK_01",
        paidAt: "2026-12-16T01:00:00Z",
      },
      {
        id: "pay_late_refunded_01",
        orderId: "ord_late_01",
        ownerId: "usr_buyer_2",
        merchantId: "mer_1",
        channel: "BANK",
        state: "SUCCEEDED",
        amountCents: 35000,
        refundedCents: 35000,
        payeeRef: "payee_1",
        providerTradeNo: "BANK_LATE_01",
        paidAt: "2026-12-16T02:00:00Z",
      },
    ];
    // Order transitioned to CANCELLED after exception refund completed
    const orderStateById = new Map<string, string>([
      ["ord_normal_01", "ACTIVE"],
      ["ord_late_01", "CANCELLED"],
    ]);
    const lateRefundByOrderId = new Map<string, PlatformRefundItem>([
      [
        "ord_late_01",
        {
          id: "late_ref_01",
          orderId: "ord_late_01",
          paymentId: "pay_late_refunded_01",
          ownerId: "usr_buyer_2",
          merchantId: "mer_1",
          amountCents: 35000,
          state: "SUCCEEDED",
          createdAt: "2026-12-16T02:10:00Z",
        },
      ],
    ]);

    render(
      <ConsoleThemeProvider>
        <QueryClientProvider client={qc}>
          <PaymentsSection
            userId="usr_fin_738"
            visiblePayments={payments}
            latestVoucherByPayment={new Map()}
            orderStateById={orderStateById}
            lateRefundByOrderId={lateRefundByOrderId}
            merchantNames={new Map([["mer_1", "自营一店"]])}
            health={HEALTH_WITH_WECHAT}
            canVerify
            isMakerCheckerBlocked={() => false}
            onNotify={vi.fn()}
          />
        </QueryClientProvider>
      </ConsoleThemeProvider>,
    );

    // 1. REFUNDED_EXCEPTION tag ("异常已退回") is rendered instead of green 已到账
    expect(screen.getByText("异常已退回")).toBeTruthy();
    // 2. Capsule counts: 已到账 only counts normal payment (1), 逾期到账 counts late exception (1)
    expect(screen.getByRole("button", { name: "已到账（1）" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "逾期到账（1）" })).toBeTruthy();

    // 3. Filtering by 已到账 excludes the refunded exception payment
    fireEvent.click(screen.getByRole("button", { name: "已到账（1）" }));
    expect(screen.queryByText("异常已退回")).toBeNull();
  });

  it("includes WECHAT CLOSING payments in 待核实关单 and allows calling POST /api/wechat/close", async () => {
    const qc = makeQc();
    const requestSpy = vi
      .spyOn(httpClient, "request")
      .mockResolvedValue({ id: "ord_wx_closing_1", state: "CANCELLED" } as never);
    const onNotify = vi.fn();

    const payments: PlatformPaymentItem[] = [
      {
        id: "pay_wx_closing_1",
        orderId: "ord_wx_closing_1",
        ownerId: "usr_buyer_wx",
        merchantId: "mer_1",
        channel: "WECHAT",
        state: "PENDING",
        amountCents: 8800,
        refundedCents: 0,
        payeeRef: "payee_wx_1",
      },
    ];
    const orderStateById = new Map<string, string>([
      ["ord_wx_closing_1", "CLOSING"],
    ]);

    render(
      <ConsoleThemeProvider>
        <QueryClientProvider client={qc}>
          <PaymentsSection
            userId="usr_fin_738"
            visiblePayments={payments}
            latestVoucherByPayment={new Map()}
            orderStateById={orderStateById}
            lateRefundByOrderId={new Map()}
            merchantNames={new Map([["mer_1", "自营一店"]])}
            health={HEALTH_WITH_WECHAT}
            canVerify
            isMakerCheckerBlocked={() => false}
            onNotify={onNotify}
          />
        </QueryClientProvider>
      </ConsoleThemeProvider>,
    );

    expect(screen.getByRole("button", { name: "待核实关单（1）" })).toBeTruthy();
    expect(screen.queryByText("待买家付款")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "待核实关单（1）" }));
    fireEvent.click(screen.getByRole("button", { name: "查单并关单" }));
    fireEvent.click(screen.getByRole("button", { name: "确认查单并关单" }));

    await waitFor(() => {
      expect(requestSpy).toHaveBeenCalledWith(
        "/api/wechat/close",
        {
          method: "POST",
          body: JSON.stringify({ paymentId: "pay_wx_closing_1" }),
        },
        { surface: "platform" },
      );
    });
    expect(onNotify).toHaveBeenCalledWith(
      expect.stringContaining("释放"),
      "success",
    );
  });
});

describe("#741: Finance forms reject over-length references instead of silently truncating and clear errors on change", () => {
  it("buildBankVerificationCommandPayload rejects >160 char bankReference and >500 char note without .slice()", () => {
    const payment = {
      id: "pay_1",
      orderId: "ord_1",
      amountCents: 10000,
      payeeRef: "payee_1",
    } as PlatformPaymentItem;
    const voucher = { id: "vou_1" } as PlatformVoucherItem;

    const tooLongRef = buildBankVerificationCommandPayload(payment, voucher, {
      ...createInitialBankVerificationDraft({
        bankAmountYuan: "100.00",
        bankReceivedAt: "2026-12-16T08:00:00",
      }),
      bankApprove: true,
      bankReference: "R".repeat(185),
    });
    expect(tooLongRef.ok).toBe(false);
    if (!tooLongRef.ok) {
      expect(tooLongRef.error).toContain("160");
    }

    const tooLongNote = buildBankVerificationCommandPayload(payment, voucher, {
      ...createInitialBankVerificationDraft({
        bankAmountYuan: "100.00",
        bankReceivedAt: "2026-12-16T08:00:00",
      }),
      bankApprove: true,
      bankReference: "BANK_REF_OK",
      bankNote: "N".repeat(505),
    });
    expect(tooLongNote.ok).toBe(false);
    if (!tooLongNote.ok) {
      expect(tooLongNote.error).toContain("500");
    }
  });

  it("BankVerificationDrawer clears stale validation error immediately when user edits field", async () => {
    const target = {
      payment: {
        id: "pay_v_1",
        orderId: "ord_v_1",
        ownerId: "usr_b",
        merchantId: "mer_1",
        channel: "BANK",
        state: "PENDING",
        amountCents: 10000,
        refundedCents: 0,
        payeeRef: "payee_1",
      } as PlatformPaymentItem,
      voucher: {
        id: "vou_v_1",
        paymentId: "pay_v_1",
        orderId: "ord_v_1",
        state: "SUBMITTED",
        evidenceIds: [],
      } as PlatformVoucherItem,
      initialDraft: createInitialBankVerificationDraft({
        bankApprove: true,
        bankReference: "",
        bankAmountYuan: "100.00",
        bankReceivedAt: "2026-12-16T08:00:00",
      }),
    };

    const onSubmitVerify = vi.fn();
    render(
      <ConsoleThemeProvider>
        <BankVerificationDrawer
          target={target}
          merchantNames={new Map()}
          busy={false}
          submitError=""
          onClose={vi.fn()}
          onSubmitVerify={onSubmitVerify}
        />
      </ConsoleThemeProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "确认到账并放行订单" }));
    expect(screen.getByText(/核验通过请填写企业网银到账回单流水号/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("企业网银回单流水号"), {
      target: { value: "BANK_VALID_001" },
    });
    expect(screen.queryByText(/核验通过请填写企业网银到账回单流水号/)).toBeNull();
  });

  it("BankClaimModal rejects >160 char bankRef without truncating and clears error on edit", () => {
    const onSubmitClaim = vi.fn();
    render(
      <ConsoleThemeProvider>
        <BankClaimModal
          open
          preset={{
            id: "pay_c_1",
            orderId: "ord_c_1",
            ownerId: "usr_b",
            merchantId: "mer_1",
            channel: "BANK",
            state: "PENDING",
            amountCents: 10000,
            refundedCents: 0,
            payeeRef: "payee_1",
          }}
          onClose={vi.fn()}
          onSubmitClaim={onSubmitClaim}
        />
      </ConsoleThemeProvider>,
    );

    fireEvent.change(screen.getByLabelText("企业网银回单流水号"), {
      target: { value: "B".repeat(183) },
    });
    fireEvent.change(screen.getByLabelText("实际到账金额（元）"), {
      target: { value: "100.00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确认登记银行到账" }));

    expect(screen.getByText(/最多 160 个字符/)).toBeTruthy();
    expect(onSubmitClaim).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("企业网银回单流水号"), {
      target: { value: "BANK_CLAIM_OK" },
    });
    expect(screen.queryByText(/最多 160 个字符/)).toBeNull();
  });

  it("PaymentActionModals closeUnpaid rejects >200 char reference without truncating and clears error on edit", () => {
    const qc = makeQc();
    const cmdSpy = vi.spyOn(httpClient, "command");
    render(
      <ConsoleThemeProvider>
        <QueryClientProvider client={qc}>
          <PaymentActionModals
            userId="usr_fin_738"
            testModal={null}
            closeModal={{
              id: "pay_close_1",
              orderId: "ord_close_1",
              ownerId: "usr_b",
              merchantId: "mer_1",
              channel: "BANK",
              state: "PENDING",
              amountCents: 5000,
              refundedCents: 0,
              payeeRef: "payee_1",
            }}
            wechatCloseModal={null}
            reverseModal={null}
            onCloseTest={vi.fn()}
            onCloseUnpaid={vi.fn()}
            onCloseWechatClose={vi.fn()}
            onCloseReverse={vi.fn()}
            onNotify={vi.fn()}
          />
        </QueryClientProvider>
      </ConsoleThemeProvider>,
    );

    fireEvent.change(screen.getByLabelText("未到账核实凭据"), {
      target: { value: "核".repeat(225) },
    });
    fireEvent.click(screen.getByRole("button", { name: "确认未付并关单" }));
    expect(screen.getByText(/最多 200 个字符/)).toBeTruthy();
    expect(cmdSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("未到账核实凭据"), {
      target: { value: "已核对网银流水确认未入账" },
    });
    expect(screen.queryByText(/最多 200 个字符/)).toBeNull();
  });
});

describe("#742: Finance reconciliation channelFilter and leading-# short ID search", () => {
  it("filters reconciliations by channelFilter and matches leading-# short IDs in finance and platform orders", () => {
    const recs: PlatformReconciliationItem[] = [
      {
        id: "rec_wx_2ddc3ff4",
        merchantId: "mer_1",
        channel: "WECHAT",
        status: "MATCHED",
        sourceReference: "WX_STMT_1",
        mismatches: [],
        comparedRows: 1,
        createdAt: "2026-12-16T01:00:00Z",
      },
      {
        id: "rec_bank_99999999",
        merchantId: "mer_1",
        channel: "BANK",
        status: "MATCHED",
        sourceReference: "BANK_STMT_1",
        mismatches: [],
        comparedRows: 1,
        createdAt: "2026-12-16T01:00:00Z",
      },
    ];
    const views = filterFinanceViews({
      payments: [
        {
          id: "pay_2ddc3ff4",
          orderId: "ord_2ddc3ff4",
          ownerId: "u1",
          merchantId: "mer_1",
          channel: "WECHAT",
          state: "SUCCEEDED",
          amountCents: 1000,
          refundedCents: 0,
          payeeRef: "p1",
        },
      ],
      refunds: [],
      reconciliations: recs,
      invoices: [],
      wechatShippings: [],
      paymentById: new Map(),
      merchantNames: new Map(),
      query: "#2DDC3FF4",
      channelFilter: "WECHAT",
    });
    expect(views.visibleReconciliations.map((r) => r.id)).toEqual([
      "rec_wx_2ddc3ff4",
    ]);
    expect(views.visiblePayments.map((p) => p.id)).toEqual(["pay_2ddc3ff4"]);

    const orders: Order[] = [
      {
        id: "ord_2ddc3ff4",
        buyer: "张采购",
        merchant: "自营店",
        item: "测试货品",
        mode: "wholesale",
        state: "ACTIVE",
        status: "待发货",
        amount: 100,
        createdAt: "2026-12-16T01:00:00Z",
      } as Order,
    ];
    expect(
      filterOrders(orders, { tab: "ALL", scene: "全部板块", query: "#2DDC3FF4" }),
    ).toHaveLength(1);
  });
});

describe("#743: Invoice PDF preview no-double-download, ReconciliationDetailDrawer yuan formatting, and cold-500 table errors", () => {
  it("opens invoice PDF in new tab without noopener-induced duplicate fallback download", async () => {
    const qc = makeQc();
    vi.spyOn(api, "fetchEvidenceObjectUrl").mockResolvedValue("blob:https://example.test/inv-pdf");
    const fakeWin = { opener: window } as unknown as Window;
    const openSpy = vi.spyOn(window, "open").mockReturnValue(fakeWin);
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const invoice: PlatformInvoiceItem = {
      id: "inv_743_1",
      orderId: "ord_743_1",
      ownerId: "usr_b",
      merchantId: "mer_1",
      issuerMode: "PLATFORM_SELF_OPERATED",
      invoiceType: "ORDINARY",
      title: "测试企业有限公司",
      amountCents: 57000,
      state: "ISSUED",
      invoiceNo: "INV-743-01",
      evidenceId: "ev_inv_pdf_1",
      createdAt: "2026-12-16T01:00:00Z",
    };

    render(
      <ConsoleThemeProvider>
        <QueryClientProvider client={qc}>
          <InvoicesSection
            userId="usr_fin_738"
            visibleInvoices={[invoice]}
            canReadPayments
            canVerify
            isMakerCheckerBlocked={() => false}
            onNotify={vi.fn()}
          />
        </QueryClientProvider>
      </ConsoleThemeProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "查看蓝票" }));

    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(
        "blob:https://example.test/inv-pdf",
        "_blank",
      );
    });
    expect(fakeWin.opener).toBeNull();
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it("renders ReconciliationDetailDrawer mismatches without raw enum string and formats ledger amounts in yuan", async () => {
    vi.spyOn(httpClient, "request").mockResolvedValue({
      id: "pay_ord_743",
      orderId: "ord_743",
      providerTradeNo: "WX_TRADE_743",
      amountCents: 57000,
      refundedCents: 1200,
    } as never);

    const recon: PlatformReconciliationItem = {
      id: "rec_743_1",
      merchantId: "mer_1",
      channel: "WECHAT",
      status: "MISMATCH_DETECTED",
      sourceReference: "WX_STMT_743",
      mismatches: ["EXTERNAL_MISSING:pay_ord_743"],
      comparedRows: 1,
      comparedPayments: 1,
      comparedRefunds: 0,
      createdAt: "2026-12-16T01:00:00Z",
    };

    render(
      <ConsoleThemeProvider>
        <ReconciliationDetailDrawer
          detailRecon={recon}
          merchantNames={new Map([["mer_1", "自营一店"]])}
          onClose={vi.fn()}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.queryByText("EXTERNAL_MISSING:pay_ord_743")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "查看当前账务流水" }));

    await waitFor(() => {
      expect(screen.getByText(/本地支付金额：¥570/)).toBeTruthy();
      expect(screen.getByText(/当前累计退款：¥12/)).toBeTruthy();
    });
    expect(screen.queryByText(/57000 分/)).toBeNull();
  });

  it("renders cold-500 error card and dash tab count on Finance Tabs 1-4 instead of fake empty (0)", async () => {
    const qc = createAppQueryClient();
    vi.spyOn(api, "health").mockResolvedValue(HEALTH_WITH_WECHAT);
    vi.spyOn(httpClient, "request").mockRejectedValue(
      Object.assign(new Error("Internal Server Error"), { status: 500 }),
    );
    vi.spyOn(httpClient, "queryPage").mockRejectedValue(
      Object.assign(new Error("Internal Server Error"), { status: 500 }),
    );

    render(
      <ConsoleThemeProvider>
        <QueryClientProvider client={qc}>
          <PlatformFinancePage
            merchants={[]}
            access={FINANCE_ACCESS}
            liveUserId="usr_fin_738"
            onNotify={vi.fn()}
          />
        </QueryClientProvider>
      </ConsoleThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("收款核验 (—)")).toBeTruthy();
      expect(screen.getByText("退款执行 (—)")).toBeTruthy();
      expect(screen.getByText("对账记录 (—)")).toBeTruthy();
      expect(screen.getByText("自营开票 (—)")).toBeTruthy();
      expect(screen.getByText("读取收款核验列表失败")).toBeTruthy();
    });
    expect(screen.queryByText("暂无匹配收款单记录")).toBeNull();
  });
});

describe("#744: BuyerSecurityModal accepts 8~11 char two-class buyer passwords", () => {
  it("allows 9-char mixed buyer password (NewPass99) in BuyerSecurityModal change-password flow", async () => {
    const changeSpy = vi
      .spyOn(httpClient, "changePassword")
      .mockResolvedValue({ token: "tok_new", userId: "usr_b_744" } as never);
    const onNotify = vi.fn();

    render(
      <BuyerSecurityModal
        open
        accountLogin="reg_buyer_8char"
        onClose={vi.fn()}
        onNotify={onNotify}
      />,
    );

    fireEvent.change(screen.getByLabelText("当前登录密码"), {
      target: { value: "Reg88abc" },
    });
    fireEvent.change(screen.getByLabelText("新登录密码"), {
      target: { value: "NewPass99" },
    });
    fireEvent.change(screen.getByLabelText("确认新登录密码"), {
      target: { value: "NewPass99" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确认修改密码" }));

    await waitFor(() => {
      expect(changeSpy).toHaveBeenCalledWith(
        { currentPassword: "Reg88abc", newPassword: "NewPass99" },
        { surface: "buyer" },
      );
    });
    expect(onNotify).toHaveBeenCalled();
  });
});
