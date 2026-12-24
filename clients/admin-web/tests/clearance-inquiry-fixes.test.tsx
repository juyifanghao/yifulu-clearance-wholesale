import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import { resolveAccessContext } from "../src/domain/accessControl";
import { formatDateTimeInput } from "../src/domain/dateTime";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { InquiriesPage } from "../src/pages/merchant/InquiriesPage";
import { AppointmentReplyDrawer } from "../src/pages/merchant/inquiries/AppointmentReplyDrawer";
import { InquiryReplyDrawer } from "../src/pages/merchant/inquiries/InquiryReplyDrawer";
import {
  APPOINTMENT_TAB_LABELS,
  computeAppointmentCounts,
  computeCappedValidityPresetMs,
  formatMerchantAppointmentReply,
  resolveCappedQuoteReplyExpiryMs,
  resolveMerchantAppointmentMeta,
} from "../src/pages/merchant/inquiries/inquiryHelpers";
import { ProductPhoto } from "../src/pages/storefront/StorefrontPrimitives";
import { createKeyedActionGate } from "../src/pages/storefront/buyer-center/buyerCenterGuards";
import { BuyerInquiriesTab } from "../src/pages/storefront/buyer-center/BuyerInquiriesTab";
import {
  summarizeBuyerInquiryStats,
  type EnrichedBuyerAppointment,
} from "../src/pages/storefront/buyer-center/buyerCenterModels";
import {
  ProductInquiryDrawer,
  computeMaxBidNoteLength,
  resolveInquiryPieceUnit,
} from "../src/pages/storefront/product-detail/ProductInquiryDrawer";
import { storefrontApi } from "../src/pages/storefront/storefrontApi";
import type {
  BuyerQuote,
  CatalogDetail,
} from "../src/pages/storefront/storefrontTypes";
import type { LiveUser, Product, Quote } from "../src/types";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

describe("Clearance Inquiry & Viewing Appointments Fixes (#436-#447)", () => {
  it("#436 & #437 & #446: clearance.edit-only staff enters InquiriesPage appointments tab without 403 quotes query, excludes invalid appointments, and formats CANCELLED properly", async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes("view=appointments")) {
        return Response.json({
          data: {
            items: [
              {
                id: "apt_valid_01",
                version: 1,
                ownerId: "usr_b1",
                merchantId: "mer_01",
                lotId: "lot_01",
                _lotTitle: "在售工业注塑机批次",
                requestedAt: "2027-01-10T06:00:00Z",
                message: "王经理 13800138001",
                state: "REQUESTED",
                reply: "",
                _effectiveState: "REQUESTED",
                _actionable: true,
              },
              {
                id: "apt_suspended_02",
                version: 1,
                ownerId: "usr_b2",
                merchantId: "mer_01",
                lotId: "lot_02",
                _lotTitle: "已下架冲床清仓批次",
                requestedAt: "2027-01-11T06:00:00Z",
                message: "到仓核验",
                state: "REQUESTED",
                reply: "",
                _effectiveState: "INVALIDATED",
                _invalidReason: "LOT_UNAVAILABLE",
                _actionable: false,
              },
              {
                id: "apt_cancelled_03",
                version: 2,
                ownerId: "usr_b3",
                merchantId: "mer_01",
                lotId: "lot_03",
                _lotTitle: "闲置货架清仓批次",
                requestedAt: "2027-01-12T06:00:00Z",
                message: "改期取消",
                state: "CANCELLED",
                reply: "",
                _effectiveState: "CANCELLED",
                _actionable: false,
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const staffMerchant = {
      id: "mer_01",
      name: "嘉兴智能制造清仓仓",
      state: "ACTIVE",
      owner: false,
      roles: ["CLEARANCE_EDITOR"],
      permissions: ["merchant.clearance.edit"],
    };
    const staffUser: LiveUser = {
      id: "usr_staff_ce",
      login: "ce_staff",
      roles: ["SELLER"],
      permissions: [],
      merchants: [staffMerchant],
      suppliers: [],
    };
    const staffAccess = resolveAccessContext({
      workspace: "merchant",
      liveUser: staffUser,
      currentMerchant: staffMerchant,
    });

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiriesPage
            liveUserId={staffUser.id}
            merchantId="mer_01"
            access={staffAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("在售工业注塑机批次")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /清仓议价单/ })).toBeNull();
    expect(
      requestedUrls.some((url) => url.includes("view=quotes")),
    ).toBe(false);
    expect(
      requestedUrls.some(
        (url) => url.includes("view=appointments") && url.includes("enrich=true"),
      ),
    ).toBe(true);

    // 仅 1 条有效 REQUESTED 计入待确认角标，下架批次隐藏“回复接待”按钮
    expect(screen.getByText("1 待确认")).toBeTruthy();
    const replyButtons = screen.getAllByRole("button", { name: "回复接待" });
    expect(replyButtons).toHaveLength(1);
    expect(
      screen.getAllByRole("button", { name: "查看详情" }).length,
    ).toBeGreaterThanOrEqual(2);

    // 已取消预约归入“已婉拒 / 已取消”且回复列显示“预约已取消”
    expect(APPOINTMENT_TAB_LABELS.DECLINED).toBe("已婉拒 / 已取消");
    expect(
      screen.getByRole("tab", { name: /已婉拒 \/ 已取消 \(2\)/ }),
    ).toBeTruthy();
    expect(screen.getByText("预约已取消")).toBeTruthy();
  });

  it("#437 & #438 & #444 & #445 & #446: buyer inquiry stats & BuyerInquiriesTab handle OUT_OF_STOCK quotes, invalid appointments, _lotTitle, cancel popconfirm, and CONSUMED order link", async () => {
    const nowMs = Date.parse("2026-12-11T03:00:00Z");
    const quotes: BuyerQuote[] = [
      {
        id: "qt_stockout_01",
        version: 2,
        ownerId: "usr_b1",
        merchantId: "mer_01",
        lotId: "lot_sold_01",
        saleMode: "TAKE_ALL",
        quantity: 1,
        goodsTotalCents: 380000,
        state: "ISSUED",
        expiresAt: "2026-12-15T03:00:00Z",
        _lotTitle: "整批抢手激光切割机",
        _effectiveState: "INVALIDATED",
        _invalidReason: "OUT_OF_STOCK",
        _actionable: false,
      },
      {
        id: "qt_consumed_02",
        version: 4,
        ownerId: "usr_b1",
        merchantId: "mer_01",
        lotId: "lot_deal_02",
        saleMode: "PIECE",
        quantity: 5,
        goodsTotalCents: 125000,
        state: "CONSUMED",
        orderId: "ord_202612118899",
        _lotTitle: "品牌变频器按件清仓",
        _lotUnit: "台",
        _effectiveState: "CONSUMED",
        _actionable: false,
      },
    ];
    const appointments: EnrichedBuyerAppointment[] = [
      {
        id: "apt_down_01",
        version: 1,
        ownerId: "usr_b1",
        merchantId: "mer_01",
        lotId: "lot_down_99",
        _lotTitle: "已下架重型液压剪板机",
        requestedAt: "2026-12-14T06:00:00Z",
        state: "REQUESTED",
        _effectiveState: "INVALIDATED",
        _invalidReason: "LOT_UNAVAILABLE",
        _actionable: false,
      },
      {
        id: "apt_active_02",
        version: 1,
        ownerId: "usr_b1",
        merchantId: "mer_01",
        lotId: "lot_open_88",
        _lotTitle: "在售精密数控车床批次",
        requestedAt: "2026-12-15T06:00:00Z",
        state: "REQUESTED",
        _effectiveState: "REQUESTED",
        _actionable: true,
      },
    ];

    const stats = summarizeBuyerInquiryStats(quotes, appointments, nowMs);
    expect(stats.pendingQuoteCount).toBe(0);
    expect(stats.pendingAppointmentCount).toBe(1);
    expect(stats.activeInquiries).toBe(1);

    const cancelSpy = vi
      .spyOn(storefrontApi, "cancelAppointment")
      .mockResolvedValue({ ok: true });
    const openedOrders: string[] = [];
    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);
    const gateRef = { current: createKeyedActionGate() };
    gateRef.current.activate();

    render(
      <QueryClientProvider client={queryClient}>
        <BuyerInquiriesTab
          actionGateRef={gateRef}
          initialInquirySubTab="quotes"
          quotes={quotes}
          appointments={appointments}
          quoteNowMs={nowMs}
          quotesError={null}
          appointmentsError={null}
          onSyncQuoteNow={() => undefined}
          onReload={async () => undefined}
          onBackToMarket={() => undefined}
          onOpenProductById={() => undefined}
          onCheckoutWithQuote={() => undefined}
          onOpenOrder={(orderId) => openedOrders.push(orderId)}
          onNotify={() => undefined}
        />
      </QueryClientProvider>,
    );

    // #438: OUT_OF_STOCK 议价单展示售罄原因且禁用“接受报价并下单”按钮
    expect(
      screen.getByText(/已被抢订售罄或剩余可售库存不足/),
    ).toBeTruthy();
    const disabledAcceptBtn = screen.getByRole("button", {
      name: "接受报价并下单",
    }) as HTMLButtonElement;
    expect(disabledAcceptBtn.disabled).toBe(true);

    // #446: CONSUMED 议价单展示关联订单号并提供“查看订单”跳转
    expect(screen.getByText(/关联订单号：/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /查看订单/ }));
    expect(openedOrders).toEqual(["ord_202612118899"]);

    // 切换至“预约看货记录”校验 #444 _lotTitle 与 #445 取消预约二次确认
    fireEvent.click(screen.getByRole("tab", { name: /预约看货记录/ }));
    expect(await screen.findByText("已下架重型液压剪板机")).toBeTruthy();
    expect(screen.queryByText("企业清仓商品批次")).toBeNull();

    const cancelTrigger = screen.getByRole("button", { name: "取消预约" });
    fireEvent.click(cancelTrigger);
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(screen.getByText("确认取消该看货预约？")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() => {
      expect(cancelSpy).toHaveBeenCalledWith("apt_active_02");
    });
  });

  it("#439 & #447: InquiryReplyDrawer caps quote validity to min(now + 7d, lot.expiresAt), displays batch deadline, and clears validation error on input change", async () => {
    const nowMs = Date.now();
    const lotExpiresIso = new Date(nowMs + 48 * 3600_000).toISOString();
    const lotFloorMs = Math.floor(Date.parse(lotExpiresIso) / 60_000) * 60_000;

    const quote: Quote = {
      id: "qt_exp_01",
      buyer: "采购商 #8801",
      product: "临期清仓空压机批次",
      quantity: 2,
      target: 0,
      status: "待回复",
      expires: "—",
      rawState: "REQUESTED",
      lotId: "lot_48h",
      merchantId: "mer_01",
      lotExpiresAtIso: lotExpiresIso,
      unit: "台",
    };
    const product: Product = {
      id: "lot_48h",
      title: "临期清仓空压机批次",
      mode: "clearance",
      status: "PUBLISHED",
      merchantId: "mer_01",
      merchantName: "测试商家",
      category: "INDUSTRIAL",
      price: 0,
      stock: 5,
      sold: 0,
      updatedAt: "—",
      cover: "清",
      accent: "steel",
    };

    expect(resolveCappedQuoteReplyExpiryMs(quote, nowMs)).toBe(lotFloorMs);
    expect(computeCappedValidityPresetMs(168, lotExpiresIso, nowMs)).toBe(
      lotFloorMs,
    );

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiryReplyDrawer
            merchantId="mer_01"
            quote={quote}
            product={product}
            canReply
            onChange={() => undefined}
            onNotify={() => undefined}
            onClose={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText("批次截止时间")).toBeTruthy();
    const expiryInput = screen.getByLabelText("报价有效期") as HTMLInputElement;
    expect(expiryInput.value).toBe(formatDateTimeInput(new Date(lotFloorMs)));

    // 点击“7天有效”快捷标签仍截断至批次截止时间
    fireEvent.click(screen.getByText("7天有效"));
    expect(expiryInput.value).toBe(formatDateTimeInput(new Date(lotFloorMs)));

    // #447: 输入非法单价 0 触发红框，修改单价后即时清除报错
    const priceInput = screen.getByLabelText("含税报价单价");
    fireEvent.change(priceInput, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "提交报价" }));
    expect(await screen.findByText("请填写有效的含税单价")).toBeTruthy();

    fireEvent.change(priceInput, { target: { value: "95" } });
    expect(screen.queryByText("请填写有效的含税单价")).toBeNull();

    // 手动输入超过批次截止日 6 小时的有效期，前端直接拦截
    const overLotInput = formatDateTimeInput(
      new Date(lotFloorMs + 6 * 3600_000),
    );
    fireEvent.change(expiryInput, { target: { value: overLotInput } });
    fireEvent.click(screen.getByRole("button", { name: "提交报价" }));
    expect(
      await screen.findByText(/报价有效期不能晚于清仓批次截止时间/),
    ).toBeTruthy();
  });

  it("#440: AppointmentReplyDrawer enforces maxLength=1000 with live counter, and mini-program detail.wxml sets maxlength=1000 on both textareas", () => {
    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <AppointmentReplyDrawer
            merchantId="mer_01"
            appointment={{
              id: "apt_len_01",
              version: 1,
              ownerId: "usr_b1",
              buyerDisplay: "李工 13900001111",
              merchantId: "mer_01",
              lotId: "lot_01",
              lotTitle: "清仓电机批次",
              requestedAt: "2027-02-01T06:00:00Z",
              message: "到场验货",
              state: "REQUESTED",
              reply: "",
            }}
            canReply
            lotTitleMap={new Map()}
            onReplied={() => undefined}
            onNotify={() => undefined}
            onClose={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const textarea = screen.getByLabelText(
      "看货预约回复内容",
    ) as HTMLTextAreaElement;
    expect(textarea.maxLength).toBe(1000);
    expect(screen.getByText("0/1000")).toBeTruthy();

    fireEvent.change(textarea, { target: { value: "门岗登记后直达3号库" } });
    expect(screen.getByText("10/1000")).toBeTruthy();

    const detailWxmlPath = path.resolve(
      __dirname,
      "../../mini-program/subpackages/catalog/pages/detail/index.wxml",
    );
    const detailWxml = fs.readFileSync(detailWxmlPath, "utf8");
    const textareaTags = detailWxml.match(/<textarea\b[^>]*>/g) ?? [];
    expect(textareaTags.length).toBe(2);
    for (const tag of textareaTags) {
      expect(tag).toContain('maxlength="1000"');
    }
  });

  it("#442 & #445 & #447: ProductInquiryDrawer dynamic note maxLength, piece unit from assets[0].unit, draft reset, in-flight close lock, and ProductPhoto 64px compact fallback", async () => {
    const detail: CatalogDetail = {
      id: "lot_piece_01",
      scene: "CLEARANCE",
      saleMode: "PIECE",
      negotiable: true,
      merchantId: "mer_01",
      merchantName: "苏州仓储设备厂",
      available: 20,
      availability: "AVAILABLE",
      title: "重型仓储货架清仓余货超长标题测试",
      category: "STORAGE",
      priceCents: 45000,
      assets: [{ name: "重型层板货架", quantity: 20, unit: "组" }],
    };

    expect(resolveInquiryPieceUnit(detail, "件")).toBe("组");
    expect(computeMaxBidNoteLength("450")).toBe(990);

    const deferredBid = createDeferred<{ ok: boolean }>();
    const bidPayloads: Array<{
      lotId: string;
      quantity: number;
      message: string;
    }> = [];
    vi.spyOn(storefrontApi, "requestQuotation").mockImplementation(
      (lotId, quantity, message) => {
        bidPayloads.push({ lotId, quantity, message });
        return deferredBid.promise;
      },
    );

    let closedCount = 0;
    const { rerender } = render(
      <ProductInquiryDrawer
        mode="bid"
        openToken={1}
        hidden={false}
        detail={detail}
        isTakeAll={false}
        safeQty={2}
        parsedQty={2}
        minQty={1}
        stepQty={1}
        unit="件"
        estTotalCents={90000}
        isLoggedIn
        onClose={() => {
          closedCount += 1;
        }}
        onRequireLogin={() => undefined}
        onOpenMyQuotes={() => undefined}
        onUnavailable={() => undefined}
        onNotify={() => undefined}
      />,
    );

    // #447: 头部展示“2 组”而非回退“2 件”
    expect(screen.getByText(/数量 2 组/)).toBeTruthy();

    // #442: 填写意向总价 450 后，备注最大长度与计数器动态扣减为 990，填满可正常提交
    const priceInput = screen.getByPlaceholderText(/挂牌价/) as HTMLInputElement;
    fireEvent.change(priceInput, { target: { value: "450" } });
    expect(screen.getByText("0/990")).toBeTruthy();

    const noteInput = screen.getByPlaceholderText(
      /本周可安排车辆自提/,
    ) as HTMLInputElement;
    expect(noteInput.maxLength).toBe(990);
    fireEvent.change(noteInput, { target: { value: "甲".repeat(990) } });
    expect(screen.getByText("990/990")).toBeTruthy();

    // #445: 提交在途锁定关闭（取消按钮、关闭按钮与 Escape 均不可关闭弹窗）
    const bidForm = screen
      .getByRole("button", { name: "提交议价申请" })
      .closest("form");
    expect(bidForm).toBeTruthy();
    if (bidForm) fireEvent.submit(bidForm);
    await waitFor(() => {
      expect(bidPayloads).toHaveLength(1);
    });
    expect(bidPayloads[0].message.length).toBe(1000);
    expect(
      (screen.getByRole("button", { name: "取消" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(closedCount).toBe(0);

    await act(async () => {
      deferredBid.resolve({ ok: true });
    });
    await waitFor(() => {
      expect(closedCount).toBe(1);
    });

    // #445: 未提交草稿关闭后重开自动清空
    rerender(
      <ProductInquiryDrawer
        mode="bid"
        openToken={2}
        hidden={false}
        detail={detail}
        isTakeAll={false}
        safeQty={2}
        parsedQty={2}
        minQty={1}
        stepQty={1}
        unit="件"
        estTotalCents={90000}
        isLoggedIn
        onClose={() => {
          closedCount += 1;
        }}
        onRequireLogin={() => undefined}
        onOpenMyQuotes={() => undefined}
        onUnavailable={() => undefined}
        onNotify={() => undefined}
      />,
    );
    const reopenedPrice = screen.getByPlaceholderText(
      /挂牌价/,
    ) as HTMLInputElement;
    fireEvent.change(reopenedPrice, { target: { value: "666" } });
    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    rerender(
      <ProductInquiryDrawer
        mode="none"
        openToken={2}
        hidden={false}
        detail={detail}
        isTakeAll={false}
        safeQty={2}
        parsedQty={2}
        minQty={1}
        stepQty={1}
        unit="件"
        estTotalCents={90000}
        isLoggedIn
        onClose={() => undefined}
        onRequireLogin={() => undefined}
        onOpenMyQuotes={() => undefined}
        onUnavailable={() => undefined}
        onNotify={() => undefined}
      />,
    );
    rerender(
      <ProductInquiryDrawer
        mode="bid"
        openToken={3}
        hidden={false}
        detail={detail}
        isTakeAll={false}
        safeQty={2}
        parsedQty={2}
        minQty={1}
        stepQty={1}
        unit="件"
        estTotalCents={90000}
        isLoggedIn
        onClose={() => undefined}
        onRequireLogin={() => undefined}
        onOpenMyQuotes={() => undefined}
        onUnavailable={() => undefined}
        onNotify={() => undefined}
      />,
    );
    expect(
      (screen.getByPlaceholderText(/挂牌价/) as HTMLInputElement).value,
    ).toBe("");

    // #447: 预约看货报错后修改日期立即清除报错
    rerender(
      <ProductInquiryDrawer
        mode="visit"
        openToken={4}
        hidden={false}
        detail={detail}
        isTakeAll={false}
        safeQty={2}
        parsedQty={2}
        minQty={1}
        stepQty={1}
        unit="件"
        estTotalCents={90000}
        isLoggedIn
        onClose={() => undefined}
        onRequireLogin={() => undefined}
        onOpenMyQuotes={() => undefined}
        onUnavailable={() => undefined}
        onNotify={() => undefined}
      />,
    );
    const dateInput = document.querySelector(
      'input[type="date"]',
    ) as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: "2020-01-01" } });
    const visitForm = screen
      .getByRole("button", { name: "确认预约看货" })
      .closest("form");
    expect(visitForm).toBeTruthy();
    if (visitForm) fireEvent.submit(visitForm);
    expect(await screen.findByRole("alert")).toBeTruthy();

    fireEvent.change(dateInput, { target: { value: "2027-06-01" } });
    expect(screen.queryByRole("alert")).toBeNull();

    // #447: ProductPhoto 64px 无图占位缩略图使用紧凑溢出保护与 4 字收敛
    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ProductPhoto
          listingId="lot_missing_img"
          title="超长已下架清仓商品标题防裁切"
          className="h-16 w-16 shrink-0 rounded-xl border border-line"
        />
      </QueryClientProvider>,
    );
    const fallbackBox = container.querySelector(
      '[aria-label="超长已下架清仓商品标题防裁切"]',
    );
    expect(fallbackBox?.className).toContain("overflow-hidden");
    expect(within(container).getByText("超长已下")).toBeTruthy();
  });

  it("#437 & #438 & #444: mini-program pages/quotes/index.js requests appointments with enrich=true, preserves _lotTitle, and disables OUT_OF_STOCK quotes", async () => {
    const req = createRequire(import.meta.url);
    const uiPath = req.resolve("../../mini-program/utils/ui.js");
    const quotesPagePath = req.resolve("../../mini-program/subpackages/service/pages/quotes/index.js");

    const allCalls: Array<{ view: string; params?: Record<string, string> }> = [];
    const originalUiCache = req.cache[uiPath];
    delete req.cache[quotesPagePath];

    let capturedPageDef: Record<string, unknown> | null = null;
    const g = globalThis as Record<string, unknown>;
    const prevPage = g.Page;
    g.Page = (def: Record<string, unknown>) => {
      capturedPageDef = def;
    };

    req.cache[uiPath] = {
      id: uiPath,
      filename: uiPath,
      loaded: true,
      exports: {
        api: {
          session: () => "tok_mp_1",
          all: async (view: string, params?: Record<string, string>) => {
            allCalls.push({ view, params });
            if (view === "quotes") {
              return [
                {
                  id: "qt_mp_oos",
                  lotId: "lot_mp_down",
                  saleMode: "TAKE_ALL",
                  quantity: 1,
                  goodsTotalCents: 200000,
                  state: "ISSUED",
                  expiresAt: "2027-02-01T00:00:00Z",
                  _lotTitle: "整批售罄叉车清仓",
                  _effectiveState: "INVALIDATED",
                  _invalidReason: "OUT_OF_STOCK",
                  _actionable: false,
                },
              ];
            }
            if (view === "appointments") {
              return [
                {
                  id: "apt_mp_down",
                  lotId: "lot_mp_down",
                  requestedAt: "2027-02-02T06:00:00Z",
                  state: "REQUESTED",
                  reply: "",
                  _lotTitle: "下架保留原名清仓发电机",
                  _effectiveState: "INVALIDATED",
                  _invalidReason: "LOT_UNAVAILABLE",
                  _actionable: false,
                },
              ];
            }
            return [];
          },
          request: async () => {
            throw new Error("404 NOT_FOUND");
          },
        },
        run: async (_ctx: unknown, fn: () => Promise<void>) => fn(),
        money: (cents: number) => (Number(cents || 0) / 100).toFixed(2),
        state: (s: string) => s,
        shortId: (id: string) => String(id).slice(-4),
        timeText: (iso: string) => iso || "",
        images: () => [],
        label: (_group: string, s: string) => s,
        go: () => undefined,
      },
    } as NodeModule;

    try {
      req(quotesPagePath);
      expect(capturedPageDef).toBeTruthy();
      const pageInstance = {
        ...capturedPageDef,
        data: { ...(capturedPageDef?.data as Record<string, unknown>) },
        setData(patch: Record<string, unknown>) {
          Object.assign(this.data, patch);
        },
      };
      await (pageInstance as unknown as { load: () => Promise<void> }).load();

      expect(allCalls).toContainEqual({
        view: "appointments",
        params: { enrich: "true" },
      });
      const mpQuotes = pageInstance.data.items as Array<Record<string, unknown>>;
      const mpApts = pageInstance.data.appointments as Array<
        Record<string, unknown>
      >;
      expect(mpQuotes[0].canAcceptAndBuy).toBe(false);
      expect(mpQuotes[0].stateText).toBe("已售罄失效");
      expect(mpQuotes[0].showDisabledAccept).toBe(true);
      expect(mpApts[0].lotTitle).toBe("下架保留原名清仓发电机");
      expect(mpApts[0].canCancel).toBe(false);
      expect(mpApts[0].stateText).toBe("批次已下架失效");
    } finally {
      if (prevPage === undefined) delete g.Page;
      else g.Page = prevPage;
      delete req.cache[quotesPagePath];
      if (originalUiCache) req.cache[uiPath] = originalUiCache;
      else delete req.cache[uiPath];
    }
  });

  it("pure helper assertions for merchant appointment validity & counts", () => {
    const nowMs = Date.parse("2026-12-11T06:00:00Z");
    const expiredApt = {
      id: "a1",
      version: 1,
      ownerId: "u1",
      buyerDisplay: "客户A",
      merchantId: "m1",
      lotId: "l1",
      lotTitle: "批次1",
      requestedAt: "2026-12-11T04:00:00Z",
      message: "",
      state: "REQUESTED",
      reply: "",
    };
    const meta = resolveMerchantAppointmentMeta(expiredApt, nowMs);
    expect(meta.actionable).toBe(false);
    expect(meta.tab).toBe("DECLINED");
    expect(formatMerchantAppointmentReply(expiredApt, nowMs)).toContain(
      "预约时间已过",
    );
    const counts = computeAppointmentCounts([expiredApt], nowMs);
    expect(counts.REQUESTED).toBe(0);
    expect(counts.DECLINED).toBe(1);
  });
});
