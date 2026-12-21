import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_PDF_EVIDENCE_FILE_BYTES,
  validateEvidenceFile,
} from "../src/components/console/ConsoleEvidenceUpload";
import { resolveConsoleStatusMeta } from "../src/components/console/ConsoleStatusTag";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { resolveAccessContext } from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { PlatformFinancePage } from "../src/pages/PlatformFinancePage";
import { SupplierPortalPage } from "../src/pages/SupplierPortalPage";
import { financeQueryKeys } from "../src/queries/financeQueries";
import type { LiveUser, Merchant } from "../src/types";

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
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

describe("Reusable Console Antd v6 Primitives", () => {
  it("maps typed backend enum status codes deterministically and validates 2MB / safe MIME evidence files", () => {
    expect(resolveConsoleStatusMeta("dispatch", "PENDING")).toEqual({
      label: "待发货",
      color: "warning",
    });
    expect(resolveConsoleStatusMeta("dispatch", "PARTIALLY_SHIPPED")).toEqual({
      label: "部分发货",
      color: "processing",
    });
    expect(
      resolveConsoleStatusMeta("invoice", "RED_FLUSH_PENDING_VERIFICATION"),
    ).toEqual({
      label: "红冲金额待核",
      color: "error",
    });
    expect(resolveConsoleStatusMeta("financeRefund", "ABNORMAL")).toEqual({
      label: "微信异常(待线下收口)",
      color: "error",
    });

    expect(
      validateEvidenceFile(
        {
          name: "invoice.pdf",
          type: "application/pdf",
          size: 512 * 1024,
        },
        "pdf",
      ),
    ).toEqual({ ok: true });

    expect(
      validateEvidenceFile(
        {
          name: "invoice-3mb.pdf",
          type: "application/pdf",
          size: 3 * 1024 * 1024,
        },
        "pdf",
      ),
    ).toEqual({ ok: true });

    expect(
      validateEvidenceFile(
        {
          name: "oversized.pdf",
          type: "application/pdf",
          size: MAX_PDF_EVIDENCE_FILE_BYTES + 1,
        },
        "pdf",
      ),
    ).toEqual({
      ok: false,
      error: "PDF 文件大小超过 5MB 限制，请压缩后重新上传",
    });

    // 显式拦截 SVG 脚本载体
    expect(
      validateEvidenceFile(
        {
          name: "payload.svg",
          type: "image/svg+xml",
          size: 1024,
        },
        "image-or-pdf",
      ),
    ).toEqual({
      ok: false,
      error: "不支持的文件格式，请上传 JPG / PNG / WebP 图片或标准 PDF 文件",
    });
  });
});

describe("Pilot 1: SupplierPortalPage Antd v6 + TanStack Query", () => {
  const supplierUser: LiveUser = {
    id: "usr_sup_01",
    login: "sup_worker",
    roles: [],
    permissions: [],
    merchants: [],
    suppliers: [
      {
        id: "sup_factory_1",
        name: "佛山源头五金厂",
        state: "ACTIVE",
      },
    ],
  };

  it("renders desensitized dispatches, validates ship & tracking-correction modals, blocks rapid double-click via useCommandMutation, and auto-refreshes queries", async () => {
    let dispatchShipped = false;
    let trackingCorrected = false;
    const shipDeferred = createDeferred<Response>();
    const correctDeferred = createDeferred<Response>();
    const commandCalls: Array<{ url: string; body: unknown }> = [];
    let dispatchesFetchCount = 0;
    let shipmentsFetchCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.endsWith("/api/health")) {
        return Response.json({
          data: {
            status: "UP",
            liveMode: false,
            waybillConfigured: true,
            waybillProvider: "SIMULATOR",
          },
        });
      }

      if (url.includes("/api/query?") && url.includes("view=dispatches")) {
        dispatchesFetchCount += 1;
        return Response.json({
          data: {
            items: [
              {
                id: "dsp_1001",
                version: dispatchShipped ? 2 : 1,
                orderId: "ord_9001",
                merchantId: "mer_1",
                supplierId: "sup_factory_1",
                state: dispatchShipped ? "SHIPPED" : "PENDING",
                receiver: "张采购",
                phone: "13800138000",
                address: "广东省广州市白云区石井大道88号",
                createdAt: "2026-11-20T03:15:00Z",
                lines: [
                  {
                    lineId: "line_1",
                    title: "304不锈钢保温桶",
                    supplierSkuCode: "SKU-304-20L",
                    quantity: 10,
                  },
                ],
                shipped: { line_1: dispatchShipped ? 10 : 0 },
                shippableQty: { line_1: dispatchShipped ? 0 : 10 },
                pendingAttributionQty: { line_1: 0 },
                pendingUnshippedQty: { line_1: 0 },
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.includes("/api/query?") && url.includes("view=shipments")) {
        shipmentsFetchCount += 1;
        return Response.json({
          data: {
            items: [
              {
                id: "shp_2001",
                version: trackingCorrected ? 2 : 1,
                orderId: "ord_9001",
                merchantId: "mer_1",
                supplierId: "sup_factory_1",
                dispatchId: "dsp_1001",
                trackingSource: "SUPPLIER_PORTAL",
                carrier: "顺丰速运",
                carrierCode: "SF",
                trackingNo: trackingCorrected ? "SF88889999" : "SF11112222",
                previousTrackingNo: trackingCorrected ? "SF11112222" : null,
                trackingCorrectionCount: trackingCorrected ? 1 : 0,
                quantities: { line_1: 10 },
                received: { line_1: 0 },
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.endsWith("/api/commands/dispatch.ship")) {
        commandCalls.push({
          url,
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        return shipDeferred.promise;
      }

      if (url.endsWith("/api/commands/shipment.correctTracking")) {
        commandCalls.push({
          url,
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        return correctDeferred.promise;
      }

      throw new Error(`Unexpected fetch URL in SupplierPortalPage test: ${url}`);
    });

    const queryClient = createAppQueryClient();
    const notifySpy = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="supplier">
          <SupplierPortalPage
            liveUser={supplierUser}
            availableWorkspaces={["supplier", "merchant"]}
            onWorkspaceChange={() => undefined}
            onNotify={notifySpy}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // 1. 派单列表正常渲染商品、货号、应发/已发/待发数量与状态标签
    await waitFor(() => {
      expect(screen.getByText("304不锈钢保温桶")).toBeTruthy();
    });
    expect(screen.getByText("货号 SKU-304-20L")).toBeTruthy();
    const qtySummary = screen.getByText(/应发 10/);
    expect(qtySummary.textContent).toContain("应发 10 · 已发 0 · 待发 10");
    expect(screen.queryByText(/可能占未发/)).toBeNull();

    // 2. 打开录单发货弹窗，验证表单必填与拆单数量超限校验
    fireEvent.click(screen.getByRole("button", { name: /录单发货/ }));

    const dialog = await screen.findByRole("dialog");
    const confirmShipBtn = within(dialog).getByRole("button", {
      name: /确认发货/,
    });

    // 空运单号直接提交 -> 拦截并提示错误
    fireEvent.click(confirmShipBtn);
    expect(
      await within(dialog).findByText("请选择快递公司并填写运单号"),
    ).toBeTruthy();
    expect(commandCalls).toHaveLength(0);

    // 填写运单号，展开拆单明细并填入超过安全可发量（12 > 10） -> 拦截并提示超限
    const trackingInput = within(dialog).getByLabelText("快递运单号");
    fireEvent.change(trackingInput, { target: { value: "SF11112222" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: /拆单分批发货/ }),
    );
    const qtyInput = within(dialog).getByLabelText("304不锈钢保温桶发货数量");
    fireEvent.change(qtyInput, { target: { value: "12" } });
    fireEvent.click(confirmShipBtn);
    expect(
      await within(dialog).findByText("发货数量超过该行安全可发量"),
    ).toBeTruthy();
    expect(commandCalls).toHaveLength(0);

    // 恢复合法数量 10，同一同步帧连续双击两次“确认发货” -> useCommandMutation 同步互斥只发 1 次请求
    fireEvent.change(qtyInput, { target: { value: "10" } });
    const fetchCountBeforeShip = dispatchesFetchCount;
    fireEvent.click(confirmShipBtn);
    fireEvent.click(confirmShipBtn);

    await waitFor(() => {
      expect(
        commandCalls.filter((c) => c.url.endsWith("/api/commands/dispatch.ship")),
      ).toHaveLength(1);
    });
    expect(commandCalls[0]?.body).toEqual({
      dispatchId: "dsp_1001",
      carrier: "顺丰速运",
      carrierCode: "SF",
      trackingNo: "SF11112222",
      quantities: { line_1: 10 },
    });

    dispatchShipped = true;
    await act(async () => {
      shipDeferred.resolve(
        Response.json({
          txOutcome: "COMMITTED",
          data: { id: "shp_2001" },
        }),
      );
      await shipDeferred.promise;
    });

    // 命令提交成功后自动按 supplier 前缀失效刷新派单与包裹查询
    await waitFor(() => {
      expect(dispatchesFetchCount).toBeGreaterThan(fetchCountBeforeShip);
    });
    expect(notifySpy).toHaveBeenCalledWith(
      "代发包裹已成功录入并发货",
      "success",
    );

    // 3. 切换到“已发包裹” Tab，验证改单号弹窗校验与幂等防双点
    fireEvent.click(screen.getByRole("tab", { name: /已发包裹/ }));
    await waitFor(() => {
      expect(screen.getByText(/SF11112222/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /更正单号/ }));
    const confirmCorrectBtn = await screen.findByRole("button", {
      name: /确认更正单号/,
    });

    // 未填更正说明时校验拦截
    fireEvent.click(confirmCorrectBtn);
    expect(
      await screen.findByText("请填写快递公司、新运单号及更正原因"),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText("新运单号"), {
      target: { value: "SF88889999" },
    });
    fireEvent.change(screen.getByLabelText("更正说明"), {
      target: { value: "面单重打更换运单号" },
    });

    const shipmentsFetchBeforeCorrect = shipmentsFetchCount;
    fireEvent.click(confirmCorrectBtn);
    fireEvent.click(confirmCorrectBtn);

    await waitFor(() => {
      expect(
        commandCalls.filter((c) =>
          c.url.endsWith("/api/commands/shipment.correctTracking"),
        ),
      ).toHaveLength(1);
    });

    trackingCorrected = true;
    await act(async () => {
      correctDeferred.resolve(
        Response.json({
          txOutcome: "COMMITTED",
          data: { id: "shp_2001" },
        }),
      );
      await correctDeferred.promise;
    });

    await waitFor(() => {
      expect(shipmentsFetchCount).toBeGreaterThan(shipmentsFetchBeforeCorrect);
      expect(screen.getByText(/SF88889999/)).toBeTruthy();
    });
  });
});

describe("Pilot 2: PlatformFinancePage Antd v6 + TanStack Query", () => {
  const merchants: Merchant[] = [
    {
      id: "mer_self",
      name: "易富路平台自营仓",
      logo: "易",
      sellerType: "SELF_OPERATED",
      status: "ACTIVE",
      category: "日用百货",
      contact: "王经理",
      phone: "13900001111",
      joinedAt: "2026-10-01",
      products: 5,
      publishedProducts: 5,
      paidAmount: 12800,
      paidOrderCount: 2,
    },
  ];

  const financeAdminUser: LiveUser = {
    id: "usr_fin_checker",
    login: "finance_checker",
    roles: ["FINANCE"],
    permissions: [
      "platform.payment.verify",
      "platform.reconciliation.read",
      "platform.order.read",
    ],
    merchants: [],
    suppliers: [],
  };

  it("supports multi-tab switching, bank voucher verification, Maker-Checker refund guard & execution, and automatic finance query prefix refresh", async () => {
    let bankVerified = false;
    let refundConfirmed = false;
    const verifyDeferred = createDeferred<Response>();
    const refundDeferred = createDeferred<Response>();
    const commandCalls: Array<{ url: string; body: unknown }> = [];
    let paymentsFetchCount = 0;
    let refundsFetchCount = 0;
    let overviewFetchCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.endsWith("/api/health")) {
        return Response.json({
          data: {
            status: "UP",
            liveMode: false,
            bankTransfer: true,
            testPayments: true,
            wechatPayments: true,
            wechatPaySimulator: true,
            wechatPayMode: "SIMULATOR",
            wechatShippingMode: "SIMULATOR",
          },
        });
      }

      if (url.includes("/api/dashboard?scope=platform&window=all")) {
        overviewFetchCount += 1;
        return Response.json({
          data: {
            scope: "platform",
            pendingPayments: bankVerified ? 0 : 1,
            pendingRefunds: refundConfirmed ? 0 : 1,
            pendingInvoices: 1,
            pendingRedFlushVerifications: 0,
            reconciliationMismatches: 0,
            confirmedPaymentCents: bankVerified ? 128000 : 0,
            refundedCents: refundConfirmed ? 35000 : 0,
            netPaidCents: 93000,
          },
        });
      }

      if (url.includes("/api/query?")) {
        const parsed = new URL(url, "http://localhost");
        const view = parsed.searchParams.get("view");
        const state = parsed.searchParams.get("state");

        if (view === "payments") {
          paymentsFetchCount += 1;
          return Response.json({
            data: {
              items: [
                {
                  id: "pay_bank_01",
                  version: 1,
                  orderId: "ord_bank_01",
                  ownerId: "usr_buyer_01",
                  merchantId: "mer_self",
                  channel: "BANK",
                  amountCents: 128000,
                  refundedCents: 0,
                  state: bankVerified ? "SUCCEEDED" : "PENDING",
                  payeeRef: "mch_payee_yifulu-self",
                  providerTradeNo: bankVerified ? "BANK_FLOW_20261209" : null,
                  paidAt: bankVerified ? "2026-12-09T08:00:00Z" : null,
                },
              ],
              nextCursor: null,
            },
          });
        }

        if (view === "vouchers") {
          return Response.json({
            data: {
              items: [
                {
                  id: "vch_01",
                  version: 1,
                  paymentId: "pay_bank_01",
                  orderId: "ord_bank_01",
                  ownerId: "usr_buyer_01",
                  merchantId: "mer_self",
                  state: bankVerified ? "VERIFIED" : "SUBMITTED",
                  evidenceIds: [],
                  payerNote: "货款公对公汇入",
                  submittedAt: "2026-12-09T07:30:00Z",
                },
              ],
              nextCursor: null,
            },
          });
        }

        if (view === "refunds") {
          refundsFetchCount += 1;
          return Response.json({
            data: {
              items: [
                {
                  id: "ref_actionable_01",
                  version: 1,
                  orderId: "ord_bank_01",
                  paymentId: "pay_bank_01",
                  afterSalesId: "as_01",
                  ownerId: "usr_buyer_01",
                  merchantId: "mer_self",
                  amountCents: 35000,
                  state: refundConfirmed ? "SUCCEEDED" : "REQUESTED",
                  requestedBy: "usr_fin_maker",
                },
                {
                  id: "ref_self_blocked_02",
                  version: 1,
                  orderId: "ord_bank_01",
                  paymentId: "pay_bank_01",
                  afterSalesId: "as_02",
                  ownerId: "usr_buyer_01",
                  merchantId: "mer_self",
                  amountCents: 10000,
                  state: "REQUESTED",
                  requestedBy: "usr_fin_checker",
                },
              ],
              nextCursor: null,
            },
          });
        }

        if (view === "reconciliation") {
          return Response.json({
            data: {
              items: [
                {
                  id: "rec_01",
                  version: 1,
                  merchantId: "mer_self",
                  sourceReference: "BANK-STMT-20261209",
                  channel: "BANK",
                  comparedRows: 4,
                  comparedPayments: 3,
                  comparedRefunds: 1,
                  mismatches: [],
                  createdAt: "2026-12-09T08:10:00Z",
                },
              ],
              nextCursor: null,
            },
          });
        }

        if (view === "invoices") {
          return Response.json({
            data: {
              items: [
                {
                  id: "inv_01",
                  version: 1,
                  orderId: "ord_bank_01",
                  ownerId: "usr_buyer_01",
                  merchantId: "mer_self",
                  buyerKind: "ENTERPRISE",
                  invoiceType: "VAT_SPECIAL",
                  title: "广州宏达贸易有限公司",
                  taxId: "91440101MA59XXXXXX",
                  email: "finance@hongda.example.com",
                  amountCents: 93000,
                  state: "REQUESTED",
                },
              ],
              nextCursor: null,
            },
          });
        }

        if (view === "wechatShipping") {
          return Response.json({
            data: {
              items: [
                {
                  id: "wxs_01",
                  version: 1,
                  orderId: "ord_wx_01",
                  shipmentId: "shp_wx_01",
                  transactionId: "42000020261209",
                  expressCompany: "顺丰速运",
                  trackingNo: "SF998877",
                  attempts: 1,
                  state: "FAILED",
                  lastError: "渠道网络超时",
                },
              ],
              nextCursor: null,
            },
          });
        }

        if (view === "orders" && (state === "CLOSING" || state === "PAYMENT_EXCEPTION")) {
          return Response.json({ data: { items: [], nextCursor: null } });
        }
      }

      if (url.includes("/api/resources/orders/")) {
        return Response.json({ data: { id: "ord_bank_01", state: "ACTIVE" } });
      }

      if (url.endsWith("/api/commands/payment.verifyBank")) {
        commandCalls.push({
          url,
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        return verifyDeferred.promise;
      }

      if (url.endsWith("/api/commands/refund.confirm")) {
        commandCalls.push({
          url,
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        return refundDeferred.promise;
      }

      throw new Error(`Unexpected fetch URL in PlatformFinancePage test: ${url}`);
    });

    const queryClient = createAppQueryClient();
    const notifySpy = vi.fn();
    const onFinanceMutatedSpy = vi.fn();
    const access = resolveAccessContext({
      sessionChecking: false,
      workspace: "platform",
      liveUser: financeAdminUser,
      currentMerchant: null,
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <PlatformFinancePage
            merchants={merchants}
            access={access}
            liveUserId={financeAdminUser.id}
            onNotify={notifySpy}
            onFinanceMutated={onFinanceMutatedSpy}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // 1. 首屏收款核验列表渲染分元换算金额与水单信息
    await waitFor(() => {
      expect(screen.getByText("易富路平台自营仓")).toBeTruthy();
      expect(screen.getByText("¥1,280")).toBeTruthy();
    });

    // 2. 打开“核验水单”右侧抽屉，测试流水号校验与防双点提交 + Query 前缀失效刷新
    fireEvent.click(screen.getByRole("button", { name: /核验水单/ }));
    const verifyConfirmBtn = await screen.findByRole("button", {
      name: /确认到账并放行订单/,
    });

    // 未填写网银回单流水号 -> 校验拦截
    fireEvent.click(verifyConfirmBtn);
    expect(
      await screen.findByText("核验通过请填写企业网银到账回单流水号"),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText("企业网银回单流水号"), {
      target: { value: "BANK_FLOW_20261209" },
    });

    // 未填写银行实收金额（盲输防呆校验）-> 拦截并提示错误
    fireEvent.click(verifyConfirmBtn);
    expect(
      await screen.findByText("请填写大于 0 的银行实收金额（元）"),
    ).toBeTruthy();
    expect(
      commandCalls.filter((c) =>
        c.url.endsWith("/api/commands/payment.verifyBank"),
      ),
    ).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("银行实收金额（元）"), {
      target: { value: "1280" },
    });

    const paymentsBeforeVerify = paymentsFetchCount;
    const overviewBeforeVerify = overviewFetchCount;

    // 同步连续双击 -> useCommandMutation 仅发 1 次 payment.verifyBank
    fireEvent.click(verifyConfirmBtn);
    fireEvent.click(verifyConfirmBtn);

    await waitFor(() => {
      expect(
        commandCalls.filter((c) =>
          c.url.endsWith("/api/commands/payment.verifyBank"),
        ),
      ).toHaveLength(1);
    });

    bankVerified = true;
    await act(async () => {
      verifyDeferred.resolve(
        Response.json({
          txOutcome: "COMMITTED",
          data: { verified: true },
        }),
      );
      await verifyDeferred.promise;
    });

    // 验证平台财务前缀 queryKey 自动失效并重新拉取收款与概览数据
    await waitFor(() => {
      expect(paymentsFetchCount).toBeGreaterThan(paymentsBeforeVerify);
      expect(overviewFetchCount).toBeGreaterThan(overviewBeforeVerify);
    });
    expect(onFinanceMutatedSpy).toHaveBeenCalledTimes(1);
    expect(notifySpy).toHaveBeenCalledWith(
      "银行对公转账核验通过，关联订单已入账放行",
      "success",
    );

    // 3. 切换至“退款执行” Tab，验证四眼原则（本人发起的退款禁用）与独立财务执行退款命令
    fireEvent.click(screen.getByRole("tab", { name: /退款执行/ }));
    await waitFor(() => {
      expect(screen.getByText("¥350")).toBeTruthy();
      expect(
        screen.getByText("本人发起的退款需另一位财务复核"),
      ).toBeTruthy();
    });

    const confirmRefundButtons = screen.getAllByRole("button", {
      name: /确认退款完成/,
    });
    expect(confirmRefundButtons).toHaveLength(2);
    expect((confirmRefundButtons[0] as HTMLButtonElement).disabled).toBe(false);
    expect((confirmRefundButtons[1] as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(confirmRefundButtons[0]);
    const refundDialog = await screen.findByRole("dialog");
    const modalSubmitRefundBtn = within(refundDialog).getByRole("button", {
      name: /确认退款完成/,
    });

    const refundsBeforeConfirm = refundsFetchCount;
    fireEvent.click(modalSubmitRefundBtn);
    fireEvent.click(modalSubmitRefundBtn);

    await waitFor(() => {
      expect(
        commandCalls.filter((c) =>
          c.url.endsWith("/api/commands/refund.confirm"),
        ),
      ).toHaveLength(1);
    });

    refundConfirmed = true;
    await act(async () => {
      refundDeferred.resolve(
        Response.json({
          txOutcome: "COMMITTED",
          data: { id: "ref_actionable_01", state: "SUCCEEDED" },
        }),
      );
      await refundDeferred.promise;
    });

    await waitFor(() => {
      expect(refundsFetchCount).toBeGreaterThan(refundsBeforeConfirm);
    });
    expect(
      queryClient.getQueryState(
        financeQueryKeys.dataset(financeAdminUser.id, "refunds"),
      )?.status,
    ).toBe("success");

    // 4. 切换其余 3 个 Tab（对账记录、自营开票、微信发货同步）验证全量面板正常渲染
    fireEvent.click(screen.getByRole("tab", { name: /对账记录/ }));
    expect(await screen.findByText("BANK-STMT-20261209")).toBeTruthy();
    expect(screen.getByText("账实一致")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /自营开票/ }));
    expect(await screen.findByText("广州宏达贸易有限公司")).toBeTruthy();
    expect(screen.getByText("增值税专票")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /微信发货同步/ }));
    expect(await screen.findByText(/SF998877/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /重新同步/ })).toBeTruthy();
  });
});
