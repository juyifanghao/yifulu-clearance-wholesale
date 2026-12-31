// @vitest-environment happy-dom

import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import {
  formatWechatLogisticsLabel,
  humanizeWechatShippingError,
  isWechatShippingAbnormal,
  pickOrderPrimaryWechatSync,
  resolveWechatSyncPresentation,
} from "../src/constants/domainLabels";
import {
  MERCHANT_PERMISSION_CODES,
  PLATFORM_PERMISSION_CODES,
  resolveAccessContext,
  type AccessContext,
} from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { PlatformFinancePage } from "../src/pages/PlatformFinancePage";
import { ShippingPage } from "../src/pages/merchant/ShippingPage";
import { OrderDrawer } from "../src/pages/merchant/shipping/OrderDrawer";
import { OrderShipmentList } from "../src/pages/merchant/shipping/OrderShipmentList";
import { WechatShippingSyncModal } from "../src/pages/merchant/shipping/WechatShippingSyncModal";
import {
  INITIAL_CORRECTION,
  INITIAL_EXTENSION,
  INITIAL_PICKUP_VERIFY,
} from "../src/pages/merchant/shipping/orderDrawerModel";
import type { MerchantShipment } from "../src/queries/merchantQueries";
import type {
  LiveUser,
  Order,
  Product,
  WechatShippingSyncItem,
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

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeMerchantAccess(): AccessContext {
  const merchantRecord = {
    id: "mer_wx_01",
    name: "杭州微信同步测试店",
    role: "OWNER",
    state: "ACTIVE",
    sellerType: "FACTORY" as const,
    permissions: [...MERCHANT_PERMISSION_CODES],
  };
  const user: LiveUser = {
    id: "usr_wx_owner",
    login: "wx_owner",
    roles: ["SELLER"],
    permissions: [...MERCHANT_PERMISSION_CODES],
    merchants: [merchantRecord],
    suppliers: [],
  };
  return resolveAccessContext({
    workspace: "merchant",
    liveUser: user,
    currentMerchant: merchantRecord,
  });
}

function makeFinanceAccess(): AccessContext {
  const user: LiveUser = {
    id: "usr_fin_wx",
    login: "fin_wx",
    roles: ["FINANCE"],
    permissions: [...PLATFORM_PERMISSION_CODES],
    merchants: [],
    suppliers: [],
  };
  return resolveAccessContext({
    workspace: "platform",
    liveUser: user,
    currentMerchant: null,
  });
}

function makeWechatSync(
  overrides: Partial<WechatShippingSyncItem>,
): WechatShippingSyncItem {
  return {
    id: "wxs_default",
    version: 1,
    buyerUserId: "usr_buyer_01",
    merchantId: "mer_wx_01",
    orderId: "ord_wx_01",
    shipmentId: "shp_wx_01",
    transactionId: "42000020261214001",
    logisticsType: 1,
    expressCompany: "顺丰速运",
    trackingNo: "SF100000001",
    state: "SYNCED",
    attempts: 1,
    lastError: null,
    providerTraceId: "SIM_WXS_001",
    updatedAt: "2026-12-10T08:00:00Z",
    ...overrides,
  };
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: "ord_drawer_605",
    buyer: "张采购",
    merchant: "杭州微信同步测试店",
    merchantId: "mer_wx_01",
    mode: "wholesale",
    item: "304不锈钢标准桶",
    amount: 600,
    statusCode: "TO_SHIP",
    status: "待发货",
    createdAt: "2026-12-10 10:00",
    delivery: "物流",
    state: "ACTIVE",
    paymentState: "PAID",
    deliveryInfo: {
      receiver: "张采购",
      phone: "13800009999",
      address: "杭州市钱塘区1号",
    },
    lines: [
      {
        id: "l_605",
        listingId: "lst_605",
        stockId: "stk_605",
        title: "304不锈钢标准桶",
        quantity: 3,
        shipped: 0,
        received: 0,
        amount: 600,
        fulfillmentMode: "COMPANY_WAREHOUSE",
      },
    ],
    ...overrides,
  };
}

function makeProduct(): Product {
  return {
    id: "stk_605",
    title: "304不锈钢标准桶",
    mode: "wholesale",
    status: "PUBLISHED",
    merchantId: "mer_wx_01",
    merchantName: "杭州微信同步测试店",
    category: "工程材料",
    price: 200,
    stock: 20,
    sold: 3,
    updatedAt: "2026-12-10 10:00",
    cover: "桶",
    accent: "steel",
  };
}

function makeShipment(
  overrides: Partial<MerchantShipment> = {},
): MerchantShipment {
  return {
    id: "shp_wx_01",
    version: 1,
    ownerId: "usr_buyer_01",
    merchantId: "mer_wx_01",
    orderId: "ord_wx_01",
    method: "SHIP",
    quantities: { l_605: 3 },
    received: {},
    carrier: "顺丰速运",
    carrierCode: "SF",
    trackingNo: "SF100000001",
    trackingCorrectionCount: 0,
    previousCarrier: "",
    previousTrackingNo: "",
    fulfillmentMode: "COMPANY_WAREHOUSE",
    supplierId: "",
    pickupLocation: "",
    pickupExpiresAt: "",
    state: "SHIPPED",
    ...overrides,
  };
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

describe("Issues #596 & #601: WeChat shipping sync ACL, DEAD badge, negative error stripping & neutral skip styling", () => {
  it("normalizes all 5 lastError payloads, selects primary record by severity, and hides technical logisticsType=4", () => {
    expect(isWechatShippingAbnormal(makeWechatSync({ state: "FAILED" }))).toBe(
      true,
    );
    expect(isWechatShippingAbnormal(makeWechatSync({ state: "DEAD" }))).toBe(
      true,
    );
    expect(isWechatShippingAbnormal(makeWechatSync({ state: "PENDING" }))).toBe(
      false,
    );
    expect(
      isWechatShippingAbnormal(makeWechatSync({ state: "SKIPPED_NON_WECHAT" })),
    ).toBe(false);

    const syncedRec = makeWechatSync({ id: "w1", state: "SYNCED" });
    const deadRec = makeWechatSync({ id: "w2", state: "DEAD" });
    const failedRec = makeWechatSync({ id: "w3", state: "FAILED" });
    expect(pickOrderPrimaryWechatSync([syncedRec, deadRec])?.id).toBe("w2");
    expect(pickOrderPrimaryWechatSync([syncedRec, failedRec])?.id).toBe("w3");

    expect(
      formatWechatLogisticsLabel({ logisticsType: 4, expressCompany: null }),
    ).toBe("门店自提核销");
    expect(
      formatWechatLogisticsLabel({
        logisticsType: 1,
        expressCompany: "顺丰速运",
      }),
    ).toBe("顺丰速运");

    expect(
      humanizeWechatShippingError("WECHAT_ERR_-1:模拟沙箱首次网络抖动超时"),
    ).toBe("模拟沙箱首次网络抖动超时");
    expect(
      humanizeWechatShippingError("WECHAT_ERR_10060001: 订单不存在"),
    ).toBe("订单不存在");
    expect(
      humanizeWechatShippingError("WECHAT_SHIPPING_IN_PROGRESS:3:REPAIR"),
    ).toBe("正在向微信上报发货信息，请稍后刷新查看");
    expect(
      humanizeWechatShippingError("WECHAT_SHIPPING_WAITING_FOR_FINAL"),
    ).toBe("等待同单其他包裹同步后统一上报");
    expect(humanizeWechatShippingError("WECHAT_SHIPPING_UPLOAD_FAILED")).toBe(
      "微信发货信息上报失败，请稍后重试",
    );
    expect(
      humanizeWechatShippingError(
        "未配置小程序发货上报凭证（WECHAT_SHIPPING_UPLOAD_ENABLED）",
      ),
    ).toBe("当前环境未开通小程序发货信息上报");

    const verifyPres = resolveWechatSyncPresentation({
      state: "DEAD",
      lastError: "WECHAT_SHIPPING_VERIFY_RESULT",
    });
    expect(verifyPres.statusCode).toBe("VERIFY_REQUIRED");
    expect(verifyPres.severity).toBe("warning");
    expect(verifyPres.prefix).toBe("核查提示：");
    expect(verifyPres.showCardAlert).toBe(true);

    const skipPres = resolveWechatSyncPresentation({
      state: "SKIPPED_NON_WECHAT",
      lastError: "非真实微信支付订单，无需上报微信发货信息",
    });
    expect(skipPres.severity).toBe("muted");
    expect(skipPres.prefix).toBe("说明：");
    expect(skipPres.showCardAlert).toBe(false);
  });

  it("renders DEAD in ShippingPage abnormal badge, prioritizes DEAD over SYNCED in order row, and renders clean copy without yellow alerts for SKIPPED_NON_WECHAT", async () => {
    const items: WechatShippingSyncItem[] = [
      makeWechatSync({
        id: "wxs_synced",
        orderId: "ord_wx_multi",
        shipmentId: "shp_wx_1",
        state: "SYNCED",
        logisticsType: 4,
        expressCompany: null,
        trackingNo: null,
      }),
      makeWechatSync({
        id: "wxs_dead",
        orderId: "ord_wx_multi",
        shipmentId: "shp_wx_2",
        state: "DEAD",
        attempts: 8,
        logisticsType: 4,
        expressCompany: null,
        trackingNo: null,
        lastError: "WECHAT_ERR_-1:模拟沙箱首次网络抖动超时",
      }),
      makeWechatSync({
        id: "wxs_in_progress",
        orderId: "ord_wx_other",
        shipmentId: "shp_wx_3",
        state: "PENDING",
        attempts: 1,
        lastError: "WECHAT_SHIPPING_IN_PROGRESS:4",
      }),
      makeWechatSync({
        id: "wxs_skipped",
        orderId: "ord_wx_skip",
        shipmentId: "shp_wx_4",
        state: "SKIPPED_NON_WECHAT",
        attempts: 0,
        lastError: "非真实微信支付订单，无需上报微信发货信息",
      }),
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      if (url.includes("view=orders")) {
        return Response.json({
          data: {
            items: [
              {
                id: "ord_wx_multi",
                version: 1,
                merchantId: "mer_wx_01",
                scene: "WHOLESALE",
                state: "ACTIVE",
                paymentState: "PAID",
                goodsCents: 30000,
                freightCents: 0,
                totalCents: 30000,
                createdAt: "2026-12-10T06:00:00Z",
                delivery: {
                  method: "PICKUP",
                  receiver: "多包裹客户",
                  phone: "13800001111",
                  address: "门店自提处",
                },
                lines: [
                  {
                    lineId: "l_wxm",
                    listingId: "lst_wxm",
                    title: "多包裹微信同步商品",
                    quantity: 4,
                    goodsCents: 30000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: {},
                received: {},
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes("view=wechatShipping")) {
        return Response.json({ data: { items, nextCursor: null } });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_wx_owner"
            merchantId="mer_wx_01"
            merchantName="杭州微信同步测试店"
            access={makeMerchantAccess()}
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // Top button MUST count DEAD as abnormal and highlight danger
    const wxBtn = await screen.findByRole("button", {
      name: /微信发货同步状态 \(1 异常\)/,
    });
    expect(wxBtn.className).toContain("ant-btn-dangerous");

    // Multi-shipment row MUST display DEAD ("重试耗尽") instead of being masked by SYNCED ("已同步")
    const orderRow = (await screen.findByText(/多包裹微信同步商品/)).closest(
      "tr",
    ) as HTMLElement;
    expect(within(orderRow).getByText("重试耗尽")).toBeTruthy();
    expect(within(orderRow).queryByText("已同步")).toBeNull();

    // Open modal and verify copy cleansing + neutral skip styling
    fireEvent.click(wxBtn);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByText("门店自提核销").length).toBeGreaterThan(
      0,
    );
    expect(within(dialog).queryByText(/logisticsType=4/)).toBeNull();
    expect(within(dialog).queryByText(/WECHAT_ERR_-1/)).toBeNull();
    expect(within(dialog).queryByText(/WECHAT_SHIPPING_IN_PROGRESS/)).toBeNull();
    expect(
      within(dialog).getByText("失败原因：模拟沙箱首次网络抖动超时"),
    ).toBeTruthy();
    expect(
      within(dialog).getByText("同步进度：正在向微信上报发货信息，请稍后刷新查看"),
    ).toBeTruthy();

    const skipEl = within(dialog).getByText(
      "说明：非真实微信支付订单，无需上报微信发货信息",
    );
    expect(skipEl.className).toContain("text-ink-muted");
    expect(skipEl.className).not.toContain("text-status-danger");
    expect(
      within(dialog).queryByText(/失败原因：非真实微信支付订单/),
    ).toBeNull();
    unmount();

    // OrderShipmentList MUST NOT render yellow Alert for SKIPPED_NON_WECHAT or PENDING IN_PROGRESS, and MUST render cleaned Alert for FAILED
    const syncMap = new Map<string, WechatShippingSyncItem>([
      ["shp_skip", items[3]],
      ["shp_prog", items[2]],
      [
        "shp_fail",
        makeWechatSync({
          id: "wxs_fail",
          shipmentId: "shp_fail",
          state: "FAILED",
          lastError: "WECHAT_ERR_-1:系统繁忙请稍后重试",
        }),
      ],
    ]);
    render(
      <ConsoleThemeProvider surface="merchant">
        <OrderShipmentList
          orderShipments={[
            makeShipment({ id: "shp_skip", trackingNo: "SF_SKIP" }),
            makeShipment({ id: "shp_prog", trackingNo: "SF_PROG" }),
            makeShipment({ id: "shp_fail", trackingNo: "SF_FAIL" }),
          ]}
          wechatSyncByShipment={syncMap}
          canShip
          canVerifyPickup
          busy={false}
          trackingMap={{}}
          extension={INITIAL_EXTENSION}
          correction={INITIAL_CORRECTION}
          pickupVerify={INITIAL_PICKUP_VERIFY}
          onLoadTracking={() => undefined}
          onExtensionChange={() => undefined}
          onConfirmExtension={() => undefined}
          onStartCorrection={() => undefined}
          onCorrectionChange={() => undefined}
          onCancelCorrection={() => undefined}
          onSubmitCorrection={() => undefined}
          onPickupCodeChange={() => undefined}
          onVerifyPickup={() => undefined}
        />
      </ConsoleThemeProvider>,
    );

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0].textContent).toContain("失败原因：系统繁忙请稍后重试");
    expect(alerts[0].textContent).not.toContain("WECHAT_ERR_-1");
    expect(
      screen.getByText("说明：非真实微信支付订单，无需上报微信发货信息"),
    ).toBeTruthy();
  });

  it("shows abnormal count badge and cleansed copy in PlatformFinancePage WechatShippingSection", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      if (url.includes("/api/finance/overview")) {
        return Response.json({
          data: {
            paidCents: 0,
            pendingPaymentCents: 0,
            refundedCents: 0,
            pendingRefundCents: 0,
          },
        });
      }
      if (url.includes("view=wechatShipping")) {
        return Response.json({
          data: {
            items: [
              makeWechatSync({
                id: "wxs_fin_dead",
                state: "DEAD",
                logisticsType: 4,
                expressCompany: null,
                trackingNo: null,
                lastError: "WECHAT_ERR_-1:渠道连接超时",
              }),
              makeWechatSync({
                id: "wxs_fin_verify",
                state: "DEAD",
                lastError: "WECHAT_SHIPPING_VERIFY_RESULT",
              }),
            ],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="platform">
          <PlatformFinancePage
            merchants={[]}
            access={makeFinanceAccess()}
            liveUserId="usr_fin_wx"
            onNotify={() => undefined}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const tab = await screen.findByRole("tab", {
      name: /微信发货同步/,
    });
    fireEvent.click(tab);

    await screen.findByRole("tab", {
      name: /微信发货同步.*2 异常/,
    });
    expect(await screen.findByText("门店自提核销")).toBeTruthy();
    expect(screen.getByText("失败原因：渠道连接超时")).toBeTruthy();
    expect(
      screen.getByText("核查提示：上报结果待确认，请先核查微信后台记录后再重试"),
    ).toBeTruthy();
    expect(screen.queryByText(/WECHAT_ERR_-1/)).toBeNull();
  });
});

describe("Issue #599: WeChat sync modal 500 error Alert, isFetching refresh feedback & reloadFulfillment error propagation", () => {
  it("shows error badge, suppresses refresh success toast, and renders 500 Alert without misleading 0-record Empty in modal", async () => {
    let failWechat = true;
    const refetchDeferred = createDeferred<Response>();
    let wechatFetchCount = 0;
    const notifications: Array<{ text: string; tone?: string }> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/health")) {
        return Response.json({ data: { status: "UP", liveMode: true } });
      }
      if (url.includes("view=wechatShipping")) {
        wechatFetchCount += 1;
        if (wechatFetchCount === 3) {
          return refetchDeferred.promise;
        }
        if (failWechat) {
          return new Response(
            JSON.stringify({ message: "微信发货同步服务暂时不可用" }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }
        return Response.json({
          data: {
            items: [makeWechatSync({ id: "wxs_ok_1", state: "SYNCED" })],
            nextCursor: null,
          },
        });
      }
      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <ShippingPage
            liveUserId="usr_wx_owner"
            merchantId="mer_wx_01"
            merchantName="杭州微信同步测试店"
            access={makeMerchantAccess()}
            onNotify={(text, tone) => notifications.push({ text, tone })}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // 1. Cold-load 500 -> top button shows (读取异常) with danger styling
    const wxBtn = await screen.findByRole("button", {
      name: /微信发货同步状态 \(读取异常\)/,
    });
    expect(wxBtn.className).toContain("ant-btn-dangerous");

    // 2. Main page 刷新 checks ALL 3 queries -> MUST NOT emit success toast when wechatShipping fails
    await waitFor(() => {
      const refreshBtn = screen.getByRole("button", {
        name: /刷\s*新/,
      }) as HTMLButtonElement;
      expect(refreshBtn.disabled).toBe(false);
    });
    fireEvent.click(screen.getByRole("button", { name: /刷\s*新/ }));
    await waitFor(() => {
      expect(wechatFetchCount).toBeGreaterThanOrEqual(2);
    });
    expect(
      notifications.some((n) => n.text.includes("已同步最新发货与自提状态")),
    ).toBe(false);

    // 3. Open modal -> shows error Alert + 重试, hides misleading 0-record Empty & 已加载 0 条
    fireEvent.click(wxBtn);
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("读取微信发货同步状态失败"),
    ).toBeTruthy();
    expect(
      within(dialog).getByText("微信发货同步记录加载失败"),
    ).toBeTruthy();
    expect(
      within(dialog).queryByText(/当前暂无微信支付订单发货同步记录/),
    ).toBeNull();

    // 4. Trigger retry -> in-flight isFetching puts 刷新同步状态 into loading state until resolved
    failWechat = false;
    fireEvent.click(within(dialog).getByRole("button", { name: /^重\s*试$/ }));
    await waitFor(() => {
      const reloadBtn = within(dialog).getByRole("button", {
        name: /刷新同步状态/,
      });
      expect(reloadBtn.className).toContain("ant-btn-loading");
    });

    refetchDeferred.resolve(
      Response.json({
        data: {
          items: [makeWechatSync({ id: "wxs_ok_1", state: "SYNCED" })],
          nextCursor: null,
        },
      }),
    );

    await waitFor(() => {
      expect(
        within(dialog).getByText("已加载 1 条微信发货同步记录"),
      ).toBeTruthy();
    });
  });

  it("preserves stale rows and renders error Alert when WechatShippingSyncModal receives both items and error", () => {
    const onReload = vi.fn();
    render(
      <ConsoleThemeProvider surface="merchant">
        <WechatShippingSyncModal
          open
          items={[makeWechatSync({ id: "wxs_cached", trackingNo: "SF777888" })]}
          loading={false}
          error={{ message: "服务端刷新超时" }}
          hasMore={false}
          loadingMore={false}
          onReload={onReload}
          onLoadMore={() => undefined}
          onClose={() => undefined}
        />
      </ConsoleThemeProvider>,
    );

    expect(screen.getByText("读取微信发货同步状态失败")).toBeTruthy();
    expect(screen.getByText("服务端刷新超时")).toBeTruthy();
    expect(screen.getByText(/SF777888/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^重\s*试$/ }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });
});

describe("Issue #605: OrderDrawer anyBusy close lock, freight card busy/dirty propagation & sticky idempotent dirty confirm", () => {
  it("locks header X, Escape, and footer close button while OrderFreightQuoteCard mutation is pending, and enforces sticky idempotent dirty confirm", async () => {
    const quoteDeferred = createDeferred<Response>();
    const onClose = vi.fn();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/commands/order.quoteFreight")) {
        return quoteDeferred.promise;
      }
      return Response.json({ data: {} });
    });

    const queryClient = createAppQueryClient();
    const freightOrder = makeOrder({
      id: "ord_freight_605",
      state: "AWAITING_FREIGHT_QUOTE",
      paymentState: "UNPAID",
      statusCode: "AWAITING_FREIGHT_QUOTE",
      status: "待核定运费",
      goodsCents: 60000,
      freightCents: 0,
      freightMode: "NEGOTIATED_FREIGHT",
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <OrderDrawer
            liveUserId="usr_wx_owner"
            merchantId="mer_wx_01"
            order={freightOrder}
            product={makeProduct()}
            orderShipments={[]}
            mode="detail"
            canShip
            canQuoteFreight
            canVerifyPickup
            onModeChange={() => undefined}
            onShipmentCreated={() => undefined}
            onShipmentUpdated={() => undefined}
            onPickupLookup={async () => undefined}
            onNotify={() => undefined}
            onClose={onClose}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    // 1. Typing freight quote makes OrderDrawer dirty -> close opens sticky footer confirm, repeated close is idempotent
    const freightInput = screen.getByLabelText("核定运费金额");
    fireEvent.change(freightInput, { target: { value: "120.00" } });

    const footerCloseBtn = screen.getByRole("button", {
      name: "关 闭",
    }) as HTMLButtonElement;
    fireEvent.click(footerCloseBtn);
    expect(onClose).not.toHaveBeenCalled();
    const confirmBar = screen.getByRole("alertdialog", {
      name: "未保存修改关闭确认",
    });
    expect(confirmBar.closest(".ant-drawer-footer")).not.toBeNull();

    // Clicking close a second time MUST remain idempotent and never discard data
    fireEvent.click(footerCloseBtn);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));

    // 2. Submitting order.quoteFreight puts OrderDrawer into anyBusy -> footer 关闭 disabled, header X hidden, Esc blocked
    fireEvent.click(
      screen.getByRole("button", { name: "提交核定运费并通知买家" }),
    );
    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "关 闭" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
    });
    expect(document.querySelector(".ant-drawer-close")).toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    // 3. Once mutation settles, close controls unlock cleanly
    quoteDeferred.resolve(
      Response.json({
        ok: true,
        txOutcome: "COMMITTED",
        data: {
          id: "ord_freight_605",
          version: 2,
          merchantId: "mer_wx_01",
          scene: "WHOLESALE",
          state: "AWAITING_FREIGHT_CONFIRM",
          paymentState: "UNPAID",
          goodsCents: 60000,
          freightCents: 12000,
          totalCents: 72000,
          freightMode: "NEGOTIATED_FREIGHT",
          lines: [],
        },
      }),
    );

    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "关 闭" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });
    expect(document.querySelector(".ant-drawer-close")).not.toBeNull();
  });
});
