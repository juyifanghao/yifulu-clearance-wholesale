import { useContext, useState } from "react";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App as AntdApp, Button, ConfigProvider, theme } from "antd";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConsoleThemeProvider,
  MERCHANT_THEME_TOKEN,
  PLATFORM_THEME_TOKEN,
  resolveConsoleThemeToken,
  type ConsoleThemeSurface,
} from "../src/components/theme/ConsoleThemeProvider";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { matchesQueryKeyPrefix, queryKeys } from "../src/queries/queryKeys";
import { useCommandMutation } from "../src/queries/useCommandMutation";
import { createUnifiedHttpClient } from "../src/services/httpClient";
import {
  notifySessionChanged,
  SESSION_CLEARED_EVENT,
  SESSION_EXPIRED_EVENT,
  type SessionClearedEventDetail,
} from "../src/services/sessionGuard";
import { listTxHandles, removeTxHandle } from "../src/services/txRecoveryStore";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

function createDeferred<T>() {
  let resolvePromise: (value: T | PromiseLike<T>) => void = () => undefined;
  let rejectPromise: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

function ThemeProbe() {
  const { token } = theme.useToken();
  const configContext = useContext(ConfigProvider.ConfigContext);
  const appContext = AntdApp.useApp();
  const hasAppContext = Boolean(
    appContext &&
      typeof appContext.message?.info === "function" &&
      typeof appContext.modal?.confirm === "function" &&
      typeof appContext.notification?.open === "function",
  );

  return (
    <div>
      <span data-testid="primary-color">{token.colorPrimary.toLowerCase()}</span>
      <span data-testid="primary-active">{token.colorPrimaryActive.toLowerCase()}</span>
      <span data-testid="layout-bg">{token.colorBgLayout.toLowerCase()}</span>
      <span data-testid="border-radius">{String(token.borderRadius)}</span>
      <span data-testid="font-size">{String(token.fontSize)}</span>
      <span data-testid="locale-code">{configContext.locale?.locale ?? "missing"}</span>
      <span data-testid="antd-app-ready">{String(hasAppContext)}</span>
      <Button type="primary">确认操作</Button>
    </div>
  );
}

describe("ConsoleThemeProvider dual-theme design assets", () => {
  it("renders Feishu blue (#2563eb) for platform and dynamically switches to Qianniu orange (#ff5000) for merchant and supplier", () => {
    expect(resolveConsoleThemeToken("platform")).toBe(PLATFORM_THEME_TOKEN);
    expect(resolveConsoleThemeToken("merchant")).toBe(MERCHANT_THEME_TOKEN);
    expect(resolveConsoleThemeToken("supplier")).toBe(MERCHANT_THEME_TOKEN);

    const { rerender, container } = render(
      <ConsoleThemeProvider surface="platform">
        <ThemeProbe />
      </ConsoleThemeProvider>,
    );

    expect(screen.getByTestId("primary-color").textContent).toBe("#2563eb");
    expect(screen.getByTestId("primary-active").textContent).toBe("#1d4ed8");
    expect(screen.getByTestId("layout-bg").textContent).toBe("#f8fafc");
    expect(screen.getByTestId("border-radius").textContent).toBe("8");
    expect(screen.getByTestId("font-size").textContent).toBe("13");
    expect(screen.getByTestId("locale-code").textContent).toBe("zh-cn");
    expect(screen.getByTestId("antd-app-ready").textContent).toBe("true");
    // 默认 appComponent=false 保持 Fragment 挂载，不向未迁移存量容器注入多余 .ant-app 包裹节点
    expect(container.querySelector(".ant-app")).toBeNull();
    expect(screen.getByRole("button", { name: "确认操作" }).className).toContain("ant-btn-primary");

    const switchSurfaces: ConsoleThemeSurface[] = ["merchant", "supplier"];
    for (const nextSurface of switchSurfaces) {
      rerender(
        <ConsoleThemeProvider surface={nextSurface}>
          <ThemeProbe />
        </ConsoleThemeProvider>,
      );
      expect(screen.getByTestId("primary-color").textContent).toBe("#ff5000");
      expect(screen.getByTestId("primary-active").textContent).toBe("#e04600");
      expect(screen.getByTestId("layout-bg").textContent).toBe("#f6f8fb");
      expect(screen.getByTestId("locale-code").textContent).toBe("zh-cn");
    }
  });
});

describe("queryKeys multi-tenant cache isolation and prefix matching", () => {
  it("isolates cache entries across userId, merchantId/supplierId, resource, and normalized filters", async () => {
    const k1 = queryKeys.merchant.resource("u_1", "mer_a", "orders", {
      state: "PAID",
      cursor: undefined,
      q: "保温箱",
    });
    const k1Reordered = queryKeys.merchant.resource("u_1", "mer_a", "orders", {
      q: "保温箱",
      state: "PAID",
    });
    const kOtherShop = queryKeys.merchant.resource("u_1", "mer_b", "orders", {
      q: "保温箱",
      state: "PAID",
    });
    const kOtherUser = queryKeys.merchant.resource("u_2", "mer_a", "orders", {
      q: "保温箱",
      state: "PAID",
    });
    const guestBuyerKey = queryKeys.buyer.resource(null, "catalog", { scene: "WHOLESALE" });
    const supplierKey = queryKeys.supplier.resource("u_sup_1", "sup_9", "dispatches", {
      state: "PENDING",
    });
    const platformKey = queryKeys.platform.resource("u_admin", "finance-payments", {
      channel: "BANK",
    });

    expect(k1).toEqual(k1Reordered);
    expect(k1).not.toEqual(kOtherShop);
    expect(k1).not.toEqual(kOtherUser);
    expect(guestBuyerKey).toEqual(["buyer", "guest", "catalog", { scene: "WHOLESALE" }]);
    expect(supplierKey).toEqual(["supplier", "u_sup_1", "sup_9", "dispatches", { state: "PENDING" }]);
    expect(platformKey).toEqual(["platform", "u_admin", "finance-payments", { channel: "BANK" }]);

    const merAOrdersPrefix = queryKeys.merchant.resourcePrefix("u_1", "mer_a", "orders");
    expect(matchesQueryKeyPrefix(k1, merAOrdersPrefix)).toBe(true);
    expect(matchesQueryKeyPrefix(kOtherShop, merAOrdersPrefix)).toBe(false);
    expect(matchesQueryKeyPrefix(kOtherUser, merAOrdersPrefix)).toBe(false);

    const queryClient = createAppQueryClient();
    const merAShippedKey = queryKeys.merchant.resource("u_1", "mer_a", "orders", {
      state: "SHIPPED",
    });
    const merAProductsKey = queryKeys.merchant.resource("u_1", "mer_a", "products");

    queryClient.setQueryData(k1, { items: ["ord_1"] });
    queryClient.setQueryData(merAShippedKey, { items: ["ord_2"] });
    queryClient.setQueryData(merAProductsKey, { items: ["prd_1"] });
    queryClient.setQueryData(kOtherShop, { items: ["ord_other_shop"] });

    await queryClient.invalidateQueries({ queryKey: merAOrdersPrefix });

    expect(queryClient.getQueryState(k1)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(merAShippedKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(merAProductsKey)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(kOtherShop)?.isInvalidated).toBe(false);
  });

  it("aborts in-flight tenant query automatically via AbortSignal when switching shop", async () => {
    const queryClient = createAppQueryClient();
    const observedSignals: Record<string, AbortSignal> = {};
    const merADeferred = createDeferred<string>();

    function ShopOrdersProbe({ merchantId }: { merchantId: string }) {
      const { data } = useQuery({
        queryKey: queryKeys.merchant.resource("u_1", merchantId, "orders"),
        queryFn: async ({ signal }) => {
          observedSignals[merchantId] = signal;
          if (merchantId === "mer_a") {
            return merADeferred.promise;
          }
          return `orders-for-${merchantId}`;
        },
      });
      return <div data-testid="orders-result">{data ?? "loading"}</div>;
    }

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <ShopOrdersProbe merchantId="mer_a" />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(observedSignals.mer_a).toBeDefined();
    });
    expect(observedSignals.mer_a.aborted).toBe(false);

    rerender(
      <QueryClientProvider client={queryClient}>
        <ShopOrdersProbe merchantId="mer_b" />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("orders-result").textContent).toBe("orders-for-mer_b");
    });
    expect(observedSignals.mer_a.aborted).toBe(true);
  });
});

describe("useCommandMutation synchronous double-click mutex and prefix invalidation", () => {
  it("synchronously blocks concurrent second click so only 1 command request is sent and invalidates target prefixes on success", async () => {
    const queryClient = createAppQueryClient();
    const mer1OrdersPaidKey = queryKeys.merchant.resource("u_1", "mer_1", "orders", {
      state: "PAID",
    });
    const mer1DashboardKey = queryKeys.merchant.resource("u_1", "mer_1", "dashboard", {
      window: "7d",
    });
    const mer2OrdersPaidKey = queryKeys.merchant.resource("u_1", "mer_2", "orders", {
      state: "PAID",
    });

    queryClient.setQueryData(mer1OrdersPaidKey, { items: ["ord_1"] });
    queryClient.setQueryData(mer1DashboardKey, { pendingOrders: 3 });
    queryClient.setQueryData(mer2OrdersPaidKey, { items: ["ord_shop_2"] });

    let inflightDeferred = createDeferred<{ shipmentId: string }>();
    const executeSpy = vi.fn((_payload: { orderId: string }) => inflightDeferred.promise);

    function ShipOrderAction() {
      const [clickOutcomes, setClickOutcomes] = useState<boolean[]>([]);
      const cmd = useCommandMutation({
        mutationFn: executeSpy,
        invalidateKeys: [
          queryKeys.merchant.resourcePrefix("u_1", "mer_1", "orders"),
          queryKeys.merchant.resourcePrefix("u_1", "mer_1", "dashboard"),
        ],
      });

      return (
        <div>
          <button
            type="button"
            data-testid="ship-btn"
            onClick={() => {
              const accepted = cmd.submit({ orderId: "ord_1" });
              setClickOutcomes((prev) => [...prev, accepted]);
            }}
          >
            确认发货
          </button>
          <span data-testid="click-outcomes">{JSON.stringify(clickOutcomes)}</span>
          <span data-testid="mutation-success">{String(cmd.isSuccess)}</span>
        </div>
      );
    }

    render(
      <QueryClientProvider client={queryClient}>
        <ShipOrderAction />
      </QueryClientProvider>,
    );

    const button = screen.getByTestId("ship-btn");

    // 同一同步事件帧连续点击两次：第二次必须被 inFlightRef 同步拦截，仅触发 1 次 mutationFn
    fireEvent.click(button);
    fireEvent.click(button);

    expect(screen.getByTestId("click-outcomes").textContent).toBe("[true,false]");
    await waitFor(() => {
      expect(executeSpy).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      inflightDeferred.resolve({ shipmentId: "shp_101" });
      await inflightDeferred.promise;
    });

    await waitFor(() => {
      expect(screen.getByTestId("mutation-success").textContent).toBe("true");
    });

    expect(queryClient.getQueryState(mer1OrdersPaidKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(mer1DashboardKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(mer2OrdersPaidKey)?.isInvalidated).toBe(false);

    // 首次请求彻底结束后互斥锁自动释放，允许下一次正常提交
    inflightDeferred = createDeferred<{ shipmentId: string }>();
    fireEvent.click(button);
    await waitFor(() => {
      expect(executeSpy).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      inflightDeferred.resolve({ shipmentId: "shp_102" });
      await inflightDeferred.promise;
    });
  });
});

describe("httpClient sessionEpoch guard and txRecovery invariants", () => {
  it("ignores delayed 401 and 403 ACCOUNT_DISABLED from an old sessionEpoch without clearing the active new session", async () => {
    const expiredEvents: string[] = [];
    const clearedReasons: string[] = [];
    const onExpiredListener = () => expiredEvents.push(SESSION_EXPIRED_EVENT);
    const onClearedListener = (event: Event) => {
      const detail = (event as CustomEvent<SessionClearedEventDetail>).detail;
      clearedReasons.push(detail.reason);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpiredListener);
    window.addEventListener(SESSION_CLEARED_EVENT, onClearedListener);

    try {
      const resetSpy = vi.fn();
      const client = createUnifiedHttpClient({ onSessionExpiredReset: resetSpy });

      const delayed401 = createDeferred<Response>();
      const delayed403 = createDeferred<Response>();
      let callIndex = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(() => {
        callIndex += 1;
        if (callIndex === 1) return delayed401.promise;
        if (callIndex === 2) return delayed403.promise;
        return Promise.resolve(
          Response.json(
            { code: "UNAUTHORIZED", message: "expired" },
            { status: 401 },
          ),
        );
      });

      // 1. 旧账号 tok_old 发起两个在途请求
      sessionStorage.setItem("yifulu.market.console.token", "tok_old");
      const req401Promise = client.request(
        "/api/query?view=orders&scope=merchant",
        {},
        { surface: "merchant" },
      );
      const req403Promise = client.request(
        "/api/query?view=products&scope=merchant",
        {},
        { surface: "merchant" },
      );

      // 2. 请求尚未返回时，用户切换登录为新账号 tok_new 并推进 sessionEpoch
      sessionStorage.setItem("yifulu.market.console.token", "tok_new");
      notifySessionChanged();

      // 3. 旧账号的迟到 401 与 403 ACCOUNT_DISABLED 相继返回
      delayed401.resolve(
        Response.json(
          { code: "UNAUTHORIZED", message: "stale token" },
          { status: 401 },
        ),
      );
      delayed403.resolve(
        Response.json(
          { code: "ACCOUNT_DISABLED", message: "old user disabled" },
          { status: 403 },
        ),
      );

      await expect(req401Promise).rejects.toMatchObject({ status: 401 });
      await expect(req403Promise).rejects.toMatchObject({
        status: 403,
        code: "ACCOUNT_DISABLED",
      });

      // 新账号会话绝不能被迟到响应误清！
      expect(sessionStorage.getItem("yifulu.market.console.token")).toBe("tok_new");
      expect(resetSpy).not.toHaveBeenCalled();
      expect(expiredEvents).toEqual([]);
      expect(clearedReasons).toEqual([]);

      // 4. 对照验证：当前活跃会话自身收到 401 时正常清退并广播过期事件
      await expect(
        client.request("/api/me", {}, { surface: "platform" }),
      ).rejects.toMatchObject({ status: 401 });
      expect(sessionStorage.getItem("yifulu.market.console.token")).toBeNull();
      expect(resetSpy).toHaveBeenCalledTimes(1);
      expect(expiredEvents).toEqual([SESSION_EXPIRED_EVENT]);
    } finally {
      window.removeEventListener(SESSION_EXPIRED_EVENT, onExpiredListener);
      window.removeEventListener(SESSION_CLEARED_EVENT, onClearedListener);
    }
  });

  it("retains txRecovery handle on UNKNOWN 502 failure and clears it upon COMMITTED order.place", async () => {
    const client = createUnifiedHttpClient();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }))
      .mockResolvedValueOnce(
        Response.json({
          txOutcome: "COMMITTED",
          data: { id: "ord_live_1" },
        }),
      );

    const placeOrderPayload = {
      selections: [{ listingId: "off_1", quantity: 1 }],
      delivery: {
        method: "SHIP" as const,
        receiver: "测试买家",
        phone: "13800000000",
        address: "测试地址",
      },
      fromCart: true,
      expectedTotalCents: 1300,
    };

    await expect(
      client.command(
        "order.place",
        placeOrderPayload,
        {
          surface: "buyer",
          idempotencyKey: "tx_order_place_1",
          txRecovery: {
            userId: "u_buyer_1",
            quoteId: "quote_1",
            fromCart: true,
          },
        },
      ),
    ).rejects.toMatchObject({
      status: 502,
      txOutcome: "UNKNOWN",
    });

    // 502 属于结果未知（UNKNOWN），必须保留持久化幂等句柄供 /api/command-receipts 掉线对账恢复
    const pendingAfterUnknown = listTxHandles("u_buyer_1", "order.place");
    expect(pendingAfterUnknown).toHaveLength(1);
    expect(pendingAfterUnknown[0]?.key).toBe("tx_order_place_1");

    // 使用同一幂等键重放并收到服务端明确 COMMITTED 后，自动清除恢复句柄
    const committed = await client.command<"order.place", { id: string }>(
      "order.place",
      placeOrderPayload,
      {
        surface: "buyer",
        idempotencyKey: "tx_order_place_1",
        txRecovery: {
          userId: "u_buyer_1",
          quoteId: "quote_1",
          fromCart: true,
        },
      },
    );
    expect(committed).toEqual({ id: "ord_live_1" });
    expect(listTxHandles("u_buyer_1", "order.place")).toHaveLength(0);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    removeTxHandle("u_buyer_1", "tx_order_place_1");
  });
});
