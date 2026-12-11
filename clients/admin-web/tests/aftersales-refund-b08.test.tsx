import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { resolveAccessContext } from "../src/domain/accessControl";
import {
  countPendingBuyerAfterSales,
  formatAfterSalesSummary,
  formatAfterSalesTimelineNote,
  normalizeAfterSalesSearchQuery,
  summarizeAfterSalesLines,
} from "../src/domain/afterSalesTimeline";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { RefundsSection } from "../src/pages/finance/RefundsSection";
import { AbnormalRefundResolveModal } from "../src/pages/finance/refunds/AbnormalRefundResolveModal";
import { RefundConfirmAndCancelModals } from "../src/pages/finance/refunds/RefundConfirmAndCancelModals";
import {
  canShowOfflineResolveEntry,
  evaluateRefundRowActions,
  isStaleUnknownWechatRefund,
  validateRefundReference,
} from "../src/pages/finance/refunds/refundActionRules";
import { AfterSalesPage } from "../src/pages/management/AfterSalesPage";
import {
  filterAfterSalesItems,
  summarizeAfterSalesItems,
} from "../src/pages/management/aftersales/afterSalesListModel";
import { OrderPackages } from "../src/pages/management/aftersales/OrderPackages";
import { AfterSalesCaseDrawer } from "../src/pages/merchant/after-sales/AfterSalesCaseDrawer";
import {
  computeAfterSalesCounts,
  filterAfterSalesCases,
  resolveAfterSalesCaseTab,
} from "../src/pages/merchant/after-sales/afterSalesModel";
import { AfterSalesOpenModal } from "../src/pages/storefront/AfterSalesOpenModal";
import { BuyerAfterSalesTab } from "../src/pages/storefront/buyer-center/BuyerAfterSalesTab";
import { BuyerCenterNav } from "../src/pages/storefront/buyer-center/BuyerCenterNav";
import { createKeyedActionGate } from "../src/pages/storefront/buyer-center/buyerCenterGuards";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type { MerchantAfterSalesDetail } from "../src/queries/merchantQueries";
import { api } from "../src/services/api";
import { buyerClient } from "../src/services/buyerClient";
import type {
  AfterSalesItem,
  HealthStatus,
  PlatformPaymentItem,
  PlatformRefundItem,
} from "../src/types";

const require = createRequire(import.meta.url);
const mpRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../mini-program",
);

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

const baseHealthOff: HealthStatus = {
  status: "UP",
  mode: "live",
  liveMode: true,
  wechatPayments: false,
  wechatPaySimulator: false,
};

describe("B08 #452 & #453 & #460: Finance refund offline resolve, stale UNKNOWN, and CANCELLED copy", () => {
  it("blocks >160-char offline reference without silent truncation (#452)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const queryClient = createAppQueryClient();
    const refund: PlatformRefundItem = {
      id: "refund_as_485eb0b52abb454dabf380cd81f00225",
      version: 2,
      ownerId: "usr_buyer_1",
      merchantId: "mer_1",
      orderId: "ord_1234567890abcdef",
      paymentId: "pay_ord_1234567890abcdef",
      amountCents: 20000,
      state: "ABNORMAL",
      requestedBy: "usr_merchant_1",
    };

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <AbnormalRefundResolveModal
            userId="usr_fin_2"
            target={{ refund }}
            merchantNames={new Map([["mer_1", "测试商家"]])}
            onClose={() => {}}
            onNotify={() => {}}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const refInput = screen.getByLabelText("线下打款银行流水") as HTMLInputElement;
    expect(refInput.maxLength).toBe(160);

    const over170 = `OFF170_${"9".repeat(154)}_TAIL12345`;
    expect(over170.length).toBeGreaterThan(160);
    expect(validateRefundReference(over170)).toEqual({
      ok: false,
      error: "线下打款银行流水或转账凭证号最多 160 个字符，请精简后重试",
    });

    fireEvent.paste(refInput, {
      clipboardData: { getData: () => over170 },
    });
    expect(await screen.findByText(/最多 160 个字符/)).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("enables offline resolve for >24h UNKNOWN WeChat refund even when WeChat channel is disabled, and pre-blocks authorizedBy (#453)", () => {
    const nowMs = Date.parse("2026-12-11T12:00:00Z");
    const staleUnknown: PlatformRefundItem = {
      id: "refund_as_stale001",
      version: 3,
      ownerId: "usr_buyer_1",
      merchantId: "mer_1",
      orderId: "ord_01",
      paymentId: "pay_01",
      amountCents: 10000,
      state: "UNKNOWN",
      requestedBy: "usr_mer_1",
      authorizedBy: "usr_fin_auth",
      authorizedAt: "2026-12-10T10:00:00Z", // 26h ago
    };
    const freshUnknown: PlatformRefundItem = {
      ...staleUnknown,
      id: "refund_as_fresh001",
      authorizedAt: "2026-12-11T06:00:00Z", // 6h ago
    };

    expect(isStaleUnknownWechatRefund(staleUnknown, true, nowMs)).toBe(true);
    expect(canShowOfflineResolveEntry(staleUnknown, true, nowMs)).toBe(true);
    expect(isStaleUnknownWechatRefund(freshUnknown, true, nowMs)).toBe(false);

    // Independent finance when WeChat online channel is OFF: online disabled, offline ENABLED
    const independentPolicy = evaluateRefundRowActions({
      refund: staleUnknown,
      isWechat: true,
      paymentMissing: false,
      canVerify: true,
      makerCheckerBlocked: false,
      currentUserId: "usr_fin_independent",
      health: baseHealthOff,
      nowMs,
    });
    expect(independentPolicy.isStaleUnknown).toBe(true);
    expect(independentPolicy.onlineDisabledReason).toBe("当前未启用微信退款通道");
    expect(independentPolicy.offlineDisabledReason).toBeUndefined();

    // Original authorizedBy finance operator is pre-blocked for offline resolve
    const selfAuthorizedPolicy = evaluateRefundRowActions({
      refund: staleUnknown,
      isWechat: true,
      paymentMissing: false,
      canVerify: true,
      makerCheckerBlocked: false,
      currentUserId: "usr_fin_auth",
      health: baseHealthOff,
      nowMs,
    });
    expect(selfAuthorizedPolicy.offlineMakerCheckerBlocked).toBe(true);
    expect(selfAuthorizedPolicy.offlineDisabledReason).toContain("独立财务复核");
  });

  it("renders 已取消（无出金） for CANCELLED refund and short IDs in cancel modal (#460)", () => {
    const queryClient = createAppQueryClient();
    const payment: PlatformPaymentItem = {
      id: "pay_ord_1234567890abcdef",
      version: 1,
      ownerId: "usr_buyer_1",
      merchantId: "mer_1",
      orderId: "ord_1234567890abcdef",
      channel: "WECHAT",
      amountCents: 20000,
      state: "SUCCEEDED",
    };
    const cancelledRefund: PlatformRefundItem = {
      id: "refund_as_485eb0b52abb454dabf380cd81f00225",
      version: 2,
      ownerId: "usr_buyer_1",
      merchantId: "mer_1",
      orderId: "ord_1234567890abcdef",
      paymentId: payment.id,
      amountCents: 20000,
      state: "CANCELLED",
    };

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <RefundsSection
            userId="usr_fin_2"
            visibleRefunds={[cancelledRefund]}
            paymentById={new Map([[payment.id, payment]])}
            merchantNames={new Map([["mer_1", "自营仓"]])}
            health={baseHealthOff}
            canVerify
            currentUserId="usr_fin_2"
            isMakerCheckerBlocked={() => false}
            onNotify={() => {}}
          />
          <RefundConfirmAndCancelModals
            userId="usr_fin_2"
            refundModal={null}
            cancelModal={cancelledRefund}
            merchantNames={new Map([["mer_1", "自营仓"]])}
            health={baseHealthOff}
            onCloseRefund={() => {}}
            onCloseCancel={() => {}}
            onNotify={() => {}}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText("已取消（无出金）")).toBeTruthy();
    expect(screen.queryByText("待执行退款")).toBeNull();
    expect(screen.getAllByText(/#485EB0B5/).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/refund_as_485eb0b52abb454dabf380cd81f00225/)).toBeNull();
  });
});

describe("B08 #454, #455, #459, #460, #462: Shared helpers, Platform & Merchant aftersales", () => {
  it("summarizeAfterSalesLines only displays requested SKUs with qty > 0 and falls back only when quantities missing (#455)", () => {
    const orderLines = [
      { lineId: "l1", title: "商品A", quantity: 10 },
      { lineId: "l2", title: "商品B", quantity: 5 },
    ];
    expect(summarizeAfterSalesLines(orderLines, { l1: 2, l2: 0 })).toBe("商品A × 2");
    expect(summarizeAfterSalesLines(orderLines, { l1: 2 })).toBe("商品A × 2");
    expect(summarizeAfterSalesLines(orderLines, null)).toBe("商品A × 10、商品B × 5");

    const summary = formatAfterSalesSummary(
      {
        id: "as_85a3f93700112233",
        orderId: "ord_112233445566",
        merchantId: "mer_1",
        ownerId: "usr_b1",
        type: "RETURN_REFUND",
        state: "APPLIED",
        reason: "破损",
        allocation: { quantities: { l1: 2, l2: 0 }, cents: { l1: 20000 }, freightCents: 0 },
        evidenceIds: [],
        timeline: [],
        createdAt: "2026-12-10T01:00:00Z",
        version: 1,
      },
      {
        id: "ord_112233445566",
        lines: orderLines.map((l) => ({
          lineId: l.lineId,
          listingId: "lst_1",
          stockId: "stk_1",
          title: l.title,
          quantity: l.quantity,
          goodsCents: 10000,
        })),
      } as never,
    );
    expect(summary.item).toBe("商品A × 2");
  });

  it("excludes CLOSED cases from platform KPI totalAmount (#459) and strips leading # in search (#462)", () => {
    const items: AfterSalesItem[] = [
      {
        id: "as_85a3f937abcd1234",
        order: "ord_998877665544",
        buyer: "张三",
        item: "商品A × 2",
        reason: "质量问题",
        status: "处理中",
        rawState: "APPROVED",
        type: "REFUND_ONLY",
        merchantId: "mer_1",
        ownerId: "usr_b1",
        amount: 200,
        time: "2026-12-10 10:00",
      },
      {
        id: "as_closed0000111122",
        order: "ord_998877665544",
        buyer: "张三",
        item: "商品A × 2",
        reason: "已撤回",
        status: "已处理",
        rawState: "CLOSED",
        type: "REFUND_ONLY",
        merchantId: "mer_1",
        ownerId: "usr_b1",
        amount: 200,
        time: "2026-12-10 09:00",
      },
    ];

    const summary = summarizeAfterSalesItems(items);
    expect(summary.totalAmount).toBe(200);
    expect(normalizeAfterSalesSearchQuery("#85A3F937")).toBe("85a3f937");
    expect(filterAfterSalesItems(items, "全部", "全部类型", "#85A3F937")).toHaveLength(1);
    expect(filterAfterSalesItems(items, "全部", "全部类型", "#99887766")).toHaveLength(2);
  });

  it("allows pure platform.payment.verify finance to view aftersales and request refund without arbitration buttons (#454)", async () => {
    const queryClient = createAppQueryClient();
    const financeOnlyAccess = resolveAccessContext({
      sessionChecking: false,
      workspace: "platform",
      liveUser: {
        id: "usr_fin_only",
        name: "纯财务",
        platformRoles: ["FINANCE"],
        permissions: ["platform.payment.verify"],
        merchants: [],
      },
      currentMerchant: null,
    });
    const cases: AfterSalesItem[] = [
      {
        id: "as_disputed_01",
        order: "ord_d1",
        buyer: "李四",
        item: "工业胶带 × 2",
        reason: "争议测试",
        status: "平台介入",
        rawState: "DISPUTED",
        type: "REFUND_ONLY",
        merchantId: "mer_1",
        ownerId: "usr_b1",
        amount: 100,
        time: "2026-12-10 10:00",
        timeline: [
          {
            occurredAt: "2026-12-10 10:05",
            actorId: "usr_fin_1",
            actorRole: "FINANCE",
            action: "REFUND_REQUESTED",
            targetState: "REFUNDING",
            note: "refund_as_485eb0b52abb454dabf380cd81f00225",
          },
        ],
      },
      {
        id: "as_approved_02",
        order: "ord_a2",
        buyer: "王五",
        item: "工业胶带 × 3",
        reason: "待建退款单",
        status: "处理中",
        rawState: "APPROVED",
        type: "REFUND_ONLY",
        merchantId: "mer_1",
        ownerId: "usr_b2",
        amount: 150,
        time: "2026-12-10 11:00",
      },
    ];

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <AfterSalesPage
            isPlatform
            items={cases}
            access={financeOnlyAccess}
            liveUserId="usr_fin_only"
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(screen.queryByRole("button", { name: "仲裁裁决" })).toBeNull();
    expect(screen.getByRole("button", { name: "发起退款" })).toBeTruthy();

    // Open DISPUTED drawer -> no arbitration submit buttons, timeline note sanitized
    fireEvent.click(screen.getByRole("button", { name: "查看工单" }));
    expect(await screen.findByText(/需由具备「售后争议平台裁决」权限的客服处理/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "确认支持买家" })).toBeNull();
    expect(screen.getByText("关联退款单 #485EB0B5")).toBeTruthy();
    expect(screen.queryByText(/refund_as_485eb0b52abb454dabf380cd81f00225/)).toBeNull();

    // Open APPROVED drawer -> 生成退款单 is visible and enabled
    fireEvent.click(screen.getByRole("button", { name: "发起退款" }));
    const reqBtn = (await screen.findByRole("button", {
      name: "生成退款单",
    })) as HTMLButtonElement;
    expect(reqBtn.disabled).toBe(false);
  });

  it("sanitizes timeline notes and OrderPackages short IDs (#460)", async () => {
    expect(
      formatAfterSalesTimelineNote(
        "refund_as_485eb0b52abb454dabf380cd81f00225",
        "REFUND_REQUESTED",
      ),
    ).toBe("关联退款单 #485EB0B5");
    expect(
      formatAfterSalesTimelineNote("关联包裹 ship_c9a8794c50164ca2b8ad86f3618017cb"),
    ).toBe("关联包裹 #C9A8794C");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({
        data: {
          items: [{ id: "ship_c9a8794c50164ca2b8ad86f3618017cb" }],
          nextCursor: null,
        },
      }),
    );

    render(
      <ConsoleThemeProvider surface="platform">
        <OrderPackages orderId="ord_12345678" />
      </ConsoleThemeProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "查询包裹" }));
    expect(await screen.findByRole("button", { name: "包裹 #C9A8794C" })).toBeTruthy();
    expect(screen.queryByText("ship_c9a8794c50164ca2b8ad86f3618017cb")).toBeNull();
  });

  it("buckets merchant REJECTED (within 7d) & DISPUTED into DISPUTE, strips # in search, and guards RETURN_IN_TRANSIT dirty close (#462)", async () => {
    const nowMs = Date.parse("2026-12-11T00:00:00Z");
    const makeDetail = (
      overrides: Partial<MerchantAfterSalesDetail>,
    ): MerchantAfterSalesDetail => ({
      id: "as_85a3f937aaaa1111",
      version: 1,
      ownerId: "usr_b1",
      buyerDisplay: "买家A",
      merchantId: "mer_1",
      orderId: "ord_11223344",
      type: "RETURN_REFUND",
      quantities: { l1: 1 },
      lineCents: { l1: 10000 },
      freightCents: 0,
      totalRefundCents: 10000,
      reason: "测试",
      evidenceIds: [],
      state: "APPLIED",
      decisionReason: "",
      returnCarrier: "",
      returnTracking: "",
      createdAt: "2026-12-10T00:00:00Z",
      reviewDeadline: "2026-12-17T00:00:00Z",
      timeline: [],
      orderLinesSummary: "商品A × 1",
      orderTotalCents: 10000,
      ...overrides,
    });

    const cases = [
      makeDetail({ id: "as_85a3f9370001", state: "APPLIED" }),
      makeDetail({ id: "as_85a3f9370002", state: "DISPUTED" }),
      makeDetail({
        id: "as_85a3f9370003",
        state: "REJECTED",
        reviewDeadline: "2026-12-17T00:00:00Z",
      }),
      makeDetail({
        id: "as_85a3f9370004",
        state: "REJECTED",
        reviewDeadline: "2026-12-09T00:00:00Z",
      }),
    ];

    expect(resolveAfterSalesCaseTab(cases[1], nowMs)).toBe("DISPUTE");
    expect(resolveAfterSalesCaseTab(cases[2], nowMs)).toBe("DISPUTE");
    expect(resolveAfterSalesCaseTab(cases[3], nowMs)).toBe("DONE");

    const counts = computeAfterSalesCounts(cases, nowMs);
    expect(counts.PENDING).toBe(1);
    expect(counts.DISPUTE).toBe(2);
    expect(counts.DONE).toBe(1);

    expect(filterAfterSalesCases(cases, "ALL", "#85A3F937", nowMs)).toHaveLength(4);

    // Dirty guard on RETURN_IN_TRANSIT inspection textarea
    const onClose = vi.fn();
    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <AfterSalesCaseDrawer
            liveUserId="usr_m1"
            merchantId="mer_1"
            detail={makeDetail({
              state: "RETURN_IN_TRANSIT",
              returnCarrier: "顺丰速运",
              returnTracking: "SF123456",
            })}
            storefront={null}
            canReview
            canRefundRequest
            onNotify={() => {}}
            onClose={onClose}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const inspectInput = screen.getByLabelText("退货验货记录") as HTMLTextAreaElement;
    expect(inspectInput.maxLength).toBe(1000);
    fireEvent.change(inspectInput, { target: { value: "外箱轻微压痕但货品完好" } });
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));

    expect(onClose).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/当前修改的退货验收记录尚未提交/),
    ).toBeTruthy();
  });
});

describe("B08 #456, #458, #461: Storefront AfterSalesOpenModal, BuyerAfterSalesTab & BuyerCenterNav", () => {
  it("validates reason <= 1000 before uploading, clears error on edit, caches evidence on retry, and blocks Esc while submitting (#458)", async () => {
    const queryClient = createAppQueryClient();
    vi.spyOn(buyerClient, "loadAfterSalesPools").mockResolvedValue({
      orderId: "ord_sf_1",
      lines: {
        l1: {
          lineId: "l1",
          ordered: 2,
          shipped: 0,
          received: 0,
          wholeRemaining: 2,
          unshippedAvailable: 2,
          preReceiptAutoAvailable: 2,
          postReceiptAvailable: 0,
          postReceiptOccupied: 0,
          inTransitShipments: {},
        },
      },
    } as never);
    const uploadSpy = vi
      .spyOn(storefrontApi, "uploadBuyerEvidence")
      .mockResolvedValue({ id: "ev_cached_1" } as never);
    let resolveOpen!: () => void;
    const openSpy = vi
      .spyOn(storefrontApi, "openAfterSales")
      .mockRejectedValueOnce(new Error("临时网络错误"))
      .mockImplementationOnce(
        () =>
          new Promise<never>((resolve) => {
            resolveOpen = () => resolve({} as never);
          }),
      );
    const onClose = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <AfterSalesOpenModal
          userId="usr_b1"
          order={{
            id: "ord_sf_1",
            version: 1,
            ownerId: "usr_b1",
            merchantId: "mer_1",
            scene: "WHOLESALE",
            lines: [
              {
                lineId: "l1",
                listingId: "lst_1",
                stockId: "stk_1",
                title: "工业螺丝",
                quantity: 2,
                goodsCents: 2000,
              },
            ],
            goodsCents: 2000,
            freightCents: 500,
            totalCents: 2500,
            delivery: { method: "SHIP", receiver: "买", phone: "13800000000" },
            state: "ACTIVE",
            paymentState: "PAID",
          }}
          shipments={[]}
          onClose={onClose}
          onSubmitted={async () => {}}
          onNotify={() => {}}
        />
      </QueryClientProvider>,
    );

    const submitBtn = (await screen.findByRole("button", {
      name: "提交售后申请",
    })) as HTMLButtonElement;
    await waitFor(() => expect(submitBtn.disabled).toBe(false));

    // Attach 1 file
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["img"], "defect.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [file] } });

    // >1000 chars reason fails BEFORE upload (0 orphan images)
    const textarea = document.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea.maxLength).toBe(1000);
    fireEvent.change(textarea, { target: { value: "破".repeat(1001) } });
    fireEvent.click(submitBtn);
    expect(await screen.findByText(/最多 1000 个字符/)).toBeTruthy();
    expect(uploadSpy).not.toHaveBeenCalled();

    // Editing reason clears error immediately
    fireEvent.change(textarea, { target: { value: "商品破损申请退款" } });
    expect(screen.queryByText(/最多 1000 个字符/)).toBeNull();

    // First submit uploads once, then openAfterSales fails
    fireEvent.click(submitBtn);
    expect(await screen.findByText(/临时网络错误|提交售后申请失败/)).toBeTruthy();
    expect(uploadSpy).toHaveBeenCalledTimes(1);

    // Retry submit reuses cached evidenceId (still only 1 upload!) and locks Esc while submitting
    fireEvent.click(submitBtn);
    await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(2));
    expect(uploadSpy).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    resolveOpen();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("isolates cross-card dispute drafts, shows reviewDeadline & inline error, single-channel return error, order jump, and nav badge (#456, #461)", async () => {
    const onNotify = vi.fn();
    const onOpenOrder = vi.fn();
    const gateRef = { current: createKeyedActionGate() };
    gateRef.current.activate();
    vi.spyOn(api, "fetchEvidenceObjectUrl").mockResolvedValue("blob:mock-ev-1");
    vi.spyOn(storefrontApi, "disputeAfterSales").mockRejectedValueOnce(
      new Error("申诉提交受限"),
    );
    vi.spyOn(storefrontApi, "returnAfterSales").mockRejectedValueOnce(
      new Error("物流承运商无效"),
    );

    const cases = [
      {
        id: "as_rej_01",
        version: 1,
        ownerId: "usr_b1",
        merchantId: "mer_1",
        orderId: "ord_jump_01",
        type: "REFUND_ONLY",
        reason: "原因1",
        state: "REJECTED",
        reviewDeadline: "2026-12-18T12:00:00Z",
        evidenceIds: ["ev_1"],
        timeline: [
          {
            occurredAt: "2026-12-10T10:00:00Z",
            actorId: "usr_f1",
            actorRole: "FINANCE",
            action: "REFUND_REQUESTED",
            targetState: "REFUNDING",
            note: "refund_as_485eb0b52abb454dabf380cd81f00225",
          },
        ],
      },
      {
        id: "as_rej_02",
        version: 1,
        ownerId: "usr_b1",
        merchantId: "mer_1",
        orderId: "ord_jump_02",
        type: "REFUND_ONLY",
        reason: "原因2",
        state: "REJECTED",
        reviewDeadline: "2026-12-19T12:00:00Z",
      },
      {
        id: "as_ret_03",
        version: 1,
        ownerId: "usr_b1",
        merchantId: "mer_1",
        orderId: "ord_jump_03",
        type: "RETURN_REFUND",
        reason: "原因3",
        state: "RETURN_REQUIRED",
      },
    ];

    render(
      <>
        <BuyerCenterNav
          activeTab="aftersales"
          pendingOrdersCount={0}
          pendingInquiriesCount={0}
          pendingAfterSalesCount={countPendingBuyerAfterSales([
            ...cases,
            { state: "CLOSED" },
            { state: "REFUNDED" },
          ])}
          onTabChange={() => {}}
        />
        <BuyerAfterSalesTab
          actionGateRef={gateRef}
          afterSales={cases}
          shopsById={{ mer_1: { merchantId: "mer_1", shopName: "测试旗舰店" } }}
          afterSalesError={null}
          onReload={async () => {}}
          onOpenOrder={onOpenOrder}
          onNotify={onNotify}
        />
      </>,
    );

    // Nav badge counts only active cases (3), excluding CLOSED and REFUNDED
    expect(screen.getByText("3")).toBeTruthy();

    // Timeline note sanitized & reviewDeadline rendered
    expect(screen.getByText("关联退款单 #485EB0B5")).toBeTruthy();
    expect(screen.getAllByText(/平台介入申诉截止/)).toHaveLength(2);

    // Linked order button triggers onOpenOrder
    fireEvent.click(screen.getByRole("button", { name: /关联订单 JUMP01/ }));
    expect(onOpenOrder).toHaveBeenCalledWith("ord_jump_01");

    // Cross-card dispute draft isolation
    const disputeBtns = screen.getAllByRole("button", { name: "申请平台客服介入" });
    fireEvent.click(disputeBtns[0]);
    const input1 = screen.getByPlaceholderText(/请说明需要平台客服核实的情况/) as HTMLInputElement;
    fireEvent.change(input1, { target: { value: "卡片1的草稿内容" } });

    fireEvent.click(disputeBtns[1]);
    const input2 = screen.getByPlaceholderText(/请说明需要平台客服核实的情况/) as HTMLInputElement;
    expect(input2.value).toBe("");

    // Dispute failure renders inline error without toast
    fireEvent.change(input2, { target: { value: "卡片2申诉理由" } });
    fireEvent.click(screen.getByRole("button", { name: "确认提交介入" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(onNotify).not.toHaveBeenCalled();

    // Return failure renders single-channel inline error without toast (#456)
    fireEvent.click(screen.getByRole("button", { name: "填写退货运单号" }));
    const trackingInput = screen.getByPlaceholderText("请输入快递单号") as HTMLInputElement;
    expect(trackingInput.maxLength).toBe(100);
    fireEvent.change(trackingInput, { target: { value: "SF998877" } });
    fireEvent.click(screen.getByRole("button", { name: "提交退货物流" }));
    await waitFor(() => {
      expect(screen.getAllByRole("alert").length).toBeGreaterThanOrEqual(1);
    });
    expect(onNotify).not.toHaveBeenCalled();
  });
});

describe("B08 #464: WeChat Mini-Program unshipped partial refund freight guard & explicit maxlength", () => {
  it("disables canRefundFreight and strips includeFreight on partial unshipped order", () => {
    const afterSalesView = require(path.join(mpRoot, "utils/afterSalesView.js"));
    const order = {
      id: "ord_mp_1",
      freightCents: 1500,
      shipped: {},
      received: {},
      refundBudget: { heldQty: {}, paidQty: {}, freightHeld: 0, freightPaid: 0 },
      lines: [{ lineId: "l1", title: "五金件", quantity: 5 }],
    };

    const fullState = afterSalesView.buildOrderAfterSalesFormState(
      order,
      [],
      null,
      "REFUND_ONLY",
      true,
    );
    expect(fullState.canRefundFreight).toBe(true);
    expect(fullState.includeFreight).toBe(true);

    // Lower quantity from 5 to 2 (partial refund on unshipped order)
    const partialRows = fullState.rows.map((r: Record<string, unknown>) => ({
      ...r,
      quantity: 2,
    }));
    expect(afterSalesView.computeCanRefundFreight(order, partialRows)).toBe(false);

    const payloadResult = afterSalesView.validateAndBuildOpenPayload({
      ...fullState,
      orderId: order.id,
      rows: partialRows,
      includeFreight: true,
      reason: "少退3件",
      evidenceIds: ["ev_1"],
    });
    expect(payloadResult.ok).toBe(true);
    expect(payloadResult.payload.includeFreight).toBe(false);

    // Historical partial refund (paidQty > 0) also disables freight refund
    const withPaidOrder = {
      ...order,
      refundBudget: { heldQty: {}, paidQty: { l1: 1 }, freightHeld: 0, freightPaid: 0 },
    };
    const withPaidState = afterSalesView.buildOrderAfterSalesFormState(
      withPaidOrder,
      [],
      null,
      "REFUND_ONLY",
      true,
    );
    expect(withPaidState.canRefundFreight).toBe(false);
    expect(withPaidState.includeFreight).toBe(false);
  });

  it("declares explicit maxlength on mini-program aftersales WXML textareas and inputs", () => {
    const wxml = fs.readFileSync(
      path.join(mpRoot, "pages/aftersales/index.wxml"),
      "utf8",
    );
    const textareaMatches = wxml.match(/<textarea\b[^>]*maxlength="1000"/g) ?? [];
    expect(textareaMatches.length).toBe(2);
    expect(wxml).toMatch(/data-field="carrier"[^>]*maxlength="80"/);
    expect(wxml).toMatch(/data-field="trackingNo"[^>]*maxlength="100"/);
  });
});
