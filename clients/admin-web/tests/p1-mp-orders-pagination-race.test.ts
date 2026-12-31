import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const requireCjs = createRequire(import.meta.url);

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks(turns = 6): Promise<void> {
  let chain = Promise.resolve();
  for (let i = 0; i < turns; i += 1) {
    chain = chain.then(() => Promise.resolve());
  }
  return chain;
}

function makeRawOrder(
  id: string,
  state: "PENDING_PAYMENT" | "ACTIVE" | "COMPLETED" | "CANCELLED",
  totalCents = 12800,
) {
  return {
    id,
    version: 1,
    ownerId: "u_buyer_1",
    merchantId: "m_1",
    scene: "WHOLESALE",
    state,
    paymentState: state === "PENDING_PAYMENT" || state === "CANCELLED" ? "UNPAID" : "PAID",
    goodsCents: totalCents,
    freightCents: 0,
    totalCents,
    createdAt: "2026-11-15T08:00:00Z",
    delivery: {
      method: "SHIP",
      receiver: "陈采购",
      phone: "13800002222",
      address: "杭州市余杭区五常大道1号",
    },
    lines: [
      {
        lineId: `ln_${id}`,
        listingId: "lst_1",
        stockId: "stk_1",
        title: `工业胶带-${id}`,
        quantity: 2,
        goodsCents: totalCents,
      },
    ],
  };
}

function loadMiniProgramOrdersPage(initialUserId = "u_buyer_1") {
  const ordersPagePath = path.resolve(
    __dirname,
    "../../mini-program/pages/orders/index.js",
  );
  const ordersHubPath = path.resolve(
    __dirname,
    "../../mini-program/utils/ordersHub.js",
  );
  const uiPath = path.resolve(__dirname, "../../mini-program/utils/ui.js");

  const storage = new Map<string, unknown>();
  if (initialUserId) {
    storage.set("market.session.v2", {
      token: `tok_${initialUserId}`,
      userId: initialUserId,
    });
  }
  storage.set("market.cart.badge", 0);

  let pageConfig: Record<string, any> | null = null;
  let stopPullDownCalls = 0;

  const originalPage = (globalThis as Record<string, unknown>).Page;
  const originalWx = (globalThis as Record<string, unknown>).wx;

  (globalThis as Record<string, unknown>).Page = (cfg: Record<string, any>) => {
    pageConfig = cfg;
  };
  (globalThis as Record<string, unknown>).wx = {
    getStorageSync: (key: string) => storage.get(key),
    setStorageSync: (key: string, val: unknown) => {
      storage.set(key, val);
    },
    removeStorageSync: (key: string) => {
      storage.delete(key);
    },
    navigateTo: () => undefined,
    switchTab: () => undefined,
    setTabBarBadge: () => undefined,
    removeTabBarBadge: () => undefined,
    showToast: () => undefined,
    stopPullDownRefresh: () => {
      stopPullDownCalls += 1;
    },
  };

  delete requireCjs.cache[ordersPagePath];
  delete requireCjs.cache[ordersHubPath];
  const ui = requireCjs(uiPath);
  const ordersHub = requireCjs(ordersHubPath);
  requireCjs(ordersPagePath);

  const instance: Record<string, any> = {
    ...pageConfig,
    data: structuredClone(pageConfig!.data),
    setData(patch: Record<string, unknown>) {
      for (const [k, v] of Object.entries(patch || {})) {
        if (!k.includes(".") && !k.includes("[")) {
          this.data[k] = v;
          continue;
        }
        const tokens = k
          .replace(/\[(\d+)\]/g, ".$1")
          .split(".")
          .filter(Boolean);
        let cur: any = this.data;
        for (let i = 0; i < tokens.length - 1; i += 1) {
          const tk = tokens[i];
          const nextTk = tokens[i + 1];
          if (cur[tk] === undefined || cur[tk] === null) {
            cur[tk] = /^\d+$/.test(nextTk) ? [] : {};
          }
          cur = cur[tk];
        }
        cur[tokens[tokens.length - 1]] = v;
      }
    },
  };
  if (typeof instance.onLoad === "function") {
    instance.onLoad();
  }

  const restore = () => {
    delete requireCjs.cache[ordersPagePath];
    delete requireCjs.cache[ordersHubPath];
    if (originalPage === undefined) {
      delete (globalThis as Record<string, unknown>).Page;
    } else {
      (globalThis as Record<string, unknown>).Page = originalPage;
    }
    if (originalWx === undefined) {
      delete (globalThis as Record<string, unknown>).wx;
    } else {
      (globalThis as Record<string, unknown>).wx = originalWx;
    }
  };

  return {
    instance,
    ui,
    ordersHub,
    storage,
    getStopPullDownCalls: () => stopPullDownCalls,
    restore,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("P1 #07: Mini-Program orders pagination race guard, badge storm elimination & 1000+ order summary", () => {
  it("fetches only 1 first-page orders query + 1 buyer dashboard summary on onShow (no 15-page loop or api.all storm) and renders untruncated thousand-order counts", async () => {
    const mp = loadMiniProgramOrdersPage("u_buyer_1");
    try {
      const allSpy = vi.spyOn(mp.ui.api, "all");
      const requestUrls: string[] = [];
      const requestSpy = vi
        .spyOn(mp.ui.api, "request")
        .mockImplementation(async (url: string) => {
          requestUrls.push(url);
          if (url === "/api/dashboard?scope=buyer&window=all") {
            return {
              scope: "buyer",
              merchantId: "",
              window: "all",
              ordersCreated: 1420,
              ordersByState: {
                PENDING_PAYMENT: 235,
                ACTIVE: 310,
                COMPLETED: 800,
                CANCELLED: 75,
              },
              pendingQuotes: 0,
              pendingAppointments: 3,
              pendingAfterSales: 14,
            };
          }
          if (url.startsWith("/api/query?")) {
            return {
              items: [
                makeRawOrder("ord_1001", "PENDING_PAYMENT"),
                makeRawOrder("ord_1002", "ACTIVE"),
              ],
              nextCursor: "cur_page_2_of_71",
            };
          }
          throw new Error(`Unexpected request URL: ${url}`);
        });

      mp.instance.onShow();
      await flushMicrotasks();

      expect(allSpy).not.toHaveBeenCalled();
      expect(requestSpy).toHaveBeenCalledTimes(2);
      expect(requestUrls).toEqual([
        "/api/dashboard?scope=buyer&window=all",
        "/api/query?view=orders&scope=buyer",
      ]);

      expect(mp.instance.data.loaded).toBe(true);
      expect(mp.instance.data.busy).toBe(false);
      expect(mp.instance.data.cursor).toBe("cur_page_2_of_71");
      expect(mp.instance.data.items.map((x: { id: string }) => x.id)).toEqual([
        "ord_1001",
        "ord_1002",
      ]);
      // Thousand-order counts across 71 pages are displayed accurately without 16-page truncation
      expect(mp.instance.data.tabCounts).toEqual({
        PENDING_PAYMENT: 235,
        ACTIVE: 310,
      });
      expect(mp.instance.data.quoteBadge).toBe(3);
      expect(mp.instance.data.quoteTargetUrl).toBe(
        "/pages/quotes/index?tab=appointments",
      );
      expect(mp.instance.data.aftersalesBadge).toBe(14);
    } finally {
      mp.restore();
    }
  });

  it("discards stale slow '全部' response (and stale errors) via listReqSeq when user quickly switches to '待付款'", async () => {
    const mp = loadMiniProgramOrdersPage("u_buyer_1");
    try {
      const slowAllDeferred = createDeferred<{
        items: unknown[];
        nextCursor: string;
      }>();
      const fastPendingDeferred = createDeferred<{
        items: unknown[];
        nextCursor: string;
      }>();

      vi.spyOn(mp.ui.api, "request").mockImplementation((url: string) => {
        if (url === "/api/dashboard?scope=buyer&window=all") {
          return Promise.resolve({
            scope: "buyer",
            merchantId: "",
            window: "all",
            ordersCreated: 3,
            ordersByState: { PENDING_PAYMENT: 1, COMPLETED: 2 },
            pendingQuotes: 2,
            pendingAppointments: 1,
            pendingAfterSales: 0,
          });
        }
        if (url === "/api/query?view=orders&scope=buyer") {
          return slowAllDeferred.promise;
        }
        if (url === "/api/query?view=orders&scope=buyer&state=PENDING_PAYMENT") {
          return fastPendingDeferred.promise;
        }
        if (
          url ===
            "/api/query?view=orders&scope=buyer&state=AWAITING_FREIGHT_CONFIRM" ||
          url ===
            "/api/query?view=orders&scope=buyer&state=AWAITING_FREIGHT_QUOTE"
        ) {
          return Promise.resolve({ items: [], nextCursor: "" });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      // 1. Enter on "全部" tab (slow request starts)
      mp.instance.onShow();
      await flushMicrotasks(2);
      expect(mp.instance.data.stateFilter).toBe("");
      expect(mp.instance.data.busy).toBe(true);

      // 2. Immediately switch to "待付款" while "全部" is still in-flight
      const pendingTabPromise = mp.instance.pickTab({
        currentTarget: { dataset: { code: "PENDING_PAYMENT" } },
      });
      expect(mp.instance.data.stateFilter).toBe("PENDING_PAYMENT");

      // 3. "待付款" finishes first
      fastPendingDeferred.resolve({
        items: [makeRawOrder("ord_pending_only", "PENDING_PAYMENT")],
        nextCursor: "cur_pending_next",
      });
      await pendingTabPromise;
      await flushMicrotasks();

      expect(mp.instance.data.items.map((x: { id: string }) => x.id)).toEqual([
        "ord_pending_only",
      ]);
      expect(mp.instance.data.cursor).toBe("cur_pending_next");
      expect(mp.instance.data.loaded).toBe(true);
      expect(mp.instance.data.busy).toBe(false);

      // 4. Slow "全部" response arrives late -> must be silently discarded by generation token
      slowAllDeferred.resolve({
        items: [
          makeRawOrder("ord_stale_completed_1", "COMPLETED"),
          makeRawOrder("ord_stale_completed_2", "COMPLETED"),
        ],
        nextCursor: "cur_stale_all",
      });
      await flushMicrotasks();

      expect(mp.instance.data.stateFilter).toBe("PENDING_PAYMENT");
      expect(mp.instance.data.items.map((x: { id: string }) => x.id)).toEqual([
        "ord_pending_only",
      ]);
      expect(mp.instance.data.cursor).toBe("cur_pending_next");
      expect(mp.instance.data.error).toBe("");
    } finally {
      mp.restore();
    }
  });

  it("deduplicates concurrent onReachBottom calls for the same cursor via inFlightCursor and never appends duplicate orders", async () => {
    const mp = loadMiniProgramOrdersPage("u_buyer_1");
    try {
      const page2Deferred = createDeferred<{
        items: unknown[];
        nextCursor: string;
      }>();
      const queryCalls: string[] = [];

      vi.spyOn(mp.ui.api, "request").mockImplementation((url: string) => {
        if (url === "/api/dashboard?scope=buyer&window=all") {
          return Promise.resolve({
            scope: "buyer",
            merchantId: "",
            window: "all",
            ordersCreated: 5,
            ordersByState: { ACTIVE: 5 },
            pendingQuotes: 0,
            pendingAppointments: 0,
            pendingAfterSales: 0,
          });
        }
        queryCalls.push(url);
        if (url === "/api/query?view=orders&scope=buyer") {
          return Promise.resolve({
            items: [
              makeRawOrder("ord_p1_1", "ACTIVE"),
              makeRawOrder("ord_p1_2", "ACTIVE"),
            ],
            nextCursor: "cur_page_2",
          });
        }
        if (url === "/api/query?view=orders&scope=buyer&cursor=cur_page_2") {
          return page2Deferred.promise;
        }
        if (url === "/api/query?view=orders&scope=buyer&cursor=cur_page_3") {
          return Promise.resolve({
            items: [makeRawOrder("ord_p3_1", "ACTIVE")],
            nextCursor: "",
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      mp.instance.onShow();
      await flushMicrotasks();
      expect(mp.instance.data.cursor).toBe("cur_page_2");
      expect(queryCalls).toHaveLength(1);

      // Fire 3 consecutive onReachBottom events before cur_page_2 settles
      const r1 = mp.instance.onReachBottom();
      const r2 = mp.instance.onReachBottom();
      const r3 = mp.instance.onReachBottom();

      // Only 1 request for cur_page_2 was issued
      expect(
        queryCalls.filter((u) => u.includes("cursor=cur_page_2")),
      ).toHaveLength(1);

      page2Deferred.resolve({
        items: [
          makeRawOrder("ord_p2_1", "ACTIVE"),
          makeRawOrder("ord_p2_2", "ACTIVE"),
        ],
        nextCursor: "cur_page_3",
      });
      await Promise.all([r1, r2, r3]);
      await flushMicrotasks();

      expect(mp.instance.data.items.map((x: { id: string }) => x.id)).toEqual([
        "ord_p1_1",
        "ord_p1_2",
        "ord_p2_1",
        "ord_p2_2",
      ]);
      expect(mp.instance.data.cursor).toBe("cur_page_3");

      // Subsequent onReachBottom with the new cursor proceeds normally
      await mp.instance.onReachBottom();
      expect(mp.instance.data.items.map((x: { id: string }) => x.id)).toEqual([
        "ord_p1_1",
        "ord_p1_2",
        "ord_p2_1",
        "ord_p2_2",
        "ord_p3_1",
      ]);
      expect(mp.instance.data.cursor).toBe("");
    } finally {
      mp.restore();
    }
  });

  it("discards stale in-flight list and summary responses from previous account after account switch or logout", async () => {
    const mp = loadMiniProgramOrdersPage("u_buyer_a");
    try {
      const buyerASummary = createDeferred<Record<string, unknown>>();
      const buyerAList = createDeferred<{ items: unknown[]; nextCursor: string }>();
      let callCount = 0;

      vi.spyOn(mp.ui.api, "request").mockImplementation((url: string) => {
        callCount += 1;
        // First 2 calls belong to u_buyer_a
        if (callCount <= 2) {
          if (url.startsWith("/api/dashboard")) return buyerASummary.promise;
          return buyerAList.promise;
        }
        // Calls 3 & 4 belong to u_buyer_b
        if (url.startsWith("/api/dashboard")) {
          return Promise.resolve({
            scope: "buyer",
            merchantId: "",
            window: "all",
            ordersCreated: 1,
            ordersByState: { PENDING_PAYMENT: 1 },
            pendingQuotes: 1,
            pendingAppointments: 0,
            pendingAfterSales: 2,
          });
        }
        return Promise.resolve({
          items: [makeRawOrder("ord_buyer_b_1", "PENDING_PAYMENT")],
          nextCursor: "",
        });
      });

      // Start loading as Buyer A
      mp.instance.onShow();
      await flushMicrotasks(2);

      // Switch session to Buyer B while Buyer A's requests are still in-flight
      mp.ui.api.setSession({ token: "tok_u_buyer_b", userId: "u_buyer_b" });
      mp.instance.onShow();
      await flushMicrotasks();

      expect(mp.instance.data.userId).toBe("u_buyer_b");
      expect(mp.instance.data.items.map((x: { id: string }) => x.id)).toEqual([
        "ord_buyer_b_1",
      ]);
      expect(mp.instance.data.tabCounts).toEqual({
        PENDING_PAYMENT: 1,
        ACTIVE: 0,
      });
      expect(mp.instance.data.aftersalesBadge).toBe(2);

      // Now Buyer A's stale responses finally resolve -> must never overwrite Buyer B
      buyerASummary.resolve({
        scope: "buyer",
        merchantId: "",
        window: "all",
        ordersCreated: 999,
        ordersByState: { PENDING_PAYMENT: 500, ACTIVE: 499 },
        pendingQuotes: 88,
        pendingAppointments: 77,
        pendingAfterSales: 66,
      });
      buyerAList.resolve({
        items: [makeRawOrder("ord_buyer_a_leaked", "ACTIVE")],
        nextCursor: "cur_leaked",
      });
      await flushMicrotasks();

      expect(mp.instance.data.userId).toBe("u_buyer_b");
      expect(mp.instance.data.items.map((x: { id: string }) => x.id)).toEqual([
        "ord_buyer_b_1",
      ]);
      expect(mp.instance.data.tabCounts).toEqual({
        PENDING_PAYMENT: 1,
        ACTIVE: 0,
      });
      expect(mp.instance.data.quoteBadge).toBe(1);
      expect(mp.instance.data.aftersalesBadge).toBe(2);
    } finally {
      mp.restore();
    }
  });
});
