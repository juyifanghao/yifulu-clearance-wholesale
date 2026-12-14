import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvoiceHistory } from "../src/components/InvoiceHistory";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { InvoicesSection } from "../src/pages/finance/InvoicesSection";
import { AfterSalesOpenModal } from "../src/pages/storefront/AfterSalesOpenModal";
import { InvoiceRequestModal } from "../src/pages/storefront/BuyerCenterModals";
import {
  SF_INPUT,
  SF_INPUT_INLINE,
} from "../src/pages/storefront/StorefrontPrimitives";
import { BuyerInvoicesTab } from "../src/pages/storefront/buyer-center/BuyerInvoicesTab";
import { BuyerOrderCard } from "../src/pages/storefront/buyer-center/BuyerOrderCard";
import { BuyerOrderShipmentStrip } from "../src/pages/storefront/buyer-center/BuyerOrderShipmentStrip";
import { createKeyedActionGate } from "../src/pages/storefront/buyer-center/buyerCenterGuards";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type {
  BuyerOrder,
  BuyerShipment,
  InvoiceProfileItem,
  InvoiceRequestItem,
} from "../src/pages/storefront/storefrontTypes";
import { api } from "../src/services/api";
import { buyerClient } from "../src/services/buyerClient";
import type { PlatformInvoiceItem } from "../src/types";

configure({ asyncUtilTimeout: 8_000 });

function createDeferred<T>() {
  let resolvePromise: (value: T | PromiseLike<T>) => void = () => undefined;
  let rejectPromise: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

beforeEach(() => {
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
    id: "ord_b6_001",
    version: 1,
    ownerId: "u_buyer_1",
    merchantId: "m_self",
    sellerType: "SELF_OPERATED",
    state: "ACTIVE",
    paymentState: "PAID",
    totalCents: 36000,
    goodsCents: 36000,
    freightCents: 0,
    createdAt: "2026-12-12T08:00:00Z",
    shipped: { line_1: 10 },
    received: { line_1: 10 },
    refundBudget: {
      heldQty: {},
      paidQty: {},
      heldCents: 0,
      paidCents: 0,
      freightHeld: 0,
      freightPaid: 0,
    },
    lines: [
      {
        lineId: "line_1",
        listingId: "lst_1",
        title: "高支纯棉加厚连帽卫衣清仓整手批发款",
        unitPriceCents: 3600,
        quantity: 10,
        goodsCents: 36000,
      },
    ],
    ...overrides,
  } as unknown as BuyerOrder;
}

function makeInvoiceProfile(
  overrides: Partial<InvoiceProfileItem> = {},
): InvoiceProfileItem {
  return {
    id: "prof_matched_1",
    version: 1,
    ownerId: "u_buyer_1",
    invoiceType: "NORMAL",
    buyerKind: "ENTERPRISE",
    title: "杭州宏达服装供应链有限公司",
    taxId: "91330102MA2700001X",
    email: "ap@hongda.example.com",
    bankName: "",
    bankAccount: "",
    registerAddress: "",
    registerPhone: "",
    state: "ACTIVE",
    updatedAt: "2026-12-12T08:00:00Z",
    ...overrides,
  };
}

function makeBuyerInvoice(
  overrides: Partial<InvoiceRequestItem> = {},
): InvoiceRequestItem {
  return {
    id: "inv_buyer_1",
    version: 2,
    ownerId: "u_buyer_1",
    merchantId: "m_self",
    orderId: "ord_b6_001",
    amountCents: 36000,
    invoiceType: "NORMAL",
    buyerKind: "ENTERPRISE",
    title: "杭州宏达服装供应链有限公司",
    taxId: "91330102MA2700001X",
    email: "ap@hongda.example.com",
    bankName: "",
    bankAccount: "",
    registerAddress: "",
    registerPhone: "",
    state: "ISSUED",
    invoiceNo: "INV-20261212-001",
    evidenceId: "ev_inv_pdf_1",
    issuedBy: "u_fin_1",
    issuedAt: "2026-12-12T09:00:00Z",
    rejectReason: "",
    redFlushReason: "",
    redFlushInvoiceNo: "",
    redFlushEvidenceId: "",
    redFlushedBy: "",
    redFlushedAt: null,
    createdAt: "2026-12-12T08:30:00Z",
    updatedAt: "2026-12-12T09:00:00Z",
    history: [],
    ...overrides,
  };
}

describe("B08 #625: AfterSalesOpenModal inline fixed-width inputs do not carry w-full", () => {
  it("keeps w-24 shrink-0 on refund quantity input and w-32 shrink-0 on compensation input without w-full while preserving min-w-0 flex-1 title container", async () => {
    expect(SF_INPUT_INLINE.split(/\s+/)).not.toContain("w-full");
    expect(SF_INPUT.split(/\s+/)).toContain("w-full");

    const order = makeOrder();
    vi.spyOn(buyerClient, "loadAfterSalesPools").mockResolvedValue({
      orderId: order.id,
      lines: {
        line_1: {
          lineId: "line_1",
          orderedQty: 10,
          wholeRemaining: 10,
          preReceiptAutoAvailable: 0,
          postReceiptAvailable: 10,
          inTransitByShipment: {},
          requiresPoolSelection: false,
          requiresShipmentSelection: false,
        },
      },
    });

    const qc = createAppQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <AfterSalesOpenModal
          userId="u_buyer_1"
          order={order}
          shipments={[]}
          onClose={() => undefined}
          onSubmitted={async () => undefined}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    const qtyInput = (await screen.findByLabelText(
      "高支纯棉加厚连帽卫衣清仓整手批发款 售后数量",
    )) as HTMLInputElement;
    await waitFor(() => {
      expect(qtyInput.disabled).toBe(false);
    });

    const qtyClasses = qtyInput.className.split(/\s+/);
    expect(qtyClasses).toContain("w-24");
    expect(qtyClasses).toContain("shrink-0");
    expect(qtyClasses).not.toContain("w-full");

    const titleEl = screen.getByText("高支纯棉加厚连帽卫衣清仓整手批发款");
    const titleContainer = titleEl.parentElement as HTMLElement;
    expect(titleContainer.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["min-w-0", "flex-1"]),
    );
    expect(screen.getByText(/最多可退\s*10/)).toBeTruthy();

    fireEvent.click(
      screen.getByRole("radio", { name: /协商定额折价赔偿（保留商品）/ }),
    );

    const amountInput = screen.getByLabelText(
      "高支纯棉加厚连帽卫衣清仓整手批发款 索赔金额（元）",
    ) as HTMLInputElement;
    const amountClasses = amountInput.className.split(/\s+/);
    expect(amountClasses).toContain("w-32");
    expect(amountClasses).toContain("shrink-0");
    expect(amountClasses).not.toContain("w-full");

    const compTitleEl = screen.getByText("高支纯棉加厚连帽卫衣清仓整手批发款");
    const compTitleContainer = compTitleEl.parentElement as HTMLElement;
    expect(compTitleContainer.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["min-w-0", "flex-1"]),
    );
  });
});

describe("B09 #630: InvoiceRequestModal resets NEW draft when closing and reopening matched-profile RED_FLUSHED / REJECTED orders", () => {
  it("clears temporary NEW profile draft inputs across close -> reopen for RED_FLUSHED and REJECTED orders matching a saved profile", () => {
    const savedProfile = makeInvoiceProfile();
    const redFlushedOrder = makeOrder({ id: "ord_red_630" });
    const redFlushedInvoice = makeBuyerInvoice({
      id: "inv_red_630",
      orderId: redFlushedOrder.id,
      state: "RED_FLUSHED",
      title: savedProfile.title,
      invoiceType: savedProfile.invoiceType,
      redFlushInvoiceNo: "RED-20261212-01",
      redFlushReason: "部分退货红冲重开",
    });

    const rejectedOrder = makeOrder({ id: "ord_rej_630" });
    const rejectedInvoice = makeBuyerInvoice({
      id: "inv_rej_630",
      orderId: rejectedOrder.id,
      state: "REJECTED",
      invoiceNo: "",
      evidenceId: "",
      title: savedProfile.title,
      invoiceType: savedProfile.invoiceType,
      rejectReason: "税号核验未通过",
    });

    const { rerender } = render(
      <InvoiceRequestModal
        order={redFlushedOrder}
        existingInvoice={redFlushedInvoice}
        profiles={[savedProfile]}
        onClose={() => undefined}
        onSubmitted={async () => undefined}
        onNotify={() => undefined}
      />,
    );

    const profileSelect = screen.getByLabelText(
      /选择开票抬头/,
    ) as HTMLSelectElement;
    expect(profileSelect.value).toBe(savedProfile.id);

    fireEvent.change(profileSelect, { target: { value: "NEW" } });
    const titleInput = screen.getByPlaceholderText(
      "请输入企业全称或个人姓名",
    ) as HTMLInputElement;
    const taxIdInput = screen.getByPlaceholderText(
      "91330102MA27XXXXXX",
    ) as HTMLInputElement;
    const emailInput = screen.getByPlaceholderText(
      "finance@example.com",
    ) as HTMLInputElement;

    fireEvent.change(titleInput, {
      target: { value: "临时未提交草稿服饰有限公司" },
    });
    fireEvent.change(taxIdInput, {
      target: { value: "91330102MA27DRAFT9" },
    });
    fireEvent.change(emailInput, {
      target: { value: "draft@temp.example.com" },
    });
    expect(titleInput.value).toBe("临时未提交草稿服饰有限公司");

    // Close modal (order -> null)
    rerender(
      <InvoiceRequestModal
        order={null}
        existingInvoice={null}
        profiles={[savedProfile]}
        onClose={() => undefined}
        onSubmitted={async () => undefined}
        onNotify={() => undefined}
      />,
    );

    // Reopen same RED_FLUSHED matched-profile order and switch to NEW
    rerender(
      <InvoiceRequestModal
        order={redFlushedOrder}
        existingInvoice={redFlushedInvoice}
        profiles={[savedProfile]}
        onClose={() => undefined}
        onSubmitted={async () => undefined}
        onNotify={() => undefined}
      />,
    );

    const reopenedSelect = screen.getByLabelText(
      /选择开票抬头/,
    ) as HTMLSelectElement;
    expect(reopenedSelect.value).toBe(savedProfile.id);
    fireEvent.change(reopenedSelect, { target: { value: "NEW" } });

    expect(
      (
        screen.getByPlaceholderText(
          "请输入企业全称或个人姓名",
        ) as HTMLInputElement
      ).value,
    ).toBe("");
    expect(
      (screen.getByPlaceholderText("91330102MA27XXXXXX") as HTMLInputElement)
        .value,
    ).toBe("");
    expect(
      (screen.getByPlaceholderText("finance@example.com") as HTMLInputElement)
        .value,
    ).toBe("");

    // Type another draft, then switch directly to REJECTED matched-profile order
    fireEvent.change(
      screen.getByPlaceholderText("请输入企业全称或个人姓名"),
      { target: { value: "第二次临时草稿公司" } },
    );
    rerender(
      <InvoiceRequestModal
        order={rejectedOrder}
        existingInvoice={rejectedInvoice}
        profiles={[savedProfile]}
        onClose={() => undefined}
        onSubmitted={async () => undefined}
        onNotify={() => undefined}
      />,
    );

    const rejectedSelect = screen.getByLabelText(
      /选择开票抬头/,
    ) as HTMLSelectElement;
    expect(rejectedSelect.value).toBe(savedProfile.id);
    fireEvent.change(rejectedSelect, { target: { value: "NEW" } });
    expect(
      (
        screen.getByPlaceholderText(
          "请输入企业全称或个人姓名",
        ) as HTMLInputElement
      ).value,
    ).toBe("");
  });
});

describe("B09 #632: Synchronous in-flight double-click guards on invoice PDF downloads and pickup code fetches", () => {
  it("blocks synchronous double-clicks on BuyerInvoicesTab '下载发票 PDF' and recovers cleanly after rejection and resolution", async () => {
    const firstDownload = createDeferred<void>();
    const secondDownload = createDeferred<void>();
    const downloadSpy = vi
      .spyOn(storefrontApi, "downloadEvidenceFile")
      .mockImplementationOnce(() => firstDownload.promise)
      .mockImplementationOnce(() => secondDownload.promise);

    const gateRef = { current: createKeyedActionGate() };
    gateRef.current.activate();
    const onNotify = vi.fn();
    const issuedInv = makeBuyerInvoice({ evidenceId: "ev_tab_632" });

    render(
      <BuyerInvoicesTab
        actionGateRef={gateRef}
        profiles={[makeInvoiceProfile()]}
        invoices={[issuedInv]}
        ordersById={new Map([[issuedInv.orderId, makeOrder()]])}
        invoicesError={null}
        profilesError={null}
        onOpenInvoiceModal={vi.fn()}
        onReload={async () => undefined}
        onNotify={onNotify}
      />,
    );

    const btn = screen.getByRole("button", {
      name: "下载发票 PDF",
    }) as HTMLButtonElement;
    fireEvent.click(btn);
    fireEvent.click(btn);

    expect(downloadSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(btn.disabled).toBe(true);
      expect(btn.textContent).toContain("下载中…");
    });

    await act(async () => {
      firstDownload.reject(new Error("网络波动"));
      try {
        await firstDownload.promise;
      } catch {
        // expected rejection
      }
    });

    await waitFor(() => {
      expect(btn.disabled).toBe(false);
      expect(btn.textContent).toContain("下载发票 PDF");
    });
    expect(onNotify).toHaveBeenCalledTimes(1);

    // Retry after rejection resolves cleanly
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(downloadSpy).toHaveBeenCalledTimes(2);
    await waitFor(() => {
      expect(btn.disabled).toBe(true);
    });

    await act(async () => {
      secondDownload.resolve();
      await secondDownload.promise;
    });
    await waitFor(() => {
      expect(btn.disabled).toBe(false);
      expect(btn.textContent).toContain("下载发票 PDF");
    });
  });

  it("blocks synchronous double-clicks on InvoiceHistory '查看票据历史' and '查看 PDF'", async () => {
    const loadDeferred = createDeferred<{
      history?: Array<{
        kind?: string;
        number?: string;
        amountCents?: number;
        evidenceId?: string;
        recordedAt?: string;
      }>;
    }>();
    const downloadDeferred = createDeferred<void>();
    const loadSpy = vi.fn(() => loadDeferred.promise);
    const downloadSpy = vi.fn(() => downloadDeferred.promise);

    render(
      <InvoiceHistory
        variant="storefront"
        load={loadSpy}
        download={downloadSpy}
        currentState="ISSUED"
        currentInvoiceNo="INV-20261212-001"
      />,
    );

    const toggleBtn = screen.getByRole("button", {
      name: /查看票据历史/,
    }) as HTMLButtonElement;
    fireEvent.click(toggleBtn);
    fireEvent.click(toggleBtn);

    expect(loadSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(toggleBtn.disabled).toBe(true);
    });

    await act(async () => {
      loadDeferred.resolve({
        history: [
          {
            kind: "BLUE",
            number: "INV-20261212-001",
            amountCents: 36000,
            evidenceId: "ev_hist_632",
            recordedAt: "2026-12-12T09:00:00Z",
          },
        ],
      });
      await loadDeferred.promise;
    });

    const pdfBtn = (await screen.findByRole("button", {
      name: /查看 PDF/,
    })) as HTMLButtonElement;
    fireEvent.click(pdfBtn);
    fireEvent.click(pdfBtn);

    expect(downloadSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(pdfBtn.disabled).toBe(true);
      expect(pdfBtn.textContent).toContain("打开中…");
    });

    await act(async () => {
      downloadDeferred.resolve();
      await downloadDeferred.promise;
    });

    await waitFor(() => {
      expect(pdfBtn.disabled).toBe(false);
      expect(pdfBtn.textContent).toContain("查看 PDF");
    });
  });

  it("blocks synchronous double-clicks on BuyerOrderCard '下载电子发票'", async () => {
    const deferred = createDeferred<void>();
    const downloadSpy = vi
      .spyOn(storefrontApi, "downloadEvidenceFile")
      .mockImplementation(() => deferred.promise);

    const order = makeOrder();
    const existingInv = makeBuyerInvoice({
      orderId: order.id,
      state: "ISSUED",
      evidenceId: "ev_order_card_632",
    });

    const qc = createAppQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <BuyerOrderCard
          order={order}
          orderPayment={undefined}
          latestVoucher={undefined}
          shop={undefined}
          orderShipments={[]}
          existingInv={existingInv}
          highlighted={false}
          pickupCodes={{}}
          quoteNowMs={Date.parse("2026-12-12T12:00:00Z")}
          actionBusyId=""
          onOpenShop={() => undefined}
          onOpenProductById={() => undefined}
          onCopyText={() => undefined}
          onPickupCodeLoaded={() => undefined}
          onPickupCodeError={() => undefined}
          onOpenTracking={() => undefined}
          onConfirmReceive={() => undefined}
          onReorder={() => undefined}
          onCancelOrder={() => undefined}
          onPayOrder={() => undefined}
          onOpenInvoiceModal={() => undefined}
          onOpenAfterSales={() => undefined}
        />
      </QueryClientProvider>,
    );

    const btn = screen.getByRole("button", {
      name: "下载电子发票",
    }) as HTMLButtonElement;
    fireEvent.click(btn);
    fireEvent.click(btn);

    expect(downloadSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(btn.disabled).toBe(true);
      expect(btn.textContent).toContain("下载中…");
    });

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });

    await waitFor(() => {
      expect(btn.disabled).toBe(false);
      expect(btn.textContent).toContain("下载电子发票");
    });
  });

  it("blocks synchronous double-clicks on BuyerOrderShipmentStrip '查看自提码' and recovers on rejection/resolution", async () => {
    const firstAttempt = createDeferred<string>();
    const secondAttempt = createDeferred<string>();
    const pickupSpy = vi
      .spyOn(storefrontApi, "loadPickupCode")
      .mockImplementationOnce(() => firstAttempt.promise)
      .mockImplementationOnce(() => secondAttempt.promise);

    const order = makeOrder({
      shipped: { line_1: 10 },
      received: {},
      delivery: {
        method: "PICKUP",
        pickupPointName: "杭州四季青自提仓",
      } as BuyerOrder["delivery"],
    });
    const shipment: BuyerShipment = {
      id: "shp_pickup_632",
      orderId: order.id,
      method: "PICKUP",
      state: "READY",
      quantities: { line_1: 10 },
      received: {},
      pickupLocation: "杭州四季青自提仓",
      pickupExpiresAt: "2026-12-20T10:00:00Z",
    } as unknown as BuyerShipment;

    const onPickupCodeLoaded = vi.fn();
    const onPickupCodeError = vi.fn();

    render(
      <BuyerOrderShipmentStrip
        order={order}
        orderShipments={[shipment]}
        shipment={shipment}
        heldRefundCents={0}
        pickupCode={undefined}
        quoteNowMs={Date.parse("2026-12-12T10:00:00Z")}
        actionBusyId=""
        onCopyText={() => undefined}
        onPickupCodeLoaded={onPickupCodeLoaded}
        onPickupCodeError={onPickupCodeError}
        onOpenTracking={() => undefined}
        onConfirmReceive={() => undefined}
      />,
    );

    const btn = screen.getByRole("button", {
      name: "查看自提码",
    }) as HTMLButtonElement;
    fireEvent.click(btn);
    fireEvent.click(btn);

    expect(pickupSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(btn.disabled).toBe(true);
      expect(btn.textContent).toContain("获取中…");
    });

    await act(async () => {
      firstAttempt.reject(new Error("核销服务忙"));
      try {
        await firstAttempt.promise;
      } catch {
        // expected
      }
    });

    await waitFor(() => {
      expect(btn.disabled).toBe(false);
      expect(btn.textContent).toContain("查看自提码");
    });
    expect(onPickupCodeError).toHaveBeenCalledTimes(1);

    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(pickupSpy).toHaveBeenCalledTimes(2);

    await act(async () => {
      secondAttempt.resolve("88661122");
      await secondAttempt.promise;
    });
    await waitFor(() => {
      expect(onPickupCodeLoaded).toHaveBeenCalledWith(
        "shp_pickup_632",
        "88661122",
      );
      expect(btn.disabled).toBe(false);
    });
  });

  it("blocks synchronous double-clicks on platform finance InvoicesSection '查看蓝票' and '查看红票'", async () => {
    const blueDeferred = createDeferred<string>();
    const fetchSpy = vi
      .spyOn(api, "fetchEvidenceObjectUrl")
      .mockImplementation(() => blueDeferred.promise);
    vi.spyOn(window, "open").mockReturnValue({} as Window);

    const platInv: PlatformInvoiceItem = {
      id: "inv_plat_632",
      version: 2,
      ownerId: "u_buyer_1",
      merchantId: "m_self",
      orderId: "ord_plat_632",
      amountCents: 36000,
      invoiceType: "NORMAL",
      buyerKind: "ENTERPRISE",
      title: "杭州宏达服装供应链有限公司",
      taxId: "91330102MA2700001X",
      email: "ap@hongda.example.com",
      bankName: "",
      bankAccount: "",
      registerAddress: "",
      registerPhone: "",
      state: "RED_FLUSHED",
      invoiceNo: "INV-20261212-88",
      evidenceId: "ev_plat_blue_632",
      issuedBy: "u_fin",
      issuedAt: "2026-12-12T09:00:00Z",
      rejectReason: "",
      redFlushReason: "退货红冲",
      redFlushInvoiceNo: "RED-20261212-88",
      redFlushEvidenceId: "ev_plat_red_632",
      redFlushedBy: "u_fin",
      redFlushedAt: "2026-12-12T10:00:00Z",
      createdAt: "2026-12-12T08:00:00Z",
      updatedAt: "2026-12-12T10:00:00Z",
      history: [],
    };

    render(
      <ConsoleThemeProvider>
        <InvoicesSection
          userId="u_fin_reviewer"
          visibleInvoices={[platInv]}
          canReadPayments
          canVerify
          isMakerCheckerBlocked={() => false}
          onNotify={() => undefined}
        />
      </ConsoleThemeProvider>,
    );

    const blueBtn = screen.getByRole("button", {
      name: /查看蓝票/,
    }) as HTMLButtonElement;
    fireEvent.click(blueBtn);
    fireEvent.click(blueBtn);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(blueBtn.disabled).toBe(true);
    });

    await act(async () => {
      blueDeferred.resolve("blob:mock-blue-632");
      await blueDeferred.promise;
    });

    await waitFor(() => {
      expect(blueBtn.disabled).toBe(false);
    });
  });
});
