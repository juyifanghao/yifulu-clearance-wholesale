import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import {
  resolveAccessContext,
  type AccessContext,
} from "../src/domain/accessControl";
import {
  formatQuoteSummary,
  resolveQuoteValidity,
  validateQuoteUnitPrice,
} from "../src/domain/clearanceValidity";
import { resolveErrorMessage } from "../src/domain/errorCatalog";
import {
  createAppQueryClient,
  registerAppQueryClient,
} from "../src/hooks/useAppQueryClient";
import { InquiriesPage } from "../src/pages/merchant/InquiriesPage";
import { computeQuoteReplyPreview } from "../src/pages/merchant/clearance/clearanceHelpers";
import { AppointmentReplyDrawer } from "../src/pages/merchant/inquiries/AppointmentReplyDrawer";
import { InquiryReplyDrawer } from "../src/pages/merchant/inquiries/InquiryReplyDrawer";
import { unwrapJsonResponse } from "../src/services/apiBoundary";
import type { LiveUser, Product, Quote } from "../src/types";
import { extractMainlandMobile } from "../src/utils/format";

function ensureDomObservers() {
  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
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
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as typeof ResizeObserver;
  }
  if (typeof window.getComputedStyle === "function") {
    const originalGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (element: Element) => originalGetComputedStyle(element),
    );
  }
}

function makeMerchantAccess(
  permissions: string[],
  merchantId = "mer_shop_a",
): AccessContext {
  const merchant = {
    id: merchantId,
    name: `测试店铺 ${merchantId}`,
    state: "ACTIVE" as const,
    owner: false,
    permissions,
  };
  const user: LiveUser = {
    id: "usr_m04_01",
    login: "m04_staff",
    name: "M04 测试员工",
    roles: ["SELLER"],
    permissions: [],
    merchants: [merchant],
    suppliers: [],
  };
  return resolveAccessContext({
    workspace: "merchant",
    liveUser: user,
    currentMerchant: merchant,
  });
}

const sampleProduct: Product = {
  id: "lot_m04_01",
  title: "工业螺杆空压机整批",
  mode: "clearance",
  status: "PUBLISHED",
  merchantId: "mer_shop_a",
  merchantName: "精工设备旗舰店",
  category: "EQUIPMENT",
  price: 1000,
  stock: 10,
  sold: 0,
  updatedAt: "2026-12-10 10:00",
  cover: "空",
  accent: "steel",
};

beforeEach(() => {
  ensureDomObservers();
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

describe("M04 Merchant Inquiries & Viewing Appointments Fixes (#519-#528)", () => {
  it("#519: switches to an empty ShopB without falling back to /api/me or merchants[0], and supports cross-shop quote staff on ShopB", async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes("merchantId=mer_shop_a")) {
        return Response.json(
          { code: "FORBIDDEN", message: "无权访问 ShopA" },
          { status: 403 },
        );
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    const shopA = {
      id: "mer_shop_a",
      name: "ShopA",
      state: "ACTIVE" as const,
      owner: false,
      permissions: ["merchant.order.read"],
    };
    const shopB = {
      id: "mer_shop_b",
      name: "ShopB（空店）",
      state: "ACTIVE" as const,
      owner: false,
      permissions: ["merchant.quote.read", "merchant.quote.reply"],
    };
    const shopBStaffUser: LiveUser = {
      id: "usr_cross_shop",
      login: "cross_shop_staff",
      name: "跨店员工",
      roles: ["SELLER"],
      permissions: [],
      merchants: [shopA, shopB],
      suppliers: [],
    };
    const shopBAccess = resolveAccessContext({
      workspace: "merchant",
      liveUser: shopBStaffUser,
      currentMerchant: shopB,
    });

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiriesPage
            liveUserId={shopBStaffUser.id}
            merchantId="mer_shop_b"
            merchantState="ACTIVE"
            access={shopBAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(
        requestedUrls.some(
          (url) =>
            url.includes("view=quotes") && url.includes("merchantId=mer_shop_b"),
        ),
      ).toBe(true);
      expect(
        requestedUrls.some(
          (url) =>
            url.includes("view=appointments") &&
            url.includes("merchantId=mer_shop_b"),
        ),
      ).toBe(true);
    });

    expect(requestedUrls.some((url) => url.includes("/api/me"))).toBe(false);
    expect(requestedUrls.some((url) => url.includes("mer_shop_a"))).toBe(false);

    // Even if merchantId is temporarily omitted, InquiriesPage must never call /api/me to pick merchants[0]
    rerender(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiriesPage
            liveUserId={shopBStaffUser.id}
            merchantId={undefined}
            access={shopBAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requestedUrls.some((url) => url.includes("/api/me"))).toBe(false);
  });

  it("#520 & #524: maps BUYER_ACCOUNT_DISABLED and merchant SELF_APPROVAL_FORBIDDEN without logging out active merchant", async () => {
    expect(resolveErrorMessage("BUYER_ACCOUNT_DISABLED", "merchant")).toBe(
      "该采购商账号已停用，无法继续报价",
    );
    expect(resolveErrorMessage("SELF_APPROVAL_FORBIDDEN", "merchant")).toBe(
      "不能为本人发起的询盘提交报价，请由其他店铺成员处理",
    );
    expect(resolveErrorMessage("SELF_APPROVAL_FORBIDDEN", "platform")).toBe(
      "不能审核或操作本人及所属商家，请由其他审核员处理",
    );

    const onAccountDisabled = vi.fn();
    const disabledBuyerResponse = new Response(
      JSON.stringify({
        code: "BUYER_ACCOUNT_DISABLED",
        message: "BUYER_ACCOUNT_DISABLED",
        txOutcome: "REJECTED",
      }),
      { status: 422, headers: { "Content-Type": "application/json" } },
    );

    await expect(
      unwrapJsonResponse(disabledBuyerResponse, {
        surface: "merchant",
        onAccountDisabled,
        strictCommandEnvelope: true,
      }),
    ).rejects.toThrow("该采购商账号已停用，无法继续报价");
    expect(onAccountDisabled).not.toHaveBeenCalled();

    // Render InquiryReplyDrawer and verify merchant surface error for SELF_APPROVAL_FORBIDDEN
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: "SELF_APPROVAL_FORBIDDEN",
          message: "SELF_APPROVAL_FORBIDDEN",
          txOutcome: "REJECTED",
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      ),
    );

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    const quote: Quote = {
      id: "qt_self_01",
      buyer: "采购商 #SELF01",
      product: sampleProduct.title,
      quantity: 2,
      target: 500,
      status: "待回复",
      expires: "—",
      rawState: "REQUESTED",
      lotId: sampleProduct.id,
      merchantId: "mer_shop_a",
      unit: "台",
    };

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiryReplyDrawer
            merchantId="mer_shop_a"
            quote={quote}
            product={sampleProduct}
            canReply
            isMerchantActive
            onChange={() => undefined}
            onNotify={() => undefined}
            onClose={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "提交报价" }));
    expect(
      await screen.findByText(
        "不能为本人发起的询盘提交报价，请由其他店铺成员处理",
      ),
    ).toBeTruthy();
  });

  it("#521: supports cursor pagination Load More for quotes and never resets loaded page-2 appointments on quote reply", async () => {
    let appointmentFetchCount = 0;
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes("view=quotes")) {
        if (url.includes("cursor=q_cur_2")) {
          return Response.json({
            data: {
              items: [
                {
                  id: "qt_page2_01",
                  version: 1,
                  ownerId: "usr_b2",
                  merchantId: "mer_shop_a",
                  lotId: "lot_m04_01",
                  _lotTitle: "第二页议价商品",
                  quantity: 5,
                  goodsTotalCents: 250000,
                  state: "REQUESTED",
                  _effectiveState: "REQUESTED",
                  _actionable: true,
                  createdAt: "2026-12-10T01:00:00Z",
                },
              ],
              nextCursor: null,
            },
          });
        }
        return Response.json({
          data: {
            items: [
              {
                id: "qt_page1_01",
                version: 1,
                ownerId: "usr_b1",
                merchantId: "mer_shop_a",
                lotId: "lot_m04_01",
                _lotTitle: "第一页议价商品",
                quantity: 2,
                goodsTotalCents: 100000,
                state: "REQUESTED",
                _effectiveState: "REQUESTED",
                _actionable: true,
                createdAt: "2026-12-10T02:00:00Z",
              },
            ],
            nextCursor: "q_cur_2",
          },
        });
      }

      if (url.includes("view=appointments")) {
        appointmentFetchCount += 1;
        if (url.includes("cursor=apt_cur_2")) {
          return Response.json({
            data: {
              items: [
                {
                  id: "apt_page2_01",
                  version: 1,
                  ownerId: "usr_a2",
                  merchantId: "mer_shop_a",
                  lotId: "lot_m04_02",
                  _lotTitle: "第二页预约冷库机组",
                  requestedAt: "2027-03-02T06:00:00Z",
                  message: "预约第2页查验",
                  state: "REQUESTED",
                  reply: "",
                },
              ],
              nextCursor: null,
            },
          });
        }
        return Response.json({
          data: {
            items: [
              {
                id: "apt_page1_01",
                version: 1,
                ownerId: "usr_a1",
                merchantId: "mer_shop_a",
                lotId: "lot_m04_01",
                _lotTitle: "第一页预约电机",
                requestedAt: "2027-03-01T06:00:00Z",
                message: "预约第1页查验",
                state: "REQUESTED",
                reply: "",
              },
            ],
            nextCursor: "apt_cur_2",
          },
        });
      }

      if (url.includes("/api/commands/quotation.issue")) {
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: {
            id: "qt_page1_01",
            version: 2,
            state: "ISSUED",
            goodsTotalCents: 96000,
            expiresAt: "2026-12-14T08:00:00Z",
          },
        });
      }

      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);
    const access = makeMerchantAccess([
      "merchant.quote.read",
      "merchant.quote.reply",
    ]);

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiriesPage
            liveUserId="usr_m04_01"
            merchantId="mer_shop_a"
            merchantState="ACTIVE"
            access={access}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("第一页议价商品")).toBeTruthy();
    const loadMoreQuotesBtn = screen.getByRole("button", {
      name: "加载更多议价单",
    });
    fireEvent.click(loadMoreQuotesBtn);
    expect(await screen.findByText("第二页议价商品")).toBeTruthy();

    // Switch to appointments, load page 2 (1 -> 2 items)
    fireEvent.click(screen.getByRole("tab", { name: /实地看货预约/ }));
    expect(await screen.findByText("第一页预约电机")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));
    expect(await screen.findByText("第二页预约冷库机组")).toBeTruthy();
    const fetchesBeforeQuoteReply = appointmentFetchCount;

    // Switch back to quotes and issue a quote
    fireEvent.click(screen.getByRole("tab", { name: /清仓议价单/ }));
    const quoteButtons = await screen.findAllByRole("button", {
      name: "去报价",
    });
    fireEvent.click(quoteButtons[0]);
    const priceInput = await screen.findByLabelText("含税报价单价");
    fireEvent.change(priceInput, { target: { value: "480" } });
    fireEvent.click(screen.getByRole("button", { name: "提交报价" }));

    await waitFor(() => {
      expect(
        requestedUrls.some((u) => u.includes("/api/commands/quotation.issue")),
      ).toBe(true);
    });

    // Appointments must NOT be refetched or reset to page 1
    expect(appointmentFetchCount).toBe(fetchesBeforeQuoteReply);
    fireEvent.click(screen.getByRole("tab", { name: /实地看货预约 \(2\)/ }));
    expect(await screen.findByText("第二页预约冷库机组")).toBeTruthy();
  }, 30_000);

  it("#522: KPI 48h expiring filter matches count 1:1, distinguishes ACCEPTED vs CONSUMED, shows orderId and 已报单价", async () => {
    const nowMs = Date.now();
    const expiringIso = new Date(nowMs + 12 * 3600_000).toISOString();
    const farIso = new Date(nowMs + 120 * 3600_000).toISOString();

    const acceptedValidity = resolveQuoteValidity(
      { rawState: "ACCEPTED", expiresAtIso: farIso },
      nowMs,
    );
    const consumedValidity = resolveQuoteValidity(
      { rawState: "CONSUMED", expiresAtIso: farIso },
      nowMs,
    );
    expect(acceptedValidity.merchantStatus).toBe("已接受 · 待下单");
    expect(consumedValidity.merchantStatus).toBe("已下单成交");

    const quotes: Quote[] = [
      {
        id: "qt_wait_1",
        buyer: "采购商 #W1",
        product: "待报价商品A",
        quantity: 5,
        target: 200,
        status: "待回复",
        expires: "—",
        rawState: "REQUESTED",
        lotId: "lot_w1",
        merchantId: "mer_shop_a",
      },
      {
        id: "qt_wait_2",
        buyer: "采购商 #W2",
        product: "待报价商品B",
        quantity: 4,
        target: 300,
        status: "待回复",
        expires: "—",
        rawState: "REQUESTED",
        lotId: "lot_w2",
        merchantId: "mer_shop_a",
      },
      {
        id: "qt_exp_1",
        buyer: "采购商 #E1",
        product: "12小时临期已报价商品",
        quantity: 3,
        target: 400,
        status: "已报价",
        expires: "2026-12-12 00:00",
        expiresAtIso: expiringIso,
        rawState: "ISSUED",
        lotId: "lot_e1",
        merchantId: "mer_shop_a",
      },
      {
        id: "qt_far_1",
        buyer: "采购商 #F1",
        product: "5天后到期已报价商品",
        quantity: 3,
        target: 410,
        status: "已报价",
        expires: "2026-12-16 00:00",
        expiresAtIso: farIso,
        rawState: "ISSUED",
        lotId: "lot_f1",
        merchantId: "mer_shop_a",
      },
      {
        id: "qt_acc_1",
        buyer: "采购商 #ACC1",
        product: "买家已接受待下单商品",
        quantity: 2,
        target: 440,
        status: "已接受 · 待下单",
        expires: "2026-12-16 00:00",
        expiresAtIso: farIso,
        rawState: "ACCEPTED",
        lotId: "lot_acc1",
        merchantId: "mer_shop_a",
      },
      {
        id: "qt_con_1",
        buyer: "采购商 #CON1",
        product: "买家已下单成交商品",
        quantity: 2,
        target: 450,
        goodsTotalCents: 90000,
        status: "已下单成交",
        expires: "2026-12-16 00:00",
        expiresAtIso: farIso,
        rawState: "CONSUMED",
        orderId: "ord_deal_998877",
        lotId: "lot_con1",
        merchantId: "mer_shop_a",
      },
    ];

    const onOpenOrder = vi.fn();
    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);
    const access = makeMerchantAccess([
      "merchant.quote.read",
      "merchant.quote.reply",
    ]);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ data: { items: [], nextCursor: null } }),
    );

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiriesPage
            liveUserId="usr_m04_01"
            merchantId="mer_shop_a"
            merchantState="ACTIVE"
            quotes={quotes}
            products={[sampleProduct]}
            access={access}
            onOpenOrder={onOpenOrder}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // Click KPI "48小时内临期" -> must show ONLY the 1 expiring quote (1:1 match, never WAIT quotes!)
    fireEvent.click(screen.getByText("48小时内临期"));
    expect(screen.getByText("已筛选：48小时内临期 (1)")).toBeTruthy();
    expect(screen.getByText("12小时临期已报价商品")).toBeTruthy();
    expect(screen.queryByText("待报价商品A")).toBeNull();
    expect(screen.queryByText("5天后到期已报价商品")).toBeNull();

    // Clear expiring filter restores the QUOTED tab (2 quotes)
    fireEvent.click(screen.getByRole("button", { name: "清除临期筛选" }));
    expect(screen.getByText("5天后到期已报价商品")).toBeTruthy();

    // Switch to DEAL tab: verify distinct tags for ACCEPTED vs CONSUMED
    fireEvent.click(screen.getByRole("tab", { name: /已接受 \/ 已成交 \(2\)/ }));
    expect(screen.getByText("已接受 · 待下单")).toBeTruthy();
    expect(screen.getByText("已下单成交")).toBeTruthy();

    // Open CONSUMED quote drawer: verify real orderId, "查看订单" trigger, and "已报单价" (not "期望单价")
    const consumedRow = screen.getByText("买家已下单成交商品").closest("tr")!;
    fireEvent.click(within(consumedRow).getByRole("button", { name: "查看报价" }));

    expect(await screen.findByText("关联成交订单")).toBeTruthy();
    expect(screen.getByText(/已报单价 ¥450/)).toBeTruthy();
    expect(screen.queryByText(/期望单价 ¥450/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "查看订单" }));
    expect(onOpenOrder).toHaveBeenCalledWith("ord_deal_998877");
  });

  it("#523 & #524: quote-only staff avoids 404 /api/resources/lots/{id}, readonly & SUSPENDED disable all drawer controls", async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes("view=appointments")) {
        return Response.json({
          data: {
            items: [
              {
                id: "apt_enrich_01",
                version: 1,
                ownerId: "usr_buyer_01",
                merchantId: "mer_shop_a",
                lotId: "lot_pure_apt_01",
                _lotTitle: "纯看货预约专属高值冷库机组",
                requestedAt: "2027-04-01T06:00:00Z",
                message: "现场查验",
                state: "REQUESTED",
                reply: "",
              },
              {
                id: "apt_no_title_02",
                version: 1,
                ownerId: "usr_buyer_02",
                merchantId: "mer_shop_a",
                lotId: "lot_no_perm_02",
                requestedAt: "2027-04-02T06:00:00Z",
                message: "现场查验2",
                state: "REQUESTED",
                reply: "",
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);
    const readonlyAccess = makeMerchantAccess(["merchant.quote.read"]);

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiriesPage
            liveUserId="usr_m04_01"
            merchantId="mer_shop_a"
            merchantState="ACTIVE"
            access={readonlyAccess}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("tab", { name: /实地看货预约/ }));
    expect(
      await screen.findByText("纯看货预约专属高值冷库机组"),
    ).toBeTruthy();

    // Must include enrich=true and NEVER call /api/resources/lots/{id} without lot read permission
    expect(
      requestedUrls.some(
        (u) => u.includes("view=appointments") && u.includes("enrich=true"),
      ),
    ).toBe(true);
    expect(
      requestedUrls.some((u) => u.includes("/api/resources/lots/")),
    ).toBe(false);

    // Readonly AppointmentReplyDrawer disables all 6 preset buttons, textarea, and action buttons + shows readonly notice
    const replyBtns = screen.getAllByRole("button", { name: "回复接待" });
    fireEvent.click(replyBtns[0]);
    expect(
      await screen.findByText("当前岗位仅具备查看权限，无看货预约接待回复与取消权限"),
    ).toBeTruthy();
    const textarea = screen.getByLabelText("看货预约回复内容") as HTMLTextAreaElement;
    expect(textarea.disabled).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "已安排仓管接待，请携带身份证件准时到场",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "确认接待" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    cleanup();

    // Suspended merchant gate in InquiryReplyDrawer disables all inputs, presets, submit & withdraw
    const suspendedQuote: Quote = {
      id: "qt_susp_01",
      buyer: "采购商 #SUSP",
      product: sampleProduct.title,
      quantity: 3,
      target: 800,
      status: "待回复",
      expires: "—",
      rawState: "REQUESTED",
      lotId: sampleProduct.id,
      merchantId: "mer_shop_a",
    };
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiryReplyDrawer
            merchantId="mer_shop_a"
            quote={suspendedQuote}
            product={sampleProduct}
            canReply
            isMerchantActive={false}
            onChange={() => undefined}
            onNotify={() => undefined}
            onClose={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      screen.getByText(
        "当前店铺未处于营业状态，暂不可提交报价、二次改报或撤回议价单",
      ),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("含税报价单价") as HTMLInputElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByLabelText("报价有效期") as HTMLInputElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "7天有效" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "提交报价" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "撤回关闭" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("#525: supports ISSUED revise, quote withdraw, ACCEPTED appointment cancel, and preserves appointments when refresh hits 500", async () => {
    const commands: Array<{ url: string; body: Record<string, unknown> }> = [];
    let failAppointmentsRefresh = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("view=appointments")) {
        if (failAppointmentsRefresh) {
          return new Response(
            JSON.stringify({ code: "INTERNAL_ERROR", message: "服务异常" }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }
        return Response.json({
          data: {
            items: [
              {
                id: "apt_keep_01",
                version: 2,
                ownerId: "usr_buyer_a1",
                merchantId: "mer_shop_a",
                lotId: "lot_m04_01",
                _lotTitle: "已确认看货批次A",
                requestedAt: "2027-05-01T06:00:00Z",
                message: "准时到场",
                state: "ACCEPTED",
                reply: "已安排二号仓接待",
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.includes("/api/commands/")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        commands.push({ url, body });
        if (url.includes("quotation.issue")) {
          return Response.json({
            ok: true,
            txOutcome: "COMMITTED",
            data: {
              id: "qt_issued_01",
              version: 3,
              state: "ISSUED",
              goodsTotalCents: 180000,
              expiresAt: "2027-05-02T08:00:00Z",
            },
          });
        }
        if (url.includes("quotation.withdraw")) {
          return Response.json({
            ok: true,
            txOutcome: "COMMITTED",
            data: {
              id: "qt_issued_01",
              version: 4,
              state: "WITHDRAWN",
            },
          });
        }
        if (url.includes("appointment.cancel")) {
          return Response.json({
            ok: true,
            txOutcome: "COMMITTED",
            data: {
              id: "apt_keep_01",
              version: 3,
              ownerId: "usr_buyer_a1",
              merchantId: "mer_shop_a",
              lotId: "lot_m04_01",
              requestedAt: "2027-05-01T06:00:00Z",
              message: "准时到场",
              state: "CANCELLED",
              reply: "已安排二号仓接待",
            },
          });
        }
      }

      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    // 1. ISSUED quote drawer supports revising and withdrawing with Popconfirm
    const issuedQuote: Quote = {
      id: "qt_issued_01",
      buyer: "采购商 #ISS",
      product: sampleProduct.title,
      quantity: 2,
      target: 950,
      status: "已报价",
      expires: "2027-05-01 16:00",
      expiresAtIso: new Date(Date.now() + 48 * 3600_000).toISOString(),
      rawState: "ISSUED",
      lotId: sampleProduct.id,
      merchantId: "mer_shop_a",
      version: 2,
    };

    const onQuoteChange = vi.fn();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiryReplyDrawer
            merchantId="mer_shop_a"
            quote={issuedQuote}
            product={sampleProduct}
            canReply
            isMerchantActive
            onChange={onQuoteChange}
            onNotify={() => undefined}
            onClose={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const priceInput = screen.getByLabelText("含税报价单价");
    fireEvent.change(priceInput, { target: { value: "900" } });
    fireEvent.click(screen.getByRole("button", { name: "更新报价" }));

    await waitFor(() => {
      expect(
        commands.some((c) => c.url.includes("/api/commands/quotation.issue")),
      ).toBe(true);
    });
    expect(onQuoteChange).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "qt_issued_01",
        target: 900,
        goodsTotalCents: 180000,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "撤回议价" }));
    fireEvent.click(await screen.findByRole("button", { name: "确认撤回" }));
    await waitFor(() => {
      expect(
        commands.some((c) =>
          c.url.includes("/api/commands/quotation.withdraw"),
        ),
      ).toBe(true);
    });

    cleanup();

    // 2. Refresh appointments hitting 500 preserves loaded items & counts, and ACCEPTED drawer allows cancel
    const access = makeMerchantAccess([
      "merchant.quote.read",
      "merchant.quote.reply",
    ]);
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiriesPage
            liveUserId="usr_m04_01"
            merchantId="mer_shop_a"
            merchantState="ACTIVE"
            access={access}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("tab", { name: /实地看货预约/ }));
    expect(await screen.findByText("已确认看货批次A")).toBeTruthy();

    failAppointmentsRefresh = true;
    fireEvent.click(screen.getByRole("button", { name: /刷新预约/ }));

    expect(
      await screen.findByText("读取实地看货预约记录失败"),
    ).toBeTruthy();
    // Previously loaded row and tab count MUST remain intact!
    expect(screen.getByText("已确认看货批次A")).toBeTruthy();
    expect(screen.getByRole("tab", { name: /全部 \(1\)/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /已确认接待 \(1\)/ })).toBeTruthy();

    // Open ACCEPTED appointment drawer and cancel with Popconfirm
    fireEvent.click(screen.getByRole("button", { name: "查看详情" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "取消接待预约" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "确认取消接待" }),
    );
    await waitFor(() => {
      expect(
        commands.some((c) =>
          c.url.includes("/api/commands/appointment.cancel"),
        ),
      ).toBe(true);
    });
  }, 30_000);

  it("#526: displays real Shanghai createdAt, blocks <0.01 and >2 decimals, avoids 0折, and syncs exact cents", async () => {
    const mappedWithTime = formatQuoteSummary({
      id: "qt_time_01",
      ownerId: "usr_b1",
      merchantId: "mer_shop_a",
      lotId: "lot_01",
      _lotTitle: "测试批次",
      quantity: 3,
      goodsTotalCents: 3150,
      state: "ISSUED",
      expiresAt: "2026-12-14T08:00:00Z",
      createdAt: "2026-12-10T01:30:00Z",
    });
    expect(mappedWithTime.createdAt).toBe("2026-12-10 09:30");

    const mappedNoTime = formatQuoteSummary({
      id: "qt_time_02",
      ownerId: "usr_b1",
      merchantId: "mer_shop_a",
      lotId: "lot_01",
      _lotTitle: "测试批次",
      quantity: 3,
      goodsTotalCents: 3000,
      state: "REQUESTED",
      expiresAt: null,
    });
    expect(mappedNoTime.createdAt).toBe("近期提交");

    expect(validateQuoteUnitPrice("0.004", 3)).toEqual({
      ok: false,
      error: "含税单价不能低于 ¥0.01",
    });
    expect(validateQuoteUnitPrice("10.004", 3)).toEqual({
      ok: false,
      error: "含税单价最多支持 2 位小数",
    });
    expect(validateQuoteUnitPrice("10.50", 3)).toEqual({
      ok: true,
      unitPriceCents: 1050,
      goodsCents: 3150,
      normalizedUnitPrice: "10.50",
    });

    // Discount preview must NEVER show "0" (which rendered as "0折")
    const previewTiny = computeQuoteReplyPreview("0.004", 3, 100);
    expect(previewTiny.discountFold).toBe("<0.1");
    expect(previewTiny.discountFold).not.toBe("0");

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);

    const quote: Quote = {
      id: "qt_prec_01",
      buyer: "采购商 #P1",
      product: sampleProduct.title,
      quantity: 3,
      target: 100,
      status: "待回复",
      expires: "—",
      rawState: "REQUESTED",
      lotId: sampleProduct.id,
      merchantId: "mer_shop_a",
      unit: "台",
    };

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiryReplyDrawer
            merchantId="mer_shop_a"
            quote={quote}
            product={sampleProduct}
            canReply
            isMerchantActive
            onChange={() => undefined}
            onNotify={() => undefined}
            onClose={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const priceInput = screen.getByLabelText("含税报价单价");
    fireEvent.change(priceInput, { target: { value: "0.004" } });
    expect(screen.getByText("相当于日常价 <0.1折")).toBeTruthy();
    expect(screen.queryByText("相当于日常价 0折")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "提交报价" }));
    expect(await screen.findByText("含税单价不能低于 ¥0.01")).toBeTruthy();

    fireEvent.change(priceInput, { target: { value: "10.004" } });
    fireEvent.click(screen.getByRole("button", { name: "提交报价" }));
    expect(await screen.findByText("含税单价最多支持 2 位小数")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("#527: isolates quote vs appointment search queries and restricts mainland mobile regex against asset numbers", async () => {
    expect(
      extractMainlandMobile("核对资产编号12345678901现场通电查验，暂不留电话"),
    ).toBe("");
    expect(extractMainlandMobile("设备号1381234567890现场核验")).toBe("");
    expect(extractMainlandMobile("编号013812345678现场核验")).toBe("");
    expect(extractMainlandMobile("赵工 13700008899 下午两点到仓试机")).toBe(
      "13700008899",
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=appointments")) {
        return Response.json({
          data: {
            items: [
              {
                id: "apt_asset_01",
                version: 1,
                ownerId: "usr_3D09FE",
                merchantId: "mer_shop_a",
                lotId: "lot_m04_01",
                _lotTitle: "冷库主机清仓批次",
                requestedAt: "2027-06-01T06:00:00Z",
                message: "核对资产编号12345678901现场通电查验，暂不留电话",
                state: "REQUESTED",
                reply: "",
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);
    const access = makeMerchantAccess([
      "merchant.quote.read",
      "merchant.quote.reply",
    ]);

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiriesPage
            liveUserId="usr_m04_01"
            merchantId="mer_shop_a"
            merchantState="ACTIVE"
            quotes={[
              {
                id: "qt_iso_01",
                buyer: "采购商 #ISO",
                product: "唯一议价商品",
                quantity: 1,
                target: 500,
                status: "待回复",
                expires: "—",
                rawState: "REQUESTED",
                lotId: "lot_m04_01",
                merchantId: "mer_shop_a",
              },
            ]}
            products={[sampleProduct]}
            access={access}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // Search in quotes tab
    const quoteSearch = screen.getByLabelText("搜索询价") as HTMLInputElement;
    fireEvent.change(quoteSearch, { target: { value: "=CMD_ONLY_QUOTES" } });
    expect(quoteSearch.value).toBe("=CMD_ONLY_QUOTES");

    // Switch to appointments: search box must be empty and appointment MUST NOT be filtered out
    fireEvent.click(screen.getByRole("tab", { name: /实地看货预约/ }));
    expect(await screen.findByText("冷库主机清仓批次")).toBeTruthy();
    const aptSearch = screen.getByLabelText(
      "搜索实地看货预约",
    ) as HTMLInputElement;
    expect(aptSearch.value).toBe("");
    // Asset number 12345678901 must NEVER be masked as customer phone 123****8901
    expect(screen.queryByText(/123\*\*\*\*8901/)).toBeNull();
  });

  it("#528: guards footer Close with dirty confirmation (including expiry-only change), clamps long appointment replies, and fixes action column right", async () => {
    const queryClient = createAppQueryClient();
    registerAppQueryClient(queryClient);
    const onCloseQuote = vi.fn();

    const quote: Quote = {
      id: "qt_dirty_01",
      buyer: "采购商 #DIRTY",
      product: sampleProduct.title,
      quantity: 2,
      target: 500,
      status: "待回复",
      expires: "—",
      rawState: "REQUESTED",
      lotId: sampleProduct.id,
      merchantId: "mer_shop_a",
    };

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiryReplyDrawer
            merchantId="mer_shop_a"
            quote={quote}
            product={sampleProduct}
            canReply
            isMerchantActive
            onChange={() => undefined}
            onNotify={() => undefined}
            onClose={onCloseQuote}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // Changing ONLY expiry via 24小时有效 must mark dirty and guard footer "关闭"
    fireEvent.click(screen.getByRole("button", { name: "24小时有效" }));
    fireEvent.click(screen.getByRole("button", { name: "关 闭" }));
    expect(onCloseQuote).not.toHaveBeenCalled();
    expect(
      await screen.findByText(
        "当前修改的报价方案尚未提交，确认放弃已填写内容吗？",
      ),
    ).toBeTruthy();

    cleanup();

    // AppointmentReplyDrawer footer "关闭" also guards dirty reply draft
    const onCloseApt = vi.fn();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <AppointmentReplyDrawer
            merchantId="mer_shop_a"
            appointment={{
              id: "apt_dirty_01",
              version: 1,
              ownerId: "usr_b1",
              buyerDisplay: "采购商 #B1",
              merchantId: "mer_shop_a",
              lotId: "lot_m04_01",
              lotTitle: sampleProduct.title,
              requestedAt: "2027-07-01T06:00:00Z",
              message: "到场看货",
              state: "REQUESTED",
              reply: "",
            }}
            canReply
            isMerchantActive
            lotTitleMap={new Map()}
            onReplied={() => undefined}
            onNotify={() => undefined}
            onClose={onCloseApt}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const textarea = screen.getByLabelText("看货预约回复内容");
    fireEvent.change(textarea, { target: { value: "草稿回复内容" } });
    fireEvent.click(screen.getByRole("button", { name: "关 闭" }));
    expect(onCloseApt).not.toHaveBeenCalled();
    expect(
      await screen.findByText("当前填写的预约回复内容尚未提交，确认放弃吗？"),
    ).toBeTruthy();

    cleanup();

    // Long appointment reply uses line-clamp-2 and table renders fixed-right action column
    const longReply = "仓库接待指引说明".repeat(80);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("view=appointments")) {
        return Response.json({
          data: {
            items: [
              {
                id: "apt_long_01",
                version: 2,
                ownerId: "usr_b1",
                merchantId: "mer_shop_a",
                lotId: "lot_m04_01",
                _lotTitle: "长回复测试批次",
                requestedAt: "2027-07-01T06:00:00Z",
                message: "到场验货",
                state: "ACCEPTED",
                reply: longReply,
              },
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const access = makeMerchantAccess([
      "merchant.quote.read",
      "merchant.quote.reply",
    ]);
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiriesPage
            liveUserId="usr_m04_01"
            merchantId="mer_shop_a"
            merchantState="ACTIVE"
            quotes={[quote]}
            products={[sampleProduct]}
            access={access}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // Quote table action column has AntD fixed-right class
    expect(
      container.querySelector(".ant-table-cell-fix-right, .ant-table-cell-fix-end"),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /实地看货预约/ }));
    const replyCell = await screen.findByText(longReply);
    expect(replyCell.className).toContain("line-clamp-2");
    expect(
      container.querySelector(".ant-table-cell-fix-right, .ant-table-cell-fix-end"),
    ).toBeTruthy();

    await act(async () => undefined);
  });
});
