import fs from "node:fs";
import path from "node:path";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleThemeProvider } from "../src/components/theme/ConsoleThemeProvider";
import {
  MERCHANT_PERMISSION_CODES,
  resolveAccessContext,
} from "../src/domain/accessControl";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { InquiriesPage } from "../src/pages/merchant/InquiriesPage";
import { MerchantAfterSalesPage } from "../src/pages/merchant/MerchantAfterSalesPage";
import { ShippingPage } from "../src/pages/merchant/ShippingPage";
import { SuppliersPage } from "../src/pages/merchant/SuppliersPage";
import type { LiveUser } from "../src/types";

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

const merchantRecord = {
  id: "mer_ops_01",
  name: "杭州钱塘工业品源头仓",
  role: "OWNER",
  state: "ACTIVE",
  sellerType: "FACTORY",
  permissions: [...MERCHANT_PERMISSION_CODES],
};

const merchantOwnerUser: LiveUser = {
  id: "usr_mer_ops_01",
  login: "ops_owner",
  roles: ["SELLER"],
  permissions: [...MERCHANT_PERMISSION_CODES],
  merchants: [merchantRecord],
  suppliers: [],
};

const merchantAccess = resolveAccessContext({
  workspace: "merchant",
  liveUser: merchantOwnerUser,
  currentMerchant: merchantRecord,
});

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

describe("Wave F4b: ShippingPage Express Waybill, Shipment Creation & WeChat Sync", () => {
  it("renders express orders & WeChat sync modal, issues a simulator electronic waybill, and creates shipment via shipment.create", async () => {
    let orderShipped = false;
    const waybillCalls: Array<Record<string, unknown>> = [];
    const shipCommands: Array<Record<string, unknown>> = [];
    const notifications: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("/api/health")) {
        return Response.json({
          data: {
            status: "UP",
            liveMode: true,
            testPayments: true,
            waybillConfigured: true,
            waybillProvider: "SIMULATOR",
            enabledScenes: ["WHOLESALE", "CLEARANCE"],
          },
        });
      }

      if (url.includes("view=orders")) {
        return Response.json({
          data: {
            items: [
              {
                id: "ord_ship_101",
                version: orderShipped ? 2 : 1,
                merchantId: "mer_ops_01",
                scene: "WHOLESALE",
                state: orderShipped ? "SHIPPED" : "ACTIVE",
                paymentState: "PAID",
                goodsCents: 64000,
                freightCents: 2000,
                totalCents: 66000,
                createdAt: "2026-12-09T03:00:00Z",
                delivery: {
                  method: "SHIP",
                  receiver: "周采购",
                  phone: "13800138009",
                  address: "浙江省杭州市钱塘区智能制造园8号",
                },
                lines: [
                  {
                    lineId: "line_ship_1",
                    listingId: "lst_ship_1",
                    title: "304不锈钢工业周转桶",
                    quantity: 4,
                    goodsCents: 64000,
                    fulfillmentMode: "COMPANY_WAREHOUSE",
                  },
                ],
                shipped: orderShipped ? { line_ship_1: 4 } : {},
                received: {},
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.includes("view=shipments")) {
        return Response.json({
          data: {
            items: orderShipped
              ? [
                  {
                    id: "shp_101",
                    version: 1,
                    merchantId: "mer_ops_01",
                    orderId: "ord_ship_101",
                    method: "SHIP",
                    carrier: "顺丰速运",
                    carrierCode: "SF",
                    trackingNo: "SF8899001122",
                    quantities: { line_ship_1: 4 },
                    received: {},
                    state: "SHIPPED",
                  },
                ]
              : [],
            nextCursor: null,
          },
        });
      }

      if (url.includes("view=wechatShipping")) {
        return Response.json({
          data: {
            items: [
              {
                id: "wxs_01",
                orderId: "ord_ship_101",
                shipmentId: "shp_prev_01",
                merchantId: "mer_ops_01",
                transactionId: "42000020261209001",
                state: "FAILED",
                attempts: 2,
                lastError: "小程序 openid 渠道校验超时",
                updatedAt: "2026-12-09T04:00:00Z",
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.includes("/api/waybills/issue")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        waybillCalls.push(body);
        return Response.json({
          data: {
            waybillId: "wb_sim_01",
            orderId: "ord_ship_101",
            carrierCode: "SF",
            carrierName: "顺丰速运",
            trackingNo: "SF8899001122",
            provider: "SIMULATOR",
            routingCode: "755-HZ-02",
            issuedAt: "2026-12-10T02:00:00Z",
          },
        });
      }

      if (url.includes("/api/commands/shipment.create")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        shipCommands.push(body);
        orderShipped = true;
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: {
            id: "shp_101",
            orderId: "ord_ship_101",
            method: "SHIP",
            carrier: "顺丰速运",
            carrierCode: "SF",
            trackingNo: "SF8899001122",
            quantities: { line_ship_1: 4 },
            received: {},
            state: "SHIPPED",
          },
        });
      }

      if (url.includes("/api/resources/orders/ord_ship_101")) {
        return Response.json({
          data: {
            id: "ord_ship_101",
            version: 2,
            merchantId: "mer_ops_01",
            scene: "WHOLESALE",
            state: "SHIPPED",
            paymentState: "PAID",
            goodsCents: 64000,
            freightCents: 2000,
            totalCents: 66000,
            delivery: {
              method: "SHIP",
              receiver: "周采购",
              phone: "13800138009",
              address: "浙江省杭州市钱塘区智能制造园8号",
            },
            lines: [
              {
                lineId: "line_ship_1",
                listingId: "lst_ship_1",
                title: "304不锈钢工业周转桶",
                quantity: 4,
                goodsCents: 64000,
              },
            ],
            shipped: { line_ship_1: 4 },
            received: {},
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
            liveUserId={merchantOwnerUser.id}
            merchantId="mer_ops_01"
            merchantName={merchantRecord.name}
            access={merchantAccess}
            onNotify={(msg) => notifications.push(msg)}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText(/304不锈钢工业周转桶/),
    ).toBeTruthy();

    // 打开微信发货同步状态弹窗核验异常诊断记录
    fireEvent.click(
      await screen.findByRole("button", { name: /微信发货同步状态/ }),
    );
    expect(
      await screen.findByText(/小程序 openid 渠道校验超时/),
    ).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: /关\s*闭/ })[0]);

    // 打开订单去发货抽屉并一键获取模拟电子面单
    fireEvent.click(screen.getByRole("button", { name: "去发货" }));
    const issueBtn = await screen.findByRole("button", {
      name: /一键获取模拟电子面单/,
    });
    fireEvent.click(issueBtn);

    await waitFor(() => {
      expect(waybillCalls).toHaveLength(1);
    });
    expect(waybillCalls[0]).toMatchObject({
      merchantId: "mer_ops_01",
      orderId: "ord_ship_101",
      carrierCode: "SF",
    });

    const trackingInput = screen.getByLabelText(
      "物流运单号",
    ) as HTMLInputElement;
    await waitFor(() => {
      expect(trackingInput.value).toBe("SF8899001122");
    });

    fireEvent.click(screen.getByRole("button", { name: "确认发货" }));

    await waitFor(() => {
      expect(shipCommands).toHaveLength(1);
    });
    expect(shipCommands[0]).toMatchObject({
      orderId: "ord_ship_101",
      carrier: "顺丰速运",
      carrierCode: "SF",
      trackingNo: "SF8899001122",
      pickupExpiresAt: null,
      quantities: { line_ship_1: 4 },
    });
  });

  it("validates 8-digit pickup codes locally, previews handover lines, and verifies pickup handover via shipment.pickup", async () => {
    let lookupCalls = 0;
    const pickupCommands: Array<Record<string, unknown>> = [];
    const notifications: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("/api/health")) {
        return Response.json({
          data: { status: "UP", liveMode: true, testPayments: false },
        });
      }

      if (url.includes("/api/pickup-code/lookup")) {
        lookupCalls += 1;
        return Response.json({
          data: {
            shipmentId: "shp_pickup_01",
            orderId: "ord_pickup_01",
            merchantId: "mer_ops_01",
            receiver: "陈店长",
            phone: "13912340000",
            pickupLocation: "杭州钱塘一仓自提点",
            pickupExpiresAt: "2026-12-15T10:00:00Z",
            willCompleteOrder: true,
            lines: [
              {
                lineId: "l_pk_1",
                title: "商用双门展示冷柜",
                shipmentQty: 2,
                orderedQty: 2,
                receivedQty: 0,
              },
            ],
          },
        });
      }

      if (url.includes("/api/commands/shipment.pickup")) {
        pickupCommands.push(
          JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        );
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: {
            id: "shp_pickup_01",
            orderId: "ord_pickup_01",
            merchantId: "mer_ops_01",
            method: "PICKUP",
            state: "RECEIVED",
            quantities: { l_pk_1: 2 },
            received: { l_pk_1: 2 },
          },
        });
      }

      if (url.includes("/api/resources/orders/ord_pickup_01")) {
        return Response.json({
          data: {
            id: "ord_pickup_01",
            version: 3,
            merchantId: "mer_ops_01",
            scene: "CLEARANCE",
            state: "COMPLETED",
            paymentState: "PAID",
            goodsCents: 180000,
            freightCents: 0,
            totalCents: 180000,
            delivery: {
              method: "PICKUP",
              receiver: "陈店长",
              phone: "13912340000",
              address: "杭州钱塘一仓自提点",
            },
            lines: [
              {
                lineId: "l_pk_1",
                listingId: "lst_pk_1",
                title: "商用双门展示冷柜",
                quantity: 2,
                goodsCents: 180000,
              },
            ],
            shipped: { l_pk_1: 2 },
            received: { l_pk_1: 2 },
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
            liveUserId={merchantOwnerUser.id}
            merchantId="mer_ops_01"
            merchantName={merchantRecord.name}
            access={merchantAccess}
            onNotify={(msg) => notifications.push(msg)}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    const codeInput = await screen.findByLabelText("自提核销台提货码");
    fireEvent.change(codeInput, { target: { value: "1234" } });
    fireEvent.click(screen.getByRole("button", { name: "核查提货单" }));

    expect(
      await screen.findByText("请输入买家出示的 8 位数字自提核销码"),
    ).toBeTruthy();
    expect(lookupCalls).toBe(0);

    fireEvent.change(codeInput, { target: { value: "88664422" } });
    fireEvent.click(screen.getByRole("button", { name: "核查提货单" }));

    expect(
      await screen.findByRole("region", { name: "待交付商品核对卡片" }),
    ).toBeTruthy();
    expect(screen.getByText("核销后整单完结")).toBeTruthy();
    expect(screen.getByText("商用双门展示冷柜")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: /确认当面交付并核销/ }),
    );

    await waitFor(() => {
      expect(pickupCommands).toHaveLength(1);
    });
    expect(pickupCommands[0]).toEqual({
      shipmentId: "shp_pickup_01",
      code: "88664422",
    });
  });
});

describe("Wave F4b: InquiriesPage Quote Reply Mutex & Viewing Appointment Reply", () => {
  it("guards quotation.issue against double-click submission and replies to viewing appointments via appointment.reply", async () => {
    const deferredQuote = createDeferred<Response>();
    const quoteCommands: Array<Record<string, unknown>> = [];
    const appointmentCommands: Array<Record<string, unknown>> = [];
    const notifications: string[] = [];
    const futureAppointmentIso = new Date(
      Date.now() + 7 * 24 * 3600 * 1000,
    ).toISOString();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("view=quotes")) {
        return Response.json({
          data: {
            items: [
              {
                id: "qt_ops_01",
                version: 1,
                ownerId: "usr_buyer_88",
                merchantId: "mer_ops_01",
                lotId: "lot_ops_01",
                lotVersion: 1,
                _lotTitle: "工厂撤线伺服电机整批",
                _lotUnit: "台",
                quantity: 10,
                goodsTotalCents: 500000,
                state: "REQUESTED",
                _effectiveState: "REQUESTED",
                _actionable: true,
                message: "含税自提价能否再优惠",
                createdAt: "2026-12-09T08:00:00Z",
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.includes("view=listings")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }

      if (url.includes("view=appointments")) {
        return Response.json({
          data: {
            items: [
              {
                id: "apt_ops_01",
                version: 1,
                ownerId: "usr_buyer_99",
                merchantId: "mer_ops_01",
                lotId: "lot_ops_01",
                requestedAt: futureAppointmentIso,
                message: "赵工 13700008899 下午两点到仓试机",
                state: "REQUESTED",
                reply: "",
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.includes("/api/commands/quotation.issue")) {
        quoteCommands.push(
          JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        );
        return deferredQuote.promise;
      }

      if (url.includes("/api/commands/appointment.reply")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        appointmentCommands.push(body);
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: {
            id: "apt_ops_01",
            version: 2,
            ownerId: "usr_buyer_99",
            merchantId: "mer_ops_01",
            lotId: "lot_ops_01",
            requestedAt: futureAppointmentIso,
            message: "赵工 13700008899 下午两点到仓试机",
            state: "CONFIRMED",
            reply: String(body.reply ?? ""),
          },
        });
      }

      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <InquiriesPage
            liveUserId={merchantOwnerUser.id}
            merchantId="mer_ops_01"
            merchantName={merchantRecord.name}
            access={merchantAccess}
            onNotify={(msg) => notifications.push(msg)}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText("工厂撤线伺服电机整批"),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /报价|回复/ }));

    const priceInput = await screen.findByLabelText("含税报价单价");
    fireEvent.change(priceInput, { target: { value: "480" } });

    const submitQuoteBtn = screen.getByRole("button", { name: "提交报价" });
    // 连续同步双击验证防双点互斥锁仅发出 1 次 quotation.issue
    fireEvent.click(submitQuoteBtn);
    fireEvent.click(submitQuoteBtn);

    await waitFor(() => {
      expect(quoteCommands).toHaveLength(1);
    });
    expect(quoteCommands[0]).toMatchObject({
      quotationId: "qt_ops_01",
      goodsCents: 480000,
    });

    await act(async () => {
      deferredQuote.resolve(
        Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: { id: "qt_ops_01", state: "ISSUED" },
        }),
      );
    });

    await waitFor(() => {
      expect(
        notifications.some((msg) => msg.includes("专属报价已发送")),
      ).toBe(true);
    });

    // 切换至实地看货预约页签并确认接待
    fireEvent.click(screen.getByRole("tab", { name: /实地看货预约/ }));
    const replyAptBtn = await screen.findByRole("button", {
      name: "回复接待",
    });
    fireEvent.click(replyAptBtn);

    const aptTextarea = await screen.findByLabelText("看货预约回复内容");
    fireEvent.change(aptTextarea, {
      target: { value: "已安排二号仓王主管现场通电演示" },
    });

    fireEvent.click(screen.getByRole("button", { name: "确认接待" }));

    await waitFor(() => {
      expect(appointmentCommands).toHaveLength(1);
    });
    expect(appointmentCommands[0]).toEqual({
      appointmentId: "apt_ops_01",
      accept: true,
      reply: "已安排二号仓王主管现场通电演示",
    });
  });
});

describe("Wave F4b: MerchantAfterSalesPage Review, Return Inspection & Timeline", () => {
  it("renders after-sales cases, validates rejection notes, approves & requests refund, and inspects returned goods", async () => {
    const commandLog: Array<{ command: string; body: Record<string, unknown> }> =
      [];
    const notifications: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("/api/shops/mer_ops_01")) {
        return Response.json({
          data: {
            merchantId: "mer_ops_01",
            sellerType: "FACTORY",
            shopName: "杭州钱塘工业品源头仓",
            servicePhone: "400-800-9900",
            pickupAddress: "杭州市钱塘区智能制造园8号退货仓",
          },
        });
      }

      if (url.includes("view=aftersales")) {
        return Response.json({
          data: {
            items: [
              {
                id: "as_apply_01",
                version: 1,
                ownerId: "usr_buyer_01",
                merchantId: "mer_ops_01",
                orderId: "ord_as_01",
                type: "REFUND_ONLY",
                allocation: {
                  quantities: { l1: 1 },
                  cents: { l1: 12000 },
                  freightCents: 0,
                },
                reason: "少发1件配件协商仅退差价",
                evidenceIds: [],
                state: "APPLIED",
                createdAt: "2026-12-09T02:00:00Z",
                timeline: [
                  {
                    occurredAt: "2026-12-09T02:00:00Z",
                    actorId: "usr_buyer_01",
                    actorRole: "BUYER",
                    action: "APPLY",
                    targetState: "APPLIED",
                    note: "买家提交仅退款申请",
                  },
                ],
                _order: {
                  totalCents: 36000,
                  delivery: { receiver: "林经理", phone: "13600001111" },
                  lines: [{ lineId: "l1", title: "重载万向脚轮", quantity: 3 }],
                },
              },
              {
                id: "as_inspect_02",
                version: 2,
                ownerId: "usr_buyer_02",
                merchantId: "mer_ops_01",
                orderId: "ord_as_02",
                type: "RETURN_REFUND",
                allocation: {
                  quantities: { l2: 2 },
                  cents: { l2: 28000 },
                  freightCents: 1500,
                },
                reason: "型号拍错退回换购",
                evidenceIds: [],
                state: "RETURN_IN_TRANSIT",
                returnCarrier: "中通快递",
                returnTracking: "ZTO77889900",
                createdAt: "2026-12-08T05:00:00Z",
                timeline: [
                  {
                    occurredAt: "2026-12-08T09:00:00Z",
                    actorId: "usr_buyer_02",
                    actorRole: "BUYER",
                    action: "SHIP_RETURN",
                    targetState: "RETURN_IN_TRANSIT",
                    note: "中通快递 ZTO77889900",
                  },
                ],
                _order: {
                  totalCents: 29500,
                  delivery: { receiver: "孙采购", phone: "13522223333" },
                  lines: [{ lineId: "l2", title: "气动电磁阀", quantity: 2 }],
                },
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.includes("/api/commands/")) {
        const command = url.split("/api/commands/")[1] ?? "";
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        commandLog.push({ command, body });
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: { id: String(body.afterSalesId ?? "ref_01"), state: "REFUNDING" },
        });
      }

      return Response.json({ data: { items: [], nextCursor: null } });
    });

    const queryClient = createAppQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <ConsoleThemeProvider surface="merchant">
          <MerchantAfterSalesPage
            liveUserId={merchantOwnerUser.id}
            merchantId="mer_ops_01"
            merchantState="ACTIVE"
            access={merchantAccess}
            onNotify={(msg) => notifications.push(msg)}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText("少发1件配件协商仅退差价"),
    ).toBeTruthy();
    expect(screen.getByText("型号拍错退回换购")).toBeTruthy();

    // 1. 初审工单：驳回未填原因拦截 -> 填写说明后同意并立即退款
    fireEvent.click(screen.getByRole("button", { name: "处理售后" }));
    const rejectBtn = await screen.findByRole("button", {
      name: "驳回售后申请",
    });
    fireEvent.click(rejectBtn);
    expect(commandLog).toHaveLength(0);

    const reviewInput = screen.getByLabelText("售后审核意见");
    fireEvent.change(reviewInput, {
      target: { value: "核实少发属实，同意退回差价" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "同意并立即退款" }),
    );

    await waitFor(() => {
      expect(commandLog).toHaveLength(2);
    });
    expect(commandLog[0]).toEqual({
      command: "aftersales.review",
      body: {
        afterSalesId: "as_apply_01",
        approve: true,
        reason: "核实少发属实，同意退回差价",
      },
    });
    expect(commandLog[1]).toEqual({
      command: "refund.request",
      body: { afterSalesId: "as_apply_01" },
    });

    // 2. 退货在途工单：打开退货验货抽屉，核验时间线记录并执行验货通过并立即退款
    fireEvent.click(screen.getByRole("button", { name: "退货验货" }));
    expect(
      await screen.findByText(/中通快递 ZTO77889900/),
    ).toBeTruthy();

    const inspectInput = screen.getByLabelText("退货验货记录");
    fireEvent.change(inspectInput, {
      target: { value: "外包装完好，两件电磁阀配件齐全入库" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "验货通过并立即退款" }),
    );

    await waitFor(() => {
      expect(commandLog).toHaveLength(4);
    });
    expect(commandLog[2]).toEqual({
      command: "aftersales.inspect",
      body: {
        afterSalesId: "as_inspect_02",
        approved: true,
        note: "外包装完好，两件电磁阀配件齐全入库",
      },
    });
    expect(commandLog[3]).toEqual({
      command: "refund.request",
      body: { afterSalesId: "as_inspect_02" },
    });
  });
});

describe("Wave F4b: SuppliersPage API Key Rotation, State Toggle & Reconciliation CSV", () => {
  it("issues supplier callback API key, toggles supplier state via supplier.setState, and exports reconciliation CSV", async () => {
    let keyRotations = 0;
    let csvDownloads = 0;
    const stateCommands: Array<Record<string, unknown>> = [];
    const notifications: string[] = [];

    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:reconciliation-csv");
    URL.revokeObjectURL = vi.fn();

    try {
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
        () => undefined,
      );

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();

        if (url.includes("view=suppliers")) {
          return Response.json({
            data: {
              items: [
                {
                  id: "sup_ops_01",
                  version: 1,
                  merchantId: "mer_ops_01",
                  name: "宁波精工紧固件代发厂",
                  contactName: "胡厂长",
                  contactPhone: "13957401234",
                  state: "ACTIVE",
                  memberUserIds: ["usr_sup_op1"],
                  apiKeyPrefix: keyRotations > 0 ? "sk_sup01" : "",
                },
              ],
              nextCursor: null,
            },
          });
        }

        if (url.includes("view=dispatches")) {
          return Response.json({
            data: {
              items: [
                {
                  id: "disp_ops_01",
                  version: 1,
                  orderId: "ord_disp_01",
                  merchantId: "mer_ops_01",
                  supplierId: "sup_ops_01",
                  state: "PENDING",
                  receiver: "吴采购",
                  lines: [
                    {
                      lineId: "ld_1",
                      title: "高强度内六角螺栓",
                      quantity: 20,
                      supplierSkuCode: "BOLT-M8",
                    },
                  ],
                  shipped: {},
                  refunded: {},
                },
              ],
              nextCursor: null,
            },
          });
        }

        if (
          url.includes("/api/reports/supplier-reconciliation") &&
          url.includes("format=json")
        ) {
          return Response.json({
            data: {
              merchantId: "mer_ops_01",
              generatedAt: "2026-12-10T02:00:00Z",
              summary: {
                dispatchCount: 1,
                orderedQty: 20,
                shippedQty: 20,
                receivedQty: 20,
                refundedQty: 0,
                refundedOrderCount: 0,
                estimatedShippedCostCents: 36000,
                estimatedReceivedCostCents: 36000,
              },
              rows: [
                {
                  dispatchId: "disp_ops_01",
                  orderId: "ord_disp_01",
                  supplierId: "sup_ops_01",
                  supplierName: "宁波精工紧固件代发厂",
                  dispatchState: "SHIPPED",
                  orderedQty: 20,
                  shippedQty: 20,
                  receivedQty: 20,
                  refundedQty: 0,
                  estimatedShippedCostCents: 36000,
                  estimatedReceivedCostCents: 36000,
                  trackingSummary: "顺丰速运:SF10086(SUPPLIER_API)",
                },
              ],
            },
          });
        }

        if (
          url.includes("/api/reports/supplier-reconciliation") &&
          url.includes("format=csv")
        ) {
          csvDownloads += 1;
          return new Response("dispatchId,orderId\ndisp_ops_01,ord_disp_01\n", {
            status: 200,
            headers: { "Content-Type": "text/csv; charset=utf-8" },
          });
        }

        if (url.includes("/api/suppliers/sup_ops_01/api-key")) {
          keyRotations += 1;
          return Response.json({
            data: {
              supplierId: "sup_ops_01",
              apiKey: "demo-test-only-0000",
              apiKeyPrefix: "demo-test",
            },
          });
        }

        if (url.includes("/api/commands/supplier.setState")) {
          stateCommands.push(
            JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
          );
          return Response.json({
            ok: true,
            txOutcome: "COMMITTED",
            data: { id: "sup_ops_01", state: "DISABLED" },
          });
        }

        return Response.json({ data: { items: [], nextCursor: null } });
      });

      const queryClient = createAppQueryClient();

      render(
        <QueryClientProvider client={queryClient}>
          <ConsoleThemeProvider surface="merchant">
            <SuppliersPage
              liveUserId={merchantOwnerUser.id}
              merchantId="mer_ops_01"
              access={merchantAccess}
              onNotify={(msg) => notifications.push(msg)}
            />
          </ConsoleThemeProvider>
        </QueryClientProvider>,
      );

      expect(
        await screen.findByText("宁波精工紧固件代发厂"),
      ).toBeTruthy();

      // 1. 签发打单回调密钥并核验一次性明文密钥弹窗
      fireEvent.click(screen.getByRole("button", { name: "签发密钥" }));
      expect(
        await screen.findByText("demo-test-only-0000"),
      ).toBeTruthy();
      fireEvent.click(
        screen.getByRole("button", { name: "我已妥善保存，关闭窗口" }),
      );

      // 2. 停用代发供应商并校验原因必填与 supplier.setState 命令载荷
      fireEvent.click(
        await screen.findByRole("button", { name: /^停\s*用$/ }),
      );
      const reasonInput = await screen.findByLabelText("状态变更说明");
      fireEvent.change(reasonInput, {
        target: { value: "年末厂家盘点暂停派单" },
      });
      fireEvent.click(screen.getByRole("button", { name: "确认变更状态" }));

      await waitFor(() => {
        expect(stateCommands).toHaveLength(1);
      });
      expect(stateCommands[0]).toEqual({
        supplierId: "sup_ops_01",
        state: "DISABLED",
        reason: "年末厂家盘点暂停派单",
      });

      // 3. 切换至代发对账单页签并导出对账 CSV
      fireEvent.click(screen.getByRole("tab", { name: /代发对账单/ }));
      const exportBtn = await screen.findByRole("button", {
        name: /导出对账 CSV/,
      });
      fireEvent.click(exportBtn);

      await waitFor(() => {
        expect(csvDownloads).toBe(1);
      });
      expect(
        notifications.some((msg) =>
          msg.includes("供应商代发对账单 CSV 已开始下载"),
        ),
      ).toBe(true);
    } finally {
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
    }
  });
});

describe("Wave F4b: Legacy Backoffice Shell, Overlays & Hand-Written CSS Zero-Residue Guard", () => {
  it("confirms all legacy backoffice hooks, shells, overlays, merchantApi modules, and hand-written CSS are deleted while Storefront assets remain intact", () => {
    const srcRoot = path.resolve(process.cwd(), "src");

    const retiredPaths = [
      "hooks/useWorkspaceDatasets.ts",
      "hooks/workspace",
      "components/SupplierShell.tsx",
      "pages/merchant/shared.tsx",
      "pages/merchant/merchantApi.ts",
      "pages/merchant/api",
      "components/Overlays.tsx",
      "components/overlayStack.ts",
      "components/overlays",
      "merchant.css",
      "styles/merchant",
      "styles.css",
      "styles/01-shell-auth-base.css",
      "styles/02-governance-suppliers.css",
      "styles/03-primitives-overlays.css",
      "styles/04-detail-evidence-batch.css",
      "styles/05-ops-finance-f0.css",
      "styles/06-ui-polish.css",
      "styles/00-design-tokens.css",
      "storefront.css",
      "styles/storefront",
      "pages/storefront/StorefrontIcons.tsx",
      "utils/useRequestEpoch.ts",
    ];

    for (const rel of retiredPaths) {
      expect(
        fs.existsSync(path.join(srcRoot, rel)),
        `Expected retired path to be deleted: ${rel}`,
      ).toBe(false);
    }

    const preservedPaths = [
      "styles/app.css",
      "pages/storefront/StorefrontApp.tsx",
    ];

    for (const rel of preservedPaths) {
      expect(
        fs.existsSync(path.join(srcRoot, rel)),
        `Expected preserved path to exist: ${rel}`,
      ).toBe(true);
    }
  });
});
